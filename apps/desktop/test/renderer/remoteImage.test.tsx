// @vitest-environment jsdom
import type { MediaRef } from '@omni/api-contract';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Providers } from '../../src/renderer/app/Providers';
import { clearImageCache } from '../../src/renderer/ui/imageCache';
import { RemoteImage } from '../../src/renderer/ui/RemoteImage';
import { useRemoteFile } from '../../src/renderer/ui/useRemoteFile';
import { cleanup, flush, render, stubMatchMedia } from './helpers';

type Result = { ok: true; data: unknown } | { ok: false; problem: { status: number; code: string; fieldErrors: [] } } | { ok: false; network: true };
const expired: Result = { ok: false, problem: { status: 410, code: 'MEDIA_EXPIRED', fieldErrors: [] } };
const dataUrl = (n: number) => `data:image/jpeg;base64,AAA${n}`;

const ref = (media_id: string, url: string): MediaRef => ({
  media_id,
  url,
  expires_at: '2026-10-28T12:15:00.000Z',
  content_type: 'image/jpeg',
  byte_size: 10,
});

let image: ReturnType<typeof vi.fn<(url: string, keep?: boolean) => Promise<Result>>>;
let file: ReturnType<typeof vi.fn<(url: string) => Promise<Result>>>;

beforeEach(() => {
  stubMatchMedia(() => false);
  clearImageCache();
  image = vi.fn(async () => ({ ok: true, data: dataUrl(1) }));
  file = vi.fn(async () => ({ ok: true, data: { contentType: 'application/pdf', bytes: new Uint8Array([1, 2]) } }));
  (window as unknown as { desktop: unknown }).desktop = {
    appVersion: '0.0.0',
    window: { platform: 'win32', setTitleBarTheme: vi.fn().mockResolvedValue(undefined) },
    media: { image, file },
  };
});
afterEach(() => cleanup());

const mounted: Root[] = [];
function mount(ui: ReactNode) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push(root);
  act(() => root.render(ui));
  return { host, rerender: (next: ReactNode) => act(() => root.render(next)) };
}
afterEach(() => {
  for (const root of mounted.splice(0)) act(() => root.unmount());
});

const img = (host: HTMLElement) => host.querySelector('img');

describe('RemoteImage', () => {
  it('shows the data URL', async () => {
    const host = render(<RemoteImage media={ref('m1', 'https://s/a')} alt="Dana" fallback={<span data-testid="fb">DL</span>} />);
    await flush();
    expect(image).toHaveBeenCalledWith('https://s/a', false);
    expect(img(host)?.getAttribute('src')).toBe(dataUrl(1));
    expect(img(host)?.getAttribute('alt')).toBe('Dana');
    expect(host.querySelector('[data-testid="fb"]')).toBeNull();
  });

  it('variant small loads small_url, caches under media_id:small and falls back to url', async () => {
    const withSmall: MediaRef = { ...ref('m1', 'https://s/full'), small_url: 'https://s/small' };
    const host = render(<RemoteImage media={withSmall} variant="small" alt="" fallback={null} />);
    await flush();
    expect(image).toHaveBeenCalledWith('https://s/small', false);
    expect(img(host)?.getAttribute('src')).toBe(dataUrl(1));
    cleanup();
    // A full-size request for the same media_id does not get the small picture.
    image.mockResolvedValueOnce({ ok: true, data: dataUrl(2) });
    const full = render(<RemoteImage media={withSmall} alt="" fallback={null} />);
    await flush();
    expect(image).toHaveBeenLastCalledWith('https://s/full', false);
    expect(img(full)?.getAttribute('src')).toBe(dataUrl(2));
    cleanup();
    // The small one is cached under its own key.
    render(<RemoteImage media={withSmall} variant="small" alt="" fallback={null} />);
    await flush();
    expect(image).toHaveBeenCalledTimes(2);
    cleanup();
    // No small_url (or null): the full link.
    for (const small_url of [undefined, null]) {
      image.mockClear();
      const m: MediaRef = { ...ref(`n${String(small_url)}`, 'https://s/only'), ...(small_url === null ? { small_url } : {}) };
      render(<RemoteImage media={m} variant="small" alt="" fallback={null} />);
      await flush();
      expect(image).toHaveBeenCalledWith('https://s/only', false);
      cleanup();
    }
  });

  it('asks main to keep the picture only when keep is set (D432)', async () => {
    render(<RemoteImage media={ref('k1', 'https://s/kept')} keep alt="" fallback={null} />);
    render(<RemoteImage media={ref('k2', 'https://s/default')} alt="" fallback={null} />);
    render(<RemoteImage media={ref('k3', 'https://s/off')} keep={false} alt="" fallback={null} />);
    await flush();
    expect(image).toHaveBeenCalledWith('https://s/kept', true);
    expect(image).toHaveBeenCalledWith('https://s/default', false);
    expect(image).toHaveBeenCalledWith('https://s/off', false);
  });

  it('a kept picture that stops being kept goes to main once more, so its stored copy is deleted (D432)', async () => {
    const media = ref('h1', 'https://s/photo');
    const { host, rerender } = mount(<RemoteImage media={media} keep alt="" fallback={null} />);
    await flush();
    expect(image.mock.calls).toEqual([['https://s/photo', true]]);
    // The picture became hidden: it is in the renderer's memory, but main must still hear `keep` false.
    rerender(<RemoteImage media={media} keep={false} alt="" fallback={null} />);
    await flush();
    expect(image.mock.calls).toEqual([['https://s/photo', true], ['https://s/photo', false]]);
    expect(img(host)?.getAttribute('src')).toBe(dataUrl(1));
    // Once main was told, later renders and other screens come from memory.
    rerender(<RemoteImage media={ref('h1', 'https://s/photo-resigned')} keep={false} alt="" fallback={null} />);
    render(<RemoteImage media={media} keep={false} alt="" fallback={null} />);
    await flush();
    expect(image).toHaveBeenCalledTimes(2);
  });

  it('another screen that shows a kept picture without keep also tells main', async () => {
    render(<RemoteImage media={ref('h2', 'https://s/a')} keep alt="" fallback={null} />);
    await flush();
    render(<RemoteImage media={ref('h2', 'https://s/a2')} alt="" fallback={null} />);
    await flush();
    expect(image.mock.calls).toEqual([['https://s/a', true], ['https://s/a2', false]]);
  });

  it('a picture loaded without keep stays in memory when keep changes', async () => {
    const media = ref('h3', 'https://s/b');
    const { rerender } = mount(<RemoteImage media={media} alt="" fallback={null} />);
    await flush();
    rerender(<RemoteImage media={media} keep alt="" fallback={null} />);
    rerender(<RemoteImage media={media} keep={false} alt="" fallback={null} />);
    await flush();
    expect(image.mock.calls).toEqual([['https://s/b', false]]);
  });

  it('shows the fallback when there is no picture, without calling main', async () => {
    const host = render(<RemoteImage media={null} alt="Dana" fallback={<span data-testid="fb">DL</span>} />);
    await flush();
    expect(host.querySelector('[data-testid="fb"]')).not.toBeNull();
    expect(image).not.toHaveBeenCalled();
  });

  it('on MEDIA_EXPIRED shows the fallback and calls onExpired once; a new url for the same media_id loads', async () => {
    image.mockResolvedValueOnce(expired);
    const onExpired = vi.fn();
    const Page = ({ url }: { url: string }) => (
      <RemoteImage media={ref('m1', url)} alt="Dana" fallback={<span data-testid="fb">DL</span>} onExpired={onExpired} />
    );
    const { host, rerender } = mount(<Page url="https://s/old" />);
    await flush();
    expect(host.querySelector('[data-testid="fb"]')).not.toBeNull();
    expect(img(host)).toBeNull();
    expect(onExpired).toHaveBeenCalledTimes(1);

    // The same pair again (a parent re-render with the same link) never loops.
    rerender(<Page url="https://s/old" />);
    await flush();
    expect(onExpired).toHaveBeenCalledTimes(1);
    expect(image).toHaveBeenCalledTimes(1);

    rerender(<Page url="https://s/new" />);
    await flush();
    expect(image).toHaveBeenLastCalledWith('https://s/new', false);
    expect(img(host)?.getAttribute('src')).toBe(dataUrl(1));
    expect(onExpired).toHaveBeenCalledTimes(1);
  });

  it('calls onExpired again for a different url of the same media_id that also expires', async () => {
    image.mockResolvedValueOnce(expired).mockResolvedValueOnce(expired);
    const onExpired = vi.fn();
    const Page = ({ url }: { url: string }) => <RemoteImage media={ref('m1', url)} alt="" fallback={null} onExpired={onExpired} />;
    const { rerender } = mount(<Page url="https://s/1" />);
    await flush();
    rerender(<Page url="https://s/2" />);
    await flush();
    expect(onExpired).toHaveBeenCalledTimes(2);
  });

  it('a picture already loaded for the media_id comes from the cache, a changed link does not reload it', async () => {
    render(<RemoteImage media={ref('m1', 'https://s/a')} alt="" fallback={null} />);
    await flush();
    cleanup();
    const host = render(<RemoteImage media={ref('m1', 'https://s/b')} alt="" fallback={null} />);
    await flush();
    expect(image).toHaveBeenCalledTimes(1);
    expect(img(host)?.getAttribute('src')).toBe(dataUrl(1));
  });

  it('keeps at most 100 pictures, the oldest goes first', async () => {
    let n = 0;
    image.mockImplementation(async () => ({ ok: true, data: dataUrl(n++) }));
    for (let i = 0; i < 101; i += 1) {
      render(<RemoteImage media={ref(`m${i}`, `https://s/${i}`)} alt="" fallback={null} />);
      await flush();
      cleanup();
    }
    expect(image).toHaveBeenCalledTimes(101);
    render(<RemoteImage media={ref('m100', 'https://s/100')} alt="" fallback={null} />);
    await flush();
    expect(image).toHaveBeenCalledTimes(101); // newest: cached
    cleanup();
    render(<RemoteImage media={ref('m0', 'https://s/0')} alt="" fallback={null} />);
    await flush();
    expect(image).toHaveBeenCalledTimes(102); // oldest: evicted
  });

  it('a network failure shows the fallback and does not call onExpired', async () => {
    image.mockResolvedValueOnce({ ok: false, network: true });
    const onExpired = vi.fn();
    const host = render(<RemoteImage media={ref('m1', 'https://s/a')} alt="" fallback={<b data-testid="fb" />} onExpired={onExpired} />);
    await flush();
    expect(host.querySelector('[data-testid="fb"]')).not.toBeNull();
    expect(onExpired).not.toHaveBeenCalled();
  });
});

describe('the image cache belongs to the session', () => {
  const shown = (key: string | null) => (
    <Providers sessionKey={key}>
      <RemoteImage media={ref('m1', 'https://s/a')} alt="" fallback={null} />
    </Providers>
  );

  it('is emptied when the session key changes', async () => {
    const { rerender } = mount(shown('acct-1'));
    await flush();
    expect(image).toHaveBeenCalledTimes(1);
    rerender(<Providers sessionKey="acct-1"><span /></Providers>);
    rerender(shown('acct-1'));
    await flush();
    expect(image).toHaveBeenCalledTimes(1); // same session: cached

    rerender(<Providers sessionKey="acct-1"><span /></Providers>);
    rerender(shown('acct-2')); // the picture remounts under the new key in the same commit
    await flush();
    expect(image).toHaveBeenCalledTimes(2); // another account never sees the last one's pictures
  });

  it('a picture that arrives after the session ended is not kept for the next one', async () => {
    let finish: (r: Result) => void = () => {};
    image.mockImplementationOnce(() => new Promise<Result>((resolve) => (finish = resolve)));
    render(shown('acct-1'));
    await flush();
    clearImageCache(); // the session ends while the picture is on its way
    finish({ ok: true, data: dataUrl(9) });
    await flush();
    cleanup();
    render(shown('acct-2'));
    await flush();
    expect(image).toHaveBeenCalledTimes(2);
  });
});

describe('useRemoteFile', () => {
  function Probe({ media }: { media: MediaRef | null }) {
    const f = useRemoteFile(media);
    return <p data-testid="p">{`${f.status}:${f.contentType ?? ''}:${f.bytes?.length ?? ''}`}</p>;
  }
  const text = (host: HTMLElement) => host.querySelector('[data-testid="p"]')?.textContent;

  it('loads the bytes', async () => {
    const host = render(<Probe media={ref('m1', 'https://s/doc')} />);
    expect(text(host)).toBe('loading::');
    await flush();
    expect(text(host)).toBe('ready:application/pdf:2');
    expect(file).toHaveBeenCalledWith('https://s/doc');
  });

  it('fails when main refuses, and does nothing without a media', async () => {
    file.mockResolvedValueOnce(expired);
    const host = render(<Probe media={ref('m1', 'https://s/doc')} />);
    await flush();
    expect(text(host)).toBe('failed::');
    cleanup();
    const none = render(<Probe media={null} />);
    await flush();
    expect(text(none)).toBe('failed::');
    expect(file).toHaveBeenCalledTimes(1);
  });
});
