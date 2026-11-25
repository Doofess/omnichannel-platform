import type { StaffRow } from '@omni/api-contract';
import { sql } from 'drizzle-orm';
import { mayManageCards } from '../auth/permissions.js';
import { loadViewer } from '../booking/load.js';
import type { ActorContext, Tx } from '../db/client.js';
import { toMediaRefs, type MediaReadRow } from '../media/sign.js';
import type { ObjectStore } from '../media/store.js';

// The photo on the staff list's rows (S05, D511): the picture of each person's staff card in the branch of the path. Like the
// team list (cards/load.ts), a read is two steps so that a store call never holds a transaction open: `readStaffPhotos`
// inside the transaction, `withStaffPhotos` (signing) after it.

/** By staff id; a person with no card in this branch has no entry. `photo_hidden` only for a privileged reader. */
export type StaffPhotos = Map<string, { photo: MediaReadRow | null; photo_hidden?: boolean }>;

/**
 * The cards of the acting branch with their pictures. A reader who manages cards, or the person themselves, gets a hidden
 * picture together with `photo_hidden: true`; any other reader gets `photo: null` and no mark. A hidden card counts as a
 * hidden picture here, because the staff list always shows the person.
 */
export async function readStaffPhotos(tx: Tx, actor: ActorContext): Promise<StaffPhotos> {
  const viewer = await loadViewer(tx, actor);
  const isStaffRole = actor.role !== 'member' && actor.role !== 'account';
  const own = isStaffRole ? viewer.staffId : null;
  const manager = mayManageCards(actor.role);
  const rows = await tx.execute<{
    staff_id: string;
    hidden_any: boolean;
    media_id: string | null;
    object_path: string | null;
    content_type: string | null;
    byte_size: number | null;
    small_object_path: string | null;
  }>(sql`
    select c.staff_id::text as staff_id,
           (c.hidden_at is not null or c.photo_hidden_at is not null) as hidden_any,
           m.id::text as media_id, m.object_path, m.content_type, coalesce(m.byte_size, m.declared_byte_size) as byte_size,
           s.object_path as small_object_path
    from app.staff_cards c
    left join app.media_objects m on m.id = c.photo_media_id
    left join app.media_objects s on s.id = m.small_media_id and s.state = 'attached'
    where c.organization_id = ${actor.orgId}::uuid and c.branch_id = ${actor.branchId}::uuid`);
  const out: StaffPhotos = new Map();
  for (const r of rows) {
    const privileged = manager || (own !== null && own === r.staff_id);
    const show = r.media_id !== null && (privileged || !r.hidden_any);
    out.set(r.staff_id, {
      photo: show
        ? {
            id: r.media_id!,
            object_path: r.object_path!,
            content_type: r.content_type!,
            byte_size: r.byte_size!,
            small_object_path: r.small_object_path,
          }
        : null,
      ...(privileged ? { photo_hidden: r.hidden_any } : {}),
    });
  }
  return out;
}

/** The rows with their `photo` (signed; null when there is no entry or no link) and, when the entry has it, `photo_hidden`. */
export async function withStaffPhotos(
  store: ObjectStore,
  rows: StaffRow[],
  photos: StaffPhotos,
  now: Date = new Date(),
): Promise<StaffRow[]> {
  const { refs } = await toMediaRefs(
    store,
    rows.flatMap((r) => {
      const photo = photos.get(r.staff_id)?.photo;
      return photo === undefined || photo === null ? [] : [photo];
    }),
    now,
  );
  return rows.map((r) => {
    const entry = photos.get(r.staff_id);
    return {
      ...r,
      photo: entry?.photo ? (refs.get(entry.photo.id) ?? null) : null,
      ...(entry?.photo_hidden === undefined ? {} : { photo_hidden: entry.photo_hidden }),
    };
  });
}
