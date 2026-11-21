import type { Certificate, MediaRef, StaffCard, TeamMember } from '@omni/api-contract';
import { whatsappUrl } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { mayManageCards } from '../auth/permissions.js';
import { loadViewer } from '../booking/load.js';
import type { ActorContext, Tx } from '../db/client.js';
import { toMediaRefs, type MediaReadRow } from '../media/sign.js';
import type { ObjectStore } from '../media/store.js';

// Reading staff cards and the team list (plan 16, Task 4; D207, D229, D230; rulings 1, 3 and 4).
// The database says who is on the team (app.branch_team) and whose phone is shown (app.staff_card_phone); hiding is applied
// here: a hidden card is not there for anyone but its owner and managers, a hidden photo, background or certificate is
// left out for everyone else, and a file that is left out is never signed. A read is two steps so a store call does not
// hold a transaction open: `readCard` (database, inside a transaction) then `renderCard` (signing, anywhere).

/** Who is reading a card: its owner (any staff acting role) and managers see hidden items and the extra fields. */
export interface CardAccess {
  viewerStaffId: string | null;
  isOwner: boolean;
  isManager: boolean;
  privileged: boolean;
}

export async function cardAccess(tx: Tx, actor: ActorContext, staffId: string): Promise<CardAccess> {
  const viewer = await loadViewer(tx, actor);
  const isStaffRole = actor.role !== 'member' && actor.role !== 'account';
  const isOwner = isStaffRole && viewer.staffId !== null && viewer.staffId === staffId;
  const isManager = mayManageCards(actor.role);
  return { viewerStaffId: viewer.staffId, isOwner, isManager, privileged: isOwner || isManager };
}

export type CardRow = {
  id: string;
  bio: string | null;
  photo_media_id: string | null;
  background_media_id: string | null;
  social_links: { platform: string; url: string }[];
  phone_visible: boolean;
  hidden: boolean;
  photo_hidden: boolean;
  background_hidden: boolean;
  version: number;
}

type CertRow = {
  id: string;
  title: string;
  position: number;
  version: number;
  hidden: boolean;
  file_id: string;
  file_path: string;
  file_type: string;
  file_size: number;
  preview_id: string;
  preview_path: string;
  preview_type: string;
  preview_size: number;
}

/** A card as read from the database, with the hiding decisions already made. */
export interface CardData {
  staffId: string;
  displayName: string;
  roles: string[];
  access: CardAccess;
  row: CardRow | null;
  /** Certificates this reader may see, positions 1..n for others and as stored for the owner and managers. */
  certificates: CertRow[];
  photo: MediaReadRow | null;
  background: MediaReadRow | null;
  phone: string | null;
}

type TeamRow = { staff_id: string; display_name: string; roles: string[] | string };

const rolesOf = (roles: string[] | string): string[] =>
  Array.isArray(roles) ? roles : roles.replace(/[{}]/g, '').split(',').filter((r) => r !== '');

/** The staff member on branch_team(), or null: no trainer/consultant grant here, an unknown id, or not a staff member. */
export async function teamMember(tx: Tx, staffId: string): Promise<{ displayName: string; roles: string[] } | null> {
  const rows = await tx.execute<TeamRow>(sql`
    select t.staff_id::text as staff_id, t.display_name, t.roles from app.branch_team() t
    where t.staff_id = ${staffId}::uuid`);
  const row = rows[0];
  return row === undefined ? null : { displayName: row.display_name, roles: rolesOf(row.roles) };
}

/**
 * The owner's own name and live roles here, for a staff member that `branch_team()` does not list (a receptionist, a
 * manager-family role without a trainer or consultant grant; ruling 7). Read under the owner's row policies, so it answers for
 * the actor's own staff row only. Null when there is no live grant in this branch.
 */
async function ownerMember(tx: Tx, actor: ActorContext, staffId: string): Promise<{ displayName: string; roles: string[] } | null> {
  const rows = await tx.execute<TeamRow>(sql`
    select sm.id::text as staff_id, app.shown_name(sm.name_he, sm.name_en) as display_name,
           pg_catalog.array_agg(distinct g.role order by g.role) as roles
    from app.staff_members sm
    join app.staff_role_grants g on g.organization_id = sm.organization_id and g.staff_id = sm.id
    where sm.id = ${staffId}::uuid and sm.organization_id = ${actor.orgId}::uuid and sm.state = 'active'
      and g.branch_id = ${actor.branchId}::uuid and g.revoked_at is null and g.can_read
    group by sm.id, sm.name_he, sm.name_en`);
  const row = rows[0];
  return row === undefined ? null : { displayName: row.display_name, roles: rolesOf(row.roles) };
}

/**
 * Whose card this is, for a reader or a writer: a trainer or consultant on the team, or the owner themself in any staff role
 * (ruling 7). Everyone else gets null, so a card of a receptionist is there for its owner and for nobody else, and members
 * still reach trainer and consultant cards only.
 */
export async function cardSubject(
  tx: Tx,
  actor: ActorContext,
  access: CardAccess,
  staffId: string,
): Promise<{ displayName: string; roles: string[] } | null> {
  const listed = await teamMember(tx, staffId);
  if (listed !== null) return listed;
  return access.isOwner ? ownerMember(tx, actor, staffId) : null;
}

/** The card row of `staffId` in the actor's branch, optionally locked. */
export async function cardRow(tx: Tx, actor: ActorContext, staffId: string, lock = false): Promise<CardRow | null> {
  const rows = await tx.execute<CardRow>(sql`
    select c.id::text as id, c.bio, c.photo_media_id::text as photo_media_id,
           c.background_media_id::text as background_media_id, c.social_links, c.phone_visible,
           c.hidden_at is not null as hidden, c.photo_hidden_at is not null as photo_hidden,
           c.background_hidden_at is not null as background_hidden, c.version::int as version
    from app.staff_cards c
    where c.staff_id = ${staffId}::uuid and c.organization_id = ${actor.orgId}::uuid
      and c.branch_id = ${actor.branchId}::uuid
    ${lock ? sql`for update of c` : sql``}`);
  return rows[0] ?? null;
}

async function mediaRows(tx: Tx, ids: readonly string[]): Promise<Map<string, MediaReadRow>> {
  const out = new Map<string, MediaReadRow>();
  if (ids.length === 0) return out;
  // The small version rides with its main row (D429): only when it is attached, like the main one.
  const rows = await tx.execute<Omit<MediaReadRow, 'small_object_path'> & { small_object_path: string | null }>(sql`
    select m.id::text as id, m.object_path, m.content_type, coalesce(m.byte_size, m.declared_byte_size) as byte_size,
           s.object_path as small_object_path
    from app.media_objects m
    left join app.media_objects s on s.id = m.small_media_id and s.state = 'attached'
    where m.id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})`);
  for (const r of rows) out.set(r.id, r);
  return out;
}

/** Null when the staff member is not on the team or the card is hidden from this reader. */
export async function readCard(tx: Tx, actor: ActorContext, staffId: string): Promise<CardData | null> {
  const access = await cardAccess(tx, actor, staffId);
  const member = await cardSubject(tx, actor, access, staffId);
  if (member === null) return null;
  const row = await cardRow(tx, actor, staffId);
  if (row !== null && row.hidden && !access.privileged) return null;

  const showPhoto = row !== null && row.photo_media_id !== null && (access.privileged || !row.photo_hidden);
  const showBackground = row !== null && row.background_media_id !== null && (access.privileged || !row.background_hidden);

  let certificates: CertRow[] = [];
  if (row !== null) {
    certificates = [
      ...(await tx.execute<CertRow>(sql`
        select k.id::text as id, k.title, k.position, k.version::int as version, k.hidden_at is not null as hidden,
               f.id::text as file_id, f.object_path as file_path, f.content_type as file_type,
               coalesce(f.byte_size, f.declared_byte_size) as file_size,
               p.id::text as preview_id, p.object_path as preview_path, p.content_type as preview_type,
               coalesce(p.byte_size, p.declared_byte_size) as preview_size
        from app.staff_certificates k
        join app.media_objects f on f.id = k.file_media_id
        join app.media_objects p on p.id = k.preview_media_id
        where k.card_id = ${row.id}::uuid and k.removed_at is null
        order by k.position`)),
    ];
    if (!access.privileged) {
      // Others never see the hidden ones, nor the gap they leave.
      certificates = certificates.filter((c) => !c.hidden).map((c, i) => ({ ...c, position: i + 1 }));
    }
  }

  const slots = await mediaRows(tx, [
    ...(showPhoto ? [row.photo_media_id!] : []),
    ...(showBackground ? [row.background_media_id!] : []),
  ]);
  let phone: string | null = null;
  if (row !== null && row.phone_visible) {
    const rows = await tx.execute<{ phone: string | null }>(sql`select app.staff_card_phone(${staffId}::uuid) as phone`);
    phone = rows[0]?.phone ?? null;
  }
  return {
    staffId,
    displayName: member.displayName,
    roles: member.roles,
    access,
    row,
    certificates,
    photo: showPhoto ? (slots.get(row.photo_media_id!) ?? null) : null,
    background: showBackground ? (slots.get(row.background_media_id!) ?? null) : null,
    phone,
  };
}

/** Signs the files the reader may see (one store call) and builds the response. */
export async function renderCard(store: ObjectStore, data: CardData, now: Date = new Date()): Promise<StaffCard> {
  const toSign: MediaReadRow[] = [];
  if (data.photo !== null) toSign.push(data.photo);
  if (data.background !== null) toSign.push(data.background);
  for (const c of data.certificates) {
    toSign.push(
      { id: c.file_id, object_path: c.file_path, content_type: c.file_type, byte_size: c.file_size },
      { id: c.preview_id, object_path: c.preview_path, content_type: c.preview_type, byte_size: c.preview_size },
    );
  }
  const { refs, complete } = await toMediaRefs(store, toSign, now);

  const certificates: Certificate[] = [];
  for (const c of data.certificates) {
    const file = refs.get(c.file_id);
    const preview = refs.get(c.preview_id);
    if (file === undefined || preview === undefined) continue;
    certificates.push({
      id: c.id,
      title: c.title,
      file,
      preview,
      position: c.position,
      version: c.version,
      ...(data.access.privileged ? { hidden: c.hidden } : {}),
    });
  }

  const row = data.row;
  const card: StaffCard = {
    staff_id: data.staffId,
    display_name: data.displayName,
    roles: data.roles,
    bio: row?.bio ?? null,
    photo: data.photo === null ? null : (refs.get(data.photo.id) ?? null),
    background: data.background === null ? null : (refs.get(data.background.id) ?? null),
    certificates,
    social_links: row?.social_links ?? [],
    phone: data.phone === null ? null : { e164: data.phone, whatsapp_url: whatsappUrl(data.phone) },
    version: row?.version ?? 0,
    media_complete: complete,
  };
  if (data.access.privileged) {
    card.phone_visible = row?.phone_visible ?? false;
    card.hidden = row?.hidden ?? false;
    card.photo_hidden = row?.photo_hidden ?? false;
    card.background_hidden = row?.background_hidden ?? false;
  }
  return card;
}

/** `readCard` and `renderCard` together, for the writes that answer with the card inside their transaction. */
export async function loadCard(
  tx: Tx,
  actor: ActorContext,
  staffId: string,
  store: ObjectStore,
  now?: Date,
): Promise<StaffCard | null> {
  const data = await readCard(tx, actor, staffId);
  return data === null ? null : renderCard(store, data, now);
}

interface TeamData {
  /** `hidden` and `photo_hidden` only for a privileged reader; optional because stored operation results predate them. */
  rows: { staff_id: string; display_name: string; roles: string[]; photo: MediaReadRow | null; hidden?: boolean; photo_hidden?: boolean }[];
}

/** The team list for this reader: cards hidden from them are left out, and so are hidden photos. */
export async function readTeam(tx: Tx, actor: ActorContext): Promise<TeamData> {
  const viewer = await loadViewer(tx, actor);
  const isStaffRole = actor.role !== 'member' && actor.role !== 'account';
  const isManager = mayManageCards(actor.role);
  const own = isStaffRole ? viewer.staffId : null;
  const rows = await tx.execute<
    TeamRow & {
      hidden: boolean | null;
      photo_hidden: boolean | null;
      media_id: string | null;
      object_path: string | null;
      content_type: string | null;
      byte_size: number | null;
      small_object_path: string | null;
    }
  >(sql`
    select t.staff_id::text as staff_id, t.display_name, t.roles,
           c.hidden_at is not null as hidden, c.photo_hidden_at is not null as photo_hidden,
           m.id::text as media_id, m.object_path, m.content_type, coalesce(m.byte_size, m.declared_byte_size) as byte_size,
           s.object_path as small_object_path
    from app.branch_team() t
    left join app.staff_cards c
      on c.staff_id = t.staff_id and c.organization_id = ${actor.orgId}::uuid and c.branch_id = ${actor.branchId}::uuid
    left join app.media_objects m on m.id = c.photo_media_id
    left join app.media_objects s on s.id = m.small_media_id and s.state = 'attached'
    order by t.display_name, t.staff_id`);
  const out: TeamData['rows'] = [];
  for (const r of rows) {
    const privileged = isManager || (own !== null && own === r.staff_id);
    if (r.hidden === true && !privileged) continue;
    const showPhoto = r.media_id !== null && (privileged || r.photo_hidden !== true);
    out.push({
      staff_id: r.staff_id,
      display_name: r.display_name,
      roles: rolesOf(r.roles),
      photo: showPhoto
        ? {
            id: r.media_id!,
            object_path: r.object_path!,
            content_type: r.content_type!,
            byte_size: r.byte_size!,
            small_object_path: r.small_object_path,
          }
        : null,
      // As on the card: the marks go only to the owner and managers (a missing card is not hidden).
      ...(privileged ? { hidden: r.hidden === true, photo_hidden: r.photo_hidden === true } : {}),
    });
  }
  return { rows: out };
}

export async function renderTeam(store: ObjectStore, data: TeamData, now: Date = new Date()): Promise<TeamMember[]> {
  const { refs }: { refs: Map<string, MediaRef> } = await toMediaRefs(
    store,
    data.rows.flatMap((r) => (r.photo === null ? [] : [r.photo])),
    now,
  );
  return data.rows.map((r) => ({
    staff_id: r.staff_id,
    display_name: r.display_name,
    roles: r.roles,
    photo: r.photo === null ? null : (refs.get(r.photo.id) ?? null),
    ...(r.hidden === undefined ? {} : { hidden: r.hidden }),
    ...(r.photo_hidden === undefined ? {} : { photo_hidden: r.photo_hidden }),
  }));
}
