import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRememberedStore } from '../../src/main/remembered';

// A reversible fake of safeStorage: every byte is XORed, so the file never holds the JSON in plain form.
const xor = (b: Buffer) => Buffer.from(b.map((x) => x ^ 0x5a));
const fakeCrypto = {
  encrypt: async (s: string) => xor(Buffer.from(s, 'utf8')),
  decrypt: async (b: Buffer) => xor(b).toString('utf8'),
};

const DAY = 86_400_000;
const NOW = Date.parse('2026-10-28T10:00:00Z');
const iso = (ms: number) => new Date(ms).toISOString();
const user = (n: number) => ({ accountId: `acct-${n}`, displayName: `User ${n}`, photoDataUrl: null });
const inDays = (d: number) => iso(NOW + d * DAY);

let dir: string;
let clock: number;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'omni-remembered-'));
  clock = NOW;
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const open = (c = fakeCrypto) => createRememberedStore(dir, c, { now: () => clock });

describe('remembered store', () => {
  it('keeps four, most recent first', async () => {
    const store = open();
    for (let n = 1; n <= 5; n++) {
      clock = NOW + n * 1000;
      await store.upsert(user(n), `token-${n}`, inDays(30));
    }
    expect((await store.list()).map((u) => u.accountId)).toEqual(['acct-5', 'acct-4', 'acct-3', 'acct-2']);
    expect(await store.token('acct-1')).toBeNull();
    expect(await store.token('acct-5')).toBe('token-5');
  });

  it('upserting an existing user moves it to the front and keeps one entry', async () => {
    const store = open();
    await store.upsert(user(1), 'token-1', inDays(30));
    clock += 1000;
    await store.upsert(user(2), 'token-2', inDays(30));
    clock += 1000;
    await store.upsert(user(1), 'token-1b', inDays(30));
    expect((await store.list()).map((u) => u.accountId)).toEqual(['acct-1', 'acct-2']);
    expect(await store.token('acct-1')).toBe('token-1b');
  });

  it('expired entry is dropped on read', async () => {
    const store = open();
    await store.upsert(user(1), 'token-1', inDays(30));
    await store.upsert(user(2), 'token-2', inDays(10));
    clock = NOW + 11 * DAY;
    expect((await store.list()).map((u) => u.accountId)).toEqual(['acct-1']);
    expect(await store.token('acct-2')).toBeNull();
  });

  it('file holds no plain token', async () => {
    const store = open();
    await store.upsert(user(1), 'secret-device-token-123', inDays(30));
    const raw = readFileSync(join(dir, 'remembered.bin'));
    expect(raw.includes('secret-device-token-123')).toBe(false);
    expect(raw.includes('User 1')).toBe(false);
  });

  it('list never carries a token', async () => {
    const store = open();
    await store.upsert(user(1), 'secret-device-token-123', inDays(30));
    expect(JSON.stringify(await store.list())).not.toContain('secret-device-token-123');
  });

  it('installId is stable across instances', async () => {
    const first = await open().installId();
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    expect(await open().installId()).toBe(first);
    await open().upsert(user(1), 'token-1', inDays(30));
    expect(await open().installId()).toBe(first);
  });

  it('replaceToken swaps the token, the expiry and the order', async () => {
    const store = open();
    await store.upsert(user(1), 'token-1', inDays(5));
    clock += 1000;
    await store.upsert(user(2), 'token-2', inDays(30));
    clock += 1000;
    await store.replaceToken('acct-1', 'token-1b', inDays(30));
    expect(await store.token('acct-1')).toBe('token-1b');
    expect((await store.list()).map((u) => u.accountId)).toEqual(['acct-1', 'acct-2']);
    clock = NOW + 20 * DAY;
    expect(await store.token('acct-1')).toBe('token-1b');
  });

  it('remove forgets one user', async () => {
    const store = open();
    await store.upsert(user(1), 'token-1', inDays(30));
    await store.upsert(user(2), 'token-2', inDays(30));
    await store.remove('acct-1');
    expect((await store.list()).map((u) => u.accountId)).toEqual(['acct-2']);
  });

  it('a file that cannot be decrypted reads as empty and never throws', async () => {
    const store = open();
    await store.upsert(user(1), 'token-1', inDays(30));
    const broken = { ...fakeCrypto, decrypt: async () => Promise.reject(new Error('key changed')) };
    const after = open(broken);
    expect(await after.list()).toEqual([]);
    expect(await after.token('acct-1')).toBeNull();
    expect(await after.installId()).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('a corrupt file reads as empty and is replaced by the next write', async () => {
    writeFileSync(join(dir, 'remembered.bin'), Buffer.from('not encrypted at all'));
    const store = open();
    expect(await store.list()).toEqual([]);
    await store.upsert(user(1), 'token-1', inDays(30));
    expect((await open().list()).map((u) => u.accountId)).toEqual(['acct-1']);
  });

  it('decrypted text that is not the expected JSON reads as empty', async () => {
    writeFileSync(join(dir, 'remembered.bin'), await fakeCrypto.encrypt('{"users":"nope"}'));
    expect(await open().list()).toEqual([]);
  });

  it('concurrent upserts do not lose a user', async () => {
    const store = open();
    await Promise.all([1, 2, 3].map((n) => store.upsert(user(n), `token-${n}`, inDays(30))));
    expect((await store.list()).length).toBe(3);
  });
});

describe('remembered store branch names', () => {
  it('a record without branch names still loads', async () => {
    const store = open();
    await store.upsert(user(1), 'token-1', inDays(30));
    const file = join(dir, 'remembered.bin');
    const raw = JSON.parse(await fakeCrypto.decrypt(readFileSync(file)));
    for (const u of raw.users) {
      delete u.branchNameHe;
      delete u.branchNameEn;
    }
    writeFileSync(file, await fakeCrypto.encrypt(JSON.stringify(raw)));
    expect(await open().list()).toMatchObject([{ accountId: 'acct-1', branchNameHe: null, branchNameEn: null }]);
    expect(await open().token('acct-1')).toBe('token-1');
  });

  it('a branch name of the wrong type drops only that name, never the person', async () => {
    const store = open();
    await store.upsert({ ...user(1), branchNameHe: 'לנדמרק', branchNameEn: 'Landmark' }, 'token-1', inDays(30));
    const file = join(dir, 'remembered.bin');
    const raw = JSON.parse(await fakeCrypto.decrypt(readFileSync(file)));
    for (const u of raw.users) {
      u.branchNameHe = 5;
      u.branchNameEn = { name: 'Landmark' };
    }
    writeFileSync(file, await fakeCrypto.encrypt(JSON.stringify(raw)));
    expect(await open().list()).toMatchObject([{ accountId: 'acct-1', branchNameHe: null, branchNameEn: null }]);
    expect(await open().token('acct-1')).toBe('token-1');
  });

  it('upsert without branch names keeps the stored ones', async () => {
    const store = open();
    await store.upsert({ ...user(1), branchNameHe: 'לנדמרק', branchNameEn: 'Landmark' }, 'token-1', inDays(30));
    await store.upsert(user(1), 'token-1b', inDays(30));
    expect(await store.list()).toMatchObject([{ branchNameHe: 'לנדמרק', branchNameEn: 'Landmark' }]);
    await store.upsert({ ...user(1), branchNameHe: null, branchNameEn: 'Landmark 2' }, 'token-1c', inDays(30));
    expect(await store.list()).toMatchObject([{ branchNameHe: null, branchNameEn: 'Landmark 2' }]);
  });

  it('a new account starts with no branch names', async () => {
    const store = open();
    await store.upsert({ ...user(1), branchNameHe: 'לנדמרק', branchNameEn: 'Landmark' }, 'token-1', inDays(30));
    await store.upsert(user(2), 'token-2', inDays(30));
    expect((await store.list())[0]).toMatchObject({ accountId: 'acct-2', branchNameHe: null, branchNameEn: null });
  });
});

describe('remembered store staff roles and form of address', () => {
  const rewrite = async (edit: (u: Record<string, unknown>) => void) => {
    const file = join(dir, 'remembered.bin');
    const raw = JSON.parse(await fakeCrypto.decrypt(readFileSync(file)));
    for (const u of raw.users) edit(u);
    writeFileSync(file, await fakeCrypto.encrypt(JSON.stringify(raw)));
  };

  it('staff roles and the form round trip', async () => {
    const store = open();
    await store.upsert({ ...user(1), staffRoles: ['manager', 'trainer'], formOfAddress: 'feminine' }, 'token-1', inDays(30));
    expect(await open().list()).toMatchObject([{ staffRoles: ['manager', 'trainer'], formOfAddress: 'feminine' }]);
  });

  it('an old record loads with no roles and no form', async () => {
    const store = open();
    await store.upsert(user(1), 'token-1', inDays(30));
    await rewrite((u) => {
      delete u.staffRoles;
      delete u.formOfAddress;
    });
    expect(await open().list()).toMatchObject([{ accountId: 'acct-1', staffRoles: [], formOfAddress: null }]);
    expect(await open().token('acct-1')).toBe('token-1');
  });

  it('bad values drop only themselves, never the person', async () => {
    const store = open();
    await store.upsert({ ...user(1), staffRoles: ['manager'], formOfAddress: 'feminine' }, 'token-1', inDays(30));
    await rewrite((u) => {
      u.staffRoles = ['manager', 'wizard', 5];
      u.formOfAddress = 'robot';
    });
    expect(await open().list()).toMatchObject([{ accountId: 'acct-1', staffRoles: ['manager'], formOfAddress: null }]);
    await rewrite((u) => {
      u.staffRoles = 'manager';
      u.formOfAddress = 7;
    });
    expect(await open().list()).toMatchObject([{ accountId: 'acct-1', staffRoles: [], formOfAddress: null }]);
    expect(await open().token('acct-1')).toBe('token-1');
  });

  it('upsert without them keeps the stored ones, a value or null replaces them', async () => {
    const store = open();
    await store.upsert({ ...user(1), staffRoles: ['trainer'], formOfAddress: 'masculine' }, 'token-1', inDays(30));
    await store.upsert(user(1), 'token-1b', inDays(30));
    expect(await store.list()).toMatchObject([{ staffRoles: ['trainer'], formOfAddress: 'masculine' }]);
    await store.upsert({ ...user(1), staffRoles: [], formOfAddress: null }, 'token-1c', inDays(30));
    expect(await store.list()).toMatchObject([{ staffRoles: [], formOfAddress: null }]);
  });
});

describe('remembered store last branch', () => {
  it('an entry without lastBranchId loads with null', async () => {
    const store = open();
    await store.upsert(user(1), 'token-1', inDays(30));
    const file = join(dir, 'remembered.bin');
    const raw = JSON.parse(await fakeCrypto.decrypt(readFileSync(file)));
    for (const u of raw.users) delete u.lastBranchId;
    writeFileSync(file, await fakeCrypto.encrypt(JSON.stringify(raw)));
    expect(await open().list()).toMatchObject([{ accountId: 'acct-1', lastBranchId: null }]);
    // A value of the wrong type reads as null too, and never costs the person their quick sign-in.
    for (const u of raw.users) u.lastBranchId = 7;
    writeFileSync(file, await fakeCrypto.encrypt(JSON.stringify(raw)));
    expect(await open().list()).toMatchObject([{ accountId: 'acct-1', lastBranchId: null }]);
    expect(await open().token('acct-1')).toBe('token-1');
  });

  it('setBranch writes the branch, names and roles and keeps token, expiry and order', async () => {
    const store = open();
    clock = NOW + 1000;
    await store.upsert(user(1), 'token-1', inDays(30));
    clock = NOW + 2000;
    await store.upsert(user(2), 'token-2', inDays(10));
    await store.setBranch('acct-1', { lastBranchId: 'branch-b', branchNameHe: 'ב', branchNameEn: 'B', staffRoles: ['manager', 'trainer'] });
    const list = await store.list();
    expect(list.map((u) => u.accountId)).toEqual(['acct-2', 'acct-1']);
    expect(list[1]).toMatchObject({ lastBranchId: 'branch-b', branchNameHe: 'ב', branchNameEn: 'B', staffRoles: ['manager', 'trainer'], lastUsedAt: iso(NOW + 1000) });
    expect(await store.token('acct-1')).toBe('token-1');
    // The expiry did not move: 11 days on, acct-2 (10 days) is gone and acct-1 (30 days) stays.
    clock = NOW + 11 * DAY;
    expect((await store.list()).map((u) => u.accountId)).toEqual(['acct-1']);
    // Without names or roles, only the branch changes.
    await store.setBranch('acct-1', { lastBranchId: 'branch-c' });
    expect(await store.list()).toMatchObject([{ lastBranchId: 'branch-c', branchNameHe: 'ב', branchNameEn: 'B', staffRoles: ['manager', 'trainer'] }]);
    // An account that is not remembered gets nothing.
    await store.setBranch('nobody', { lastBranchId: 'branch-x' });
    expect((await store.list()).map((u) => u.accountId)).toEqual(['acct-1']);
  });

  it('upsert keeps lastBranchId when undefined', async () => {
    const store = open();
    await store.upsert(user(1), 'token-1', inDays(30));
    await store.setBranch('acct-1', { lastBranchId: 'branch-b' });
    await store.upsert(user(1), 'token-1b', inDays(30));
    expect(await store.list()).toMatchObject([{ lastBranchId: 'branch-b' }]);
    await store.upsert({ ...user(1), lastBranchId: null }, 'token-1c', inDays(30));
    expect(await store.list()).toMatchObject([{ lastBranchId: null }]);
    await store.upsert({ ...user(1), lastBranchId: 'branch-c' }, 'token-1d', inDays(30));
    expect(await store.list()).toMatchObject([{ lastBranchId: 'branch-c' }]);
  });
});
