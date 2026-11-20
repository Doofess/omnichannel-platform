import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import { seedBranchIn, seedMemberActor, seedStaffActor, seedPackage, type Actor } from '../../../tests/integration/db/support/fixtures.js';
import { addWindow, assignTrainer, at, seedBookingWorld, type BookingWorld, type MemberPerson } from './support/booking.js';
import { linkDirect } from './support/couples.js';
import { priceIdOf, retiredPriceIn, seedPricesIn } from './support/prices.js';
import { testApp, tokenFor } from './support/harness.js';

// Plan 14, Task 5: package entry, package expiry extension and the package and credit reads over HTTP, against the
// real database. Time is pinned to Sunday 2027-01-03 08:00 local (the API clock; the database keeps its own).

const { app, db } = testApp({ now: () => new Date('2027-01-03T06:00:00Z') });
let w: BookingWorld;
let chainAdmin: Actor;
let P1: string; // personal 1x L1
let P6: string; // personal 6x L1
let P12L2: string; // personal 12x L2, 210000
let C6: string; // couples 6x L1, 162000

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };

beforeAll(async () => {
  w = await seedBookingWorld();
  chainAdmin = await seedStaffActor(w.b, 'chain_admin', { write: true });
  P1 = await priceIdOf(w.b.branchId, 'personal', 1, 1);
  P6 = await priceIdOf(w.b.branchId, 'personal', 6, 1);
  P12L2 = await priceIdOf(w.b.branchId, 'personal', 12, 2);
  C6 = await priceIdOf(w.b.branchId, 'couples', 6, 1);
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
  query = '',
): Promise<Res> {
  const headers: Record<string, string> = { authorization: `Bearer ${await tokenFor(actor)}`, 'x-acting-role': role };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET') headers['idempotency-key'] = randomUUID();
  const res = await app.request(`/api/v1/branches/${w.b.branchId}/${path}${query}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as Json };
}

function expectProblem(res: Res, status: number, code: string): void {
  expect({ status: res.status, code: res.body['code'] }).toEqual({ status, code });
}

async function newMember(opts: { trainer?: string | null; active?: boolean } = {}): Promise<MemberPerson> {
  const m = (await seedMemberActor(w.b)) as MemberPerson;
  if (opts.trainer !== undefined && opts.trainer !== null) await assignTrainer(w.b, m.memberId, opts.trainer);
  if (opts.active === false) await owner`update app.member_records set active = false where id = ${m.memberId}`;
  return m;
}
const versionOf = async (memberId: string): Promise<number> =>
  (await owner`select version::int as v from app.member_records where id = ${memberId}`)[0]!['v'] as number;
const createPackage = async (actor: Actor, role: string, memberId: string, body: Record<string, unknown>): Promise<Res> =>
  send('POST', actor, role, `members/${memberId}/packages`, body);
const priceVersion = async (id: string): Promise<number> =>
  (await owner`select version::int as v from app.package_prices where id = ${id}`)[0]!['v'] as number;
/** The chain admin's price list writes: POST to the list (id null), POST `{id}/retire`, or PATCH `{id}`. */
const priceCall = async (method: 'POST' | 'PATCH', idPath: string | null, body: Record<string, unknown>): Promise<Res> =>
  send(method, chainAdmin, 'chain_admin', idPath === null ? 'price-list' : `price-list/${idPath}`, body);
const extend = async (actor: Actor, role: string, memberId: string, pkg: string, body: Record<string, unknown>): Promise<Res> =>
  send('POST', actor, role, `members/${memberId}/packages/${pkg}/extend-expiry`, body);

describe('create', () => {
  it('a consultant sells personal 12x L2 from the list with first_trainer for a member with no trainer', async () => {
    const m = await newMember();
    const res = await createPackage(w.consultant, 'consultant', m.memberId, {
      price_id: P12L2,
      expires_on: '2027-06-30',
      first_trainer_staff_id: w.trainerA.staffId,
      expected_member_version: await versionOf(m.memberId),
      reason: 'first purchase',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const { package: p, member } = res.body['data'];
    expect(p).toMatchObject({
      member_id: m.memberId,
      count: 12,
      used: 0,
      remaining: 12,
      expires_on: '2027-06-30',
      expired_now: false,
      price_per_workout_minor: null,
    });
    expect(p['purchased_at']).toEqual(expect.any(String));
    expect(p['version']).toBeGreaterThanOrEqual(1);
    expect(member).toMatchObject({
      id: m.memberId,
      assigned_trainer: { staff_id: w.trainerA.staffId },
      credit: { available: 12, expired_unused: 0 },
    });

    const ledger = await owner`
      select entry_kind, delta::int as delta, package_id::text as package_id, actor_role, actor_staff_id::text as staff
      from app.credit_ledger where member_id = ${m.memberId}`;
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({ entry_kind: 'opening', delta: 12, package_id: p['id'], actor_role: 'consultant', staff: w.consultant.staffId });
    const assignments = await owner`
      select trainer_staff_id::text as trainer, valid_until, actor_role from app.trainer_assignments where member_id = ${m.memberId}`;
    expect(assignments).toHaveLength(1);
    expect(assignments[0]).toMatchObject({ trainer: w.trainerA.staffId, valid_until: null, actor_role: 'consultant' });
    const [row] = await owner`
      select workout_history_state, version::int as v from app.member_records where id = ${m.memberId}`;
    expect(row?.['workout_history_state']).toBe('has_purchase');
    expect(member['version']).toBe(row?.['v']);
    const [pk] = await owner`
      select entered_by_staff_id::text as staff, source, price_per_workout_minor, sale_id::text as sale_id
      from app.workout_packages where id = ${p['id']}`;
    expect(pk).toMatchObject({ staff: w.consultant.staffId, source: 'consultant_entry', price_per_workout_minor: null });
    // the sale copies the list price and the Jerusalem date of the test clock (2027-01-03 08:00 local)
    const sales = await owner`
      select id::text as id, source, kind, size, level, price_minor::int as price_minor, price_id::text as price_id,
             sold_on::text as sold_on, member_id::text as member_id, couple_id, sold_by_staff_id::text as staff
      from app.package_sales where member_id = ${m.memberId}`;
    expect(sales).toHaveLength(1);
    expect(sales[0]).toMatchObject({
      id: pk?.['sale_id'], source: 'sale', kind: 'personal', size: 12, level: 2, price_minor: 210000, price_id: P12L2,
      sold_on: '2027-01-03', couple_id: null, staff: w.consultant.staffId,
    });
    const audit = await owner`
      select action, subject_kind, actor_role, reason, after_redacted from app.audit_log where subject_id = ${p['id']}`;
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ action: 'package.create', actor_role: 'consultant', reason: 'first purchase' });
    const after = audit[0]?.['after_redacted'] as Json;
    expect(after).toMatchObject({
      expires_on: '2027-06-30', price_id: P12L2, price_minor: 210000, size: 12, level: 2, sale_id: pk?.['sale_id'],
    });
    expect(after).not.toHaveProperty('count');
    expect(after).not.toHaveProperty('price_per_workout_minor');
  });

  it('a price changed after the sale leaves the sale at the price it sold for (Review Focus 3)', async () => {
    const m = await newMember({ trainer: w.trainerA.staffId });
    const res = await createPackage(w.consultant, 'consultant', m.memberId, { price_id: P12L2, expected_member_version: await versionOf(m.memberId) });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const saleRows = () => owner`select id::text as id, price_minor::int as price_minor, sold_on::text as sold_on from app.package_sales where member_id = ${m.memberId}`;
    const before = await saleRows();
    const edit = await priceCall('PATCH', P12L2, { price_minor: 230000, reason: 'new list', expected_version: await priceVersion(P12L2) });
    expect(edit.status, JSON.stringify(edit.body)).toBe(200);
    try {
      expect(await saleRows()).toEqual(before);
      expect(before[0]).toMatchObject({ price_minor: 210000 });
      // a new sale sells at the current list price; the body never carries a price
      const m2 = await newMember({ trainer: w.trainerA.staffId });
      const again = await createPackage(w.consultant, 'consultant', m2.memberId, { price_id: P12L2, expected_member_version: await versionOf(m2.memberId) });
      expect(again.status, JSON.stringify(again.body)).toBe(201);
      expect((await owner`select price_minor::int as p from app.package_sales where member_id = ${m2.memberId}`)[0]!['p']).toBe(230000);
    } finally {
      // restore the list for the other tests
      const back = await priceCall('PATCH', P12L2, { price_minor: 210000, reason: 'restore', expected_version: await priceVersion(P12L2) });
      expect(back.status, JSON.stringify(back.body)).toBe(200);
    }
  });

  it('count with a price_id, or no price_id for a personal sale, is PACKAGE_INVALID with nothing written', async () => {
    const m = await newMember({ trainer: w.trainerA.staffId });
    const v = await versionOf(m.memberId);
    for (const body of [
      { price_id: P6, count: 6 },
      { price_id: P6, price_per_workout_minor: 15000 },
      { count: 6 },
      { kind: 'personal', count: 6 },
      { kind: 'couples', count: 6 },
      { kind: 'counselling', price_id: P6 },
      { kind: 'counselling' },
      {},
      // a kind that disagrees with the entry's kind
      { kind: 'couples', price_id: P6 },
      { kind: 'personal', price_id: C6 },
    ]) {
      expectProblem(await createPackage(w.consultant, 'consultant', m.memberId, { ...body, expected_member_version: v }), 400, 'PACKAGE_INVALID');
    }
    expect((await owner`select count(*)::int as n from app.workout_packages where member_id = ${m.memberId}`)[0]!['n']).toBe(0);
    expect((await owner`select count(*)::int as n from app.package_sales where member_id = ${m.memberId}`)[0]!['n']).toBe(0);
  });

  it('an unknown or other-branch price_id is PACKAGE_INVALID; a past expiry is judged before the lookup', async () => {
    const m = await newMember({ trainer: w.trainerA.staffId });
    const v = await versionOf(m.memberId);
    expectProblem(await createPackage(w.consultant, 'consultant', m.memberId, { price_id: randomUUID(), expected_member_version: v }), 400, 'PACKAGE_INVALID');
    const other = await seedBranchIn(w.b.orgId);
    await seedPricesIn(other.branchId);
    const foreign = await priceIdOf(other.branchId, 'personal', 6, 1);
    expectProblem(await createPackage(w.consultant, 'consultant', m.memberId, { price_id: foreign, expected_member_version: v }), 400, 'PACKAGE_INVALID');
    // a past expiry comes before the entry lookup: a retired entry with a past expiry is PACKAGE_INVALID, not PRICE_RETIRED
    const retired = await retiredPriceIn(w.b.orgId, w.b.branchId);
    expectProblem(await createPackage(w.consultant, 'consultant', m.memberId, { price_id: retired, expires_on: '2027-01-02', expected_member_version: v }), 400, 'PACKAGE_INVALID');
  });

  it('a retired entry is PRICE_RETIRED and writes no package, sale, ledger or audit row (Review Focus 4)', async () => {
    const m = await newMember({ trainer: w.trainerA.staffId });
    const v = await versionOf(m.memberId);
    const retired = await retiredPriceIn(w.b.orgId, w.b.branchId);
    expectProblem(await createPackage(w.consultant, 'consultant', m.memberId, { price_id: retired, expected_member_version: v }), 409, 'PRICE_RETIRED');
    expect((await owner`select count(*)::int as n from app.workout_packages where member_id = ${m.memberId}`)[0]!['n']).toBe(0);
    expect((await owner`select count(*)::int as n from app.package_sales where member_id = ${m.memberId}`)[0]!['n']).toBe(0);
    expect((await owner`select count(*)::int as n from app.credit_ledger where member_id = ${m.memberId}`)[0]!['n']).toBe(0);
    expect((await owner`select count(*)::int as n from app.audit_log where action = 'package.create' and after_redacted->>'member_id' = ${m.memberId}`)[0]!['n']).toBe(0);
    expect(await versionOf(m.memberId)).toBe(v);
  });

  it('a retired entry is refused before the member version and the trainer rules', async () => {
    const m = await newMember();
    const retired = await retiredPriceIn(w.b.orgId, w.b.branchId);
    expectProblem(await createPackage(w.consultant, 'consultant', m.memberId, { price_id: retired, expected_member_version: 999 }), 409, 'PRICE_RETIRED');
  });

  it('retiring an entry after a sale leaves that sale, and selling the retired entry again is PRICE_RETIRED', async () => {
    const m = await newMember({ trainer: w.trainerA.staffId });
    const live = await priceCall('POST', null, { kind: 'personal', size: 6, level: 8, price_minor: 111000, reason: 'temp' });
    expect(live.status, JSON.stringify(live.body)).toBe(201);
    const id = live.body['data']['price_id'] as string;
    const sold = await createPackage(w.consultant, 'consultant', m.memberId, { price_id: id, expected_member_version: await versionOf(m.memberId) });
    expect(sold.status, JSON.stringify(sold.body)).toBe(201);
    const retire = await priceCall('POST', `${id}/retire`, { reason: 'gone', expected_version: await priceVersion(id) });
    expect(retire.status, JSON.stringify(retire.body)).toBe(200);
    // the earlier sale is untouched; selling the retired entry again is refused
    expect((await owner`select count(*)::int as n from app.package_sales where member_id = ${m.memberId}`)[0]!['n']).toBe(1);
    expectProblem(await createPackage(w.consultant, 'consultant', m.memberId, { price_id: id, expected_member_version: await versionOf(m.memberId) }), 409, 'PRICE_RETIRED');
  });

  it('counselling with count still works and writes no sale', async () => {
    const m = await newMember();
    const res = await createPackage(w.receptionist, 'receptionist', m.memberId, {
      kind: 'counselling', count: 5, expected_member_version: await versionOf(m.memberId),
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body['data']['package']).toMatchObject({ kind: 'counselling', count: 5 });
    expect((await owner`select count(*)::int as n from app.package_sales where member_id = ${m.memberId}`)[0]!['n']).toBe(0);
    expect((await owner`select sale_id from app.workout_packages where member_id = ${m.memberId}`)[0]!['sale_id']).toBeNull();
  });

  it('a member who already has a trainer needs no first_trainer_staff_id, and the trainer stays', async () => {
    const m = await newMember({ trainer: w.trainerA.staffId });
    const res = await createPackage(w.manager, 'manager', m.memberId, { price_id: P6, expected_member_version: await versionOf(m.memberId) });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body['data']['package']).toMatchObject({ count: 6, remaining: 6, expires_on: null, price_per_workout_minor: null });
    expect(res.body['data']['member']['assigned_trainer']).toMatchObject({ staff_id: w.trainerA.staffId });
    const n = (await owner`select count(*)::int as n from app.trainer_assignments where member_id = ${m.memberId}`)[0]!['n'];
    expect(n).toBe(1);
  });

  it('no current trainer and no first_trainer_staff_id is TRAINER_NOT_ASSIGNED, with nothing written', async () => {
    const m = await newMember();
    expectProblem(
      await createPackage(w.consultant, 'consultant', m.memberId, { price_id: P6, expected_member_version: await versionOf(m.memberId) }),
      422,
      'TRAINER_NOT_ASSIGNED',
    );
    const n = (await owner`select count(*)::int as n from app.workout_packages where member_id = ${m.memberId}`)[0]!['n'];
    expect(n).toBe(0);
  });

  it('first_trainer_staff_id while a trainer is assigned is INVALID_REQUEST (field first_trainer_staff_id)', async () => {
    const m = await newMember({ trainer: w.trainerA.staffId });
    const res = await createPackage(w.consultant, 'consultant', m.memberId, {
      price_id: P6,
      first_trainer_staff_id: w.trainerB.staffId,
      expected_member_version: await versionOf(m.memberId),
    });
    expectProblem(res, 400, 'INVALID_REQUEST');
    expect(res.body['field_errors']).toEqual([expect.objectContaining({ field: 'first_trainer_staff_id' })]);
  });

  it('a trainer without an enabled trainer profile in the branch is PROVIDER_UNAVAILABLE', async () => {
    const m = await newMember();
    const noProfile = (await seedStaffActor(w.b, 'trainer', { write: true })) as Actor & { staffId: string };
    const v = await versionOf(m.memberId);
    expectProblem(
      await createPackage(w.consultant, 'consultant', m.memberId, { price_id: P6, first_trainer_staff_id: noProfile.staffId, expected_member_version: v }),
      422,
      'PROVIDER_UNAVAILABLE',
    );
    const disabled = (await seedStaffActor(w.b, 'trainer', { write: true })) as Actor & { staffId: string };
    await owner`
      insert into app.provider_profiles (organization_id, branch_id, staff_id, provider_kind, enabled, whatsapp_opt_in)
      values (${w.b.orgId}, ${w.b.branchId}, ${disabled.staffId}, 'trainer', false, false)`;
    expectProblem(
      await createPackage(w.consultant, 'consultant', m.memberId, { price_id: P6, first_trainer_staff_id: disabled.staffId, expected_member_version: v }),
      422,
      'PROVIDER_UNAVAILABLE',
    );
    // a staff member who is not a trainer at all (a receptionist) is no trainer either
    expectProblem(
      await createPackage(w.consultant, 'consultant', m.memberId, { price_id: P6, first_trainer_staff_id: w.receptionist.staffId, expected_member_version: v }),
      422,
      'PROVIDER_UNAVAILABLE',
    );
    const n = (await owner`select count(*)::int as n from app.workout_packages where member_id = ${m.memberId}`)[0]!['n'];
    expect(n).toBe(0);
  });

  it('expires_on before today is PACKAGE_INVALID; today itself is accepted', async () => {
    const m = await newMember({ trainer: w.trainerA.staffId });
    const v = await versionOf(m.memberId);
    expectProblem(await createPackage(w.manager, 'manager', m.memberId, { price_id: P6, expires_on: '2027-01-02', expected_member_version: v }), 400, 'PACKAGE_INVALID');
    const ok = await createPackage(w.manager, 'manager', m.memberId, { price_id: P6, expires_on: '2027-01-03', expected_member_version: v });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body['data']['package']).toMatchObject({ expires_on: '2027-01-03', expired_now: false });
  });

  it('bad bodies are INVALID_REQUEST', async () => {
    const m = await newMember({ trainer: w.trainerA.staffId });
    const v = await versionOf(m.memberId);
    for (const bad of [
      { count: 0, expected_member_version: v },
      { count: 501, expected_member_version: v },
      { count: 1.5, expected_member_version: v },
      { price_id: P6, price_per_workout_minor: -1, expected_member_version: v },
      { price_id: P6, price_per_workout_minor: 10000001, expected_member_version: v },
      { price_id: P6, expires_on: '2027-02-30', expected_member_version: v },
      { price_id: P6, expires_on: 'soon', expected_member_version: v },
      { price_id: P6, expected_member_version: 0 },
      { price_id: P6 },
      { price_id: P6, expected_member_version: v, reason: '   ' },
      { price_id: P6, expected_member_version: v, bogus: 1 },
    ]) {
      expectProblem(await createPackage(w.manager, 'manager', m.memberId, bad), 400, 'INVALID_REQUEST');
    }
  });

  it('a stale expected_member_version is VERSION_CONFLICT', async () => {
    const m = await newMember({ trainer: w.trainerA.staffId });
    const v = await versionOf(m.memberId);
    expect((await createPackage(w.manager, 'manager', m.memberId, { price_id: P1, expected_member_version: v })).status).toBe(201);
    expectProblem(await createPackage(w.manager, 'manager', m.memberId, { price_id: P1, expected_member_version: v }), 409, 'VERSION_CONFLICT');
    const n = (await owner`select count(*)::int as n from app.workout_packages where member_id = ${m.memberId}`)[0]!['n'];
    expect(n).toBe(1);
  });

  it('a receptionist, a trainer and a member are refused; a manager succeeds; an inactive member may receive a package', async () => {
    const m = await newMember({ trainer: w.trainerA.staffId, active: false });
    const v = await versionOf(m.memberId);
    expectProblem(await createPackage(w.receptionist, 'receptionist', m.memberId, { price_id: P6, expected_member_version: v }), 403, 'FORBIDDEN');
    expectProblem(await createPackage(w.trainerA, 'trainer', m.memberId, { price_id: P6, expected_member_version: v }), 403, 'FORBIDDEN');
    expect((await createPackage(m, 'member', m.memberId, { price_id: P6, expected_member_version: v })).status).toBe(403);
    const none = (await owner`select count(*)::int as n from app.workout_packages where member_id = ${m.memberId}`)[0]!['n'];
    expect(none).toBe(0);
    const res = await createPackage(w.manager, 'manager', m.memberId, { price_id: P6, expected_member_version: v });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body['data']['member']).toMatchObject({ active: false, bookable: false, credit: { available: 6 } });
  });

  it('an unknown member is NOT_FOUND', async () => {
    expectProblem(await createPackage(w.manager, 'manager', randomUUID(), { price_id: P6, expected_member_version: 1 }), 404, 'NOT_FOUND');
    expectProblem(await send('POST', w.manager, 'manager', 'members/not-a-uuid/packages', { price_id: P6, expected_member_version: 1 }), 404, 'NOT_FOUND');
  });

  it('replaying one Idempotency-Key creates one package', async () => {
    const m = await newMember({ trainer: w.trainerA.staffId });
    const key = randomUUID();
    const v = await versionOf(m.memberId);
    const go = async () =>
      app.request(`/api/v1/branches/${w.b.branchId}/members/${m.memberId}/packages`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${await tokenFor(w.manager)}`,
          'x-acting-role': 'manager',
          'content-type': 'application/json',
          'idempotency-key': key,
        },
        body: JSON.stringify({ price_id: P6, expected_member_version: v }),
      });
    const a = await go();
    const b = await go();
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(((await b.json()) as Json)['data']['package']['id']).toBe(((await a.json()) as Json)['data']['package']['id']);
    const n = (await owner`select count(*)::int as n from app.workout_packages where member_id = ${m.memberId}`)[0]!['n'];
    expect(n).toBe(1);
  });

  it('create races a booking for the same member: both succeed, no deadlock, no 503', async () => {
    for (let round = 0; round < 4; round++) {
      const m = await newMember({ trainer: w.trainerA.staffId });
      // a purchase time on the seeded package, as the funding rule needs one on both of two equal-expiry packages
      await seedPackage(w.b, m.memberId, { count: 3, purchasedAt: '2026-12-01T10:00:00Z' });
      const hh = `${String(8 + round).padStart(2, '0')}:00`;
      const hh2 = `${String(9 + round).padStart(2, '0')}:00`;
      await addWindow(w.b, w.perA1, w.trainerA.staffId, at('2027-01-07', hh), at('2027-01-07', hh2));
      const v = await versionOf(m.memberId);
      const book = async (): Promise<Res> => {
        const res = await app.request(`/api/v1/branches/${w.b.branchId}/appointments`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${await tokenFor(m)}`,
            'x-acting-role': 'member',
            'content-type': 'application/json',
            'idempotency-key': randomUUID(),
          },
          body: JSON.stringify({
            provider_staff_id: w.trainerA.staffId,
            appointment_type_id: w.typeT,
            starts_at: at('2027-01-07', hh),
          }),
        });
        return { status: res.status, body: (await res.json()) as Json };
      };
      const [pkg, booked] = await Promise.all([
        createPackage(w.manager, 'manager', m.memberId, { price_id: P6, expected_member_version: v }),
        book(),
      ]);
      expect([pkg.status, booked.status], JSON.stringify([pkg.body, booked.body])).toEqual([201, 201]);
      const [r] = await owner`
        select coalesce(sum(count), 0)::int as total, coalesce(sum(used), 0)::int as used
        from app.workout_packages where member_id = ${m.memberId}`;
      expect(r).toMatchObject({ total: 9, used: 1 });
    }
  });
});

describe('extend-expiry', () => {
  const pkgOf = async (expiresOn: string | null, member?: MemberPerson) => {
    const m = member ?? (await newMember({ trainer: w.trainerA.staffId }));
    const id = await seedPackage(w.b, m.memberId, { count: 5, ...(expiresOn === null ? {} : { expiresOn }) });
    const [p] = await owner`select version::int as v from app.workout_packages where id = ${id}`;
    return { m, id, v: p!['v'] as number };
  };

  it('a manager moves 2027-01-10 to 2027-02-10, then removes the expiry (D222); each writes an audit row', async () => {
    const { m, id, v } = await pkgOf('2027-01-10');
    const a = await extend(w.manager, 'manager', m.memberId, id, { expires_on: '2027-02-10', expected_version: v, reason: 'goodwill' });
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    expect(a.body['data']).toMatchObject({ id, member_id: m.memberId, expires_on: '2027-02-10', count: 5, remaining: 5 });
    expect(a.body['data']['version']).toBeGreaterThan(v);
    const b = await extend(w.manager, 'manager', m.memberId, id, { expires_on: null, expected_version: a.body['data']['version'], reason: 'lifetime' });
    expect(b.status, JSON.stringify(b.body)).toBe(200);
    expect(b.body['data']['expires_on']).toBeNull();
    const [row] = await owner`select expires_on::text as e from app.workout_packages where id = ${id}`;
    expect(row?.['e']).toBeNull();
    const audit = await owner`
      select action, actor_role, actor_staff_id::text as staff, reason, before_redacted, after_redacted
      from app.audit_log where subject_id = ${id} and action = 'package.extend_expiry' order by created_at, id`;
    expect(audit).toHaveLength(2);
    expect(audit[0]).toMatchObject({ actor_role: 'manager', staff: w.manager.staffId, reason: 'goodwill' });
    expect(audit[0]?.['before_redacted']).toMatchObject({ expires_on: '2027-01-10' });
    expect(audit[0]?.['after_redacted']).toMatchObject({ expires_on: '2027-02-10' });
    expect(audit[1]?.['before_redacted']).toMatchObject({ expires_on: '2027-02-10' });
    expect(audit[1]?.['after_redacted']).toMatchObject({ expires_on: null });
  });

  it('an earlier or equal date is EXPIRY_NOT_EXTENDED; from no expiry is EXPIRY_NOT_EXTENDED', async () => {
    const { m, id, v } = await pkgOf('2027-01-10');
    for (const d of ['2027-01-10', '2027-01-09']) {
      expectProblem(await extend(w.manager, 'manager', m.memberId, id, { expires_on: d, expected_version: v, reason: 'x' }), 422, 'EXPIRY_NOT_EXTENDED');
    }
    const none = await pkgOf(null);
    for (const d of ['2027-03-01', null]) {
      expectProblem(await extend(w.manager, 'manager', none.m.memberId, none.id, { expires_on: d, expected_version: none.v, reason: 'x' }), 422, 'EXPIRY_NOT_EXTENDED');
    }
    const audits = (await owner`select count(*)::int as n from app.audit_log where subject_id in (${id}, ${none.id})`)[0]!['n'];
    expect(audits).toBe(0);
  });

  it('a consultant, a trainer and a receptionist are FORBIDDEN, with the expiry unchanged', async () => {
    const { m, id, v } = await pkgOf('2027-01-10');
    for (const [role, actor] of [['consultant', w.consultant], ['trainer', w.trainerA], ['receptionist', w.receptionist]] as const) {
      expectProblem(await extend(actor, role, m.memberId, id, { expires_on: '2027-03-01', expected_version: v, reason: 'x' }), 403, 'FORBIDDEN');
    }
    const [row] = await owner`select expires_on::text as e from app.workout_packages where id = ${id}`;
    expect(row?.['e']).toBe('2027-01-10');
  });

  it('a missing or blank reason or a missing expires_on is INVALID_REQUEST', async () => {
    const { m, id, v } = await pkgOf('2027-01-10');
    for (const bad of [
      { expires_on: '2027-03-01', expected_version: v },
      { expires_on: '2027-03-01', expected_version: v, reason: '  ' },
      { expected_version: v, reason: 'x' },
      { expires_on: '2027-03-01', reason: 'x' },
      { expires_on: 'tomorrow', expected_version: v, reason: 'x' },
    ]) {
      expectProblem(await extend(w.manager, 'manager', m.memberId, id, bad), 400, 'INVALID_REQUEST');
    }
  });

  it('a stale expected_version is VERSION_CONFLICT; a package of another member or an unknown one is NOT_FOUND', async () => {
    const { m, id, v } = await pkgOf('2027-01-10');
    expectProblem(await extend(w.manager, 'manager', m.memberId, id, { expires_on: '2027-03-01', expected_version: v + 5, reason: 'x' }), 409, 'VERSION_CONFLICT');
    const other = await newMember({ trainer: w.trainerA.staffId });
    expectProblem(await extend(w.manager, 'manager', other.memberId, id, { expires_on: '2027-03-01', expected_version: v, reason: 'x' }), 404, 'NOT_FOUND');
    expectProblem(await extend(w.manager, 'manager', m.memberId, randomUUID(), { expires_on: '2027-03-01', expected_version: v, reason: 'x' }), 404, 'NOT_FOUND');
    expectProblem(await extend(w.manager, 'manager', m.memberId, 'nope', { expires_on: '2027-03-01', expected_version: v, reason: 'x' }), 404, 'NOT_FOUND');
  });

  it('extending into the past is PACKAGE_INVALID', async () => {
    const { m, id, v } = await pkgOf('2026-12-01');
    expectProblem(await extend(w.manager, 'manager', m.memberId, id, { expires_on: '2026-12-15', expected_version: v, reason: 'x' }), 400, 'PACKAGE_INVALID');
  });
});

describe('reads', () => {
  it('member list credit.bought is false for a member with no personal package', async () => {
    const m = await newMember({ trainer: w.trainerA.staffId });
    const res = await send('GET', w.manager, 'manager', `members/${m.memberId}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']['credit']).toEqual({ available: 0, expired_unused: 0, override_consumptions: 0, bought: false });
    expect(res.body['data']['couples_credit']['bought']).toBe(false);
    const list = await send('GET', w.manager, 'manager', 'members', undefined, '?limit=100');
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    const row = (list.body['data'] as Json[]).find((r) => r['id'] === m.memberId);
    expect(row?.['credit']['bought']).toBe(false);
  });

  it('bought is true when used = count', async () => {
    const m = await newMember({ trainer: w.trainerA.staffId });
    const id = await seedPackage(w.b, m.memberId, { count: 1, expiresOn: '2027-06-30' });
    // The ledger reconciliation is a deferred trigger and a consume needs an appointment; this test is about the read, so skip it.
    await owner.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update app.workout_packages set used = 1 where id = ${id}`;
    });
    const res = await send('GET', w.manager, 'manager', `members/${m.memberId}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']['credit']).toMatchObject({ available: 0, bought: true });
    expect(res.body['data']['couples_credit']).toMatchObject({ bought: false });
  });

  it('a member reads own packages and credits without staff reasons or actors; the credit rows tell the story', async () => {
    const m = await newMember({ trainer: w.trainerA.staffId });
    const a = await seedPackage(w.b, m.memberId, { count: 5, expiresOn: '2027-06-30' });
    const b = await seedPackage(w.b, m.memberId, { count: 3, expiresOn: '2026-12-01' });
    const pk = await send('GET', m, 'member', `members/${m.memberId}/packages`);
    expect(pk.status, JSON.stringify(pk.body)).toBe(200);
    const rows = pk.body['data'] as Json[];
    expect(rows.map((r) => r['id']).sort()).toEqual([a, b].sort());
    expect(rows.find((r) => r['id'] === a)).toMatchObject({ member_id: m.memberId, count: 5, used: 0, remaining: 5, expired_now: false, expires_on: '2027-06-30' });
    expect(rows.find((r) => r['id'] === b)).toMatchObject({ expired_now: true, price_per_workout_minor: null });
    expect(pk.body['page']).toMatchObject({ has_more: false, next_cursor: null });

    const cr = await send('GET', m, 'member', `members/${m.memberId}/credits`);
    expect(cr.status, JSON.stringify(cr.body)).toBe(200);
    const entries = cr.body['data'] as Json[];
    expect(entries).toHaveLength(2);
    for (const e of entries) {
      expect(e).toMatchObject({ kind: 'opening', appointment_id: null });
      expect([a, b]).toContain(e['package_id']);
      expect(e['reason']).toBeUndefined();
      expect(e['actor']).toBeUndefined();
    }
    expect(entries.map((e) => e['delta']).sort()).toEqual([3, 5]);
    // another member's records are not visible
    const other = await newMember({ trainer: w.trainerA.staffId });
    expectProblem(await send('GET', m, 'member', `members/${other.memberId}/packages`), 404, 'NOT_FOUND');
    expectProblem(await send('GET', m, 'member', `members/${other.memberId}/credits`), 404, 'NOT_FOUND');
  });

  it('the current trainer, a consultant and a manager read packages and credits, credits with reason and actor', async () => {
    const m = await newMember({ trainer: w.trainerA.staffId });
    const p = await seedPackage(w.b, m.memberId, { count: 5 });
    for (const [role, actor] of [['trainer', w.trainerA], ['consultant', w.consultant], ['manager', w.manager]] as const) {
      const pk = await send('GET', actor, role, `members/${m.memberId}/packages`);
      expect(pk.status, `${role} ${JSON.stringify(pk.body)}`).toBe(200);
      expect((pk.body['data'] as Json[]).map((r) => r['id'])).toEqual([p]);
      const cr = await send('GET', actor, role, `members/${m.memberId}/credits`);
      expect(cr.status, `${role} ${JSON.stringify(cr.body)}`).toBe(200);
      expect(cr.body['data'][0]).toMatchObject({ kind: 'opening', delta: 5, package_id: p, reason: 'opening balance', actor: { role: 'consultant' } });
      expect(cr.body['data'][0]['actor']['id']).toEqual(expect.any(String));
    }
  });

  it('a former trainer gets FORBIDDEN (D133) and a receptionist sees no workout entries; a trainer who never had the member gets NOT_FOUND', async () => {
    // mB's first trainer (trainerB) still has an appointment with them, so the member stays visible after the hand-over.
    const mb = w.mB.memberId;
    await owner`update app.trainer_assignments set valid_until = now() - interval '1 minute' where member_id = ${mb} and valid_until is null`;
    await owner`
      insert into app.trainer_assignments
        (organization_id, branch_id, member_id, trainer_staff_id, valid_from, reason, actor_role)
      values (${w.b.orgId}, ${w.b.branchId}, ${mb}, ${w.trainerA.staffId}, now() - interval '1 minute', 'hand-over', 'manager')`;
    for (const path of ['packages', 'credits']) {
      expectProblem(await send('GET', w.trainerB, 'trainer', `members/${mb}/${path}`), 403, 'FORBIDDEN');
      // a receptionist may read the list (plan 21, ruling 4) but sees counselling only: no personal workout entry (D133)
      const rec = await send('GET', w.receptionist, 'receptionist', `members/${mb}/${path}`);
      expect(rec.status).toBe(200);
      expect(rec.body['data']).toEqual([]);
      expect((await send('GET', w.trainerA, 'trainer', `members/${mb}/${path}`)).status).toBe(200);
    }
    const stranger = await newMember({ trainer: w.trainerA.staffId });
    expectProblem(await send('GET', w.trainerB, 'trainer', `members/${stranger.memberId}/packages`), 404, 'NOT_FOUND');
    expectProblem(await send('GET', w.trainerB, 'trainer', `members/${stranger.memberId}/credits`), 404, 'NOT_FOUND');
  });

  it('pages with a cursor and refuses bad query values', async () => {
    const m = await newMember({ trainer: w.trainerA.staffId });
    for (let i = 0; i < 5; i++) await seedPackage(w.b, m.memberId, { count: i + 1 });
    for (const path of ['packages', 'credits']) {
      const seen: string[] = [];
      let cursor: string | null = null;
      let pages = 0;
      do {
        const res: Res = await send('GET', w.manager, 'manager', `members/${m.memberId}/${path}`, undefined, `?limit=2${cursor === null ? '' : `&cursor=${cursor}`}`);
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        seen.push(...(res.body['data'] as Json[]).map((r) => r['id']));
        cursor = res.body['page']['next_cursor'];
        pages++;
      } while (cursor !== null && pages < 20);
      expect(pages).toBe(3);
      expect(new Set(seen).size).toBe(5);
    }
    for (const q of ['?limit=0', '?limit=101', '?bogus=1']) {
      expectProblem(await send('GET', w.manager, 'manager', `members/${m.memberId}/packages`, undefined, q), 400, 'INVALID_REQUEST');
    }
    expectProblem(await send('GET', w.manager, 'manager', `members/${m.memberId}/credits`, undefined, '?cursor=zzz'), 400, 'INVALID_CURSOR');
  });

  it('credits list the consume rows of bookings with their appointment', async () => {
    const res = await send('GET', w.manager, 'manager', `members/${w.mA.memberId}/credits`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const entries = res.body['data'] as Json[];
    expect(entries.map((e) => e['kind'])).toEqual(expect.arrayContaining(['opening', 'consume']));
    expect(entries.find((e) => e['kind'] === 'consume')).toMatchObject({ delta: -1, appointment_id: expect.any(String) });
  });
});

// Plan 15, Task 4: couples packages (D205, D218, D222). A couples purchase is two rows, one per partner, equal in count,
// price and expiry; the personal credit is untouched.
describe('couples packages', () => {
  let C1: string;
  let C12: string;
  beforeAll(async () => {
    C1 = await priceIdOf(w.b.branchId, 'couples', 1, 1);
    C12 = await priceIdOf(w.b.branchId, 'couples', 12, 1);
  });
  const linkPair = async (a: MemberPerson, b: MemberPerson): Promise<Json> => {
    return (await linkDirect(app, w.b.branchId, { actor: w.consultant, role: 'consultant' }, a, b)).couple;
  };
  const newPair = async (): Promise<{ a: MemberPerson; b: MemberPerson; couple: Json }> => {
    const a = await newMember({ trainer: w.trainerA.staffId });
    const b = await newMember({ trainer: w.trainerA.staffId });
    return { a, b, couple: await linkPair(a, b) };
  };
  const card = async (memberId: string): Promise<Json> => {
    const res = await send('GET', w.manager, 'manager', `members/${memberId}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body['data'] as Json;
  };
  const enter = async (a: MemberPerson, body: Record<string, unknown> = {}): Promise<Res> =>
    createPackage(w.consultant, 'consultant', a.memberId, {
      kind: 'couples',
      price_id: C6,
      expires_on: '2027-03-01',
      expected_member_version: await versionOf(a.memberId),
      ...body,
    });

  it('a consultant enters a couples package on A: B gets an identical row, both have opening entries, personal credit is unchanged', async () => {
    const { a, b } = await newPair();
    await seedPackage(w.b, a.memberId, { count: 4 });
    const res = await enter(a);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const { packages, member } = res.body['data'];
    expect(packages).toHaveLength(2);
    expect(packages[0]).toMatchObject({
      member_id: a.memberId,
      kind: 'couples',
      count: 6,
      used: 0,
      remaining: 6,
      expires_on: '2027-03-01',
      price_per_workout_minor: null,
    });
    expect(packages[1]).toMatchObject({ member_id: b.memberId, kind: 'couples', count: 6, expires_on: '2027-03-01', price_per_workout_minor: null });
    expect(packages[0].couple_purchase_id).toEqual(expect.any(String));
    expect(packages[1].couple_purchase_id).toBe(packages[0].couple_purchase_id);
    expect(member).toMatchObject({ id: a.memberId, couples_credit: { available: 6 }, credit: { available: 4 } });

    for (const p of packages as Json[]) {
      const ledger = await owner`
        select entry_kind, delta::int as delta, member_id::text as member_id from app.credit_ledger where package_id = ${p['id']}`;
      expect(ledger).toEqual([{ entry_kind: 'opening', delta: 6, member_id: p['member_id'] }]);
    }
    expect(await card(a.memberId)).toMatchObject({ couples_credit: { available: 6 }, credit: { available: 4 } });
    expect(await card(b.memberId)).toMatchObject({ couples_credit: { available: 6 }, credit: { available: 0 } });
    const audit = await owner`select count(*)::int as n from app.audit_log where action = 'package.create' and subject_id in (${packages[0].id}, ${packages[1].id})`;
    expect(audit[0]!['n']).toBe(2);
  });

  it('a couples entry sold with kind omitted creates the couples sale and both packages (the entry decides)', async () => {
    const { a, b } = await newPair();
    const res = await createPackage(w.consultant, 'consultant', a.memberId, {
      price_id: C6, expected_member_version: await versionOf(a.memberId),
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const { packages } = res.body['data'];
    expect(packages).toHaveLength(2);
    expect(packages.map((p: Json) => [p['member_id'], p['kind'], p['count']])).toEqual([
      [a.memberId, 'couples', 6],
      [b.memberId, 'couples', 6],
    ]);
    const sales = await owner`
      select id::text as id, kind, size, level, price_minor::int as price_minor, couple_id::text as couple_id,
             member_id::text as member_id, sold_on::text as sold_on
      from app.package_sales where member_id in (${a.memberId}, ${b.memberId})`;
    expect(sales).toHaveLength(1);
    expect(sales[0]).toMatchObject({ kind: 'couples', size: 6, level: 1, price_minor: 162000, member_id: a.memberId, sold_on: '2027-01-03' });
    expect(sales[0]!['couple_id']).toEqual(expect.any(String));
    const linked = await owner`select sale_id::text as sale_id, couple_purchase_id::text as purchase from app.workout_packages where id in (${packages[0].id}, ${packages[1].id})`;
    expect(linked.map((r) => r['sale_id'])).toEqual([sales[0]!['id'], sales[0]!['id']]);
    expect(linked[0]!['purchase']).toBe(linked[1]!['purchase']);
    // a personal-kind body naming a couples entry is refused, as is the reverse
    expectProblem(await createPackage(w.consultant, 'consultant', a.memberId, { kind: 'personal', price_id: C6, expected_member_version: await versionOf(a.memberId) }), 400, 'PACKAGE_INVALID');
  });

  it('a personal entry sold to a member of a couple stays a personal sale for that member alone', async () => {
    const { a, b } = await newPair();
    const res = await createPackage(w.consultant, 'consultant', a.memberId, { price_id: P6, expected_member_version: await versionOf(a.memberId) });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body['data']['package']).toMatchObject({ member_id: a.memberId, kind: 'personal', count: 6 });
    expect((await owner`select count(*)::int as n from app.workout_packages where member_id = ${b.memberId}`)[0]!['n']).toBe(0);
    expect((await owner`select couple_id from app.package_sales where member_id = ${a.memberId}`)[0]!['couple_id']).toBeNull();
  });

  it('the package list and the credit entries carry the kind and the purchase', async () => {
    const { a } = await newPair();
    await seedPackage(w.b, a.memberId, { count: 2 });
    const res = await enter(a);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const list = await send('GET', w.manager, 'manager', `members/${a.memberId}/packages`);
    const rows = list.body['data'] as Json[];
    expect(rows.map((r) => r['kind']).sort()).toEqual(['couples', 'personal']);
    expect(rows.find((r) => r['kind'] === 'personal')!['couple_purchase_id']).toBeNull();
    expect(rows.find((r) => r['kind'] === 'couples')!['couple_purchase_id']).toBe(res.body['data']['packages'][0]['couple_purchase_id']);
    const credits = await send('GET', w.manager, 'manager', `members/${a.memberId}/credits`);
    const entries = credits.body['data'] as Json[];
    expect(entries.find((e) => e['package_id'] === res.body['data']['packages'][0]['id'])).toMatchObject({
      kind: 'opening',
      package_kind: 'couples',
      couple_purchase_id: res.body['data']['packages'][0]['couple_purchase_id'],
    });
  });

  it('a couples entry on an unlinked member is COUPLE_REQUIRED; a first trainer on a couples entry is INVALID_REQUEST; nothing is written', async () => {
    const solo = await newMember({ trainer: w.trainerA.staffId });
    expectProblem(await enter(solo), 409, 'COUPLE_REQUIRED');
    const { a } = await newPair();
    expectProblem(await enter(a, { first_trainer_staff_id: w.trainerB.staffId }), 400, 'INVALID_REQUEST');
    expectProblem(await enter(a, { trainer_staff_id: w.trainerB.staffId }), 400, 'INVALID_REQUEST');
    for (const id of [solo.memberId, a.memberId]) {
      expect((await owner`select count(*)::int as n from app.workout_packages where member_id = ${id}`)[0]!['n']).toBe(0);
    }
  });

  it('a stale expected_member_version is VERSION_CONFLICT; a receptionist and a trainer are FORBIDDEN', async () => {
    const { a } = await newPair();
    const v = await versionOf(a.memberId);
    expectProblem(await enter(a, { expected_member_version: v + 5 }), 409, 'VERSION_CONFLICT');
    expectProblem(await createPackage(w.receptionist, 'receptionist', a.memberId, { kind: 'couples', price_id: C6, expected_member_version: v }), 403, 'FORBIDDEN');
    expectProblem(await createPackage(w.trainerA, 'trainer', a.memberId, { kind: 'couples', price_id: C6, expected_member_version: v }), 403, 'FORBIDDEN');
    expect((await owner`select count(*)::int as n from app.workout_packages where member_id = ${a.memberId}`)[0]!['n']).toBe(0);
  });

  it('a manager extending the expiry of B moves both rows; removing it removes it on both (D218, D222)', async () => {
    const { a, b } = await newPair();
    const entered = await enter(a);
    expect(entered.status, JSON.stringify(entered.body)).toBe(201);
    const [pa, pb] = entered.body['data']['packages'] as Json[];
    const res = await extend(w.manager, 'manager', b.memberId, pb!['id'], {
      expires_on: '2027-06-01',
      expected_version: pb!['version'],
      reason: 'goodwill',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({ id: pb!['id'], member_id: b.memberId, expires_on: '2027-06-01', kind: 'couples' });
    const rows = await owner`select expires_on::text as expires_on from app.workout_packages where id in (${pa!['id']}, ${pb!['id']})`;
    expect(rows.map((r) => r['expires_on'])).toEqual(['2027-06-01', '2027-06-01']);
    const audit = await owner`select count(*)::int as n from app.audit_log where action = 'package.extend_expiry' and subject_id in (${pa!['id']}, ${pb!['id']})`;
    expect(audit[0]!['n']).toBe(2);

    const [cur] = await owner`select version::int as v from app.workout_packages where id = ${pa!['id']}`;
    const removed = await extend(w.manager, 'manager', a.memberId, pa!['id'], { expires_on: null, expected_version: cur!['v'], reason: 'no expiry' });
    expect(removed.status, JSON.stringify(removed.body)).toBe(200);
    const after = await owner`select expires_on::text as expires_on from app.workout_packages where id in (${pa!['id']}, ${pb!['id']})`;
    expect(after.map((r) => r['expires_on'])).toEqual([null, null]);
  });

  it('a stale package version on a couples extension is VERSION_CONFLICT and neither row moves', async () => {
    const { a, b } = await newPair();
    const [pa, pb] = (await enter(a)).body['data']['packages'] as Json[];
    expectProblem(
      await extend(w.manager, 'manager', b.memberId, pb!['id'], { expires_on: '2027-06-01', expected_version: pb!['version'] + 3, reason: 'x' }),
      409,
      'VERSION_CONFLICT',
    );
    const rows = await owner`select expires_on::text as expires_on from app.workout_packages where id in (${pa!['id']}, ${pb!['id']})`;
    expect(rows.map((r) => r['expires_on'])).toEqual(['2027-03-01', '2027-03-01']);
  });

  it('unlink then relink A with C (Review Focus 4): the leftover credit stays, a new purchase credits A and C, never B', async () => {
    const { a, b, couple } = await newPair();
    const first = await enter(a, { price_id: C1 });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const unlinked = await send('POST', w.consultant, 'consultant', `couples/${couple['id']}/unlink`, {
      reason: 'they stopped training together',
      expected_version: couple['version'],
    });
    expect(unlinked.status, JSON.stringify(unlinked.body)).toBe(200);
    // unlinked: the leftover credit is still on both cards, and a couples entry needs a partner
    expect(await card(a.memberId)).toMatchObject({ couple_id: null, couples_credit: { available: 1 } });
    expect(await card(b.memberId)).toMatchObject({ couple_id: null, couples_credit: { available: 1 } });
    expectProblem(await enter(a), 409, 'COUPLE_REQUIRED');

    const c = await newMember({ trainer: w.trainerA.staffId });
    await linkPair(a, c);
    expect(await card(a.memberId)).toMatchObject({ partner: { member_id: c.memberId }, couples_credit: { available: 1 } });
    const second = await enter(a, { price_id: C12 });
    expect(second.status, JSON.stringify(second.body)).toBe(201);
    const [pa, pc] = second.body['data']['packages'] as Json[];
    expect([pa!['member_id'], pc!['member_id']]).toEqual([a.memberId, c.memberId]);
    expect(await card(a.memberId)).toMatchObject({ couples_credit: { available: 13 } });
    expect(await card(c.memberId)).toMatchObject({ couples_credit: { available: 12 } });
    expect(await card(b.memberId)).toMatchObject({ couples_credit: { available: 1 } });
    expect((await owner`select count(*)::int as n from app.workout_packages where member_id = ${b.memberId}`)[0]!['n']).toBe(1);
  });
});

// Plan 33, Task 4 (D316): a couples sale to an unlinked member names the partner and links the pair in the same transaction.
describe('couples sale with a new partner', () => {
  let vice: Actor;
  beforeAll(async () => {
    vice = await seedStaffActor(w.b, 'vice_manager', { write: true });
  });
  const pair = async (opts: { sameTrainer?: boolean } = {}): Promise<{ a: MemberPerson; b: MemberPerson }> => ({
    a: await newMember({ trainer: w.trainerA.staffId }),
    b: await newMember({ trainer: opts.sameTrainer === false ? w.trainerB.staffId : w.trainerA.staffId }),
  });
  /** A sale of the 6x couples entry to A naming B; `over` replaces or adds body fields. */
  const sell = async (
    a: MemberPerson,
    b: MemberPerson,
    over: Record<string, unknown> = {},
    actor: Actor = w.consultant,
    role = 'consultant',
  ): Promise<Res> =>
    createPackage(actor, role, a.memberId, {
      price_id: C6,
      partner_member_id: b.memberId,
      expected_member_version: await versionOf(a.memberId),
      expected_partner_version: await versionOf(b.memberId),
      ...over,
    });
  const count = async (q: PromiseLike<Json[]>): Promise<number> => (await q)[0]!['n'] as number;
  /** Nothing of a link or a sale exists for these members. */
  async function expectNothing(...ms: MemberPerson[]): Promise<void> {
    const ids = ms.map((m) => m.memberId);
    expect(await count(owner`select count(*)::int as n from app.couples where member_a in ${owner(ids)} or member_b in ${owner(ids)}`)).toBe(0);
    expect(await count(owner`select count(*)::int as n from app.member_records where id in ${owner(ids)} and couple_id is not null`)).toBe(0);
    expect(await count(owner`select count(*)::int as n from app.package_sales where member_id in ${owner(ids)}`)).toBe(0);
    expect(await count(owner`select count(*)::int as n from app.workout_packages where member_id in ${owner(ids)}`)).toBe(0);
    expect(await count(owner`select count(*)::int as n from app.credit_ledger where member_id in ${owner(ids)}`)).toBe(0);
    expect(
      await count(owner`
        select count(*)::int as n from app.outbox_events
        where event_kind = 'couple.linked' and (payload->>'member_a' in ${owner(ids)} or payload->>'member_b' in ${owner(ids)})`),
    ).toBe(0);
    expect(
      await count(owner`select count(*)::int as n from app.audit_log where action = 'couple.link' and subject_id in ${owner(ids)}`),
    ).toBe(0);
    expect(
      await count(owner`select count(*)::int as n from app.audit_log where action = 'package.create' and after_redacted->>'member_id' in ${owner(ids)}`),
    ).toBe(0);
  }

  it('a consultant sells a couples entry to unlinked A naming B: one couple, one sale, two packages, audit via sale, one event', async () => {
    const { a, b } = await pair();
    const res = await sell(a, b);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const { packages, member } = res.body['data'];
    expect(packages.map((p: Json) => [p['member_id'], p['kind'], p['count']])).toEqual([
      [a.memberId, 'couples', 6],
      [b.memberId, 'couples', 6],
    ]);
    expect(member).toMatchObject({ id: a.memberId, couples_credit: { available: 6 } });

    const couples = await owner`
      select id::text as id from app.couples
      where member_a in (${a.memberId}, ${b.memberId}) and member_b in (${a.memberId}, ${b.memberId}) and unlinked_at is null`;
    expect(couples).toHaveLength(1);
    const coupleId = couples[0]!['id'] as string;
    const linked = await owner`select couple_id::text as couple_id from app.member_records where id in (${a.memberId}, ${b.memberId})`;
    expect(linked.map((r) => r['couple_id'])).toEqual([coupleId, coupleId]);
    const sales = await owner`select id::text as id, couple_id::text as couple_id from app.package_sales where member_id in (${a.memberId}, ${b.memberId})`;
    expect(sales).toHaveLength(1);
    expect(sales[0]!['couple_id']).toBe(coupleId);
    const pk = await owner`
      select sale_id::text as sale_id, couple_purchase_id::text as purchase from app.workout_packages
      where id in (${packages[0].id}, ${packages[1].id})`;
    expect(pk.map((r) => r['sale_id'])).toEqual([sales[0]!['id'], sales[0]!['id']]);
    expect(pk[0]!['purchase']).not.toBeNull();
    expect(pk[0]!['purchase']).toBe(pk[1]!['purchase']);

    const audits = await owner`
      select subject_id::text as subject, after_redacted->>'via' as via from app.audit_log
      where action = 'couple.link' and subject_id in (${a.memberId}, ${b.memberId})`;
    expect(audits.map((r) => [r['subject'], r['via']]).sort()).toEqual([[a.memberId, 'sale'], [b.memberId, 'sale']].sort());
    expect(
      await count(owner`select count(*)::int as n from app.audit_log where action = 'package.create' and subject_id in (${packages[0].id}, ${packages[1].id})`),
    ).toBe(2);
    const events = await owner`select payload from app.outbox_events where event_kind = 'couple.linked' and payload->>'couple_id' = ${coupleId}`;
    expect(events).toHaveLength(1);
    expect(events[0]!['payload']).toMatchObject({ via: 'sale', trainer_staff_id: w.trainerA.staffId });
  });

  it('a vice manager can sell and link in one step', async () => {
    const { a, b } = await pair();
    const res = await sell(a, b, {}, vice, 'vice_manager');
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(
      await count(owner`select count(*)::int as n from app.couples where member_a in (${a.memberId}, ${b.memberId}) and unlinked_at is null`),
    ).toBe(1);
  });

  it('an unlinked member without the fields is still COUPLE_REQUIRED', async () => {
    const { a } = await pair();
    expectProblem(
      await createPackage(w.consultant, 'consultant', a.memberId, { price_id: C6, expected_member_version: await versionOf(a.memberId) }),
      409,
      'COUPLE_REQUIRED',
    );
  });

  it('the fields in a wrong shape are PACKAGE_INVALID and write nothing', async () => {
    const { a, b } = await pair();
    const v = await versionOf(a.memberId);
    const vb = await versionOf(b.memberId);
    const call = (body: Record<string, unknown>): Promise<Res> => createPackage(w.consultant, 'consultant', a.memberId, { expected_member_version: v, ...body });
    // only one of the two fields
    expectProblem(await call({ price_id: C6, partner_member_id: b.memberId }), 400, 'PACKAGE_INVALID');
    expectProblem(await call({ price_id: C6, expected_partner_version: vb }), 400, 'PACKAGE_INVALID');
    // the fields with a personal entry
    expectProblem(await call({ price_id: P6, partner_member_id: b.memberId, expected_partner_version: vb }), 400, 'PACKAGE_INVALID');
    // the fields with a counselling entry (no price_id)
    expectProblem(await call({ kind: 'counselling', count: 3, partner_member_id: b.memberId, expected_partner_version: vb }), 400, 'PACKAGE_INVALID');
    // the partner is the member
    expectProblem(await call({ price_id: C6, partner_member_id: a.memberId, expected_partner_version: v }), 400, 'PACKAGE_INVALID');
    await expectNothing(a, b);
  });

  it('B linked to C after the window opened: MEMBER_ALREADY_LINKED, and A has no sale, no packages and no couple', async () => {
    const { a, b } = await pair();
    const c = await newMember({ trainer: w.trainerA.staffId });
    const vb = await versionOf(b.memberId);
    await linkDirect(app, w.b.branchId, { actor: w.consultant, role: 'consultant' }, b, c);
    expectProblem(await sell(a, b, { expected_partner_version: vb }), 409, 'MEMBER_ALREADY_LINKED');
    await expectNothing(a);
    expect(await count(owner`select count(*)::int as n from app.package_sales where member_id in (${b.memberId}, ${c.memberId})`)).toBe(0);
  });

  it('A already linked to B and the fields name B: MEMBER_ALREADY_LINKED, nothing written', async () => {
    const { a, b } = await pair();
    await linkDirect(app, w.b.branchId, { actor: w.consultant, role: 'consultant' }, a, b);
    expectProblem(await sell(a, b), 409, 'MEMBER_ALREADY_LINKED');
    expect(await count(owner`select count(*)::int as n from app.package_sales where member_id in (${a.memberId}, ${b.memberId})`)).toBe(0);
    expect(await count(owner`select count(*)::int as n from app.workout_packages where member_id in (${a.memberId}, ${b.memberId})`)).toBe(0);
    expect(await count(owner`select count(*)::int as n from app.couples where member_a in (${a.memberId}, ${b.memberId})`)).toBe(1);
  });

  it('a stale version is VERSION_CONFLICT, different trainers are COUPLE_TRAINER_MISMATCH, an inactive partner is COUPLE_MEMBER_INACTIVE; nothing is linked or sold', async () => {
    const stale = await pair();
    expectProblem(await sell(stale.a, stale.b, { expected_partner_version: (await versionOf(stale.b.memberId)) + 4 }), 409, 'VERSION_CONFLICT');
    expectProblem(await sell(stale.a, stale.b, { expected_member_version: (await versionOf(stale.a.memberId)) + 4 }), 409, 'VERSION_CONFLICT');
    await expectNothing(stale.a, stale.b);

    const other = await pair({ sameTrainer: false });
    expectProblem(await sell(other.a, other.b), 409, 'COUPLE_TRAINER_MISMATCH');
    await expectNothing(other.a, other.b);

    const off = await pair();
    await owner`update app.member_records set active = false where id = ${off.b.memberId}`;
    expectProblem(await sell(off.a, off.b), 422, 'COUPLE_MEMBER_INACTIVE');
    await expectNothing(off.a, off.b);
  });

  it('a partner from another branch is NOT_FOUND and nothing is written', async () => {
    const { a } = await pair();
    const other = await seedBranchIn(w.b.orgId);
    const stranger = (await seedMemberActor(other)) as MemberPerson;
    expectProblem(
      await sell(a, stranger, { expected_partner_version: (await owner`select version::int as v from app.member_records where id = ${stranger.memberId}`)[0]!['v'] }),
      404,
      'NOT_FOUND',
    );
    await expectNothing(a, stranger);
  });

  it("the member's own switch off is COUPLE_MEMBER_INACTIVE and nothing is written", async () => {
    const { a, b } = await pair();
    await owner`update app.member_records set active = false where id = ${a.memberId}`;
    expectProblem(await sell(a, b), 422, 'COUPLE_MEMBER_INACTIVE');
    await expectNothing(a, b);
  });

  it('a partner whose membership expired yesterday (Asia/Jerusalem) is COUPLE_MEMBER_INACTIVE and nothing is written', async () => {
    const { a, b } = await pair();
    await owner`update app.member_records set membership_expires_on = '2027-01-02' where id = ${b.memberId}`;
    expectProblem(await sell(a, b), 422, 'COUPLE_MEMBER_INACTIVE');
    await expectNothing(a, b);
  });

  it('a retired couples entry leaves A and B unlinked', async () => {
    const { a, b } = await pair();
    const [row] = await owner`
      insert into app.package_prices (organization_id, branch_id, kind, size, level, price_minor, retired_at)
      values (${w.b.orgId}::uuid, ${w.b.branchId}::uuid, 'couples', 6, 9, 150000, now()) returning id::text as id`;
    expectProblem(await sell(a, b, { price_id: row!['id'] }), 409, 'PRICE_RETIRED');
    await expectNothing(a, b);
  });

  it('a replay with the same key gives one sale, one couple and the same body', async () => {
    const { a, b } = await pair();
    const key = randomUUID();
    const body = {
      price_id: C6,
      partner_member_id: b.memberId,
      expected_member_version: await versionOf(a.memberId),
      expected_partner_version: await versionOf(b.memberId),
    };
    const once = async (): Promise<Res> => {
      const res = await app.request(`/api/v1/branches/${w.b.branchId}/members/${a.memberId}/packages`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${await tokenFor(w.consultant)}`,
          'x-acting-role': 'consultant',
          'content-type': 'application/json',
          'idempotency-key': key,
        },
        body: JSON.stringify(body),
      });
      return { status: res.status, body: (await res.json()) as Json };
    };
    const first = await once();
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const second = await once();
    expect(second.status).toBe(201);
    expect(second.body['data']).toEqual(first.body['data']);
    expect(await count(owner`select count(*)::int as n from app.package_sales where member_id in (${a.memberId}, ${b.memberId})`)).toBe(1);
    expect(await count(owner`select count(*)::int as n from app.couples where member_a in (${a.memberId}, ${b.memberId})`)).toBe(1);
    expect(await count(owner`select count(*)::int as n from app.workout_packages where member_id in (${a.memberId}, ${b.memberId})`)).toBe(2);
  });
});

describe('personal sale by the manager family (D323)', () => {
  it.each(['vice_manager', 'fitness_manager', 'area_manager', 'chain_admin'] as const)('%s sells with and without first_trainer_staff_id', async (role) => {
    const actor = await seedStaffActor(w.b, role, { write: true });
    const untrained = await newMember();
    const withFirst = await createPackage(actor, role, untrained.memberId, {
      price_id: P6,
      first_trainer_staff_id: w.trainerA.staffId,
      expected_member_version: await versionOf(untrained.memberId),
    });
    expect(withFirst.status, `${role}: ${JSON.stringify(withFirst.body)}`).toBe(201);
    expect(withFirst.body['data']['member']['assigned_trainer']['staff_id']).toBe(w.trainerA.staffId);

    const trained = await newMember({ trainer: w.trainerA.staffId });
    const without = await createPackage(actor, role, trained.memberId, { price_id: P6, expected_member_version: await versionOf(trained.memberId) });
    expect(without.status, `${role}: ${JSON.stringify(without.body)}`).toBe(201);
  });
});
