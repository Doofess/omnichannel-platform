import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDiskImageCache,
  IMAGE_CACHE_MAX_AGE_MS,
  rememberedWipingImages,
  warnCacheError,
  wipeWhenNobodyRemembered,
} from '../../src/main/image-cache';
import type { RememberedCrypto, RememberedStore } from '../../src/main/remembered';

const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';
const id = (n: number) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** Wraps with a marker so a key it cannot unwrap (another PC, another Windows account) fails the way DPAPI does. */
function fakeCrypto(): RememberedCrypto & { broken: boolean } {
  const state = {
    broken: false,
    async encrypt(plain: string) {
      return Buffer.from(`wrapped:${plain}`);
    },
    async decrypt(encrypted: Buffer) {
      const text = encrypted.toString();
      if (state.broken || !text.startsWith('wrapped:')) throw new Error('cannot unwrap');
      return text.slice('wrapped:'.length);
    },
  };
  return state;
}

/** Recognisable bytes: a run that would show in a plain file. */
const picture = (n: number, size = 64) => new Uint8Array(size).fill(n);
const names = (path: string) => readdirSync(path).sort();
const namesOrEmpty = (path: string): string[] => {
  try {
    return names(path);
  } catch {
    return [];
  }
};
const pictures = (path: string) => names(path).filter((n) => n.length === 36);

let root: string;
let dir: string;
let clock: number;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'image-cache-'));
  dir = join(root, 'images');
  clock = Date.parse('2026-11-16T10:00:00Z');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const open = (over: { maxBytes?: number; crypto?: RememberedCrypto } = {}) =>
  createDiskImageCache(dir, over.crypto ?? fakeCrypto(), {
    ...(over.maxBytes !== undefined ? { maxBytes: over.maxBytes } : {}),
    now: () => (clock += 1000),
  });

describe('disk image cache', () => {
  it('serves a stored picture to a new instance', async () => {
    const crypto = fakeCrypto();
    const first = open({ crypto });
    expect(await first.get(ORG_A, id(1))).toBeNull();
    await first.put(ORG_A, id(1), picture(7));
    const second = open({ crypto });
    expect(Array.from((await second.get(ORG_A, id(1))) ?? [])).toEqual(Array.from(picture(7)));
  });

  it('the stored file is not the picture bytes and does not decrypt under another name', async () => {
    const cache = open();
    await cache.get(ORG_A, id(1));
    await cache.put(ORG_A, id(1), picture(7));
    const raw = readFileSync(join(dir, id(1)));
    expect(raw.length).toBe(12 + 64 + 16);
    expect(raw.includes(Buffer.from(picture(7, 16)))).toBe(false);
    // The same bytes under another file name fail the tag (the name is the additional data).
    writeFileSync(join(dir, id(2)), raw);
    expect(await cache.get(ORG_A, id(2))).toBeNull();
    expect(names(dir)).not.toContain(id(2));
    expect(await cache.get(ORG_A, id(1))).not.toBeNull();
  });

  it('no file in the folder ever holds the picture bytes, and no temp copy is left', async () => {
    const cache = open();
    await cache.get(ORG_A, id(1));
    await cache.put(ORG_A, id(1), picture(9, 4096));
    for (const name of readdirSync(dir)) {
      expect(readFileSync(join(dir, name)).includes(Buffer.from(picture(9, 32)))).toBe(false);
    }
    expect(names(dir)).toEqual(['key.bin', 'owner', id(1)].sort());
  });

  it('a link from another organization wipes the cache before reading', async () => {
    const cache = open();
    await cache.get(ORG_A, id(1));
    await cache.put(ORG_A, id(1), picture(7));
    expect(await cache.get(ORG_B, id(1))).toBeNull();
    expect(names(dir)).not.toContain(id(1));
    expect(readFileSync(join(dir, 'owner'), 'utf8')).toBe(ORG_B);
    // Organization A's picture does not come back for A either: B owns the folder now.
    expect(await cache.get(ORG_A, id(1))).toBeNull();
  });

  it('past the cap the least recently read go first', async () => {
    // Each file is 12 + 30 + 16 = 58 bytes.
    const cache = open({ maxBytes: 58 * 2 + 10 });
    await cache.get(ORG_A, id(1));
    await cache.put(ORG_A, id(1), picture(1, 30));
    await cache.put(ORG_A, id(2), picture(2, 30));
    await cache.get(ORG_A, id(1)); // id 1 was read after id 2 was written
    await cache.put(ORG_A, id(3), picture(3, 30));
    expect(pictures(dir)).toEqual([id(1), id(3)]);
  });

  it('a picture larger than the cap is not stored and keeps the others', async () => {
    const cache = open({ maxBytes: 100 });
    await cache.get(ORG_A, id(1));
    await cache.put(ORG_A, id(1), picture(1, 30));
    await cache.put(ORG_A, id(2), picture(2, 200));
    expect(pictures(dir)).toEqual([id(1)]);
  });

  it('a file that fails to decrypt is deleted and reads as missing', async () => {
    const cache = open();
    await cache.get(ORG_A, id(1));
    await cache.put(ORG_A, id(1), picture(7));
    const raw = readFileSync(join(dir, id(1)));
    raw[20] = (raw[20] ?? 0) ^ 0xff;
    writeFileSync(join(dir, id(1)), raw);
    expect(await cache.get(ORG_A, id(1))).toBeNull();
    expect(names(dir)).not.toContain(id(1));
    writeFileSync(join(dir, id(2)), Buffer.alloc(10)); // shorter than nonce plus tag
    expect(await cache.get(ORG_A, id(2))).toBeNull();
    expect(names(dir)).not.toContain(id(2));
  });

  it('an unreadable key wipes the folder and starts a new one', async () => {
    const crypto = fakeCrypto();
    const first = open({ crypto });
    await first.get(ORG_A, id(1));
    await first.put(ORG_A, id(1), picture(7));
    const oldKey = readFileSync(join(dir, 'key.bin'));
    crypto.broken = true;
    const second = open({ crypto });
    expect(await second.get(ORG_A, id(1))).toBeNull();
    expect(names(dir)).not.toContain(id(1));
    crypto.broken = false;
    expect(await second.get(ORG_A, id(1))).toBeNull();
    await second.put(ORG_A, id(1), picture(8));
    expect(Array.from((await second.get(ORG_A, id(1))) ?? [])).toEqual(Array.from(picture(8)));
    expect(readFileSync(join(dir, 'key.bin')).equals(oldKey)).toBe(false);
  });

  it('a key that is not 32 bytes counts as unreadable', async () => {
    const cache = open();
    await cache.get(ORG_A, id(1));
    await cache.put(ORG_A, id(1), picture(7));
    writeFileSync(join(dir, 'key.bin'), Buffer.from('wrapped:AAAA'));
    expect(await open().get(ORG_A, id(1))).toBeNull();
    expect(names(dir)).not.toContain(id(1));
  });

  it('an object id that is not a UUID is never written, read or deleted', async () => {
    const cache = open();
    await cache.get(ORG_A, id(1));
    const before = names(dir);
    for (const bad of ['../owner', 'x', id(1).toUpperCase(), `${id(1)}/..`, '', 'key.bin']) {
      await cache.put(ORG_A, bad, picture(1));
      expect(await cache.get(ORG_A, bad)).toBeNull();
      await cache.drop(bad);
    }
    await cache.put('not-an-org', id(2), picture(1));
    expect(await cache.get('../x', id(2))).toBeNull();
    expect(names(dir)).toEqual(before);
    expect(readFileSync(join(dir, 'owner'), 'utf8')).toBe(ORG_A);
    expect(names(root)).toEqual(['images']);
  });

  it('drop deletes one stored picture and not the others', async () => {
    const cache = open();
    await cache.get(ORG_A, id(1));
    await cache.put(ORG_A, id(1), picture(1));
    await cache.put(ORG_A, id(2), picture(2));
    await cache.drop(id(1));
    await cache.drop(id(3));
    expect(await cache.get(ORG_A, id(1))).toBeNull();
    expect(await cache.get(ORG_A, id(2))).not.toBeNull();
  });

  it('a put that was waiting when the cache is wiped for another organization writes nothing under the old one', async () => {
    const cache = open();
    await cache.get(ORG_A, id(1));
    const wiping = cache.get(ORG_B, id(2));
    const late = cache.put(ORG_A, id(1), picture(7));
    await Promise.all([wiping, late]);
    expect(names(dir)).not.toContain(id(1));
    expect(readFileSync(join(dir, 'owner'), 'utf8')).toBe(ORG_B);
    expect(await cache.get(ORG_A, id(1))).toBeNull();
  });

  it('a put that was waiting when the cache is wiped writes nothing', async () => {
    const cache = open();
    await cache.get(ORG_A, id(1));
    const wiping = cache.wipe();
    const late = cache.put(ORG_A, id(1), picture(7));
    await Promise.all([wiping, late]);
    expect(namesOrEmpty(dir)).toEqual([]);
  });

  it('a put for an organization that does not own the folder writes nothing', async () => {
    const cache = open();
    await cache.put(ORG_A, id(1), picture(7)); // nobody has claimed the folder yet
    expect(namesOrEmpty(dir)).toEqual([]);
    await cache.get(ORG_B, id(9));
    await cache.put(ORG_A, id(1), picture(7));
    expect(names(dir)).not.toContain(id(1));
  });

  it('wipe removes the folder and the next get starts again', async () => {
    const cache = open();
    await cache.get(ORG_A, id(1));
    await cache.put(ORG_A, id(1), picture(7));
    await cache.wipe();
    expect(namesOrEmpty(dir)).toEqual([]);
    expect(await cache.get(ORG_A, id(1))).toBeNull();
    await cache.put(ORG_A, id(1), picture(7));
    expect(await cache.get(ORG_A, id(1))).not.toBeNull();
  });

  it('a stale temp file is removed and never counted', async () => {
    const cache = open({ maxBytes: 80 });
    await cache.get(ORG_A, id(1));
    writeFileSync(join(dir, `${id(5)}.tmp`), Buffer.alloc(500));
    await cache.put(ORG_A, id(1), picture(1, 30));
    expect(names(dir)).not.toContain(`${id(5)}.tmp`);
    expect(names(dir)).toContain(id(1));
  });

});

describe('picture age limit (D434)', () => {
  const DAY = 86_400_000;
  const WEEK = 604_800_000;
  const T = Date.parse('2026-11-16T10:00:00Z');
  let t: number;
  beforeEach(() => {
    t = T;
  });
  /** A cache whose clock stands still until the test moves it. */
  const at = () => createDiskImageCache(dir, fakeCrypto(), { now: () => t });
  const bytesOf = async (cache: ReturnType<typeof at>, n: number) => Array.from((await cache.get(ORG_A, id(n))) ?? []);

  it('the limit is seven days', () => {
    expect(IMAGE_CACHE_MAX_AGE_MS).toBe(WEEK);
  });

  it('a picture seven days old is a miss and is deleted; a millisecond younger is served', async () => {
    const cache = at();
    await cache.get(ORG_A, id(1));
    await cache.put(ORG_A, id(1), picture(7));
    t = T + WEEK - 1;
    expect(await bytesOf(cache, 1)).toEqual(Array.from(picture(7)));
    t = T + WEEK;
    expect(await cache.get(ORG_A, id(1))).toBeNull();
    expect(pictures(dir)).toEqual([]);
  });

  it('reading does not extend the life of a picture', async () => {
    const cache = at();
    await cache.get(ORG_A, id(1));
    await cache.put(ORG_A, id(1), picture(7));
    for (let day = 1; day <= 6; day++) {
      t = T + day * DAY;
      expect(await cache.get(ORG_A, id(1))).not.toBeNull();
    }
    t = T + WEEK + 1;
    expect(await cache.get(ORG_A, id(1))).toBeNull();
  });

  it('storing a picture again starts a new seven days', async () => {
    const cache = at();
    await cache.get(ORG_A, id(1));
    await cache.put(ORG_A, id(1), picture(7));
    t = T + 6 * DAY;
    await cache.put(ORG_A, id(1), picture(8));
    t = T + 12 * DAY;
    expect(await bytesOf(cache, 1)).toEqual(Array.from(picture(8)));
  });

  it('storing a picture sweeps the expired ones nobody read', async () => {
    const cache = at();
    await cache.get(ORG_A, id(1));
    await cache.put(ORG_A, id(1), picture(1));
    t = T + 8 * DAY;
    await cache.put(ORG_A, id(2), picture(2));
    expect(pictures(dir)).toEqual([id(2)]);
  });

  it('reading any picture sweeps the expired ones, in a running app and after a restart', async () => {
    const cache = at();
    await cache.get(ORG_A, id(1));
    await cache.put(ORG_A, id(1), picture(1));
    await cache.put(ORG_A, id(2), picture(2));
    t = T + 8 * DAY;
    expect(await cache.get(ORG_A, id(9))).toBeNull(); // another picture, not stored
    expect(pictures(dir)).toEqual([]);

    t = T + 9 * DAY;
    await cache.put(ORG_A, id(3), picture(3));
    t = T + 17 * DAY;
    const restarted = at();
    expect(await restarted.get(ORG_A, id(9))).toBeNull();
    expect(pictures(dir)).toEqual([]);
  });

  it('a sweep keeps the pictures that are young enough', async () => {
    const cache = at();
    await cache.get(ORG_A, id(1));
    await cache.put(ORG_A, id(1), picture(1));
    t = T + 3 * DAY;
    await cache.put(ORG_A, id(2), picture(2));
    t = T + 8 * DAY;
    await cache.get(ORG_A, id(9));
    expect(pictures(dir)).toEqual([id(2)]);
  });

  it('a sweep that cannot delete an entry still serves and stores pictures, and deletes the other expired ones', async () => {
    const cache = at();
    await cache.get(ORG_A, id(1));
    await cache.put(ORG_A, id(1), picture(1));
    // An expired entry that `rm` refuses: a folder with a picture's name (a locked file fails the same way).
    mkdirSync(join(dir, id(0)));
    const old = new Date(T - 8 * DAY);
    utimesSync(join(dir, id(0)), old, old);
    t = T + 2 * DAY;
    await cache.put(ORG_A, id(2), picture(2)); // the sweep after a store meets the folder
    expect(await bytesOf(cache, 2)).toEqual(Array.from(picture(2)));
    t = T + 8 * DAY;
    // The sweep at this read meets the folder first (its name sorts first) and still deletes the expired picture 1.
    expect(await bytesOf(cache, 2)).toEqual(Array.from(picture(2)));
    expect(pictures(dir)).toEqual([id(0), id(2)]);
    const restarted = at();
    expect(await bytesOf(restarted, 2)).toEqual(Array.from(picture(2)));
  });

  it('a file kept by the previous version expires by its modified time', async () => {
    const cache = at();
    await cache.get(ORG_A, id(1));
    await cache.put(ORG_A, id(1), picture(7));
    // The previous version set both times at every read: a file last read eight days ago.
    const old = new Date(T - 8 * DAY);
    utimesSync(join(dir, id(1)), old, old);
    expect(await cache.get(ORG_A, id(1))).toBeNull();
    expect(pictures(dir)).toEqual([]);
  });

  it('a read picture outlasts an unread one stored after it when the folder is full', async () => {
    // Each file is 12 + 30 + 16 = 58 bytes. The times are a minute apart, so the order does not rest on the clock's step.
    const cache = createDiskImageCache(dir, fakeCrypto(), { maxBytes: 58 * 2 + 10, now: () => t });
    await cache.get(ORG_A, id(1));
    await cache.put(ORG_A, id(1), picture(1, 30));
    t += 60_000;
    await cache.put(ORG_A, id(2), picture(2, 30));
    t += 60_000;
    await cache.get(ORG_A, id(1));
    t += 60_000;
    await cache.put(ORG_A, id(3), picture(3, 30));
    expect(pictures(dir)).toEqual([id(1), id(3)]);
  });
});

describe('cache wiring', () => {
  const store = (users: unknown[]): RememberedStore =>
    ({ list: vi.fn(async () => users), remove: vi.fn(async () => {}) }) as unknown as RememberedStore;

  it('with no one remembered the cache is wiped at start', async () => {
    const wipe = vi.fn(async () => {});
    await wipeWhenNobodyRemembered(store([]), { wipe });
    expect(wipe).toHaveBeenCalledTimes(1);
  });

  it('with someone remembered the cache is kept at start, and a failing list wipes nothing', async () => {
    const wipe = vi.fn(async () => {});
    await wipeWhenNobodyRemembered(store([{ accountId: 'a' }]), { wipe });
    await wipeWhenNobodyRemembered({ list: async () => Promise.reject(new Error('no key')) }, { wipe });
    expect(wipe).not.toHaveBeenCalled();
  });

  it('removing the last remembered person wipes the cache, removing another does not', async () => {
    const wipe = vi.fn(async () => {});
    let users: { accountId: string }[] = [{ accountId: 'a' }, { accountId: 'b' }];
    const inner = {
      list: async () => users,
      remove: vi.fn(async (account: string) => {
        users = users.filter((u) => u.accountId !== account);
      }),
    } as unknown as RememberedStore;
    const wrapped = rememberedWipingImages(inner, { wipe });
    await wrapped.remove('a');
    expect(wipe).not.toHaveBeenCalled();
    await wrapped.remove('b');
    expect(inner.remove).toHaveBeenCalledTimes(2);
    expect(wipe).toHaveBeenCalledTimes(1);
  });

  it('a wipe that fails does not fail the removal and warns once without a path', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const wipe = vi.fn(async () => Promise.reject(Object.assign(new Error('EPERM C:\\Users\\someone\\AppData\\images'), { code: 'EPERM' })));
    const wrapped = rememberedWipingImages(store([]), { wipe });
    await expect(wrapped.remove('a')).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/Users|someone|AppData/);
    warn.mockRestore();
  });

  it('warnCacheError names the step and a plain error code only', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    warnCacheError('read', Object.assign(new Error('ENOSPC: C:\\Users\\x\\y?token=abc'), { code: 'ENOSPC' }));
    warnCacheError('read', new Error('https://s/x?token=abc'));
    const text = JSON.stringify(warn.mock.calls);
    expect(warn).toHaveBeenCalledTimes(2);
    expect(text).toContain('ENOSPC');
    expect(text).not.toMatch(/Users|token|https/);
    warn.mockRestore();
  });
});
