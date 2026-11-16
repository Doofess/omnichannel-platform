import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDiskImageCache, type DiskImageCache } from '../../src/main/image-cache';
import { createMediaFetch, storedObject } from '../../src/main/media-fetch';
import type { RememberedCrypto } from '../../src/main/remembered';

const ORIGIN = 'https://abc.supabase.co';
const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';
const BRANCH = '33333333-3333-4333-8333-333333333333';
const id = (n: number) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, '0')}`;
const link = (n = 1, org = ORG_A, purpose = 'staff_photo') =>
  `${ORIGIN}/storage/v1/object/sign/media/${org}/${BRANCH}/${purpose}/${id(n)}?token=t0k3n`;

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 1, 2, 3]);
const dataUrl = (bytes: Uint8Array, type = 'image/jpeg') => `data:${type};base64,${Buffer.from(bytes).toString('base64')}`;

const crypto: RememberedCrypto = {
  encrypt: async (plain) => Buffer.from(`wrapped:${plain}`),
  decrypt: async (encrypted) => encrypted.toString().slice('wrapped:'.length),
};

let root: string;
let dir: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'media-disk-'));
  dir = join(root, 'images');
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

const fakeCache = (over: Partial<DiskImageCache> = {}) => ({
  get: vi.fn(async (_org: string, _id: string): Promise<Uint8Array | null> => null),
  put: vi.fn(async (_org: string, _id: string, _bytes: Uint8Array) => {}),
  drop: vi.fn(async (_id: string) => {}),
  wipe: vi.fn(async () => {}),
  ...over,
});

function setup(over: { images?: DiskImageCache; signedIn?: () => boolean; bytes?: Uint8Array; fetch?: typeof fetch } = {}) {
  const fetchMock = vi.fn(over.fetch ?? (async () => new Response(over.bytes ?? JPEG, { status: 200 })));
  const media = createMediaFetch({
    storageOrigin: ORIGIN,
    fetch: fetchMock as unknown as typeof globalThis.fetch,
    signedIn: over.signedIn ?? (() => true),
    images: over.images ?? createDiskImageCache(dir, crypto),
  });
  return { media, fetch: fetchMock };
}
const stored = () => readdirSync(dir).filter((n) => n.length === 36);

describe('storedObject', () => {
  const trusted = ORIGIN;
  it('reads the organization and object id from the link path', () => {
    expect(storedObject(trusted, link(1))).toEqual({ org: ORG_A, objectId: id(1) });
    // A small version is its own stored object with its own id.
    expect(storedObject(trusted, link(2, ORG_A, 'staff_photo_small'))).toEqual({ org: ORG_A, objectId: id(2) });
  });

  it('is null for a link the storage check refuses, and for a path that is not <org>/<branch>/<purpose>/<id>', () => {
    expect(storedObject(trusted, link(1).replace('abc.supabase.co', 'evil.example'))).toBeNull();
    expect(storedObject(trusted, link(1).replace('/object/sign/', '/object/public/'))).toBeNull();
    expect(storedObject(null, link(1))).toBeNull();
    expect(storedObject(trusted, link(1).replace('/media/', '/other/'))).toBeNull();
    expect(storedObject(trusted, `${ORIGIN}/storage/v1/object/sign/media/${ORG_A}/${BRANCH}/staff_photo?token=t`)).toBeNull();
    expect(storedObject(trusted, `${ORIGIN}/storage/v1/object/sign/media/${ORG_A}/${BRANCH}/staff_photo/${id(1)}/extra?token=t`)).toBeNull();
    expect(storedObject(trusted, link(1).replace(id(1), id(1).toUpperCase()))).toBeNull();
    expect(storedObject(trusted, link(1).replace(id(1), '..%2fowner'))).toBeNull();
    expect(storedObject(trusted, link(1, ORG_A.replace('4111', '411A')))).toBeNull();
    expect(storedObject(trusted, link(1, ORG_A, 'staff/photo'))).toBeNull();
  });
});

describe('media fetch with the disk cache', () => {
  it('a kept picture is served from disk by a new instance with no request', async () => {
    const first = setup();
    expect(await first.media.image(link(1), true)).toEqual({ ok: true, data: dataUrl(JPEG) });
    expect(first.fetch).toHaveBeenCalledTimes(1);
    const second = setup();
    expect(await second.media.image(link(1), true)).toEqual({ ok: true, data: dataUrl(JPEG) });
    expect(second.fetch).not.toHaveBeenCalled();
  });

  it('the stored copy is found by the object id, whatever the token', async () => {
    await setup().media.image(link(1), true);
    const again = setup();
    expect(await again.media.image(link(1).replace('t0k3n', 'another-token'), true)).toEqual({ ok: true, data: dataUrl(JPEG) });
    expect(again.fetch).not.toHaveBeenCalled();
  });

  it('a small version and its full picture are separate entries', async () => {
    const { media, fetch } = setup();
    await media.image(link(1, ORG_A, 'staff_photo_small'), true);
    await media.image(link(2, ORG_A, 'staff_photo'), true);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(stored().sort()).toEqual([id(1), id(2)]);
  });

  it('keep false downloads, stores nothing and deletes a stored copy', async () => {
    const { media, fetch } = setup();
    await media.image(link(1), true);
    expect(stored()).toEqual([id(1)]);
    expect(await media.image(link(1), false)).toEqual({ ok: true, data: dataUrl(JPEG) });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(stored()).toEqual([]);
    // Missing and any value other than true count as not kept.
    expect(await media.image(link(2))).toEqual({ ok: true, data: dataUrl(JPEG) });
    expect(await media.image(link(3), 'yes' as unknown as boolean)).toEqual({ ok: true, data: dataUrl(JPEG) });
    expect(stored()).toEqual([]);
  });

  it('a file that fails to decrypt is deleted and downloaded again', async () => {
    const { media, fetch } = setup();
    await media.image(link(1), true);
    const raw = readFileSync(join(dir, id(1)));
    raw[20] = (raw[20] ?? 0) ^ 0xff;
    writeFileSync(join(dir, id(1)), raw);
    expect(await media.image(link(1), true)).toEqual({ ok: true, data: dataUrl(JPEG) });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(stored()).toEqual([id(1)]); // the fresh download is stored again
  });

  it('stored bytes that are not a JPEG or PNG are dropped and downloaded again', async () => {
    const images = fakeCache({ get: vi.fn(async () => PDF) });
    const { media, fetch } = setup({ images });
    expect(await media.image(link(1), true)).toEqual({ ok: true, data: dataUrl(JPEG) });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(images.drop).toHaveBeenCalledWith(id(1));
  });

  it('a PNG on disk is answered with its own type', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const { media, fetch } = setup({ bytes: png });
    await media.image(link(1), true);
    const again = setup({ bytes: png });
    expect(await again.media.image(link(1), true)).toEqual({ ok: true, data: dataUrl(png, 'image/png') });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(again.fetch).not.toHaveBeenCalled();
  });

  it('a link outside the storage origin never reaches the cache', async () => {
    const images = fakeCache();
    const { media, fetch } = setup({ images });
    const refused = { ok: false, problem: { status: 400, code: 'INVALID_REQUEST', fieldErrors: [] } };
    expect(await media.image(link(1).replace('abc.supabase.co', 'evil.example'), true)).toEqual(refused);
    expect(await media.image(link(1).replace('/object/sign/', '/object/public/'), true)).toEqual(refused);
    expect(await media.image(link(1).replace('https:', 'http:'), false)).toEqual(refused);
    expect(images.get).not.toHaveBeenCalled();
    expect(images.put).not.toHaveBeenCalled();
    expect(images.drop).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('with no one signed in a stored picture is not read from disk', async () => {
    const images = fakeCache({ get: vi.fn(async () => JPEG) });
    const { media, fetch } = setup({ images, signedIn: () => false });
    expect(await media.image(link(1), true)).toEqual({ ok: false, problem: { status: 401, code: 'UNAUTHENTICATED', fieldErrors: [] } });
    expect(images.get).not.toHaveBeenCalled();
    expect(images.put).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('a download that finishes after the person signed out is shown but not stored', async () => {
    let signedIn = true;
    const images = fakeCache();
    const { media } = setup({
      images,
      signedIn: () => signedIn,
      fetch: async () => {
        signedIn = false;
        return new Response(JPEG, { status: 200 });
      },
    });
    expect((await media.image(link(1), true)).ok).toBe(true);
    expect(images.put).not.toHaveBeenCalled();
  });

  it('only a checked picture is stored: a wrong type, an empty body and a too large one are not', async () => {
    const images = fakeCache();
    expect((await setup({ images, bytes: PDF }).media.image(link(1), true)).ok).toBe(false);
    expect((await setup({ images, bytes: new Uint8Array(0) }).media.image(link(1), true)).ok).toBe(false);
    const big = new Response(new Uint8Array(10_485_761), { status: 200 });
    expect((await setup({ images, fetch: async () => big }).media.image(link(1), true)).ok).toBe(false);
    expect(images.put).not.toHaveBeenCalled();
  });

  it('a kept download is stored under the organization and object id of the link', async () => {
    const images = fakeCache();
    await setup({ images }).media.image(link(4, ORG_B), true);
    expect(images.get).toHaveBeenCalledWith(ORG_B, id(4));
    expect(images.put).toHaveBeenCalledWith(ORG_B, id(4), JPEG);
  });

  it('with keep false the cache is only asked to drop the object', async () => {
    const images = fakeCache();
    await setup({ images }).media.image(link(4, ORG_B), false);
    expect(images.get).not.toHaveBeenCalled();
    expect(images.put).not.toHaveBeenCalled();
    expect(images.drop).toHaveBeenCalledWith(id(4));
  });

  it('a cache that fails never fails the load, and warns without the link, the token or a path', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const boom = (step: string) =>
      Object.assign(new Error(`${step} ${link(1)} C:\\Users\\someone\\AppData\\Roaming\\app\\images\\${id(1)}`), { code: 'ENOSPC' });
    const images = fakeCache({
      get: vi.fn(async () => Promise.reject(boom('get'))),
      put: vi.fn(async () => Promise.reject(boom('put'))),
      drop: vi.fn(async () => Promise.reject(boom('drop'))),
    });
    const { media } = setup({ images });
    expect(await media.image(link(1), true)).toEqual({ ok: true, data: dataUrl(JPEG) });
    expect(warn).toHaveBeenCalledTimes(2); // the failed read and the failed write, one line each
    expect(await media.image(link(1), false)).toEqual({ ok: true, data: dataUrl(JPEG) });
    expect(warn).toHaveBeenCalledTimes(3);
    const text = JSON.stringify(warn.mock.calls);
    expect(text).not.toMatch(/token|t0k3n|supabase|Users|someone|AppData|aaaaaaaa/);
  });

  it('a link that does not follow the stored path is downloaded as before and never cached', async () => {
    const images = fakeCache();
    const { media, fetch } = setup({ images });
    const odd = `${ORIGIN}/storage/v1/object/sign/profile-media/staff/1/photo.jpg?token=t`;
    expect(await media.image(odd, true)).toEqual({ ok: true, data: dataUrl(JPEG) });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(images.get).not.toHaveBeenCalled();
    expect(images.put).not.toHaveBeenCalled();
    expect(images.drop).not.toHaveBeenCalled();
  });

  it('file never touches the cache', async () => {
    const images = fakeCache();
    const { media } = setup({ images, bytes: PDF });
    expect((await media.file(link(1, ORG_A, 'certificate_file'))).ok).toBe(true);
    expect(images.get).not.toHaveBeenCalled();
    expect(images.put).not.toHaveBeenCalled();
    expect(images.drop).not.toHaveBeenCalled();
  });

  it('without a cache the picture is downloaded as before', async () => {
    const fetchMock = vi.fn(async () => new Response(JPEG, { status: 200 }));
    const media = createMediaFetch({ storageOrigin: ORIGIN, fetch: fetchMock as unknown as typeof fetch, signedIn: () => true });
    expect(await media.image(link(1), true)).toEqual({ ok: true, data: dataUrl(JPEG) });
  });
});
