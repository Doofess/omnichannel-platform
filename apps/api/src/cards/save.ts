import type { CardBody, VisibilityBody } from '@omni/api-contract';
import { DomainError, smallPurposeOf, type MediaPurpose } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { mayManageCards } from '../auth/permissions.js';
import type { ActorContext, Tx } from '../db/client.js';
import { InvalidRequestError, VersionConflictError } from '../http/problem.js';
import { attachMedia, retireMedia, verifyUpload } from '../media/uploads.js';
import type { ObjectStore } from '../media/store.js';
import { cardAccess, cardRow, cardSubject, readCard, type CardAccess, type CardData, type CardRow } from './load.js';

// Writing a staff card (plan 16, Task 4; D207, D229-D231; rulings 1, 3, 4 and 10). Who may write is checked first
// (`authorize`): the card's owner or a manager with a write grant, for a staff member on the team. A new file is looked at
// before the write transaction (`prepareMedia`, a store call), then attached inside it; the file it replaces is retired in
// the same transaction. The card row is locked first, then the media rows in id order.

export type SocialLinks = { platform: string; url: string }[];

/** Owner or manager with a write grant, for a staff member who has a card (trainer/consultant here). */
export async function authorize(
  tx: Tx,
  actor: ActorContext,
  staffId: string,
  reason: string | undefined,
): Promise<CardAccess> {
  if (actor.role === 'member' || actor.role === 'account') throw new DomainError('FORBIDDEN');
  const writer = await tx.execute<{ ok: boolean | null }>(sql`select app.actor_is_staff(true) as ok`);
  if (writer[0]?.ok !== true) throw new DomainError('FORBIDDEN');
  const access = await cardAccess(tx, actor, staffId);
  if (!access.privileged || access.viewerStaffId === null) throw new DomainError('FORBIDDEN');
  if ((await cardSubject(tx, actor, access, staffId)) === null) throw new DomainError('NOT_FOUND');
  if (!access.isOwner && reason === undefined) {
    throw new InvalidRequestError([{ field: 'reason', message: "Required when editing another staff member's card." }]);
  }
  return access;
}

export interface Prepared {
  /** Stored size of each new file, by media id (lowercase); the small versions' sizes are in here too (D429). */
  bytes: Map<string, number>;
  /** Main media id to its small version's id, for the new files that have one. Read from the database, never from the request. */
  small: Map<string, string>;
}

type MediaRequest = { id: string; purpose: MediaPurpose };

type PendingRow = {
  id: string;
  purpose: MediaPurpose;
  content_type: string;
  declared_byte_size: number;
  object_path: string;
  state: string;
  uploader: string;
  small_id: string | null;
};

/**
 * Looks at each new upload: the actor's own pending upload of the right purpose, and the stored object really is what it
 * claims (verifyUpload). A picture that has a small version (D429) is looked at together with it: the small row must be
 * the actor's own, pending and of the matching small purpose, and its object is verified like any picture, so a pair is
 * accepted whole or not at all. Nothing is changed. MEDIA_INVALID, MEDIA_HAS_METADATA, MEDIA_NOT_UPLOADED,
 * STORAGE_UNAVAILABLE.
 */
export async function prepareMedia(
  tx: Tx,
  actor: ActorContext,
  store: ObjectStore,
  requests: readonly MediaRequest[],
): Promise<Prepared> {
  const bytes = new Map<string, number>();
  const small = new Map<string, string>();
  if (requests.length === 0) return { bytes, small };
  const select = (ids: readonly string[]): Promise<PendingRow[]> =>
    tx.execute<PendingRow>(sql`
      select id::text as id, purpose, content_type, declared_byte_size, object_path, state,
             uploaded_by_account_id::text as uploader, small_media_id::text as small_id
      from app.media_objects where id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})`);
  const ids = [...new Set(requests.map((r) => r.id))].sort();
  const byId = new Map((await select(ids)).map((r) => [r.id, r]));
  for (const r of requests) {
    const row = byId.get(r.id);
    if (row === undefined || row.state !== 'pending' || row.purpose !== r.purpose || row.uploader !== actor.accountId) {
      throw new DomainError('MEDIA_INVALID');
    }
  }
  const smallIds = ids.flatMap((id) => {
    const link = byId.get(id)!.small_id;
    return link === null ? [] : [link];
  });
  const smallById = new Map((smallIds.length === 0 ? [] : await select(smallIds)).map((r) => [r.id, r]));
  for (const id of ids) {
    const main = byId.get(id)!;
    if (main.small_id === null) continue;
    const row = smallById.get(main.small_id);
    if (
      row === undefined ||
      row.state !== 'pending' ||
      row.purpose !== smallPurposeOf(main.purpose) ||
      row.uploader !== actor.accountId
    ) {
      throw new DomainError('MEDIA_INVALID');
    }
    small.set(id, main.small_id);
  }
  for (const id of ids) {
    const main = byId.get(id)!;
    bytes.set(id, (await verifyUpload(store, main)).byteSize);
    if (main.small_id !== null) bytes.set(main.small_id, (await verifyUpload(store, smallById.get(main.small_id)!)).byteSize);
  }
  return { bytes, small };
}

const lower = (id: string): string => id.toLowerCase();

/** The slots a card body changes, compared with the stored card. */
function slotChanges(existing: CardRow | null, body: CardBody): { photo?: string | null; background?: string | null } {
  const out: { photo?: string | null; background?: string | null } = {};
  if (body.photo_media_id !== undefined) {
    const next = body.photo_media_id === null ? null : lower(body.photo_media_id);
    if (next !== (existing?.photo_media_id ?? null)) out.photo = next;
  }
  if (body.background_media_id !== undefined) {
    const next = body.background_media_id === null ? null : lower(body.background_media_id);
    if (next !== (existing?.background_media_id ?? null)) out.background = next;
  }
  return out;
}

/** The new files a card body needs checked before its transaction. Reads the card without locking it. */
export async function prepareCard(
  tx: Tx,
  actor: ActorContext,
  store: ObjectStore,
  staffId: string,
  body: CardBody,
): Promise<Prepared> {
  await authorize(tx, actor, staffId, body.reason);
  const changes = slotChanges(await cardRow(tx, actor, staffId), body);
  const requests: MediaRequest[] = [];
  if (typeof changes.photo === 'string') requests.push({ id: changes.photo, purpose: 'staff_photo' });
  if (typeof changes.background === 'string') requests.push({ id: changes.background, purpose: 'staff_background' });
  return prepareMedia(tx, actor, store, requests);
}

/**
 * Locks the given rows and their small versions (D429) in one statement, in id order: mains and smalls are sorted
 * together, so two saves that need the same rows take the locks in the same order and cannot deadlock.
 */
export async function lockMedia(tx: Tx, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  const list = sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `);
  await tx.execute(sql`
    select id from app.media_objects
    where id in (${list})
       or id in (select small_media_id from app.media_objects where id in (${list}) and small_media_id is not null)
    order by id for update`);
}

/**
 * Attaches new files and their small versions in id order, all in one sorted sequence; the bytes were checked by
 * `prepareMedia`. The link read here, under the lock, must be the one `prepareMedia` verified (a main row without a
 * verified small, or the reverse, is MEDIA_INVALID), so a main row is never attached while its small is not.
 */
export async function attachAll(
  tx: Tx,
  actor: ActorContext,
  prepared: Prepared,
  files: readonly MediaRequest[],
): Promise<void> {
  if (files.length === 0) return;
  const links = new Map(
    (
      await tx.execute<{ id: string; small_id: string | null }>(sql`
        select id::text as id, small_media_id::text as small_id from app.media_objects
        where id in (${sql.join(files.map((f) => sql`${f.id}::uuid`), sql`, `)})`)
    ).map((r) => [r.id, r.small_id]),
  );
  const all: MediaRequest[] = [];
  for (const f of files) {
    all.push(f);
    const linked = links.get(f.id) ?? null;
    if (linked !== (prepared.small.get(f.id) ?? null)) throw new DomainError('MEDIA_INVALID');
    const smallPurpose = smallPurposeOf(f.purpose);
    if (linked !== null) {
      if (smallPurpose === null) throw new DomainError('MEDIA_INVALID');
      all.push({ id: linked, purpose: smallPurpose });
    }
  }
  for (const f of all.sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const size = prepared.bytes.get(f.id);
    if (size === undefined) throw new DomainError('MEDIA_INVALID');
    await attachMedia(tx, actor, f.id, f.purpose, size);
  }
}

export async function audit(
  tx: Tx,
  actor: ActorContext,
  access: CardAccess,
  a: { cardId: string; action: string; after: unknown; reason: string | undefined; operationId: string },
): Promise<void> {
  await tx.execute(sql`
    insert into app.audit_log
      (organization_id, branch_id, subject_kind, subject_id, action, actor_user_id, actor_staff_id, actor_role,
       actor_session_id, operation_id, after_redacted, reason)
    values (${actor.orgId}::uuid, ${actor.branchId}::uuid, 'staff_card', ${a.cardId}::uuid, ${a.action},
            app.ctx_account(), ${access.viewerStaffId}::uuid, ${actor.role}, app.ctx_session(), ${a.operationId}::uuid,
            ${JSON.stringify(a.after)}::text::jsonb, ${a.reason ?? null})`);
}

/** The card row locked, created empty when the staff member has none yet (a concurrent create just finds it). */
export async function ensureCard(tx: Tx, actor: ActorContext, staffId: string): Promise<CardRow> {
  const existing = await cardRow(tx, actor, staffId, true);
  if (existing !== null) return existing;
  await tx.execute(sql`
    insert into app.staff_cards (organization_id, branch_id, staff_id)
    values (${actor.orgId}::uuid, ${actor.branchId}::uuid, ${staffId}::uuid)
    on conflict (organization_id, branch_id, staff_id) do nothing`);
  const created = await cardRow(tx, actor, staffId, true);
  if (created === null) throw new DomainError('NOT_FOUND');
  return created;
}

/**
 * The card as the writer reads it, inside the write transaction. Not signed: the route renders it after the commit
 * (`renderCard`), so no store call runs under the row lock and nothing short-lived is stored in the operation row.
 */
export async function cardOf(tx: Tx, actor: ActorContext, staffId: string): Promise<CardData> {
  const card = await readCard(tx, actor, staffId);
  if (card === null) throw new DomainError('NOT_FOUND');
  return card;
}

/** PATCH of the card: bio, links, phone switch, photo and background. `expected_version: 0` creates it. */
export async function saveCard(
  tx: Tx,
  actor: ActorContext,
  staffId: string,
  body: CardBody,
  links: SocialLinks | undefined,
  prepared: Prepared,
  operationId: string,
): Promise<CardData> {
  const access = await authorize(tx, actor, staffId, body.reason);
  const existing = await cardRow(tx, actor, staffId, true);
  if (existing === null) {
    if (body.expected_version !== 0) throw new VersionConflictError(0);
  } else if (existing.version !== body.expected_version) {
    throw new VersionConflictError(existing.version);
  }

  const bio = body.bio === undefined ? undefined : body.bio === null || body.bio === '' ? null : body.bio;
  const changes = slotChanges(existing, body);
  // D505: a stored staff photo can be replaced, never removed, by anyone. Refused before any lock, write or audit row.
  if (changes.photo === null && existing?.photo_media_id) throw new DomainError('FORBIDDEN');
  const changed: string[] = [];
  const values: { bio?: string | null; phone_visible?: boolean; social_links?: SocialLinks } = {};
  if (bio !== undefined && bio !== (existing?.bio ?? null)) {
    values.bio = bio;
    changed.push('bio');
  }
  if (body.phone_visible !== undefined && body.phone_visible !== (existing?.phone_visible ?? false)) {
    values.phone_visible = body.phone_visible;
    changed.push('phone_visible');
  }
  if (links !== undefined && JSON.stringify(links) !== JSON.stringify(existing?.social_links ?? [])) {
    values.social_links = links;
    changed.push('social_links');
  }
  if (changes.photo !== undefined) changed.push('photo');
  if (changes.background !== undefined) changed.push('background');

  // Files: lock the rows involved in id order, attach the new ones, then write the card, then retire the replaced ones.
  const newFiles: MediaRequest[] = [];
  const oldIds: string[] = [];
  if (changes.photo !== undefined) {
    if (changes.photo !== null) newFiles.push({ id: changes.photo, purpose: 'staff_photo' });
    if (existing?.photo_media_id) oldIds.push(existing.photo_media_id);
  }
  if (changes.background !== undefined) {
    if (changes.background !== null) newFiles.push({ id: changes.background, purpose: 'staff_background' });
    if (existing?.background_media_id) oldIds.push(existing.background_media_id);
  }
  await lockMedia(tx, [...newFiles.map((f) => f.id), ...oldIds]);
  await attachAll(tx, actor, prepared, newFiles);

  let cardId: string;
  if (existing === null) {
    const inserted = await tx.execute<{ id: string }>(sql`
      insert into app.staff_cards
        (organization_id, branch_id, staff_id, bio, phone_visible, social_links, photo_media_id, background_media_id)
      values (${actor.orgId}::uuid, ${actor.branchId}::uuid, ${staffId}::uuid, ${values.bio ?? null},
              ${values.phone_visible ?? false}, ${JSON.stringify(values.social_links ?? [])}::text::jsonb,
              ${changes.photo ?? null}::uuid, ${changes.background ?? null}::uuid)
      on conflict (organization_id, branch_id, staff_id) do nothing
      returning id::text as id`);
    if (inserted[0] === undefined) {
      throw new VersionConflictError((await cardRow(tx, actor, staffId))?.version ?? 1);
    }
    cardId = inserted[0].id;
  } else {
    cardId = existing.id;
    if (changed.length > 0) {
      const set = [
        ...('bio' in values ? [sql`bio = ${values.bio ?? null}`] : []),
        ...('phone_visible' in values ? [sql`phone_visible = ${values.phone_visible}`] : []),
        ...('social_links' in values ? [sql`social_links = ${JSON.stringify(values.social_links)}::text::jsonb`] : []),
        ...(changes.photo !== undefined
          ? [
              sql`photo_media_id = ${changes.photo}::uuid`,
              // the owner's new photo replaces a hidden one (ruling 4): cleared in the same write as the file changes
              ...(existing.photo_hidden ? [sql`photo_hidden_at = null, photo_hidden_by_staff_id = null`] : []),
            ]
          : []),
        ...(changes.background !== undefined
          ? [
              sql`background_media_id = ${changes.background}::uuid`,
              ...(existing.background_hidden
                ? [sql`background_hidden_at = null, background_hidden_by_staff_id = null`]
                : []),
            ]
          : []),
      ];
      await tx.execute(sql`update app.staff_cards set ${sql.join(set, sql`, `)} where id = ${cardId}::uuid`);
    }
  }
  await retireMedia(tx, oldIds);

  if (!access.isOwner && (changed.length > 0 || existing === null)) {
    await audit(tx, actor, access, {
      cardId,
      action: 'staff_card.update',
      after: { changed_fields: changed },
      reason: body.reason,
      operationId,
    });
  }
  return cardOf(tx, actor, staffId);
}

/** POST visibility: a manager hides or unhides a card, its photo, its background or one certificate (ruling 4). */
export async function setVisibility(
  tx: Tx,
  actor: ActorContext,
  staffId: string,
  body: VisibilityBody,
  operationId: string,
): Promise<CardData> {
  if (!mayManageCards(actor.role)) throw new DomainError('FORBIDDEN');
  const access = await authorize(tx, actor, staffId, body.reason);
  const card = await cardRow(tx, actor, staffId, true);
  if (card === null) throw new DomainError('NOT_FOUND');
  const by = access.viewerStaffId;

  if (body.target === 'certificate') {
    const certId = lower(body.certificate_id!);
    const rows = await tx.execute<{ id: string; version: number; hidden: boolean }>(sql`
      select id::text as id, version::int as version, hidden_at is not null as hidden
      from app.staff_certificates where id = ${certId}::uuid and card_id = ${card.id}::uuid and removed_at is null
      for update`);
    const cert = rows[0];
    if (cert === undefined) throw new DomainError('NOT_FOUND');
    if (cert.version !== body.expected_version) throw new VersionConflictError(cert.version);
    if (cert.hidden !== body.hidden) {
      await tx.execute(
        body.hidden
          ? sql`update app.staff_certificates set hidden_at = now(), hidden_by_staff_id = ${by}::uuid where id = ${certId}::uuid`
          : sql`update app.staff_certificates set hidden_at = null, hidden_by_staff_id = null where id = ${certId}::uuid`,
      );
      await auditVisibility(tx, actor, access, card.id, body, operationId);
    }
    return cardOf(tx, actor, staffId);
  }

  if (card.version !== body.expected_version) throw new VersionConflictError(card.version);
  const column = { card: 'hidden', photo: 'photo_hidden', background: 'background_hidden' }[body.target];
  const current = { card: card.hidden, photo: card.photo_hidden, background: card.background_hidden }[body.target];
  if (body.target === 'photo' && card.photo_media_id === null) throw new DomainError('NOT_FOUND');
  if (body.target === 'background' && card.background_media_id === null) throw new DomainError('NOT_FOUND');
  if (current !== body.hidden) {
    const at = sql.raw(`${column}_at`);
    const who = sql.raw(`${column}_by_staff_id`);
    await tx.execute(
      body.hidden
        ? sql`update app.staff_cards set ${at} = now(), ${who} = ${by}::uuid where id = ${card.id}::uuid`
        : sql`update app.staff_cards set ${at} = null, ${who} = null where id = ${card.id}::uuid`,
    );
    await auditVisibility(tx, actor, access, card.id, body, operationId);
  }
  return cardOf(tx, actor, staffId);
}

async function auditVisibility(
  tx: Tx,
  actor: ActorContext,
  access: CardAccess,
  cardId: string,
  body: VisibilityBody,
  operationId: string,
): Promise<void> {
  await audit(tx, actor, access, {
    cardId,
    action: body.hidden ? 'staff_card.hide' : 'staff_card.unhide',
    after: { target: body.target, ...(body.certificate_id === undefined ? {} : { certificate_id: lower(body.certificate_id) }) },
    reason: body.reason,
    operationId,
  });
}
