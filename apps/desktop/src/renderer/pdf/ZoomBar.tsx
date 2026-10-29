import { useT } from '../app/Providers';
import { Button } from '../ui/Button';

/** Zoom as a multiple of "fit to width". 1 is the fit. */
export const ZOOM_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4] as const;

export function stepZoom(zoom: number, direction: 1 | -1): number {
  if (direction === 1) return ZOOM_STEPS.find((z) => z > zoom + 1e-9) ?? zoom;
  return [...ZOOM_STEPS].reverse().find((z) => z < zoom - 1e-9) ?? zoom;
}

/** Zoom out, zoom in and fit to width, shared by the PDF viewer and the image certificate. */
export function ZoomBar({ zoom, onChange }: { zoom: number; onChange: (zoom: number) => void }) {
  const t = useT();
  return (
    <div className="zoombar" role="group">
      <Button variant="quiet" disabled={stepZoom(zoom, -1) === zoom} onClick={() => onChange(stepZoom(zoom, -1))}>
        {t('viewer.zoomOut')}
      </Button>
      <Button variant="quiet" disabled={stepZoom(zoom, 1) === zoom} onClick={() => onChange(stepZoom(zoom, 1))}>
        {t('viewer.zoomIn')}
      </Button>
      <Button variant="quiet" disabled={zoom === 1} onClick={() => onChange(1)}>
        {t('viewer.fit')}
      </Button>
    </div>
  );
}
