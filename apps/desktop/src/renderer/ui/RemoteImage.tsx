import type { MediaRef } from '@omni/api-contract';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useBridge } from '../app/Providers';
import { cachedImage, imageCacheGeneration, imageWasKept, rememberImage, type ImageVariant } from './imageCache';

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
  variant = 'full',
  keep = false,
}: {
  media: MediaRef | null;
  /** `small` (the 480 px version, `small_url ?? url`) only where the picture is drawn at 360 CSS px or less (D429). */
  variant?: ImageVariant | undefined;
  /**
   * D432: main also keeps the picture on this PC, encrypted, across sessions. Opt-in: pass it for staff photos, card
   * backgrounds, certificate previews, the branch background and gallery pictures, and never when the card or the
   * picture itself is marked hidden (then main also deletes any stored copy). Default false.
   */
  keep?: boolean | undefined;
  alt: string;
  /** Shown when there is no picture, while it loads, and when it cannot be shown (initials, a placeholder). */
  fallback: ReactNode;
  onExpired?: (() => void) | undefined;
  className?: string | undefined;
}) {
  const bridge = useBridge();
  const link = media ? (variant === 'small' ? (media.small_url ?? media.url) : media.url) : null;
  const key = media ? `${media.media_id}:${variant}\n${link}` : null;
  const [outcome, setOutcome] = useState<{ key: string; dataUrl: string } | null>(null);
  const reported = useRef<string | null>(null);
  const expiredRef = useRef(onExpired);
  expiredRef.current = onExpired;

  const kept = keep === true;
  useEffect(() => {
    if (!media || key === null || link === null) return;
    // A picture in memory needs no load, except one main was asked to keep that is now shown without `keep` (it became
    // hidden): main must hear of it once more, because only that load deletes the stored copy (D432).
    if (cachedImage(media.media_id, variant) !== undefined && (kept || !imageWasKept(media.media_id, variant))) return;
    let live = true;
    const generation = imageCacheGeneration();
    void bridge.media.image(link, kept).then(
      (result) => {
        // The session ended while this was on its way: drop it instead of showing it to the next account.
        if (!live || generation !== imageCacheGeneration()) return;
        if (result.ok) {
          rememberImage(media.media_id, variant, result.data, kept);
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
  }, [bridge, key, kept]); // eslint-disable-line react-hooks/exhaustive-deps -- `key` is media_id, variant and the link

  const src = media ? (cachedImage(media.media_id, variant) ?? (outcome?.key === key ? outcome.dataUrl : undefined)) : undefined;
  if (!src) return <>{fallback}</>;
  return <img src={src} alt={alt} className={className} draggable={false} />;
}
