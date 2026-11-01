import { describe, expect, it, vi } from 'vitest';
import { createTiles, TILE_CACHE_MAX, TILE_CONCURRENCY } from '../../src/main/tiles';

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00];
const tilePng = () => new Response(new Uint8Array(PNG), { status: 200 });
const refused = { ok: false, problem: { status: 400, code: 'INVALID_REQUEST', fieldErrors: [] } };

function setup(over: { fetch?: typeof fetch; signedIn?: boolean } = {}) {
  const fetch = vi.fn(over.fetch ?? (async () => tilePng()));
  let signedIn = over.signedIn ?? true;
  const tiles = createTiles({
    fetch: fetch as unknown as typeof globalThis.fetch,
    userAgent: 'OmniStaffDesktop/1.2.3',
    signedIn: () => signedIn,
  });
  return { tiles, fetch, signOut: () => (signedIn = false) };
}

const settle = async () => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
};

describe('map tiles', () => {
  it('fetches the OpenStreetMap tile and answers a PNG data URL', async () => {
    const { tiles, fetch } = setup();
    expect(await tiles.tile(16, 39172, 26345)).toEqual({
      ok: true,
      data: `data:image/png;base64,${Buffer.from(PNG).toString('base64')}`,
    });
    expect(fetch.mock.calls[0]![0]).toBe('https://tile.openstreetmap.org/16/39172/26345.png');
    expect(fetch.mock.calls[0]![1]).toMatchObject({ redirect: 'error', credentials: 'omit' });
  });

  it('z 20 is refused', async () => {
    const { tiles, fetch } = setup();
    expect(await tiles.tile(20, 0, 0)).toEqual(refused);
    expect(await tiles.tile(-1, 0, 0)).toEqual(refused);
    expect((await tiles.tile(19, 524287, 524287)).ok).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('x 2^z is refused', async () => {
    const { tiles, fetch } = setup();
    expect(await tiles.tile(3, 8, 0)).toEqual(refused);
    expect(await tiles.tile(3, 0, 8)).toEqual(refused);
    expect(await tiles.tile(3, -1, 0)).toEqual(refused);
    expect(await tiles.tile(0, 1, 0)).toEqual(refused);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('a non-integer is refused', async () => {
    const { tiles, fetch } = setup();
    expect(await tiles.tile(3.5, 0, 0)).toEqual(refused);
    expect(await tiles.tile(3, 1.2, 0)).toEqual(refused);
    expect(await tiles.tile(3, 0, Number.NaN)).toEqual(refused);
    expect(await tiles.tile('3' as unknown as number, 0, 0)).toEqual(refused);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('sends the User-Agent', async () => {
    const { tiles, fetch } = setup();
    await tiles.tile(5, 1, 1);
    const init = fetch.mock.calls[0]![1] as RequestInit;
    expect(new Headers(init.headers).get('user-agent')).toBe('OmniStaffDesktop/1.2.3');
  });

  it('a cached tile is not fetched again', async () => {
    const { tiles, fetch } = setup();
    const first = await tiles.tile(5, 1, 1);
    const second = await tiles.tile(5, 1, 1);
    expect(second).toEqual(first);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('the same tile asked for twice at once is one fetch', async () => {
    const { tiles, fetch } = setup();
    const [a, b] = await Promise.all([tiles.tile(5, 2, 2), tiles.tile(5, 2, 2)]);
    expect(a).toEqual(b);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('keeps at most 400 tiles in memory', async () => {
    expect(TILE_CACHE_MAX).toBe(400);
    const { tiles, fetch } = setup();
    for (let i = 0; i < TILE_CACHE_MAX + 1; i += 1) await tiles.tile(12, i, 0);
    expect(fetch).toHaveBeenCalledTimes(401);
    await tiles.tile(12, 0, 0); // the oldest was dropped
    expect(fetch).toHaveBeenCalledTimes(402);
    await tiles.tile(12, 400, 0); // the newest is still held
    expect(fetch).toHaveBeenCalledTimes(402);
  });

  it('a fifth fetch waits for one of four', async () => {
    expect(TILE_CONCURRENCY).toBe(4);
    const waiting: Array<(r: Response) => void> = [];
    const { tiles, fetch } = setup({ fetch: () => new Promise<Response>((resolve) => waiting.push(resolve)) });
    const all = [1, 2, 3, 4, 5].map((x) => tiles.tile(8, x, 0));
    await settle();
    expect(fetch).toHaveBeenCalledTimes(4);
    waiting[0]!(tilePng());
    await settle();
    expect(fetch).toHaveBeenCalledTimes(5);
    for (const resolve of waiting.slice(1)) resolve(tilePng());
    expect((await Promise.all(all)).every((r) => r.ok)).toBe(true);
  });

  it('signed out is refused', async () => {
    const { tiles, fetch, signOut } = setup();
    await tiles.tile(5, 3, 3);
    signOut();
    expect(await tiles.tile(5, 3, 3)).toEqual({ ok: false, problem: { status: 401, code: 'UNAUTHENTICATED', fieldErrors: [] } });
    expect(await tiles.tile(5, 4, 4)).toMatchObject({ ok: false, problem: { status: 401 } });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('a failed fetch is a retryable network failure and is not cached', async () => {
    let calls = 0;
    const { tiles } = setup({
      fetch: async () => {
        calls += 1;
        if (calls === 1) throw new TypeError('offline');
        return tilePng();
      },
    });
    expect(await tiles.tile(6, 1, 1)).toEqual({ ok: false, network: true });
    expect((await tiles.tile(6, 1, 1)).ok).toBe(true);
  });

  it('an HTTP error is a network failure; a body that is not a PNG is unreadable', async () => {
    const down = setup({ fetch: async () => new Response('busy', { status: 429 }) });
    expect(await down.tiles.tile(6, 2, 2)).toEqual({ ok: false, network: true });
    const html = setup({ fetch: async () => new Response('<html>', { status: 200 }) });
    expect(await html.tiles.tile(6, 2, 2)).toEqual({ ok: false, problem: { status: 422, code: 'MEDIA_UNREADABLE', fieldErrors: [] } });
  });
});
