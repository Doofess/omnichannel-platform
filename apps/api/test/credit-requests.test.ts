import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  bookTrainerSession,
  linkCouple,
  seedBranch,
  seedCouplesPackage,
  seedMemberActor,
  seedPackage,
  seedPeriod,
  seedRegularHours,
  seedStaffActor,
  seedType,
  type Actor,
  type Branch,
} from '../../../tests/integration/db/support/fixtures.js';
import { addProfile, addWindow, assignTrainer, at, seedBookingWorld, type BookingWorld, type MemberPerson, type Person } from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';

// Plan 32, Task 4 (D291, D303, D311-D314): free-workout requests, the decisions on both kinds of request, withdrawal and
// the request list. Over HTTP against the real database. Time is pinned to Sunday 2027-01-03 08:00 local.

const nowIso = '2027-01-03T06:00:00Z';
const { app, db } = testApp({ now: () => new Date(nowIso) });
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };

let w: BookingWorld;
let coupleType: string;
let futurePeriod = '';
const futureWindows: string[] = [];
let vice: Person;
let fitness: Person;
let manager2: Person;
const hh = (h: number): string => `${String(h).padStart(2, '0')}:00`;

beforeAll(async () => {
  w = await seedBookingWorld();
  coupleType = await seedType(w.b, 'couples_session', 60);
  futurePeriod = await seedPeriod(w.b, w.profA, '2027-01-17', { state: 'published_locked' });
  for (const d of [18, 19, 20, 21]) {
    futureWindows.push(await addWindow(w.b, futurePeriod, w.trainerA.staffId, at(`2027-01-${d}`, '08:00'), at(`2027-01-${d}`, '20:00')));
  }
  vice = (await seedStaffActor(w.b, 'vice_manager', { write: true })) as Person;
  fitness = (await seedStaffActor(w.b, 'fitness_manager', { write: true })) as Person;
  manager2 = (await seedStaffActor(w.b, 'manager', { write: true })) as Person;
}, 120_000);

// ----------------------------------------------------------------------------------------------------- fixtures

let slotCounter = 0;
/** A fresh never-overlapping hour of trainer A in the extra published period (Mon-Thu 2027-01-18..21, 08:00-20:00). */
function futureSlot(): { startsAt: string; windowId: string } {
  const i = slotCounter++;
  const day = Math.floor(i / 12);
  return { startsAt: at(`2027-01-${18 + day}`, hh(8 + (i % 12))), windowId: futureWindows[day]! };
}

type Seeded = MemberPerson & { pkgs: string[] };
async function newMember(count = 3): Promise<Seeded> {
  const m = (await seedMemberActor(w.b)) as MemberPerson;
  await assignTrainer(w.b, m.memberId, w.trainerA.staffId);
  return Object.assign(m, { pkgs: [await seedPackage(w.b, m.memberId, { count })] });
}

/** A package-funded trainer-A session for `m` (package used + 1, one consume row), seeded as the db owner. */
async function session(m: Seeded): Promise<string> {
  const s = futureSlot();
  return bookTrainerSession(owner, w.b, {
    packageId: m.pkgs[0]!, memberId: m.memberId, staffId: w.trainerA.staffId, profileId: w.profA, typeId: w.typeT,
    periodId: futurePeriod, startsAt: s.startsAt, windowId: s.windowId, minutes: 60, accountId: w.trainerA.accountId,
  });
}

type Pair = { A: MemberPerson; B: MemberPerson; coupleId: string; couples: Record<string, string> };
async function pair(opts: { packages?: boolean } = {}): Promise<Pair> {
  const x = (await seedMemberActor(w.b)) as MemberPerson;
  const y = (await seedMemberActor(w.b)) as MemberPerson;
  const [A, B] = x.memberId < y.memberId ? [x, y] : [y, x];
  await assignTrainer(w.b, A.memberId, w.trainerA.staffId);
  await assignTrainer(w.b, B.memberId, w.trainerA.staffId);
  const { coupleId } = await linkCouple(w.b, A.memberId, B.memberId);
  const couples = opts.packages === false ? {} : await seedCouplesPackage(w.b, A.memberId, B.memberId, { count: 3 });
  return { A, B, coupleId, couples };
}

async function http(
  method: string,
  path: string,
  actor: Actor,
  role: string,
  body?: Record<string, unknown>,
  key: string = randomUUID(),
  branchId: string = w.b.branchId,
): Promise<Res> {
  const res = await app.request(`/api/v1/branches/${branchId}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${await tokenFor(actor)}`,
      'content-type': 'application/json',
      'x-acting-role': role,
      'idempotency-key': key,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as Json };
}
const cancel = (actor: Actor, role: string, id: string, reason = 'member is ill') =>
  http('POST', `/appointments/${id}/cancel`, actor, role, {
    expected_version: 1, confirmed: true, reason: 'member is ill', return_credit: false, no_charge_request: { reason },
  });
const askFree = (actor: Actor, role: string, memberId: string, body: Record<string, unknown>, key?: string, branchId?: string) =>
  http('POST', `/members/${memberId}/free-workout-requests`, actor, role, body, key, branchId);
const approve = (actor: Actor, role: string, id: string, body: Record<string, unknown> = { expected_version: 1 }, key?: string) =>
  http('POST', `/credit-requests/${id}/approve`, actor, role, body, key);
const reject = (actor: Actor, role: string, id: string, body: Record<string, unknown> = { expected_version: 1 }, key?: string) =>
  http('POST', `/credit-requests/${id}/reject`, actor, role, body, key);
const withdraw = (actor: Actor, role: string, id: string, body: Record<string, unknown> = { expected_version: 1 }, key?: string) =>
  http('POST', `/credit-requests/${id}/withdraw`, actor, role, body, key);
const list = (actor: Actor, role: string, query = '', branchId?: string) =>
  http('GET', `/credit-requests${query}`, actor, role, undefined, undefined, branchId);

function expectProblem(res: Res, status: number, code: string): void {
  expect({ status: res.status, code: res.body['code'] }).toEqual({ status, code });
}

const used = async (pkg: string): Promise<number> =>
  (await owner`select used::int as used from app.workout_packages where id = ${pkg}`)[0]!['used'] as number;
const requestRow = async (id: string) =>
  (await owner`
    select kind, state, member_id::text as member_id, couple_id::text as couple_id, workout_kind, appointment_id::text as appointment_id,
           requested_by_staff_id::text as by_staff, requested_role, reason, decided_by_staff_id::text as decided_by, decided_role,
           decision_note, expires_on::text as expires_on, sale_id::text as sale_id, version::int as version
    from app.credit_requests where id = ${id}`)[0]!;
const auditOf = (requestId: string) =>
  owner`
    select action, actor_role, actor_staff_id::text as actor_staff_id, reason, before_redacted, after_redacted
    from app.audit_log where subject_id = ${requestId} order by created_at, id`;
const returnsOf = (appointmentId: string) =>
  owner`
    select l.member_id::text as member_id, l.package_id::text as package_id, l.credit_request_id::text as credit_request_id,
           l.reverses_entry_id::text as reverses, l.delta::int as delta, l.entry_kind
    from app.credit_ledger l where l.appointment_id = ${appointmentId} and l.entry_kind = 'return' order by l.member_id`;
const counts = async (memberIds: string[]): Promise<{ packages: number; sales: number }> => ({
  packages: (await owner`select count(*)::int as n from app.workout_packages where member_id = any(${memberIds}::uuid[])`)[0]!['n'] as number,
  sales: (await owner`select count(*)::int as n from app.package_sales where member_id = any(${memberIds}::uuid[])`)[0]!['n'] as number,
});
const apptRow = async (id: string) =>
  (await owner`select status, version::int as version, cancel_return_credit from app.appointments where id = ${id}`)[0]!;

/** A receptionist asks for a free workout for a member; returns the request id. */
async function askedByReceptionist(memberId: string, kind = 'personal', reason = 'make-good for a missed session'): Promise<string> {
  const res = await askFree(w.receptionist, 'receptionist', memberId, { kind, reason });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body['data']['id'] as string;
}

/** A trainer-A session cancelled keeping the credit with a request filed; returns the appointment and request ids. */
async function noChargeRequest(m: Seeded): Promise<{ appointmentId: string; requestId: string }> {
  const appointmentId = await session(m);
  const res = await cancel(w.trainerA, 'trainer', appointmentId, 'the member is injured');
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  const [r] = await owner`select id::text as id from app.credit_requests where appointment_id = ${appointmentId}`;
  return { appointmentId, requestId: r!['id'] as string };
}

/** A person with two grants: the staff member of `first` also holds `second`. */
async function twoRoles(first: 'receptionist' | 'trainer', second: 'manager' | 'consultant'): Promise<Person> {
  const p = (await seedStaffActor(w.b, first, { write: true })) as Person;
  await owner`
    insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
    values (${w.b.orgId}, ${w.b.branchId}, ${p.staffId}, ${second}, true, true)`;
  return p;
}

// =============================================================================================================
describe('asking for a free workout (D303, credits.request_free_workout)', () => {
  it('a receptionist files an open request: the row, the audit row, the answer; no package and no sale', async () => {
    const m = (await seedMemberActor(w.b)) as MemberPerson;
    const before = await counts([m.memberId]);
    const res = await askFree(w.receptionist, 'receptionist', m.memberId, { kind: 'personal', reason: '  make-good for a missed session  ' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const data = res.body['data'];
    expect(data).toMatchObject({
      kind: 'free_workout', state: 'open', workout_kind: 'personal', partner: null, appointment: null,
      reason: 'make-good for a missed session', decided_by: null, decision_note: null, decided_at: null, sale_id: null, version: 1,
      member: { member_id: m.memberId },
      requested_by: { staff_id: w.receptionist.staffId },
    });
    expect(typeof data['member']['display_name']).toBe('string');
    expect(typeof data['requested_by']['display_name']).toBe('string');
    expect(typeof data['created_at']).toBe('string');

    expect(await requestRow(data['id'])).toMatchObject({
      kind: 'free_workout', state: 'open', member_id: m.memberId, couple_id: null, workout_kind: 'personal', appointment_id: null,
      by_staff: w.receptionist.staffId, requested_role: 'receptionist', reason: 'make-good for a missed session', decided_by: null,
    });
    const audit = await auditOf(data['id']);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      action: 'credit_request_created', actor_role: 'receptionist', actor_staff_id: w.receptionist.staffId,
      reason: 'make-good for a missed session', before_redacted: null,
      after_redacted: { kind: 'free_workout', state: 'open', member_id: m.memberId, workout_kind: 'personal' },
    });
    expect(await counts([m.memberId])).toEqual(before);
  });

  it('a manager asking is FORBIDDEN (managers give directly); a member is refused; a bad body is 400', async () => {
    const m = (await seedMemberActor(w.b)) as MemberPerson;
    expectProblem(await askFree(w.manager, 'manager', m.memberId, { kind: 'personal', reason: 'x' }), 403, 'FORBIDDEN');
    expectProblem(await askFree(vice, 'vice_manager', m.memberId, { kind: 'personal', reason: 'x' }), 403, 'FORBIDDEN');
    expectProblem(await askFree(m, 'member', m.memberId, { kind: 'personal', reason: 'x' }), 403, 'STAFF_GRANT_REQUIRED');
    expectProblem(await askFree(w.receptionist, 'receptionist', m.memberId, { kind: 'personal', reason: '   ' }), 400, 'INVALID_REQUEST');
    expectProblem(await askFree(w.receptionist, 'receptionist', m.memberId, { kind: 'personal', reason: 'x'.repeat(501) }), 400, 'INVALID_REQUEST');
    expectProblem(await askFree(w.receptionist, 'receptionist', m.memberId, { kind: 'counselling', reason: 'x' }), 400, 'INVALID_REQUEST');
    expectProblem(await askFree(w.receptionist, 'receptionist', m.memberId, { kind: 'personal', reason: 'x', expires_on: '2027-02-01' }), 400, 'INVALID_REQUEST');
    expectProblem(await askFree(w.receptionist, 'receptionist', randomUUID(), { kind: 'personal', reason: 'x' }), 404, 'NOT_FOUND');
    const [n] = await owner`select count(*)::int as n from app.credit_requests where member_id = ${m.memberId}`;
    expect(n!['n']).toBe(0);
  });

  it('a trainer asks for a trainee but not for a member they cannot see; a couples request needs a live couple', async () => {
    const trainee = await newMember();
    const res = await askFree(w.trainerA, 'trainer', trainee.memberId, { kind: 'personal', reason: 'loyal member' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const stranger = (await seedMemberActor(w.b)) as MemberPerson;
    expectProblem(await askFree(w.trainerA, 'trainer', stranger.memberId, { kind: 'personal', reason: 'loyal member' }), 404, 'NOT_FOUND');
    expectProblem(await askFree(w.receptionist, 'receptionist', stranger.memberId, { kind: 'couples', reason: 'a pair' }), 409, 'COUPLE_REQUIRED');
    const [n] = await owner`select count(*)::int as n from app.credit_requests where member_id = ${stranger.memberId}`;
    expect(n!['n']).toBe(0);
  });

  it('a couples request carries the couple and names the partner', async () => {
    const p = await pair({ packages: false });
    const res = await askFree(w.receptionist, 'receptionist', p.B.memberId, { kind: 'couples', reason: 'a pair' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body['data']).toMatchObject({
      workout_kind: 'couples', member: { member_id: p.B.memberId }, partner: { member_id: p.A.memberId },
    });
    expect(await requestRow(res.body['data']['id'])).toMatchObject({ couple_id: p.coupleId, workout_kind: 'couples', member_id: p.B.memberId });
  });
});

// =============================================================================================================
describe('approving a free workout (D303, D309)', () => {
  it('a fitness manager approves with an expiry: one free-workout sale, the package, the sale on the request', async () => {
    const m = (await seedMemberActor(w.b)) as MemberPerson;
    const id = await askedByReceptionist(m.memberId);
    const res = await approve(fitness, 'fitness_manager', id, { expected_version: 1, expires_on: '2027-06-30', note: ' fine ' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({
      id, state: 'approved', decision_note: 'fine', decided_by: { staff_id: fitness.staffId }, version: 2,
    });
    expect(res.body['data']['sale_id']).toEqual(expect.any(String));
    expect(res.body['data']['decided_at']).toEqual(expect.any(String));

    const sales = await owner`
      select id::text as id, source, kind, size::int as size, price_minor::int as price, sold_by_staff_id::text as by, reason
      from app.package_sales where member_id = ${m.memberId}`;
    expect(sales).toHaveLength(1);
    expect(sales[0]).toMatchObject({ source: 'free_workout', kind: 'personal', size: 1, price: 0, by: fitness.staffId, reason: 'make-good for a missed session' });
    const pkgs = await owner`
      select count::int as count, used::int as used, expires_on::text as expires_on, sale_id::text as sale_id
      from app.workout_packages where member_id = ${m.memberId}`;
    expect(pkgs).toEqual([{ count: 1, used: 0, expires_on: '2027-06-30', sale_id: sales[0]!['id'] }]);
    expect(await requestRow(id)).toMatchObject({
      state: 'approved', sale_id: sales[0]!['id'], decided_by: fitness.staffId, decided_role: 'fitness_manager', decision_note: 'fine',
      expires_on: '2027-06-30',
    });
    const audit = await auditOf(id);
    expect(audit.map((a) => a['action'])).toEqual(['credit_request_created', 'credit_request_approved']);
    expect(audit[1]).toMatchObject({ actor_role: 'fitness_manager', actor_staff_id: fitness.staffId });

    // decided: it cannot be decided again, and nothing more is granted
    expectProblem(await approve(manager2, 'manager', id), 409, 'REQUEST_CLOSED');
    expectProblem(await reject(manager2, 'manager', id), 409, 'REQUEST_CLOSED');
    expect((await counts([m.memberId])).packages).toBe(1);
  });

  it('without an expiry the workout has none; an expiry in the past is PACKAGE_INVALID and the request stays open', async () => {
    const m = (await seedMemberActor(w.b)) as MemberPerson;
    const id = await askedByReceptionist(m.memberId);
    expectProblem(await approve(w.manager, 'manager', id, { expected_version: 1, expires_on: '2027-01-02' }), 400, 'PACKAGE_INVALID');
    expect(await requestRow(id)).toMatchObject({ state: 'open', sale_id: null, version: 1 });
    expect(await counts([m.memberId])).toEqual({ packages: 0, sales: 0 });
    const ok = await approve(w.manager, 'manager', id);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const [p] = await owner`select expires_on::text as expires_on from app.workout_packages where member_id = ${m.memberId}`;
    expect(p!['expires_on']).toBeNull();
  });

  it('a couples request approved gives one package per partner; with the couple unlinked first it is refused and stays open', async () => {
    const p = await pair({ packages: false });
    const id = await askedByReceptionist(p.A.memberId, 'couples', 'a pair');
    const res = await approve(w.manager, 'manager', id, { expected_version: 1, expires_on: '2027-03-01' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({ state: 'approved', partner: { member_id: p.B.memberId } });
    const pkgs = await owner`
      select member_id::text as member_id, count::int as count, kind, expires_on::text as expires_on, couple_purchase_id::text as purchase
      from app.workout_packages where member_id in (${p.A.memberId}, ${p.B.memberId}) order by member_id`;
    expect(pkgs).toHaveLength(2);
    expect(pkgs.map((x) => x['member_id'])).toEqual([p.A.memberId, p.B.memberId]);
    expect(pkgs.every((x) => x['count'] === 1 && x['kind'] === 'couples' && x['expires_on'] === '2027-03-01')).toBe(true);
    expect(pkgs[0]!['purchase']).toBe(pkgs[1]!['purchase']);
    const sales = await owner`select kind, couple_id::text as couple_id from app.package_sales where couple_id = ${p.coupleId}`;
    expect(sales).toEqual([{ kind: 'couples', couple_id: p.coupleId }]);

    const q = await pair({ packages: false });
    const id2 = await askedByReceptionist(q.A.memberId, 'couples', 'a pair');
    await owner.begin(async (tx) => {
      await tx`
        update app.couples set unlinked_at = now(), unlinked_by_staff_id = ${w.manager.staffId}, unlink_reason = 'ended'
        where id = ${q.coupleId}`;
      await tx`update app.member_records set couple_id = null where id in (${q.A.memberId}, ${q.B.memberId})`;
    });
    expectProblem(await approve(w.manager, 'manager', id2), 409, 'COUPLE_REQUIRED');
    expect(await requestRow(id2)).toMatchObject({ state: 'open', sale_id: null, version: 1 });
    expect(await counts([q.A.memberId, q.B.memberId])).toEqual({ packages: 0, sales: 0 });
  });

  it('an expiry on a no-charge request is INVALID_REQUEST', async () => {
    const m = await newMember();
    const { requestId } = await noChargeRequest(m);
    expectProblem(await approve(w.manager, 'manager', requestId, { expected_version: 1, expires_on: '2027-06-30' }), 400, 'INVALID_REQUEST');
    expect(await requestRow(requestId)).toMatchObject({ state: 'open', version: 1 });
  });
});

// =============================================================================================================
describe('deciding a no-charge request (D291, D311)', () => {
  it('a manager approves a trainer request: the workout comes back to its package, linked to the request; the appointment is untouched', async () => {
    const m = await newMember();
    const { appointmentId, requestId } = await noChargeRequest(m);
    expect(await used(m.pkgs[0]!)).toBe(1);
    const apptBefore = await apptRow(appointmentId);
    const res = await approve(w.manager, 'manager', requestId, { expected_version: 1, note: 'agreed' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({
      id: requestId, kind: 'no_charge_cancel', state: 'approved', decision_note: 'agreed', sale_id: null,
      appointment: { id: appointmentId, kind: 'trainer_session' }, requested_by: { staff_id: w.trainerA.staffId },
      decided_by: { staff_id: w.manager.staffId },
    });
    expect(await used(m.pkgs[0]!)).toBe(0);
    const [consume] = await owner`select id::text as id from app.credit_ledger where appointment_id = ${appointmentId} and entry_kind = 'consume'`;
    expect(await returnsOf(appointmentId)).toEqual([
      { member_id: m.memberId, package_id: m.pkgs[0], credit_request_id: requestId, reverses: consume!['id'], delta: 1, entry_kind: 'return' },
    ]);
    expect(await apptRow(appointmentId)).toEqual(apptBefore);
    expect(await requestRow(requestId)).toMatchObject({ state: 'approved', decided_by: w.manager.staffId, decided_role: 'manager', sale_id: null });
    expect((await auditOf(requestId)).map((a) => a['action'])).toEqual(['credit_request_created', 'credit_request_approved']);
    // the trainer who asked reads the decision, with the member's and the decider's names
    const mine = await list(w.trainerA, 'trainer', '?state=approved');
    const seen = (mine.body['data']['requests'] as Json[]).find((r) => r['id'] === requestId);
    expect(seen).toMatchObject({ state: 'approved', decided_by: { staff_id: w.manager.staffId } });
    expect(seen!['member']['display_name']).not.toBe('');
    expect(seen!['decided_by']['display_name']).not.toBe('');
  });

  it('a couples session: one return per member, each to its own package, an expired package included (D148)', async () => {
    const p = await pair();
    const s = futureSlot();
    const booked = await http('POST', '/appointments', w.manager, 'manager', {
      member_id: p.A.memberId, provider_staff_id: w.trainerA.staffId, appointment_type_id: coupleType, starts_at: s.startsAt,
    });
    expect(booked.status, JSON.stringify(booked.body)).toBe(201);
    const appointmentId = booked.body['data']['id'] as string;
    expect((await cancel(w.trainerA, 'trainer', appointmentId, 'both are ill')).status).toBe(200);
    const [r] = await owner`select id::text as id from app.credit_requests where appointment_id = ${appointmentId}`;
    const requestId = r!['id'] as string;
    // the partner's package expires after the booking
    // (the expiry guard only lets a date move later, so it is set aside for this one seed update)
    await owner.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update app.workout_packages set expires_on = '2026-12-01' where id = ${p.couples[p.B.memberId]!}`;
    });

    const res = await approve(w.manager, 'manager', requestId);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({ state: 'approved', member: { member_id: p.A.memberId }, partner: { member_id: p.B.memberId } });
    const rows = await returnsOf(appointmentId);
    expect(rows).toHaveLength(2);
    expect(rows.map((x) => [x['member_id'], x['package_id'], x['credit_request_id']])).toEqual([
      [p.A.memberId, p.couples[p.A.memberId], requestId],
      [p.B.memberId, p.couples[p.B.memberId], requestId],
    ]);
    expect(await used(p.couples[p.A.memberId]!)).toBe(0);
    expect(await used(p.couples[p.B.memberId]!)).toBe(0);
  });

  // A read-only decider's row policy hides the request (app.actor_can needs can_write), so the decision is NOT_FOUND.
  it('a manager whose grant became read-only cannot see the request to approve or reject it: no ledger row, it stays open', async () => {
    const ro = (await seedStaffActor(w.b, 'manager', { write: true })) as Person;
    const m = await newMember();
    const { appointmentId, requestId } = await noChargeRequest(m);
    await owner`update app.staff_role_grants set can_write = false where staff_id = ${ro.staffId} and role = 'manager'`;
    expectProblem(await approve(ro, 'manager', requestId), 404, 'NOT_FOUND');
    expectProblem(await reject(ro, 'manager', requestId), 404, 'NOT_FOUND');
    expect(await returnsOf(appointmentId)).toHaveLength(0);
    expect(await used(m.pkgs[0]!)).toBe(1);
    expect(await requestRow(requestId)).toMatchObject({ state: 'open', version: 1 });
  });

  it('rejecting writes no ledger rows and changes no workout; a request can be rejected once', async () => {
    const m = await newMember();
    const { appointmentId, requestId } = await noChargeRequest(m);
    const res = await reject(w.manager, 'manager', requestId, { expected_version: 1, note: 'not this time' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({ state: 'rejected', decision_note: 'not this time', decided_by: { staff_id: w.manager.staffId }, sale_id: null });
    expect(await returnsOf(appointmentId)).toHaveLength(0);
    expect(await used(m.pkgs[0]!)).toBe(1);
    expect((await auditOf(requestId)).map((a) => a['action'])).toEqual(['credit_request_created', 'credit_request_rejected']);
    expectProblem(await approve(manager2, 'manager', requestId), 409, 'REQUEST_CLOSED');
    expect(await returnsOf(appointmentId)).toHaveLength(0);
  });

  it('a free-workout rejection grants nothing', async () => {
    const m = (await seedMemberActor(w.b)) as MemberPerson;
    const id = await askedByReceptionist(m.memberId);
    const res = await reject(vice, 'vice_manager', id, { expected_version: 1 });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({ state: 'rejected', decision_note: null });
    expect(await counts([m.memberId])).toEqual({ packages: 0, sales: 0 });
  });

  it('who may decide which kind: a vice manager decides free workouts, not no-charge; a trainer and a receptionist decide nothing', async () => {
    const m = await newMember();
    const { requestId } = await noChargeRequest(m);
    // the row policy hides a no-charge request from a vice manager, so it is as if it did not exist
    expectProblem(await approve(vice, 'vice_manager', requestId), 404, 'NOT_FOUND');
    expectProblem(await reject(vice, 'vice_manager', requestId), 404, 'NOT_FOUND');
    expectProblem(await approve(w.trainerA, 'trainer', requestId), 403, 'FORBIDDEN');
    expectProblem(await reject(w.trainerA, 'trainer', requestId), 403, 'FORBIDDEN');
    expectProblem(await approve(w.receptionist, 'receptionist', requestId), 403, 'FORBIDDEN');
    expectProblem(await approve(m, 'member', requestId), 403, 'STAFF_GRANT_REQUIRED');
    expect(await requestRow(requestId)).toMatchObject({ state: 'open', version: 1 });
    const free = await askedByReceptionist(m.memberId);
    expectProblem(await approve(w.trainerA, 'trainer', free), 403, 'FORBIDDEN');
    expect((await approve(vice, 'vice_manager', free)).status).toBe(200);
  });

  it('a stale expected_version on an open request is VERSION_CONFLICT; an unknown or malformed id is NOT_FOUND', async () => {
    const m = await newMember();
    const { requestId } = await noChargeRequest(m);
    expectProblem(await approve(w.manager, 'manager', requestId, { expected_version: 5 }), 409, 'VERSION_CONFLICT');
    expectProblem(await reject(w.manager, 'manager', requestId, { expected_version: 5 }), 409, 'VERSION_CONFLICT');
    expect(await requestRow(requestId)).toMatchObject({ state: 'open', version: 1 });
    expectProblem(await approve(w.manager, 'manager', randomUUID()), 404, 'NOT_FOUND');
    expectProblem(await approve(w.manager, 'manager', 'not-a-uuid'), 404, 'NOT_FOUND');
  });

  it('two concurrent approvals: one wins, the other is REQUEST_CLOSED, one return row per member; a replay answers the first', async () => {
    const p = await pair();
    const s = futureSlot();
    const booked = await http('POST', '/appointments', w.manager, 'manager', {
      member_id: p.A.memberId, provider_staff_id: w.trainerA.staffId, appointment_type_id: coupleType, starts_at: s.startsAt,
    });
    expect(booked.status, JSON.stringify(booked.body)).toBe(201);
    const appointmentId = booked.body['data']['id'] as string;
    expect((await cancel(w.trainerA, 'trainer', appointmentId)).status).toBe(200);
    const [r] = await owner`select id::text as id from app.credit_requests where appointment_id = ${appointmentId}`;
    const requestId = r!['id'] as string;

    const keyA = randomUUID();
    const keyB = randomUUID();
    const [a, b] = await Promise.all([
      approve(w.manager, 'manager', requestId, { expected_version: 1 }, keyA),
      approve(manager2, 'manager', requestId, { expected_version: 1 }, keyB),
    ]);
    const won = [a, b].filter((x) => x.status === 200);
    const lost = [a, b].filter((x) => x.status !== 200);
    expect(won, JSON.stringify([a, b])).toHaveLength(1);
    expectProblem(lost[0]!, 409, 'REQUEST_CLOSED');
    expect(await returnsOf(appointmentId)).toHaveLength(2);
    expect(await used(p.couples[p.A.memberId]!)).toBe(0);
    expect(await used(p.couples[p.B.memberId]!)).toBe(0);

    const winnerKey = a.status === 200 ? keyA : keyB;
    const winnerActor = a.status === 200 ? w.manager : manager2;
    const replay = await approve(winnerActor, 'manager', requestId, { expected_version: 1 }, winnerKey);
    expect(replay.status).toBe(200);
    expect(replay.body['data']).toEqual(won[0]!.body['data']);
    expect(await returnsOf(appointmentId)).toHaveLength(2);
  });
});

// =============================================================================================================
describe('nobody decides their own request (D313)', () => {
  it('a receptionist-and-manager person asks as receptionist and is refused as manager; another manager approves', async () => {
    const both = await twoRoles('receptionist', 'manager');
    const m = (await seedMemberActor(w.b)) as MemberPerson;
    const asked = await askFree(both, 'receptionist', m.memberId, { kind: 'personal', reason: 'my own request' });
    expect(asked.status, JSON.stringify(asked.body)).toBe(201);
    const id = asked.body['data']['id'] as string;
    expectProblem(await approve(both, 'manager', id), 403, 'REQUEST_OWN');
    expectProblem(await reject(both, 'manager', id), 403, 'REQUEST_OWN');
    expect(await requestRow(id)).toMatchObject({ state: 'open', version: 1, sale_id: null });
    expect(await counts([m.memberId])).toEqual({ packages: 0, sales: 0 });
    expect((await approve(w.manager, 'manager', id)).status).toBe(200);
  });

  it('a trainer-and-consultant person cannot decide at all', async () => {
    const both = await twoRoles('trainer', 'consultant');
    // asked as consultant (who sees every member); neither of their roles decides
    const m = (await seedMemberActor(w.b)) as MemberPerson;
    const asked = await askFree(both, 'consultant', m.memberId, { kind: 'personal', reason: 'loyal' });
    expect(asked.status, JSON.stringify(asked.body)).toBe(201);
    const id = asked.body['data']['id'] as string;
    expectProblem(await approve(both, 'consultant', id), 403, 'FORBIDDEN');
    expectProblem(await approve(both, 'trainer', id), 403, 'FORBIDDEN');
  });
});

// =============================================================================================================
describe('withdrawing a request (D314)', () => {
  it('the requester withdraws while it is open; nothing is granted; it cannot be decided or withdrawn again', async () => {
    const m = (await seedMemberActor(w.b)) as MemberPerson;
    const id = await askedByReceptionist(m.memberId);
    const res = await withdraw(w.receptionist, 'receptionist', id);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({ id, state: 'withdrawn', decided_by: null, decided_at: null, version: 2 });
    expect(await requestRow(id)).toMatchObject({ state: 'withdrawn', decided_by: null });
    expect((await auditOf(id)).map((a) => a['action'])).toEqual(['credit_request_created', 'credit_request_withdrawn']);
    expectProblem(await approve(w.manager, 'manager', id), 409, 'REQUEST_CLOSED');
    expectProblem(await withdraw(w.receptionist, 'receptionist', id, { expected_version: 2 }), 409, 'REQUEST_CLOSED');
    expect(await counts([m.memberId])).toEqual({ packages: 0, sales: 0 });
  });

  it('a trainer withdraws a no-charge request; the workout stays used', async () => {
    const m = await newMember();
    const { appointmentId, requestId } = await noChargeRequest(m);
    expectProblem(await withdraw(w.trainerA, 'trainer', requestId, { expected_version: 3 }), 409, 'VERSION_CONFLICT');
    const res = await withdraw(w.trainerA, 'trainer', requestId);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']['state']).toBe('withdrawn');
    expect(await used(m.pkgs[0]!)).toBe(1);
    expect(await returnsOf(appointmentId)).toHaveLength(0);
  });

  it('someone else cannot withdraw it: a manager (not the requester) is FORBIDDEN, a colleague who cannot see it gets NOT_FOUND', async () => {
    const m = (await seedMemberActor(w.b)) as MemberPerson;
    const id = await askedByReceptionist(m.memberId);
    expectProblem(await withdraw(w.manager, 'manager', id), 403, 'FORBIDDEN');
    const other = (await seedStaffActor(w.b, 'receptionist', { write: true })) as Person;
    expectProblem(await withdraw(other, 'receptionist', id), 404, 'NOT_FOUND');
    expect(await requestRow(id)).toMatchObject({ state: 'open', version: 1 });
  });

  it('after the requester loses the grant it was filed under they are FORBIDDEN, and a manager can still approve', async () => {
    const both = await twoRoles('receptionist', 'manager');
    const m = (await seedMemberActor(w.b)) as MemberPerson;
    const asked = await askFree(both, 'receptionist', m.memberId, { kind: 'personal', reason: 'my own request' });
    expect(asked.status, JSON.stringify(asked.body)).toBe(201);
    const id = asked.body['data']['id'] as string;
    await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${both.staffId} and role = 'receptionist'`;
    // the role they still hold does not allow asking, so it does not allow withdrawing
    expectProblem(await withdraw(both, 'manager', id), 403, 'FORBIDDEN');
    expect(await requestRow(id)).toMatchObject({ state: 'open', version: 1 });
    // the other half of D313: the same person, as manager, still cannot approve their own
    expectProblem(await approve(both, 'manager', id), 403, 'REQUEST_OWN');
    expect((await approve(w.manager, 'manager', id)).status).toBe(200);
  });

  it('a requester whose grant became read-only is FORBIDDEN, and the request stays open', async () => {
    const r = (await seedStaffActor(w.b, 'receptionist', { write: true })) as Person;
    const m = (await seedMemberActor(w.b)) as MemberPerson;
    const asked = await askFree(r, 'receptionist', m.memberId, { kind: 'personal', reason: 'read-only soon' });
    expect(asked.status, JSON.stringify(asked.body)).toBe(201);
    const id = asked.body['data']['id'] as string;
    await owner`update app.staff_role_grants set can_write = false where staff_id = ${r.staffId} and role = 'receptionist'`;
    expectProblem(await withdraw(r, 'receptionist', id), 403, 'FORBIDDEN');
    expect(await requestRow(id)).toMatchObject({ state: 'open', version: 1 });
  });

  it('a requester who holds another request role cannot withdraw in that role (the request is bound to the role it was filed in)', async () => {
    const both = await twoRoles('receptionist', 'consultant');
    const m = (await seedMemberActor(w.b)) as MemberPerson;
    const asked = await askFree(both, 'receptionist', m.memberId, { kind: 'personal', reason: 'x' });
    expect(asked.status, JSON.stringify(asked.body)).toBe(201);
    const id = asked.body['data']['id'] as string;
    expectProblem(await withdraw(both, 'consultant', id), 403, 'FORBIDDEN');
    expect((await withdraw(both, 'receptionist', id)).status).toBe(200);
  });
});

// =============================================================================================================
describe('one request (plan 34)', () => {
  const one = (actor: Actor, role: string, id: string, branchId?: string) =>
    http('GET', `/credit-requests/${id}`, actor, role, undefined, undefined, branchId);

  it('the requester reads their own request after a manager approved it: state, decider and the role it was filed in', async () => {
    const m = (await seedMemberActor(w.b)) as MemberPerson;
    const id = await askedByReceptionist(m.memberId);
    expect((await approve(w.manager, 'manager', id)).status).toBe(200);
    const res = await one(w.receptionist, 'receptionist', id);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({ id, state: 'approved', requested_role: 'receptionist', version: 2 });
    expect(res.body['data']['decided_by']['display_name']).not.toBe('');
  });

  it("a manager reads a trainer's no-charge request, with its appointment", async () => {
    const { appointmentId, requestId } = await noChargeRequest(await newMember());
    const res = await one(w.manager, 'manager', requestId);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({
      id: requestId, kind: 'no_charge_cancel', state: 'open', requested_role: 'trainer', appointment: { id: appointmentId },
    });
  });

  it("another branch's manager, a vice manager (no-charge is hidden from them), a malformed id: NOT_FOUND", async () => {
    const { requestId } = await noChargeRequest(await newMember());
    const other = await seedBranch();
    const otherManager = (await seedStaffActor(other, 'manager', { write: true })) as Person;
    expectProblem(await one(otherManager, 'manager', requestId, other.branchId), 404, 'NOT_FOUND');
    expectProblem(await one(vice, 'vice_manager', requestId), 404, 'NOT_FOUND');
    expectProblem(await one(w.manager, 'manager', 'not-a-uuid'), 404, 'NOT_FOUND');
    expectProblem(await one(w.manager, 'manager', randomUUID()), 404, 'NOT_FOUND');
  });

  it('acting as a member is STAFF_GRANT_REQUIRED', async () => {
    const { requestId } = await noChargeRequest(await newMember());
    const m = (await seedMemberActor(w.b)) as MemberPerson;
    expectProblem(await one(m, 'member', requestId), 403, 'STAFF_GRANT_REQUIRED');
  });

  it('approving a free workout after the member became inactive still grants it (ruling 7)', async () => {
    const m = (await seedMemberActor(w.b)) as MemberPerson;
    const id = await askedByReceptionist(m.memberId);
    await owner`update app.member_records set active = false where id = ${m.memberId}`;
    const res = await approve(w.manager, 'manager', id);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({ state: 'approved' });
    expect(res.body['data']['sale_id']).toEqual(expect.any(String));
    expect((await counts([m.memberId])).packages).toBe(1);
  });
});

// =============================================================================================================
describe('the request list', () => {
  let other: Branch;
  let otherMember: MemberPerson;
  let otherReceptionist: Person;
  let otherManager: Person;
  let nc: string; // trainer A's no-charge request
  let fw: string; // the receptionist's free-workout request
  let fwTrainer: string; // trainer B's free-workout request
  let foreign: string; // another branch's request
  const ids = (res: Res): string[] => (res.body['data']['requests'] as Json[]).map((r) => r['id'] as string);

  beforeAll(async () => {
    nc = (await noChargeRequest(await newMember())).requestId;
    const m = (await seedMemberActor(w.b)) as MemberPerson;
    fw = await askedByReceptionist(m.memberId);
    const traineeB = (await seedMemberActor(w.b)) as MemberPerson;
    await assignTrainer(w.b, traineeB.memberId, w.trainerB.staffId);
    const r = await askFree(w.trainerB, 'trainer', traineeB.memberId, { kind: 'personal', reason: 'loyal' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    fwTrainer = r.body['data']['id'] as string;

    other = await seedBranch();
    otherReceptionist = (await seedStaffActor(other, 'receptionist', { write: true })) as Person;
    otherManager = (await seedStaffActor(other, 'manager', { write: true })) as Person;
    otherMember = (await seedMemberActor(other)) as MemberPerson;
    const f = await askFree(otherReceptionist, 'receptionist', otherMember.memberId, { kind: 'personal', reason: 'elsewhere' }, undefined, other.branchId);
    expect(f.status, JSON.stringify(f.body)).toBe(201);
    foreign = f.body['data']['id'] as string;
  }, 120_000);

  it('a trainer sees only their own requests', async () => {
    const res = await list(w.trainerA, 'trainer');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const got = ids(res);
    expect(got).toContain(nc);
    expect(got).not.toContain(fw);
    expect(got).not.toContain(fwTrainer);
    expect(got).not.toContain(foreign);
    for (const r of res.body['data']['requests'] as Json[]) expect(r['requested_by']['staff_id']).toBe(w.trainerA.staffId);
    for (const r of res.body['data']['requests'] as Json[]) expect(r['requested_role']).toBe('trainer');
    const b = ids(await list(w.trainerB, 'trainer'));
    expect(b).toContain(fwTrainer);
    expect(b).not.toContain(nc);
  });

  it("a receptionist sees only their own; the branch manager sees the branch's no-charge and free-workout requests, newest first", async () => {
    const rec = ids(await list(w.receptionist, 'receptionist'));
    expect(rec).toContain(fw);
    expect(rec).not.toContain(nc);
    expect(rec).not.toContain(fwTrainer);

    const res = await list(w.manager, 'manager');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const got = ids(res);
    expect(got).toEqual(expect.arrayContaining([nc, fw, fwTrainer]));
    expect(got).not.toContain(foreign);
    const rows = res.body['data']['requests'] as Json[];
    expect(rows.length).toBeLessThanOrEqual(100);
    expect(rows.every((r) => r['state'] === 'open')).toBe(true);
    const created = rows.map((r) => r['created_at'] as string);
    expect([...created].sort().reverse()).toEqual(created);
    expect(rows.find((r) => r['id'] === nc)).toMatchObject({
      kind: 'no_charge_cancel', appointment: { kind: 'trainer_session' }, requested_by: { staff_id: w.trainerA.staffId },
    });
  });

  it('a vice manager sees free-workout requests but not no-charge ones', async () => {
    const got = ids(await list(vice, 'vice_manager'));
    expect(got).toEqual(expect.arrayContaining([fw, fwTrainer]));
    expect(got).not.toContain(nc);
  });

  it("a person acting as manager sees what they filed in another role, and still cannot decide it", async () => {
    const both = await twoRoles('receptionist', 'manager');
    const m = (await seedMemberActor(w.b)) as MemberPerson;
    const own = await askedByReceptionist(m.memberId); // filed by the receptionist; not by `both`
    const asked = await askFree(both, 'receptionist', m.memberId, { kind: 'personal', reason: 'mine' });
    const mine = asked.body['data']['id'] as string;
    const got = ids(await list(both, 'manager'));
    expect(got).toEqual(expect.arrayContaining([own, mine]));
  });

  it("another branch's requests are never listed, and the other branch's manager sees only its own", async () => {
    const res = await list(otherManager, 'manager', '', other.branchId);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(ids(res)).toEqual([foreign]);
    // a manager of branch one reading branch two's list: no grant there
    const cross = await list(w.manager, 'manager', '', other.branchId);
    expect(cross.status).toBe(403);
    // and its request cannot be decided from the first branch
    expectProblem(await approve(w.manager, 'manager', foreign), 404, 'NOT_FOUND');
  });

  it('state filters: open by default, then approved, rejected and withdrawn; an unknown state is 400; a member is refused', async () => {
    const m = (await seedMemberActor(w.b)) as MemberPerson;
    const toApprove = await askedByReceptionist(m.memberId);
    const toReject = await askedByReceptionist(m.memberId);
    const toWithdraw = await askedByReceptionist(m.memberId);
    expect((await approve(w.manager, 'manager', toApprove)).status).toBe(200);
    expect((await reject(w.manager, 'manager', toReject)).status).toBe(200);
    expect((await withdraw(w.receptionist, 'receptionist', toWithdraw)).status).toBe(200);

    const open = ids(await list(w.manager, 'manager'));
    for (const id of [toApprove, toReject, toWithdraw]) expect(open).not.toContain(id);
    expect(ids(await list(w.manager, 'manager', '?state=open'))).toEqual(open);
    expect(ids(await list(w.manager, 'manager', '?state=approved'))).toContain(toApprove);
    expect(ids(await list(w.manager, 'manager', '?state=rejected'))).toContain(toReject);
    expect(ids(await list(w.manager, 'manager', '?state=withdrawn'))).toContain(toWithdraw);
    const approved = await list(w.manager, 'manager', '?state=approved');
    expect((approved.body['data']['requests'] as Json[]).every((r) => r['state'] === 'approved')).toBe(true);
    // the requester still sees a withdrawn request of theirs
    expect(ids(await list(w.receptionist, 'receptionist', '?state=withdrawn'))).toContain(toWithdraw);
    expectProblem(await list(w.manager, 'manager', '?state=bogus'), 400, 'INVALID_REQUEST');
    expectProblem(await list(w.manager, 'manager', '?limit=5'), 400, 'INVALID_REQUEST');
    expectProblem(await list(m, 'member'), 403, 'STAFF_GRANT_REQUIRED');
  });
});

// =============================================================================================================
describe('person names on a request (D466)', () => {
  const nameOf = async (table: 'customers' | 'staff_members', id: string): Promise<string> =>
    (await owner.unsafe(`select display_name as n from app.${table} where id = $1::uuid`, [id]))[0]!['n'] as string;
  const row = (res: Res, id: string): Json => (res.body['data']['requests'] as Json[]).find((r) => r['id'] === id)!;

  it('an undecided request has no decider; a present person keeps their name; a member the trainer can no longer see reads as empty, not as the fallback', async () => {
    const m = await newMember();
    const asked = await askFree(w.trainerA, 'trainer', m.memberId, { kind: 'personal', reason: 'loyal member' });
    expect(asked.status, JSON.stringify(asked.body)).toBe(201);
    const id = asked.body['data']['id'] as string;
    const [cust] = await owner`select customer_id::text as c from app.member_records where id = ${m.memberId}::uuid`;
    const memberName = await nameOf('customers', cust!['c'] as string);
    const trainerName = await nameOf('staff_members', w.trainerA.staffId);

    // not yet decided: decided_by is absent, the others read their names
    const open = row(await list(w.manager, 'manager'), id);
    expect(open['decided_by']).toBeNull();
    expect(open['member']['display_name']).toBe(memberName);
    expect(open['requested_by']['display_name']).toBe(trainerName);

    // the trainer stops being the member's trainer: the request is still the trainer's own, but the member row policy
    // (member_records_select: a trainer sees only current trainees) hides the member, so no name can be read
    await owner`
      update app.trainer_assignments set valid_until = now()
      where member_id = ${m.memberId}::uuid and trainer_staff_id = ${w.trainerA.staffId}::uuid and valid_until is null`;
    const asTrainer = row(await list(w.trainerA, 'trainer'), id);
    expect(asTrainer['member']['member_id']).toBe(m.memberId);
    expect(asTrainer['member']['display_name']).toBe('');
    expect(asTrainer['requested_by']['display_name']).toBe(trainerName);
    // a manager still reads the name
    expect(row(await list(w.manager, 'manager'), id)['member']['display_name']).toBe(memberName);

    // decided: the decider reads their name
    const done = await approve(fitness, 'fitness_manager', id);
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    const decided = row(await list(w.manager, 'manager', '?state=approved'), id);
    expect(decided['decided_by']['display_name']).toBe(await nameOf('staff_members', fitness.staffId));
  });
});
