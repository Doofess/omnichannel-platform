import type { MediaRef } from '@omni/api-contract';
import type { MediaContentType } from '@omni/booking-domain/profile';
import { useEffect, useState } from 'react';
import { useBridge } from '../app/Providers';

type Loaded = { key: string; status: 'ready' | 'failed'; bytes?: Uint8Array; contentType?: MediaContentType };

/**
 * A stored JPEG, PNG or PDF as bytes, fetched by main (D265). Nothing is cached: the caller renders the bytes
 * (the PDF viewer). A new link, or none, starts over; `failed` covers an expired link, a refusal and no network.
 */
export function useRemoteFile(media: MediaRef | null): {
  status: 'loading' | 'ready' | 'failed';
  bytes?: Uint8Array;
  contentType?: MediaContentType;
} {
  const bridge = useBridge();
  const key = media ? `${media.media_id}\n${media.url}` : null;
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    if (!media || key === null) return;
    let live = true;
    void bridge.media.file(media.url).then(
      (result) => {
        if (!live) return;
        setLoaded(result.ok ? { key, status: 'ready', bytes: result.data.bytes, contentType: result.data.contentType } : { key, status: 'failed' });
      },
      () => live && setLoaded({ key, status: 'failed' }),
    );
    return () => {
      live = false;
    };
  }, [bridge, key]); // eslint-disable-line react-hooks/exhaustive-deps -- `key` is media_id plus url

  if (key === null) return { status: 'failed' };
  if (loaded?.key !== key) return { status: 'loading' };
  return loaded.status === 'ready' ? { status: 'ready', bytes: loaded.bytes!, contentType: loaded.contentType! } : { status: 'failed' };
}
