import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { DomainError } from '@omni/booking-domain';
import { SignJWT } from 'jose';
import { beforeAll, describe, expect, it, vi } from 'vitest';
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

  it('read returns the whole object and its stored type', async () => {
    const path = newPath();
    expect((await upload(path, PNG)).status).toBe(200);
    try {
      const got = await store.read(path, 1000);
      expect(got).not.toBeNull();
      expect(got).not.toBe('tooLarge');
      const { contentType, bytes } = got as { contentType: string; bytes: Uint8Array };
      expect(contentType).toBe('image/png');
      expect([...bytes]).toEqual([...PNG]);
      // exactly at the limit is still allowed
      expect(await store.read(path, PNG.length)).toMatchObject({ contentType: 'image/png' });
    } finally {
      await store.remove([path]);
    }
  });

  it('read of a missing object is null', async () => {
    expect(await store.read(newPath(), 1000)).toBeNull();
  });

  it('read with maxBytes one under the size is tooLarge', async () => {
    const path = newPath();
    expect((await upload(path, PNG)).status).toBe(200);
    try {
      expect(await store.read(path, PNG.length - 1)).toBe('tooLarge');
    } finally {
      await store.remove([path]);
    }
  });

  it('a body without Content-Length is cut at maxBytes + 1', async () => {
    let pulled = 0;
    let cancelled = false;
    const chunk = new Uint8Array(1000).fill(7);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        // An endless body with no Content-Length: a reader that never stops would buffer it all.
        const body = new ReadableStream<Uint8Array>({
          pull(controller) {
            pulled += 1;
            if (pulled > 10_000) controller.error(new Error('read past the limit'));
            else controller.enqueue(chunk);
          },
          cancel() {
            cancelled = true;
          },
        });
        return new Response(body, { status: 200, headers: { 'content-type': 'image/jpeg' } });
      }),
    );
    try {
      const s = supabaseObjectStore({ url: 'http://storage.invalid', secretKey: 'k', bucket: 'media', timeoutMs: 10_000 });
      expect(await s.read('a/b/staff_photo/c', 2500)).toBe('tooLarge');
      expect(cancelled).toBe(true);
      // 3 chunks reach 3000 > 2500; the stream may prefetch a little (highWaterMark 1) but never runs on
      expect(pulled).toBeLessThanOrEqual(5);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('a Content-Length over maxBytes is refused early and the body is cancelled', async () => {
    let cancelled = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        const body = new ReadableStream<Uint8Array>({
          pull(controller) {
            controller.enqueue(new Uint8Array(10));
          },
          cancel() {
            cancelled = true;
          },
        });
        return new Response(body, { status: 200, headers: { 'content-type': 'image/png', 'content-length': '5000' } });
      }),
    );
    try {
      const s = supabaseObjectStore({ url: 'http://storage.invalid', secretKey: 'k', bucket: 'media', timeoutMs: 10_000 });
      expect(await s.read('a/b/staff_photo/c', 100)).toBe('tooLarge');
      expect(cancelled).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('a body that fails mid-stream is STORAGE_UNAVAILABLE', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array(10));
            controller.error(new Error('reset'));
          },
        });
        return new Response(body, { status: 200, headers: { 'content-type': 'image/png' } });
      }),
    );
    try {
      const s = supabaseObjectStore({ url: 'http://storage.invalid', secretKey: 'k', bucket: 'media', timeoutMs: 10_000 });
      await expect(s.read('a/b/staff_photo/c', 100)).rejects.toMatchObject({ code: 'STORAGE_UNAVAILABLE' });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('a second PUT to a used signed upload URL is refused', async () => {
    // Plan 2026-11-16 Open point 7: verified bytes must not be replaceable through the same signed URL.
    const path = newPath();
    const signed = await store.signUpload(path);
    const put = (bytes: Uint8Array): Promise<Response> =>
      fetch(signed.url, { method: 'PUT', headers: { 'content-type': 'image/png' }, body: bytes });
    try {
      const first = await put(PNG);
      expect(first.status).toBe(200);
      const second = await put(new Uint8Array(PNG.length).fill(9));
      expect(second.status).toBeGreaterThanOrEqual(400);
      expect([...((await store.read(path, 1000)) as { bytes: Uint8Array }).bytes]).toEqual([...PNG]);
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
    await expect(wrong.read(newPath(), 1000)).rejects.toMatchObject({ code: 'STORAGE_UNAVAILABLE' });
    await expect(down.read(newPath(), 1000)).rejects.toMatchObject({ code: 'STORAGE_UNAVAILABLE' });
  });
});
