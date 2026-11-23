import type { Member, MemberPhoto, MemberPhotoBody, MemberPhotoEntry } from '@omni/api-contract';
import { DomainError } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import type { Temporal } from 'temporal-polyfill';
import { attachAll, lockMedia, prepareMedia, type Prepared } from '../cards/save.js';
import type { ActorContext, Tx } from '../db/client.js';
import { VersionConflictError } from '../http/problem.js';
import { toMediaRefs, type MediaReadRow } from '../media/sign.js';
import type { ObjectStore } from '../media/store.js';
import { loadMemberView } from './project.js';

// The member's own photo (D464, Task 7 of the first-sign-in plan). Only the member writes it, for themself: the member id is
// never taken from the request but from the session (`app.actor_member_id()`), and app.set_member_photo is the only writer of
// member_records.photo_media_id. Reads sign links for the rows the viewer's row policies return, after the transaction.

/** What `PUT /members/me/photo` stores: the member as the actor reads them and the photo row, both unsigned. */
export interface StoredPhotoResult {
  member: Member;
  photo: MediaReadRow | null;
}

type Slot = { member_id: string; version: number; photo: string | null };

/** The acting member's own id; anything but the acting role member is FORBIDDEN, so no staff role gets here. */
async function ownMemberId(tx: Tx, actor: ActorContext): Promise<string> {
  if (actor.role !== 'member') throw new DomainError('FORBIDDEN');
  const rows = await tx.execute<{ id: string | null }>(sql`select app.actor_member_id()::text as id`);
  const id = rows[0]?.id ?? null;
  if (id === null) throw new DomainError('FORBIDDEN');
  return id;
}

async function slotOf(tx: Tx, memberId: string): Promise<Slot> {
  const rows = await tx.execute<Slot>(sql`
    select m.id::text as member_id, m.version::int as version, m.photo_media_id::text as photo
    from app.member_records m where m.id = ${memberId}::uuid and m.hidden_at is null`);
  const slot = rows[0];
  if (slot === undefined) throw new DomainError('NOT_FOUND');
  return slot;
}

const lower = (id: string | null): string | null => (id === null ? null : id.toLowerCase());

/**
 * Looks at a new upload before the write transaction: the member's own pending upload of purpose `member_photo`, and the
 * stored object really is a picture (prepareMedia). A photo that is already in the slot needs no look. The checks are the
 * card photo's: another account's row, another purpose, an unknown id and a row that is not pending are all MEDIA_INVALID.
 */
export async function preparePhoto(tx: Tx, actor: ActorContext, store: ObjectStore, body: MemberPhotoBody): Promise<Prepared> {
  const slot = await slotOf(tx, await ownMemberId(tx, actor));
  const next = lower(body.photo_media_id);
  if (next === null || next === slot.photo) return { bytes: new Map(), small: new Map() };
  return prepareMedia(tx, actor, store, [{ id: next, purpose: 'member_photo' }]);
}

/**
 * Puts the photo in the slot in one transaction; the photo it replaces is retired by app.set_member_photo itself (the member's
 * row policy shows only the rows their own account uploaded, so the API could not retire one an earlier account uploaded).
 * Order: lock the new and old rows in id order, attach the new pair (set_member_photo asks for `attached`), call
 * set_member_photo (which locks the rows and the member row, refuses a row that is not the member's own, in this branch or of
 * another account, and retires the old pair).
 *
 * `expected_version` is the member row's version. set_member_photo takes none and a member cannot lock their own row
 * (the update policy is staff's), so the version is read first, and after the write it must be exactly one higher: anything
 * else means another write got in between, and the whole transaction rolls back as VERSION_CONFLICT.
 */
export async function setMyPhoto(
  tx: Tx,
  actor: ActorContext,
  body: MemberPhotoBody,
  prepared: Prepared,
  today: Temporal.PlainDate,
): Promise<StoredPhotoResult> {
  const memberId = await ownMemberId(tx, actor);
  const slot = await slotOf(tx, memberId);
  if (slot.version !== body.expected_version) throw new VersionConflictError(slot.version);
  const next = lower(body.photo_media_id);
  if (next !== slot.photo) {
    await lockMedia(tx, [...(next === null ? [] : [next]), ...(slot.photo === null ? [] : [slot.photo])]);
    if (next !== null) await attachAll(tx, actor, prepared, [{ id: next, purpose: 'member_photo' }]);
    const written = await tx.execute<{ version: number }>(sql`
      select app.set_member_photo(${memberId}::uuid, ${next}::uuid)::int as version`);
    const version = written[0]?.version;
    if (version !== slot.version + 1) throw new VersionConflictError(version ?? slot.version);
  }
  const member = await loadMemberView(tx, actor, memberId, today);
  const [photo] = await photoRows(tx, [memberId]);
  return { member, photo: photo?.row ?? null };
}

type PhotoRow = { member_id: string; row: MediaReadRow };

/**
 * The attached photos of the given members, as the viewer's row policies show them: a member the viewer cannot see, a
 * member without a photo and a photo that is not attached give no row. A small version rides along only when attached.
 * Never run as the owner or through a definer function.
 */
export async function photoRows(tx: Tx, memberIds: readonly string[]): Promise<PhotoRow[]> {
  if (memberIds.length === 0) return [];
  const list = sql.join(memberIds.map((id) => sql`${id}::uuid`), sql`, `);
  const rows = await tx.execute<Omit<MediaReadRow, 'small_object_path'> & { member_id: string; small_object_path: string | null }>(sql`
    select m.id::text as member_id, o.id::text as id, o.object_path, o.content_type,
           coalesce(o.byte_size, o.declared_byte_size) as byte_size, s.object_path as small_object_path
    from app.member_records m
    join app.media_objects o on o.id = m.photo_media_id and o.state = 'attached'
    left join app.media_objects s on s.id = o.small_media_id and s.state = 'attached'
    where m.id in (${list}) and m.hidden_at is null`);
  return rows.map(({ member_id, ...row }) => ({ member_id, row }));
}

/** The photos' signed links in one store call, in the order the ids were asked; a photo whose links could not be made is left out. */
export async function signPhotos(
  store: ObjectStore,
  rows: readonly PhotoRow[],
  order: readonly string[],
  now?: Date,
): Promise<MemberPhotoEntry[]> {
  const { refs } = await toMediaRefs(store, rows.map((r) => r.row), now);
  const byMember = new Map(rows.map((r) => [r.member_id, r.row.id]));
  const out: MemberPhotoEntry[] = [];
  for (const id of order) {
    const media = byMember.get(id);
    const ref = media === undefined ? undefined : refs.get(media);
    if (ref !== undefined) out.push({ member_id: id, url: ref.url, small_url: ref.small_url ?? null, expires_at: ref.expires_at });
  }
  return out;
}

/** One photo's signed links for the member themself; null when there are none to give. */
export async function signOwnPhoto(store: ObjectStore, row: MediaReadRow, now?: Date): Promise<MemberPhoto | null> {
  const [entry] = await signPhotos(store, [{ member_id: 'own', row }], ['own'], now);
  return entry === undefined ? null : { url: entry.url, small_url: entry.small_url, expires_at: entry.expires_at };
}

/**
 * The member as the member reads themself: `photo` is null with no photo, the signed links with one, and the key is left out
 * when the photo exists but its links could not be made (storage down), so the app can tell a missing picture from none.
 */
export async function withOwnPhoto(store: ObjectStore, stored: StoredPhotoResult, now?: Date): Promise<Member> {
  if (stored.photo === null) return { ...stored.member, photo: null };
  const photo = await signOwnPhoto(store, stored.photo, now);
  return photo === null ? stored.member : { ...stored.member, photo };
}
