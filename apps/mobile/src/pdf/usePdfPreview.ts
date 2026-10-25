import { File } from 'expo-file-system';
import { useCallback } from 'react';
import { writeBase64Jpeg, type LocalFile } from '../media/ports';
import { LocalMediaError } from '../media/prepare';
import { chunkMessages, newRequestId, previewLink } from './bridge';

export const PREVIEW_TIMEOUT_MS = 20_000;

/** Page-1 JPEG of a PDF, drawn by the mounted `PdfEngine`. Every failure is `pdfUnreadable`; a hang ends after 20 s. */
export function usePdfPreview(): { render(file: LocalFile): Promise<LocalFile> } {
  const render = useCallback((file: LocalFile) => renderPreview(file), []);
  return { render };
}

function renderPreview(file: LocalFile): Promise<LocalFile> {
  const link = previewLink;
  const id = newRequestId();
  return new Promise<LocalFile>((resolve, reject) => {
    let base64: string | null = null;
    let started = false;
    let finished = false;
    const finish = (fn: () => void) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      unsubscribe();
      fn();
    };
    const fail = () => finish(() => reject(new LocalMediaError('pdfUnreadable')));
    const start = () => {
      if (started || base64 === null || !link.ready) return;
      started = true;
      for (const m of chunkMessages(id, base64)) link.send(m);
    };
    const timer = setTimeout(fail, PREVIEW_TIMEOUT_MS);
    const unsubscribe = link.subscribe((m) => {
      if (m.t === 'ready') return start();
      if (m.t === 'log' || m.id !== id) return;
      if (m.t === 'error') return fail();
      if (m.t === 'opened') {
        if (m.pages < 1) return fail();
        return link.send({ t: 'render', id, page: 1, width: 800, quality: 0.8 });
      }
      if (m.t === 'rendered') {
        // Settle only after the file is written, so the caller never sees a half-written preview.
        writeBase64Jpeg(m.jpegBase64).then(
          (out) => finish(() => resolve(out)),
          () => fail(),
        );
      }
    });
    new File(file.uri).base64().then(
      (b64) => {
        base64 = b64;
        start();
      },
      () => fail(),
    );
  });
}
