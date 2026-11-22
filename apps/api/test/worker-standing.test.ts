import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { owner, roleUrl } from '../../../tests/integration/db/support/db.js';
import {
  seedBranch,
  seedMember,
  seedPackage,
  seedRegularHours,
  seedSpecialHours,
  seedStaffActor,
  seedType,
  type Branch,
} from '../../../tests/integration/db/support/fixtures.js';
import { createDb, withActor } from '../src/db/client.js';
import type { PushMessage, PushReceipt, PushTicket, PushTransport } from '../src/notify/expo.js';
import { runOnce } from '../src/worker/main.js';
import { materializePeriods } from '../src/worker/periods.js';
import { bookStandingOccurrences, queueStandingHoursNotices } from '../src/worker/standing.js';
import { addProfile, assignTrainer, cancelAppointment, type Person } from './support/booking.js';
import { testApp } from './support/harness.js';

// Plan 8, Task 5: the worker steps that book standing occurrences (D189) and queue the trainer's out-of-hours notices
// (D190), against the real database. The injected clock decides which Sundays the materializer creates and which
// occurrences are due; the database's own clock (2026) still guards every booking, so all dates here are in 2027.
// January is standard time in Asia/Jerusalem (+02:00); the series books Monday 19:00 from Sunday 2027-01-03.

// a stub for one occurrence: the real booker, except for (slot, date) pairs a test lists in `failOn`
const failOn = vi.hoisted(() => new Set<string>());
// a hook that runs just before the real booker for a (slot, date) pair: the test switches access off in the gap between the scan and the booking
const beforeBooking = vi.hoisted(() => ({ run: null as null | ((key: string) => Promise<void>) }));
vi.mock('../src/standing/occurrence.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/standing/occurrence.js')>();
  return {
    ...real,
    bookStandingOccurrence: (async (tx, slotId, date, opts) => {
      if (failOn.has(`${slotId}:${date.toString()}`)) throw Object.assign(new Error('boom'), { code: 'XX001' });
      if (beforeBooking.run !== null) await beforeBooking.run(`${slotId}:${date.toString()}`);
      return real.bookStandingOccurrence(tx, slotId, date, opts);
    }) satisfies typeof real.bookStandingOccurrence,
  };
});

const { db } = testApp();
const wdb = createDb(roleUrl('app_worker_authenticator', 'local-only-worker'), { max: 8 });
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
  await wdb.$client.end({ timeout: 1 });
});

const T = (s: string): Temporal.Instant => Temporal.Instant.from(s);
const clockAt = (s: string) => async (): Promise<Temporal.Instant> => T(s);
// Tuesday: the materializer creates the Sundays Jan 3, 10, 17 and 24 (week 5, Jan 31, is beyond its 28-day horizon)
const TUE = '2026-12-29T08:00:00Z';
const SUN = '2027-01-03T08:00:00Z';
const MONDAYS = ['2027-01-04', '2027-01-11', '2027-01-18', '2027-01-25'];

class FakeTransport implements PushTransport {
  sent: PushMessage[] = [];
  async send(msgs: PushMessage[]): Promise<PushTicket[]> {
    this.sent.push(...msgs);
    return msgs.map((_, i) => ({ status: 'ok' as const, id: `ticket-${i}` }));
  }
  async receipts(): Promise<Record<string, PushReceipt>> {
    return {};
  }
}

type World = { b: Branch; trainer: Person; memberId: string; seriesId: string; slotId: string; profileId: string; typeId: string };

/** A fresh branch with D150 hours, a trainer, a trainee with ten workouts, and an active Monday 19:00 series. */
async function newWorld(): Promise<World> {
  const b = await seedBranch();
  await seedRegularHours(b);
  const trainer = (await seedStaffActor(b, 'trainer', { write: true })) as Person;
  const profileId = await addProfile(b, trainer.staffId, 'trainer');
  const typeId = await seedType(b, 'trainer_session', 60);
  const { memberId } = await seedMember(b);
  await assignTrainer(b, memberId, trainer.staffId);
  await seedPackage(b, memberId, { count: 10 });
  const saved = await withActor(
    db,
    { accountId: trainer.accountId, sessionId: trainer.sessionId, role: 'trainer', orgId: b.orgId, branchId: b.branchId },
    (tx) =>
      tx.execute<{ series_id: string }>(sql`
        select series_id::text as series_id from app.save_standing_series(
          null::uuid, ${profileId}::uuid, ${memberId}::uuid, ${typeId}::uuid, '2027-01-03'::date,
          ${JSON.stringify([{ weekday: 1, local_time: '19:00', duration_minutes: 60 }])}::text::jsonb, null::bigint)`),
  );
  const seriesId = saved[0]!.series_id;
  const [slot] = await owner`select id from app.standing_series_slots where series_id = ${seriesId}`;
  return { b, trainer, memberId, seriesId, slotId: slot!['id'] as string, profileId, typeId };
}

let w: World;
beforeEach(async () => {
  failOn.clear();
  beforeBooking.run = null;
  w = await newWorld();
}, 60_000);

const materialize = (now: string) => materializePeriods(wdb, clockAt(now), { branchId: w.b.branchId });
const book = (now: string) => bookStandingOccurrences(wdb, clockAt(now), { branchId: w.b.branchId });
const pass = (now: string, transport = new FakeTransport()) =>
  runOnce({
    db: wdb,
    clock: clockAt(now),
    transport,
    tokenKey: randomBytes(32),
    branchId: w.b.branchId,
    // the injected clock is months ahead of the database clock, which would refuse every due publication
    steps: { publishDuePeriods: async () => ({ published: 0, failed: 0 }) },
  });

const occurrences = () =>
  owner`select local_date::text as local_date, outcome, skip_reason from app.standing_occurrences
        where series_id = ${w.seriesId} order by local_date`;
const dates = async (): Promise<string[]> => (await occurrences()).map((r) => r['local_date'] as string);
const inbox = async (who: 'member' | 'trainer', templateKey: string): Promise<number> => {
  const rows =
    who === 'member'
      ? await owner`select count(*)::int as n from app.notification_inbox
                    where recipient_member_id = ${w.memberId} and template_key = ${templateKey}`
      : await owner`select count(*)::int as n from app.notification_inbox
                    where recipient_staff_id = ${w.trainer.staffId} and template_key = ${templateKey}`;
  return Number(rows[0]!['n']);
};
const outboxCount = async (kind: string): Promise<number> =>
  Number((await owner`select count(*)::int as n from app.outbox_events where organization_id = ${w.b.orgId} and event_kind = ${kind}`)[0]!['n']);

describe('standing step in runOnce', () => {
  it('books_four_mondays_notifies_the_trainee_and_books_nothing_the_second_time', async () => {
    const first = await pass(TUE);
    expect(first.errors).toEqual({});
    expect(first.standing).toEqual({ booked: 4, skipped: 0, failed: 0 });
    expect(await dates()).toEqual(MONDAYS);
    // the same pass processes the appointment.created events
    expect(await inbox('member', 'appointment_booked_by_staff')).toBe(4);
    expect(await inbox('trainer', 'standing_occurrence_skipped')).toBe(0);
    const [confirmed] = await owner`select count(*)::int as n from app.appointments
                                    where standing_series_id = ${w.seriesId} and status = 'confirmed'`;
    expect(confirmed!['n']).toBe(4);

    const second = await pass(TUE);
    expect(second.errors).toEqual({});
    expect(second.standing).toEqual({ booked: 0, skipped: 0, failed: 0 });
    expect(await dates()).toEqual(MONDAYS);
    expect(await inbox('member', 'appointment_booked_by_staff')).toBe(4);
  });

  it('skips_a_closed_date_and_tells_only_the_trainer', async () => {
    await seedSpecialHours(w.b, { date: '2027-01-11', closed: true, windows: [] });
    const result = await pass(TUE);
    expect(result.errors).toEqual({});
    expect(result.standing).toEqual({ booked: 3, skipped: 1, failed: 0 });
    expect((await occurrences()).filter((r) => r['outcome'] === 'skipped').map((r) => r['local_date'])).toEqual(['2027-01-11']);
    expect(await inbox('trainer', 'standing_occurrence_skipped')).toBe(1);
    expect(await inbox('member', 'standing_occurrence_skipped')).toBe(0);
    expect(await inbox('member', 'appointment_booked_by_staff')).toBe(3);
    // the skip is settled: the next pass neither retries it nor repeats the notice
    expect((await pass(TUE)).standing).toEqual({ booked: 0, skipped: 0, failed: 0 });
    expect(await inbox('trainer', 'standing_occurrence_skipped')).toBe(1);
  });

  it('queues_one_trainer_notice_when_hours_later_close_a_booked_occurrence', async () => {
    await pass(TUE);
    await seedSpecialHours(w.b, { date: '2027-01-18', closed: true, windows: [] });
    const second = await pass(TUE);
    expect(second.errors).toEqual({});
    expect(second.standingHours).toBeGreaterThanOrEqual(1); // the database is shared; this branch queues exactly one
    expect(await outboxCount('standing.occurrence_outside_hours')).toBe(1);
    expect(await inbox('trainer', 'standing_occurrence_outside_hours')).toBe(1);
    expect(await inbox('member', 'standing_occurrence_outside_hours')).toBe(0);
    // the booking stays (D154)
    expect(await dates()).toEqual(MONDAYS);

    await pass(TUE);
    expect(await outboxCount('standing.occurrence_outside_hours')).toBe(1);
    expect(await inbox('trainer', 'standing_occurrence_outside_hours')).toBe(1);
  });

  it('books_the_next_week_when_the_materializer_creates_it', async () => {
    await pass(TUE);
    expect(await dates()).toEqual(MONDAYS);
    const later = await pass(SUN); // today is Sunday Jan 3: the horizon now reaches Sunday Jan 31
    expect(later.errors).toEqual({});
    expect(later.standing).toEqual({ booked: 1, skipped: 0, failed: 0 });
    expect(await dates()).toEqual([...MONDAYS, '2027-02-01']);
    expect(await inbox('member', 'appointment_booked_by_staff')).toBe(5);
  });

  it('books_the_earlier_slot_of_a_day_first_when_one_credit_is_left', async () => {
    // a second trainee of the same trainer with ONE credit and two Monday slots; the 18:00 slot has the smaller id
    const [series] = await owner`select provider_profile_id, appointment_type_id from app.standing_series where id = ${w.seriesId}`;
    const { memberId } = await seedMember(w.b);
    await assignTrainer(w.b, memberId, w.trainer.staffId);
    await seedPackage(w.b, memberId, { count: 1 });
    const saved = await withActor(
      db,
      { accountId: w.trainer.accountId, sessionId: w.trainer.sessionId, role: 'trainer', orgId: w.b.orgId, branchId: w.b.branchId },
      (tx) =>
        tx.execute<{ series_id: string }>(sql`
          select series_id::text as series_id from app.save_standing_series(
            null::uuid, ${series!['provider_profile_id'] as string}::uuid, ${memberId}::uuid,
            ${series!['appointment_type_id'] as string}::uuid, '2027-01-03'::date,
            ${JSON.stringify([{ weekday: 1, local_time: '18:00', duration_minutes: 60 }])}::text::jsonb, null::bigint)`),
    );
    const seriesId = saved[0]!.series_id;
    const [evening] = await owner`select id from app.standing_series_slots where series_id = ${seriesId}`;
    const [morning] = await owner`
      insert into app.standing_series_slots (id, organization_id, branch_id, series_id, weekday, local_time, duration_minutes)
      values (${`ffffffff-ffff-4fff-bfff-${randomBytes(6).toString('hex')}`}::uuid, ${w.b.orgId}, ${w.b.branchId}, ${seriesId}, 1, '09:00', 60)
      returning id`;
    expect((evening!['id'] as string) < (morning!['id'] as string)).toBe(true);
    await materialize(TUE);
    await book(TUE);
    const rows = await owner`
      select o.local_date::text as local_date, to_char(sl.local_time, 'HH24:MI') as local_time, o.outcome, o.skip_reason
        from app.standing_occurrences o join app.standing_series_slots sl on sl.id = o.slot_id
       where o.series_id = ${seriesId} and o.local_date = '2027-01-04'
       order by sl.local_time`;
    expect(rows).toEqual([
      { local_date: '2027-01-04', local_time: '09:00', outcome: 'booked', skip_reason: null },
      { local_date: '2027-01-04', local_time: '18:00', outcome: 'skipped', skip_reason: 'NO_CREDIT' },
    ]);
  });

  it('a_throwing_occurrence_is_a_standing_step_error_and_the_later_steps_still_run', async () => {
    failOn.add(`${w.slotId}:2027-01-11`);
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const result = await pass(TUE);
      expect(result.standing).toEqual({ booked: 3, skipped: 0, failed: 1 });
      expect(result.errors).toEqual({ standing: 'OCCURRENCE_FAILED' });
      // the pass went on: the steps after the standing one ran and returned their results
      expect(result.standingHours).not.toBeNull();
      expect(result.reminders).not.toBeNull();
      expect(result.receipts).not.toBeNull();
    } finally {
      spy.mockRestore();
    }
  });

  it('a_series_saved_with_new_slots_does_not_rebook_a_date_cancelled_by_hand', async () => {
    await pass(TUE);
    expect(await dates()).toEqual(MONDAYS);
    const [hand] = await owner`select id from app.appointments where standing_series_id = ${w.seriesId} and starts_at::date = '2027-01-11'`;
    await cancelAppointment(hand!['id'] as string);
    // a cancel-mode edit retires the Monday slot and inserts a new one with a new id, plus a Tuesday slot
    await withActor(
      db,
      { accountId: w.trainer.accountId, sessionId: w.trainer.sessionId, role: 'trainer', orgId: w.b.orgId, branchId: w.b.branchId },
      (tx) =>
        tx.execute(sql`
          select series_id from app.save_standing_series(
            ${w.seriesId}::uuid, ${w.profileId}::uuid, ${w.memberId}::uuid, ${w.typeId}::uuid, '2027-01-03'::date,
            ${JSON.stringify([{ weekday: 1, local_time: '19:00', duration_minutes: 60 }, { weekday: 2, local_time: '19:00', duration_minutes: 60 }])}::text::jsonb,
            1::bigint)`),
    );
    expect(await book(TUE)).toEqual({ booked: 4, skipped: 0, failed: 0 }); // the four Tuesdays, no Monday
    const confirmed = await owner`
      select to_char(starts_at at time zone 'Asia/Jerusalem', 'YYYY-MM-DD') as day from app.appointments
       where standing_series_id = ${w.seriesId} and status = 'confirmed' order by starts_at`;
    expect(confirmed.map((r) => r['day'])).toEqual(['2027-01-04', '2027-01-05', '2027-01-12', '2027-01-18', '2027-01-19', '2027-01-25', '2027-01-26']);
  });

  it('a_failing_standing_step_does_not_stop_the_later_steps', async () => {
    const calls: string[] = [];
    const result = await runOnce({
      db: wdb,
      clock: clockAt(TUE),
      transport: new FakeTransport(),
      tokenKey: randomBytes(32),
      branchId: w.b.branchId,
      steps: {
        publishDuePeriods: async () => ({ published: 0, failed: 0 }),
        bookStandingOccurrences: async () => {
          throw Object.assign(new Error('boom'), { code: 'XX002' });
        },
        queueStandingHoursNotices: async () => {
          calls.push('standingHours');
          return 0;
        },
        processOutbox: async () => {
          calls.push('outbox');
          return { processed: 0, failed: 0 };
        },
      },
    });
    expect(result.standing).toBeNull();
    expect(result.standingHours).toBe(0);
    expect(result.errors).toEqual({ standing: 'XX002' });
    expect(calls).toEqual(['standingHours', 'outbox']);
  });
});

describe('bookStandingOccurrences', () => {
  it('one_occurrence_throwing_does_not_stop_the_others_and_is_retried_next_time', async () => {
    await materialize(TUE);
    failOn.add(`${w.slotId}:2027-01-11`);
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      expect(await book(TUE)).toEqual({ booked: 3, skipped: 0, failed: 1 });
      expect(spy).toHaveBeenCalledTimes(1);
      const line = String(spy.mock.calls[0]![0]);
      expect(line).toContain(w.slotId);
      expect(line).toContain('2027-01-11');
      expect(line).toContain('XX001');
      expect(line).not.toContain('boom');
    } finally {
      spy.mockRestore();
    }
    expect(await dates()).toEqual(['2027-01-04', '2027-01-18', '2027-01-25']);

    failOn.clear();
    expect(await book(TUE)).toEqual({ booked: 1, skipped: 0, failed: 0 });
    expect(await dates()).toEqual(MONDAYS);
  });

  it('leaves_out_occurrences_that_have_started_instead_of_throwing', async () => {
    await materialize(TUE);
    // Monday Jan 18 20:00 local: the 19:00 sessions of Jan 4, 11 and 18 have started, Jan 25 has not
    expect(await book('2027-01-18T18:00:00Z')).toEqual({ booked: 1, skipped: 0, failed: 0 });
    expect(await dates()).toEqual(['2027-01-25']);
  });

  it('books_nothing_before_books_from_or_for_a_stopped_series', async () => {
    await materialize(TUE);
    await owner`update app.standing_series set books_from = '2027-01-11' where id = ${w.seriesId}`;
    expect(await book('2027-01-12T08:00:00Z')).toEqual({ booked: 2, skipped: 0, failed: 0 });
    expect(await dates()).toEqual(['2027-01-18', '2027-01-25']);

    await owner`update app.standing_series set state = 'stopped', stopped_at = now(), stop_reason = 'stopped_by_staff'
                where id = ${w.seriesId}`;
    expect(await book(TUE)).toEqual({ booked: 0, skipped: 0, failed: 0 });
    expect(await dates()).toEqual(['2027-01-18', '2027-01-25']);
  });

  it('commits_a_reassigned_stop_and_reports_neither_booked_nor_skipped', async () => {
    await materialize(TUE);
    await owner`update app.trainer_assignments set valid_until = now() where member_id = ${w.memberId}`;
    expect(await book(TUE)).toEqual({ booked: 0, skipped: 0, failed: 0 });
    const [s] = await owner`select state, stop_reason from app.standing_series where id = ${w.seriesId}`;
    expect(s).toEqual({ state: 'stopped', stop_reason: 'trainee_reassigned' });
    expect(await dates()).toEqual([]);
  });
});

describe('queueStandingHoursNotices', () => {
  it('queues_a_booked_out_of_hours_occurrence_once', async () => {
    await materialize(TUE);
    await book(TUE);
    expect(await queueStandingHoursNotices(wdb)).toBeGreaterThanOrEqual(0);
    expect(await outboxCount('standing.occurrence_outside_hours')).toBe(0);
    await seedSpecialHours(w.b, { date: '2027-01-25', closed: true, windows: [] });
    await queueStandingHoursNotices(wdb);
    await queueStandingHoursNotices(wdb);
    expect(await outboxCount('standing.occurrence_outside_hours')).toBe(1);
  });
});

// D499: a trainer whose access to the branch is off gets no new occurrences; the dates stay unsettled, so they are booked
// once access is back on.
describe('a trainer whose access is off', () => {
  const switchOff = () =>
    owner`insert into app.staff_branch_access_off (organization_id, branch_id, staff_id)
          values (${w.b.orgId}, ${w.b.branchId}, ${w.trainer.staffId})`;
  const switchOn = () => owner`delete from app.staff_branch_access_off where staff_id = ${w.trainer.staffId}`;

  it('creates_nothing_and_does_not_throw_then_books_the_future_dates_once_access_is_back_on', async () => {
    await materialize(TUE);
    await switchOff();
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      expect(await book(TUE)).toEqual({ booked: 0, skipped: 0, failed: 0 });
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
    expect(await occurrences()).toEqual([]); // nothing booked and no skip recorded, so nothing is settled
    expect(await inbox('trainer', 'standing_occurrence_skipped')).toBe(0);

    await switchOn();
    // Monday Jan 12: the sessions of Jan 4 and 11 are past, Jan 18 and 25 are future
    expect(await book('2027-01-12T08:00:00Z')).toEqual({ booked: 2, skipped: 0, failed: 0 });
    expect(await dates()).toEqual(['2027-01-18', '2027-01-25']);
  });

  it('a_pass_through_runOnce_has_no_error_while_access_is_off', async () => {
    await switchOff();
    const result = await pass(TUE);
    expect(result.errors).toEqual({});
    expect(result.standing).toEqual({ booked: 0, skipped: 0, failed: 0 });
    expect(await dates()).toEqual([]);
  });

  it('switched_off_between_the_scan_and_the_booking_is_not_a_failure_and_is_booked_later', async () => {
    await materialize(TUE);
    beforeBooking.run = async (key) => {
      if (key === `${w.slotId}:2027-01-11`) await switchOff();
    };
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      // Jan 4 books; Jan 11 meets the switch and is dropped quietly; Jan 18 and 25 are no longer due
      expect(await book(TUE)).toEqual({ booked: 1, skipped: 0, failed: 0 });
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
    expect(await dates()).toEqual(['2027-01-04']);
    beforeBooking.run = null;
    await switchOn();
    expect(await book(TUE)).toEqual({ booked: 3, skipped: 0, failed: 0 });
    expect(await dates()).toEqual(MONDAYS);
  });
});
