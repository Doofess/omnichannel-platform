import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  bookConsultantMeeting,
  bookTrainerSession,
  fundByOverride,
  insertAppointment,
  linkCouple,
  seedBranch,
  seedCouplesPackage,
  seedMember,
  seedMemberActor,
  seedPackage,
  seedPeriod,
  seedRegularHours,
  seedStaffActor,
  seedType,
  assignConsultant,
  type Actor,
  type Branch,
} from '../../../tests/integration/db/support/fixtures.js';
import { addProfile, addTemplate, addWindow, assignTrainer, at, seedBookingWorld, type BookingWorld, type MemberPerson, type Person } from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';

// Plan 32, Task 3 (D291, D303, D311, D312): a requester (a trainer) cancels a workout keeping the credit and files a
// no-charge request; only a decider returns the workout itself; the zero-credit override is gone for new bookings. Over
// HTTP against the real database. Time is pinned to Sunday 2027-01-03 08:00 local for the appointment routes.

const nowIso = '2027-01-03T06:00:00Z';
const pinned = testApp({ now: () => new Date(nowIso) });
const live = testApp(); // the series routes read the database clock
afterAll(async () => {
  await pinned.db.$client.end({ timeout: 1 });
  await live.db.$client.end({ timeout: 1 });
});

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };

let w: BookingWorld;
let coupleType: string;
let futurePeriod = '';
const futureWindows: string[] = [];
const hh = (h: number): string => `${String(h).padStart(2, '0')}:00`;

beforeAll(async () => {
  w = await seedBookingWorld();
  coupleType = await seedType(w.b, 'couples_session', 60);
  futurePeriod = await seedPeriod(w.b, w.profA, '2027-01-17', { state: 'published_locked' });
  for (const d of [18, 19, 20, 21]) {
    futureWindows.push(await addWindow(w.b, futurePeriod, w.trainerA.staffId, at(`2027-01-${d}`, '08:00'), at(`2027-01-${d}`, '20:00')));
  }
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

/** A trainer-A session funded by an old manager override, seeded as the db owner (the API creates none now). */
async function overrideSession(m: Seeded): Promise<string> {
  const s = futureSlot();
  return (await owner.begin(async (tx) => {
    const id = await insertAppointment(tx, w.b, {
      memberId: m.memberId, staffId: w.trainerA.staffId, profileId: w.profA, typeId: w.typeT, periodId: futurePeriod,
      startsAt: s.startsAt, windowId: s.windowId, minutes: 60, accountId: w.trainerA.accountId, role: 'trainer',
    });
    await fundByOverride(tx, w.b, m.memberId, id, w.manager);
    return id;
  })) as string;
}

type Pair = { A: MemberPerson; B: MemberPerson; coupleId: string; couples: Record<string, string> };
async function pair(): Promise<Pair> {
  const x = (await seedMemberActor(w.b)) as MemberPerson;
  const y = (await seedMemberActor(w.b)) as MemberPerson;
  const [A, B] = x.memberId < y.memberId ? [x, y] : [y, x];
  await assignTrainer(w.b, A.memberId, w.trainerA.staffId);
  await assignTrainer(w.b, B.memberId, w.trainerA.staffId);
  const { coupleId } = await linkCouple(w.b, A.memberId, B.memberId);
  const couples = await seedCouplesPackage(w.b, A.memberId, B.memberId, { count: 3 });
  return { A, B, coupleId, couples };
}

async function http(method: string, path: string, actor: Actor, role: string, body?: Record<string, unknown>): Promise<Res> {
  const res = await pinned.app.request(`/api/v1/branches/${w.b.branchId}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${await tokenFor(actor)}`,
      'content-type': 'application/json',
      'x-acting-role': role,
      'idempotency-key': randomUUID(),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as Json };
}
const cancel = (actor: Actor, role: string, id: string, extra: Record<string, unknown> = {}, version = 1) =>
  http('POST', `/appointments/${id}/cancel`, actor, role, { expected_version: version, confirmed: true, reason: 'member is ill', ...extra });
const request = (reason = '  the member is injured  ') => ({ no_charge_request: { reason } });

function expectProblem(res: Res, status: number, code: string, field?: string): void {
  expect({ status: res.status, code: res.body['code'] }).toEqual({ status, code });
  if (field !== undefined) expect(res.body['field_errors']).toEqual([expect.objectContaining({ field })]);
}

const used = async (pkg: string): Promise<number> =>
  (await owner`select used::int as used from app.workout_packages where id = ${pkg}`)[0]!['used'] as number;
const apptRow = async (id: string) =>
  (await owner`select status, version::int as version, cancel_return_credit from app.appointments where id = ${id}`)[0]!;
const requestsOf = (appointmentId: string) =>
  owner`
    select kind, state, member_id::text as member_id, couple_id::text as couple_id, appointment_id::text as appointment_id,
           workout_kind, requested_by_staff_id::text as by_staff, requested_role, reason, decided_by_staff_id
    from app.credit_requests where appointment_id = ${appointmentId}`;
const auditOf = (requestId: string) =>
  owner`
    select subject_kind, action, actor_role, actor_staff_id::text as actor_staff_id, reason, before_redacted, after_redacted
    from app.audit_log where subject_id = ${requestId}`;
const ledgerKinds = async (appointmentId: string): Promise<string[]> =>
  (await owner`select entry_kind from app.credit_ledger where appointment_id = ${appointmentId} order by created_at, id`).map(
    (r) => r['entry_kind'] as string,
  );

// =============================================================================================================
describe('a trainer cancels a trainee session keeping the credit and asks for it back (D311)', () => {
  it('files one open request and one audit row; the workout stays used', async () => {
    const m = await newMember();
    const id = await session(m);
    const res = await cancel(w.trainerA, 'trainer', id, { return_credit: false, ...request() });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({ id, status: 'cancelled', credit: { source: 'package', returned: false } });
    expect(await used(m.pkgs[0]!)).toBe(1);
    expect(await ledgerKinds(id)).toEqual(['consume']);
    expect(await apptRow(id)).toMatchObject({ status: 'cancelled', version: 2, cancel_return_credit: false });

    const requests = await requestsOf(id);
    expect(requests).toEqual([
      {
        kind: 'no_charge_cancel', state: 'open', member_id: m.memberId, couple_id: null, appointment_id: id, workout_kind: null,
        by_staff: w.trainerA.staffId, requested_role: 'trainer', reason: 'the member is injured', decided_by_staff_id: null,
      },
    ]);
    const [req] = await owner`select id::text as id from app.credit_requests where appointment_id = ${id}`;
    const audit = await auditOf(req!['id'] as string);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      subject_kind: 'credit_request', action: 'credit_request_created', actor_role: 'trainer',
      actor_staff_id: w.trainerA.staffId, reason: 'the member is injured',
      before_redacted: null, after_redacted: { kind: 'no_charge_cancel', state: 'open', appointment_id: id, member_id: m.memberId },
    });
  });

  it('return_credit true is FORBIDDEN for a trainer, with or without a request, and nothing changes', async () => {
    const m = await newMember();
    const id = await session(m);
    expectProblem(await cancel(w.trainerA, 'trainer', id, { return_credit: true }), 403, 'FORBIDDEN');
    expectProblem(await cancel(w.trainerA, 'trainer', id, { return_credit: true, ...request() }), 403, 'FORBIDDEN');
    expect(await used(m.pkgs[0]!)).toBe(1);
    expect(await apptRow(id)).toMatchObject({ status: 'confirmed', version: 1 });
    expect(await requestsOf(id)).toHaveLength(0);
  });

  it('keeping the credit without asking writes no request', async () => {
    const m = await newMember();
    const id = await session(m);
    expect((await cancel(w.trainerA, 'trainer', id, { return_credit: false })).status).toBe(200);
    expect(await used(m.pkgs[0]!)).toBe(1);
    expect(await requestsOf(id)).toHaveLength(0);
  });

  it('a request needs return_credit false and a real reason; nothing is written when it is refused', async () => {
    const m = await newMember();
    const id = await session(m);
    expectProblem(await cancel(w.trainerA, 'trainer', id, { ...request() }), 400, 'INVALID_REQUEST', 'return_credit');
    expectProblem(await cancel(w.trainerA, 'trainer', id, { return_credit: false, ...request('   ') }), 400, 'INVALID_REQUEST');
    expectProblem(await cancel(w.trainerA, 'trainer', id, { return_credit: false, ...request('x'.repeat(501)) }), 400, 'INVALID_REQUEST');
    expectProblem(
      await cancel(w.trainerA, 'trainer', id, { return_credit: false, no_charge_request: { reason: 'x', extra: 1 } }),
      400,
      'INVALID_REQUEST',
    );
    expect(await apptRow(id)).toMatchObject({ status: 'confirmed', version: 1 });
    expect(await requestsOf(id)).toHaveLength(0);
  });

  it('a couples session: one request carrying the couple; both partners keep their used workouts', async () => {
    const p = await pair();
    const s = futureSlot();
    const booked = await http('POST', '/appointments', w.manager, 'manager', {
      member_id: p.A.memberId, provider_staff_id: w.trainerA.staffId, appointment_type_id: coupleType, starts_at: s.startsAt,
    });
    expect(booked.status, JSON.stringify(booked.body)).toBe(201);
    const id = booked.body['data']['id'] as string;
    const res = await cancel(w.trainerA, 'trainer', id, { return_credit: false, ...request('both are ill') });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await used(p.couples[p.A.memberId]!)).toBe(1);
    expect(await used(p.couples[p.B.memberId]!)).toBe(1);
    const requests = await requestsOf(id);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ kind: 'no_charge_cancel', state: 'open', member_id: p.A.memberId, couple_id: p.coupleId, reason: 'both are ill' });
    expect((await ledgerKinds(id)).sort()).toEqual(['consume', 'consume']);
  });

  it('an override-funded session: a request is INVALID_REQUEST and writes nothing; without it the override is reversed (D142)', async () => {
    const m = (await seedMemberActor(w.b)) as Seeded;
    await assignTrainer(w.b, m.memberId, w.trainerA.staffId);
    const id = await overrideSession(m);
    const refused = await cancel(w.trainerA, 'trainer', id, { return_credit: false, ...request() });
    expectProblem(refused, 400, 'INVALID_REQUEST', 'no_charge_request');
    expect(await apptRow(id)).toMatchObject({ status: 'confirmed', version: 1 });
    expect(await ledgerKinds(id)).toEqual(['override_consume']);
    expect(await requestsOf(id)).toHaveLength(0);

    const plain = await cancel(w.trainerA, 'trainer', id, { return_credit: false });
    expect(plain.status, JSON.stringify(plain.body)).toBe(200);
    expect(await ledgerKinds(id)).toEqual(['override_consume', 'override_return']);
    expect(await requestsOf(id)).toHaveLength(0);
  });
});

// =============================================================================================================
describe('who may send the request, and for what', () => {
  it('a manager (a decider) sending no_charge_request is INVALID_REQUEST, and returns the workout directly', async () => {
    const m = await newMember();
    const id = await session(m);
    const refused = await cancel(w.manager, 'manager', id, { return_credit: false, ...request() });
    expectProblem(refused, 400, 'INVALID_REQUEST', 'no_charge_request');
    expect(await apptRow(id)).toMatchObject({ status: 'confirmed', version: 1 });
    expect(await requestsOf(id)).toHaveLength(0);

    const direct = await cancel(w.manager, 'manager', id, { return_credit: true });
    expect(direct.status, JSON.stringify(direct.body)).toBe(200);
    expect(await used(m.pkgs[0]!)).toBe(0);
    expect(await ledgerKinds(id)).toEqual(['consume', 'return']);
    expect(await requestsOf(id)).toHaveLength(0);
  });

  it('a counselling meeting and a consultant meeting take no request (D312); a receptionist still returns counselling', async () => {
    // counselling: funded by a counselling package, booked by the receptionist
    const m = (await seedMemberActor(w.b)) as MemberPerson;
    await assignTrainer(w.b, m.memberId, w.trainerA.staffId);
    const pkg = await seedPackage(w.b, m.memberId, { count: 3, kind: 'counselling' });
    await assignConsultant(w.b, m.memberId, w.consultant.staffId);
    const booked = await http('POST', '/appointments', w.receptionist, 'receptionist', {
      member_id: m.memberId, provider_staff_id: w.consultant.staffId, appointment_type_id: w.typeC, starts_at: at('2027-01-06', '09:00'),
    });
    expect(booked.status, JSON.stringify(booked.body)).toBe(201);
    const meeting = booked.body['data']['id'] as string;
    expect(await used(pkg)).toBe(1);
    const refused = await cancel(w.consultant, 'consultant', meeting, { return_credit: false, ...request() });
    expectProblem(refused, 400, 'INVALID_REQUEST', 'no_charge_request');
    expect(await apptRow(meeting)).toMatchObject({ status: 'confirmed', version: 1 });
    const returned = await cancel(w.receptionist, 'receptionist', meeting, { return_credit: true });
    expect(returned.status, JSON.stringify(returned.body)).toBe(200);
    expect(await used(pkg)).toBe(0);
    expect(await requestsOf(meeting)).toHaveLength(0);

    // a meeting that used no session (legacy): no credit fields at all, and no request either
    const legacyMember = (await seedMemberActor(w.b)) as MemberPerson;
    const legacy = await bookConsultantMeeting(owner, w.b, {
      memberId: legacyMember.memberId, staffId: w.consultant.staffId, profileId: w.profC, typeId: w.typeC, periodId: w.perC1,
      startsAt: at('2027-01-06', '11:00'), minutes: 30, accountId: w.consultant.accountId,
    });
    expectProblem(await cancel(w.consultant, 'consultant', legacy, request()), 400, 'INVALID_REQUEST', 'no_charge_request');
    expect(await requestsOf(legacy)).toHaveLength(0);
  });
});

// =============================================================================================================
describe('a series stopped with booked_future cancel (D191, D311)', () => {
  const SUNDAYS = ['2027-01-03', '2027-01-10', '2027-01-17', '2027-01-24'];
  type World = {
    b: Branch;
    trainer: Person;
    manager: Person;
    profileId: string;
    typeId: string;
    memberId: string;
    packageId: string;
  };
  async function newWorld(): Promise<World> {
    const b = await seedBranch();
    await seedRegularHours(b);
    const trainer = (await seedStaffActor(b, 'trainer', { write: true })) as Person;
    const manager = (await seedStaffActor(b, 'manager', { write: true })) as Person;
    const profileId = await addProfile(b, trainer.staffId, 'trainer');
    const typeId = await seedType(b, 'trainer_session', 60);
    const { memberId } = await seedMember(b);
    await assignTrainer(b, memberId, trainer.staffId);
    const packageId = await seedPackage(b, memberId, { count: 10 });
    await addTemplate(b, profileId, 'weekly', [[1, '08:00', '21:00']]);
    for (const sunday of SUNDAYS) await seedPeriod(b, profileId, sunday);
    return { b, trainer, manager, profileId, typeId, memberId, packageId };
  }
  async function send(x: World, actor: Actor, role: string, path: string, body: Record<string, unknown>, method: 'POST' | 'PUT' = 'POST'): Promise<Res> {
    const res = await live.app.request(`/api/v1/branches/${x.b.branchId}/providers/${x.profileId}/standing-series${path}`, {
      method,
      headers: {
        authorization: `Bearer ${await tokenFor(actor)}`,
        'x-acting-role': role,
        'content-type': 'application/json',
        'idempotency-key': randomUUID(),
      },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as Json };
  }
  async function started(x: World): Promise<{ seriesId: string; ids: string[] }> {
    const created = await send(x, x.trainer, 'trainer', '', {
      member_id: x.memberId, appointment_type_id: x.typeId, slots: [{ weekday: 1, local_time: '19:00' }],
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const seriesId = created.body['data']['series']['id'] as string;
    const ids = (await owner`select id::text as id from app.appointments where standing_series_id = ${seriesId} and status = 'confirmed' order by starts_at`).map(
      (r) => r['id'] as string,
    );
    expect(ids).toHaveLength(4);
    return { seriesId, ids };
  }
  const usedOf = async (x: World): Promise<number> => used(x.packageId);
  const requestsFor = (ids: string[]) =>
    owner`select appointment_id::text as appointment_id, state, reason, requested_role from app.credit_requests where appointment_id = any(${ids}::uuid[])`;

  it('the own trainer keeps every workout and files one request per cancelled occurrence', async () => {
    const x = await newWorld();
    const { seriesId, ids } = await started(x);
    expect(await usedOf(x)).toBe(4);
    const stopped = await send(x, x.trainer, 'trainer', `/${seriesId}/stop`, { expected_version: 1, booked_future: 'cancel', reason: ' the member moved away ' });
    expect(stopped.status, JSON.stringify(stopped.body)).toBe(200);
    expect([...(stopped.body['data']['cancelled'] as string[])].sort()).toEqual([...ids].sort());
    expect(await usedOf(x)).toBe(4); // nothing came back
    const rows = await owner`select status, cancel_return_credit from app.appointments where id = any(${ids}::uuid[])`;
    expect(rows.every((r) => r['status'] === 'cancelled' && r['cancel_return_credit'] === false)).toBe(true);
    const requests = await requestsFor(ids);
    expect(requests).toHaveLength(4);
    expect(new Set(requests.map((r) => r['appointment_id']))).toEqual(new Set(ids));
    for (const r of requests) expect(r).toMatchObject({ state: 'open', reason: 'the member moved away', requested_role: 'trainer' });
    const audits = await owner`
      select count(*)::int as n from app.audit_log where action = 'credit_request_created' and organization_id = ${x.b.orgId}`;
    expect(audits[0]!['n']).toBe(4);
  }, 60_000);

  it('without a reason it is INVALID_REQUEST on reason and nothing is cancelled', async () => {
    const x = await newWorld();
    const { seriesId, ids } = await started(x);
    for (const reason of [undefined, '   ']) {
      const stopped = await send(x, x.trainer, 'trainer', `/${seriesId}/stop`, {
        expected_version: 1, booked_future: 'cancel', ...(reason === undefined ? {} : { reason }),
      });
      expectProblem(stopped, 400, 'INVALID_REQUEST', 'reason');
    }
    expect(await usedOf(x)).toBe(4);
    expect(await requestsFor(ids)).toHaveLength(0);
    const [row] = await owner`select version::int as version from app.standing_series where id = ${seriesId}`;
    expect(row!['version']).toBe(1);
  }, 60_000);

  it('a requester saving a series with booked_future cancel needs a reason, then files one request per cancelled occurrence', async () => {
    const x = await newWorld();
    const { seriesId, ids } = await started(x);
    const change = (extra: Record<string, unknown>) =>
      send(x, x.trainer, 'trainer', `/${seriesId}`, { expected_version: 1, slots: [{ weekday: 1, local_time: '20:00' }], booked_future: 'cancel', ...extra }, 'PUT');
    for (const extra of [{}, { reason: '   ' }]) expectProblem(await change(extra), 400, 'INVALID_REQUEST', 'reason');
    expect(await usedOf(x)).toBe(4);
    expect(await requestsFor(ids)).toHaveLength(0);
    const [before] = await owner`select version::int as version from app.standing_series where id = ${seriesId}`;
    expect(before!['version']).toBe(1);
    const saved = await change({ reason: ' the member changed day ' });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect([...(saved.body['data']['cancelled'] as string[])].sort()).toEqual([...ids].sort());
    const rows = await owner`select status, cancel_return_credit from app.appointments where id = any(${ids}::uuid[])`;
    expect(rows.every((r) => r['status'] === 'cancelled' && r['cancel_return_credit'] === false)).toBe(true);
    const returns = await owner`select count(*)::int as n from app.credit_ledger where appointment_id = any(${ids}::uuid[]) and entry_kind = 'return'`;
    expect(returns[0]!['n']).toBe(0); // the cancelled four stay used
    const requests = await requestsFor(ids);
    expect(requests).toHaveLength(4);
    for (const r of requests) expect(r).toMatchObject({ state: 'open', reason: 'the member changed day', requested_role: 'trainer' });
  }, 60_000);

  it("a manager's stop still returns the workouts and opens no request", async () => {
    const x = await newWorld();
    const { seriesId, ids } = await started(x);
    const stopped = await send(x, x.manager, 'manager', `/${seriesId}/stop`, { expected_version: 1, booked_future: 'cancel', reason: 'trainer asked by phone' });
    expect(stopped.status, JSON.stringify(stopped.body)).toBe(200);
    expect(await usedOf(x)).toBe(0);
    expect(await requestsFor(ids)).toHaveLength(0);
    const returns = await owner`select count(*)::int as n from app.credit_ledger where appointment_id = any(${ids}::uuid[]) and entry_kind = 'return'`;
    expect(returns[0]!['n']).toBe(4);
  }, 60_000);
});
