import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import { seedMemberActor, seedStaffActor, type Actor } from '../../../tests/integration/db/support/fixtures.js';
import { assignTrainer, seedBookingWorld, type BookingWorld, type MemberPerson } from './support/booking.js';
import { linkViaRequest } from './support/couples.js';
import { testApp, tokenFor } from './support/harness.js';

// Plan 31, Task 5: free workouts given by the manager family (D303, D308, D309). Time is pinned to Sunday 2027-01-03
// 08:00 local (the API clock). A free workout is a sale row with price 0 and no price entry, plus one workout package
// per beneficiary; no trainer is assigned.

const { app, db } = testApp({ now: () => new Date('2027-01-03T06:00:00Z') });
let w: BookingWorld;
let vice: Actor;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };

beforeAll(async () => {
  w = await seedBookingWorld();
  vice = await seedStaffActor(w.b, 'vice_manager', { write: true });
}, 120_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

const give = async (
  actor: Actor,
  role: string,
  memberId: string,
  body: Record<string, unknown>,
  key: string = randomUUID(),
): Promise<Res> => {
  const res = await app.request(`/api/v1/branches/${w.b.branchId}/members/${memberId}/free-workouts`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${await tokenFor(actor)}`,
      'x-acting-role': role,
      'content-type': 'application/json',
      'idempotency-key': key,
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Json };
};
function expectProblem(res: Res, status: number, code: string): void {
  expect({ status: res.status, code: res.body['code'] }).toEqual({ status, code });
}
const versionOf = async (memberId: string): Promise<number> =>
  (await owner`select version::int as v from app.member_records where id = ${memberId}`)[0]!['v'] as number;
const historyOf = async (memberId: string): Promise<string> =>
  (await owner`select workout_history_state as s from app.member_records where id = ${memberId}`)[0]!['s'] as string;
const newMember = async (trainer?: string): Promise<MemberPerson> => {
  const m = (await seedMemberActor(w.b)) as MemberPerson;
  if (trainer !== undefined) await assignTrainer(w.b, m.memberId, trainer);
  return m;
};
const counts = async (memberId: string): Promise<{ packages: number; sales: number; ledger: number; assignments: number }> => ({
  packages: (await owner`select count(*)::int as n from app.workout_packages where member_id = ${memberId}`)[0]!['n'] as number,
  sales: (await owner`select count(*)::int as n from app.package_sales where member_id = ${memberId}`)[0]!['n'] as number,
  ledger: (await owner`select count(*)::int as n from app.credit_ledger where member_id = ${memberId}`)[0]!['n'] as number,
  assignments: (await owner`select count(*)::int as n from app.trainer_assignments where member_id = ${memberId}`)[0]!['n'] as number,
});
const NOTHING = { packages: 0, sales: 0, ledger: 0, assignments: 0 };

describe('personal free workout', () => {
  it('a vice manager gives one to a member with no trainer: 1 workout, no assignment, a zero-price sale with the reason and the giver', async () => {
    const m = await newMember();
    const stateBefore = await historyOf(m.memberId);
    const vBefore = await versionOf(m.memberId);
    const res = await give(vice, 'vice_manager', m.memberId, {
      kind: 'personal',
      reason: 'make-good for a missed session',
      expected_member_version: vBefore,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const { package: p, member } = res.body['data'];
    expect(p).toMatchObject({
      member_id: m.memberId, count: 1, used: 0, remaining: 1, expires_on: null, expired_now: false, kind: 'personal', couple_purchase_id: null,
    });
    expect(member).toMatchObject({ id: m.memberId, credit: { available: 1, expired_unused: 0 } });
    // D308: no trainer is assigned; the member's version moves, the workout history state does not
    expect((await counts(m.memberId)).assignments).toBe(0);
    expect(member['assigned_trainer'] ?? null).toBeNull();
    expect(await versionOf(m.memberId)).toBeGreaterThan(vBefore);
    expect(member['version']).toBe(await versionOf(m.memberId));
    expect(await historyOf(m.memberId)).toBe(stateBefore);

    const sales = await owner`
      select id::text as id, source, kind, size, level, price_minor::int as price_minor, price_id, sold_on::text as sold_on,
             couple_id, sold_by_staff_id::text as staff, reason
      from app.package_sales where member_id = ${m.memberId}`;
    expect(sales).toHaveLength(1);
    expect(sales[0]).toMatchObject({
      source: 'free_workout', kind: 'personal', size: 1, level: null, price_minor: 0, price_id: null, sold_on: '2027-01-03',
      couple_id: null, staff: vice.staffId, reason: 'make-good for a missed session',
    });
    const [pk] = await owner`
      select sale_id::text as sale_id, price_per_workout_minor, entered_by_staff_id::text as staff
      from app.workout_packages where id = ${p['id']}`;
    expect(pk).toMatchObject({ sale_id: sales[0]!['id'], price_per_workout_minor: null, staff: vice.staffId });
    const ledger = await owner`select entry_kind, delta::int as delta, reason, actor_role from app.credit_ledger where member_id = ${m.memberId}`;
    expect(ledger).toEqual([{ entry_kind: 'opening', delta: 1, reason: 'make-good for a missed session', actor_role: 'vice_manager' }]);
    const audit = await owner`select action, subject_kind, actor_role, reason, after_redacted from app.audit_log where subject_id = ${p['id']}`;
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ action: 'package.free_workout', actor_role: 'vice_manager', reason: 'make-good for a missed session' });
    expect(audit[0]!['after_redacted']).toMatchObject({
      sale_id: sales[0]!['id'], kind: 'personal', reason: 'make-good for a missed session', expires_on: null, member_id: m.memberId,
    });
  });

  it('a member who already has a trainer keeps that trainer and gets no second assignment', async () => {
    const m = await newMember(w.trainerA.staffId);
    const before = (await counts(m.memberId)).assignments;
    const res = await give(w.manager, 'manager', m.memberId, {
      kind: 'personal', reason: 'welcome gift', expected_member_version: await versionOf(m.memberId),
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect((await counts(m.memberId)).assignments).toBe(before);
    expect(res.body['data']['member']).toMatchObject({ assigned_trainer: { staff_id: w.trainerA.staffId } });
  });

  it('an expires_on is carried onto the package (today still counts); a past date is PACKAGE_INVALID and writes nothing', async () => {
    const m = await newMember();
    const ok = await give(vice, 'vice_manager', m.memberId, {
      kind: 'personal', reason: 'promo', expires_on: '2027-03-01', expected_member_version: await versionOf(m.memberId),
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body['data']['package']).toMatchObject({ expires_on: '2027-03-01' });
    const audit = await owner`select after_redacted from app.audit_log where subject_id = ${ok.body['data']['package']['id']}`;
    expect(audit[0]!['after_redacted']).toMatchObject({ expires_on: '2027-03-01' });
    const today = await give(vice, 'vice_manager', m.memberId, {
      kind: 'personal', reason: 'promo', expires_on: '2027-01-03', expected_member_version: await versionOf(m.memberId),
    });
    expect(today.status, JSON.stringify(today.body)).toBe(201);

    const past = await newMember();
    // the expiry check comes before the version check, so even a stale version answers PACKAGE_INVALID
    expectProblem(
      await give(vice, 'vice_manager', past.memberId, { kind: 'personal', reason: 'promo', expires_on: '2027-01-02', expected_member_version: 99 }),
      400,
      'PACKAGE_INVALID',
    );
    expect(await counts(past.memberId)).toEqual(NOTHING);
  });

  it('a stale expected_member_version is VERSION_CONFLICT and writes nothing', async () => {
    const m = await newMember();
    const v = await versionOf(m.memberId);
    expectProblem(
      await give(vice, 'vice_manager', m.memberId, { kind: 'personal', reason: 'gift', expected_member_version: v + 5 }),
      409,
      'VERSION_CONFLICT',
    );
    expect(await counts(m.memberId)).toEqual(NOTHING);
    expect(await versionOf(m.memberId)).toBe(v);
  });

  it('replaying one Idempotency-Key returns the first result and writes one sale', async () => {
    const m = await newMember();
    const key = randomUUID();
    const body = { kind: 'personal', reason: 'gift', expected_member_version: await versionOf(m.memberId) };
    const a = await give(vice, 'vice_manager', m.memberId, body, key);
    const b = await give(vice, 'vice_manager', m.memberId, body, key);
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(b.body['data']['package']['id']).toBe(a.body['data']['package']['id']);
    expect(await counts(m.memberId)).toEqual({ packages: 1, sales: 1, ledger: 1, assignments: 0 });
  });

  it('an unknown member is NOT_FOUND', async () => {
    expectProblem(
      await give(vice, 'vice_manager', randomUUID(), { kind: 'personal', reason: 'gift', expected_member_version: 1 }),
      404,
      'NOT_FOUND',
    );
  });
});

describe('permission and body', () => {
  it('a consultant, a trainer and a receptionist are FORBIDDEN and nothing is written', async () => {
    const m = await newMember();
    const body = { kind: 'personal', reason: 'gift', expected_member_version: await versionOf(m.memberId) };
    expectProblem(await give(w.consultant, 'consultant', m.memberId, body), 403, 'FORBIDDEN');
    expectProblem(await give(w.trainerA, 'trainer', m.memberId, body), 403, 'FORBIDDEN');
    expectProblem(await give(w.receptionist, 'receptionist', m.memberId, body), 403, 'FORBIDDEN');
    expect(await counts(m.memberId)).toEqual(NOTHING);
  });

  it('a missing or blank reason, a counselling kind, a count and a missing kind are INVALID_REQUEST', async () => {
    const m = await newMember();
    const v = await versionOf(m.memberId);
    const bad = async (body: Record<string, unknown>): Promise<void> =>
      expectProblem(await give(vice, 'vice_manager', m.memberId, { expected_member_version: v, ...body }), 400, 'INVALID_REQUEST');
    await bad({ kind: 'personal' });
    await bad({ kind: 'personal', reason: '   ' });
    await bad({ kind: 'counselling', reason: 'gift' });
    await bad({ kind: 'personal', reason: 'gift', count: 5 });
    await bad({ reason: 'gift' });
    expect(await counts(m.memberId)).toEqual(NOTHING);
  });
});

describe('couples free workout', () => {
  const newPair = async (): Promise<{ a: MemberPerson; b: MemberPerson }> => {
    const a = await newMember(w.trainerA.staffId);
    const b = await newMember(w.trainerA.staffId);
    await linkViaRequest(app, w.b.branchId, { actor: w.consultant, role: 'consultant' }, a, b);
    return { a, b };
  };

  it('gives each partner one couples workout under one sale with the same purchase id and expiry', async () => {
    const { a, b } = await newPair();
    const stateA = await historyOf(a.memberId);
    const stateB = await historyOf(b.memberId);
    const res = await give(w.manager, 'manager', a.memberId, {
      kind: 'couples', reason: 'anniversary gift', expires_on: '2027-02-01', expected_member_version: await versionOf(a.memberId),
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const { packages } = res.body['data'];
    expect(packages).toHaveLength(2);
    expect(packages[0]).toMatchObject({ member_id: a.memberId, kind: 'couples', count: 1, expires_on: '2027-02-01' });
    expect(packages[1]).toMatchObject({ member_id: b.memberId, kind: 'couples', count: 1, expires_on: '2027-02-01' });
    expect(packages[0]['couple_purchase_id']).toBe(packages[1]['couple_purchase_id']);
    expect(packages[0]['couple_purchase_id']).toEqual(expect.any(String));

    const sales = await owner`
      select id::text as id, source, kind, size, level, price_minor::int as price_minor, price_id, couple_id::text as couple_id,
             sold_by_staff_id::text as staff, reason, member_id::text as member_id
      from app.package_sales where member_id in (${a.memberId}, ${b.memberId})`;
    expect(sales).toHaveLength(1);
    expect(sales[0]).toMatchObject({
      source: 'free_workout', kind: 'couples', size: 1, level: null, price_minor: 0, price_id: null, staff: w.manager.staffId,
      reason: 'anniversary gift', member_id: a.memberId,
    });
    expect(sales[0]!['couple_id']).toEqual(expect.any(String));
    const rows = await owner`
      select sale_id::text as sale_id, couple_purchase_id::text as cp, expires_on::text as expires_on, count::int as count
      from app.workout_packages where member_id in (${a.memberId}, ${b.memberId})`;
    expect(rows).toHaveLength(2);
    for (const r of rows) {
      expect(r).toMatchObject({ sale_id: sales[0]!['id'], cp: packages[0]['couple_purchase_id'], expires_on: '2027-02-01', count: 1 });
    }
    expect((await counts(a.memberId)).ledger + (await counts(b.memberId)).ledger).toBe(2);
    // no trainer is created or changed; the history state does not move
    expect((await counts(a.memberId)).assignments).toBe(1);
    expect((await counts(b.memberId)).assignments).toBe(1);
    expect(await historyOf(a.memberId)).toBe(stateA);
    expect(await historyOf(b.memberId)).toBe(stateB);
    const audits = await owner`
      select action, after_redacted from app.audit_log
      where action = 'package.free_workout' and after_redacted->>'sale_id' = ${sales[0]!['id']}`;
    expect(audits).toHaveLength(2);
    expect(audits[0]!['after_redacted']).toMatchObject({ kind: 'couples', reason: 'anniversary gift', expires_on: '2027-02-01' });
  });

  it('couples for an unlinked member is COUPLE_REQUIRED, as for a couples sale; nothing is written', async () => {
    const solo = await newMember(w.trainerA.staffId);
    expectProblem(
      await give(w.manager, 'manager', solo.memberId, { kind: 'couples', reason: 'gift', expected_member_version: await versionOf(solo.memberId) }),
      409,
      'COUPLE_REQUIRED',
    );
    expect(await counts(solo.memberId)).toEqual({ ...NOTHING, assignments: 1 });
  });

  it('a stale version on a couples grant is VERSION_CONFLICT and writes nothing', async () => {
    const { a, b } = await newPair();
    expectProblem(
      await give(w.manager, 'manager', a.memberId, { kind: 'couples', reason: 'gift', expected_member_version: 99 }),
      409,
      'VERSION_CONFLICT',
    );
    expect((await counts(a.memberId)).sales + (await counts(b.memberId)).sales).toBe(0);
  });
});
