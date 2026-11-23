// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { errorMessage, formFor, t } from '@omni/strings';
import { Providers } from '../../src/renderer/app/Providers';
import { FileDrop } from '../../src/renderer/ui/FileDrop';
import { useUpload } from '../../src/renderer/ui/useUpload';
import { buttonByText, cleanup, click, flush, render, stubMatchMedia } from './helpers';

type Result = { ok: true; data: unknown } | { ok: false; problem: { status: number; code: string; fieldErrors: [] } } | { ok: false; network: true };
const chosen = {
  file: { token: 'tok-1', contentType: 'image/jpeg', byteSize: 10, thumbDataUrl: 'data:image/jpeg;base64,AA' },
  preview: null,
  pdf: null,
};

let choose: ReturnType<typeof vi.fn<(kind: string) => Promise<Result>>>;
let fromBytes: ReturnType<typeof vi.fn<(kind: string, bytes: Uint8Array) => Promise<Result>>>;
let upload: ReturnType<typeof vi.fn<(token: string, purpose: string, role: string) => Promise<Result>>>;

beforeEach(() => {
  stubMatchMedia(() => false);
  choose = vi.fn(async () => ({ ok: true, data: chosen }));
  fromBytes = vi.fn(async () => ({ ok: true, data: chosen }));
  upload = vi.fn(async () => ({ ok: true, data: { media_id: 'media-9' } }));
  (window as unknown as { desktop: unknown }).desktop = {
    appVersion: '0.0.0',
    window: { platform: 'win32', setTitleBarTheme: vi.fn().mockResolvedValue(undefined) },
    media: { choose, fromBytes, upload, discard: vi.fn() },
  };
});
afterEach(() => cleanup());

const en = (key: Parameters<typeof t>[0]) => t(key, { lang: 'en', form: formFor(null) });
const he = (key: Parameters<typeof t>[0]) => t(key, { lang: 'he', form: formFor(null) });
const bytesOf = (...n: number[]) => new Uint8Array(n);
function fileOf(bytes: Uint8Array, name: string, type: string): File {
  const f = new File([bytes as BlobPart], name, { type });
  // Older jsdom Files have no arrayBuffer; the drop code calls it.
  if (typeof f.arrayBuffer !== 'function') (f as unknown as { arrayBuffer: () => Promise<ArrayBuffer> }).arrayBuffer = async () => bytes.slice().buffer;
  return f;
}
async function drop(zone: Element, files: File[]) {
  await act(async () => {
    const event = new Event('drop', { bubbles: true, cancelable: true });
    (event as unknown as { dataTransfer: unknown }).dataTransfer = { files, types: ['Files'] };
    zone.dispatchEvent(event);
  });
  await flush(6);
}
const zoneOf = (host: HTMLElement) => host.querySelector('[data-testid="file-drop"]')!;
const alertText = (host: HTMLElement) => host.querySelector('[role="alert"]')?.textContent;

describe('FileDrop', () => {
  it('button calls choose(photo)', async () => {
    const onChosen = vi.fn();
    const host = render(
      <Providers>
        <FileDrop kind="photo" label="Photo" onChosen={onChosen} />
      </Providers>,
    );
    await click(buttonByText(host, 'Choose file'));
    await flush();
    expect(choose).toHaveBeenCalledWith('photo');
    expect(onChosen).toHaveBeenCalledWith(chosen);
  });

  it('a cancelled dialog changes nothing', async () => {
    choose.mockResolvedValueOnce({ ok: true, data: null });
    const onChosen = vi.fn();
    const host = render(
      <Providers>
        <FileDrop kind="certificate" label="File" onChosen={onChosen} />
      </Providers>,
    );
    await click(buttonByText(host, 'Choose file'));
    await flush();
    expect(choose).toHaveBeenCalledWith('certificate');
    expect(onChosen).not.toHaveBeenCalled();
    expect(alertText(host)).toBeUndefined();
  });

  it('a drop of a PNG calls fromBytes with its bytes', async () => {
    const onChosen = vi.fn();
    const host = render(
      <Providers>
        <FileDrop kind="photo" label="Photo" onChosen={onChosen} />
      </Providers>,
    );
    const png = bytesOf(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    await drop(zoneOf(host), [fileOf(png, 'x.png', 'image/png')]);
    expect(fromBytes).toHaveBeenCalledTimes(1);
    expect(fromBytes.mock.calls[0]![0]).toBe('photo');
    expect(Array.from(fromBytes.mock.calls[0]![1])).toEqual(Array.from(png));
    expect(onChosen).toHaveBeenCalledWith(chosen);
    expect(choose).not.toHaveBeenCalled();
  });

  it('a drop of several files takes the first and says so', async () => {
    const onChosen = vi.fn();
    const host = render(
      <Providers>
        <FileDrop kind="photo" label="Photo" onChosen={onChosen} />
      </Providers>,
    );
    await drop(zoneOf(host), [fileOf(bytesOf(1, 2), 'a.jpg', 'image/jpeg'), fileOf(bytesOf(3, 4), 'b.jpg', 'image/jpeg')]);
    expect(fromBytes).toHaveBeenCalledTimes(1);
    expect(Array.from(fromBytes.mock.calls[0]![1])).toEqual([1, 2]);
    expect(host.textContent).toContain(en('media.firstOnly'));
  });

  it('a file over 50 MiB is refused without reading it', async () => {
    const host = render(
      <Providers>
        <FileDrop kind="photo" label="Photo" onChosen={vi.fn()} />
      </Providers>,
    );
    const big = fileOf(bytesOf(1), 'big.jpg', 'image/jpeg');
    Object.defineProperty(big, 'size', { value: 60 * 1_048_576 });
    const read = vi.spyOn(big, 'arrayBuffer');
    await drop(zoneOf(host), [big]);
    expect(read).not.toHaveBeenCalled();
    expect(fromBytes).not.toHaveBeenCalled();
    expect(alertText(host)).toBe(en('media.tooLarge'));
  });

  it("a refusal shows the phone's text", async () => {
    const host = render(
      <Providers>
        <FileDrop kind="photo" label="Photo" onChosen={vi.fn()} />
      </Providers>,
    );
    fromBytes.mockResolvedValueOnce({ ok: false, problem: { status: 413, code: 'MEDIA_TOO_LARGE', fieldErrors: [] } });
    await drop(zoneOf(host), [fileOf(bytesOf(1, 2), 'a.jpg', 'image/jpeg')]);
    expect(alertText(host)).toBe(en('media.tooLarge'));

    fromBytes.mockResolvedValueOnce({ ok: false, problem: { status: 400, code: 'MEDIA_INVALID', fieldErrors: [] } });
    await drop(zoneOf(host), [fileOf(bytesOf(1, 2), 'a.jpg', 'image/jpeg')]);
    expect(alertText(host)).toBe(errorMessage('MEDIA_INVALID', { lang: 'en', form: formFor(null) }));

    choose.mockResolvedValueOnce({ ok: false, network: true });
    await click(buttonByText(host, 'Choose file'));
    await flush();
    expect(alertText(host)).toBe(en('common.networkError'));
  });

  it('shows the phone Hebrew text for a Hebrew user', async () => {
    const host = render(
      <Providers me={{ language: 'he', form_of_address: null }}>
        <FileDrop kind="photo" label="Photo" onChosen={vi.fn()} />
      </Providers>,
    );
    fromBytes.mockResolvedValueOnce({ ok: false, problem: { status: 413, code: 'MEDIA_TOO_LARGE', fieldErrors: [] } });
    await drop(zoneOf(host), [fileOf(bytesOf(1, 2), 'a.jpg', 'image/jpeg')]);
    expect(alertText(host)).toBe(he('media.tooLarge'));
    expect(buttonByText(host, he('media.chooseFile'))).not.toBeNull();
  });

  it('is inert while disabled', async () => {
    const host = render(
      <Providers>
        <FileDrop kind="photo" label="Photo" disabled onChosen={vi.fn()} />
      </Providers>,
    );
    expect(buttonByText(host, 'Choose file')?.disabled).toBe(true);
    await drop(zoneOf(host), [fileOf(bytesOf(1, 2), 'a.jpg', 'image/jpeg')]);
    expect(fromBytes).not.toHaveBeenCalled();
  });

  it('shows what is current beside the control', () => {
    const host = render(
      <Providers>
        <FileDrop kind="photo" label="Photo" current={<span data-testid="cur">now</span>} onChosen={vi.fn()} />
      </Providers>,
    );
    expect(host.querySelector('[data-testid="cur"]')).not.toBeNull();
    expect(host.textContent).toContain('Photo');
  });
});

describe('FileDrop required mark', () => {
  const star = (required: boolean | undefined, disabled?: boolean) => {
    const host = render(
      <Providers>
        <FileDrop kind="photo" label="Photo" onChosen={vi.fn()} {...(required !== undefined ? { required } : {})} {...(disabled ? { disabled } : {})} />
      </Providers>,
    );
    return host.querySelector('.filedrop-label .field-required');
  };

  it('required shows the star on the label', () => {
    expect(star(true)).not.toBeNull();
  });

  it('no star while disabled', () => {
    expect(star(true, true)).toBeNull();
  });

  it('no star by default', () => {
    expect(star(undefined)).toBeNull();
  });
});

describe('useUpload', () => {
  function probe(role: 'trainer' | 'manager') {
    const out: { upload?: ReturnType<typeof useUpload>['upload'] } = {};
    function Probe() {
      out.upload = useUpload(role).upload;
      return null;
    }
    render(
      <Providers>
        <Probe />
      </Providers>,
    );
    return out;
  }
  const ref = { token: 'tok-1', contentType: 'image/jpeg' as const, byteSize: 10, thumbDataUrl: null };

  it('resolves the media_id and passes the role through', async () => {
    const out = probe('manager');
    await expect(out.upload!(ref, 'staff_photo')).resolves.toBe('media-9');
    expect(upload).toHaveBeenCalledWith('tok-1', 'staff_photo', 'manager');
  });

  it('throws a Failure', async () => {
    upload.mockResolvedValueOnce({ ok: false, problem: { status: 502, code: 'UPLOAD_FAILED', fieldErrors: [] } });
    const out = probe('trainer');
    await expect(out.upload!(ref, 'staff_photo')).rejects.toMatchObject({ kind: 'problem', code: 'UPLOAD_FAILED' });
    upload.mockResolvedValueOnce({ ok: false, network: true });
    await expect(out.upload!(ref, 'staff_photo')).rejects.toEqual({ kind: 'network' });
  });
});
