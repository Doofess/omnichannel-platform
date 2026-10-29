import { useEffect, useRef, useState } from 'react';
import { useT } from '../app/Providers';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Spinner } from '../ui/Spinner';
import { openPdf, type PdfDocumentHandle } from './pdf';
import { ZoomBar } from './ZoomBar';
import './pdf.css';

/** Width used before the container has been measured (and in tests, where nothing has a layout). */
const FALLBACK_WIDTH = 600;
/** No canvas wider than this many device pixels, so a deep zoom on a large screen cannot exhaust memory. */
const MAX_CANVAS_WIDTH = 4096;

/**
 * Every page of a PDF, one at a time, drawn on a canvas (the phone's `PdfViewer`, with page buttons and zoom for a
 * mouse). Nothing is saved or printed: the bytes stay in memory and only pixels reach the page. A PDF that cannot be
 * opened or drawn shows `certificate.pdfUnreadable` instead of a blank view.
 */
export function PdfViewer({ bytes }: { bytes: Uint8Array }) {
  const t = useT();
  const [doc, setDoc] = useState<PdfDocumentHandle | null>(null);
  const [failed, setFailed] = useState(false);
  const [pageNo, setPageNo] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [width, setWidth] = useState(FALLBACK_WIDTH);
  const [cssSize, setCssSize] = useState<{ w: number; h: number } | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let live = true;
    let opened: PdfDocumentHandle | null = null;
    setDoc(null);
    setFailed(false);
    setPageNo(1);
    // pdf.js takes over the array it is given; the copy keeps `bytes` usable if the effect runs again.
    openPdf(bytes.slice()).then(
      (d) => {
        opened = d;
        if (live) setDoc(d);
        else void d.destroy().catch(() => undefined);
      },
      () => live && setFailed(true),
    );
    return () => {
      live = false;
      void opened?.destroy().catch(() => undefined);
    };
  }, [bytes]);

  useEffect(() => {
    const el = stage.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = () => el.clientWidth > 0 && setWidth(el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [doc]);

  useEffect(() => {
    if (!doc) return;
    let live = true;
    let cancel: (() => void) | null = null;
    void (async () => {
      try {
        const page = await doc.getPage(pageNo);
        const el = canvas.current;
        if (!live || !el) return;
        const cssScale = (width / page.width) * zoom;
        const dpr = window.devicePixelRatio || 1;
        const drawing = page.render(el, Math.min(cssScale * dpr, MAX_CANVAS_WIDTH / page.width));
        cancel = drawing.cancel;
        await drawing.promise;
        if (live) setCssSize({ w: page.width * cssScale, h: page.height * cssScale });
      } catch {
        if (live) setFailed(true);
      }
    })();
    return () => {
      live = false;
      cancel?.();
    };
  }, [doc, pageNo, zoom, width]);

  if (failed) return <Banner tone="danger">{t('certificate.pdfUnreadable')}</Banner>;
  if (!doc) return <Spinner />;
  return (
    <div className="pdfv" data-testid="pdf-viewer">
      <div className="pdfv-bar">
        <Button variant="quiet" disabled={pageNo <= 1} onClick={() => setPageNo(pageNo - 1)}>
          {t('viewer.previousPage')}
        </Button>
        <span className="pdfv-page" aria-live="polite">
          {t('viewer.pageOf', { page: pageNo, total: doc.numPages })}
        </span>
        <Button variant="quiet" disabled={pageNo >= doc.numPages} onClick={() => setPageNo(pageNo + 1)}>
          {t('viewer.nextPage')}
        </Button>
        <ZoomBar zoom={zoom} onChange={setZoom} />
      </div>
      <div className="pdfv-stage" ref={stage}>
        <canvas ref={canvas} style={cssSize ? { inlineSize: cssSize.w, blockSize: cssSize.h } : undefined} />
      </div>
    </div>
  );
}
