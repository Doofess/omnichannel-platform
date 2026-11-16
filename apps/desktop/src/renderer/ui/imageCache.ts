// The pictures RemoteImage has loaded, as data URLs, keyed by `media_id`. A stored file never changes under its
// `media_id`, so a re-signed link for the same file reuses the entry. The cache belongs to the signed-in session:
// Providers empties it when the session key changes, so the next person at a shared desk sees none of it.
const MAX_ENTRIES = 100;
const cache = new Map<string, string>();
let generation = 0;

export type ImageVariant = 'small' | 'full';
// D429: the 480 px small and the full picture of one `media_id` are different pictures, so they never share an entry.
const keyOf = (mediaId: string, variant: ImageVariant): string => `${mediaId}:${variant}`;

// D432: the entries main was asked to keep on this PC. RemoteImage reads it to know that a picture now shown without
// `keep` (it became hidden) still has a stored copy main must delete.
const keptOnDisk = new Set<string>();

export const cachedImage = (mediaId: string, variant: ImageVariant): string | undefined => cache.get(keyOf(mediaId, variant));

/** True when this session loaded the picture with `keep`, and no load without it has followed. */
export const imageWasKept = (mediaId: string, variant: ImageVariant): boolean => keptOnDisk.has(keyOf(mediaId, variant));

/** Keeps at most 100 pictures; the oldest goes first. `kept` says whether main was asked to keep this one on the PC. */
export function rememberImage(mediaId: string, variant: ImageVariant, dataUrl: string, kept = false): void {
  const key = keyOf(mediaId, variant);
  cache.delete(key);
  cache.set(key, dataUrl);
  if (kept) keptOnDisk.add(key);
  else keptOnDisk.delete(key);
  while (cache.size > MAX_ENTRIES) {
    const oldest = cache.keys().next().value as string;
    cache.delete(oldest);
    keptOnDisk.delete(oldest);
  }
}

/** Counts session ends, so a picture still on its way when one happens can tell that it is stale. */
export const imageCacheGeneration = (): number => generation;

export function clearImageCache(): void {
  cache.clear();
  keptOnDisk.clear();
  generation += 1;
}
