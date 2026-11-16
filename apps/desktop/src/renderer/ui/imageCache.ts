// The pictures RemoteImage has loaded, as data URLs, keyed by `media_id`. A stored file never changes under its
// `media_id`, so a re-signed link for the same file reuses the entry. The cache belongs to the signed-in session:
// Providers empties it when the session key changes, so the next person at a shared desk sees none of it.
const MAX_ENTRIES = 100;
const cache = new Map<string, string>();
let generation = 0;

export type ImageVariant = 'small' | 'full';
// D429: the 480 px small and the full picture of one `media_id` are different pictures, so they never share an entry.
const keyOf = (mediaId: string, variant: ImageVariant): string => `${mediaId}:${variant}`;

export const cachedImage = (mediaId: string, variant: ImageVariant): string | undefined => cache.get(keyOf(mediaId, variant));

/** Keeps at most 100 pictures; the oldest goes first. */
export function rememberImage(mediaId: string, variant: ImageVariant, dataUrl: string): void {
  const key = keyOf(mediaId, variant);
  cache.delete(key);
  cache.set(key, dataUrl);
  while (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value as string);
}

/** Counts session ends, so a picture still on its way when one happens can tell that it is stale. */
export const imageCacheGeneration = (): number => generation;

export function clearImageCache(): void {
  cache.clear();
  generation += 1;
}
