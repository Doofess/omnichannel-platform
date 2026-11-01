import type { MediaRef } from '@omni/api-contract';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useBridge } from '../app/Providers';
import { cachedImage, imageCacheGeneration, rememberImage } from './imageCache';

/**
 * A stored picture (the phone's MediaImage). The renderer has no network access, so main fetches the signed link
 * and answers a data URL (D265). Pictures are cached by `media_id`. When Storage no longer honours the link
 * (MEDIA_EXPIRED) the fallback shows and `onExpired` fires once per `media_id` and link, so the screen can read its
 * data again; a new link for the same file then loads. The same link never loads twice, so there is no loop.
 */
export function RemoteImage({
  media,
  alt,
  fallback,
  onExpired,
  className,
}: {
  media: MediaRef | null;
  alt: string;
  /** Shown when there is no picture, while it loads, and when it cannot be shown (initials, a placeholder). */
  fallback: ReactNode;
  onExpired?: (() => void) | undefined;
  className?: string | undefined;
}) {
  const bridge = useBridge();
  const key = media ? `${media.media_id}\n${media.url}` : null;
  const [outcome, setOutcome] = useState<{ key: string; dataUrl: string } | null>(null);
  const reported = useRef<string | null>(null);
  const expiredRef = useRef(onExpired);
  expiredRef.current = onExpired;

  useEffect(() => {
    if (!media || key === null || cachedImage(media.media_id) !== undefined) return;
    let live = true;
    const generation = imageCacheGeneration();
    void bridge.media.image(media.url).then(
      (result) => {
        // The session ended while this was on its way: drop it instead of showing it to the next account.
        if (!live || generation !== imageCacheGeneration()) return;
        if (result.ok) {
          rememberImage(media.media_id, result.data);
          setOutcome({ key, dataUrl: result.data });
        } else if ('problem' in result && result.problem.code === 'MEDIA_EXPIRED' && reported.current !== key) {
          reported.current = key;
          expiredRef.current?.();
        }
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [bridge, key]); // eslint-disable-line react-hooks/exhaustive-deps -- `key` is media_id plus url

  const src = media ? (cachedImage(media.media_id) ?? (outcome?.key === key ? outcome.dataUrl : undefined)) : undefined;
  if (!src) return <>{fallback}</>;
  return <img src={src} alt={alt} className={className} draggable={false} />;
}
