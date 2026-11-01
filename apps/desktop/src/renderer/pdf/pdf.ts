import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

/**
 * The one door to pdf.js (D263). Everything else in the renderer sees only these small shapes, so tests fake this
 * file and the engine can be swapped. The PDF is untrusted (staff upload it, Storage serves it), so pdf.js is kept
 * to drawing pages on a canvas: no scripting or forms, no eval, no network (the CSP allows none), no font loading.
 */
export interface PdfPageHandle {
  /** Page size in PDF points at scale 1. */
  readonly width: number;
  readonly height: number;
  /** Draws the page onto `canvas`, sizing it to `scale` device pixels per point. `cancel` abandons a draw in flight. */
  render(canvas: HTMLCanvasElement, scale: number): { promise: Promise<void>; cancel(): void };
}

export interface PdfDocumentHandle {
  readonly numPages: number;
  getPage(pageNumber: number): Promise<PdfPageHandle>;
  /** Stops the worker and frees the document. Safe to call twice. */
  destroy(): Promise<void>;
}

/** How long opening may take, as the phone's `PREVIEW_TIMEOUT_MS`. */
export const OPEN_TIMEOUT_MS = 20_000;

/** Pictures above this many pixels are skipped instead of decoded (a decompression bomb draws without that image). */
const MAX_IMAGE_PIXELS = 16_000_000;

/**
 * Opens a PDF from its bytes. pdf.js takes over the array it is given, so pass a copy you can lose. Rejects when the
 * file is not a readable PDF (corrupt, password-protected) or does not open within `OPEN_TIMEOUT_MS`.
 */
export async function openPdf(bytes: Uint8Array): Promise<PdfDocumentHandle> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  // The app runs on app://, whose origin is "null": pdf.js then wraps the worker in a blob: URL, which the CSP
  // (script-src 'self') refuses, and falls back to running on the main thread. Starting the module worker here,
  // from the bundled file, keeps it off the page's thread and inside the CSP.
  const worker = new Worker(workerUrl, { type: 'module' });
  const params = {
    data: bytes,
    // pdf.js 6.4.299 has no eval path and ignores this key; kept so the intent survives an upgrade that adds one.
    isEvalSupported: false,
    enableXfa: false,
    // Glyphs are drawn as paths, so no font is ever loaded into the page.
    disableFontFace: true,
    maxImageSize: MAX_IMAGE_PIXELS,
    // No cMapUrl, standardFontDataUrl or wasmUrl: nothing is fetched. The wasm color/JPX decoders need
    // 'wasm-unsafe-eval', which the CSP must not get; a page that needs one draws without that image.
    worker: new pdfjs.PDFWorker({ port: worker as unknown as null }),
  };
  const task = pdfjs.getDocument(params);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const failed = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('pdf open timed out')), OPEN_TIMEOUT_MS);
    worker.addEventListener('error', () => reject(new Error('pdf worker failed')), { once: true });
  });
  // After the race is won nobody awaits `failed`; a later worker error must not surface as an unhandled rejection.
  failed.catch(() => undefined);
  const stop = async () => {
    await task.destroy().catch(() => undefined);
    worker.terminate();
  };
  try {
    const doc = await Promise.race([task.promise, failed]);
    return {
      numPages: doc.numPages,
      async getPage(n) {
        const page = await doc.getPage(n);
        const base = page.getViewport({ scale: 1 });
        return {
          width: base.width,
          height: base.height,
          render(canvas, scale) {
            const viewport = page.getViewport({ scale });
            canvas.width = Math.round(viewport.width);
            canvas.height = Math.round(viewport.height);
            const drawing = page.render({ canvas, viewport, background: 'rgb(255,255,255)' });
            return { promise: drawing.promise, cancel: () => drawing.cancel() };
          },
        };
      },
      destroy: stop,
    };
  } catch (e) {
    await stop();
    throw e;
  } finally {
    clearTimeout(timer);
  }
}
