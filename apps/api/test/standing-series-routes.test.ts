import { randomUUID } from 'node:crypto';
import { Temporal } from 'temporal-polyfill';
import { afterAll, describe, expect, it } from 'vitest';
import { owner, roleUrl } from '../../../tests/integration/db/support/db.js';
import {
  seedBranch,
  seedMember,
  seedMemberActor,
  seedPackage,
  seedPeriod,
  seedRegularHours,
  seedSpecialHours,
  seedStaffActor,
  seedType,
  type Actor,
  type Branch,
} from '../../../tests/integration/db/support/fixtures.js';
import { createDb, withActor } from '../src/db/client.js';
import { lockSeriesScope } from '../src/standing/series.js';
import { materializePeriods } from '../src/worker/periods.js';
import { bookStandingOccurrences } from '../src/worker/standing.js';
import { addProfile, addTemplate, addWindow, assignTrainer, at, type Person } from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';

// Plan 8, Task 6: the standing-series routes over HTTP, against the real database (D188, D191). The database clock
// (2026) still guards every booking, so all dates are in 2027; January is standard time (+02:00). Four existing weeks
// start on the Sundays 2027-01-03, 10, 17 and 24; the series books Monday 19:00 and Thursday 17:00.

const { app, db } = testApp();
const wdb = createDb(roleUrl('app_worker_authenticator', 'local-only-worker'), { max: 4 });
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
  await wdb.$client.end({ timeout: 1 });
});

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };

const SUNDAYS = ['2027-01-03', '2027-01-10', '2027-01-17', '2027-01-24'];
const SERIES_SLOTS = [
  { weekday: 1, local_time: '19:00' },
  { weekday: 4, local_time: '17:00' },
];
const clockAt = (s: string) => async (): Promise<Temporal.Instant> => Temporal.Instant.from(s);

type World = {
  b: Branch;
  trainer: Person;
  profileId: string;
  typeId: string;
  memberId: string;
  packageId: string;
  manager: Person;
  receptionist: Person;
  consultant: Person;
  memberActor: Actor & { memberId: string };
  otherTrainer: Person;
  otherProfileId: string;
};

/** A fresh branch: a trainer with a Mon-Thu template, a trainee with ten workouts, four draft weeks, the other roles. */
async function newWorld(opts: { publishedWeek2?: boolean } = {}): Promise<World> {
  const b = await seedBranch();
  await seedRegularHours(b);
  const trainer = (await seedStaffActor(b, 'trainer', { write: true })) as Person;
  const otherTrainer = (await seedStaffActor(b, 'trainer', { write: true })) as Person;
  const manager = (await seedStaffActor(b, 'manager', { write: true })) as Person;
  const receptionist = (await seedStaffActor(b, 'receptionist', { write: true })) as Person;
  const consultant = (await seedStaffActor(b, 'consultant', { write: true })) as Person;
  const profileId = await addProfile(b, trainer.staffId, 'trainer');
  const otherProfileId = await addProfile(b, otherTrainer.staffId, 'trainer');
  const typeId = await seedType(b, 'trainer_session', 60);
  const { memberId } = await seedMember(b);
  await assignTrainer(b, memberId, trainer.staffId);
  const packageId = await seedPackage(b, memberId, { count: 10 });
  await addTemplate(b, profileId, 'weekly', [
    [1, '08:00', '21:00'],
    [2, '08:00', '21:00'],
    [3, '08:00', '21:00'],
    [4, '08:00', '21:00'],
  ]);
  for (const sunday of SUNDAYS) {
    if (opts.publishedWeek2 === true && sunday === '2027-01-10') {
      const periodId = await seedPeriod(b, profileId, sunday, { state: 'published_locked' });
      await addWindow(b, periodId, trainer.staffId, at('2027-01-11', '08:00'), at('2027-01-11', '21:00'));
      await addWindow(b, periodId, trainer.staffId, at('2027-01-14', '08:00'), at('2027-01-14', '21:00'));
    } else {
      await seedPeriod(b, profileId, sunday);
    }
  }
  const memberActor = await seedMemberActor(b);
  return { b, trainer, profileId, typeId, memberId, packageId, manager, receptionist, consultant, memberActor, otherTrainer, otherProfileId };
}

async function send(
  w: World,
  method: 'GET' | 'PUT' | 'POST',
  actor: Actor,
  role: string,
  profileId: string,
  suffix: string,
  body?: Record<string, unknown>,
  key: string | null = randomUUID(),
): Promise<Res> {
  const headers: Record<string, string> = {
    authorization: `Bearer ${await tokenFor(actor)}`,
    'x-acting-role': role,
  };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET' && key !== null) headers['idempotency-key'] = key;
  const res = await app.request(`/api/v1/branches/${w.b.branchId}/providers/${profileId}/standing-series${suffix}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as Json };
}

const create = (w: World, actor: Actor, role: string, extra: Record<string, unknown> = {}, key?: string) =>
  send(w, 'POST', actor, role, w.profileId, '', { member_id: w.memberId, appointment_type_id: w.typeId, slots: SERIES_SLOTS, ...extra }, key);

async function used(w: World): Promise<number> {
  const [row] = await owner`select used::int as used from app.workout_packages where id = ${w.packageId}`;
  return row!['used'] as number;
}
const skipEvents = async (w: World): Promise<number> =>
  Number(
    (await owner`select count(*)::int as n from app.outbox_events
                 where organization_id = ${w.b.orgId} and event_kind = 'standing.occurrence_skipped'`)[0]!['n'],
  );
const confirmedOf = async (seriesId: string) =>
  owner`select id::text as id, to_char(starts_at at time zone 'Asia/Jerusalem', 'YYYY-MM-DD') as day
        from app.appointments where standing_series_id = ${seriesId} and status = 'confirmed' order by starts_at`;

/** What a confirmed hand-off leaves behind: the appointment moved to the other trainer (and that trainer's week), still in its series. */
async function handOff(w: World, appointmentId: string): Promise<void> {
  const [a] = await owner`select starts_at from app.appointments where id = ${appointmentId}`;
  const sunday = SUNDAYS.filter((s) => Temporal.Instant.from(`${s}T00:00:00+02:00`).epochMilliseconds <= new Date(a!['starts_at'] as Date).getTime()).pop()!;
  const periodId = await seedPeriod(w.b, w.otherProfileId, sunday);
  await owner`update app.appointments set provider_staff_id = ${w.otherTrainer.staffId}, provider_profile_id = ${w.otherProfileId},
                     availability_period_id = ${periodId}
              where id = ${appointmentId}`;
}

describe('standing series routes', () => {
  it('books_four_weeks_of_two_slots_and_spends_eight_credits', async () => {
    const w = await newWorld();
    const res = await create(w, w.trainer, 'trainer');
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const occ = res.body['data']['occurrences'] as Json[];
    expect(occ).toHaveLength(8);
    expect(occ.every((o) => o['outcome'] === 'booked' && typeof o['appointment_id'] === 'string')).toBe(true);
    expect(res.body['data']['series']).toMatchObject({ version: 1, state: 'active', member_id: w.memberId });
    expect(res.body['data']['series']['slots']).toHaveLength(2);
    expect(await used(w)).toBe(8);
  }, 60_000);

  it('skips_a_closed_date_and_tells_nobody_when_the_trainer_saves', async () => {
    const w = await newWorld({ publishedWeek2: true });
    await seedSpecialHours(w.b, { date: '2027-01-11', closed: true, windows: [] });
    const res = await create(w, w.trainer, 'trainer');
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const occ = res.body['data']['occurrences'] as Json[];
    const skipped = occ.filter((o) => o['outcome'] === 'skipped');
    expect(skipped).toHaveLength(1);
    expect(skipped[0]).toMatchObject({ local_date: '2027-01-11', reason: 'OUTSIDE_BRANCH_HOURS' });
    expect(occ.filter((o) => o['outcome'] === 'booked')).toHaveLength(7);
    expect(await skipEvents(w)).toBe(0);
  }, 60_000);

  it('skips_an_occurrence_where_the_trainer_has_a_tour_instead_of_failing_the_save', async () => {
    const w = await newWorld({ publishedWeek2: true });
    // one person, two roles: the trainer also gives a receptionist tour in the series' Monday 19:00 hour
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${w.b.orgId}, ${w.b.branchId}, ${w.trainer.staffId}, 'receptionist', true, true)`;
    await owner`
      insert into app.tours
        (organization_id, branch_id, giver_staff_id, starts_at, ends_at, guest_name, guest_phone_e164,
         created_by_account_id, created_by_staff_id, created_by_role)
      values (${w.b.orgId}, ${w.b.branchId}, ${w.trainer.staffId}, ${at('2027-01-11', '19:30')}::timestamptz,
              ${at('2027-01-11', '19:40')}::timestamptz, 'Synthetic Guest', '+972501234567',
              ${w.trainer.accountId}, ${w.trainer.staffId}, 'receptionist')`;
    const res = await create(w, w.trainer, 'trainer');
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const skipped = (res.body['data']['occurrences'] as Json[]).filter((o) => o['outcome'] === 'skipped');
    expect(skipped).toHaveLength(1);
    expect(skipped[0]).toMatchObject({ local_date: '2027-01-11', reason: 'SLOT_UNAVAILABLE' });
  }, 60_000);

  it('a_manager_with_a_reason_saves_audits_once_and_the_trainer_hears_of_the_skip', async () => {
    const w = await newWorld({ publishedWeek2: true });
    await seedSpecialHours(w.b, { date: '2027-01-11', closed: true, windows: [] });
    const res = await create(w, w.manager, 'manager', { reason: 'trainer asked by phone' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const seriesId = res.body['data']['series']['id'] as string;
    const audit = await owner`select action, actor_role, reason from app.audit_log where subject_id = ${seriesId}`;
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ action: 'standing_series_created', actor_role: 'manager', reason: 'trainer asked by phone' });
    expect(await skipEvents(w)).toBe(1);
  }, 60_000);

  it('a_manager_without_a_reason_is_refused', async () => {
    const w = await newWorld();
    const res = await create(w, w.manager, 'manager');
    expect(res.status).toBe(400);
    expect(res.body['code']).toBe('INVALID_REQUEST');
    expect(JSON.stringify(res.body)).toContain('reason');
    expect(await used(w)).toBe(0);
  }, 60_000);

  it('receptionist_consultant_and_member_are_forbidden', async () => {
    const w = await newWorld();
    for (const [actor, role] of [
      [w.receptionist, 'receptionist'],
      [w.consultant, 'consultant'],
      [w.memberActor, 'member'],
    ] as const) {
      const res = await create(w, actor, role);
      expect(res.status, role).toBe(403);
      const read = await send(w, 'GET', actor, role, w.profileId, '');
      expect(read.status, role).toBe(403);
    }
    expect(await used(w)).toBe(0);
  }, 60_000);

  it('a_slot_outside_the_default_week_is_refused_with_its_index', async () => {
    const w = await newWorld();
    const res = await create(w, w.trainer, 'trainer', { slots: [{ weekday: 1, local_time: '22:00' }, { weekday: 4, local_time: '17:00' }] });
    expect(res.status).toBe(422);
    expect(res.body['code']).toBe('OUTSIDE_DEFAULT_WEEK');
    expect(res.body['conflicts']).toEqual([{ index: 0 }]);
  }, 60_000);

  it('a_second_series_for_the_same_pair_is_a_conflict', async () => {
    const w = await newWorld();
    expect((await create(w, w.trainer, 'trainer')).status).toBe(201);
    const again = await create(w, w.trainer, 'trainer');
    expect(again.status).toBe(409);
    expect(again.body['code']).toBe('STANDING_SERIES_EXISTS');
  }, 60_000);

  it('another_trainers_trainee_is_not_assigned', async () => {
    const w = await newWorld();
    const { memberId } = await seedMember(w.b);
    await assignTrainer(w.b, memberId, w.otherTrainer.staffId);
    const res = await create(w, w.trainer, 'trainer', { member_id: memberId });
    expect(res.status).toBe(422); // the catalogue's status for TRAINER_NOT_ASSIGNED
    expect(res.body['code']).toBe('TRAINER_NOT_ASSIGNED');
  }, 60_000);

  it('keep_leaves_the_old_bookings_books_no_existing_week_and_the_worker_books_week_five', async () => {
    const w = await newWorld();
    const created = await create(w, w.trainer, 'trainer', { slots: [{ weekday: 1, local_time: '19:00' }] });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const seriesId = created.body['data']['series']['id'] as string;
    expect(await confirmedOf(seriesId)).toHaveLength(4);

    const changed = await send(w, 'PUT', w.trainer, 'trainer', w.profileId, `/${seriesId}`, {
      expected_version: 1,
      slots: [{ weekday: 2, local_time: '19:00' }],
      booked_future: 'keep',
    });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    expect(changed.body['data']['cancelled']).toEqual([]);
    expect(changed.body['data']['occurrences']).toEqual([]);
    expect(changed.body['data']['series']).toMatchObject({ version: 2 });
    expect((await confirmedOf(seriesId)).map((r) => r['day'])).toEqual(['2027-01-04', '2027-01-11', '2027-01-18', '2027-01-25']);

    // week 5 appears once the worker's horizon reaches it; only its Tuesday is booked
    const sunday = '2027-01-03T08:00:00Z';
    await materializePeriods(wdb, clockAt(sunday), { branchId: w.b.branchId });
    const pass = await bookStandingOccurrences(wdb, clockAt(sunday), { branchId: w.b.branchId });
    expect(pass).toEqual({ booked: 1, skipped: 0, failed: 0 });
    expect((await confirmedOf(seriesId)).map((r) => r['day'])).toEqual([
      '2027-01-04',
      '2027-01-11',
      '2027-01-18',
      '2027-01-25',
      '2027-02-02',
    ]);
  }, 60_000);

  it('cancel_returns_the_credits_and_books_the_new_weekday_in_the_existing_weeks', async () => {
    const w = await newWorld();
    const created = await create(w, w.trainer, 'trainer', { slots: [{ weekday: 1, local_time: '19:00' }] });
    const seriesId = created.body['data']['series']['id'] as string;
    const mondays = (await confirmedOf(seriesId)).map((r) => r['id'] as string);
    expect(mondays).toHaveLength(4);
    expect(await used(w)).toBe(4);

    const changed = await send(w, 'PUT', w.manager, 'manager', w.profileId, `/${seriesId}`, {
      reason: 'trainer asked by phone',
      expected_version: 1,
      slots: [{ weekday: 2, local_time: '19:00' }],
      booked_future: 'cancel',
    });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    expect([...(changed.body['data']['cancelled'] as string[])].sort()).toEqual([...mondays].sort());
    const occ = changed.body['data']['occurrences'] as Json[];
    expect(occ.map((o) => o['local_date'])).toEqual(['2027-01-05', '2027-01-12', '2027-01-19', '2027-01-26']);
    expect(occ.every((o) => o['outcome'] === 'booked')).toBe(true);
    // four returned and four spent again: had the credits not come back, eight would be used
    expect(await used(w)).toBe(4);
    const rows = await owner`select status, cancel_return_credit from app.appointments where id = any(${mondays}::uuid[])`;
    expect(rows.every((r) => r['status'] === 'cancelled' && r['cancel_return_credit'] === true)).toBe(true);
    expect((await confirmedOf(seriesId)).map((r) => r['day'])).toEqual(['2027-01-05', '2027-01-12', '2027-01-19', '2027-01-26']);
  }, 60_000);

  it('cancel_does_not_rebook_a_date_the_trainer_cancelled_by_hand', async () => {
    const w = await newWorld();
    const created = await create(w, w.trainer, 'trainer', { slots: [{ weekday: 1, local_time: '19:00' }] });
    const seriesId = created.body['data']['series']['id'] as string;
    const mondays = await confirmedOf(seriesId);
    expect(mondays).toHaveLength(4);
    // the trainer cancels the second Monday by hand, the credit returned
    const hand = mondays[1]!;
    expect(hand['day']).toBe('2027-01-11');
    const [row] = await owner`select version::int as version from app.appointments where id = ${hand['id'] as string}`;
    const cancel = await app.request(`/api/v1/branches/${w.b.branchId}/appointments/${hand['id'] as string}/cancel`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${await tokenFor(w.manager)}`,
        'x-acting-role': 'manager',
        'content-type': 'application/json',
        'idempotency-key': randomUUID(),
      },
      body: JSON.stringify({ expected_version: row!['version'], confirmed: true, reason: 'by hand', return_credit: true }),
    });
    expect(cancel.status, JSON.stringify(await cancel.json())).toBe(200);
    expect(await used(w)).toBe(3);

    const changed = await send(w, 'PUT', w.manager, 'manager', w.profileId, `/${seriesId}`, {
      reason: 'trainer asked by phone',
      expected_version: 1,
      slots: [{ weekday: 1, local_time: '19:00' }, { weekday: 4, local_time: '17:00' }],
      booked_future: 'cancel',
    });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    // only what the change itself cancelled is reopened: the other three Mondays come back, the hand-cancelled one does not
    expect(changed.body['data']['cancelled']).toHaveLength(3);
    const occ = changed.body['data']['occurrences'] as Json[];
    expect(occ.map((o) => o['local_date'])).toEqual([
      '2027-01-04', '2027-01-07', '2027-01-14', '2027-01-18', '2027-01-21', '2027-01-25', '2027-01-28',
    ]);
    expect(occ.every((o) => o['outcome'] === 'booked')).toBe(true);
    expect((await confirmedOf(seriesId)).map((r) => r['day'])).toEqual([
      '2027-01-04', '2027-01-07', '2027-01-14', '2027-01-18', '2027-01-21', '2027-01-25', '2027-01-28',
    ]);
    // three Mondays and four Thursdays are booked; the cancelled second Monday was not debited again
    expect(await used(w)).toBe(7);
  }, 60_000);

  it('a_manager_save_neither_retries_an_earlier_skip_nor_tells_the_trainer_again', async () => {
    const w = await newWorld({ publishedWeek2: true });
    await seedSpecialHours(w.b, { date: '2027-01-11', closed: true, windows: [] });
    const created = await create(w, w.trainer, 'trainer', { slots: [{ weekday: 1, local_time: '19:00' }] });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const seriesId = created.body['data']['series']['id'] as string;
    expect((created.body['data']['occurrences'] as Json[]).filter((o) => o['outcome'] === 'skipped')).toHaveLength(1);
    expect(await skipEvents(w)).toBe(0); // the trainer saved: nobody to tell

    const changed = await send(w, 'PUT', w.manager, 'manager', w.profileId, `/${seriesId}`, {
      expected_version: 1,
      slots: [{ weekday: 1, local_time: '19:00' }, { weekday: 4, local_time: '17:00' }],
      booked_future: 'cancel',
      reason: 'trainer asked by phone',
    });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    const occ = changed.body['data']['occurrences'] as Json[];
    expect(occ.find((o) => o['local_date'] === '2027-01-11')).toBeUndefined();
    expect(occ.filter((o) => o['outcome'] === 'skipped')).toHaveLength(0);
    expect(await skipEvents(w)).toBe(0);
    const skips = await owner`select count(*)::int as n from app.standing_occurrences where series_id = ${seriesId} and outcome = 'skipped'`;
    expect(skips[0]!['n']).toBe(1);
  }, 60_000);

  it('keep_does_not_move_books_from_before_the_series_own_start', async () => {
    const w = await newWorld();
    // the series starts after the last existing week (which ends 2027-01-31)
    const created = await create(w, w.trainer, 'trainer', { slots: [{ weekday: 1, local_time: '19:00' }], books_from: '2027-02-15' });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body['data']['occurrences']).toEqual([]);
    const seriesId = created.body['data']['series']['id'] as string;

    const changed = await send(w, 'PUT', w.trainer, 'trainer', w.profileId, `/${seriesId}`, {
      expected_version: 1,
      slots: [{ weekday: 1, local_time: '19:00' }, { weekday: 4, local_time: '17:00' }],
      booked_future: 'keep',
    });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    expect(changed.body['data']['series']['books_from']).toBe('2027-02-15');

    // week 5 (from Sunday Jan 31) exists once the horizon reaches it, but it is before the series' start
    const sunday = '2027-01-03T08:00:00Z';
    await materializePeriods(wdb, clockAt(sunday), { branchId: w.b.branchId });
    expect(await bookStandingOccurrences(wdb, clockAt(sunday), { branchId: w.b.branchId })).toEqual({ booked: 0, skipped: 0, failed: 0 });
    expect(await confirmedOf(seriesId)).toHaveLength(0);
  }, 60_000);

  it('cancel_leaves_an_occurrence_handed_to_another_trainer_and_returns_the_other_credits', async () => {
    const w = await newWorld();
    const created = await create(w, w.trainer, 'trainer', { slots: [{ weekday: 1, local_time: '19:00' }] });
    const seriesId = created.body['data']['series']['id'] as string;
    const mondays = (await confirmedOf(seriesId)).map((r) => r['id'] as string);
    expect(mondays).toHaveLength(4);
    // the hand-off keeps standing_series_id and moves the appointment to the other trainer
    const handed = mondays[1]!;
    await handOff(w, handed);

    const changed = await send(w, 'PUT', w.manager, 'manager', w.profileId, `/${seriesId}`, {
      reason: 'trainer asked by phone',
      expected_version: 1,
      slots: [{ weekday: 2, local_time: '19:00' }],
      booked_future: 'cancel',
    });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    expect([...(changed.body['data']['cancelled'] as string[])].sort()).toEqual(mondays.filter((m) => m !== handed).sort());
    const [kept] = await owner`select status from app.appointments where id = ${handed}`;
    expect(kept!['status']).toBe('confirmed');
    // three credits came back and four Tuesdays were booked; the handed-off Monday still holds its credit: 1 + 4
    expect(await used(w)).toBe(5);
  }, 60_000);

  it('stop_with_cancel_leaves_an_occurrence_handed_to_another_trainer', async () => {
    const w = await newWorld();
    const created = await create(w, w.trainer, 'trainer', { slots: [{ weekday: 1, local_time: '19:00' }] });
    const seriesId = created.body['data']['series']['id'] as string;
    const mondays = (await confirmedOf(seriesId)).map((r) => r['id'] as string);
    const handed = mondays[0]!;
    await handOff(w, handed);
    const stopped = await send(w, 'POST', w.manager, 'manager', w.profileId, `/${seriesId}/stop`, {
      reason: 'trainer asked by phone',
      expected_version: 1,
      booked_future: 'cancel',
    });
    expect(stopped.status, JSON.stringify(stopped.body)).toBe(200);
    expect([...(stopped.body['data']['cancelled'] as string[])].sort()).toEqual(mondays.filter((m) => m !== handed).sort());
    expect(await used(w)).toBe(1);
  }, 60_000);

  it('a vice manager (a requester) stopping a series with booked_future cancel needs a reason, before any write (D311)', async () => {
    const w = await newWorld();
    const vice = (await seedStaffActor(w.b, 'vice_manager', { write: true })) as Person;
    const created = await create(w, w.trainer, 'trainer', { slots: [{ weekday: 1, local_time: '19:00' }] });
    const seriesId = created.body['data']['series']['id'] as string;
    const usedBefore = await used(w);
    const stopped = await send(w, 'POST', vice, 'vice_manager', w.profileId, `/${seriesId}/stop`, { expected_version: 1, booked_future: 'cancel' });
    expect({ status: stopped.status, code: stopped.body['code'] }).toEqual({ status: 400, code: 'INVALID_REQUEST' });
    expect(stopped.body['field_errors']).toEqual([expect.objectContaining({ field: 'reason' })]);
    expect(await used(w)).toBe(usedBefore);
    const [row] = await owner`select version::int as version from app.standing_series where id = ${seriesId}`;
    expect(row!['version']).toBe(1);
    // keeping the booked weeks is allowed to the same role
    const kept = await send(w, 'POST', vice, 'vice_manager', w.profileId, `/${seriesId}/stop`, { expected_version: 1, booked_future: 'keep', reason: 'ended' });
    expect(kept.status, JSON.stringify(kept.body)).toBe(200);
  }, 60_000);

  it('lockSeriesScope_share_locks_every_period_of_the_profile_that_has_not_ended', async () => {
    const w = await newWorld();
    const old = await seedPeriod(w.b, w.profileId, '2025-01-05'); // ended before today: not locked
    const published = await seedPeriod(w.b, w.profileId, '2027-01-31', { state: 'published_locked' });
    const other = await seedPeriod(w.b, w.otherProfileId, '2027-01-03'); // another provider's: not locked
    const live = (await owner`select id::text as id from app.availability_periods where provider_profile_id = ${w.profileId} and ends_on > '2027-01-01'`).map((r) => r['id'] as string);
    expect(live).toContain(published);
    const ctx = { accountId: w.trainer.accountId, sessionId: w.trainer.sessionId, role: 'trainer' as const, orgId: w.b.orgId, branchId: w.b.branchId };
    const nowait = async (id: string): Promise<string> => {
      try {
        await owner.begin(async (tx) => {
          await tx`set local lock_timeout = '1s'`;
          await tx`select 1 from app.availability_periods where id = ${id} for update nowait`;
        });
        return 'free';
      } catch (e) {
        return (e as { code?: string }).code ?? 'error';
      }
    };
    await withActor(db, ctx, async (tx) => {
      await lockSeriesScope(tx, w.b.branchId, w.profileId, w.memberId, w.trainer.staffId, Temporal.PlainDate.from('2027-01-01'));
      for (const id of live) expect(await nowait(id)).toBe('55P03');
      expect(await nowait(old)).toBe('free');
      expect(await nowait(other)).toBe('free');
    });
  }, 60_000);

  it('stop_with_cancel_lists_the_cancelled_and_the_worker_books_nothing_after', async () => {
    const w = await newWorld();
    const created = await create(w, w.trainer, 'trainer');
    const seriesId = created.body['data']['series']['id'] as string;
    const all = (await confirmedOf(seriesId)).map((r) => r['id'] as string);
    expect(all).toHaveLength(8);

    const stopped = await send(w, 'POST', w.manager, 'manager', w.profileId, `/${seriesId}/stop`, {
      reason: 'trainer asked by phone',
      expected_version: 1,
      booked_future: 'cancel',
    });
    expect(stopped.status, JSON.stringify(stopped.body)).toBe(200);
    expect([...(stopped.body['data']['cancelled'] as string[])].sort()).toEqual([...all].sort());
    expect(stopped.body['data']['series']).toMatchObject({ state: 'stopped', stop_reason: 'stopped_by_staff', version: 2 });
    expect(await used(w)).toBe(0);

    const sunday = '2027-01-03T08:00:00Z';
    await materializePeriods(wdb, clockAt(sunday), { branchId: w.b.branchId });
    expect(await bookStandingOccurrences(wdb, clockAt(sunday), { branchId: w.b.branchId })).toEqual({ booked: 0, skipped: 0, failed: 0 });
    expect(await confirmedOf(seriesId)).toHaveLength(0);
  }, 60_000);

  it('get_shows_the_series_with_its_occurrences_and_reasons_to_its_trainer_only', async () => {
    const w = await newWorld({ publishedWeek2: true });
    await seedSpecialHours(w.b, { date: '2027-01-11', closed: true, windows: [] });
    expect((await create(w, w.trainer, 'trainer')).status).toBe(201);

    const res = await send(w, 'GET', w.trainer, 'trainer', w.profileId, '');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const series = res.body['data']['series'] as Json[];
    expect(series).toHaveLength(1);
    expect(series[0]).toMatchObject({ state: 'active', member_id: w.memberId, appointment_type_id: w.typeId, stop_reason: null });
    expect(typeof series[0]!['member_name']).toBe('string');
    expect(series[0]!['slots'].map((s: Json) => [s['weekday'], s['local_time'], s['duration_minutes']])).toEqual([
      [1, '19:00', 60],
      [4, '17:00', 60],
    ]);
    const occ = series[0]!['occurrences'] as Json[];
    expect(occ).toHaveLength(8);
    expect(occ.find((o) => o['local_date'] === '2027-01-11')).toMatchObject({ outcome: 'skipped', reason: 'OUTSIDE_BRANCH_HOURS' });
    expect(occ.find((o) => o['local_date'] === '2027-01-04')).toMatchObject({ outcome: 'booked', appointment_status: 'confirmed' });

    const other = await send(w, 'GET', w.otherTrainer, 'trainer', w.profileId, '');
    expect(other.status).toBe(403);
    const manager = await send(w, 'GET', w.manager, 'manager', w.profileId, '');
    expect(manager.status).toBe(200);
  }, 60_000);

  it('replaying_the_same_key_returns_the_same_answer_and_books_once', async () => {
    const w = await newWorld();
    const key = randomUUID();
    const first = await create(w, w.trainer, 'trainer', {}, key);
    const second = await create(w, w.trainer, 'trainer', {}, key);
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.body['data']).toEqual(first.body['data']);
    expect(second.body['operation_id']).toBe(first.body['operation_id']);
    expect(await used(w)).toBe(8);
  }, 60_000);
});

describe('a trainer whose access to the branch is off (D499)', () => {
  const switchOff = (w: World) =>
    owner`insert into app.staff_branch_access_off (organization_id, branch_id, staff_id) values (${w.b.orgId}, ${w.b.branchId}, ${w.trainer.staffId})`;

  it('a_create_is_409_PROVIDER_ACCESS_OFF_and_saves_nothing', async () => {
    const w = await newWorld();
    await switchOff(w);
    const res = await create(w, w.manager, 'manager', { reason: 'trainer asked by phone' });
    expect({ status: res.status, code: res.body['code'] }, JSON.stringify(res.body)).toEqual({ status: 409, code: 'PROVIDER_ACCESS_OFF' });
    const [n] = await owner`select count(*)::int as n from app.standing_series where provider_profile_id = ${w.profileId}`;
    expect(n!['n']).toBe(0);
  }, 60_000);

  it('a_change_that_keeps_the_series_running_is_409_and_changes_nothing; stop with cancel still works', async () => {
    const w = await newWorld();
    const created = await create(w, w.trainer, 'trainer', { slots: [{ weekday: 1, local_time: '19:00' }] });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const seriesId = created.body['data']['series']['id'] as string;
    await switchOff(w);

    for (const mode of ['keep', 'cancel']) {
      const changed = await send(w, 'PUT', w.manager, 'manager', w.profileId, `/${seriesId}`, {
        expected_version: 1, slots: [{ weekday: 2, local_time: '19:00' }], booked_future: mode, reason: 'trainer asked by phone',
      });
      expect({ status: changed.status, code: changed.body['code'] }, JSON.stringify(changed.body)).toEqual({ status: 409, code: 'PROVIDER_ACCESS_OFF' });
    }
    const [row] = await owner`select version::int as version from app.standing_series where id = ${seriesId}`;
    expect(row!['version']).toBe(1);
    expect(await confirmedOf(seriesId)).toHaveLength(4);

    const stopped = await send(w, 'POST', w.manager, 'manager', w.profileId, `/${seriesId}/stop`, {
      reason: 'trainer is away', expected_version: 1, booked_future: 'cancel',
    });
    expect(stopped.status, JSON.stringify(stopped.body)).toBe(200);
    expect(await confirmedOf(seriesId)).toHaveLength(0);
  }, 60_000);
});
