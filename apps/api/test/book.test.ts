import { randomUUID } from 'node:crypto';
import { Temporal } from 'temporal-polyfill';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  assignConsultant,
  bookConsultantMeeting,
  bookTrainerSession,
  seedMemberActor,
  seedPackage,
  seedPeriod,
  seedSpecialHours,
  type Actor,
} from '../../../tests/integration/db/support/fixtures.js';
import {
  MON,
  addWindow,
  assignTrainer,
  at,
  seedBookingWorld,
  TUE,
  type BookingWorld,
  type MemberPerson,
  type Person,
} from './support/booking.js';
import { dbClock } from '../src/booking/load.js';
import { testApp, tokenFor } from './support/harness.js';

// Plan 3, Task 5: POST /branches/{branch_id}/appointments over HTTP against the real database (RLS, triggers, the
// lock helper). Time is pinned through deps.now (Sunday 2027-01-03 08:00 local); the database keeps its own clock.
// Every test books its own slot and uses its own members, so the tests do not depend on each other.

const nowIso = '2027-01-03T06:00:00Z';
let clock: () => string = () => nowIso; // a test may script the successive readings of the API clock
const { app, db } = testApp({ now: () => new Date(clock()) });
let w: BookingWorld;
let w2: BookingWorld; // races, DST and midnight

beforeAll(async () => {
  [w, w2] = await Promise.all([seedBookingWorld(), seedBookingWorld()]);
}, 180_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };

const SUN = '2027-01-03';
const WED = '2027-01-06';
const THU = '2027-01-07';
const FRI = '2027-01-08';
const DRAFT_MON = '2027-01-11'; // inside trainer A's draft period (template window 09:00-12:00)

// --------------------------------------------------------------------------------------------------- slot factories

const hhmm = (h: number, m = 0): string => `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
const counters = new Map<string, number>();
function next(world: BookingWorld, kind: string): number {
  const key = `${world.b.branchId}:${kind}`;
  const n = counters.get(key) ?? 0;
  counters.set(key, n + 1);
  return n;
}

type Slot = { startsAt: string; windowId: string };
const PUBLISHED_PLAN: [string, number][] = [
  ...Array.from({ length: 16 }, (_, i): [string, number] => [THU, 6 + i]),
  ...Array.from({ length: 16 }, (_, i): [string, number] => [WED, 6 + i]),
  ...Array.from({ length: 10 }, (_, i): [string, number] => [FRI, 7 + i]),
];
/** A fresh one-hour published window of trainer A on a published period (never overlapping an earlier one). */
async function publishedSlot(world: BookingWorld): Promise<Slot> {
  const [day, hour] = PUBLISHED_PLAN[next(world, 'pub')]!;
  const windowId = await addWindow(world.b, world.perA1, world.trainerA.staffId, at(day, hhmm(hour)), at(day, hhmm(hour + 1)));
  return { startsAt: at(day, hhmm(hour)), windowId };
}
/** A 30-minute start inside trainer A's draft period (no published window). */
function draftSlot(world: BookingWorld): string {
  const i = next(world, 'draft'); // 09:00, 09:30, ... 11:30
  return at(DRAFT_MON, hhmm(9 + Math.floor(i / 2), (i % 2) * 30));
}
/** A 30-minute start for the consultant (draft period, branch hours apply). */
function meetingSlot(world: BookingWorld): string {
  const i = next(world, 'meeting');
  return at(WED, hhmm(8 + Math.floor(i / 2), (i % 2) * 30));
}

// ----------------------------------------------------------------------------------------------------- members

type Seeded = MemberPerson & { pkgs: string[]; counselling: string[] };
/** `counselling` seeds counselling packages and makes the world's consultant the member's assigned one (plan 21). */
async function newMember(
  world: BookingWorld,
  opts: {
    trainer?: Person | null;
    packages?: { count: number; expiresOn?: string; purchasedAt?: string }[];
    counselling?: { count: number; expiresOn?: string; purchasedAt?: string }[];
  } = {},
): Promise<Seeded> {
  const m = (await seedMemberActor(world.b)) as MemberPerson;
  if (opts.trainer !== null) await assignTrainer(world.b, m.memberId, (opts.trainer ?? world.trainerA).staffId);
  const pkgs: string[] = [];
  for (const p of opts.packages ?? [{ count: 3 }]) pkgs.push(await seedPackage(world.b, m.memberId, p));
  const counselling: string[] = [];
  for (const p of opts.counselling ?? []) counselling.push(await seedPackage(world.b, m.memberId, { ...p, kind: 'counselling' }));
  if (opts.counselling !== undefined) await assignConsultant(world.b, m.memberId, world.consultant.staffId);
  return Object.assign(m, { pkgs, counselling });
}

// -------------------------------------------------------------------------------------------------------- http

async function post(
  world: BookingWorld,
  actor: Actor,
  role: string,
  body: Record<string, unknown>,
  opts: { key?: string | null } = {},
): Promise<Res> {
  const headers: Record<string, string> = {
    authorization: `Bearer ${await tokenFor(actor)}`,
    'content-type': 'application/json',
    'x-acting-role': role,
  };
  if (opts.key !== null) headers['idempotency-key'] = opts.key ?? randomUUID();
  const res = await app.request(`/api/v1/branches/${world.b.branchId}/appointments`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const json = (await res.json()) as Json;
  expect(JSON.stringify(json)).not.toContain(world.b.orgId);
  expect(JSON.stringify(json)).not.toContain('organization_id');
  return { status: res.status, body: json };
}

function expectProblem(res: Res, status: number, code: string): void {
  expect({ status: res.status, code: res.body['code'] }).toEqual({ status, code });
}

const typeBody = (world: BookingWorld, startsAt: string, extra: Record<string, unknown> = {}) => ({
  provider_staff_id: world.trainerA.staffId,
  appointment_type_id: world.typeT,
  starts_at: startsAt,
  ...extra,
});
const staffBody = (world: BookingWorld, m: MemberPerson, startsAt: string, extra: Record<string, unknown> = {}) =>
  typeBody(world, startsAt, { member_id: m.memberId, ...extra });
const meetingBody = (world: BookingWorld, m: MemberPerson, startsAt: string, extra: Record<string, unknown> = {}) => ({
  member_id: m.memberId,
  provider_staff_id: world.consultant.staffId,
  appointment_type_id: world.typeC,
  starts_at: startsAt,
  ...extra,
});

// ------------------------------------------------------------------------------------------------------ database

async function trail(appointmentId: string) {
  const ledger = await owner`
    select entry_kind, delta::int as delta, package_id::text as package_id, override_id::text as override_id,
           actor_role, actor_user_id::text as actor_user_id, actor_staff_id::text as actor_staff_id,
           actor_session_id::text as actor_session_id, operation_id::text as operation_id, reason
    from app.credit_ledger where appointment_id = ${appointmentId}`;
  const events = await owner`
    select event_kind, appointment_version::int as version, actor_role, actor_user_id::text as actor_user_id,
           actor_staff_id::text as actor_staff_id, actor_session_id::text as actor_session_id,
           operation_id::text as operation_id, before_redacted, after_redacted
    from app.appointment_events where appointment_id = ${appointmentId}`;
  const outbox = await owner`
    select event_kind, state, attempts::int as attempts, aggregate_kind, aggregate_version::int as version,
           payload_version::int as payload_version, payload, dedup_key, lease_owner, lease_until, processed_at,
           last_error_code
    from app.outbox_events where aggregate_id = ${appointmentId}`;
  return { ledger, events, outbox };
}
const used = async (pkg: string): Promise<number> =>
  (await owner`select used::int as used from app.workout_packages where id = ${pkg}`)[0]!['used'] as number;

/** Everything a member's bookings may have left behind, counted without going through the appointment ids. */
async function leftovers(memberId: string) {
  const [r] = await owner`
    select
      (select count(*)::int from app.appointments where member_id = ${memberId}) as appointments,
      (select count(*)::int from app.credit_ledger where member_id = ${memberId} and entry_kind <> 'opening') as ledger,
      (select count(*)::int from app.appointment_events e join app.appointments a on a.id = e.appointment_id
        where a.member_id = ${memberId}) as events,
      (select count(*)::int from app.outbox_events where payload->>'member_id' = ${memberId}) as outbox,
      (select count(*)::int from app.credit_overrides where member_id = ${memberId}) as overrides`;
  return r as { appointments: number; ledger: number; events: number; outbox: number; overrides: number };
}

const instantOf = (s: string): Temporal.Instant => Temporal.Instant.from(s);

// =============================================================================================================
describe('POST /appointments: a member books', () => {
  it('books the assigned trainer in a published slot: 201, one consume ledger row, package +1, one event, one outbox row', async () => {
    const m = await newMember(w);
    const slot = await publishedSlot(w);
    const res = await post(w, m, 'member', typeBody(w, slot.startsAt));
    expect(res.status).toBe(201);
    const a = res.body['data'];
    expect(typeof res.body['operation_id']).toBe('string');
    expect(a).toMatchObject({
      status: 'confirmed',
      version: 1,
      duration_minutes: 60,
      member: { id: m.memberId },
      provider: { staff_id: w.trainerA.staffId, kind: 'trainer' },
      type: { id: w.typeT },
      credit: { source: 'package', package_id: m.pkgs[0], returned: false },
    });
    expect(instantOf(a['starts_at']).equals(instantOf(slot.startsAt))).toBe(true);
    expect(instantOf(a['ends_at']).equals(instantOf(slot.startsAt).add({ minutes: 60 }))).toBe(true);
    expect(a).not.toHaveProperty('created_by'); // staff-only field

    expect(await used(m.pkgs[0]!)).toBe(1);
    const t = await trail(a['id']);
    expect(t.ledger).toHaveLength(1);
    expect(t.ledger[0]).toMatchObject({
      entry_kind: 'consume',
      delta: -1,
      package_id: m.pkgs[0],
      override_id: null,
      actor_role: 'member',
      actor_user_id: m.accountId,
      actor_staff_id: null,
      operation_id: res.body['operation_id'],
    });
    expect(t.events).toHaveLength(1);
    expect(t.events[0]).toMatchObject({
      event_kind: 'created',
      version: 1,
      actor_role: 'member',
      actor_user_id: m.accountId,
      operation_id: res.body['operation_id'],
      before_redacted: null,
    });
    expect(t.outbox).toHaveLength(1);
    expect(t.outbox[0]).toMatchObject({
      event_kind: 'appointment.created',
      aggregate_kind: 'appointment',
      state: 'pending',
      attempts: 0,
      version: 1,
      lease_owner: null,
      lease_until: null,
      processed_at: null,
      last_error_code: null,
    });
    const [row] = await owner`
      select availability_window_id::text as window_id, availability_period_id::text as period_id, kind,
             created_by_role, created_by_staff_id, created_by_account_id::text as account,
             type_name_he_snapshot, color_snapshot
      from app.appointments where id = ${a['id']}`;
    expect(row).toMatchObject({
      window_id: slot.windowId,
      period_id: w.perA1,
      kind: 'trainer_session',
      created_by_role: 'member',
      created_by_staff_id: null,
      account: m.accountId,
    });
    expect(row!['type_name_he_snapshot']).not.toBe('');
  });

  it('a member that is not the assigned trainer is TRAINER_NOT_ASSIGNED', async () => {
    const m = await newMember(w);
    const res = await post(w, m, 'member', { ...typeBody(w, at(MON, '09:00')), provider_staff_id: w.trainerB.staffId });
    expectProblem(res, 422, 'TRAINER_NOT_ASSIGNED');
    expect(await leftovers(m.memberId)).toMatchObject({ appointments: 0, ledger: 0 });
  });

  it('a member without a trainer is TRAINER_NOT_ASSIGNED', async () => {
    const m = await newMember(w, { trainer: null });
    expectProblem(await post(w, m, 'member', typeBody(w, at(MON, '09:00'))), 422, 'TRAINER_NOT_ASSIGNED');
  });

  it('draft-only time is PERIOD_UNPUBLISHED; a gap inside a published period is OUTSIDE_AVAILABILITY', async () => {
    const m = await newMember(w);
    expectProblem(await post(w, m, 'member', typeBody(w, at(DRAFT_MON, '09:00'))), 422, 'PERIOD_UNPUBLISHED');
    await publishedSlot(w); // some published time exists on the period, but not at Thursday 20:00
    expectProblem(await post(w, m, 'member', typeBody(w, at(THU, '20:00'))), 422, 'OUTSIDE_AVAILABILITY');
    // a session that does not fit the window it starts in
    const slot = await publishedSlot(w);
    const half = instantOf(slot.startsAt).add({ minutes: 30 }).toZonedDateTimeISO('Asia/Jerusalem');
    const late = `${half.toPlainDate().toString()}T${hhmm(half.hour, half.minute)}:00+02:00`;
    expectProblem(await post(w, m, 'member', typeBody(w, late)), 422, 'OUTSIDE_AVAILABILITY');
    expect((await leftovers(m.memberId)).appointments).toBe(0);
  });

  it('inside the trainer notice is NOTICE_TOO_SHORT; exactly the notice is enough', async () => {
    const m = await newMember(w);
    // now is Sunday 08:00 local and the notice 6 hours: Sunday 10:00 is too soon
    await addWindow(w.b, w.perA1, w.trainerA.staffId, at(SUN, '10:00'), at(SUN, '11:00'));
    expectProblem(await post(w, m, 'member', typeBody(w, at(SUN, '10:00'))), 422, 'NOTICE_TOO_SHORT');
    // 14:00 is exactly 6 hours ahead
    await addWindow(w.b, w.perA1, w.trainerA.staffId, at(SUN, '14:00'), at(SUN, '15:00'));
    const ok = await post(w, m, 'member', typeBody(w, at(SUN, '14:00')));
    expect(ok.status).toBe(201);
  });

  it('notice and the past are judged by the clock read after the locks, not by the request start (C3)', async () => {
    // reading 1 is the request start (Sunday 08:00 local), reading 2 the one taken once the locks are held (10:30 local)
    const readings = ['2027-01-03T06:00:00Z', '2027-01-03T08:30:00Z'];
    const scripted = () => {
      let i = 0;
      return () => readings[Math.min(i++, readings.length - 1)]!;
    };
    const memberSlot = at(SUN, '16:00'); // 7h after the request start (notice 6h ok), 5.5h after the post-lock reading
    await addWindow(w.b, w.perA1, w.trainerA.staffId, memberSlot, at(SUN, '17:00'));
    const staffSlot = at(SUN, '09:00'); // after the request start, before the post-lock reading
    await addWindow(w.b, w.perA1, w.trainerA.staffId, staffSlot, at(SUN, '10:00'));
    const m = await newMember(w);
    clock = scripted();
    try {
      expectProblem(await post(w, m, 'member', typeBody(w, memberSlot)), 422, 'NOTICE_TOO_SHORT');
    } finally {
      clock = () => nowIso;
    }
    clock = scripted();
    try {
      expectProblem(await post(w, w.manager, 'manager', staffBody(w, m, staffSlot)), 422, 'OUTSIDE_AVAILABILITY');
    } finally {
      clock = () => nowIso;
    }
    expect(await leftovers(m.memberId)).toMatchObject({ appointments: 0, ledger: 0 });
    // with a steady clock both are bookable
    expect((await post(w, m, 'member', typeBody(w, memberSlot))).status).toBe(201);
  });

  it('without an injected clock the post-lock reading is the database clock', async () => {
    const reading = await db.transaction((tx) => dbClock(tx));
    expect(Math.abs(reading.epochMilliseconds - Date.now())).toBeLessThan(60_000);
  });

  it('a trainer without a configured notice is NOTICE_NOT_CONFIGURED (503)', async () => {
    const m = await newMember(w, { trainer: w.trainerB });
    const res = await post(w, m, 'member', { ...typeBody(w, at(MON, '10:00')), provider_staff_id: w.trainerB.staffId });
    expectProblem(res, 503, 'NOTICE_NOT_CONFIGURED');
  });

  it('overlapping the member\'s own confirmed appointment is MEMBER_SELF_BOOKING_OVERLAP, with no bypass', async () => {
    const m = await newMember(w);
    const slot = await publishedSlot(w);
    await bookConsultantMeeting(owner, w.b, {
      memberId: m.memberId, staffId: w.consultant.staffId, profileId: w.profC, typeId: w.typeC, periodId: w.perC1,
      startsAt: slot.startsAt, minutes: 30, accountId: w.consultant.accountId,
    });
    const res = await post(w, m, 'member', typeBody(w, slot.startsAt));
    expectProblem(res, 409, 'MEMBER_SELF_BOOKING_OVERLAP');
    expect(res.body).not.toHaveProperty('overlap_confirmation');
    expect(await used(m.pkgs[0]!)).toBe(0);
  });

  it('an inactive member is MEMBER_INACTIVE', async () => {
    const slot = await publishedSlot(w);
    expectProblem(await post(w, w.mInactive, 'member', typeBody(w, slot.startsAt)), 422, 'MEMBER_INACTIVE');
  });

  it("a member whose membership expires on the session's local date is booked; the next local day is MEMBER_INACTIVE", async () => {
    const m = await newMember(w);
    await owner`update app.member_records set membership_expires_on = ${WED} where id = ${m.memberId}`;
    // 22:00 local on the expiry date (the session ends at closing, 23:00) is inside it; 00:15 local on the next day is outside it
    const lateWed = at(WED, '22:00');
    const earlyThu = at(THU, '00:15');
    await addWindow(w.b, w.perA1, w.trainerA.staffId, at(WED, '22:00'), at(WED, '23:00'));
    await addWindow(w.b, w.perA1, w.trainerA.staffId, at(THU, '00:00'), at(THU, '01:00'));
    expectProblem(await post(w, m, 'member', typeBody(w, earlyThu)), 422, 'MEMBER_INACTIVE');
    expect((await post(w, m, 'member', typeBody(w, lateWed))).status).toBe(201);
  });

  it('no credit is NO_CREDIT; only an expired package is PACKAGE_EXPIRED', async () => {
    const slot = await publishedSlot(w);
    expectProblem(await post(w, w.mNoCredit, 'member', typeBody(w, slot.startsAt)), 422, 'NO_CREDIT');
    const expired = await newMember(w, { packages: [{ count: 3, expiresOn: '2027-01-05' }] });
    expectProblem(await post(w, expired, 'member', typeBody(w, slot.startsAt)), 422, 'PACKAGE_EXPIRED');
    expect(await used(expired.pkgs[0]!)).toBe(0);
    expect((await leftovers(expired.memberId)).appointments).toBe(0);
    // expiry is inclusive on the start date (Asia/Jerusalem)
    const edge = await newMember(w, { packages: [{ count: 3, expiresOn: slot.startsAt.slice(0, 10) }] });
    expect((await post(w, edge, 'member', typeBody(w, slot.startsAt))).status).toBe(201);
  });

  it('an off-grid start is INVALID_REQUEST with field_errors.starts_at = off_grid', async () => {
    const m = await newMember(w);
    const slot = await publishedSlot(w);
    const off = instantOf(slot.startsAt).add({ minutes: 15 }).toString();
    const res = await post(w, m, 'member', typeBody(w, off));
    expectProblem(res, 400, 'INVALID_REQUEST');
    expect(res.body['field_errors']).toEqual([{ field: 'starts_at', message: 'off_grid' }]);
    const seconds = await post(w, m, 'member', typeBody(w, slot.startsAt.replace(':00+02:00', ':30+02:00')));
    expect(seconds.body['field_errors']).toEqual([{ field: 'starts_at', message: 'off_grid' }]);
  });

  it('a starts_at that matches the pattern but is not a real instant is INVALID_REQUEST, not a 5xx (C6)', async () => {
    const m = await newMember(w);
    for (const bad of ['2027-02-30T10:00:00Z', '2027-13-01T10:00:00+02:00', '2027-01-03T25:00:00Z', '2027-01-03T10:61:00Z']) {
      const res = await post(w, m, 'member', typeBody(w, bad));
      expectProblem(res, 400, 'INVALID_REQUEST');
      expect(res.body['field_errors']).toEqual([{ field: 'starts_at', message: expect.any(String) }]);
    }
    const staff = await post(w, w.manager, 'manager', staffBody(w, m, '2027-02-30T10:00:00Z'));
    expectProblem(staff, 400, 'INVALID_REQUEST');
    expect(staff.body['field_errors'][0]['field']).toBe('starts_at');
  });

  it('duration_minutes and credit_override are INVALID_REQUEST for a member; another member id is FORBIDDEN', async () => {
    const m = await newMember(w);
    const other = await newMember(w);
    const slot = await publishedSlot(w);
    const d = await post(w, m, 'member', typeBody(w, slot.startsAt, { duration_minutes: 60 }));
    expectProblem(d, 400, 'INVALID_REQUEST');
    expect(d.body['field_errors']).toEqual([{ field: 'duration_minutes', message: expect.any(String) }]);
    const o = await post(w, m, 'member', typeBody(w, slot.startsAt, { credit_override: { reason: 'free' } }));
    expectProblem(o, 400, 'INVALID_REQUEST');
    expect(o.body['field_errors']).toEqual([{ field: 'credit_override', message: expect.any(String) }]);
    expectProblem(await post(w, m, 'member', typeBody(w, slot.startsAt, { member_id: other.memberId })), 403, 'FORBIDDEN');
    // its own id is accepted
    expect((await post(w, m, 'member', typeBody(w, slot.startsAt, { member_id: m.memberId }))).status).toBe(201);
  });

  it('a member cannot book a consultant meeting or a disabled type', async () => {
    const m = await newMember(w);
    const res = await post(w, m, 'member', { ...meetingBody(w, m, meetingSlot(w)) });
    expect([403, 404]).toContain(res.status);
    const off = await post(w, m, 'member', typeBody(w, at(THU, '12:00'), { appointment_type_id: w.typeOff }));
    expectProblem(off, 404, 'NOT_FOUND');
  });

  it('a slot the provider already holds is SLOT_UNAVAILABLE and leaves no debit', async () => {
    const m = await newMember(w);
    // trainer A already has Monday 08:00-09:00 (published window 08:00-12:00)
    const res = await post(w, m, 'member', typeBody(w, at(MON, '08:00')));
    expectProblem(res, 409, 'SLOT_UNAVAILABLE');
    expect(await used(m.pkgs[0]!)).toBe(0);
    expect(await leftovers(m.memberId)).toEqual({ appointments: 0, ledger: 0, events: 0, outbox: 0, overrides: 0 });
  });
});

// =============================================================================================================
describe('POST /appointments: staff book', () => {
  it('a trainer books a trainee in draft time: 201, no window id, created by the trainer', async () => {
    const m = await newMember(w);
    const start = draftSlot(w);
    const res = await post(w, w.trainerA, 'trainer', staffBody(w, m, start, { duration_minutes: 30 }));
    expect(res.status).toBe(201);
    expect(res.body['data']).toMatchObject({
      duration_minutes: 30,
      created_by: { actor_id: w.trainerA.staffId, role: 'trainer' },
    });
    const [row] = await owner`
      select availability_window_id, availability_period_id::text as period_id, created_by_role,
             created_by_staff_id::text as staff
      from app.appointments where id = ${res.body['data']['id']}`;
    expect(row).toMatchObject({ availability_window_id: null, period_id: w.perA2, created_by_role: 'trainer', staff: w.trainerA.staffId });
    const t = await trail(res.body['data']['id']);
    expect(t.ledger[0]).toMatchObject({ entry_kind: 'consume', actor_role: 'trainer', actor_staff_id: w.trainerA.staffId });
    expect(t.events[0]).toMatchObject({ actor_role: 'trainer', actor_staff_id: w.trainerA.staffId });
    expect(await used(m.pkgs[0]!)).toBe(1);
  });

  it('a trainer cannot book a non-trainee, or its own trainee with another provider', async () => {
    const stranger = await newMember(w, { trainer: w.trainerB });
    expectProblem(await post(w, w.trainerA, 'trainer', staffBody(w, stranger, draftSlot(w), { duration_minutes: 30 })), 403, 'FORBIDDEN');
    const trainee = await newMember(w);
    const other = await post(w, w.trainerA, 'trainer', {
      ...staffBody(w, trainee, at(MON, '09:00')),
      provider_staff_id: w.trainerB.staffId,
    });
    expectProblem(other, 403, 'FORBIDDEN');
    expect((await leftovers(stranger.memberId)).appointments).toBe(0);
    expect((await leftovers(trainee.memberId)).appointments).toBe(0);
  });

  it('a consultant books a trainer session and a counselling meeting (D240); a trainer cannot book the meeting', async () => {
    const m = await newMember(w, { counselling: [{ count: 3 }] });
    const res = await post(w, w.consultant, 'consultant', staffBody(w, m, draftSlot(w), { duration_minutes: 30 }));
    expect(res.status).toBe(201);
    expect((await trail(res.body['data']['id'])).ledger[0]).toMatchObject({ entry_kind: 'consume', actor_role: 'consultant' });
    const start = meetingSlot(w);
    const meeting = await post(w, w.consultant, 'consultant', meetingBody(w, m, start));
    expect(meeting.status, JSON.stringify(meeting.body)).toBe(201);
    expect((await trail(meeting.body['data']['id'])).ledger[0]).toMatchObject({ entry_kind: 'consume', actor_role: 'consultant', package_id: m.counselling[0] });
    expectProblem(await post(w, w.trainerA, 'trainer', meetingBody(w, m, start)), 403, 'FORBIDDEN');
  });

  it('a receptionist books a consultant meeting: 201 with one counselling consume row; a trainer session is FORBIDDEN', async () => {
    const m = await newMember(w, { counselling: [{ count: 3 }] });
    const res = await post(w, w.receptionist, 'receptionist', meetingBody(w, m, meetingSlot(w)));
    expect(res.status).toBe(201);
    const a = res.body['data'];
    expect(a).toMatchObject({
      duration_minutes: 30,
      provider: { kind: 'consultant' },
      created_by: { role: 'receptionist' },
      unfunded_legacy: false,
      credit: { source: 'package', package_id: m.counselling[0], returned: false },
    });
    const t = await trail(a['id']);
    expect(t.ledger).toHaveLength(1);
    expect(t.ledger[0]).toMatchObject({ entry_kind: 'consume', package_id: m.counselling[0], actor_role: 'receptionist' });
    expect(t.events).toHaveLength(1);
    expect(t.outbox).toHaveLength(1);
    expect(await used(m.counselling[0]!)).toBe(1);
    expect(await used(m.pkgs[0]!)).toBe(0); // the personal package is not touched
    expectProblem(await post(w, w.receptionist, 'receptionist', staffBody(w, m, draftSlot(w), { duration_minutes: 30 })), 403, 'FORBIDDEN');
  });

  it('a manager books either kind; a provider without a matching enabled profile is PROVIDER_UNAVAILABLE', async () => {
    const m = await newMember(w, { counselling: [{ count: 3 }] });
    const t = await post(w, w.manager, 'manager', staffBody(w, m, draftSlot(w), { duration_minutes: 30 }));
    expect(t.status).toBe(201);
    expect(t.body['data']).toMatchObject({ created_by: { role: 'manager' } });
    const c = await post(w, w.manager, 'manager', meetingBody(w, m, meetingSlot(w)));
    expect(c.status).toBe(201);
    // the consultant has no trainer profile; the trainer has no consultant profile
    const noProfile = await post(w, w.manager, 'manager', { ...staffBody(w, m, draftSlot(w), { duration_minutes: 30 }), provider_staff_id: w.consultant.staffId });
    expectProblem(noProfile, 422, 'PROVIDER_UNAVAILABLE');
    const wrongKind = await post(w, w.manager, 'manager', { ...meetingBody(w, m, meetingSlot(w)), provider_staff_id: w.trainerA.staffId });
    expectProblem(wrongKind, 422, 'PROVIDER_UNAVAILABLE');
    await owner`update app.provider_profiles set enabled = false where id = ${w.profB}`;
    try {
      const disabled = await post(w, w.manager, 'manager', { ...staffBody(w, m, at(MON, '09:00')), provider_staff_id: w.trainerB.staffId });
      expectProblem(disabled, 422, 'PROVIDER_UNAVAILABLE');
    } finally {
      await owner`update app.provider_profiles set enabled = true where id = ${w.profB}`;
    }
  });

  describe('provider eligibility: active staff with a live grant of the matching kind (C2)', () => {
    const setState = (staffId: string, state: string) => owner`update app.staff_members set state = ${state} where id = ${staffId}`;
    const setGrant = (staffId: string, role: string, revoked: boolean) =>
      owner`
        update app.staff_role_grants set revoked_at = ${revoked ? new Date() : null}
        where staff_id = ${staffId} and role = ${role} and branch_id = ${w.b.branchId}`;

    it('staff: a disabled provider or a revoked grant is PROVIDER_UNAVAILABLE; restored, it books', async () => {
      const m = await newMember(w);
      const slot = (await publishedSlot(w)).startsAt; // the draft period has only six slots, other tests need them
      await setState(w.trainerA.staffId, 'disabled');
      try {
        expectProblem(await post(w, w.manager, 'manager', staffBody(w, m, slot, { duration_minutes: 30 })), 422, 'PROVIDER_UNAVAILABLE');
      } finally {
        await setState(w.trainerA.staffId, 'active');
      }
      await setGrant(w.trainerA.staffId, 'trainer', true);
      try {
        expectProblem(await post(w, w.manager, 'manager', staffBody(w, m, slot, { duration_minutes: 30 })), 422, 'PROVIDER_UNAVAILABLE');
      } finally {
        await setGrant(w.trainerA.staffId, 'trainer', false);
      }
      expect((await post(w, w.manager, 'manager', staffBody(w, m, slot, { duration_minutes: 30 }))).status).toBe(201);
    });

    it('staff: a consultant whose consultant grant is revoked cannot be booked', async () => {
      const m = await newMember(w);
      await setGrant(w.consultant.staffId, 'consultant', true);
      try {
        expectProblem(await post(w, w.manager, 'manager', meetingBody(w, m, meetingSlot(w))), 422, 'PROVIDER_UNAVAILABLE');
      } finally {
        await setGrant(w.consultant.staffId, 'consultant', false);
      }
    });

    it('a member whose assigned trainer is disabled, or lost the trainer grant, gets PROVIDER_UNAVAILABLE', async () => {
      const m = await newMember(w);
      const slot = await publishedSlot(w);
      await setState(w.trainerA.staffId, 'disabled');
      try {
        expectProblem(await post(w, m, 'member', typeBody(w, slot.startsAt)), 422, 'PROVIDER_UNAVAILABLE');
      } finally {
        await setState(w.trainerA.staffId, 'active');
      }
      await setGrant(w.trainerA.staffId, 'trainer', true);
      try {
        expectProblem(await post(w, m, 'member', typeBody(w, slot.startsAt)), 422, 'PROVIDER_UNAVAILABLE');
      } finally {
        await setGrant(w.trainerA.staffId, 'trainer', false);
      }
      expect(await leftovers(m.memberId)).toMatchObject({ appointments: 0, ledger: 0 });
      expect((await post(w, m, 'member', typeBody(w, slot.startsAt))).status).toBe(201);
    });
  });

  it('a published window is clipped to the current branch hours: special hours set after publication apply (C5, D153)', async () => {
    const m = await newMember(w);
    await addWindow(w.b, w.perB1, w.trainerB.staffId, at(TUE, '06:00'), at(TUE, '23:00'));
    await seedSpecialHours(w.b, { date: TUE, closed: false, windows: [['10:00', '12:00']] });
    const body = (hhmm: string) => ({ ...staffBody(w, m, at(TUE, hhmm)), provider_staff_id: w.trainerB.staffId });
    // before the special hours existed 09:00 was inside the published window; now it is outside the branch hours
    expectProblem(await post(w, w.manager, 'manager', body('09:00')), 422, 'OUTSIDE_BRANCH_HOURS');
    expectProblem(await post(w, w.manager, 'manager', body('12:00')), 422, 'OUTSIDE_BRANCH_HOURS');
    expect(await leftovers(m.memberId)).toMatchObject({ appointments: 0, ledger: 0 });
    const ok = await post(w, w.manager, 'manager', body('10:00'));
    expect(ok.status).toBe(201);
    expect(ok.body['data']).toMatchObject({ starts_at: '2027-01-05T08:00:00Z' });
  });

  it('staff need member_id; the duration is a positive multiple of 15 up to 240', async () => {
    const m = await newMember(w);
    const missing = await post(w, w.manager, 'manager', typeBody(w, draftSlot(w)));
    expectProblem(missing, 400, 'INVALID_REQUEST');
    expect(missing.body['field_errors']).toEqual([{ field: 'member_id', message: expect.any(String) }]);
    for (const bad of [0, 10, 20, 255, 15.5, -15]) {
      expectProblem(await post(w, w.manager, 'manager', staffBody(w, m, draftSlot(w), { duration_minutes: bad })), 400, 'INVALID_REQUEST');
    }
    const long = await post(w, w.manager, 'manager', staffBody(w, m, at(DRAFT_MON, '09:00'), { duration_minutes: 180 }));
    // 09:00-12:00 is the whole template window; whether 09:00 is free depends on the other tests, so only the shape is checked
    expect([201, 409]).toContain(long.status);
  });

  it('staff cannot book the past, a gap in a draft period, or a period that does not exist', async () => {
    const m = await newMember(w);
    await addWindow(w.b, w.perA1, w.trainerA.staffId, at(SUN, '06:00'), at(SUN, '07:00'));
    // Sunday 06:00 local is before "now" (08:00) even though a published window covers it
    expectProblem(await post(w, w.manager, 'manager', staffBody(w, m, at(SUN, '06:00'))), 422, 'OUTSIDE_AVAILABILITY');
    // the template window is Monday 09:00-12:00; 13:00 is outside it
    expectProblem(await post(w, w.manager, 'manager', staffBody(w, m, at(DRAFT_MON, '13:00'), { duration_minutes: 30 })), 422, 'OUTSIDE_AVAILABILITY');
    // no period at all two months out
    expectProblem(await post(w, w.manager, 'manager', staffBody(w, m, at('2027-03-08', '10:00'))), 422, 'PERIOD_UNPUBLISHED');
    expect((await leftovers(m.memberId)).appointments).toBe(0);
  });

  it('a start that is not the staff\'s: unknown member and member of another branch are NOT_FOUND', async () => {
    const res = await post(w, w.manager, 'manager', { ...typeBody(w, draftSlot(w), { duration_minutes: 30 }), member_id: randomUUID() });
    expectProblem(res, 404, 'NOT_FOUND');
  });
});

// =============================================================================================================
describe('POST /appointments: request shape', () => {
  it('an unknown field, a bad id and an offset-less start are INVALID_REQUEST', async () => {
    const m = await newMember(w);
    const slot = await publishedSlot(w);
    const unknown = await post(w, m, 'member', typeBody(w, slot.startsAt, { color: 'red' }));
    expectProblem(unknown, 400, 'INVALID_REQUEST');
    expect(unknown.body['field_errors']).toEqual([{ field: 'color', message: 'Unknown field.' }]);
    expectProblem(await post(w, m, 'member', { ...typeBody(w, slot.startsAt), provider_staff_id: 'nope' }), 400, 'INVALID_REQUEST');
    expectProblem(await post(w, m, 'member', typeBody(w, '2027-01-07T08:00:00')), 400, 'INVALID_REQUEST');
    expectProblem(await post(w, m, 'member', { provider_staff_id: w.trainerA.staffId }), 400, 'INVALID_REQUEST');
    expectProblem(await post(w, w.manager, 'manager', staffBody(w, m, slot.startsAt, { credit_override: { reason: '  ' } })), 400, 'INVALID_REQUEST');
    expect((await leftovers(m.memberId)).appointments).toBe(0);
  });

  it('the Idempotency-Key is required', async () => {
    const m = await newMember(w);
    const slot = await publishedSlot(w);
    expectProblem(await post(w, m, 'member', typeBody(w, slot.startsAt), { key: null }), 400, 'IDEMPOTENCY_KEY_REQUIRED');
  });

  it('the same key replays the 201 without a second debit; another body under that key is IDEMPOTENCY_CONFLICT', async () => {
    const m = await newMember(w);
    const slot = await publishedSlot(w);
    const key = randomUUID();
    const first = await post(w, m, 'member', typeBody(w, slot.startsAt), { key });
    expect(first.status).toBe(201);
    const again = await post(w, m, 'member', typeBody(w, slot.startsAt), { key });
    expect(again.status).toBe(201);
    expect(again.body['data']).toEqual(first.body['data']);
    expect(again.body['operation_id']).toBe(first.body['operation_id']);
    expect(await used(m.pkgs[0]!)).toBe(1);
    expect(await leftovers(m.memberId)).toMatchObject({ appointments: 1, ledger: 1, events: 1, outbox: 1 });
    const other = await publishedSlot(w);
    expectProblem(await post(w, m, 'member', typeBody(w, other.startsAt), { key }), 409, 'IDEMPOTENCY_CONFLICT');
  });

  it('a rejection is replayed under the same key', async () => {
    const slot = await publishedSlot(w);
    const key = randomUUID();
    const first = await post(w, w.mNoCredit, 'member', typeBody(w, slot.startsAt), { key });
    expectProblem(first, 422, 'NO_CREDIT');
    const again = await post(w, w.mNoCredit, 'member', typeBody(w, slot.startsAt), { key });
    expectProblem(again, 422, 'NO_CREDIT');
  });
});

// =============================================================================================================
describe('POST /appointments: overlap acknowledgment', () => {
  async function withConflict(world: BookingWorld, minutes = 30) {
    const m = await newMember(world);
    const slot = await publishedSlot(world);
    const conflict = await bookConsultantMeeting(owner, world.b, {
      memberId: m.memberId, staffId: world.consultant.staffId, profileId: world.profC, typeId: world.typeC,
      periodId: world.perC1, startsAt: slot.startsAt, minutes, accountId: world.consultant.accountId,
    });
    return { m, slot, conflict };
  }

  it('without a token: 409 with the conflicting appointments and a token; with it: 201', async () => {
    const { m, slot, conflict } = await withConflict(w);
    const first = await post(w, w.manager, 'manager', staffBody(w, m, slot.startsAt));
    expectProblem(first, 409, 'MEMBER_OVERLAP_CONFIRMATION_REQUIRED');
    expect(first.body['conflicts']).toEqual([
      {
        appointment_id: conflict,
        starts_at: expect.any(String),
        ends_at: expect.any(String),
      },
    ]);
    expect(instantOf(first.body['conflicts'][0]['starts_at']).equals(instantOf(slot.startsAt))).toBe(true);
    expect(instantOf(first.body['conflicts'][0]['ends_at']).equals(instantOf(slot.startsAt).add({ minutes: 30 }))).toBe(true);
    const token = first.body['overlap_confirmation'] as string;
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await used(m.pkgs[0]!)).toBe(0);

    const confirmed = await post(w, w.manager, 'manager', staffBody(w, m, slot.startsAt, { overlap_confirmation: token }));
    expect(confirmed.status).toBe(201);
    expect(await used(m.pkgs[0]!)).toBe(1);
  });

  it('the token is stable for the same conflict set, and a changed conflict set asks again', async () => {
    const { m, slot, conflict } = await withConflict(w);
    const a = await post(w, w.manager, 'manager', staffBody(w, m, slot.startsAt));
    const b = await post(w, w.manager, 'manager', staffBody(w, m, slot.startsAt));
    expect(b.body['overlap_confirmation']).toBe(a.body['overlap_confirmation']);

    // the conflicting appointment changed (version bump): the old acknowledgment no longer matches
    await owner`update app.appointments set version = version + 1 where id = ${conflict}`;
    const stale = await post(w, w.manager, 'manager', staffBody(w, m, slot.startsAt, { overlap_confirmation: a.body['overlap_confirmation'] }));
    expectProblem(stale, 409, 'MEMBER_OVERLAP_CONFIRMATION_REQUIRED');
    expect(stale.body['overlap_confirmation']).not.toBe(a.body['overlap_confirmation']);

    // a second conflict appears
    await bookConsultantMeeting(owner, w.b, {
      memberId: m.memberId, staffId: w.consultant.staffId, profileId: w.profC, typeId: w.typeC, periodId: w.perC1,
      startsAt: instantOf(slot.startsAt).add({ minutes: 30 }).toString(), minutes: 30, accountId: w.consultant.accountId,
    });
    const more = await post(w, w.manager, 'manager', staffBody(w, m, slot.startsAt, { overlap_confirmation: stale.body['overlap_confirmation'] }));
    expectProblem(more, 409, 'MEMBER_OVERLAP_CONFIRMATION_REQUIRED');
    expect(more.body['conflicts']).toHaveLength(2);
    const ok = await post(w, w.manager, 'manager', staffBody(w, m, slot.startsAt, { overlap_confirmation: more.body['overlap_confirmation'] }));
    expect(ok.status).toBe(201);
  });

  it('a token is bound to the requested range and the member', async () => {
    const one = await withConflict(w);
    const two = await withConflict(w);
    const t1 = (await post(w, w.manager, 'manager', staffBody(w, one.m, one.slot.startsAt))).body['overlap_confirmation'] as string;
    // another member's slot with the first member's token
    expectProblem(
      await post(w, w.manager, 'manager', staffBody(w, two.m, two.slot.startsAt, { overlap_confirmation: t1 })),
      409,
      'MEMBER_OVERLAP_CONFIRMATION_REQUIRED',
    );
    // the same member and a different duration
    expectProblem(
      await post(w, w.manager, 'manager', staffBody(w, one.m, one.slot.startsAt, { duration_minutes: 30, overlap_confirmation: t1 })),
      409,
      'MEMBER_OVERLAP_CONFIRMATION_REQUIRED',
    );
    // garbage is not a token
    expectProblem(
      await post(w, w.manager, 'manager', staffBody(w, one.m, one.slot.startsAt, { overlap_confirmation: 'x'.repeat(43) })),
      409,
      'MEMBER_OVERLAP_CONFIRMATION_REQUIRED',
    );
  });

  it('a token for a member without conflicts changes nothing', async () => {
    const m = await newMember(w);
    const slot = await publishedSlot(w);
    const res = await post(w, w.manager, 'manager', staffBody(w, m, slot.startsAt, { overlap_confirmation: 'x'.repeat(43) }));
    expect(res.status).toBe(201);
  });

  /** A confirmed trainer session of trainer B for the member (a receptionist cannot read it) on a fresh published window. */
  async function hiddenTrainerSession(m: Seeded, start: string): Promise<string> {
    const windowId = await addWindow(w.b, w.perB1, w.trainerB.staffId, start, instantOf(start).add({ minutes: 60 }).toString());
    return bookTrainerSession(owner, w.b, {
      packageId: m.pkgs[0]!, memberId: m.memberId, staffId: w.trainerB.staffId, profileId: w.profB, typeId: w.typeT,
      periodId: w.perB1, startsAt: start, minutes: 60, accountId: w.trainerB.accountId, windowId,
    });
  }

  it('a receptionist booking a meeting over a trainer session it cannot read: 409 with times and no id; with the token 201 (C1)', async () => {
    const m = await newMember(w, { trainer: w.trainerB, counselling: [{ count: 3 }] });
    const start = meetingSlot(w);
    meetingSlot(w); // the hidden session is an hour long: skip the next half hour so the windows never overlap
    const hidden = await hiddenTrainerSession(m, start);
    const first = await post(w, w.receptionist, 'receptionist', meetingBody(w, m, start));
    expectProblem(first, 409, 'MEMBER_OVERLAP_CONFIRMATION_REQUIRED');
    expect(first.body['conflicts']).toHaveLength(1);
    const c = first.body['conflicts'][0];
    expect(Object.keys(c).sort()).toEqual(['ends_at', 'starts_at']); // hidden from the receptionist: no appointment_id
    expect(instantOf(c['starts_at']).equals(instantOf(start))).toBe(true);
    expect(instantOf(c['ends_at']).equals(instantOf(start).add({ minutes: 60 }))).toBe(true);
    expect(JSON.stringify(first.body)).not.toContain(hidden);
    const token = first.body['overlap_confirmation'] as string;

    // the token binds the hidden conflict's version too: a change to it asks again, and the fresh token works
    await owner`update app.appointments set cancel_reason = null where id = ${hidden}`; // the touch trigger bumps the version
    const stale = await post(w, w.receptionist, 'receptionist', meetingBody(w, m, start, { overlap_confirmation: token }));
    expectProblem(stale, 409, 'MEMBER_OVERLAP_CONFIRMATION_REQUIRED');
    expect(stale.body['overlap_confirmation']).not.toBe(token);
    const ok = await post(w, w.receptionist, 'receptionist', meetingBody(w, m, start, { overlap_confirmation: stale.body['overlap_confirmation'] }));
    expect(ok.status).toBe(201);
  });

  it('a manager sees the same conflict with its id (C1)', async () => {
    const m = await newMember(w, { trainer: w.trainerB, counselling: [{ count: 3 }] });
    const start = meetingSlot(w);
    meetingSlot(w); // the hidden session is an hour long: skip the next half hour so the windows never overlap
    const hidden = await hiddenTrainerSession(m, start);
    const res = await post(w, w.manager, 'manager', meetingBody(w, m, start));
    expectProblem(res, 409, 'MEMBER_OVERLAP_CONFIRMATION_REQUIRED');
    expect(res.body['conflicts']).toEqual([{ appointment_id: hidden, starts_at: expect.any(String), ends_at: expect.any(String) }]);
  });

  it('a cancelled appointment is not a conflict', async () => {
    const { m, slot, conflict } = await withConflict(w);
    await owner`
      update app.appointments set status = 'cancelled', cancelled_at = now(), cancel_reason = 'x',
        version = version + 1 where id = ${conflict}`;
    expect((await post(w, w.manager, 'manager', staffBody(w, m, slot.startsAt))).status).toBe(201);
  });
});

// =============================================================================================================
describe('POST /appointments: funding', () => {
  it('a manager books a member with no credit using credit_override: override_consume, no package touched', async () => {
    const m = await newMember(w, { packages: [] });
    const reason = 'goodwill session for a long-time member';
    const slot = await publishedSlot(w);
    const res = await post(w, w.manager, 'manager', staffBody(w, m, slot.startsAt, { credit_override: { reason } }));
    expect(res.status).toBe(201);
    expect(res.body['data']['credit']).toEqual({ source: 'manager_override', package_expired_now: false, returned: false });
    expect(JSON.stringify(res.body)).not.toContain(reason);
    const t = await trail(res.body['data']['id']);
    expect(t.ledger).toHaveLength(1);
    expect(t.ledger[0]).toMatchObject({
      entry_kind: 'override_consume',
      delta: -1,
      package_id: null,
      actor_role: 'manager',
      actor_staff_id: w.manager.staffId,
      operation_id: res.body['operation_id'],
    });
    const [ov] = await owner`
      select id::text as id, manager_staff_id::text as manager, appointment_id::text as appointment, reason
      from app.credit_overrides where member_id = ${m.memberId}`;
    expect(ov).toMatchObject({ manager: w.manager.staffId, appointment: res.body['data']['id'], reason });
    expect(t.ledger[0]!['override_id']).toBe(ov!['id']);
  });

  it('the override applies to NO_CREDIT only: an expired package stays PACKAGE_EXPIRED; with credit the package is used', async () => {
    const expired = await newMember(w, { packages: [{ count: 3, expiresOn: '2027-01-05' }] });
    const slot = await publishedSlot(w);
    expectProblem(
      await post(w, w.manager, 'manager', staffBody(w, expired, slot.startsAt, { credit_override: { reason: 'please' } })),
      422,
      'PACKAGE_EXPIRED',
    );
    expect((await leftovers(expired.memberId)).overrides).toBe(0);

    const funded = await newMember(w);
    const res = await post(w, w.manager, 'manager', staffBody(w, funded, slot.startsAt, { credit_override: { reason: 'please' } }));
    expect(res.status).toBe(201);
    expect(res.body['data']['credit']).toMatchObject({ source: 'package', package_id: funded.pkgs[0] });
    expect((await leftovers(funded.memberId)).overrides).toBe(0);
    expect(await used(funded.pkgs[0]!)).toBe(1);
  });

  it('only a manager may pass credit_override', async () => {
    const m = await newMember(w, { packages: [] });
    const body = (start: string) => staffBody(w, m, start, { duration_minutes: 30, credit_override: { reason: 'please' } });
    expectProblem(await post(w, w.trainerA, 'trainer', body(draftSlot(w))), 403, 'FORBIDDEN');
    expectProblem(await post(w, w.consultant, 'consultant', body(draftSlot(w))), 403, 'FORBIDDEN');
    expect((await leftovers(m.memberId)).appointments).toBe(0);
  });

  it('funding picks the earliest expiry, then the older purchase', async () => {
    const m = await newMember(w, {
      packages: [
        { count: 2, expiresOn: '2027-06-30', purchasedAt: '2026-01-01T00:00:00Z' },
        { count: 2, expiresOn: '2027-03-31', purchasedAt: '2026-09-01T00:00:00Z' },
        { count: 2, expiresOn: '2027-03-31', purchasedAt: '2026-05-01T00:00:00Z' },
        { count: 2 },
      ],
    });
    const [late, newer, older, never] = m.pkgs as [string, string, string, string];
    const pick = async (): Promise<string> => {
      const slot = await publishedSlot(w);
      const res = await post(w, m, 'member', typeBody(w, slot.startsAt));
      expect(res.status).toBe(201);
      return (await trail(res.body['data']['id'])).ledger[0]!['package_id'] as string;
    };
    expect(await pick()).toBe(older);
    expect(await pick()).toBe(older);
    expect(await pick()).toBe(newer);
    expect(await pick()).toBe(newer);
    expect(await pick()).toBe(late);
    expect(await pick()).toBe(late);
    expect(await pick()).toBe(never);
  });
});

// =============================================================================================================
describe('POST /appointments: races (two real connections)', () => {
  it('two members race for one provider slot: one 201, one SLOT_UNAVAILABLE, the loser leaves nothing behind', async () => {
    for (let round = 0; round < 3; round++) {
      const [m1, m2] = [await newMember(w2), await newMember(w2)];
      const slot = await publishedSlot(w2);
      const [r1, r2] = await Promise.all([
        post(w2, m1, 'member', typeBody(w2, slot.startsAt)),
        post(w2, m2, 'member', typeBody(w2, slot.startsAt)),
      ]);
      const results = [r1, r2];
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      const [won, lost] = r1.status === 201 ? [m1, m2] : [m2, m1];
      const loser = r1.status === 201 ? r2 : r1;
      expectProblem(loser, 409, 'SLOT_UNAVAILABLE');
      expect(await leftovers(won.memberId)).toEqual({ appointments: 1, ledger: 1, events: 1, outbox: 1, overrides: 0 });
      expect(await leftovers(lost.memberId)).toEqual({ appointments: 0, ledger: 0, events: 0, outbox: 0, overrides: 0 });
      expect(await used(won.pkgs[0]!)).toBe(1);
      expect(await used(lost.pkgs[0]!)).toBe(0);
    }
  });

  it('one member with one workout and two slots raced: one 201, one NO_CREDIT, a single debit', async () => {
    for (let round = 0; round < 3; round++) {
      const m = await newMember(w2, { packages: [{ count: 1 }] });
      const [s1, s2] = [await publishedSlot(w2), await publishedSlot(w2)];
      const results = await Promise.all([
        post(w2, m, 'member', typeBody(w2, s1.startsAt)),
        post(w2, m, 'member', typeBody(w2, s2.startsAt)),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 422]);
      expectProblem(results.find((r) => r.status !== 201)!, 422, 'NO_CREDIT');
      expect(await used(m.pkgs[0]!)).toBe(1);
      expect(await leftovers(m.memberId)).toEqual({ appointments: 1, ledger: 1, events: 1, outbox: 1, overrides: 0 });
    }
  });

  it('a member racing the same slot against itself (two keys) books it once', async () => {
    const m = await newMember(w2, { packages: [{ count: 5 }] });
    const slot = await publishedSlot(w2);
    const results = await Promise.all([
      post(w2, m, 'member', typeBody(w2, slot.startsAt)),
      post(w2, m, 'member', typeBody(w2, slot.startsAt)),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    // whichever of the two checks fires, the loser leaves nothing and the member pays once
    expect(await used(m.pkgs[0]!)).toBe(1);
    expect(await leftovers(m.memberId)).toEqual({ appointments: 1, ledger: 1, events: 1, outbox: 1, overrides: 0 });
  });
});

// =============================================================================================================
describe('POST /appointments: DST and midnight (Review Focus 4)', () => {
  it('books across the spring-forward day, and a start that falls in the skipped hour is not offered', async () => {
    // Israel moves 02:00 -> 03:00 on Friday 2027-03-26; the period is the week from Sunday 2027-03-21
    const period = await seedPeriod(w2.b, w2.profA, '2027-03-21', { state: 'published_locked' });
    await addWindow(w2.b, period, w2.trainerA.staffId, '2027-03-26T07:00:00+03:00', '2027-03-26T09:00:00+03:00');
    const m = await newMember(w2);
    const ok = await post(w2, m, 'member', typeBody(w2, '2027-03-26T07:00:00+03:00'));
    expect(ok.status).toBe(201);
    expect(instantOf(ok.body['data']['starts_at']).toString()).toBe('2027-03-26T04:00:00Z');
    expect(instantOf(ok.body['data']['ends_at']).toString()).toBe('2027-03-26T05:00:00Z');
    // 02:30 in +02:00 is 03:30 local that day: no window covers it
    const gap = await post(w2, m, 'member', typeBody(w2, '2027-03-26T02:30:00+02:00'));
    expect([400, 422]).toContain(gap.status);
    expect(['INVALID_LOCAL_TIME', 'OUTSIDE_AVAILABILITY']).toContain(gap.body['code']);
  });

  it('a session that crosses local midnight follows the start date\'s branch hours: OUTSIDE_BRANCH_HOURS', async () => {
    // Thursday hours end at 23:00. A published window may run past midnight; a 23:30 start ends at 00:30.
    await addWindow(w2.b, w2.perA1, w2.trainerA.staffId, at(THU, '22:00'), at(FRI, '01:00'));
    const m = await newMember(w2);
    const res = await post(w2, m, 'member', typeBody(w2, at(THU, '23:30')));
    expectProblem(res, 422, 'OUTSIDE_BRANCH_HOURS');
    expect(await used(m.pkgs[0]!)).toBe(0);
    expect(await leftovers(m.memberId)).toEqual({ appointments: 0, ledger: 0, events: 0, outbox: 0, overrides: 0 });
    // staff in draft time cannot reach it at all: draft windows are clipped to the branch hours
    const staff = await post(w2, w2.manager, 'manager', staffBody(w2, m, at(DRAFT_MON, '23:30'), { duration_minutes: 60 }));
    expectProblem(staff, 422, 'OUTSIDE_AVAILABILITY');
  });
});
