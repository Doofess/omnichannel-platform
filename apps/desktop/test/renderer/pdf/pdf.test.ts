// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { renderPdfPage1 } from '../../../src/renderer/pdf/renderPreview';
import { openPdf } from '../../../src/renderer/pdf/pdf';

// pdf.js itself is faked at the `pdf.ts` seam: jsdom has no canvas, and the real engine is checked in the built app.
vi.mock('../../../src/renderer/pdf/pdf', () => ({ openPdf: vi.fn() }));

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

type Seen = { scale: number; width: number; type?: string | undefined; quality?: unknown };
let seen: Seen[];
let destroy: Mock<() => Promise<void>>;

function fakeDocument(pages = 3, size = { width: 600, height: 800 }, draw: () => Promise<void> = () => Promise.resolve()) {
  destroy = vi.fn(async () => undefined);
  return {
    numPages: pages,
    destroy,
    getPage: vi.fn(async () => ({
      width: size.width,
      height: size.height,
      render: (canvas: HTMLCanvasElement, scale: number) => {
        canvas.width = Math.round(size.width * scale);
        canvas.height = Math.round(size.height * scale);
        seen.push({ scale, width: canvas.width });
        return { promise: draw(), cancel: vi.fn() };
      },
    })),
  };
}

beforeEach(() => {
  seen = [];
  HTMLCanvasElement.prototype.toBlob = function (cb: BlobCallback, type?: string, quality?: unknown) {
    const last = seen[seen.length - 1];
    if (last) Object.assign(last, { type, quality });
    cb(new Blob([JPEG], { type: 'image/jpeg' }));
  };
});
afterEach(() => {
  vi.useRealTimers();
  vi.mocked(openPdf).mockReset();
});

describe('renderPdfPage1', () => {
  it('renders page 1 at 800 px and returns JPEG bytes', async () => {
    const doc = fakeDocument();
    vi.mocked(openPdf).mockResolvedValue(doc);
    const out = await renderPdfPage1(new Uint8Array([1, 2, 3]));
    expect(doc.getPage).toHaveBeenCalledWith(1);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.width).toBe(800);
    expect(seen[0]!.scale).toBeCloseTo(800 / 600);
    expect(seen[0]).toMatchObject({ type: 'image/jpeg', quality: 0.8 });
    expect([...out]).toEqual([...JPEG]);
    expect(destroy).toHaveBeenCalled();
  });

  it('a corrupt PDF rejects with pdfUnreadable', async () => {
    vi.mocked(openPdf).mockRejectedValue(new Error('Invalid PDF structure'));
    await expect(renderPdfPage1(new Uint8Array([1]))).rejects.toThrow('pdfUnreadable');
  });

  it('a PDF with no pages, a failed draw and a page too tall all reject with pdfUnreadable', async () => {
    vi.mocked(openPdf).mockResolvedValueOnce(fakeDocument(0));
    await expect(renderPdfPage1(new Uint8Array([1]))).rejects.toThrow('pdfUnreadable');
    expect(destroy).toHaveBeenCalled();
    vi.mocked(openPdf).mockResolvedValueOnce(fakeDocument(1, { width: 600, height: 800 }, () => Promise.reject(new Error('draw'))));
    await expect(renderPdfPage1(new Uint8Array([1]))).rejects.toThrow('pdfUnreadable');
    expect(destroy).toHaveBeenCalled();
    vi.mocked(openPdf).mockResolvedValueOnce(fakeDocument(1, { width: 10, height: 100_000 }));
    await expect(renderPdfPage1(new Uint8Array([1]))).rejects.toThrow('pdfUnreadable');
    expect(seen).toHaveLength(1); // only the failed draw reached render: the tall page was refused before drawing
  });

  it('a hang rejects after 20 s', async () => {
    vi.useFakeTimers();
    vi.mocked(openPdf).mockReturnValue(new Promise(() => {}));
    let outcome = 'pending';
    const p = renderPdfPage1(new Uint8Array([1])).then(
      () => (outcome = 'resolved'),
      (e: Error) => (outcome = e.message),
    );
    await vi.advanceTimersByTimeAsync(19_999);
    expect(outcome).toBe('pending');
    await vi.advanceTimersByTimeAsync(1);
    await p;
    expect(outcome).toBe('pdfUnreadable');
  });

  it('hands pdf.js a copy: it takes over the bytes it is given', async () => {
    vi.mocked(openPdf).mockResolvedValue(fakeDocument());
    const input = new Uint8Array([9, 8, 7]);
    await renderPdfPage1(input);
    expect(vi.mocked(openPdf).mock.calls[0]![0]).not.toBe(input);
    expect([...input]).toEqual([9, 8, 7]);
  });
});
