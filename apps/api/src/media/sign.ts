import type { MediaRef } from '@omni/api-contract';
import { PROFILE_LIMITS } from '@omni/booking-domain';
import type { ObjectStore } from './store.js';

// Signed read links for a response (plan 16; D230): one store call per response, 15 minutes.

export interface MediaReadRow {
  id: string;
  object_path: string;
  content_type: string;
  byte_size: number;
}

/**
 * MediaRefs by media id. A row whose object the store does not know is left out of the map. Callers pass only rows
 * the reader may see: a hidden file never gets a link.
 */
export async function toMediaRefs(
  store: ObjectStore,
  rows: readonly MediaReadRow[],
  now: Date = new Date(),
): Promise<Map<string, MediaRef>> {
  const out = new Map<string, MediaRef>();
  if (rows.length === 0) return out;
  const ttl = PROFILE_LIMITS.readUrlTtlSeconds;
  const urls = await store.signReads(
    rows.map((r) => r.object_path),
    ttl,
  );
  const expiresAt = new Date(now.getTime() + ttl * 1000).toISOString();
  for (const r of rows) {
    const url = urls.get(r.object_path);
    if (url !== undefined) {
      out.set(r.id, { media_id: r.id, url, expires_at: expiresAt, content_type: r.content_type, byte_size: r.byte_size });
    }
  }
  return out;
}
