import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import { seedBranchIn, seedMemberActor, seedStaffActor, type Actor } from '../../../tests/integration/db/support/fixtures.js';
import { seedBookingWorld, type BookingWorld } from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';
import { priceIdOf, seedPricesIn } from './support/prices.js';

// Plan 31, Task 4 (D294, D310): the branch price list over HTTP, against the real database. The chain admin reads and
// edits; the branch manager family reads; a trainer and a member are refused.

const { app, db } = testApp({ now: () => new Date('2027-01-03T06:00:00Z') });
let w: BookingWorld;
let chainAdmin: Actor;
let vice: Actor;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };

beforeAll(async () => {
  w = await seedBookingWorld();
  chainAdmin = await seedStaffActor(w.b, 'chain_admin', { write: true });
  vice = await seedStaffActor(w.b, 'vice_manager', { write: true });
}, 120_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

async function send(
  method: 'GET' | 'POST' | 'PATCH',
  actor: Actor,
  role: string,
  path: string,
  body?: Record<string, unknown>,
  opts: { key?: string; branchId?: string } = {},
): Promise<Res> {
  const headers: Record<string, string> = { authorization: `Bearer ${await tokenFor(actor)}`, 'x-acting-role': role };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET') headers['idempotency-key'] = opts.key ?? randomUUID();
  const res = await app.request(`/api/v1/branches/${opts.branchId ?? w.b.branchId}/${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as Json };
}

function expectProblem(res: Res, status: number, code: string): void {
  expect({ status: res.status, code: res.body['code'] }).toEqual({ status, code });
}

const admin = (method: 'POST' | 'PATCH', path: string, body: Record<string, unknown>, opts: { key?: string } = {}): Promise<Res> =>
  send(method, chainAdmin, 'chain_admin', path, body, opts);
const versionOf = async (id: string): Promise<number> =>
  (await owner`select version::int as v from app.package_prices where id = ${id}`)[0]!['v'] as number;
const auditOf = (id: string) =>
  owner`select action, subject_kind, actor_role, reason, before_redacted, after_redacted, operation_id
        from app.audit_log where subject_id = ${id} order by created_at, id`;

// the defaults, D294, in agorot
const DEFAULTS = [
  ['couples', 1, 1, 30000],
  ['couples', 6, 1, 162000],
  ['couples', 12, 1, 288000],
  ['couples', 24, 1, 552000],
  ['couples', 48, 1, 1032000],
  ['personal', 1, 1, 20000],
  ['personal', 1, 2, 25000],
  ['personal', 6, 1, 108000],
  ['personal', 12, 2, 210000],
  ['personal', 12, 3, 222000],
  ['personal', 24, 2, 408000],
  ['personal', 24, 3, 432000],
  ['personal', 48, 1, 744000],
  ['personal', 48, 2, 768000],
  ['personal', 48, 3, 840000],
] as const;

describe('read', () => {
  it('a receptionist reads the 15 defaults, live only, ordered by kind, size, level', async () => {
    const res = await send('GET', w.receptionist, 'receptionist', 'price-list');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const prices = res.body['data']['prices'] as Json[];
    expect(prices.map((p) => [p['kind'], p['size'], p['level'], p['price_minor']])).toEqual(DEFAULTS.map((d) => [...d]));
    expect(Object.keys(prices[0]!).sort()).toEqual(['kind', 'level', 'price_id', 'price_minor', 'size', 'version']);
    expect(prices[0]).toMatchObject({ price_id: expect.any(String), version: 1 });
  });

  it('a consultant, a manager and a vice manager read it too; a trainer and a member are FORBIDDEN', async () => {
    for (const [actor, role] of [
      [w.consultant, 'consultant'],
      [w.manager, 'manager'],
      [vice, 'vice_manager'],
      [chainAdmin, 'chain_admin'],
    ] as const) {
      const res = await send('GET', actor, role, 'price-list');
      expect([role, res.status]).toEqual([role, 200]);
      expect(res.body['data']['prices']).toHaveLength(15);
    }
    expectProblem(await send('GET', w.trainerA, 'trainer', 'price-list'), 403, 'FORBIDDEN');
    const member = await seedMemberActor(w.b);
    expectProblem(await send('GET', member, 'member', 'price-list'), 403, 'FORBIDDEN');
  });
});

describe('write', () => {
  it('the chain admin creates personal 6x L2 (201); creating it again is PRICE_TAKEN; one audit row per write', async () => {
    const res = await admin('POST', 'price-list', { kind: 'personal', size: 6, level: 2, price_minor: 114000, reason: 'new tier' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body['data']).toMatchObject({ kind: 'personal', size: 6, level: 2, price_minor: 114000, version: 1 });
    const id = res.body['data']['price_id'] as string;
    const rows = await auditOf(id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: 'price.create', subject_kind: 'price', actor_role: 'chain_admin', reason: 'new tier', before_redacted: null });
    expect(rows[0]!['after_redacted']).toMatchObject({ kind: 'personal', size: 6, level: 2, price_minor: 114000 });

    expectProblem(await admin('POST', 'price-list', { kind: 'personal', size: 6, level: 2, price_minor: 115000, reason: 'again' }), 409, 'PRICE_TAKEN');
    expect(await auditOf(id)).toHaveLength(1);
    const live = await owner`select count(*)::int as n from app.package_prices where branch_id = ${w.b.branchId} and kind = 'personal' and size = 6 and level = 2 and retired_at is null`;
    expect(live[0]!['n']).toBe(1);
    // the new entry shows in the list between 6x L1 and 12x L2
    const list = (await send('GET', w.receptionist, 'receptionist', 'price-list')).body['data']['prices'] as Json[];
    expect(list.map((p) => `${p['kind']}-${p['size']}-${p['level']}`)).toContain('personal-6-2');
  });

  it('the manager and the vice manager cannot create, change or retire (D310); nothing is written', async () => {
    const id = await priceIdOf(w.b.branchId, 'personal', 24, 2);
    const v = await versionOf(id);
    for (const [actor, role] of [
      [w.manager, 'manager'],
      [vice, 'vice_manager'],
      [w.consultant, 'consultant'],
      [w.receptionist, 'receptionist'],
      [w.trainerA, 'trainer'],
    ] as const) {
      expectProblem(await send('POST', actor, role, 'price-list', { kind: 'personal', size: 24, level: 5, price_minor: 1, reason: 'x' }), 403, 'FORBIDDEN');
      expectProblem(await send('PATCH', actor, role, `price-list/${id}`, { price_minor: 1, reason: 'x', expected_version: v }), 403, 'FORBIDDEN');
      expectProblem(await send('POST', actor, role, `price-list/${id}/retire`, { reason: 'x', expected_version: v }), 403, 'FORBIDDEN');
    }
    expect(await versionOf(id)).toBe(v);
    expect((await auditOf(id)).length).toBe(0);
  });

  it('PATCH changes the price and bumps the version; a stale version is VERSION_CONFLICT; the same price is a no-op', async () => {
    const created = await admin('POST', 'price-list', { kind: 'couples', size: 1, level: 2, price_minor: 35000, reason: 'tier' });
    const id = created.body['data']['price_id'] as string;
    expectProblem(await admin('PATCH', `price-list/${id}`, { price_minor: 36000, reason: 'raise', expected_version: 5 }), 409, 'VERSION_CONFLICT');
    expect((await owner`select price_minor::int as p from app.package_prices where id = ${id}`)[0]!['p']).toBe(35000);

    const edit = await admin('PATCH', `price-list/${id}`, { price_minor: 36000, reason: 'raise', expected_version: 1 });
    expect(edit.status, JSON.stringify(edit.body)).toBe(200);
    expect(edit.body['data']).toMatchObject({ price_id: id, price_minor: 36000, version: 2 });
    let rows = await auditOf(id);
    expect(rows.map((r) => r['action'])).toEqual(['price.create', 'price.update']);
    expect(rows[1]).toMatchObject({ actor_role: 'chain_admin', reason: 'raise' });
    expect(rows[1]!['before_redacted']).toMatchObject({ price_minor: 35000 });
    expect(rows[1]!['after_redacted']).toMatchObject({ price_minor: 36000 });

    // same price: answers the entry, no version bump, no audit row
    const same = await admin('PATCH', `price-list/${id}`, { price_minor: 36000, reason: 'again', expected_version: 2 });
    expect(same.status, JSON.stringify(same.body)).toBe(200);
    expect(same.body['data']).toMatchObject({ price_id: id, price_minor: 36000, version: 2 });
    expect(await versionOf(id)).toBe(2);
    rows = await auditOf(id);
    expect(rows).toHaveLength(2);
  });

  it('retire hides the entry from the list and audits; PATCH or retire of a retired entry is PRICE_RETIRED; the slot is free again', async () => {
    const created = await admin('POST', 'price-list', { kind: 'personal', size: 24, level: 7, price_minor: 400000, reason: 'tier' });
    const id = created.body['data']['price_id'] as string;
    const retired = await admin('POST', `price-list/${id}/retire`, { reason: 'dropped', expected_version: 1 });
    expect(retired.status, JSON.stringify(retired.body)).toBe(200);
    expect(retired.body['data']).toMatchObject({ price_id: id, price_minor: 400000 });
    const rows = await auditOf(id);
    expect(rows.map((r) => r['action'])).toEqual(['price.create', 'price.retire']);
    expect(rows[1]).toMatchObject({ reason: 'dropped', actor_role: 'chain_admin' });
    const list = (await send('GET', chainAdmin, 'chain_admin', 'price-list')).body['data']['prices'] as Json[];
    expect(list.map((p) => p['price_id'])).not.toContain(id);

    const v = await versionOf(id);
    expectProblem(await admin('PATCH', `price-list/${id}`, { price_minor: 1000, reason: 'x', expected_version: v }), 409, 'PRICE_RETIRED');
    expectProblem(await admin('POST', `price-list/${id}/retire`, { reason: 'x', expected_version: v }), 409, 'PRICE_RETIRED');
    expect((await auditOf(id)).length).toBe(2);

    const again = await admin('POST', 'price-list', { kind: 'personal', size: 24, level: 7, price_minor: 410000, reason: 'back' });
    expect(again.status, JSON.stringify(again.body)).toBe(201);
    expect(again.body['data']['price_id']).not.toBe(id);
  });

  it('a stale version on retire is VERSION_CONFLICT; an unknown or other-branch entry is NOT_FOUND', async () => {
    const created = await admin('POST', 'price-list', { kind: 'personal', size: 12, level: 6, price_minor: 230000, reason: 'tier' });
    const id = created.body['data']['price_id'] as string;
    expectProblem(await admin('POST', `price-list/${id}/retire`, { reason: 'x', expected_version: 9 }), 409, 'VERSION_CONFLICT');
    expectProblem(await admin('PATCH', `price-list/${randomUUID()}`, { price_minor: 1000, reason: 'x', expected_version: 1 }), 404, 'NOT_FOUND');
    expectProblem(await admin('POST', `price-list/${randomUUID()}/retire`, { reason: 'x', expected_version: 1 }), 404, 'NOT_FOUND');
    expectProblem(await admin('PATCH', 'price-list/not-a-uuid', { price_minor: 1000, reason: 'x', expected_version: 1 }), 404, 'NOT_FOUND');

    const other = await seedBranchIn(w.b.orgId);
    await seedPricesIn(other.branchId);
    const foreign = await priceIdOf(other.branchId, 'personal', 6, 1);
    // an entry of another branch is not reachable through this branch's path, even for the chain admin
    expectProblem(await admin('PATCH', `price-list/${foreign}`, { price_minor: 1000, reason: 'x', expected_version: 1 }), 404, 'NOT_FOUND');
    expectProblem(await admin('POST', `price-list/${foreign}/retire`, { reason: 'x', expected_version: 1 }), 404, 'NOT_FOUND');
    expect((await owner`select price_minor::int as p, retired_at from app.package_prices where id = ${foreign}`)[0]).toMatchObject({ p: 108000, retired_at: null });
  });

  it('bad bodies are INVALID_REQUEST', async () => {
    const id = await priceIdOf(w.b.branchId, 'personal', 48, 3);
    const ok = { kind: 'personal', size: 6, level: 4, price_minor: 100000, reason: 'x' };
    for (const bad of [
      { ...ok, size: 5 },
      { ...ok, level: 0 },
      { ...ok, level: 10 },
      { ...ok, kind: 'counselling' },
      { ...ok, price_minor: 0 },
      { ...ok, price_minor: 1.5 },
      { ...ok, reason: '  ' },
      { ...ok, bogus: 1 },
      { kind: 'personal', size: 6, level: 4, price_minor: 100000 },
    ]) {
      expectProblem(await admin('POST', 'price-list', bad), 400, 'INVALID_REQUEST');
    }
    for (const bad of [
      { price_minor: 0, reason: 'x', expected_version: 1 },
      { price_minor: 5, reason: 'x', expected_version: 0 },
      { price_minor: 5, reason: 'x' },
      { price_minor: 5, expected_version: 1 },
      { price_minor: 5, reason: 'x', expected_version: 1, kind: 'couples' },
    ]) {
      expectProblem(await admin('PATCH', `price-list/${id}`, bad), 400, 'INVALID_REQUEST');
    }
    expectProblem(await admin('POST', `price-list/${id}/retire`, { reason: 'x' }), 400, 'INVALID_REQUEST');
    expectProblem(await admin('POST', `price-list/${id}/retire`, { expected_version: 1 }), 400, 'INVALID_REQUEST');
    expect((await owner`select price_minor::int as p, retired_at from app.package_prices where id = ${id}`)[0]).toMatchObject({ p: 840000, retired_at: null });
  });

  it('replaying one Idempotency-Key creates one entry and one audit row', async () => {
    const key = randomUUID();
    const body = { kind: 'personal', size: 48, level: 5, price_minor: 900000, reason: 'tier' };
    const a = await admin('POST', 'price-list', body, { key });
    const b = await admin('POST', 'price-list', body, { key });
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(b.body['data']['price_id']).toBe(a.body['data']['price_id']);
    expect(await auditOf(a.body['data']['price_id'])).toHaveLength(1);
  });
});
