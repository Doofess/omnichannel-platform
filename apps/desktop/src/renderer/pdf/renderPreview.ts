import { openPdf, type PdfDocumentHandle } from './pdf';

/** The phone's `PREVIEW_TIMEOUT_MS` / page-1 width / JPEG quality (`usePdfPreview`). */
export const PREVIEW_TIMEOUT_MS = 20_000;
export const PREVIEW_WIDTH = 800;
export const PREVIEW_QUALITY = 0.8;
/** A page more than ten times taller than wide is not a certificate; refusing it also bounds the canvas. */
const MAX_PREVIEW_HEIGHT = PREVIEW_WIDTH * 10;

/** Every failure of the preview, as the phone's `LocalMediaError('pdfUnreadable')`. */
export class PdfUnreadableError extends Error {
  readonly kind = 'pdfUnreadable';
  constructor() {
    super('pdfUnreadable');
    this.name = 'PdfUnreadableError';
  }
}

/**
 * Page 1 of a PDF as a JPEG, 800 px wide at quality 0.8 on a white background. Every failure (corrupt or
 * password-protected file, no pages, a failed draw, a canvas that will not encode) is `pdfUnreadable`, and a hang ends
 * after 20 s. The bytes are copied: pdf.js takes over the array it opens.
 */
export function renderPdfPage1(bytes: Uint8Array): Promise<Uint8Array> {
  return new Promise<Uint8Array>((resolve, reject) => {
    let doc: PdfDocumentHandle | null = null;
    let finished = false;
    const finish = (fn: () => void) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      void doc?.destroy().catch(() => undefined);
      fn();
    };
    const fail = () => finish(() => reject(new PdfUnreadableError()));
    const timer = setTimeout(fail, PREVIEW_TIMEOUT_MS);
    void (async () => {
      const opened = await openPdf(bytes.slice());
      // A timeout that already fired must not leave the document open.
      if (finished) return void opened.destroy().catch(() => undefined);
      doc = opened;
      if (opened.numPages < 1) return fail();
      const page = await opened.getPage(1);
      const scale = PREVIEW_WIDTH / page.width;
      if (!Number.isFinite(scale) || page.height * scale > MAX_PREVIEW_HEIGHT) return fail();
      const canvas = document.createElement('canvas');
      const drawing = page.render(canvas, scale);
      try {
        await drawing.promise;
      } catch (e) {
        drawing.cancel();
        throw e;
      }
      const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', PREVIEW_QUALITY));
      if (!blob) return fail();
      const out = new Uint8Array(await blob.arrayBuffer());
      finish(() => resolve(out));
    })().catch(fail);
  });
}
