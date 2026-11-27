import { randomUUID } from 'node:crypto';
import { Temporal } from 'temporal-polyfill';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  bookConsultantMeeting,
  linkCouple,
  seedCouplesPackage,
  seedMemberActor,
  seedOperation,
  seedPackage,
  seedPeriod,
  seedType,
  type Actor,
} from '../../../tests/integration/db/support/fixtures.js';
import { addWindow, assignTrainer, at, seedBookingWorld, type BookingWorld, type MemberPerson } from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';

// Plan 15, Task 6: move, duration, hand-off and cancel of a couples session over HTTP against the real database.
// Time is pinned to Sunday 2027-01-03 08:00 local; while `lateIso` is set, the clock read made from move.ts or cancel.ts
// after the locks returns it instead (a session that starts while the command waits). Every test builds its own couple;
// sessions are booked through the API (Task 5) by a manager.

let nowIso = '2027-01-03T06:00:00Z';
let lateIso: string | null = null;
const { app, db } = testApp({
  now: () => new Date(lateIso !== null && /(move|cancel)\.ts/.test(new Error().stack ?? '') ? lateIso : nowIso),
});
let w: BookingWorld;
let coupleType: string;
let futurePeriod = '';
const futureWindows: string[] = [];

beforeAll(async () => {
  w = await seedBookingWorld();
  coupleType = await seedType(w.b, 'couples_session', 60);
  futurePeriod = await seedPeriod(w.b, w.profA, '2027-01-17', { state: 'published_locked' });
  for (const d of [18, 19, 20, 21]) {
    futureWindows.push(await addWindow(w.b, futurePeriod, w.trainerA.staffId, at(`2027-01-${d}`, '08:00'), at(`2027-01-${d}`, '20:00')));
  }
  // move targets: Wed/Thu of the current published period, for trainer A and (hand-off) trainer B
  await addWindow(w.b, w.perA1, w.trainerA.staffId, at('2027-01-06', '08:00'), at('2027-01-06', '20:00'));
  await addWindow(w.b, w.perA1, w.trainerA.staffId, at('2027-01-07', '08:00'), at('2027-01-07', '20:00'));
  await addWindow(w.b, w.perB1, w.trainerB.staffId, at('2027-01-06', '08:00'), at('2027-01-06', '20:00'));
}, 120_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };
const hh = (h: number): string => `${String(h).padStart(2, '0')}:00`;

// ----------------------------------------------------------------------------------------------------- fixtures

let originCounter = 0;
/** A fresh hour of trainer A in the extra published period (Mon-Thu 2027-01-18..21, 08:00-19:00). */
function origin(): string {
  const i = originCounter++;
  return at(`2027-01-${18 + Math.floor(i / 11)}`, hh(8 + (i % 11)));
}
let targetCounter = 0;
/** A fresh hour of trainer A on Wed/Thu 2027-01-06/07. */
function target(): string {
  const i = targetCounter++;
  return at(`2027-01-0${6 + Math.floor(i / 12)}`, hh(8 + (i % 12)));
}
let targetBCounter = 0;
const targetB = (): string => at('2027-01-06', hh(8 + targetBCounter++));

type Pair = {
  /** The smaller member id: the stored member_id. */
  A: MemberPerson;
  B: MemberPerson;
  coupleId: string;
  couples: Record<string, string>;
  personalA: string;
  personalB: string;
};

async function pair(opts: { count?: number; expiresOn?: string } = {}): Promise<Pair> {
  const x = (await seedMemberActor(w.b)) as MemberPerson;
  const y = (await seedMemberActor(w.b)) as MemberPerson;
  const [A, B] = x.memberId < y.memberId ? [x, y] : [y, x];
  await assignTrainer(w.b, A.memberId, w.trainerA.staffId);
  await assignTrainer(w.b, B.memberId, w.trainerA.staffId);
  const { coupleId } = await linkCouple(w.b, A.memberId, B.memberId);
  const couples = await seedCouplesPackage(w.b, A.memberId, B.memberId, {
    count: opts.count ?? 3,
    ...(opts.expiresOn === undefined ? {} : { expiresOn: opts.expiresOn }),
  });
  const personalA = await seedPackage(w.b, A.memberId, { count: 3 });
  const personalB = await seedPackage(w.b, B.memberId, { count: 3 });
  return { A, B, coupleId, couples, personalA, personalB };
}

async function http(method: string, path: string, actor: Actor, role: string, body?: Record<string, unknown>): Promise<Res> {
  const res = await app.request(`/api/v1/branches/${w.b.branchId}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${await tokenFor(actor)}`,
      'content-type': 'application/json',
      'x-acting-role': role,
      'idempotency-key': randomUUID(),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = (await res.json()) as Json;
  expect(JSON.stringify(json)).not.toContain(w.b.orgId);
  return { status: res.status, body: json };
}

/** Books a couples session through the API as a manager. */
async function book(p: Pair, startsAt: string = origin(), extra: Record<string, unknown> = {}): Promise<string> {
  const res = await http('POST', '/appointments', w.manager, 'manager', {
    member_id: p.A.memberId,
    provider_staff_id: w.trainerA.staffId,
    appointment_type_id: coupleType,
    starts_at: startsAt,
    ...extra,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body['data']['id'] as string;
}
/** A trainer-A session for a plain member at `startsAt`, to occupy the provider. */
async function occupy(startsAt: string): Promise<void> {
  const m = (await seedMemberActor(w.b)) as MemberPerson;
  await assignTrainer(w.b, m.memberId, w.trainerA.staffId);
  await seedPackage(w.b, m.memberId, { count: 2 });
  const res = await http('POST', '/appointments', w.manager, 'manager', {
    member_id: m.memberId,
    provider_staff_id: w.trainerA.staffId,
    appointment_type_id: w.typeT,
    starts_at: startsAt,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
}
/** A consultant meeting of `memberId` at `startsAt` (30 minutes). */
const meetingOf = (memberId: string, startsAt: string): Promise<string> =>
  bookConsultantMeeting(owner, w.b, {
    memberId, staffId: w.consultant.staffId, profileId: w.profC, typeId: w.typeC, periodId: w.perC1,
    startsAt, minutes: 30, accountId: w.consultant.accountId,
  });

const move = (actor: Actor, role: string, id: string, body: Record<string, unknown>) =>
  http('POST', `/appointments/${id}/move`, actor, role, body);
const duration = (actor: Actor, role: string, id: string, body: Record<string, unknown>) =>
  http('PATCH', `/appointments/${id}/duration`, actor, role, body);
const cancel = (actor: Actor, role: string, id: string, body: Record<string, unknown>) =>
  http('POST', `/appointments/${id}/cancel`, actor, role, body);
const mv = (version: number, startsAt: string, extra: Record<string, unknown> = {}) => ({
  starts_at: startsAt,
  expected_version: version,
  confirmed: false,
  reason: 'rescheduled',
  ...extra,
});
const cb = (version: number, extra: Record<string, unknown> = {}) => ({
  expected_version: version,
  confirmed: true,
  reason: 'both ill',
  ...extra,
});
function expectProblem(res: Res, status: number, code: string): void {
  expect({ status: res.status, code: res.body['code'] }).toEqual({ status, code });
}

const used = async (pkg: string): Promise<number> =>
  (await owner`select used::int as used from app.workout_packages where id = ${pkg}`)[0]!['used'] as number;

async function row(id: string) {
  const [r] = await owner`
    select provider_staff_id::text as provider, version::int as version, status, cancel_return_credit,
           availability_period_id::text as period
    from app.appointments where id = ${id}`;
  return r as { provider: string; version: number; status: string; cancel_return_credit: boolean | null; period: string };
}
async function ledger(id: string) {
  return owner`
    select member_id::text as member_id, entry_kind, delta::int as delta, package_id::text as package_id,
           override_id::text as override_id, reverses_entry_id::text as reverses
    from app.credit_ledger where appointment_id = ${id} order by entry_kind, member_id`;
}
const ofKind = (rows: Awaited<ReturnType<typeof ledger>>, kind: string) => rows.filter((r) => r['entry_kind'] === kind);
async function events(id: string, kinds: string[]) {
  return owner`
    select event_kind, appointment_version::int as version, after_redacted
    from app.appointment_events where appointment_id = ${id} and event_kind = any(${kinds}) order by appointment_version`;
}
async function outbox(id: string, kind: string) {
  return owner`
    select event_kind, aggregate_version::int as version, payload
    from app.outbox_events where aggregate_id = ${id} and event_kind = ${kind} order by aggregate_version`;
}
async function audit(id: string) {
  return owner`select action, actor_role from app.audit_log where subject_id = ${id}`;
}

/**
 * A pair whose B has no couples workout left: one past couples session where B paid its only workout and A got a
 * manager override, so a manager books the next session with an override for B only (A has a workout in its package).
 */
let pastCounter = 0;
async function overridePair(opts: { expiresOn?: string } = {}): Promise<Pair> {
  const p = await pair({ count: 1, ...opts });
  const n = pastCounter++;
  const startsAt = `2026-12-28T${String(13 + n).padStart(2, '0')}:00:00+02:00`;
  const endsAt = `2026-12-28T${String(14 + n).padStart(2, '0')}:00:00+02:00`;
  const windowId = await addWindow(w.b, w.perA0, w.trainerA.staffId, startsAt, endsAt);
  const op = await seedOperation(w.b);
  await owner.begin(async (tx) => {
    await tx`select set_config('app.org_id', ${w.b.orgId}, true), set_config('app.branch_id', ${w.b.branchId}, true)`;
    const id = randomUUID();
    await tx`
      insert into app.appointments
        (id, organization_id, branch_id, member_id, partner_member_id, couple_id, provider_staff_id,
         provider_profile_id, appointment_type_id, kind, starts_at, ends_at, availability_period_id,
         availability_window_id, type_name_he_snapshot, type_name_en_snapshot, color_snapshot, duration_minutes,
         created_by_account_id, created_by_staff_id, created_by_role)
      select ${id}, ${w.b.orgId}, ${w.b.branchId}, ${p.A.memberId}, ${p.B.memberId}, ${p.coupleId},
             ${w.trainerA.staffId}, ${w.profA}, t.id, t.kind, ${startsAt}::timestamptz,
             ${endsAt}::timestamptz, ${w.perA0}, ${windowId}::uuid, t.name_he, t.name_en, t.color, 60,
             ${w.trainerA.accountId}, ${w.trainerA.staffId}, 'trainer'
      from app.appointment_types t where t.id = ${coupleType}`;
    await tx`update app.workout_packages set used = used + 1 where id = ${p.couples[p.B.memberId]!}`;
    await tx`
      insert into app.credit_ledger
        (organization_id, branch_id, member_id, package_id, appointment_id, entry_kind, delta, reason,
         actor_user_id, actor_staff_id, actor_role, operation_id)
      values (${w.b.orgId}, ${w.b.branchId}, ${p.B.memberId}, ${p.couples[p.B.memberId]!}, ${id}, 'consume', -1,
              'booking', ${w.trainerA.accountId}, ${w.trainerA.staffId}, 'trainer', ${op})`;
    const overrideId = randomUUID();
    await tx`
      insert into app.credit_overrides (id, organization_id, branch_id, member_id, appointment_id, manager_staff_id, reason)
      values (${overrideId}, ${w.b.orgId}, ${w.b.branchId}, ${p.A.memberId}, ${id}, ${w.manager.staffId}, 'seed')`;
    await tx`
      insert into app.credit_ledger
        (organization_id, branch_id, member_id, override_id, appointment_id, entry_kind, delta, reason,
         actor_staff_id, actor_role, operation_id)
      values (${w.b.orgId}, ${w.b.branchId}, ${p.A.memberId}, ${overrideId}, ${id}, 'override_consume', -1,
              'booking_credit_override', ${w.manager.staffId}, 'manager', ${op})`;
  });
  return p;
}

/**
 * A future couples session of an overridePair as the API no longer creates it (D303): A funded by their couples
 * package, B by a manager override. Seeded as the db owner, in a published window of trainer A.
 */
async function overrideBooking(p: Pair): Promise<string> {
  const startsAt = origin();
  const windowId = futureWindows[Number(startsAt.slice(8, 10)) - 18]!;
  const op = await seedOperation(w.b);
  return (await owner.begin(async (tx) => {
    const id = randomUUID();
    await tx`
      insert into app.appointments
        (id, organization_id, branch_id, member_id, partner_member_id, couple_id, provider_staff_id,
         provider_profile_id, appointment_type_id, kind, starts_at, ends_at, availability_period_id,
         availability_window_id, type_name_he_snapshot, type_name_en_snapshot, color_snapshot, duration_minutes,
         created_by_account_id, created_by_staff_id, created_by_role)
      select ${id}, ${w.b.orgId}, ${w.b.branchId}, ${p.A.memberId}, ${p.B.memberId}, ${p.coupleId},
             ${w.trainerA.staffId}, ${w.profA}, t.id, t.kind, ${startsAt}::timestamptz,
             ${startsAt}::timestamptz + interval '60 minutes', ${futurePeriod}, ${windowId}::uuid, t.name_he, t.name_en,
             t.color, 60, ${w.manager.accountId}, ${w.manager.staffId}, 'manager'
      from app.appointment_types t where t.id = ${coupleType}`;
    await tx`update app.workout_packages set used = used + 1 where id = ${p.couples[p.A.memberId]!}`;
    await tx`
      insert into app.credit_ledger
        (organization_id, branch_id, member_id, package_id, appointment_id, entry_kind, delta, reason,
         actor_user_id, actor_staff_id, actor_role, operation_id)
      values (${w.b.orgId}, ${w.b.branchId}, ${p.A.memberId}, ${p.couples[p.A.memberId]!}, ${id}, 'consume', -1,
              'booking', ${w.manager.accountId}, ${w.manager.staffId}, 'manager', ${op})`;
    const overrideId = randomUUID();
    await tx`
      insert into app.credit_overrides (id, organization_id, branch_id, member_id, appointment_id, manager_staff_id, reason)
      values (${overrideId}, ${w.b.orgId}, ${w.b.branchId}, ${p.B.memberId}, ${id}, ${w.manager.staffId}, 'seed')`;
    await tx`
      insert into app.credit_ledger
        (organization_id, branch_id, member_id, override_id, appointment_id, entry_kind, delta, reason,
         actor_staff_id, actor_role, operation_id)
      values (${w.b.orgId}, ${w.b.branchId}, ${p.B.memberId}, ${overrideId}, ${id}, 'override_consume', -1,
              'booking_credit_override', ${w.manager.staffId}, 'manager', ${op})`;
    return id;
  })) as string;
}

// =============================================================================================================
describe('couples session: move, duration and hand-off', () => {
  it('a staff move writes one event and one outbox row for the couple, and keeps both debits', async () => {
    const p = await pair();
    const id = await book(p);
    for (const [actor, role] of [[w.trainerA, 'trainer'], [w.manager, 'manager']] as const) {
      const v = (await row(id)).version;
      const res = await move(actor, role, id, mv(v, target()));
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body['data']).toMatchObject({ couple_id: p.coupleId, partner_member_id: p.B.memberId, version: v + 1 });
    }
    expect((await row(id)).version).toBe(3);
    expect(await events(id, ['moved'])).toHaveLength(2);
    const ob = await outbox(id, 'appointment.moved');
    expect(ob).toHaveLength(2);
    expect(ob[0]!['payload']).toMatchObject({ appointment_id: id, member_id: p.A.memberId, partner_member_id: p.B.memberId });
    expect((await ledger(id)).map((r) => r['entry_kind'])).toEqual(['consume', 'consume']);
    expect(await used(p.couples[p.A.memberId]!)).toBe(1);
    expect(await used(p.couples[p.B.memberId]!)).toBe(1);
  });

  it("a move onto the partner's other appointment needs one confirmation covering the couple", async () => {
    const p = await pair();
    const id = await book(p);
    const x = target();
    const y = target();
    // only B holds meetings at the targets; A is free
    const confX = await meetingOf(p.B.memberId, x);
    const confY = await meetingOf(p.B.memberId, y);
    const first = await move(w.trainerA, 'trainer', id, mv(1, x));
    expectProblem(first, 409, 'MEMBER_OVERLAP_CONFIRMATION_REQUIRED');
    expect(first.body['conflicts'].map((c: Json) => c['appointment_id'])).toEqual([confX]);
    const token = first.body['overlap_confirmation'] as string;
    expect((await row(id)).version).toBe(1);
    // the token belongs to its target
    const other = await move(w.trainerA, 'trainer', id, mv(1, y, { overlap_confirmation: token }));
    expectProblem(other, 409, 'MEMBER_OVERLAP_CONFIRMATION_REQUIRED');
    expect(other.body['conflicts'].map((c: Json) => c['appointment_id'])).toEqual([confY]);
    const ok = await move(w.trainerA, 'trainer', id, mv(1, x, { overlap_confirmation: token }));
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect((await row(id)).version).toBe(2);
  });

  it('a move onto another booking of the provider is SLOT_UNAVAILABLE and changes nothing', async () => {
    const p = await pair();
    const id = await book(p);
    const to = target();
    await occupy(to);
    expectProblem(await move(w.trainerA, 'trainer', id, mv(1, to)), 409, 'SLOT_UNAVAILABLE');
    expect(await row(id)).toMatchObject({ version: 1, status: 'confirmed' });
    expect(await events(id, ['moved'])).toHaveLength(0);
    expect(await outbox(id, 'appointment.moved')).toHaveLength(0);
  });

  it('a duration change works for the couple', async () => {
    const p = await pair();
    const id = await book(p);
    const res = await duration(w.trainerA, 'trainer', id, {
      duration_minutes: 30, expected_version: 1, confirmed: true, reason: 'shorter',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({ duration_minutes: 30, partner_member_id: p.B.memberId });
    expect((await outbox(id, 'appointment.duration_changed'))[0]!['payload']).toMatchObject({ partner_member_id: p.B.memberId });
  });

  it('either partner moving or cancelling is FORBIDDEN (D104) and a receptionist finds nothing; nothing changes', async () => {
    const p = await pair();
    const id = await book(p);
    for (const m of [p.A, p.B]) {
      expectProblem(await move(m, 'member', id, mv(1, target())), 403, 'FORBIDDEN');
      expectProblem(await cancel(m, 'member', id, cb(1)), 403, 'FORBIDDEN');
    }
    // a receptionist does not even see a couples session
    expectProblem(await cancel(w.receptionist, 'receptionist', id, cb(1)), 404, 'NOT_FOUND');
    expect(await row(id)).toMatchObject({ version: 1, status: 'confirmed' });
    expect(await used(p.couples[p.A.memberId]!)).toBe(1);
  });

  it('an inactive partner, or a move past the package expiry, does not block a move and both debits stay (D135, D148)', async () => {
    // the session starts on the package's last valid day and moves to a day after it
    const p = await pair({ expiresOn: '2027-01-18' });
    const id = await book(p, at('2027-01-18', '19:00'));
    await owner`update app.member_records set active = false where id = ${p.B.memberId}`;
    const res = await move(w.trainerA, 'trainer', id, mv(1, at('2027-01-21', '19:00')));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await used(p.couples[p.A.memberId]!)).toBe(1);
    expect(await used(p.couples[p.B.memberId]!)).toBe(1);
    expect(await ledger(id)).toHaveLength(2);
  });

  it('a hand-off to trainer T2 moves the session and leaves both assignments alone (D136)', async () => {
    const p = await pair();
    const id = await book(p);
    const res = await move(w.trainerA, 'trainer', id, mv(1, targetB(), { provider_staff_id: w.trainerB.staffId, confirmed: true }));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']['provider']).toMatchObject({ staff_id: w.trainerB.staffId });
    expect(await row(id)).toMatchObject({ provider: w.trainerB.staffId, version: 2, period: w.perB1 });
    const assignments = await owner`
      select member_id::text as m, trainer_staff_id::text as t from app.trainer_assignments
      where member_id in (${p.A.memberId}, ${p.B.memberId}) and valid_until is null order by m`;
    expect(assignments).toHaveLength(2);
    for (const a of assignments) expect(a['t']).toBe(w.trainerA.staffId);
    expect(ofKind(await ledger(id), 'consume')).toHaveLength(2);
    expect((await outbox(id, 'appointment.moved'))[0]!['payload']).toMatchObject({
      partner_member_id: p.B.memberId,
      hand_off: { from_provider_staff_id: w.trainerA.staffId, to_provider_staff_id: w.trainerB.staffId },
    });
    // a manager can hand it back to trainer A in a published window of theirs
    const back = await move(w.manager, 'manager', id, mv(2, target(), { provider_staff_id: w.trainerA.staffId, confirmed: true }));
    expect(back.status, JSON.stringify(back.body)).toBe(200);
  });
});

// =============================================================================================================
describe('couples session: cancel', () => {
  it("return_credit true returns each partner's workout to its own package", async () => {
    const p = await pair();
    const id = await book(p);
    const res = await cancel(w.manager, 'manager', id, cb(1, { return_credit: true }));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({
      status: 'cancelled',
      credit: { source: 'package', package_id: p.couples[p.A.memberId], returned: true },
      partner_credit: { source: 'package', package_id: p.couples[p.B.memberId], returned: true },
    });
    expect(await used(p.couples[p.A.memberId]!)).toBe(0);
    expect(await used(p.couples[p.B.memberId]!)).toBe(0);
    expect(await used(p.personalA)).toBe(0);
    const l = await ledger(id);
    const returns = ofKind(l, 'return');
    expect(returns).toHaveLength(2);
    for (const r of returns) {
      expect(r).toMatchObject({ delta: 1, package_id: p.couples[r['member_id'] as string] });
      const consume = ofKind(l, 'consume').find((c) => c['member_id'] === r['member_id'])!;
      expect(r['reverses']).not.toBeNull();
      expect(consume['package_id']).toBe(r['package_id']);
    }
    expect(await row(id)).toMatchObject({ status: 'cancelled', cancel_return_credit: true, version: 2 });
    const ev = await events(id, ['cancelled']);
    expect(ev).toHaveLength(1);
    expect(ev[0]!['after_redacted']).toMatchObject({ cancel_return_credit: true, credit: 'returned', partner_credit: 'returned' });
    expect((await outbox(id, 'appointment.cancelled'))[0]!['payload']).toMatchObject({
      appointment_id: id, member_id: p.A.memberId, partner_member_id: p.B.memberId,
    });
  });

  it('return_credit false keeps both debits', async () => {
    const p = await pair();
    const id = await book(p);
    const res = await cancel(w.manager, 'manager', id, cb(1, { return_credit: false }));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({ credit: { returned: false }, partner_credit: { returned: false } });
    expect(await used(p.couples[p.A.memberId]!)).toBe(1);
    expect(await used(p.couples[p.B.memberId]!)).toBe(1);
    expect(ofKind(await ledger(id), 'return')).toHaveLength(0);
    expect(await row(id)).toMatchObject({ cancel_return_credit: false });
    expect((await events(id, ['cancelled']))[0]!['after_redacted']).toMatchObject({ credit: 'kept', partner_credit: 'kept' });
  });

  it('requires return_credit, as for a trainer session', async () => {
    const p = await pair();
    const id = await book(p);
    expectProblem(await cancel(w.trainerA, 'trainer', id, cb(1)), 400, 'INVALID_REQUEST');
    expect(await row(id)).toMatchObject({ status: 'confirmed' });
  });

  // The packages expired after the session started (expiry is inclusive for the start date), so only a manager cancels (D141).
  const lateCancel = async (id: string, returnCredit: boolean): Promise<Res> => {
    nowIso = '2027-01-25T10:00:00Z';
    try {
      return await cancel(w.manager, 'manager', id, cb(1, { return_credit: returnCredit }));
    } finally {
      nowIso = '2027-01-03T06:00:00Z';
    }
  };

  it("Review Focus 3: the packages have expired since; A's workout still returns to A's package and B's to B's", async () => {
    const p = await pair({ expiresOn: '2027-01-19' });
    const id = await book(p, at('2027-01-19', '19:00'));
    const res = await lateCancel(id, true);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({
      credit: { package_id: p.couples[p.A.memberId], package_expired_now: true, returned: true },
      partner_credit: { package_id: p.couples[p.B.memberId], package_expired_now: true, returned: true },
    });
    expect(await used(p.couples[p.A.memberId]!)).toBe(0);
    expect(await used(p.couples[p.B.memberId]!)).toBe(0);
    expect(ofKind(await ledger(id), 'return').map((r) => [r['member_id'], r['package_id']]).sort()).toEqual(
      [[p.A.memberId, p.couples[p.A.memberId]], [p.B.memberId, p.couples[p.B.memberId]]].sort(),
    );
  });

  it("Review Focus 3: two couples packages each; only A's funding package has expired, and each return goes to its own source package", async () => {
    // purchase 1: one workout each, expiring 2027-01-19; B already paid its workout (a past session), so B's next one comes
    // from purchase 2 (not expired by the cancel) while A's comes from purchase 1
    const p = await overridePair({ expiresOn: '2027-01-19' });
    const other = await seedCouplesPackage(w.b, p.A.memberId, p.B.memberId, { count: 3, expiresOn: '2027-12-31' }); // purchase 2
    const id = await book(p, at('2027-01-19', '19:00'));
    expect(ofKind(await ledger(id), 'consume').map((r) => [r['member_id'], r['package_id']]).sort()).toEqual(
      [[p.A.memberId, p.couples[p.A.memberId]], [p.B.memberId, other[p.B.memberId]]].sort(),
    );
    const res = await lateCancel(id, true);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({
      credit: { package_id: p.couples[p.A.memberId], package_expired_now: true, returned: true },
      partner_credit: { package_id: other[p.B.memberId], package_expired_now: false, returned: true },
    });
    expect(await used(p.couples[p.A.memberId]!)).toBe(0); // A's source package, expired, got the workout back
    expect(await used(other[p.A.memberId]!)).toBe(0); // not A's other package
    expect(await used(other[p.B.memberId]!)).toBe(0); // B's source package
    expect(await used(p.couples[p.B.memberId]!)).toBe(1); // B's exhausted package is untouched
    expect(ofKind(await ledger(id), 'return').map((r) => [r['member_id'], r['package_id']]).sort()).toEqual(
      [[p.A.memberId, p.couples[p.A.memberId]], [p.B.memberId, other[p.B.memberId]]].sort(),
    );
  });

  it('Review Focus 3: with return_credit false neither returns, expired package or not', async () => {
    const p = await pair({ expiresOn: '2027-01-20' });
    const id = await book(p, at('2027-01-20', '19:00'));
    const res = await lateCancel(id, false);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await used(p.couples[p.A.memberId]!)).toBe(1);
    expect(await used(p.couples[p.B.memberId]!)).toBe(1);
    expect(ofKind(await ledger(id), 'return')).toHaveLength(0);
  });

  it('B was override-funded: the override is reversed with no workout added, and A follows return_credit true', async () => {
    const p = await overridePair();
    const id = await overrideBooking(p);
    const res = await cancel(w.manager, 'manager', id, cb(1, { return_credit: true }));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({
      credit: { source: 'package', returned: true },
      partner_credit: { source: 'manager_override', returned: true },
    });
    const l = await ledger(id);
    expect(ofKind(l, 'return').map((r) => r['member_id'])).toEqual([p.A.memberId]);
    expect(ofKind(l, 'override_return').map((r) => r['member_id'])).toEqual([p.B.memberId]);
    expect(await used(p.couples[p.A.memberId]!)).toBe(0);
    expect(await used(p.couples[p.B.memberId]!)).toBe(1); // B's package is untouched: no workout was added
    expect((await events(id, ['cancelled']))[0]!['after_redacted']).toMatchObject({
      credit: 'returned', partner_credit: 'override_reversed',
    });
  });

  it("B was override-funded and return_credit is false: B's override is still reversed, A keeps the debit (D142)", async () => {
    const p = await overridePair();
    const id = await overrideBooking(p);
    const res = await cancel(w.trainerA, 'trainer', id, cb(1, { return_credit: false }));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const l = await ledger(id);
    expect(ofKind(l, 'return')).toHaveLength(0);
    expect(ofKind(l, 'override_return').map((r) => r['member_id'])).toEqual([p.B.memberId]);
    expect(await used(p.couples[p.A.memberId]!)).toBe(1);
    expect(await used(p.couples[p.B.memberId]!)).toBe(1);
    expect(await row(id)).toMatchObject({ cancel_return_credit: false });
    expect(res.body['data']).toMatchObject({ credit: { returned: false }, partner_credit: { returned: true } });
    expect((await events(id, ['cancelled']))[0]!['after_redacted']).toMatchObject({
      credit: 'kept', partner_credit: 'override_reversed',
    });
  });

  it('after the start only a manager may cancel, and it is audited (D141)', async () => {
    const p = await pair();
    const startsAt = origin();
    const id = await book(p, startsAt);
    lateIso = Temporal.Instant.from(startsAt).add({ minutes: 1 }).toString();
    try {
      expectProblem(await cancel(w.trainerA, 'trainer', id, cb(1, { return_credit: false })), 409, 'APPOINTMENT_IN_PAST');
      expect(await row(id)).toMatchObject({ status: 'confirmed' });
      const res = await cancel(w.manager, 'manager', id, cb(1, { return_credit: true }));
      expect(res.status, JSON.stringify(res.body)).toBe(200);
    } finally {
      lateIso = null;
    }
    expect(await audit(id)).toEqual([{ action: 'appointment_cancelled_after_start', actor_role: 'manager' }]);
    expect(await used(p.couples[p.A.memberId]!)).toBe(0);
    expect(await used(p.couples[p.B.memberId]!)).toBe(0);
  });

  it('an inactive partner does not block the cancel and the credit still returns (D135)', async () => {
    const p = await pair();
    const id = await book(p);
    await owner`update app.member_records set active = false where id = ${p.B.memberId}`;
    const res = await cancel(w.manager, 'manager', id, cb(1, { return_credit: true }));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await used(p.couples[p.B.memberId]!)).toBe(0);
  });

  it('a second cancel is APPOINTMENT_CANCELLED and returns nothing twice', async () => {
    const p = await pair();
    const id = await book(p);
    expect((await cancel(w.manager, 'manager', id, cb(1, { return_credit: true }))).status).toBe(200);
    expectProblem(await cancel(w.manager, 'manager', id, cb(2, { return_credit: true })), 409, 'APPOINTMENT_CANCELLED');
    expect(await used(p.couples[p.A.memberId]!)).toBe(0);
  });
});

// =============================================================================================================
describe('couples session: what each viewer sees of the credit', () => {
  it("a member sees only their own side as credit and never the partner's; staff see both", async () => {
    const p = await pair();
    const id = await book(p);
    const a = await http('GET', `/appointments/${id}`, p.A, 'member');
    const b = await http('GET', `/appointments/${id}`, p.B, 'member');
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    expect(b.status, JSON.stringify(b.body)).toBe(200);
    expect(a.body['data']['credit']).toEqual({
      source: 'package', package_id: p.couples[p.A.memberId], package_expired_now: false, returned: false,
    });
    expect(b.body['data']['credit']).toEqual({
      source: 'package', package_id: p.couples[p.B.memberId], package_expired_now: false, returned: false,
    });
    expect(a.body['data']['partner_credit'] ?? null).toBeNull();
    expect(b.body['data']['partner_credit'] ?? null).toBeNull();
    expect(JSON.stringify(a.body)).not.toContain(p.couples[p.B.memberId]!);
    expect(JSON.stringify(b.body)).not.toContain(p.couples[p.A.memberId]!);

    const staff = await http('GET', `/appointments/${id}`, w.trainerA, 'trainer');
    expect(staff.body['data']['credit']).toMatchObject({ package_id: p.couples[p.A.memberId] });
    expect(staff.body['data']['partner_credit']).toMatchObject({ package_id: p.couples[p.B.memberId] });
  });

  it('a trainer session keeps its keys and has no partner_credit', async () => {
    const m = (await seedMemberActor(w.b)) as MemberPerson;
    await assignTrainer(w.b, m.memberId, w.trainerA.staffId);
    await seedPackage(w.b, m.memberId, { count: 2 });
    const res = await http('POST', '/appointments', w.manager, 'manager', {
      member_id: m.memberId, provider_staff_id: w.trainerA.staffId, appointment_type_id: w.typeT, starts_at: origin(),
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const got = await http('GET', `/appointments/${res.body['data']['id']}`, w.trainerA, 'trainer');
    expect(Object.keys(got.body['data']['credit']).sort()).toEqual(['package_detail', 'package_expired_now', 'package_id', 'returned', 'source']);
    expect(got.body['data']['partner_credit'] ?? null).toBeNull();
  });
});
