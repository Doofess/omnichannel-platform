import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner, roleUrl } from '../../../tests/integration/db/support/db.js';
import { seedBranch, seedMedia, type Branch } from '../../../tests/integration/db/support/fixtures.js';
import { createDb } from '../src/db/client.js';
import { memoryObjectStore } from '../src/media/store.js';
import { dbWorkerClock } from '../src/worker/db.js';
import { runOnce } from '../src/worker/main.js';
import { cleanMedia } from '../src/worker/media.js';

// Plan 16, Task 3: the worker step that removes retired and abandoned (24 h) uploads from the store and marks the rows
// removed. A store failure leaves the rows for the next pass.

const wdb = createDb(roleUrl('app_worker_authenticator', 'local-only-worker'), { max: 4 });
let b: Branch;

beforeAll(async () => {
  b = await seedBranch();
}, 60_000);
afterAll(async () => {
  await wdb.$client.end({ timeout: 1 });
});

const stateOf = async (id: string): Promise<{ state: string; removed: boolean }> => {
  const r = await owner`select state, removed_at is not null as removed from app.media_objects where id = ${id}`;
  return { state: r[0]!['state'] as string, removed: r[0]!['removed'] as boolean };
};
const age = (id: string, hours: number) =>
  owner`update app.media_objects set created_at = now() - make_interval(hours => ${hours}) where id = ${id}`;
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** The branch's rows only: other test files share the database, so the pass is bounded to what this test seeded. */
async function seedSet(store: ReturnType<typeof memoryObjectStore>) {
  const retired = await seedMedia(b, 'staff_photo', { state: 'retired', retiredAgo: '9 days' });
  const retiredRecent = await seedMedia(b, 'staff_photo', { state: 'retired', retiredAgo: '1 day' });
  const stale = await seedMedia(b, 'staff_background', { state: 'pending' });
  const fresh = await seedMedia(b, 'branch_gallery', { state: 'pending' });
  const attached = await seedMedia(b, 'staff_photo', { state: 'attached' });
  await age(stale.id, 25);
  await age(fresh.id, 1);
  for (const m of [retired, retiredRecent, stale, fresh, attached]) store.put(m.objectPath, png, 'image/png');
  return { retired, retiredRecent, stale, fresh, attached };
}

describe('cleanMedia', () => {
  it('removes a retired row and a 25-hour-old pending row, and keeps a 1-hour-old pending and an attached row', async () => {
    const store = memoryObjectStore();
    const s = await seedSet(store);
    const result = await cleanMedia(wdb, store, dbWorkerClock, 1000);
    expect(result.removed).toBeGreaterThanOrEqual(2);

    expect(await stateOf(s.retired.id)).toEqual({ state: 'removed', removed: true });
    expect(await stateOf(s.stale.id)).toEqual({ state: 'removed', removed: true });
    expect(store.has(s.retired.objectPath)).toBe(false);
    expect(store.has(s.stale.objectPath)).toBe(false);

    expect(await stateOf(s.retiredRecent.id)).toEqual({ state: 'retired', removed: false });
    expect(store.has(s.retiredRecent.objectPath)).toBe(true);
    expect(await stateOf(s.fresh.id)).toEqual({ state: 'pending', removed: false });
    expect(await stateOf(s.attached.id)).toEqual({ state: 'attached', removed: false });
    expect(store.has(s.fresh.objectPath)).toBe(true);
    expect(store.has(s.attached.objectPath)).toBe(true);

    // a second pass finds nothing of these
    const again = await cleanMedia(wdb, store, dbWorkerClock, 1000);
    expect(again.removed).toBe(0);
  });

  it('a failing store leaves both rows and the objects for the next run', async () => {
    const store = memoryObjectStore();
    const s = await seedSet(store);
    store.fail(true);
    await expect(cleanMedia(wdb, store, dbWorkerClock, 1000)).rejects.toMatchObject({ code: 'STORAGE_UNAVAILABLE' });
    store.fail(false);
    expect(await stateOf(s.retired.id)).toEqual({ state: 'retired', removed: false });
    expect(await stateOf(s.stale.id)).toEqual({ state: 'pending', removed: false });
    expect(store.has(s.retired.objectPath)).toBe(true);

    await cleanMedia(wdb, store, dbWorkerClock, 1000);
    expect(await stateOf(s.retired.id)).toEqual({ state: 'removed', removed: true });
    expect(await stateOf(s.stale.id)).toEqual({ state: 'removed', removed: true });
  });

  it('honours the limit', async () => {
    const store = memoryObjectStore();
    await owner`update app.media_objects set state = 'removed', removed_at = now() where state = 'retired'`;
    const a = await seedMedia(b, 'staff_photo', { state: 'retired', retiredAgo: '9 days' });
    const c = await seedMedia(b, 'staff_photo', { state: 'retired', retiredAgo: '9 days' });
    store.put(a.objectPath, png, 'image/png');
    store.put(c.objectPath, png, 'image/png');
    expect((await cleanMedia(wdb, store, dbWorkerClock, 1)).removed).toBe(1);
    expect((await cleanMedia(wdb, store, dbWorkerClock, 1)).removed).toBe(1);
    expect((await cleanMedia(wdb, store, dbWorkerClock, 1)).removed).toBe(0);
  });
});

describe('runOnce media step', () => {
  const transportStub = { send: async () => [], receipts: async () => ({}) };
  const base = { db: wdb, clock: dbWorkerClock, transport: transportStub, tokenKey: Buffer.alloc(32, 1), branchId: randomUUID() };

  it('runs after receipts, reports the count, and a store failure is a media step error', async () => {
    const store = memoryObjectStore();
    const m = await seedMedia(b, 'staff_photo', { state: 'retired', retiredAgo: '9 days' });
    store.put(m.objectPath, png, 'image/png');
    const ok = await runOnce({ ...base, store });
    expect(ok.errors['media']).toBeUndefined();
    expect(ok.media?.removed).toBeGreaterThanOrEqual(1);
    expect(await stateOf(m.id)).toEqual({ state: 'removed', removed: true });

    const m2 = await seedMedia(b, 'staff_photo', { state: 'retired', retiredAgo: '9 days' });
    store.fail(true);
    const bad = await runOnce({ ...base, store });
    store.fail(false);
    expect(bad.errors['media']).toBe('STORAGE_UNAVAILABLE');
    expect(bad.media).toBeNull();
    expect(await stateOf(m2.id)).toEqual({ state: 'retired', removed: false });
  });

  it('without a store the step is skipped', async () => {
    const r = await runOnce(base);
    expect(r.media).toBeNull();
    expect(r.errors['media']).toBeUndefined();
  });
});
