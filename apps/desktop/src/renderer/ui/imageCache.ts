// The pictures RemoteImage has loaded, as data URLs, keyed by `media_id`. A stored file never changes under its
// `media_id`, so a re-signed link for the same file reuses the entry. The cache belongs to the signed-in session:
// Providers empties it when the session key changes, so the next person at a shared desk sees none of it.
const MAX_ENTRIES = 100;
const cache = new Map<string, string>();
let generation = 0;

export const cachedImage = (mediaId: string): string | undefined => cache.get(mediaId);

/** Keeps at most 100 pictures; the oldest goes first. */
export function rememberImage(mediaId: string, dataUrl: string): void {
  cache.delete(mediaId);
  cache.set(mediaId, dataUrl);
  while (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value as string);
}

/** Counts session ends, so a picture still on its way when one happens can tell that it is stale. */
export const imageCacheGeneration = (): number => generation;

export function clearImageCache(): void {
  cache.clear();
  generation += 1;
}
