import { DomainError, MEDIA_RULES, sniffContentType, type MediaPurpose } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import type { ActorContext, Tx } from '../db/client.js';
import type { ObjectStore } from './store.js';

// Checking an upload and attaching it to a slot (plan 16, ruling 10 and 11; D229, D230). The signed upload URL lets the
// client write any bytes it likes, so nothing is trusted until the object has been looked at: `verifyUpload` reads the
// stored object's size, type and first bytes (a store call, so before the write transaction opens), and `attachMedia`
// then moves the pending row to `attached` inside that transaction.

/** The columns of a media_objects row that the check needs. */
export interface MediaRow {
  purpose: MediaPurpose;
  content_type: string;
  declared_byte_size: number;
  object_path: string;
}

/**
 * Looks at the stored object and returns its real size.
 * MEDIA_NOT_UPLOADED: no object. MEDIA_INVALID: larger than the purpose allows or than declared, magic bytes of another
 * type than declared (a `.exe` named image/png), or a stored Content-Type unlike the declared one.
 */
export async function verifyUpload(store: ObjectStore, row: MediaRow): Promise<{ byteSize: number }> {
  const stat = await store.stat(row.object_path);
  if (stat === null) throw new DomainError('MEDIA_NOT_UPLOADED');
  const rule = MEDIA_RULES[row.purpose];
  if (rule === undefined) throw new DomainError('MEDIA_INVALID');
  if (stat.byteSize < 1 || stat.byteSize > rule.maxBytes || stat.byteSize > row.declared_byte_size) {
    throw new DomainError('MEDIA_INVALID');
  }
  if (sniffContentType(stat.head) !== row.content_type) throw new DomainError('MEDIA_INVALID');
  if (stat.contentType !== row.content_type) throw new DomainError('MEDIA_INVALID');
  return { byteSize: stat.byteSize };
}

/**
 * Attaches the actor's own pending upload of `purpose` (once): locks the row, sets `attached`, the checked size and the
 * time. Anything else (unknown, another branch's, another account's, another purpose, not pending) is MEDIA_INVALID and
 * changes nothing. The caller puts the row into its slot in the same transaction.
 */
export async function attachMedia(
  tx: Tx,
  actor: ActorContext,
  mediaId: string,
  purpose: MediaPurpose,
  byteSize: number,
): Promise<{ objectPath: string }> {
  const rows = await tx.execute<{ purpose: string; state: string; uploader: string; object_path: string }>(sql`
    select purpose, state, uploaded_by_account_id::text as uploader, object_path
    from app.media_objects where id = ${mediaId}::uuid for update`);
  const row = rows[0];
  if (row === undefined || row.state !== 'pending' || row.purpose !== purpose || row.uploader !== actor.accountId) {
    throw new DomainError('MEDIA_INVALID');
  }
  await tx.execute(sql`
    update app.media_objects set state = 'attached', byte_size = ${byteSize}, attached_at = now()
    where id = ${mediaId}::uuid`);
  return { objectPath: row.object_path };
}

/** Retires attached files (a slot was replaced or emptied). Other states are left as they are, so a repeat is a no-op. */
export async function retireMedia(tx: Tx, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await tx.execute(sql`
    update app.media_objects set state = 'retired', retired_at = now()
    where state = 'attached' and id in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})`);
}
