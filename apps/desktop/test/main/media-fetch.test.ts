import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMediaFetch } from '../../src/main/media-fetch';

const ORIGIN = 'https://abc.supabase.co';
const SIGNED = `${ORIGIN}/storage/v1/object/sign/profile-media/staff/1/photo.jpg?token=t0k3n`;
const CAP = 10_485_760;

const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00];
const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37];
const body = (head: number[], size = head.length) => {
  const out = new Uint8Array(size);
  out.set(head);
  return out;
};
const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');

function setup(over: { fetch?: typeof fetch; signedIn?: boolean; origin?: string } = {}) {
  const fetch = vi.fn(over.fetch ?? (async () => new Response(body(JPEG), { status: 200 })));
  const media = createMediaFetch({
    storageOrigin: over.origin ?? ORIGIN,
    fetch: fetch as unknown as typeof globalThis.fetch,
    signedIn: () => over.signedIn ?? true,
  });
  return { media, fetch };
}
const refused = { ok: false, problem: { status: 400, code: 'INVALID_REQUEST', fieldErrors: [] } };
const unreadable = { ok: false, problem: { status: 422, code: 'MEDIA_UNREADABLE', fieldErrors: [] } };

describe('media fetch: which links main will fetch', () => {
  it('fetches a signed link on the storage origin and answers a data URL', async () => {
    const { media, fetch } = setup();
    expect(await media.image(SIGNED)).toEqual({ ok: true, data: `data:image/jpeg;base64,${b64(body(JPEG))}` });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('refuses another origin', async () => {
    const { media, fetch } = setup();
    expect(await media.image('https://evil.example/storage/v1/object/sign/x/y.jpg?token=t')).toEqual(refused);
    expect(await media.file('https://abc.supabase.co.evil.example/storage/v1/object/sign/x/y.jpg')).toEqual(refused);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('refuses /storage/v1/object/public/', async () => {
    const { media, fetch } = setup();
    expect(await media.image(`${ORIGIN}/storage/v1/object/public/profile-media/a.jpg`)).toEqual(refused);
    expect(await media.image(`${ORIGIN}/storage/v1/object/sign/../public/a.jpg`)).toEqual(refused);
    expect(await media.image(`${ORIGIN}/storage/v1/object/authenticated/a.jpg`)).toEqual(refused);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('refuses http://evil with the same path, and http on a non-loopback storage origin', async () => {
    const { media, fetch } = setup();
    expect(await media.image('http://evil.example/storage/v1/object/sign/x/y.jpg')).toEqual(refused);
    expect(await media.image(SIGNED.replace('https:', 'http:'))).toEqual(refused);
    const plain = setup({ origin: 'http://abc.supabase.co' });
    expect(await plain.media.image('http://abc.supabase.co/storage/v1/object/sign/x/y.jpg')).toEqual(refused);
    expect(fetch).not.toHaveBeenCalled();
    expect(plain.fetch).not.toHaveBeenCalled();
  });

  it('allows http only when the configured origin itself is http on loopback', async () => {
    const dev = setup({ origin: 'http://127.0.0.1:54321' });
    const r = await dev.media.image('http://127.0.0.1:54321/storage/v1/object/sign/x/y.jpg?token=t');
    expect(r.ok).toBe(true);
    expect(await dev.media.image('http://127.0.0.1:9999/storage/v1/object/sign/x/y.jpg')).toEqual(refused);
  });

  it('refuses a userinfo URL', async () => {
    const { media, fetch } = setup();
    expect(await media.image('https://x@abc.supabase.co/storage/v1/object/sign/x/y.jpg')).toEqual(refused);
    expect(await media.image('https://x:y@abc.supabase.co/storage/v1/object/sign/x/y.jpg')).toEqual(refused);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('refuses raw text with control characters or backslashes, and things that are not URLs', async () => {
    const { media, fetch } = setup();
    for (const bad of [
      `${SIGNED}\n`,
      SIGNED.replace('/sign/', '/si\tgn/'),
      `${ORIGIN}\\storage\\v1\\object\\sign\\x.jpg`,
      `${ORIGIN}/storage/v1/object/sign/x\u0000.jpg`,
      'not a url',
      '',
    ]) {
      expect(await media.image(bad)).toEqual(refused);
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('follows no redirect', async () => {
    const { media, fetch } = setup({
      fetch: async (_url, init) => {
        if (init?.redirect === 'error') throw new TypeError('redirect mode is set to error');
        return new Response(body(JPEG), { status: 200 });
      },
    });
    expect(await media.image(SIGNED)).toEqual({ ok: false, network: true });
    expect(fetch.mock.calls[0]![1]).toMatchObject({ redirect: 'error' });
  });

  it('sends no credentials: no headers, no cookies', async () => {
    const { media, fetch } = setup();
    await media.image(SIGNED);
    const init = fetch.mock.calls[0]![1] as RequestInit;
    expect(init.headers).toBeUndefined();
    expect(init.credentials).toBe('omit');
  });
});

describe('media fetch: size and type', () => {
  it('a 10 MiB body is taken, a 10 MiB + 1 body is refused', async () => {
    const exact = setup({ fetch: async () => new Response(body(JPEG, CAP), { status: 200 }) });
    expect((await exact.media.image(SIGNED)).ok).toBe(true);
    const over = setup({ fetch: async () => new Response(body(JPEG, CAP + 1), { status: 200 }) });
    expect(await over.media.image(SIGNED)).toEqual(unreadable);
  });

  it('stops reading a stream that never ends once it passes the cap', async () => {
    let pulls = 0;
    let cancelled = false;
    const chunk = body(JPEG, 1_048_576);
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        controller.enqueue(chunk);
      },
      cancel() {
        cancelled = true;
      },
    });
    const { media } = setup({ fetch: async () => new Response(stream, { status: 200 }) });
    expect(await media.image(SIGNED)).toEqual(unreadable);
    expect(pulls).toBeLessThan(20);
    expect(cancelled).toBe(true);
  });

  it('refuses a declared length over the cap without reading the body', async () => {
    const res = new Response(body(JPEG), { status: 200, headers: { 'content-length': String(CAP + 1) } });
    const { media } = setup({ fetch: async () => res });
    expect(await media.image(SIGNED)).toEqual(unreadable);
  });

  it('a PDF passed to image() is refused, but file() takes it', async () => {
    const { media } = setup({ fetch: async () => new Response(body(PDF), { status: 200 }) });
    expect(await media.image(SIGNED)).toEqual(unreadable);
    const file = await media.file(SIGNED);
    expect(file).toEqual({ ok: true, data: { contentType: 'application/pdf', bytes: body(PDF) } });
    expect((file as { data: { bytes: unknown } }).data.bytes).toBeInstanceOf(Uint8Array);
  });

  it('the type comes from the bytes: a PNG body is a PNG whatever the header says', async () => {
    const { media } = setup({
      fetch: async () => new Response(body(PNG), { status: 200, headers: { 'content-type': 'image/jpeg' } }),
    });
    expect(await media.image(SIGNED)).toEqual({ ok: true, data: `data:image/png;base64,${b64(body(PNG))}` });
  });

  it('refuses an empty body and bytes that are none of JPEG, PNG or PDF', async () => {
    const empty = setup({ fetch: async () => new Response(new Uint8Array(0), { status: 200 }) });
    expect(await empty.media.file(SIGNED)).toEqual(unreadable);
    const exe = setup({ fetch: async () => new Response(body([0x4d, 0x5a, 0x90, 0x00]), { status: 200 }) });
    expect(await exe.media.file(SIGNED)).toEqual(unreadable);
  });
});

describe('media fetch: answers', () => {
  it.each([400, 403, 404])('a %i is MEDIA_EXPIRED', async (status) => {
    const { media } = setup({ fetch: async () => new Response('{}', { status }) });
    const expired = { ok: false, problem: { status: 410, code: 'MEDIA_EXPIRED', fieldErrors: [] } };
    expect(await media.image(SIGNED)).toEqual(expired);
    expect(await media.file(SIGNED)).toEqual(expired);
  });

  it('another failure status is a network failure, not an expiry', async () => {
    const { media } = setup({ fetch: async () => new Response('', { status: 503 }) });
    expect(await media.image(SIGNED)).toEqual({ ok: false, network: true });
  });

  it('signed out is UNAUTHENTICATED and nothing is fetched', async () => {
    const { media, fetch } = setup({ signedIn: false });
    const expected = { ok: false, problem: { status: 401, code: 'UNAUTHENTICATED', fieldErrors: [] } };
    expect(await media.image(SIGNED)).toEqual(expected);
    expect(await media.file(SIGNED)).toEqual(expected);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('a network error is network: true', async () => {
    const { media } = setup({
      fetch: async () => {
        throw new TypeError('fetch failed');
      },
    });
    expect(await media.image(SIGNED)).toEqual({ ok: false, network: true });
  });
});

describe('media fetch: time limit', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('a hang ends after 15 s', async () => {
    const { media, fetch } = setup({
      fetch: (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        }),
    });
    let settled = false;
    const pending = media.image(SIGNED).then((r) => {
      settled = true;
      return r;
    });
    await vi.advanceTimersByTimeAsync(14_999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    expect(await pending).toEqual({ ok: false, network: true });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('a body that stalls after the headers also ends after 15 s', async () => {
    const stalled = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(body(JPEG));
      },
    });
    const { media } = setup({ fetch: async () => new Response(stalled, { status: 200 }) });
    const pending = media.file(SIGNED);
    await vi.advanceTimersByTimeAsync(15_001);
    expect(await pending).toEqual({ ok: false, network: true });
  });
});
