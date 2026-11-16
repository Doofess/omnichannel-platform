import type { MediaRef } from '@omni/api-contract';
import { DomainError, PROFILE_LIMITS } from '@omni/booking-domain';
import type { ObjectStore } from './store.js';

// Signed read links for a response (plan 16; D230): one store call per response, 15 minutes.

export interface MediaReadRow {
  id: string;
  object_path: string;
  content_type: string;
  byte_size: number;
  /**
   * The small version's object path (D429), when the row has one that is attached. Optional: operation rows stored
   * before D429 have no such key, and a row with none renders `small_url: null`.
   */
  small_object_path?: string | null;
}

/** The links by media id, and whether every row got one (plan 17, ruling 2: editors lock their file controls when not). */
export interface SignedMedia {
  refs: Map<string, MediaRef>;
  complete: boolean;
}

/**
 * MediaRefs by media id. A row whose object the store does not know is left out of the map. Callers pass only rows
 * the reader may see: a hidden file never gets a link, and neither does its small version. A row's small path is signed
 * in the same call as the main path; `small_url` is null when there is no path or the store does not know the object,
 * and `complete` counts main rows only. When Storage is unavailable the map is empty (one warning, no
 * paths): the page renders without images instead of failing. Any other error still throws. `complete` is false when
 * Storage was unavailable or any row got no link, so a screen can tell a missing picture from one that is not there.
 */
export async function toMediaRefs(
  store: ObjectStore,
  rows: readonly MediaReadRow[],
  now: Date = new Date(),
): Promise<SignedMedia> {
  const out = new Map<string, MediaRef>();
  if (rows.length === 0) return { refs: out, complete: true };
  const ttl = PROFILE_LIMITS.readUrlTtlSeconds;
  let urls: Map<string, string>;
  try {
    urls = await store.signReads(
      rows.flatMap((r) => (r.small_object_path ? [r.object_path, r.small_object_path] : [r.object_path])),
      ttl,
    );
  } catch (err) {
    if (err instanceof DomainError && err.code === 'STORAGE_UNAVAILABLE') {
      console.warn('media: signing read links failed (STORAGE_UNAVAILABLE), rendering without images');
      return { refs: out, complete: false };
    }
    throw err;
  }
  const expiresAt = new Date(now.getTime() + ttl * 1000).toISOString();
  for (const r of rows) {
    const url = urls.get(r.object_path);
    if (url !== undefined) {
      const smallUrl = r.small_object_path ? urls.get(r.small_object_path) : undefined;
      out.set(r.id, {
        media_id: r.id,
        url,
        expires_at: expiresAt,
        content_type: r.content_type,
        byte_size: r.byte_size,
        small_url: smallUrl ?? null,
      });
    }
  }
  return { refs: out, complete: rows.every((r) => out.has(r.id)) };
}
