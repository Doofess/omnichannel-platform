import { DomainError } from '@omni/booking-domain';

// Private object storage for profile cards and the branch page (plan 16; D229-D231). Clients never read or list the
// bucket: they upload to a signed URL and read through short-lived signed URLs. `supabaseObjectStore` calls the
// Supabase Storage REST API with a server-only secret key; `memoryObjectStore` is the test double (like FakeCodeSender).

export interface ObjectStore {
  /** A URL the client PUTs the bytes to (with a Content-Type header). Supabase fixes its lifetime at 2 hours. */
  signUpload(path: string): Promise<{ url: string; expiresAt: string }>;
  /** Size, stored type and the first 16 bytes; null when there is no object. */
  stat(path: string): Promise<{ byteSize: number; contentType: string; head: Uint8Array } | null>;
  /**
   * The whole object, for an untrusted upload: never more than `maxBytes + 1` bytes are buffered, whatever the headers
   * say. 'tooLarge' when the object is over `maxBytes`; null when there is no object.
   */
  read(path: string, maxBytes: number): Promise<{ contentType: string; bytes: Uint8Array } | 'tooLarge' | null>;
  /** Signed read URLs by path. A path without an object is left out of the map. */
  signReads(paths: readonly string[], ttlSeconds: number): Promise<Map<string, string>>;
  /** Deletes the objects; a path without an object is not an error. */
  remove(paths: readonly string[]): Promise<void>;
}

export const HEAD_BYTES = 16;
const unavailable = (): DomainError => new DomainError('STORAGE_UNAVAILABLE');

export interface SupabaseStoreOptions {
  /** SUPABASE_URL: the Storage API is `<url>/storage/v1`. */
  url: string;
  secretKey: string;
  bucket: string;
  timeoutMs: number;
}

const encodePath = (path: string): string => path.split('/').map(encodeURIComponent).join('/');

/** The `exp` claim of a Supabase upload token, as an ISO time; two hours from now when it cannot be read. */
function tokenExpiry(token: unknown): string {
  try {
    if (typeof token === 'string') {
      const payload = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) as { exp?: unknown };
      if (typeof payload.exp === 'number') return new Date(payload.exp * 1000).toISOString();
    }
  } catch {
    // fall through to the documented lifetime
  }
  return new Date(Date.now() + 2 * 3600_000).toISOString();
}

/** The part of a Content-Type before its parameters, lowercased. */
const baseType = (header: string | null): string => (header ?? '').split(';')[0]!.trim().toLowerCase();

export function supabaseObjectStore(opts: SupabaseStoreOptions): ObjectStore {
  const base = `${opts.url.replace(/\/+$/, '')}/storage/v1`;
  const bucket = encodeURIComponent(opts.bucket);
  const headers = { authorization: `Bearer ${opts.secretKey}`, apikey: opts.secretKey };

  // Any network error, timeout or abort is STORAGE_UNAVAILABLE.
  async function call(path: string, init: RequestInit): Promise<Response> {
    try {
      return await fetch(`${base}${path}`, {
        ...init,
        headers: { ...headers, ...(init.headers as Record<string, string> | undefined) },
        signal: AbortSignal.timeout(opts.timeoutMs),
      });
    } catch {
      throw unavailable();
    }
  }
  async function json(res: Response): Promise<unknown> {
    try {
      return await res.json();
    } catch {
      throw unavailable();
    }
  }
  const jsonInit = (method: string, body: unknown): RequestInit => ({
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

  return {
    async signUpload(path) {
      const res = await call(`/object/upload/sign/${bucket}/${encodePath(path)}`, { method: 'POST' });
      if (res.status !== 200) throw unavailable();
      const body = (await json(res)) as { url?: unknown; token?: unknown };
      if (typeof body.url !== 'string') throw unavailable();
      return { url: `${base}${body.url}`, expiresAt: tokenExpiry(body.token) };
    },

    async stat(path) {
      const res = await call(`/object/authenticated/${bucket}/${encodePath(path)}`, { headers: { range: `bytes=0-${HEAD_BYTES - 1}` } });
      // Storage answers a missing object with HTTP 400 and a JSON body that says statusCode "404" (local stack, observed).
      if (res.status === 400 || res.status === 404) {
        const body = (await res.json().catch(() => null)) as { statusCode?: unknown } | null;
        if (res.status === 404 || String(body?.statusCode) === '404') return null;
        throw unavailable();
      }
      if (res.status === 416) {
        // an empty object cannot satisfy a range
        const total = /\/(\d+)\s*$/.exec(res.headers.get('content-range') ?? '');
        await res.body?.cancel().catch(() => undefined);
        return { byteSize: total ? Number(total[1]) : 0, contentType: baseType(res.headers.get('content-type')), head: new Uint8Array(0) };
      }
      if (res.status !== 206 && res.status !== 200) throw unavailable();

      // 206 carries the total after the slash; a server that ignores Range answers 200 with the whole body and its
      // Content-Length. Either way at most HEAD_BYTES are read.
      let byteSize: number;
      if (res.status === 206) {
        const m = /\/(\d+)\s*$/.exec(res.headers.get('content-range') ?? '');
        if (!m) throw unavailable();
        byteSize = Number(m[1]);
      } else {
        const len = Number(res.headers.get('content-length'));
        if (!Number.isInteger(len) || len < 0) throw unavailable();
        byteSize = len;
      }
      const head = await readHead(res);
      return { byteSize, contentType: baseType(res.headers.get('content-type')), head };
    },

    async read(path, maxBytes) {
      const res = await call(`/object/authenticated/${bucket}/${encodePath(path)}`, {});
      // Every return or throw below leaves the body cancelled (readBounded cancels its reader; the other paths cancel here).
      const drop = async (): Promise<void> => {
        await res.body?.cancel().catch(() => undefined);
      };
      // The same missing-object rule as `stat`.
      if (res.status === 400 || res.status === 404) {
        const body = (await res.json().catch(() => null)) as { statusCode?: unknown } | null;
        if (res.status === 404 || String(body?.statusCode) === '404') return null;
        throw unavailable();
      }
      if (res.status !== 200) {
        await drop();
        throw unavailable();
      }
      // Early refusal only; the byte count below is what is trusted, since a header can be absent or wrong.
      const declared = res.headers.get('content-length');
      if (declared !== null && /^\d+$/.test(declared.trim()) && Number(declared) > maxBytes) {
        await drop();
        return 'tooLarge';
      }
      const bytes = await readBounded(res, maxBytes);
      if (bytes === 'tooLarge') return 'tooLarge';
      return { contentType: baseType(res.headers.get('content-type')), bytes };
    },

    async signReads(paths, ttlSeconds) {
      const out = new Map<string, string>();
      if (paths.length === 0) return out;
      const res = await call(`/object/sign/${bucket}`, jsonInit('POST', { expiresIn: ttlSeconds, paths }));
      if (res.status !== 200) throw unavailable();
      const rows = await json(res);
      if (!Array.isArray(rows)) throw unavailable();
      for (const r of rows as { path?: unknown; signedURL?: unknown }[]) {
        if (typeof r.path === 'string' && typeof r.signedURL === 'string') out.set(r.path, `${base}${r.signedURL}`);
      }
      return out;
    },

    async remove(paths) {
      if (paths.length === 0) return;
      const res = await call(`/object/${bucket}`, jsonInit('DELETE', { prefixes: paths }));
      if (res.status !== 200) throw unavailable();
      await res.body?.cancel().catch(() => undefined);
    },
  };
}

/** Reads at most HEAD_BYTES from the body and drops the rest. */
async function readHead(res: Response): Promise<Uint8Array> {
  const reader = res.body?.getReader();
  if (reader === undefined) return new Uint8Array(0);
  const chunks: Uint8Array[] = [];
  let have = 0;
  try {
    while (have < HEAD_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      have += value.length;
    }
  } catch {
    throw unavailable();
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  const all = new Uint8Array(have);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.length;
  }
  return all.slice(0, HEAD_BYTES);
}

/**
 * Reads the whole body, counting the bytes actually received. A chunk that would take the total past `maxBytes` is
 * never kept: the body is cancelled and the answer is 'tooLarge', so at most `maxBytes` bytes are held (plus the one
 * chunk in flight) whatever the response headers claim. A read error is STORAGE_UNAVAILABLE.
 */
async function readBounded(res: Response, maxBytes: number): Promise<Uint8Array | 'tooLarge'> {
  const reader = res.body?.getReader();
  if (reader === undefined) return new Uint8Array(0);
  const chunks: Uint8Array[] = [];
  let have = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      have += value.length;
      if (have > maxBytes) return 'tooLarge';
      chunks.push(value);
    }
  } catch {
    throw unavailable();
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  const all = new Uint8Array(have);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.length;
  }
  return all;
}

/** No Storage configured (STORAGE_MODE unset or disabled): every call fails STORAGE_UNAVAILABLE. */
export function disabledObjectStore(): ObjectStore {
  const fail = async (): Promise<never> => {
    throw unavailable();
  };
  return { signUpload: fail, stat: fail, read: fail, signReads: fail, remove: fail };
}

export interface MemoryObjectStore extends ObjectStore {
  /** Puts an object, as if the client had uploaded it. */
  put(path: string, bytes: Uint8Array, contentType: string): void;
  has(path: string): boolean;
  /** Makes every call fail with STORAGE_UNAVAILABLE until switched off. */
  fail(on?: boolean): void;
}

/** Test double. URLs look like `memory://<path>?…`. */
export function memoryObjectStore(): MemoryObjectStore {
  const objects = new Map<string, { bytes: Uint8Array; contentType: string }>();
  let failing = false;
  const check = (): void => {
    if (failing) throw unavailable();
  };
  return {
    put(path, bytes, contentType) {
      objects.set(path, { bytes: Uint8Array.from(bytes), contentType });
    },
    has: (path) => objects.has(path),
    fail(on = true) {
      failing = on;
    },
    async signUpload(path) {
      check();
      return { url: `memory://${path}?upload=1`, expiresAt: new Date(Date.now() + 2 * 3600_000).toISOString() };
    },
    async stat(path) {
      check();
      const o = objects.get(path);
      return o === undefined ? null : { byteSize: o.bytes.length, contentType: o.contentType, head: o.bytes.slice(0, HEAD_BYTES) };
    },
    async read(path, maxBytes) {
      check();
      const o = objects.get(path);
      if (o === undefined) return null;
      if (o.bytes.length > maxBytes) return 'tooLarge';
      return { contentType: o.contentType, bytes: Uint8Array.from(o.bytes) };
    },
    async signReads(paths, ttlSeconds) {
      check();
      const out = new Map<string, string>();
      for (const p of paths) if (objects.has(p)) out.set(p, `memory://${p}?ttl=${ttlSeconds}`);
      return out;
    },
    async remove(paths) {
      check();
      for (const p of paths) objects.delete(p);
    },
  };
}
