import type { BranchGalleryBody, BranchInfoBody, BranchLocationBody } from '@omni/api-contract';
import { DomainError } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { loadViewer } from '../booking/load.js';
import { attachAll, lockMedia, prepareMedia, type Prepared } from '../cards/save.js';
import type { ActorContext, Tx } from '../db/client.js';
import { VersionConflictError } from '../http/problem.js';
import type { ObjectStore } from '../media/store.js';
import { retireMedia } from '../media/uploads.js';
import { freezeBranchInfo, readBranchInfo, type StoredBranchInfo } from './load.js';
import { requirePermission } from '../auth/permissions.js';

// Managers write the branch information page (plan 16, Task 5; D208, D231, rulings 7 and 10). The profile row is locked
// first and its version checked, then the media rows are locked in id order; a new file was looked at before the
// transaction (`prepare*`, a store call) and is attached inside it, and a file that leaves the page is retired in the same
// transaction. Every write is audited with the public fields before and after (the phone numbers are public, so in full).

type Profile = {
  id: string;
  address_he: string;
  address_en: string;
  reception_phone_e164: string | null;
  customer_service_phone_e164: string | null;
  background: string | null;
  gallery: string[];
  lat: string | number | null;
  lng: string | number | null;
  google_place_id: string | null;
  version: number;
};

/** uuid[] arrives as an array or, depending on the driver path, as `{a,b}` text. */
const uuidArray = (v: string[] | string): string[] =>
  Array.isArray(v) ? v : v.replace(/[{}]/g, '').split(',').filter((x) => x !== '');

const lower = (id: string): string => id.toLowerCase();

/** The editor's staff id; FORBIDDEN unless the acting role holds branch.hours_and_info with a write grant here. */
async function requireManager(tx: Tx, actor: ActorContext): Promise<string> {
  requirePermission(actor.role, 'branch.hours_and_info');
  const write = await tx.execute<{ ok: boolean | null }>(sql`select app.actor_can('branch.hours_and_info') as ok`);
  const staffId = (await loadViewer(tx, actor)).staffId;
  if (write[0]?.ok !== true || staffId === null) throw new DomainError('FORBIDDEN');
  return staffId;
}

async function profileRow(tx: Tx, actor: ActorContext, lock: boolean): Promise<Profile | null> {
  const rows = await tx.execute<Omit<Profile, 'gallery'> & { gallery: string[] | string }>(sql`
    select id::text as id, address_he, address_en, reception_phone_e164, customer_service_phone_e164,
           background_media_id::text as background, gallery_media_ids::text[] as gallery,
           latitude as lat, longitude as lng, google_place_id, version::int as version
    from app.branch_profiles
    where organization_id = ${actor.orgId}::uuid and branch_id = ${actor.branchId}::uuid
    ${lock ? sql`for update` : sql``}`);
  const row = rows[0];
  return row === undefined ? null : { ...row, gallery: uuidArray(row.gallery) };
}

async function branchWhatsapp(tx: Tx, actor: ActorContext): Promise<string> {
  const rows = await tx.execute<{ w: string }>(
    sql`select whatsapp_phone_e164 as w from app.branches where organization_id = ${actor.orgId}::uuid and id = ${actor.branchId}::uuid`,
  );
  if (rows[0] === undefined) throw new DomainError('NOT_FOUND');
  return rows[0].w;
}

async function audit(
  tx: Tx,
  actor: ActorContext,
  staffId: string,
  a: { profileId: string; action: string; before: unknown; after: unknown; operationId: string },
): Promise<void> {
  await tx.execute(sql`
    insert into app.audit_log
      (organization_id, branch_id, subject_kind, subject_id, action, actor_user_id, actor_staff_id, actor_role,
       actor_session_id, operation_id, before_redacted, after_redacted)
    values (${actor.orgId}::uuid, ${actor.branchId}::uuid, 'branch_profile', ${a.profileId}::uuid, ${a.action},
            app.ctx_account(), ${staffId}::uuid, ${actor.role}, app.ctx_session(), ${a.operationId}::uuid,
            ${a.before === null ? null : JSON.stringify(a.before)}::text::jsonb, ${JSON.stringify(a.after)}::text::jsonb)`);
}

/**
 * The page as the writer reads it, inside the write transaction. Not signed: the route renders it after the commit
 * (`renderBranchInfo`), so no store call runs under the profile lock and no signed link is stored in the operation row.
 */
async function pageOf(tx: Tx, actor: ActorContext, now: Date): Promise<StoredBranchInfo> {
  const data = await readBranchInfo(tx, actor.branchId!, now);
  if (data === null) throw new DomainError('NOT_FOUND');
  return freezeBranchInfo(data);
}

const numberOrNull = (v: string | number | null): number | null => (v === null ? null : Number(v));

// ------------------------------------------------------------------------------------------------ PUT branch-info

const infoFields = (p: Profile, whatsapp: string | null) => ({
  address_he: p.address_he,
  address_en: p.address_en,
  reception_phone_e164: p.reception_phone_e164,
  customer_service_phone_e164: p.customer_service_phone_e164,
  whatsapp_phone_e164: whatsapp,
  background_media_id: p.background,
});

/** Looks at the new background (before the write transaction). */
export async function prepareInfo(tx: Tx, actor: ActorContext, store: ObjectStore, body: BranchInfoBody): Promise<Prepared> {
  await requireManager(tx, actor);
  if (body.background_media_id === undefined || body.background_media_id === null) return { bytes: new Map() };
  const next = lower(body.background_media_id);
  const current = await profileRow(tx, actor, false);
  if (next === (current?.background ?? null)) return { bytes: new Map() };
  return prepareMedia(tx, actor, store, [{ id: next, purpose: 'branch_background' }]);
}

/** Address, the three numbers (the WhatsApp one lives on the branch) and the background; `expected_version: 0` creates. */
export async function saveInfo(
  tx: Tx,
  actor: ActorContext,
  body: BranchInfoBody,
  prepared: Prepared,
  operationId: string,
  now: Date,
): Promise<StoredBranchInfo> {
  const staffId = await requireManager(tx, actor);
  const current = await profileRow(tx, actor, true);
  if (current === null) {
    if (body.expected_version !== 0) throw new VersionConflictError(0);
  } else if (current.version !== body.expected_version) {
    throw new VersionConflictError(current.version);
  }
  const whatsapp = body.whatsapp_phone_e164;
  if (whatsapp === null) throw new DomainError('INVALID_REQUEST'); // the route rejects it first, with a field error
  const wasWhatsapp = await branchWhatsapp(tx, actor);
  // an omitted background keeps the stored one (plan 17, ruling 2); null removes it
  const nextBackground =
    body.background_media_id === undefined
      ? (current?.background ?? null)
      : body.background_media_id === null
        ? null
        : lower(body.background_media_id);

  const next = {
    address_he: body.address_he,
    address_en: body.address_en,
    reception_phone_e164: body.reception_phone_e164,
    customer_service_phone_e164: body.customer_service_phone_e164,
    whatsapp_phone_e164: whatsapp,
    background_media_id: nextBackground,
  };
  const before = current === null ? null : infoFields(current, wasWhatsapp);
  if (before !== null && JSON.stringify(before) === JSON.stringify(next)) return pageOf(tx, actor, now);

  const oldBackground = current?.background ?? null;
  const backgroundChanged = nextBackground !== oldBackground;
  if (backgroundChanged) {
    await lockMedia(tx, [nextBackground, oldBackground].filter((x): x is string => x !== null));
    if (nextBackground !== null) {
      await attachAll(tx, actor, prepared, [{ id: nextBackground, purpose: 'branch_background' }]);
    }
  }

  let profileId: string;
  if (current === null) {
    const inserted = await tx.execute<{ id: string }>(sql`
      insert into app.branch_profiles
        (organization_id, branch_id, address_he, address_en, reception_phone_e164, customer_service_phone_e164,
         background_media_id)
      values (${actor.orgId}::uuid, ${actor.branchId}::uuid, ${next.address_he}, ${next.address_en},
              ${next.reception_phone_e164}, ${next.customer_service_phone_e164}, ${nextBackground}::uuid)
      on conflict (organization_id, branch_id) do nothing
      returning id::text as id`);
    if (inserted[0] === undefined) {
      throw new VersionConflictError((await profileRow(tx, actor, false))?.version ?? 1);
    }
    profileId = inserted[0].id;
  } else {
    profileId = current.id;
    await tx.execute(sql`
      update app.branch_profiles
      set address_he = ${next.address_he}, address_en = ${next.address_en},
          reception_phone_e164 = ${next.reception_phone_e164},
          customer_service_phone_e164 = ${next.customer_service_phone_e164},
          background_media_id = ${nextBackground}::uuid
      where id = ${profileId}::uuid`);
  }
  if (whatsapp !== wasWhatsapp) {
    await tx.execute(sql`
      update app.branches set whatsapp_phone_e164 = ${whatsapp}
      where organization_id = ${actor.orgId}::uuid and id = ${actor.branchId}::uuid`);
  }
  if (oldBackground !== null && backgroundChanged) await retireMedia(tx, [oldBackground]);
  await audit(tx, actor, staffId, { profileId, action: 'branch_info.update', before, after: next, operationId });
  return pageOf(tx, actor, now);
}

// ------------------------------------------------------------------------------------------ PUT branch-info/location

const locationFields = (p: Profile) => ({
  lat: numberOrNull(p.lat),
  lng: numberOrNull(p.lng),
  google_place_id: p.google_place_id,
});

/** Sets or clears the pin; saving coordinates verifies them, by this manager and now (ruling 7). */
export async function saveLocation(
  tx: Tx,
  actor: ActorContext,
  body: BranchLocationBody,
  operationId: string,
  now: Date,
): Promise<StoredBranchInfo> {
  const staffId = await requireManager(tx, actor);
  const current = await profileRow(tx, actor, true);
  if (current === null) throw new DomainError('NOT_FOUND');
  if (current.version !== body.expected_version) throw new VersionConflictError(current.version);
  const loc = body.location;
  if (loc === null) {
    await tx.execute(sql`
      update app.branch_profiles
      set latitude = null, longitude = null, google_place_id = null,
          location_verified_by_staff_id = null, location_verified_at = null
      where id = ${current.id}::uuid`);
  } else {
    await tx.execute(sql`
      update app.branch_profiles
      set latitude = ${loc.lat}::numeric, longitude = ${loc.lng}::numeric,
          google_place_id = ${loc.google_place_id ?? null},
          location_verified_by_staff_id = ${staffId}::uuid, location_verified_at = now()
      where id = ${current.id}::uuid`);
  }
  await audit(tx, actor, staffId, {
    profileId: current.id,
    action: 'branch_info.location',
    before: locationFields(current),
    after: loc === null ? { lat: null, lng: null, google_place_id: null } : { lat: loc.lat, lng: loc.lng, google_place_id: loc.google_place_id ?? null },
    operationId,
  });
  return pageOf(tx, actor, now);
}

// ------------------------------------------------------------------------------------------- PUT branch-info/gallery

/** Looks at the photos that are new to the gallery (before the write transaction). */
export async function prepareGallery(
  tx: Tx,
  actor: ActorContext,
  store: ObjectStore,
  body: BranchGalleryBody,
): Promise<Prepared> {
  await requireManager(tx, actor);
  const have = new Set((await profileRow(tx, actor, false))?.gallery ?? []);
  const fresh = body.media_ids.map(lower).filter((id) => !have.has(id));
  return prepareMedia(tx, actor, store, fresh.map((id) => ({ id, purpose: 'branch_gallery' as const })));
}

/** Replaces the whole gallery in order: new photos are attached, removed ones retired. */
export async function saveGallery(
  tx: Tx,
  actor: ActorContext,
  body: BranchGalleryBody,
  prepared: Prepared,
  operationId: string,
  now: Date,
): Promise<StoredBranchInfo> {
  const staffId = await requireManager(tx, actor);
  const current = await profileRow(tx, actor, true);
  if (current === null) throw new DomainError('NOT_FOUND');
  if (current.version !== body.expected_version) throw new VersionConflictError(current.version);

  const next = body.media_ids.map(lower);
  if (JSON.stringify(next) === JSON.stringify(current.gallery)) return pageOf(tx, actor, now);
  const had = new Set(current.gallery);
  const keep = new Set(next);
  const added = next.filter((id) => !had.has(id));
  const removed = current.gallery.filter((id) => !keep.has(id));

  await lockMedia(tx, [...added, ...removed]);
  await attachAll(tx, actor, prepared, added.map((id) => ({ id, purpose: 'branch_gallery' as const })));
  const list = next.length === 0 ? sql`'{}'::uuid[]` : sql`array[${sql.join(next.map((i) => sql`${i}::uuid`), sql`, `)}]`;
  await tx.execute(sql`update app.branch_profiles set gallery_media_ids = ${list} where id = ${current.id}::uuid`);
  await retireMedia(tx, removed);
  await audit(tx, actor, staffId, {
    profileId: current.id,
    action: 'branch_info.gallery',
    before: { media_ids: current.gallery },
    after: { media_ids: next },
    operationId,
  });
  return pageOf(tx, actor, now);
}
