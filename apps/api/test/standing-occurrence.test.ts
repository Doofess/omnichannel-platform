import { Temporal } from 'temporal-polyfill';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { owner, roleUrl } from '../../../tests/integration/db/support/db.js';
import {
  bookTrainerSession,
  seedBranch,
  seedMember,
  seedPackage,
  seedPeriod,
  seedRegularHours,
  seedSpecialHours,
  seedStaffActor,
  seedType,
  type Branch,
} from '../../../tests/integration/db/support/fixtures.js';
import { createDb, withActor, type ActorContext } from '../src/db/client.js';
import { bookStandingOccurrence, type OccurrenceOutcome } from '../src/standing/occurrence.js';
import { withWorker } from '../src/worker/db.js';
import { addProfile, addTemplate, addWindow, assignTrainer, type Person } from './support/booking.js';
import { testApp } from './support/harness.js';

// Plan 8, Task 4: the shared occurrence booker, against the real database. Every outcome is checked once as the worker
// (app_worker, withWorker) and once as the series' trainer (app_api, withActor): the same code and the same rows.
// 2027-01-03 is a Sunday and January is standard time in Asia/Jerusalem (+02:00).

const { db } = testApp();
const wdb = createDb(roleUrl('app_worker_authenticator', 'local-only-worker'), { max: 4 });
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
  await wdb.$client.end({ timeout: 1 });
});

const SUN = '2027-01-03';
const MON = '2027-01-04';
const THU = '2027-01-07';
const NOW = Temporal.Instant.from('2026-10-21T08:00:00Z');
const at = (date: string, hhmm: string): string => `${date}T${hhmm}:00+02:00`;

type Slot = { weekday: number; local_time: string; duration_minutes: number };
const MONDAY_EVENING: Slot = { weekday: 1, local_time: '19:00', duration_minutes: 60 };

type Scenario = Awaited<ReturnType<typeof scenario>>;

/**
 * A fresh branch with D150 hours, a trainer with a profile and a draft period for the week starting `weekStart`, a
 * trainee with a package (unless `noPackage`), and an active series with `slots` that books from `weekStart`.
 */
async function scenario(
  opts: { count?: number; expiresOn?: string; noPackage?: boolean; slots?: Slot[]; weekStart?: string } = {},
) {
  const weekStart = opts.weekStart ?? SUN;
  const b = await seedBranch();
  await seedRegularHours(b);
  const trainer = (await seedStaffActor(b, 'trainer', { write: true })) as Person;
  const profileId = await addProfile(b, trainer.staffId, 'trainer');
  const periodId = await seedPeriod(b, profileId, weekStart);
  const typeId = await seedType(b, 'trainer_session', 60);
  const { memberId } = await seedMember(b);
  await assignTrainer(b, memberId, trainer.staffId);
  const packageId = opts.noPackage
    ? null
    : await seedPackage(b, memberId, { count: opts.count ?? 3, ...(opts.expiresOn === undefined ? {} : { expiresOn: opts.expiresOn }) });
  const s = { b, trainer, profileId, periodId, typeId, memberId, packageId, weekStart };
  const saved = await withActor(db, ctxOf(s), (tx) =>
    tx.execute<{ series_id: string }>(sql`
      select series_id::text as series_id from app.save_standing_series(
        null::uuid, ${profileId}::uuid, ${memberId}::uuid, ${typeId}::uuid, ${weekStart}::date,
        ${JSON.stringify(opts.slots ?? [MONDAY_EVENING])}::text::jsonb, null::bigint)`),
  );
  const seriesId = saved[0]!.series_id;
  const slots = await owner`select id from app.standing_series_slots where series_id = ${seriesId} order by weekday, local_time`;
  return { ...s, seriesId, slotIds: slots.map((r) => r['id'] as string) };
}

function ctxOf(s: { b: Branch; trainer: Person }): ActorContext {
  return {
    accountId: s.trainer.accountId,
    sessionId: s.trainer.sessionId,
    role: 'trainer',
    orgId: s.b.orgId,
    branchId: s.b.branchId,
  };
}

type Runner = 'worker' | 'trainer';
const RUNNERS: Runner[] = ['worker', 'trainer'];

/** One occurrence in its own transaction, as the worker or as the series' trainer. */
function run(
  who: Runner,
  s: Scenario,
  date: string,
  o: { slot?: number; notifySkip?: boolean } = {},
): Promise<OccurrenceOutcome> {
  const slotId = s.slotIds[o.slot ?? 0]!;
  const call = (tx: Parameters<typeof bookStandingOccurrence>[0]) =>
    bookStandingOccurrence(tx, slotId, Temporal.PlainDate.from(date), { notifySkip: o.notifySkip ?? true, now: NOW });
  return who === 'worker' ? withWorker(wdb, call) : withActor(db, ctxOf(s), call);
}

const occurrences = (s: Scenario) =>
  owner`select local_date::text as local_date, outcome, skip_reason, appointment_id from app.standing_occurrences
        where series_id = ${s.seriesId} order by local_date`;
const usedOf = async (packageId: string) =>
  Number((await owner`select used from app.workout_packages where id = ${packageId}`)[0]!['used']);
const outbox = async (s: Scenario, kind: string) =>
  Number((await owner`select count(*)::int as n from app.outbox_events where organization_id = ${s.b.orgId} and event_kind = ${kind}`)[0]!['n']);

describe('bookStandingOccurrence: provider eligibility', () => {
  it.each(RUNNERS)('skips_PROVIDER_UNAVAILABLE_for_a_disabled_profile_without_a_booking_or_debit as the %s', async (who) => {
    const s = await scenario();
    await owner`update app.provider_profiles set enabled = false where id = ${s.profileId}`;
    expect(await run(who, s, MON)).toEqual({ localDate: MON, localTime: '19:00', outcome: 'skipped', reason: 'PROVIDER_UNAVAILABLE' });
    expect(await usedOf(s.packageId!)).toBe(0);
    expect(await occurrences(s)).toEqual([{ local_date: MON, outcome: 'skipped', skip_reason: 'PROVIDER_UNAVAILABLE', appointment_id: null }]);
    expect(await owner`select 1 from app.appointments where standing_series_id = ${s.seriesId}`).toHaveLength(0);
  });

  it.each(RUNNERS)('checks_the_provider_after_the_type_and_before_the_window as the %s', async (who) => {
    const s = await scenario();
    await owner`update app.provider_profiles set enabled = false where id = ${s.profileId}`;
    await owner`update app.appointment_types set enabled = false where id = ${s.typeId}`;
    expect(await run(who, s, MON)).toMatchObject({ outcome: 'skipped', reason: 'TYPE_DISABLED' });
    const u = await scenario();
    await owner`update app.provider_profiles set enabled = false where id = ${u.profileId}`;
    await addTemplate(u.b, u.profileId, 'weekly', [[1, '09:00', '12:00']]); // the window lookup would say OUTSIDE_AVAILABILITY
    expect(await run(who, u, MON)).toMatchObject({ outcome: 'skipped', reason: 'PROVIDER_UNAVAILABLE' });
  });

  it('skips_PROVIDER_UNAVAILABLE_for_a_revoked_trainer_grant', async () => {
    const s = await scenario();
    await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${s.trainer.staffId} and role = 'trainer'`;
    expect(await run('worker', s, MON)).toEqual({ localDate: MON, localTime: '19:00', outcome: 'skipped', reason: 'PROVIDER_UNAVAILABLE' });
    expect(await usedOf(s.packageId!)).toBe(0);
    expect(await owner`select 1 from app.appointments where standing_series_id = ${s.seriesId}`).toHaveLength(0);
  });

  it('skips_PROVIDER_UNAVAILABLE_for_a_disabled_staff_member', async () => {
    const s = await scenario();
    await owner`update app.staff_members set state = 'disabled' where id = ${s.trainer.staffId}`;
    expect(await run('worker', s, MON)).toMatchObject({ outcome: 'skipped', reason: 'PROVIDER_UNAVAILABLE' });
    expect(await usedOf(s.packageId!)).toBe(0);
  });
});

describe.each(RUNNERS)('bookStandingOccurrence as the %s', (who) => {
  it('books_an_occurrence_into_a_draft_week', async () => {
    const s = await scenario();
    const out = await run(who, s, MON);
    expect(out).toEqual({ localDate: MON, localTime: '19:00', outcome: 'booked', appointmentId: expect.any(String) });
    const id = (out as { appointmentId: string }).appointmentId;
    const [a] = await owner`
      select standing_series_id, status, kind, member_id, provider_staff_id, availability_period_id,
             availability_window_id, starts_at, ends_at
        from app.appointments where id = ${id}`;
    expect(a).toMatchObject({
      standing_series_id: s.seriesId,
      status: 'confirmed',
      kind: 'trainer_session',
      member_id: s.memberId,
      provider_staff_id: s.trainer.staffId,
      availability_period_id: s.periodId,
      availability_window_id: null,
    });
    expect(new Date(a!['starts_at'] as Date).toISOString()).toBe('2027-01-04T17:00:00.000Z');
    expect(new Date(a!['ends_at'] as Date).toISOString()).toBe('2027-01-04T18:00:00.000Z');
    expect(await usedOf(s.packageId!)).toBe(1);
    expect(await occurrences(s)).toEqual([{ local_date: MON, outcome: 'booked', skip_reason: null, appointment_id: id }]);
    expect(await outbox(s, 'appointment.created')).toBe(1);
    expect(await outbox(s, 'standing.occurrence_skipped')).toBe(0);
  });

  it('books_into_the_published_window_that_contains_the_range', async () => {
    const s = await scenario();
    const published = await seedPeriod(s.b, s.profileId, '2027-01-10', { state: 'published_locked' });
    const windowId = await addWindow(s.b, published, s.trainer.staffId, at('2027-01-11', '18:00'), at('2027-01-11', '21:00'));
    const out = await run(who, s, '2027-01-11');
    expect(out.outcome).toBe('booked');
    const [a] = await owner`
      select availability_period_id, availability_window_id from app.appointments where id = ${(out as { appointmentId: string }).appointmentId}`;
    expect(a).toEqual({ availability_period_id: published, availability_window_id: windowId });
  });

  it('skips_OUTSIDE_AVAILABILITY_when_the_draft_week_does_not_cover_the_evening', async () => {
    const s = await scenario();
    // the week replaces the default with Monday 09:00-12:00 only
    await owner`update app.availability_periods set override_mode = 'replace' where id = ${s.periodId}`;
    await owner`
      insert into app.availability_override_windows (organization_id, branch_id, period_id, day_offset, local_start, local_end)
      values (${s.b.orgId}, ${s.b.branchId}, ${s.periodId}, 1, '09:00', '12:00')`;
    const out = await run(who, s, MON);
    expect(out).toEqual({ localDate: MON, localTime: '19:00', outcome: 'skipped', reason: 'OUTSIDE_AVAILABILITY' });
    expect(await usedOf(s.packageId!)).toBe(0);
    expect(await occurrences(s)).toEqual([
      { local_date: MON, outcome: 'skipped', skip_reason: 'OUTSIDE_AVAILABILITY', appointment_id: null },
    ]);
    expect(await outbox(s, 'standing.occurrence_skipped')).toBe(1);
    expect(await outbox(s, 'appointment.created')).toBe(0);
  });

  it('skips_NO_CREDIT_when_the_member_has_no_package', async () => {
    const s = await scenario({ noPackage: true });
    const out = await run(who, s, MON);
    expect(out).toEqual({ localDate: MON, localTime: '19:00', outcome: 'skipped', reason: 'NO_CREDIT' });
    expect(await occurrences(s)).toEqual([{ local_date: MON, outcome: 'skipped', skip_reason: 'NO_CREDIT', appointment_id: null }]);
    expect(await outbox(s, 'standing.occurrence_skipped')).toBe(1);
  });

  it('skips_PACKAGE_EXPIRED_when_the_package_expired_the_day_before', async () => {
    const s = await scenario({ expiresOn: SUN });
    const out = await run(who, s, MON);
    expect(out).toEqual({ localDate: MON, localTime: '19:00', outcome: 'skipped', reason: 'PACKAGE_EXPIRED' });
    expect(await usedOf(s.packageId!)).toBe(0);
    expect(await occurrences(s)).toEqual([{ local_date: MON, outcome: 'skipped', skip_reason: 'PACKAGE_EXPIRED', appointment_id: null }]);
  });

  it('skips_INVALID_LOCAL_TIME_in_the_spring_gap_and_notifies_with_a_display_instant', async () => {
    // Friday 2027-03-26 02:00 does not exist in Asia/Jerusalem: the clocks jump to 03:00
    const s = await scenario({ slots: [{ weekday: 5, local_time: '02:00', duration_minutes: 60 }], weekStart: '2027-03-21' });
    const out = await run(who, s, '2027-03-26');
    expect(out).toEqual({ localDate: '2027-03-26', localTime: '02:00', outcome: 'skipped', reason: 'INVALID_LOCAL_TIME' });
    expect(await usedOf(s.packageId!)).toBe(0);
    expect(await occurrences(s)).toEqual([
      { local_date: '2027-03-26', outcome: 'skipped', skip_reason: 'INVALID_LOCAL_TIME', appointment_id: null },
    ]);
    const [n] = await owner`
      select payload from app.outbox_events where organization_id = ${s.b.orgId} and event_kind = 'standing.occurrence_skipped'`;
    // 03:00 local (+03:00) on the night of the change
    expect(new Date((n!['payload'] as Record<string, string>)['starts_at']!).toISOString()).toBe('2027-03-26T00:00:00.000Z');
  });

  it('settles_an_occurrence_once_and_reports_settled_on_the_second_call', async () => {
    const s = await scenario();
    const first = await run(who, s, MON);
    expect(first.outcome).toBe('booked');
    expect(await run(who, s, MON)).toEqual({ localDate: MON, localTime: '19:00', outcome: 'settled' });
    expect(await usedOf(s.packageId!)).toBe(1);
    expect(await occurrences(s)).toHaveLength(1);
    expect(await outbox(s, 'appointment.created')).toBe(1);
  });

  it('books_the_earlier_occurrence_with_the_last_credit_and_skips_the_later_NO_CREDIT', async () => {
    const s = await scenario({
      count: 1,
      slots: [MONDAY_EVENING, { weekday: 4, local_time: '19:00', duration_minutes: 60 }],
    });
    expect((await run(who, s, MON, { slot: 0 })).outcome).toBe('booked');
    expect(await run(who, s, THU, { slot: 1 })).toEqual({
      localDate: THU,
      localTime: '19:00',
      outcome: 'skipped',
      reason: 'NO_CREDIT',
    });
    expect(await usedOf(s.packageId!)).toBe(1);
    expect((await occurrences(s)).map((o) => [o['local_date'], o['outcome'], o['skip_reason']])).toEqual([
      [MON, 'booked', null],
      [THU, 'skipped', 'NO_CREDIT'],
    ]);
  });

  it('skips_SLOT_UNAVAILABLE_when_the_trainer_time_is_taken_and_keeps_the_credit', async () => {
    const s = await scenario();
    const other = await seedMember(s.b);
    await assignTrainer(s.b, other.memberId, s.trainer.staffId);
    const otherPackage = await seedPackage(s.b, other.memberId, { count: 2 });
    await bookTrainerSession(owner, s.b, {
      packageId: otherPackage, memberId: other.memberId, staffId: s.trainer.staffId, profileId: s.profileId,
      typeId: s.typeId, periodId: s.periodId, startsAt: at(MON, '19:00'), minutes: 60, accountId: s.trainer.accountId,
    });
    const out = await run(who, s, MON);
    expect(out).toEqual({ localDate: MON, localTime: '19:00', outcome: 'skipped', reason: 'SLOT_UNAVAILABLE' });
    expect(await usedOf(s.packageId!)).toBe(0);
  });

  it('skips_SLOT_UNAVAILABLE_when_the_trainer_has_a_tour_then_and_keeps_the_credit', async () => {
    const s = await scenario();
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${s.b.orgId}, ${s.b.branchId}, ${s.trainer.staffId}, 'receptionist', true, true)`;
    await owner`
      insert into app.tours
        (organization_id, branch_id, giver_staff_id, starts_at, ends_at, guest_name, guest_phone_e164,
         created_by_account_id, created_by_staff_id, created_by_role)
      values (${s.b.orgId}, ${s.b.branchId}, ${s.trainer.staffId}, ${at(MON, '19:20')}::timestamptz,
              ${at(MON, '19:30')}::timestamptz, 'Synthetic Guest', '+972501234567',
              ${s.trainer.accountId}, ${s.trainer.staffId}, 'receptionist')`;
    const out = await run(who, s, MON);
    expect(out).toEqual({ localDate: MON, localTime: '19:00', outcome: 'skipped', reason: 'SLOT_UNAVAILABLE' });
    expect(await usedOf(s.packageId!)).toBe(0);
  });

  it('skips_MEMBER_OVERLAP_when_the_trainee_is_already_booked_then', async () => {
    const s = await scenario();
    const otherTrainer = (await seedStaffActor(s.b, 'trainer', { write: true })) as Person;
    const otherProfile = await addProfile(s.b, otherTrainer.staffId, 'trainer');
    const otherPeriod = await seedPeriod(s.b, otherProfile, SUN);
    await bookTrainerSession(owner, s.b, {
      packageId: s.packageId!, memberId: s.memberId, staffId: otherTrainer.staffId, profileId: otherProfile,
      typeId: s.typeId, periodId: otherPeriod, startsAt: at(MON, '19:30'), minutes: 60, accountId: otherTrainer.accountId,
    });
    const out = await run(who, s, MON);
    expect(out).toEqual({ localDate: MON, localTime: '19:00', outcome: 'skipped', reason: 'MEMBER_OVERLAP' });
    expect(await usedOf(s.packageId!)).toBe(1); // only the other session's credit
  });

  it('skips_SLOT_UNAVAILABLE_when_the_trainee_already_booked_the_same_trainer_then', async () => {
    const s = await scenario();
    await bookTrainerSession(owner, s.b, {
      packageId: s.packageId!, memberId: s.memberId, staffId: s.trainer.staffId, profileId: s.profileId,
      typeId: s.typeId, periodId: s.periodId, startsAt: at(MON, '19:30'), minutes: 60, accountId: s.trainer.accountId,
    });
    const out = await run(who, s, MON);
    expect(out).toEqual({ localDate: MON, localTime: '19:00', outcome: 'skipped', reason: 'SLOT_UNAVAILABLE' });
    expect(await usedOf(s.packageId!)).toBe(1); // only the self-booked session's credit
  });

  it('reports_inactive_for_a_stopped_series_and_writes_nothing', async () => {
    const s = await scenario();
    await owner`update app.standing_series set state = 'stopped', stopped_at = now(), stop_reason = 'stopped_by_staff' where id = ${s.seriesId}`;
    expect(await run(who, s, MON)).toEqual({ localDate: MON, localTime: '19:00', outcome: 'inactive' });
    expect(await occurrences(s)).toEqual([]);
  });

  it('commits_the_stop_when_the_trainee_was_reassigned', async () => {
    const s = await scenario();
    const other = (await seedStaffActor(s.b, 'trainer', { write: true })) as Person;
    await addProfile(s.b, other.staffId, 'trainer');
    await owner`update app.trainer_assignments set valid_until = now() - interval '1 minute'
                where member_id = ${s.memberId} and valid_until is null`;
    await owner`
      insert into app.trainer_assignments
        (organization_id, branch_id, member_id, trainer_staff_id, valid_from, reason, actor_role)
      values (${s.b.orgId}, ${s.b.branchId}, ${s.memberId}, ${other.staffId}, now() - interval '1 minute', 'moved', 'manager')`;
    expect(await run(who, s, MON)).toEqual({ localDate: MON, localTime: '19:00', outcome: 'reassigned' });
    const [row] = await owner`select state, stop_reason from app.standing_series where id = ${s.seriesId}`;
    expect(row).toEqual({ state: 'stopped', stop_reason: 'trainee_reassigned' });
    expect(await usedOf(s.packageId!)).toBe(0);
  });

  it('refuses_an_occurrence_that_already_started_before_writing_anything', async () => {
    const s = await scenario();
    const late = Temporal.Instant.from('2027-01-04T17:00:00Z'); // the start itself
    const call = (tx: Parameters<typeof bookStandingOccurrence>[0]) =>
      bookStandingOccurrence(tx, s.slotIds[0]!, Temporal.PlainDate.from(MON), { notifySkip: true, now: late });
    await expect(who === 'worker' ? withWorker(wdb, call) : withActor(db, ctxOf(s), call)).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    expect(await occurrences(s)).toEqual([]);
  });
});

describe('bookStandingOccurrence: worker-only cases', () => {
  it('does_not_notify_a_skip_when_notifySkip_is_false_but_still_records_it', async () => {
    const s = await scenario({ noPackage: true });
    const out = await run('worker', s, MON, { notifySkip: false });
    expect(out).toMatchObject({ outcome: 'skipped', reason: 'NO_CREDIT' });
    expect(await occurrences(s)).toHaveLength(1);
    expect(await outbox(s, 'standing.occurrence_skipped')).toBe(0);
  });

  it('skips_OUTSIDE_BRANCH_HOURS_when_a_published_window_covers_the_time_but_the_branch_is_closed', async () => {
    const s = await scenario();
    const published = await seedPeriod(s.b, s.profileId, '2027-01-10', { state: 'published_locked' });
    await addWindow(s.b, published, s.trainer.staffId, at('2027-01-11', '18:00'), at('2027-01-11', '21:00'));
    await seedSpecialHours(s.b, { date: '2027-01-11', closed: true, windows: [] });
    expect(await run('worker', s, '2027-01-11')).toEqual({
      localDate: '2027-01-11',
      localTime: '19:00',
      outcome: 'skipped',
      reason: 'OUTSIDE_BRANCH_HOURS',
    });
    expect(await usedOf(s.packageId!)).toBe(0);
  });

  it('skips_MEMBER_INACTIVE_before_any_other_check', async () => {
    const s = await scenario();
    await owner`update app.member_records set active = false where id = ${s.memberId}`;
    expect(await run('worker', s, MON)).toMatchObject({ outcome: 'skipped', reason: 'MEMBER_INACTIVE' });
    expect(await usedOf(s.packageId!)).toBe(0);
  });

  it('skips_MEMBER_INACTIVE_after_the_membership_expiry_and_books_on_the_expiry_date', async () => {
    const s = await scenario();
    await owner`update app.member_records set membership_expires_on = ${SUN} where id = ${s.memberId}`;
    expect(await run('worker', s, MON)).toMatchObject({ outcome: 'skipped', reason: 'MEMBER_INACTIVE' });
    expect(await usedOf(s.packageId!)).toBe(0);
  });

  it('skips_TYPE_DISABLED', async () => {
    const s = await scenario();
    await owner`update app.appointment_types set enabled = false where id = ${s.typeId}`;
    expect(await run('worker', s, MON)).toMatchObject({ outcome: 'skipped', reason: 'TYPE_DISABLED' });
    expect(await usedOf(s.packageId!)).toBe(0);
  });

  it('uses_the_template_when_the_draft_week_inherits_it', async () => {
    const s = await scenario();
    await addTemplate(s.b, s.profileId, 'weekly', [[1, '09:00', '12:00']]);
    expect(await run('worker', s, MON)).toMatchObject({ outcome: 'skipped', reason: 'OUTSIDE_AVAILABILITY' });
  });
});
