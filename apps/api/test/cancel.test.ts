import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import { owner } from '../../../tests/integration/db/support/db.js';
import { bookTrainerSession, seedMemberActor, seedPackage, seedPeriod, type Actor } from '../../../tests/integration/db/support/fixtures.js';
import {
  addWindow,
  assignTrainer,
  at,
  seedBookingWorld,
  type BookingWorld,
  type MemberPerson,
  type Person,
} from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';

// Plan 3, Task 6: POST /branches/{branch_id}/appointments/{id}/cancel over HTTP against the real database. Time is
// pinned through deps.now (Sunday 2027-01-03 08:00 local). Every test books its own session for its own member, so the
// tests do not depend on each other; sessions are seeded through the owner connection (the booking endpoint has its
// own tests) except override-funded ones, which a manager books through the API.

const nowIso = '2027-01-03T06:00:00Z';
// While `lateIso` is set, a clock read made from cancel.ts (the post-lock read) returns it instead of nowIso.
let lateIso: string | null = null;
const { app, db } = testApp({
  now: () => new Date(lateIso !== null && /cancel\.ts/.test(new Error().stack ?? '') ? lateIso : nowIso),
});
let w: BookingWorld;

beforeAll(async () => {
  w = await seedBookingWorld();
  futurePeriod = await seedPeriod(w.b, w.profA, '2027-01-17', { state: 'published_locked' });
  for (const d of [18, 19, 20, 21]) {
    futureWindows.push(await addWindow(w.b, futurePeriod, w.trainerA.staffId, at(`2027-01-${d}`, '08:00'), at(`2027-01-${d}`, '20:00')));
  }
  pastWindow = await addWindow(w.b, w.perA0, w.trainerA.staffId, at('2026-12-29', '08:00'), at('2026-12-29', '20:00'));
}, 120_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };

const MON = '2027-01-04';
const hh = (h: number): string => `${String(h).padStart(2, '0')}:00`;

// ----------------------------------------------------------------------------------------------------- fixtures

let slot = 0;
let futurePeriod = '';
let futureWindows: string[] = [];
let pastWindow = '';
/** A fresh, never-overlapping hour of trainer A in the extra published period (Mon-Thu 2027-01-18..21, 08:00-20:00). */
function futureSlot(): { startsAt: string; windowId: string } {
  const i = slot++;
  const day = Math.floor(i / 12);
  return { startsAt: at(`2027-01-${18 + day}`, hh(8 + (i % 12))), windowId: futureWindows[day]! };
}

type Seeded = MemberPerson & { pkgs: string[] };
async function newMember(count: number | null = 3, expiresOn?: string): Promise<Seeded> {
  const m = (await seedMemberActor(w.b)) as MemberPerson;
  await assignTrainer(w.b, m.memberId, w.trainerA.staffId);
  const pkgs: string[] = [];
  if (count !== null) pkgs.push(await seedPackage(w.b, m.memberId, { count, ...(expiresOn ? { expiresOn } : {}) }));
  return Object.assign(m, { pkgs });
}

/** A package-funded trainer-A session for `m` (package used + 1, one consume row). */
async function session(m: Seeded, slotArgs: { startsAt: string; windowId: string; periodId?: string } = futureSlot()): Promise<string> {
  return bookTrainerSession(owner, w.b, {
    packageId: m.pkgs[0]!, memberId: m.memberId, staffId: w.trainerA.staffId, profileId: w.profA, typeId: w.typeT,
    periodId: slotArgs.periodId ?? futurePeriod, startsAt: slotArgs.startsAt, windowId: slotArgs.windowId, minutes: 60,
    accountId: w.trainerA.accountId,
  });
}
/** A session already in the past relative to the pinned clock (2027-01-03 08:00 local). */
let pastHour = 0;
async function pastSession(m: Seeded): Promise<string> {
  return session(m, { startsAt: at('2026-12-29', hh(8 + pastHour++)), windowId: pastWindow, periodId: w.perA0 });
}

async function call(
  actor: Actor,
  role: string,
  id: string,
  body: Record<string, unknown>,
  opts: { key?: string } = {},
): Promise<Res> {
  const res = await app.request(`/api/v1/branches/${w.b.branchId}/appointments/${id}/cancel`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${await tokenFor(actor)}`,
      'content-type': 'application/json',
      'x-acting-role': role,
      'idempotency-key': opts.key ?? randomUUID(),
    },
    body: JSON.stringify(body),
  });
  const json = (await res.json()) as Json;
  expect(JSON.stringify(json)).not.toContain(w.b.orgId);
  if (res.status < 400) expect(JSON.stringify(json)).not.toContain('organization_id');
  return { status: res.status, body: json };
}
const cancelBody = (version: number, extra: Record<string, unknown> = {}) => ({
  expected_version: version,
  confirmed: true,
  reason: 'member is ill',
  ...extra,
});
function expectProblem(res: Res, status: number, code: string): void {
  expect({ status: res.status, code: res.body['code'] }).toEqual({ status, code });
}

/** A manager books a draft-slot session for a member with no package, funded by a credit override (API path). */
let overrideSlot = 0;
async function overrideSession(m: Seeded): Promise<string> {
  const hour = 9 + overrideSlot++; // trainer A's draft period: Monday 2027-01-11 09:00-12:00
  const res = await app.request(`/api/v1/branches/${w.b.branchId}/appointments`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${await tokenFor(w.manager)}`,
      'content-type': 'application/json',
      'x-acting-role': 'manager',
      'idempotency-key': randomUUID(),
    },
    body: JSON.stringify({
      member_id: m.memberId,
      provider_staff_id: w.trainerA.staffId,
      appointment_type_id: w.typeT,
      starts_at: at('2027-01-11', hh(hour)),
      credit_override: { reason: 'manager approved a one-off session' },
    }),
  });
  const json = (await res.json()) as Json;
  expect(res.status, JSON.stringify(json)).toBe(201);
  return json['data']['id'] as string;
}

async function trail(id: string) {
  const ledger = await owner`
    select entry_kind, delta::int as delta, package_id::text as package_id, override_id::text as override_id,
           reverses_entry_id::text as reverses, actor_role, actor_user_id::text as actor_user_id,
           actor_staff_id::text as actor_staff_id, actor_session_id::text as actor_session_id,
           operation_id::text as operation_id
    from app.credit_ledger where appointment_id = ${id} order by created_at, id`;
  const events = await owner`
    select event_kind, appointment_version::int as version, actor_role, after_redacted, operation_id::text as operation_id
    from app.appointment_events where appointment_id = ${id} and event_kind = 'cancelled' order by appointment_version`;
  const outbox = await owner`
    select event_kind, aggregate_version::int as version, payload, dedup_key
    from app.outbox_events where aggregate_id = ${id} and event_kind = 'appointment.cancelled' order by aggregate_version`;
  const [appt] = await owner`
    select status, version::int as version, cancel_reason, cancel_return_credit, cancelled_at is not null as cancelled
    from app.appointments where id = ${id}`;
  const audit = await owner`
    select action, actor_role, actor_staff_id::text as actor_staff_id, reason, operation_id::text as operation_id,
           before_redacted, after_redacted
    from app.audit_log where subject_id = ${id}`;
  return { ledger, events, outbox, appt: appt!, audit };
}
const used = async (pkg: string): Promise<number> =>
  (await owner`select used::int as used from app.workout_packages where id = ${pkg}`)[0]!['used'] as number;

// =============================================================================================================
describe('POST /appointments/:id/cancel: package-funded trainer sessions', () => {
  it('trainer cancels an own trainee session with return: used -1, one return row, event, outbox, 200 cancelled', async () => {
    const m = await newMember();
    const id = await session(m);
    expect(await used(m.pkgs[0]!)).toBe(1);

    const res = await call(w.trainerA, 'trainer', id, cancelBody(1, { return_credit: true }));
    expect(res.status).toBe(200);
    expect(res.body['data']).toMatchObject({
      id,
      status: 'cancelled',
      version: 2,
      cancel_reason: 'member is ill',
      allowed_actions: [],
      credit: { source: 'package', package_id: m.pkgs[0], returned: true },
    });
    expect(typeof res.body['operation_id']).toBe('string');

    expect(await used(m.pkgs[0]!)).toBe(0);
    const t = await trail(id);
    expect(t.appt).toMatchObject({ status: 'cancelled', version: 2, cancel_return_credit: true, cancelled: true });
    expect(t.ledger.map((r) => r['entry_kind'])).toEqual(['consume', 'return']);
    const [consume, ret] = t.ledger;
    expect(ret).toMatchObject({
      delta: 1,
      package_id: m.pkgs[0],
      override_id: null,
      reverses: await ledgerId(id, 'consume'),
      actor_role: 'trainer',
      actor_staff_id: w.trainerA.staffId,
      actor_user_id: w.trainerA.accountId,
      operation_id: res.body['operation_id'],
    });
    expect(ret!['actor_session_id']).not.toBeNull();
    expect(consume!['entry_kind']).toBe('consume');
    expect(t.events.map((e) => e['event_kind'])).toEqual(['cancelled']);
    expect(t.events[0]).toMatchObject({
      version: 2,
      actor_role: 'trainer',
      operation_id: res.body['operation_id'],
      after_redacted: { status: 'cancelled', cancel_return_credit: true, credit: 'returned' },
    });
    expect(JSON.stringify(t.events[0]!['after_redacted'])).not.toContain('member is ill');
    expect(t.outbox).toEqual([
      expect.objectContaining({
        event_kind: 'appointment.cancelled',
        version: 2,
        payload: { appointment_id: id, member_id: m.memberId },
        dedup_key: `appointment.cancelled:${id}:2`,
      }),
    ]);
    expect(t.audit).toHaveLength(0); // before the start: no D141 audit row
  });

  it('without return the debit stays and the choice is recorded as cancel_return_credit = false', async () => {
    const m = await newMember();
    const id = await session(m);
    const res = await call(w.trainerA, 'trainer', id, cancelBody(1, { return_credit: false }));
    expect(res.status).toBe(200);
    expect(res.body['data']).toMatchObject({ status: 'cancelled', credit: { source: 'package', returned: false } });
    expect(await used(m.pkgs[0]!)).toBe(1);
    const t = await trail(id);
    expect(t.appt).toMatchObject({ status: 'cancelled', cancel_return_credit: false });
    expect(t.ledger.map((r) => r['entry_kind'])).toEqual(['consume']);
    expect(t.events[0]!['after_redacted']).toMatchObject({ cancel_return_credit: false, credit: 'kept' });
    expect(t.outbox).toHaveLength(1);
  });

  it('a trainer must choose: missing return_credit is INVALID_REQUEST and nothing changes', async () => {
    const m = await newMember();
    const id = await session(m);
    const res = await call(w.trainerA, 'trainer', id, cancelBody(1));
    expectProblem(res, 400, 'INVALID_REQUEST');
    expect(res.body['field_errors']).toEqual([expect.objectContaining({ field: 'return_credit' })]);
    expect(await used(m.pkgs[0]!)).toBe(1);
    expect((await trail(id)).appt).toMatchObject({ status: 'confirmed', version: 1 });
  });

  it('a manager must choose too: missing return_credit is INVALID_REQUEST and nothing changes (C7)', async () => {
    const m = await newMember();
    const id = await session(m);
    const res = await call(w.manager, 'manager', id, cancelBody(1));
    expectProblem(res, 400, 'INVALID_REQUEST');
    expect(res.body['field_errors']).toEqual([expect.objectContaining({ field: 'return_credit' })]);
    expect(await used(m.pkgs[0]!)).toBe(1);
    expect((await trail(id)).appt).toMatchObject({ status: 'confirmed', version: 1 });
    const explicit = await call(w.manager, 'manager', id, cancelBody(1, { return_credit: true }));
    expect(explicit.status).toBe(200);
    const t = await trail(id);
    expect(t.ledger.map((r) => r['entry_kind'])).toEqual(['consume', 'return']);
    expect(t.ledger[1]).toMatchObject({ actor_role: 'manager', actor_staff_id: w.manager.staffId });
  });

  it('the return goes to the source package even when it has expired since (D138)', async () => {
    const m = await newMember(2, '2027-01-01'); // already expired on the pinned day
    const id = await session(m);
    const res = await call(w.trainerA, 'trainer', id, cancelBody(1, { return_credit: true }));
    expect(res.status).toBe(200);
    expect(res.body['data']['credit']).toMatchObject({ package_id: m.pkgs[0], package_expired_now: true, returned: true });
    expect(await used(m.pkgs[0]!)).toBe(0);
    const t = await trail(id);
    expect(t.ledger[1]).toMatchObject({ entry_kind: 'return', package_id: m.pkgs[0] });
  });

  it('a stale expected_version is 409 VERSION_CONFLICT with current_version and nothing changes', async () => {
    const m = await newMember();
    const id = await session(m);
    await owner`update app.appointments set version = version where id = ${id}`; // touch trigger bumps it to 2
    const res = await call(w.trainerA, 'trainer', id, cancelBody(1, { return_credit: true }));
    expectProblem(res, 409, 'VERSION_CONFLICT');
    expect(res.body['current_version']).toBe(2);
    expect(await used(m.pkgs[0]!)).toBe(1);
    const t = await trail(id);
    expect(t.appt).toMatchObject({ status: 'confirmed', version: 2 });
    expect(t.events).toHaveLength(0);
    expect(t.outbox).toHaveLength(0);
  });
});

describe('POST /appointments/:id/cancel: replay and races (Review Focus 3)', () => {
  it('a second cancel with a new key is 409 APPOINTMENT_CANCELLED and still one return row', async () => {
    const m = await newMember();
    const id = await session(m);
    expect((await call(w.trainerA, 'trainer', id, cancelBody(1, { return_credit: true }))).status).toBe(200);
    const again = await call(w.trainerA, 'trainer', id, cancelBody(1, { return_credit: true }));
    expectProblem(again, 409, 'APPOINTMENT_CANCELLED');
    const manager = await call(w.manager, 'manager', id, cancelBody(2));
    expectProblem(manager, 409, 'APPOINTMENT_CANCELLED');
    expect(await used(m.pkgs[0]!)).toBe(0);
    const t = await trail(id);
    expect(t.ledger.map((r) => r['entry_kind'])).toEqual(['consume', 'return']);
    expect(t.events).toHaveLength(1);
    expect(t.outbox).toHaveLength(1);
  });

  it('the same key replays the stored 200 and does not run twice; the same key on another appointment conflicts', async () => {
    const m = await newMember(3);
    const id = await session(m);
    const other = await session(m);
    const key = randomUUID();
    const first = await call(w.trainerA, 'trainer', id, cancelBody(1, { return_credit: true }), { key });
    const replay = await call(w.trainerA, 'trainer', id, cancelBody(1, { return_credit: true }), { key });
    expect(first.status).toBe(200);
    expect({ ...replay, body: { ...replay.body, request_id: null } }).toEqual({ ...first, body: { ...first.body, request_id: null } });
    expectProblem(await call(w.trainerA, 'trainer', other, cancelBody(1, { return_credit: true }), { key }), 409, 'IDEMPOTENCY_CONFLICT');
    expect(await used(m.pkgs[0]!)).toBe(1); // two sessions, one returned
    expect((await trail(other)).appt).toMatchObject({ status: 'confirmed' });
  });

  it('two cancels racing with different keys: exactly one 200, one APPOINTMENT_CANCELLED or VERSION_CONFLICT, one return', async () => {
    const m = await newMember();
    const id = await session(m);
    const results = await Promise.all([
      call(w.trainerA, 'trainer', id, cancelBody(1, { return_credit: true })),
      call(w.manager, 'manager', id, cancelBody(1, { return_credit: true })),
    ]);
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    const loser = results.find((r) => r.status !== 200)!;
    expect(loser.status).toBe(409);
    expect(['APPOINTMENT_CANCELLED', 'VERSION_CONFLICT']).toContain(loser.body['code']);
    expect(await used(m.pkgs[0]!)).toBe(0);
    const t = await trail(id);
    expect(t.ledger.map((r) => r['entry_kind'])).toEqual(['consume', 'return']);
    expect(t.events).toHaveLength(1);
    expect(t.outbox).toHaveLength(1);
  });
});

describe('POST /appointments/:id/cancel: override funding', () => {
  it('a manager reverses an override-funded session with one override_return and no package change', async () => {
    const m = await newMember(null);
    const id = await overrideSession(m);
    const before = await owner`select id::text as id, used::int as used from app.workout_packages where member_id = ${m.memberId}`;

    const res = await call(w.manager, 'manager', id, cancelBody(1, { return_credit: false }));
    expect(res.status).toBe(200);
    expect(res.body['data']).toMatchObject({ status: 'cancelled', credit: { source: 'manager_override', returned: true } });
    expect(JSON.stringify(res.body)).not.toContain('manager approved a one-off session');
    const after = await owner`select id::text as id, used::int as used from app.workout_packages where member_id = ${m.memberId}`;
    expect(after).toEqual(before);
    const t = await trail(id);
    expect(t.ledger.map((r) => r['entry_kind'])).toEqual(['override_consume', 'override_return']);
    expect(t.ledger[1]).toMatchObject({ delta: 1, package_id: null, reverses: await ledgerId(id, 'override_consume') });
    expect(t.ledger[1]!['override_id']).toBe(t.ledger[0]!['override_id']);
    // the reversal happened, so the recorded choice is "returned" whatever return_credit said (ruling)
    expect(t.appt).toMatchObject({ status: 'cancelled', cancel_return_credit: true });
    expect(t.events[0]!['after_redacted']).toMatchObject({ credit: 'override_reversed' });
  });

  it('the trainer of an override-funded session can cancel it too; the member is not given a workout', async () => {
    const m = await newMember(null);
    const id = await overrideSession(m);
    const res = await call(w.trainerA, 'trainer', id, cancelBody(1, { return_credit: true }));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const t = await trail(id);
    expect(t.ledger.map((r) => r['entry_kind'])).toEqual(['override_consume', 'override_return']);
    expect(t.ledger[1]).toMatchObject({ actor_role: 'trainer' });
    const pkgs = await owner`select 1 from app.workout_packages where member_id = ${m.memberId}`;
    expect(pkgs).toHaveLength(0);
  });
});

describe('POST /appointments/:id/cancel: consultant meetings', () => {
  it('a receptionist cancels a consultant meeting: no credit rows, cancel_return_credit stays null', async () => {
    const id = w.appts.cOne;
    const res = await call(w.receptionist, 'receptionist', id, cancelBody(1));
    expect(res.status).toBe(200);
    expect(res.body['data']).toMatchObject({ status: 'cancelled', version: 2 });
    expect(res.body['data']['credit']).toBeUndefined();
    const t = await trail(id);
    expect(t.appt).toMatchObject({ status: 'cancelled', cancel_return_credit: null });
    expect(t.ledger).toHaveLength(0);
    expect(t.events.map((e) => e['event_kind'])).toEqual(['cancelled']);
    expect(t.outbox.map((o) => o['event_kind'])).toEqual(['appointment.cancelled']);
  });

  it('return_credit on a consultant meeting is INVALID_REQUEST', async () => {
    const mNew = await newMember(null);
    const id = await consultantMeeting(mNew);
    for (const [actor, role] of [
      [w.consultant, 'consultant'],
      [w.manager, 'manager'],
    ] as const) {
      const res = await call(actor, role, id, cancelBody(1, { return_credit: true }));
      expectProblem(res, 400, 'INVALID_REQUEST');
    }
    expect((await trail(id)).appt).toMatchObject({ status: 'confirmed' });
    // and the meeting's own consultant can cancel it without credit fields
    expect((await call(w.consultant, 'consultant', id, cancelBody(1))).status).toBe(200);
  });
});

describe('POST /appointments/:id/cancel: who may cancel', () => {
  it('a member (even the owner of the session) is FORBIDDEN and nothing changes', async () => {
    const m = await newMember();
    const id = await session(m);
    const res = await call(m, 'member', id, cancelBody(1, { return_credit: true }));
    expectProblem(res, 403, 'FORBIDDEN');
    expect(await used(m.pkgs[0]!)).toBe(1);
    expect((await trail(id)).appt).toMatchObject({ status: 'confirmed', version: 1 });
  });

  it('a consultant and a receptionist may not cancel a trainer session', async () => {
    const m = await newMember();
    const id = await session(m);
    for (const [actor, role] of [[w.consultant, 'consultant'], [w.receptionist, 'receptionist']] as const) {
      const res = await call(actor, role, id, cancelBody(1));
      expect([403, 404]).toContain(res.status);
    }
    expect((await trail(id)).appt).toMatchObject({ status: 'confirmed' });
  });

  it('Review Focus 5: a trainer reassigned away from the member can read the session but not cancel it', async () => {
    const m = await newMember();
    const id = await session(m);
    await owner`update app.trainer_assignments set valid_until = now() - interval '1 minute'
                where member_id = ${m.memberId} and valid_until is null`;
    await owner`
      insert into app.trainer_assignments
        (organization_id, branch_id, member_id, trainer_staff_id, valid_from, reason, actor_role)
      values (${w.b.orgId}, ${w.b.branchId}, ${m.memberId}, ${w.trainerB.staffId}, now(), 'reassigned', 'manager')`;
    const res = await call(w.trainerA, 'trainer', id, cancelBody(1, { return_credit: true }));
    expectProblem(res, 403, 'FORBIDDEN');
    expect(await used(m.pkgs[0]!)).toBe(1);
    expect((await trail(id)).appt).toMatchObject({ status: 'confirmed' });
  });

  it('another trainer cannot cancel a trainee session of trainer A', async () => {
    const m = await newMember();
    const id = await session(m);
    const res = await call(w.trainerB, 'trainer', id, cancelBody(1, { return_credit: true }));
    expect([403, 404]).toContain(res.status);
    expect((await trail(id)).appt).toMatchObject({ status: 'confirmed' });
  });

  it('an unknown appointment id is 404 NOT_FOUND', async () => {
    expectProblem(await call(w.manager, 'manager', randomUUID(), cancelBody(1)), 404, 'NOT_FOUND');
  });
});

describe('POST /appointments/:id/cancel: after the start (D141)', () => {
  it('a trainer gets APPOINTMENT_IN_PAST and nothing changes', async () => {
    const m = await newMember();
    const id = await pastSession(m);
    const res = await call(w.trainerA, 'trainer', id, cancelBody(1, { return_credit: true }));
    expectProblem(res, 409, 'APPOINTMENT_IN_PAST');
    expect(await used(m.pkgs[0]!)).toBe(1);
    expect((await trail(id)).appt).toMatchObject({ status: 'confirmed' });
  });

  it('a session whose start passes while the cancel waits for its locks is APPOINTMENT_IN_PAST for a trainer', async () => {
    const m = await newMember();
    const s = futureSlot();
    const id = await session(m, s);
    lateIso = Temporal.Instant.from(s.startsAt).add({ minutes: 1 }).toString();
    try {
      expectProblem(await call(w.trainerA, 'trainer', id, cancelBody(1, { return_credit: true })), 409, 'APPOINTMENT_IN_PAST');
    } finally {
      lateIso = null;
    }
    expect(await used(m.pkgs[0]!)).toBe(1);
    expect((await trail(id)).appt).toMatchObject({ status: 'confirmed' });
  });

  it('a manager may: 200, the credit returns and an audit_log row records the correction', async () => {
    const m = await newMember();
    const id = await pastSession(m);
    const res = await call(w.manager, 'manager', id, cancelBody(1, { return_credit: true, }));
    expect(res.status).toBe(200);
    expect(await used(m.pkgs[0]!)).toBe(0);
    const t = await trail(id);
    expect(t.appt).toMatchObject({ status: 'cancelled' });
    expect(t.audit).toHaveLength(1);
    expect(t.audit[0]).toMatchObject({
      action: 'appointment_cancelled_after_start',
      actor_role: 'manager',
      actor_staff_id: w.manager.staffId,
      reason: 'member is ill',
      operation_id: res.body['operation_id'],
      before_redacted: { status: 'confirmed', version: 1 },
      after_redacted: { status: 'cancelled', version: 2, cancel_return_credit: true },
    });
    expect(JSON.stringify(res.body)).not.toContain('appointment_cancelled_after_start');
  });
});

describe('POST /appointments/:id/cancel: request validation', () => {
  it('rejects confirmed other than true, a missing or oversize reason, an unknown field and a bad version', async () => {
    const m = await newMember();
    const id = await session(m);
    const bad: Record<string, unknown>[] = [
      { expected_version: 1, confirmed: false, reason: 'x', return_credit: true },
      { expected_version: 1, reason: 'x', return_credit: true },
      { expected_version: 1, confirmed: true, return_credit: true },
      { expected_version: 1, confirmed: true, reason: '   ', return_credit: true },
      { expected_version: 1, confirmed: true, reason: 'x'.repeat(501), return_credit: true },
      { expected_version: 1, confirmed: true, reason: 'x', return_credit: 'yes' },
      { expected_version: 0, confirmed: true, reason: 'x', return_credit: true },
      { confirmed: true, reason: 'x', return_credit: true },
      { expected_version: 1, confirmed: true, reason: 'x', return_credit: true, organization_id: randomUUID() },
    ];
    for (const body of bad) expectProblem(await call(w.trainerA, 'trainer', id, body), 400, 'INVALID_REQUEST');
    expect(await used(m.pkgs[0]!)).toBe(1);
    expect((await trail(id)).appt).toMatchObject({ status: 'confirmed', version: 1 });
  });
});

// ------------------------------------------------------------------------------------------------ small helpers

async function ledgerId(appointmentId: string, kind: string): Promise<string> {
  const [r] = await owner`select id::text as id from app.credit_ledger where appointment_id = ${appointmentId} and entry_kind = ${kind}`;
  return r!['id'] as string;
}

let meetingHour = 0;
/** A fresh consultant meeting (Monday 2027-01-04, owner-seeded, 30 minutes from 15:00). */
async function consultantMeeting(m: Seeded): Promise<string> {
  const { bookConsultantMeeting } = await import('../../../tests/integration/db/support/fixtures.js');
  const i = meetingHour++;
  return bookConsultantMeeting(owner, w.b, {
    memberId: m.memberId, staffId: w.consultant.staffId, profileId: w.profC, typeId: w.typeC, periodId: w.perC1,
    startsAt: at(MON, `${String(15 + Math.floor(i / 2)).padStart(2, '0')}:${i % 2 === 0 ? '00' : '30'}`), minutes: 30,
    accountId: w.consultant.accountId,
  });
}

export type { Person };
