import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { DomainError } from '@omni/booking-domain';
import { SignJWT } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import { supabaseObjectStore, type ObjectStore } from '../src/media/store.js';
import { SUPABASE_URL } from './support/harness.js';
import { localStackKeys, type LocalStackKeys } from './support/storage.js';

// Plan 16, Task 3: the Supabase object store against the local stack's Storage API (the bucket `media` comes from the
// plan 16 migration). Review Focus 1: neither the anon key nor a signed-in user's token reaches the files directly.

const STORAGE = `${SUPABASE_URL}/storage/v1`;
let keys: LocalStackKeys;
let store: ObjectStore;

// 8-byte PNG signature plus filler: 40 bytes
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Array.from({ length: 32 }, (_, i) => i)]);
const newPath = (): string => `${randomUUID()}/${randomUUID()}/staff_photo/${randomUUID()}`;

// `localStackKeys()` runs `npx supabase status` synchronously (up to 60 s); under a full gate it can pass vitest's 10 s hook limit.
beforeAll(() => {
  keys = localStackKeys();
  store = supabaseObjectStore({ url: SUPABASE_URL, secretKey: keys.secretKey, bucket: 'media', timeoutMs: 10_000 });
}, 90_000);

async function upload(path: string, bytes: Uint8Array, contentType = 'image/png'): Promise<Response> {
  const signed = await store.signUpload(path);
  expect(signed.url.startsWith(`${STORAGE}/object/upload/sign/media/`)).toBe(true);
  expect(new Date(signed.expiresAt).getTime()).toBeGreaterThan(Date.now());
  return fetch(signed.url, { method: 'PUT', headers: { 'content-type': contentType }, body: bytes });
}

describe('supabaseObjectStore', () => {
  it('signs an upload, stats it, signs a read that downloads the same bytes, and removes it', async () => {
    const path = newPath();
    expect(await store.stat(path)).toBeNull();

    const put = await upload(path, PNG);
    expect(put.status).toBe(200);

    const stat = await store.stat(path);
    expect(stat).not.toBeNull();
    expect(stat!.byteSize).toBe(PNG.length);
    expect(stat!.contentType).toBe('image/png');
    expect(stat!.head.length).toBe(16);
    expect([...stat!.head]).toEqual([...PNG.slice(0, 16)]);

    const missing = newPath();
    const urls = await store.signReads([path, missing], 900);
    expect(urls.has(missing)).toBe(false);
    const url = urls.get(path)!;
    expect(url.startsWith(`${STORAGE}/object/sign/media/`)).toBe(true);
    const got = await fetch(url);
    expect(got.status).toBe(200);
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(PNG);

    await store.remove([path, missing]);
    expect(await store.stat(path)).toBeNull();
    expect((await fetch(url)).status).toBeGreaterThanOrEqual(400);
  });

  it('an empty list is a no-op for signReads and remove', async () => {
    expect((await store.signReads([], 900)).size).toBe(0);
    await store.remove([]);
  });

  it('the bucket refuses a type outside the list', async () => {
    const path = newPath();
    const res = await upload(path, PNG, 'image/gif');
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await store.stat(path)).toBeNull();
  });

  it('a file over the bucket cap is refused', async () => {
    const path = newPath();
    const res = await upload(path, new Uint8Array(10_485_761).fill(1));
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await store.stat(path)).toBeNull();
  });

  it('the anon key and a signed-in user cannot download or list the file (Review Focus 1)', async () => {
    const path = newPath();
    expect((await upload(path, PNG)).status).toBe(200);
    try {
      const userToken = await new SignJWT({ role: 'authenticated', aud: 'authenticated' })
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject(randomUUID())
        .setIssuedAt()
        .setExpirationTime('10m')
        .sign(new TextEncoder().encode(keys.jwtSecret));
      for (const token of [keys.anonKey, userToken]) {
        const headers = { authorization: `Bearer ${token}`, apikey: keys.anonKey };
        for (const route of [`object/media/${path}`, `object/authenticated/media/${path}`, `object/public/media/${path}`]) {
          const res = await fetch(`${STORAGE}/${route}`, { headers });
          expect([400, 401, 403, 404]).toContain(res.status);
        }
        const list = await fetch(`${STORAGE}/object/list/media`, {
          method: 'POST',
          headers: { ...headers, 'content-type': 'application/json' },
          body: JSON.stringify({ prefix: '', limit: 100 }),
        });
        const names = list.status === 200 ? ((await list.json()) as unknown[]) : [];
        expect(names).toEqual([]);
      }
    } finally {
      await store.remove([path]);
    }
  });

  it('a network failure, a timeout and a refused key are STORAGE_UNAVAILABLE', async () => {
    const down = supabaseObjectStore({ url: 'http://127.0.0.1:1', secretKey: keys.secretKey, bucket: 'media', timeoutMs: 2000 });
    await expect(down.stat(newPath())).rejects.toMatchObject({ code: 'STORAGE_UNAVAILABLE' });
    await expect(down.signUpload(newPath())).rejects.toBeInstanceOf(DomainError);

    // A server that accepts the request and never answers, so the timeout fires whatever the machine's speed.
    const hang = createServer(() => {});
    await new Promise<void>((resolve) => hang.listen(0, '127.0.0.1', resolve));
    try {
      const { port } = hang.address() as AddressInfo;
      const slow = supabaseObjectStore({ url: `http://127.0.0.1:${port}`, secretKey: keys.secretKey, bucket: 'media', timeoutMs: 200 });
      await expect(slow.signUpload(newPath())).rejects.toMatchObject({ code: 'STORAGE_UNAVAILABLE' });
    } finally {
      hang.closeAllConnections();
      await new Promise<void>((resolve) => hang.close(() => resolve()));
    }

    const wrong = supabaseObjectStore({ url: SUPABASE_URL, secretKey: 'not-a-key', bucket: 'media', timeoutMs: 10_000 });
    await expect(wrong.signUpload(newPath())).rejects.toMatchObject({ code: 'STORAGE_UNAVAILABLE' });
    await expect(wrong.stat(newPath())).rejects.toMatchObject({ code: 'STORAGE_UNAVAILABLE' });
  });
});
