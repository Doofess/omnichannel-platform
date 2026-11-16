import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { RememberedCrypto, RememberedStore } from './remembered';

/** D432: the most bytes the pictures on disk may take together. */
export const IMAGE_CACHE_MAX_BYTES = 52_428_800;
/** D434: a stored picture is deleted seven days after it was stored, however often it was read since. */
export const IMAGE_CACHE_MAX_AGE_MS = 604_800_000;
/** The folder is checked for expired pictures at the first read and then at most this often. */
const SWEEP_EVERY_MS = 3_600_000;

const KEY_FILE = 'key.bin';
const OWNER_FILE = 'owner';
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
export const isUuid = (v: string): boolean => UUID.test(v);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Downloaded pictures kept on this PC across sessions and people (D432). Every file is encrypted with one random key
 * per PC that the OS wraps (`RememberedCrypto`). Nothing here is ever given an id or a path by the renderer: `objectId`
 * and `org` come from a storage link main has already accepted, and anything that is not a lowercase UUID is ignored,
 * so no name can leave the folder.
 */
export interface DiskImageCache {
  /** The picture's bytes, or null when it is not stored, does not decrypt (then deleted) or the ids are not UUIDs. */
  get(org: string, objectId: string): Promise<Uint8Array | null>;
  /** Stores a picture only while `org` still owns the folder; a wipe that came first leaves nothing of `org` behind. */
  put(org: string, objectId: string, bytes: Uint8Array): Promise<void>;
  /** Deletes one stored picture (a picture that became hidden must not stay on disk). */
  drop(objectId: string): Promise<void>;
  /** Deletes the whole folder: pictures, key and owner. */
  wipe(): Promise<void>;
}

/** A step that failed, logged without a path, a link or a token: the step's name and a plain error code at most. */
export function warnCacheError(step: string, error: unknown): void {
  const code = typeof error === 'object' && error !== null && 'code' in error ? (error as { code: unknown }).code : undefined;
  const plain = typeof code === 'string' && /^[A-Z0-9_]{1,30}$/.test(code) ? ` (${code})` : '';
  console.warn(`picture cache: ${step} failed${plain}`);
}

export function createDiskImageCache(
  dir: string,
  crypto: RememberedCrypto,
  options: { maxBytes?: number; now?: () => number } = {},
): DiskImageCache {
  const maxBytes = options.maxBytes ?? IMAGE_CACHE_MAX_BYTES;
  const now = options.now ?? (() => Date.now());
  let key: Buffer | null = null;
  let queue: Promise<unknown> = Promise.resolve();
  let sweptAt: number | null = null;
  const expired = (storedAtMs: number, at: number): boolean => at - storedAtMs >= IMAGE_CACHE_MAX_AGE_MS;

  /** Calls run one at a time, so the owner check, the wipe, the eviction and the rename never interleave. */
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = queue.then(fn, fn);
    queue = run.catch(() => {});
    return run;
  };

  async function wipeAll(): Promise<void> {
    key = null;
    await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  }

  /** Wipes the folder, then keeps a new random key, wrapped by the OS, in `key.bin`. */
  async function newKey(): Promise<Buffer> {
    await wipeAll();
    await mkdir(dir, { recursive: true });
    const fresh = randomBytes(32);
    const wrapped = await crypto.encrypt(fresh.toString('base64'));
    const temp = join(dir, `${KEY_FILE}.tmp`);
    await writeFile(temp, wrapped);
    await rename(temp, join(dir, KEY_FILE));
    key = fresh;
    return fresh;
  }

  /** The PC's key; a key that cannot be unwrapped (another Windows account, a damaged file) wipes the folder first. */
  async function ensureKey(): Promise<Buffer> {
    if (key !== null) return key;
    let wrapped: Buffer;
    try {
      wrapped = await readFile(join(dir, KEY_FILE));
    } catch {
      return newKey();
    }
    try {
      const unwrapped = Buffer.from(await crypto.decrypt(wrapped), 'base64');
      if (unwrapped.length === 32) {
        key = unwrapped;
        return unwrapped;
      }
    } catch {
      // Falls through to a new key.
    }
    return newKey();
  }

  const readOwner = async (): Promise<string | null> => {
    try {
      return await readFile(join(dir, OWNER_FILE), 'utf8');
    } catch {
      return null;
    }
  };

  /** Makes `org` the owner of the folder; another owner's pictures are wiped first. */
  async function claim(org: string): Promise<Buffer> {
    let current = await ensureKey();
    if ((await readOwner()) !== org) {
      current = await newKey();
      await writeFile(join(dir, OWNER_FILE), org);
    }
    return current;
  }

  function seal(current: Buffer, name: string, plain: Uint8Array): Buffer {
    const nonce = randomBytes(NONCE_BYTES);
    const cipher = createCipheriv('aes-256-gcm', current, nonce);
    cipher.setAAD(Buffer.from(name));
    const body = Buffer.concat([cipher.update(plain), cipher.final()]);
    return Buffer.concat([nonce, body, cipher.getAuthTag()]);
  }

  function open(current: Buffer, name: string, file: Buffer): Buffer | null {
    if (file.length < NONCE_BYTES + TAG_BYTES) return null;
    try {
      const decipher = createDecipheriv('aes-256-gcm', current, file.subarray(0, NONCE_BYTES));
      decipher.setAAD(Buffer.from(name));
      decipher.setAuthTag(file.subarray(file.length - TAG_BYTES));
      return Buffer.concat([decipher.update(file.subarray(NONCE_BYTES, file.length - TAG_BYTES)), decipher.final()]);
    } catch {
      return null;
    }
  }

  /**
   * A file's modified time is when the picture was stored and its access time is when it was last read: `put` sets
   * both, a read moves only the access time. Expired pictures go first (D434), then the least recently read until the
   * stored files fit; stale temp files go too. An entry that cannot be read or deleted now (another program holds it)
   * is left for the next sweep and never fails the read or the store that ran the sweep; an expired picture is not
   * served meanwhile, because `get` checks the age of the picture it reads.
   */
  async function evict(at: number): Promise<void> {
    sweptAt = at;
    const files: { name: string; size: number; at: number }[] = [];
    for (const name of await readdir(dir)) {
      try {
        if (name.endsWith('.tmp')) {
          await rm(join(dir, name), { force: true });
        } else if (UUID.test(name)) {
          const info = await stat(join(dir, name));
          if (expired(info.mtimeMs, at)) await rm(join(dir, name), { force: true });
          else files.push({ name, size: info.size, at: info.atimeMs });
        }
      } catch {
        // Left for the next sweep.
      }
    }
    files.sort((a, b) => a.at - b.at || (a.name < b.name ? -1 : 1));
    let total = files.reduce((sum, f) => sum + f.size, 0);
    for (const f of files) {
      if (total <= maxBytes) break;
      try {
        await rm(join(dir, f.name), { force: true });
        total -= f.size;
      } catch {
        // Still counted: the next one in line goes instead.
      }
    }
  }

  return {
    get: (org, objectId) =>
      serial(async () => {
        if (!UUID.test(org) || !UUID.test(objectId)) return null;
        const current = await claim(org);
        const at = now();
        // Pictures nobody opens again still leave the PC: the first read, and then one an hour, checks the folder.
        if (sweptAt === null || at - sweptAt >= SWEEP_EVERY_MS || at < sweptAt) await evict(at).catch(() => {});
        const path = join(dir, objectId);
        let file: Buffer;
        let storedAt: Date;
        try {
          storedAt = (await stat(path)).mtime;
          file = await readFile(path);
        } catch {
          return null;
        }
        const plain = expired(storedAt.getTime(), at) ? null : open(current, objectId, file);
        if (plain === null) {
          await rm(path, { force: true });
          return null;
        }
        // A read moves the access time only: reading a picture does not extend its seven days.
        await utimes(path, new Date(at), storedAt).catch(() => {});
        return plain;
      }),

    put: (org, objectId, bytes) =>
      serial(async () => {
        if (!UUID.test(org) || !UUID.test(objectId)) return;
        if (bytes.byteLength === 0 || bytes.byteLength + NONCE_BYTES + TAG_BYTES > maxBytes) return;
        // Only the owner's pictures are written: after a wipe, or for another organization, nothing is.
        if ((await readOwner()) !== org) return;
        const current = await ensureKey();
        if ((await readOwner()) !== org) return;
        const path = join(dir, objectId);
        const temp = `${path}.tmp`;
        const at = now();
        try {
          await writeFile(temp, seal(current, objectId, bytes));
          const stamp = new Date(at);
          await utimes(temp, stamp, stamp);
          await rename(temp, path);
        } catch (error) {
          await rm(temp, { force: true }).catch(() => {});
          throw error;
        }
        await evict(at);
      }),

    drop: (objectId) =>
      serial(async () => {
        if (!UUID.test(objectId)) return;
        await rm(join(dir, objectId), { force: true });
      }),

    wipe: () => serial(wipeAll),
  };
}

/** Erases the cache when no one is remembered on this PC (D432). A list that cannot be read erases nothing. */
export async function wipeWhenNobodyRemembered(
  remembered: Pick<RememberedStore, 'list'>,
  cache: Pick<DiskImageCache, 'wipe'>,
): Promise<void> {
  let nobody: boolean;
  try {
    nobody = (await remembered.list()).length === 0;
  } catch {
    return;
  }
  if (!nobody) return;
  await cache.wipe().catch((error: unknown) => warnCacheError('wipe', error));
}

/** The remembered store, which also erases the picture cache once a removal leaves no one remembered. */
export function rememberedWipingImages(store: RememberedStore, cache: Pick<DiskImageCache, 'wipe'>): RememberedStore {
  return {
    ...store,
    async remove(accountId) {
      await store.remove(accountId);
      await wipeWhenNobodyRemembered(store, cache);
    },
  };
}
