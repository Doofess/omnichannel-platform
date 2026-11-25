import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { STAFF_ORDER } from '@omni/client-core/roles';
import type { RememberedUser } from '../shared/bridge';

export const MAX_REMEMBERED = 4;
const FILE = 'remembered.bin';

/** The whole file is encrypted as one blob (safeStorage in production). */
export interface RememberedCrypto {
  encrypt(plain: string): Promise<Buffer>;
  decrypt(encrypted: Buffer): Promise<string>;
}

/** The branch names are optional: `undefined` keeps what the record holds, a value or null replaces it (D456). */
export type RememberedProfile = Pick<RememberedUser, 'accountId' | 'displayName' | 'photoDataUrl'> & {
  branchNameHe?: string | null | undefined;
  branchNameEn?: string | null | undefined;
  /** Same rule: `undefined` keeps the stored value (D457). */
  staffRoles?: string[] | undefined;
  formOfAddress?: RememberedUser['formOfAddress'] | undefined;
  /** The branch last worked in; `undefined` keeps the stored value. */
  lastBranchId?: string | null | undefined;
};

type Entry = RememberedUser & { deviceToken: string; expiresAt: string };
type Contents = { installId: string; users: Entry[] };

export interface RememberedStore {
  /** Most recent first, without tokens and without expired entries. */
  list(): Promise<RememberedUser[]>;
  /** Adds or refreshes a user at the front; a fifth pushes out the least recently used. */
  upsert(user: RememberedProfile, deviceToken: string, expiresAt: string): Promise<void>;
  token(accountId: string): Promise<string | null>;
  /** After a quick sign-in: the rotated token, its new expiry, and the user moves to the front. */
  replaceToken(accountId: string, deviceToken: string, expiresAt: string): Promise<void>;
  /**
   * After a branch is chosen: the branch last worked in and, when given, that branch's names and the staff roles held
   * there. The token, the expiry and the list order stay. An account that is not remembered is left alone.
   */
  setBranch(
    accountId: string,
    b: { lastBranchId: string; branchNameHe?: string | null; branchNameEn?: string | null; staffRoles?: string[] },
  ): Promise<void>;
  remove(accountId: string): Promise<void>;
  /** A random UUID made once per PC. */
  installId(): Promise<string>;
}

const isString = (v: unknown): v is string => typeof v === 'string';
const FORMS: readonly string[] = ['masculine', 'feminine', 'prefer_not_to_say'];
const parseForm = (v: unknown): RememberedUser['formOfAddress'] => (isString(v) && FORMS.includes(v) ? (v as RememberedUser['formOfAddress']) : null);
const parseRoles = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((r): r is string => isString(r) && (STAFF_ORDER as readonly string[]).includes(r)) : [];

function parseEntry(raw: unknown): Entry | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const e = raw as Record<string, unknown>;
  if (!isString(e.accountId) || !isString(e.displayName) || !isString(e.lastUsedAt)) return null;
  if (!isString(e.deviceToken) || !isString(e.expiresAt) || Number.isNaN(Date.parse(e.expiresAt))) return null;
  const photo = e.photoDataUrl;
  if (photo !== null && !isString(photo)) return null;
  // Records written before D456 have no branch names; they load with none. A name of any other type is dropped on its
  // own: it only labels the tile, so it never costs the person their quick sign-in.
  const branchNameHe = isString(e.branchNameHe) ? e.branchNameHe : null;
  const branchNameEn = isString(e.branchNameEn) ? e.branchNameEn : null;
  return {
    accountId: e.accountId,
    displayName: e.displayName,
    photoDataUrl: photo ?? null,
    branchNameHe,
    branchNameEn,
    staffRoles: parseRoles(e.staffRoles),
    formOfAddress: parseForm(e.formOfAddress),
    lastBranchId: isString(e.lastBranchId) ? e.lastBranchId : null,
    lastUsedAt: e.lastUsedAt,
    deviceToken: e.deviceToken,
    expiresAt: e.expiresAt,
  };
}

export function createRememberedStore(
  dir: string,
  crypto: RememberedCrypto,
  options: { now?: () => number } = {},
): RememberedStore {
  const now = options.now ?? (() => Date.now());
  const path = join(dir, FILE);
  let queue: Promise<unknown> = Promise.resolve();
  let knownInstallId: string | null = null;

  /** Operations run one at a time: each is a read-modify-write of one file. */
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = queue.then(fn, fn);
    queue = run.catch(() => {});
    return run;
  };

  /** An unreadable, undecryptable or malformed file is an empty store; it is replaced by the next write. */
  async function read(): Promise<Contents> {
    let text: string;
    try {
      text = await crypto.decrypt(readFileSync(path));
    } catch {
      return { installId: knownInstallId ?? '', users: [] };
    }
    try {
      const raw: unknown = JSON.parse(text);
      if (typeof raw !== 'object' || raw === null) throw new Error('shape');
      const obj = raw as Record<string, unknown>;
      if (!Array.isArray(obj.users)) throw new Error('shape');
      const users = obj.users.flatMap((u) => {
        const entry = parseEntry(u);
        return entry ? [entry] : [];
      });
      return { installId: isString(obj.installId) ? obj.installId : (knownInstallId ?? ''), users };
    } catch {
      return { installId: knownInstallId ?? '', users: [] };
    }
  }

  async function write(contents: Contents): Promise<void> {
    mkdirSync(dir, { recursive: true });
    const encrypted = await crypto.encrypt(JSON.stringify(contents));
    const temp = `${path}.tmp`;
    writeFileSync(temp, encrypted);
    renameSync(temp, path);
  }

  /** Loads, drops expired entries (persisting that), and makes sure an install id exists. */
  async function load(): Promise<{ contents: Contents; changed: boolean }> {
    const contents = await read();
    const live = contents.users.filter((u) => Date.parse(u.expiresAt) > now());
    let changed = live.length !== contents.users.length;
    contents.users = live;
    if (contents.installId === '') {
      contents.installId = knownInstallId ?? randomUUID();
      changed = true;
    }
    knownInstallId = contents.installId;
    return { contents, changed };
  }

  const front = (users: Entry[], entry: Entry): Entry[] =>
    [entry, ...users.filter((u) => u.accountId !== entry.accountId)].slice(0, MAX_REMEMBERED);

  return {
    list: () =>
      serial(async () => {
        const { contents, changed } = await load();
        if (changed) await write(contents).catch(() => {});
        return contents.users.map(({ deviceToken: _t, expiresAt: _e, ...user }) => user);
      }),

    upsert: (user, deviceToken, expiresAt) =>
      serial(async () => {
        const { contents } = await load();
        const old = contents.users.find((u) => u.accountId === user.accountId);
        const entry: Entry = {
          accountId: user.accountId,
          displayName: user.displayName,
          photoDataUrl: user.photoDataUrl,
          branchNameHe: user.branchNameHe === undefined ? (old?.branchNameHe ?? null) : user.branchNameHe,
          branchNameEn: user.branchNameEn === undefined ? (old?.branchNameEn ?? null) : user.branchNameEn,
          staffRoles: user.staffRoles === undefined ? (old?.staffRoles ?? []) : user.staffRoles,
          formOfAddress: user.formOfAddress === undefined ? (old?.formOfAddress ?? null) : user.formOfAddress,
          lastBranchId: user.lastBranchId === undefined ? (old?.lastBranchId ?? null) : user.lastBranchId,
          lastUsedAt: new Date(now()).toISOString(),
          deviceToken,
          expiresAt,
        };
        contents.users = front(contents.users, entry);
        await write(contents);
      }),

    token: (accountId) =>
      serial(async () => {
        const { contents, changed } = await load();
        if (changed) await write(contents).catch(() => {});
        return contents.users.find((u) => u.accountId === accountId)?.deviceToken ?? null;
      }),

    replaceToken: (accountId, deviceToken, expiresAt) =>
      serial(async () => {
        const { contents } = await load();
        const existing = contents.users.find((u) => u.accountId === accountId);
        if (!existing) return;
        contents.users = front(contents.users, { ...existing, deviceToken, expiresAt, lastUsedAt: new Date(now()).toISOString() });
        await write(contents);
      }),

    setBranch: (accountId, b) =>
      serial(async () => {
        const { contents } = await load();
        const existing = contents.users.find((u) => u.accountId === accountId);
        if (!existing) return;
        // In place: the token, the expiry, the last-used time and the order stay as they are.
        contents.users = contents.users.map((u) =>
          u.accountId === accountId
            ? {
                ...u,
                lastBranchId: b.lastBranchId,
                branchNameHe: b.branchNameHe === undefined ? u.branchNameHe : b.branchNameHe,
                branchNameEn: b.branchNameEn === undefined ? u.branchNameEn : b.branchNameEn,
                staffRoles: b.staffRoles === undefined ? u.staffRoles : b.staffRoles,
              }
            : u,
        );
        await write(contents);
      }),

    remove: (accountId) =>
      serial(async () => {
        const { contents } = await load();
        contents.users = contents.users.filter((u) => u.accountId !== accountId);
        await write(contents);
      }),

    installId: () =>
      serial(async () => {
        const { contents, changed } = await load();
        // If the file cannot be written (no encryption on this PC) the id still holds for this run.
        if (changed) await write(contents).catch(() => {});
        return contents.installId;
      }),
  };
}
