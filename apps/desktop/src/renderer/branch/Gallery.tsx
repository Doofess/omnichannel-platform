import type { MediaRef } from '@omni/api-contract';
import { useState } from 'react';
import { useT } from '../app/Providers';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { RemoteImage } from '../ui/RemoteImage';

/** A grid of branch pictures; a tile opens the viewer at that picture, with previous and next. */
export function Gallery({ items, onImageExpired }: { items: readonly MediaRef[]; onImageExpired: () => void }) {
  const t = useT();
  const [index, setIndex] = useState<number | null>(null);
  if (items.length === 0) return null;
  const label = (i: number) => `${t('branch.gallery')} ${i + 1}`;
  const shown = index === null ? null : items[index];
  return (
    <section className="gallery" aria-labelledby="gallery-title">
      <h2 id="gallery-title" className="br-subtitle">
        {t('branch.gallery')}
      </h2>
      <div className="gallery-grid">
        {items.map((m, i) => (
          <button key={m.media_id} type="button" className="gallery-tile" data-testid={`gallery-tile-${i}`} aria-label={label(i)} onClick={() => setIndex(i)}>
            <RemoteImage media={m} variant="small" keep alt="" fallback={null} onExpired={onImageExpired} />
          </button>
        ))}
      </div>
      {index !== null && shown ? (
        <Dialog
          open
          size="wide"
          title={`${label(index)} / ${items.length}`}
          onClose={() => setIndex(null)}
          actions={
            <>
              <Button disabled={index === 0} onClick={() => setIndex(index - 1)}>
                {t('viewer.previous')}
              </Button>
              <Button disabled={index === items.length - 1} onClick={() => setIndex(index + 1)}>
                {t('viewer.next')}
              </Button>
            </>
          }
        >
          <div className="gallery-view">
            <RemoteImage key={shown.media_id} media={shown} keep alt={label(index)} fallback={null} onExpired={onImageExpired} />
          </div>
        </Dialog>
      ) : null}
    </section>
  );
}
