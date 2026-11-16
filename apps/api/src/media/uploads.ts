import {
  DomainError,
  MEDIA_RULES,
  SMALL_MEDIA,
  isSmallPurpose,
  scanImage,
  sniffContentType,
  type MediaPurpose,
} from '@omni/booking-domain';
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
 * type than declared (a `.exe` named image/png), a stored Content-Type unlike the declared one, or a JPEG/PNG that is
 * not a well-formed picture. MEDIA_HAS_METADATA: a JPEG/PNG that carries embedded metadata (D428).
 *
 * A row declared image/jpeg or image/png is read whole, never past min(purpose maximum, declared size), and the checks
 * and the metadata scan run on those bytes, so nothing that was not scanned is attached. Any other row (a PDF) takes
 * the `stat` path and is never read whole; a picture cannot take it, because the sniffed type must equal the declared one.
 */
export async function verifyUpload(store: ObjectStore, row: MediaRow): Promise<{ byteSize: number }> {
  if (row.content_type === 'image/jpeg' || row.content_type === 'image/png') return verifyImage(store, row, row.content_type);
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

async function verifyImage(
  store: ObjectStore,
  row: MediaRow,
  declaredType: 'image/jpeg' | 'image/png',
): Promise<{ byteSize: number }> {
  const rule = MEDIA_RULES[row.purpose];
  if (rule === undefined) throw new DomainError('MEDIA_INVALID');
  const limit = Math.min(rule.maxBytes, row.declared_byte_size);
  if (!Number.isInteger(limit) || limit < 1) throw new DomainError('MEDIA_INVALID');
  const read = await store.read(row.object_path, limit);
  if (read === null) throw new DomainError('MEDIA_NOT_UPLOADED');
  if (read === 'tooLarge') throw new DomainError('MEDIA_INVALID');
  const { bytes, contentType } = read;
  // The same size, sniff and type checks as the stat path, now on the bytes that were read.
  if (bytes.length < 1 || bytes.length > limit) throw new DomainError('MEDIA_INVALID');
  if (sniffContentType(bytes.subarray(0, 16)) !== declaredType) throw new DomainError('MEDIA_INVALID');
  if (contentType !== declaredType) throw new DomainError('MEDIA_INVALID');
  const scan = scanImage(bytes, declaredType);
  if (!scan.ok) throw new DomainError(scan.reason === 'metadata' ? 'MEDIA_HAS_METADATA' : 'MEDIA_INVALID');
  // D429: a small version is at most 480 px on its longest edge; a size the scan could not read is as bad as a big one.
  if (isSmallPurpose(row.purpose)) {
    if (scan.width === null || scan.height === null || Math.max(scan.width, scan.height) > SMALL_MEDIA.maxEdgePx) {
      throw new DomainError('MEDIA_INVALID');
    }
  }
  return { byteSize: bytes.length };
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

/**
 * Retires attached files (a slot was replaced or emptied), and with each one its small version (D429), in the same
 * statement and so with the same `retired_at`. Other states are left as they are, so a repeat is a no-op. The small
 * row is found through the main row's own link, never through an id the caller passes.
 */
export async function retireMedia(tx: Tx, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const list = sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `);
  await tx.execute(sql`
    update app.media_objects set state = 'retired', retired_at = now()
    where state = 'attached'
      and (id in (${list})
           or id in (select small_media_id from app.media_objects where id in (${list}) and small_media_id is not null))`);
}
