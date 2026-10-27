import { randomUUID } from 'node:crypto';
import { Temporal } from 'temporal-polyfill';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  bookConsultantMeeting,
  bookTrainerSession,
  seedMemberActor,
  seedPackage,
  seedPeriod,
  seedStaffActor,
  type Actor,
} from '../../../tests/integration/db/support/fixtures.js';
import {
  addProfile,
  addTemplate,
  addWindow,
  assignTrainer,
  at,
  cancelAppointment,
  seedBookingWorld,
  type BookingWorld,
  type MemberPerson,
  type Person,
} from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';

// Plan 3, Task 7: POST /appointments/{id}/move and PATCH /appointments/{id}/duration over HTTP against the real
// database. Time is pinned through deps.now (Sunday 2027-01-03 08:00 local). While `lateIso` is set, the clock read that
// happens AFTER the locks (called from move.ts) returns that instant instead, which pins the post-lock past check.

const nowIso = '2027-01-03T06:00:00Z';
let lateIso: string | null = null;
// How many clock reads from move.ts still see nowIso before lateIso applies (pins which read happens after which lock).
let lateSkip = 0;
const { app, db } = testApp({
  now: () => {
    if (lateIso === null || !/move\.ts/.test(new Error().stack ?? '')) return new Date(nowIso);
    if (lateSkip > 0) {
      lateSkip -= 1;
      return new Date(nowIso);
    }
    return new Date(lateIso);
  },
});
let w: BookingWorld;

let futurePeriod = '';
let futureWindows: string[] = [];
let fridayWindow = '';
let pastWindow = '';
let wedA = '';
let thuA = '';
let wedB = '';
let cons2: Person;
let cons2Profile = '';
let cons2Period = '';

beforeAll(async () => {
  w = await seedBookingWorld();
  futurePeriod = await seedPeriod(w.b, w.profA, '2027-01-17', { state: 'published_locked' });
  for (const d of [18, 19, 20, 21]) {
    futureWindows.push(await addWindow(w.b, futurePeriod, w.trainerA.staffId, at(`2027-01-${d}`, '08:00'), at(`2027-01-${d}`, '20:00')));
  }
  fridayWindow = await addWindow(w.b, futurePeriod, w.trainerA.staffId, at('2027-01-22', '15:00'), at('2027-01-22', '20:00'));
  pastWindow = await addWindow(w.b, w.perA0, w.trainerA.staffId, at('2026-12-29', '08:00'), at('2026-12-29', '20:00'));
  // move targets in the current published period (2027-01-03 .. 09) of trainers A and B
  wedA = await addWindow(w.b, w.perA1, w.trainerA.staffId, at('2027-01-06', '08:00'), at('2027-01-06', '20:00'));
  thuA = await addWindow(w.b, w.perA1, w.trainerA.staffId, at('2027-01-07', '08:00'), at('2027-01-07', '20:00'));
  wedB = await addWindow(w.b, w.perB1, w.trainerB.staffId, at('2027-01-06', '08:00'), at('2027-01-06', '20:00'));
  // trainer B has a draft period with a template only (Monday 2027-01-18 09:00-12:00): never a hand-off target
  await seedPeriod(w.b, w.profB, '2027-01-17');
  await addTemplate(w.b, w.profB, 'weekly', [[1, '09:00', '12:00']]);
  cons2 = (await seedStaffActor(w.b, 'consultant', { write: true })) as Person;
  cons2Profile = await addProfile(w.b, cons2.staffId, 'consultant');
  cons2Period = await seedPeriod(w.b, cons2Profile, '2027-01-03');
}, 120_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };
const hh = (h: number): string => `${String(h).padStart(2, '0')}:00`;
const instant = (s: string) => Temporal.Instant.from(s);

// ----------------------------------------------------------------------------------------------------- fixtures

/** Origin slots: Mon-Thu 2027-01-18..21, hours 08..18 (so that +30 minutes and +1 hour still fit the 20:00 window). */
let originCounter = 0;
function origin(count = 1): { startsAt: string; windowId: string }[] {
  if (originCounter % 11 > 11 - count) originCounter += 11 - (originCounter % 11);
  const out: { startsAt: string; windowId: string }[] = [];
  for (let k = 0; k < count; k++) {
    const i = originCounter++;
    const day = Math.floor(i / 11);
    out.push({ startsAt: at(`2027-01-${18 + day}`, hh(8 + (i % 11))), windowId: futureWindows[day]! });
  }
  return out;
}
/** Fresh target hours of trainer A (and B) on Wed/Thu 2027-01-06/07. */
let targetCounter = 0;
function target(): string {
  const i = targetCounter++;
  return at(`2027-01-0${6 + Math.floor(i / 12)}`, hh(8 + (i % 12)));
}
let bTarget = 0;
const targetB = (): string => at('2027-01-06', hh(8 + bTarget++));
/** Fresh half-hour slots of the consultant in the draft period (Tue 2027-01-05 on, 07:00-16:30; Monday 14:00 is taken). */
let meetingCounter = 0;
function meetingSlot(): string {
  const i = meetingCounter++;
  const mins = 7 * 60 + 30 * (i % 20);
  return at(`2027-01-0${5 + Math.floor(i / 20)}`, `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`);
}

type Seeded = MemberPerson & { pkgs: string[] };
async function newMember(count: number | null = 3, expiresOn?: string): Promise<Seeded> {
  const m = (await seedMemberActor(w.b)) as MemberPerson;
  await assignTrainer(w.b, m.memberId, w.trainerA.staffId);
  const pkgs: string[] = [];
  if (count !== null) pkgs.push(await seedPackage(w.b, m.memberId, { count, ...(expiresOn ? { expiresOn } : {}) }));
  return Object.assign(m, { pkgs });
}
async function session(
  m: Seeded,
  slot: { startsAt: string; windowId: string; periodId?: string } = origin()[0]!,
  minutes = 60,
): Promise<string> {
  return bookTrainerSession(owner, w.b, {
    packageId: m.pkgs[0]!, memberId: m.memberId, staffId: w.trainerA.staffId, profileId: w.profA, typeId: w.typeT,
    periodId: slot.periodId ?? futurePeriod, startsAt: slot.startsAt, windowId: slot.windowId, minutes,
    accountId: w.trainerA.accountId,
  });
}
let pastHour = 0;
const pastSession = (m: Seeded) =>
  session(m, { startsAt: at('2026-12-29', hh(8 + pastHour++)), windowId: pastWindow, periodId: w.perA0 });
const meeting = (memberId: string, startsAt: string, staff: Person = w.consultant): Promise<string> =>
  bookConsultantMeeting(owner, w.b, {
    memberId, staffId: staff.staffId, profileId: staff === w.consultant ? w.profC : cons2Profile, typeId: w.typeC,
    periodId: staff === w.consultant ? w.perC1 : cons2Period, startsAt, minutes: 30, accountId: staff.accountId,
  });

async function send(
  method: 'POST' | 'PATCH',
  path: 'move' | 'duration',
  actor: Actor,
  role: string,
  id: string,
  body: Record<string, unknown>,
  key: string = randomUUID(),
): Promise<Res> {
  const res = await app.request(`/api/v1/branches/${w.b.branchId}/appointments/${id}/${path}`, {
    method,
    headers: {
      authorization: `Bearer ${await tokenFor(actor)}`,
      'content-type': 'application/json',
      'x-acting-role': role,
      'idempotency-key': key,
    },
    body: JSON.stringify(body),
  });
  const json = (await res.json()) as Json;
  expect(JSON.stringify(json)).not.toContain(w.b.orgId);
  return { status: res.status, body: json };
}
const move = (actor: Actor, role: string, id: string, body: Record<string, unknown>, key?: string) =>
  send('POST', 'move', actor, role, id, body, key ?? randomUUID());
const duration = (actor: Actor, role: string, id: string, body: Record<string, unknown>) =>
  send('PATCH', 'duration', actor, role, id, body);

const mv = (version: number, startsAt: string, extra: Record<string, unknown> = {}) => ({
  starts_at: startsAt,
  expected_version: version,
  confirmed: false,
  reason: 'rescheduled',
  ...extra,
});
const dur = (version: number, minutes: number, extra: Record<string, unknown> = {}) => ({
  duration_minutes: minutes,
  expected_version: version,
  confirmed: true,
  reason: 'longer session',
  ...extra,
});
function expectProblem(res: Res, status: number, code: string): void {
  expect({ status: res.status, code: res.body['code'] }).toEqual({ status, code });
}

async function row(id: string) {
  const [r] = await owner`
    select provider_staff_id::text as provider, starts_at, ends_at, duration_minutes::int as minutes, version::int as version,
           status, availability_period_id::text as period
    from app.appointments where id = ${id}`;
  return {
    provider: r!['provider'] as string,
    startsAt: (r!['starts_at'] as Date).toISOString(),
    endsAt: (r!['ends_at'] as Date).toISOString(),
    minutes: r!['minutes'] as number,
    version: r!['version'] as number,
    status: r!['status'] as string,
    period: r!['period'] as string,
  };
}
async function trail(id: string) {
  const ledger = await owner`select entry_kind from app.credit_ledger where appointment_id = ${id} order by created_at, id`;
  const events = await owner`
    select event_kind, appointment_version::int as version, actor_role, before_redacted, after_redacted
    from app.appointment_events where appointment_id = ${id} and event_kind in ('moved', 'duration_changed')
    order by appointment_version`;
  const outbox = await owner`
    select event_kind, aggregate_version::int as version, payload
    from app.outbox_events where aggregate_id = ${id} and event_kind in ('appointment.moved', 'appointment.duration_changed')
    order by aggregate_version`;
  const audit = await owner`
    select action, actor_role, reason from app.audit_log where subject_id = ${id}`;
  return { ledger: ledger.map((l) => l['entry_kind']), events, outbox, audit };
}
const used = async (pkg: string): Promise<number> =>
  (await owner`select used::int as used from app.workout_packages where id = ${pkg}`)[0]!['used'] as number;

// =============================================================================================================
describe('POST /appointments/:id/move: trainers and the move itself', () => {
  it('a trainer moves an own session within availability: same row, version +1, event, outbox, ledger untouched', async () => {
    const m = await newMember();
    const id = await session(m);
    const to = target();
    const res = await move(w.trainerA, 'trainer', id, mv(1, to));
    expect(res.status).toBe(200);
    expect(res.body['data']).toMatchObject({ id, version: 2, status: 'confirmed', duration_minutes: 60 });
    expect(instant(res.body['data']['starts_at']).equals(instant(to))).toBe(true);
    expect(instant(res.body['data']['ends_at']).equals(instant(to).add({ minutes: 60 }))).toBe(true);
    const after = await row(id);
    expect(after).toMatchObject({ version: 2, provider: w.trainerA.staffId, period: w.perA1 });
    const t = await trail(id);
    expect(t.ledger).toEqual(['consume']);
    expect(await used(m.pkgs[0]!)).toBe(1);
    expect(t.events).toHaveLength(1);
    expect(t.events[0]).toMatchObject({ event_kind: 'moved', version: 2, actor_role: 'trainer' });
    expect(t.outbox).toHaveLength(1);
    expect(t.outbox[0]).toMatchObject({ event_kind: 'appointment.moved', version: 2 });
    expect(t.outbox[0]!['payload']).not.toHaveProperty('hand_off');
    expect(t.audit).toEqual([]);
  });

  it('moving onto its own old range succeeds alone (it never conflicts with itself), and fails against a neighbour', async () => {
    const [alone, , first, second] = origin(4) as ReturnType<typeof origin>[0][] as [
      ReturnType<typeof origin>[0], unknown, ReturnType<typeof origin>[0], ReturnType<typeof origin>[0],
    ];
    const m = await newMember();
    const a = await session(m, alone);
    const shifted = instant(alone.startsAt).add({ minutes: 30 }).toString();
    const ok = await move(w.trainerA, 'trainer', a, mv(1, shifted));
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(instant((await row(a)).startsAt).equals(instant(shifted))).toBe(true);

    const mA = await newMember();
    const mB = await newMember();
    const aId = await session(mA, first); // [h, h+1)
    await session(mB, second); // [h+1, h+2)
    const clash = await move(w.trainerA, 'trainer', aId, mv(1, instant(first.startsAt).add({ minutes: 30 }).toString()));
    expectProblem(clash, 409, 'SLOT_UNAVAILABLE');
    const unchanged = await row(aId);
    expect(unchanged.version).toBe(1);
    expect(instant(unchanged.startsAt).equals(instant(first.startsAt))).toBe(true);
    const t = await trail(aId);
    expect(t.events).toEqual([]);
    expect(t.outbox).toEqual([]);
  });

  it('a trainer may move into draft time (D129); the target must still lie in branch hours', async () => {
    const m = await newMember();
    const id = await session(m);
    const draft = at('2027-01-11', '09:00'); // trainer A's draft period, template Monday 09:00-12:00
    const res = await move(w.trainerA, 'trainer', id, mv(1, draft));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await row(id)).toMatchObject({ period: w.perA2 });
    const outside = await move(w.trainerA, 'trainer', id, mv(2, at('2027-01-11', '13:00')));
    expectProblem(outside, 422, 'OUTSIDE_AVAILABILITY');
  });

  it('a move off the 30-minute grid, into the past or onto a gap is refused', async () => {
    const m = await newMember();
    const id = await session(m);
    const off = await move(w.trainerA, 'trainer', id, mv(1, at('2027-01-06', '09:15')));
    expect(off.status).toBe(400);
    expect(off.body['code']).toBe('INVALID_REQUEST');
    const past = await move(w.trainerA, 'trainer', id, mv(1, at('2027-01-02', '09:00')));
    expect(past.body['code']).toBe('OUTSIDE_AVAILABILITY');
    expect((await row(id)).version).toBe(1);
  });

  it('moving a session funded by an expired package leaves the ledger untouched (D138)', async () => {
    const m = await newMember(2, '2027-01-01');
    const id = await session(m);
    const res = await move(w.trainerA, 'trainer', id, mv(1, target()));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((await trail(id)).ledger).toEqual(['consume']);
    expect(await used(m.pkgs[0]!)).toBe(1);
  });

  it('a member cannot move; a trainer other than the provider cannot move; a cancelled session cannot be moved', async () => {
    const m = await newMember();
    const id = await session(m);
    expectProblem(await move(m, 'member', id, mv(1, target())), 403, 'FORBIDDEN');
    expectProblem(await move(w.trainerB, 'trainer', id, mv(1, target())), 404, 'NOT_FOUND');
    expect((await row(id)).version).toBe(1);
    await cancelAppointment(id);
    expectProblem(await move(w.trainerA, 'trainer', id, mv(2, target())), 409, 'APPOINTMENT_CANCELLED');
  });

  it('a stale version is a VERSION_CONFLICT, and a replay with a new key after the first success is too', async () => {
    const m = await newMember();
    const id = await session(m);
    const to = target();
    const key = randomUUID();
    const first = await move(w.trainerA, 'trainer', id, mv(1, to), key);
    expect(first.status).toBe(200);
    const same = await move(w.trainerA, 'trainer', id, mv(1, to), key);
    expect(same.status).toBe(200);
    expect(same.body['data']).toEqual(first.body['data']);
    const fresh = await move(w.trainerA, 'trainer', id, mv(1, to));
    expectProblem(fresh, 409, 'VERSION_CONFLICT');
    expect(fresh.body['current_version'] ?? fresh.body['version']).toBeDefined();
    expect((await trail(id)).events).toHaveLength(1);
  });
});

// =============================================================================================================
describe('POST /appointments/:id/move: the past (D141)', () => {
  it('a trainer cannot move a session after its start', async () => {
    const m = await newMember();
    const id = await pastSession(m);
    expectProblem(await move(w.trainerA, 'trainer', id, mv(1, target())), 409, 'APPOINTMENT_IN_PAST');
    expect((await row(id)).version).toBe(1);
  });

  it('a manager corrects a session after its start: 200 and an audit row; into the past again is allowed for the manager only', async () => {
    const m = await newMember();
    const id = await pastSession(m);
    const res = await move(w.manager, 'manager', id, mv(1, target(), { reason: 'wrong day entered' }));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((await row(id)).version).toBe(2);
    const t = await trail(id);
    expect(t.audit).toEqual([{ action: 'appointment_moved_after_start', actor_role: 'manager', reason: 'wrong day entered' }]);
    expect(t.events[0]).toMatchObject({ event_kind: 'moved', actor_role: 'manager' });

    const m2 = await newMember();
    const id2 = await pastSession(m2);
    const again = await move(w.manager, 'manager', id2, mv(1, at('2026-12-29', '19:00')));
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect((await trail(id2)).audit).toHaveLength(1);
  });

  it('a session whose start passes after the locks is refused by the post-lock clock', async () => {
    const m = await newMember();
    const slot = origin()[0]!;
    const id = await session(m, slot);
    lateIso = instant(slot.startsAt).add({ minutes: 1 }).toString();
    try {
      expectProblem(await move(w.trainerA, 'trainer', id, mv(1, target())), 409, 'APPOINTMENT_IN_PAST');
    } finally {
      lateIso = null;
    }
    expect((await row(id)).version).toBe(1);
  });

  it('a session whose start passes while waiting for the availability-period locks is refused (Codex T7)', async () => {
    const m = await newMember();
    const slot = origin()[0]!;
    const id = await session(m, slot);
    lateSkip = 1;
    lateIso = instant(slot.startsAt).add({ minutes: 1 }).toString();
    try {
      expectProblem(await move(w.trainerA, 'trainer', id, mv(1, target())), 409, 'APPOINTMENT_IN_PAST');
    } finally {
      lateIso = null;
      lateSkip = 0;
    }
    expect((await row(id)).version).toBe(1);
  });

  it('the moved event carries the clock read after the availability-period locks (Codex T3 #2)', async () => {
    const m = await newMember();
    const id = await session(m);
    const afterLocks = instant(nowIso).add({ minutes: 30 });
    lateSkip = 1;
    lateIso = afterLocks.toString();
    try {
      const res = await move(w.trainerA, 'trainer', id, mv(1, target()));
      expect(res.status, JSON.stringify(res.body)).toBe(200);
    } finally {
      lateIso = null;
      lateSkip = 0;
    }
    const [ev] = await owner`
      select occurred_at = ${afterLocks.toString()}::timestamptz as occurred, available_at = ${afterLocks.toString()}::timestamptz as available
      from app.outbox_events where aggregate_id = ${id} and event_kind = 'appointment.moved'`;
    expect(ev).toEqual({ occurred: true, available: true });
  });
});

// =============================================================================================================
describe('POST /appointments/:id/move: hand-off to another trainer (D136)', () => {
  it('moves the provider to the target trainer inside their published window; the assignment stays', async () => {
    const m = await newMember();
    const id = await session(m);
    const to = targetB();
    const res = await move(w.trainerA, 'trainer', id, mv(1, to, { provider_staff_id: w.trainerB.staffId, confirmed: true }));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']['provider']).toMatchObject({ staff_id: w.trainerB.staffId });
    expect(await row(id)).toMatchObject({ provider: w.trainerB.staffId, version: 2, period: w.perB1 });
    const [assignment] = await owner`
      select trainer_staff_id::text as t from app.trainer_assignments where member_id = ${m.memberId} and valid_until is null`;
    expect(assignment!['t']).toBe(w.trainerA.staffId);
    const t = await trail(id);
    expect(t.ledger).toEqual(['consume']);
    expect(t.outbox[0]!['payload']).toMatchObject({
      hand_off: { from_provider_staff_id: w.trainerA.staffId, to_provider_staff_id: w.trainerB.staffId },
    });
    expect(t.events[0]).toMatchObject({ event_kind: 'moved', actor_role: 'trainer' });
    // the old provider can no longer move it
    expectProblem(await move(w.trainerA, 'trainer', id, mv(2, target())), 403, 'FORBIDDEN');
  });

  it('a manager can hand a session over too', async () => {
    const m = await newMember();
    const id = await session(m);
    const res = await move(w.manager, 'manager', id, mv(1, targetB(), { provider_staff_id: w.trainerB.staffId, confirmed: true }));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((await row(id)).provider).toBe(w.trainerB.staffId);
  });

  it('draft time of the target trainer is refused (OUTSIDE_AVAILABILITY), no period at all is PERIOD_UNPUBLISHED', async () => {
    const m = await newMember();
    const id = await session(m);
    const handOff = { provider_staff_id: w.trainerB.staffId, confirmed: true };
    expectProblem(await move(w.trainerA, 'trainer', id, mv(1, at('2027-01-18', '10:00'), handOff)), 422, 'OUTSIDE_AVAILABILITY');
    expectProblem(await move(w.trainerA, 'trainer', id, mv(1, at('2027-02-01', '10:00'), handOff)), 422, 'PERIOD_UNPUBLISHED');
    expect(await row(id)).toMatchObject({ provider: w.trainerA.staffId, version: 1 });
  });

  it('needs confirmation, a bookable trainer, and is for trainer sessions only', async () => {
    const m = await newMember();
    const id = await session(m);
    const unconfirmed = await move(w.trainerA, 'trainer', id, mv(1, targetB(), { provider_staff_id: w.trainerB.staffId }));
    expect(unconfirmed.status).toBe(400);
    expect(unconfirmed.body['code']).toBe('INVALID_REQUEST');
    const notTrainer = await move(w.trainerA, 'trainer', id, mv(1, target(), { provider_staff_id: w.consultant.staffId, confirmed: true }));
    expectProblem(notTrainer, 422, 'PROVIDER_UNAVAILABLE');
    await owner`update app.provider_profiles set enabled = false where id = ${w.profB}`;
    try {
      const off = await move(w.trainerA, 'trainer', id, mv(1, targetB(), { provider_staff_id: w.trainerB.staffId, confirmed: true }));
      expectProblem(off, 422, 'PROVIDER_UNAVAILABLE');
    } finally {
      await owner`update app.provider_profiles set enabled = true where id = ${w.profB}`;
    }
    const mt = meetingSlot();
    const mtId = await meeting((await newMember(null)).memberId, mt);
    const other = await move(w.consultant, 'consultant', mtId, mv(1, meetingSlot(), { provider_staff_id: cons2.staffId, confirmed: true }));
    expectProblem(other, 403, 'FORBIDDEN');
  });

  it('a trainer reassigned away can read the session but cannot move it (D133); the new trainer is not the provider either', async () => {
    const m = await newMember();
    const id = await session(m);
    await owner`update app.trainer_assignments set valid_until = now() - interval '1 second' where member_id = ${m.memberId}`;
    await owner`
      insert into app.trainer_assignments (organization_id, branch_id, member_id, trainer_staff_id, valid_from, reason, actor_role)
      values (${w.b.orgId}, ${w.b.branchId}, ${m.memberId}, ${w.trainerB.staffId}, now(), 'reassigned', 'manager')`;
    const read = await app.request(`/api/v1/branches/${w.b.branchId}/appointments/${id}`, {
      headers: { authorization: `Bearer ${await tokenFor(w.trainerA)}`, 'x-acting-role': 'trainer' },
    });
    expect(read.status).toBe(200);
    expectProblem(await move(w.trainerA, 'trainer', id, mv(1, target())), 403, 'FORBIDDEN');
    expectProblem(await move(w.trainerB, 'trainer', id, mv(1, targetB())), 403, 'FORBIDDEN');
    expect(await row(id)).toMatchObject({ provider: w.trainerA.staffId, version: 1 });
    expect((await trail(id)).events).toEqual([]);
  });
});

// =============================================================================================================
describe('consultant meetings and the receptionist', () => {
  it('a consultant moves an own meeting; a foreign meeting is hidden (404); the receptionist can (D168 allows the move)', async () => {
    const m = await newMember(null);
    const id = await meeting(m.memberId, meetingSlot());
    const mine = await move(w.consultant, 'consultant', id, mv(1, meetingSlot()));
    expect(mine.status, JSON.stringify(mine.body)).toBe(200);
    expect(mine.body['data']).toMatchObject({ id, version: 2, duration_minutes: 30 });
    // RLS hides another consultant's meeting, so the answer is the same 404 as for an unknown id (assertCan's FORBIDDEN
    // for a foreign provider is pinned in the domain tests)
    expectProblem(await move(cons2, 'consultant', id, mv(2, meetingSlot())), 404, 'NOT_FOUND');
    const reception = await move(w.receptionist, 'receptionist', id, mv(2, meetingSlot()));
    expect(reception.status, JSON.stringify(reception.body)).toBe(200);
    expect((await row(id)).version).toBe(3);
  });

  it.each([
    ['receptionist', () => w.receptionist],
    ['consultant', () => w.consultant],
  ] as const)('a %s moves a legacy consultant meeting and it stays unfunded, with no ledger entry', async (role, who) => {
    const m = await newMember(null);
    const id = await meeting(m.memberId, meetingSlot());
    const legacy = async () =>
      (await owner`select unfunded_legacy as l from app.appointments where id = ${id}`)[0]!['l'] as boolean;
    const entries = async () =>
      (await owner`select count(*)::int as n from app.credit_ledger where appointment_id = ${id}`)[0]!['n'] as number;
    expect(await legacy()).toBe(true);
    const res = await move(who(), role, id, mv(1, meetingSlot()));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({ id, version: 2, unfunded_legacy: true });
    expect(res.body['data']).not.toHaveProperty('credit');
    expect(await legacy()).toBe(true);
    expect(await entries()).toBe(0);
  });
});

// =============================================================================================================
describe('PATCH /appointments/:id/duration', () => {
  it('the provider and a manager change the length: 200, version +1, event, ledger untouched', async () => {
    const m = await newMember();
    const [slot, , slot2] = origin(3) as [ReturnType<typeof origin>[0], unknown, ReturnType<typeof origin>[0]];
    const id = await session(m, slot);
    const res = await duration(w.trainerA, 'trainer', id, dur(1, 90));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({ id, version: 2, duration_minutes: 90 });
    expect(instant(res.body['data']['starts_at']).equals(instant(slot.startsAt))).toBe(true);
    let t = await trail(id);
    expect(t.events[0]).toMatchObject({ event_kind: 'duration_changed', version: 2, actor_role: 'trainer' });
    expect(t.outbox[0]).toMatchObject({ event_kind: 'appointment.duration_changed', version: 2 });
    expect(t.ledger).toEqual(['consume']);

    const m2 = await newMember();
    const id2 = await session(m2, slot2);
    const byManager = await duration(w.manager, 'manager', id2, dur(1, 45));
    expect(byManager.status, JSON.stringify(byManager.body)).toBe(200);
    expect(byManager.body['data']['duration_minutes']).toBe(45);
    t = await trail(id2);
    expect(t.events[0]).toMatchObject({ event_kind: 'duration_changed', actor_role: 'manager' });
  });

  it('a receptionist cannot change a duration, and a move that also changes it is refused too (D168)', async () => {
    const m = await newMember(null);
    const id = await meeting(m.memberId, meetingSlot());
    expectProblem(await duration(w.receptionist, 'receptionist', id, dur(1, 45)), 403, 'FORBIDDEN');
    expectProblem(await move(w.receptionist, 'receptionist', id, mv(1, meetingSlot(), { duration_minutes: 45 })), 403, 'FORBIDDEN');
    expect((await row(id)).version).toBe(1);
    // the consultant, who owns the meeting, may
    const res = await duration(w.consultant, 'consultant', id, dur(1, 45));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  });

  it('a duration past the branch close is OUTSIDE_BRANCH_HOURS and leaves the row unchanged', async () => {
    const m = await newMember();
    // Friday closes at 17:00; trainer A published 15:00-20:00 that day
    const id = await session(m, { startsAt: at('2027-01-22', '16:00'), windowId: fridayWindow });
    expectProblem(await duration(w.trainerA, 'trainer', id, dur(1, 120)), 422, 'OUTSIDE_BRANCH_HOURS');
    expect(await row(id)).toMatchObject({ minutes: 60, version: 1 });
    const ok = await duration(w.trainerA, 'trainer', id, dur(1, 60 + 0));
    expect(ok.status).toBe(200);
  });

  it('a member cannot change a duration; a stale version conflicts; a longer session onto the next one is a clash', async () => {
    const [first, second] = origin(2) as [ReturnType<typeof origin>[0], ReturnType<typeof origin>[0]];
    const mA = await newMember();
    const mB = await newMember();
    const a = await session(mA, first);
    await session(mB, second);
    expectProblem(await duration(mA, 'member', a, dur(1, 90)), 403, 'FORBIDDEN');
    expectProblem(await duration(w.trainerA, 'trainer', a, dur(5, 90)), 409, 'VERSION_CONFLICT');
    expectProblem(await duration(w.trainerA, 'trainer', a, dur(1, 90)), 409, 'SLOT_UNAVAILABLE');
    expect(await row(a)).toMatchObject({ minutes: 60, version: 1 });
  });

  it('a duration change after the start: trainer refused, manager audited', async () => {
    const m = await newMember();
    const id = await pastSession(m);
    expectProblem(await duration(w.trainerA, 'trainer', id, dur(1, 90)), 409, 'APPOINTMENT_IN_PAST');
    const res = await duration(w.manager, 'manager', id, dur(1, 90));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((await trail(id)).audit).toEqual([
      { action: 'appointment_duration_changed_after_start', actor_role: 'manager', reason: 'longer session' },
    ]);
  });
});

// =============================================================================================================
describe('move: overlap acknowledgment (X10)', () => {
  it('without a token: 409 with the conflicts and a token; with it: 200; a token for another target does not apply', async () => {
    const m = await newMember();
    const id = await session(m);
    const slotX = target();
    const slotY = target();
    // the member also holds consultant meetings at both targets
    const confX = await meeting(m.memberId, instant(slotX).toString());
    const confY = await meeting(m.memberId, instant(slotY).toString());

    const first = await move(w.trainerA, 'trainer', id, mv(1, slotX));
    expectProblem(first, 409, 'MEMBER_OVERLAP_CONFIRMATION_REQUIRED');
    expect(first.body['conflicts']).toEqual([
      { appointment_id: confX, starts_at: expect.any(String), ends_at: expect.any(String) },
    ]);
    expect(instant(first.body['conflicts'][0]['starts_at']).equals(instant(slotX))).toBe(true);
    const token = first.body['overlap_confirmation'] as string;
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect((await row(id)).version).toBe(1);

    const other = await move(w.trainerA, 'trainer', id, mv(1, slotY, { overlap_confirmation: token }));
    expectProblem(other, 409, 'MEMBER_OVERLAP_CONFIRMATION_REQUIRED');
    expect(other.body['conflicts'][0]['appointment_id']).toBe(confY);
    expect(other.body['overlap_confirmation']).not.toBe(token);

    const ok = await move(w.trainerA, 'trainer', id, mv(1, slotX, { overlap_confirmation: token }));
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect((await row(id)).version).toBe(2);
  });

  it('a duration change that reaches a meeting of the member needs the token too', async () => {
    const m = await newMember();
    const startsAt = target();
    const slot = { startsAt, windowId: startsAt.startsWith('2027-01-06') ? wedA : thuA, periodId: w.perA1 };
    target(); // the hour after it stays free: the longer session may extend into it
    const id = await session(m, slot);
    // a meeting at the start of the second hour: only a longer session reaches it
    const c = await meeting(m.memberId, instant(slot.startsAt).add({ minutes: 60 }).toString());
    const first = await duration(w.trainerA, 'trainer', id, dur(1, 90));
    expectProblem(first, 409, 'MEMBER_OVERLAP_CONFIRMATION_REQUIRED');
    expect(first.body['conflicts'][0]['appointment_id']).toBe(c);
    const ok = await duration(w.trainerA, 'trainer', id, dur(1, 90, { overlap_confirmation: first.body['overlap_confirmation'] }));
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
  });
});

describe('move: request validation', () => {
  it('rejects unknown fields, a missing reason and a bad instant', async () => {
    const m = await newMember();
    const id = await session(m);
    const base = mv(1, target());
    for (const bad of [
      { ...base, surprise: 1 },
      { ...base, reason: '' },
      { ...base, starts_at: '2027-02-30T10:00:00+02:00' },
      { ...base, duration_minutes: 20 },
      { ...base, confirmed: undefined },
    ]) {
      const res = await move(w.trainerA, 'trainer', id, bad);
      expect(res.status).toBe(400);
      expect(res.body['code']).toBe('INVALID_REQUEST');
    }
    expect((await row(id)).version).toBe(1);
  });
});
