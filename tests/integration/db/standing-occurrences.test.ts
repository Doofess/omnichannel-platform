import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterEach, describe, expect, it } from 'vitest';
import {
  applyApiContext,
  connect,
  expectRule,
  owner,
  roleUrl,
  withWorker,
  type ApiContext,
} from './support/db.js';
import {
  bookTrainerSession,
  seedBranch,
  seedMember,
  seedPackage,
  seedPeriod,
  seedProvider,
  seedRegularHours,
  seedSpecialHours,
  seedStaffActor,
  seedType,
  type Actor,
  type Branch,
} from './support/fixtures.js';

// Plan 8, Task 3 (D189, D190): the SQL the standing-series worker books through. app.lock_standing_occurrence takes
// the booking locks for one (slot, date); app.book_standing_occurrence books it or records a skip; app.record_standing_skip
// is the skip door; app.worker_queue_standing_hours_notices queues the hours notices. 2027-01-03 is a Sunday and January
// is standard time in Asia/Jerusalem (+02:00), so Monday 2027-01-04 19:00 local is 19:00+02:00.

const SUN = '2027-01-03';
const MON = '2027-01-04';
const at = (date: string, hhmm: string): string => `${date}T${hhmm}:00+02:00`;

type Staff = Actor & { staffId: string };

async function profileFor(b: Branch, staffId: string, kind: 'trainer' | 'consultant'): Promise<string> {
  const id = randomUUID();
  await owner`
    insert into app.provider_profiles
      (id, organization_id, branch_id, staff_id, provider_kind, enabled, whatsapp_opt_in)
    values (${id}, ${b.orgId}, ${b.branchId}, ${staffId}, ${kind}, true, false)`;
  return id;
}

async function assign(b: Branch, memberId: string, trainerStaffId: string): Promise<void> {
  await owner`
    insert into app.trainer_assignments
      (organization_id, branch_id, member_id, trainer_staff_id, valid_from, reason, actor_role)
    values (${b.orgId}, ${b.branchId}, ${memberId}, ${trainerStaffId},
            ${new Date(Date.now() - 86_400_000).toISOString()}, 'test assignment', 'manager')`;
}

const ctxOf = (b: Branch, actor: Actor): ApiContext => ({ orgId: b.orgId, branchId: b.branchId, actor });

type Scenario = Awaited<ReturnType<typeof scenario>>;

/**
 * A fresh branch with D150 hours, a trainer with a profile and a draft period for the week of 2027-01-03, a trainee
 * with a package, and an active series with one slot (Monday 19:00, 60 minutes) that books from 2027-01-03.
 */
async function scenario(opts: { count?: number; expiresOn?: string } = {}) {
  const b = await seedBranch();
  await seedRegularHours(b);
  const trainer = (await seedStaffActor(b, 'trainer', { write: true })) as Staff;
  const profileId = await profileFor(b, trainer.staffId, 'trainer');
  const periodId = await seedPeriod(b, profileId, SUN);
  const typeId = await seedType(b, 'trainer_session', 60);
  const { memberId } = await seedMember(b);
  await assign(b, memberId, trainer.staffId);
  const packageId = await seedPackage(b, memberId, { count: opts.count ?? 3, ...(opts.expiresOn === undefined ? {} : { expiresOn: opts.expiresOn }) });
  const manager = (await seedStaffActor(b, 'manager', { write: true })) as Staff;
  const [saved] = await apiTx(ctxOf(b, trainer), (tx) =>
    tx`select * from app.save_standing_series(
         null::uuid, ${profileId}::uuid, ${memberId}::uuid, ${typeId}::uuid, ${SUN}::date,
         ${JSON.stringify([{ weekday: 1, local_time: '19:00', duration_minutes: 60 }])}::text::jsonb, null::bigint)`,
  );
  const seriesId = saved!['series_id'] as string;
  const [slot] = await owner`select id from app.standing_series_slots where series_id = ${seriesId}`;
  return { b, trainer, manager, profileId, periodId, typeId, memberId, packageId, seriesId, slotId: slot!['id'] as string };
}

/** A transaction as app_api, connected through app_api_authenticator like the real API. */
let apiPool: postgres.Sql | undefined;
async function apiTx<T>(ctx: ApiContext, fn: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
  apiPool ??= postgres(roleUrl('app_api_authenticator', 'local-only-app-api'), { onnotice: () => {}, max: 4 });
  return (await apiPool.begin(async (tx) => {
    await tx`SET LOCAL ROLE app_api`;
    await applyApiContext(tx, ctx);
    return fn(tx);
  })) as T;
}

type BookOver = Partial<{
  date: string;
  startsAt: string;
  endsAt: string;
  period: string;
  window: string | null;
  pkg: string;
  notify: boolean;
}>;

function bookCall(tx: postgres.TransactionSql, s: Scenario, o: BookOver = {}) {
  const date = o.date ?? MON;
  return tx`
    select * from app.book_standing_occurrence(
      ${s.slotId}::uuid, ${date}::date, ${o.startsAt ?? at(date, '19:00')}::timestamptz,
      ${o.endsAt ?? at(date, '20:00')}::timestamptz, ${o.period ?? s.periodId}::uuid,
      ${o.window ?? null}::uuid, ${o.pkg ?? s.packageId}::uuid, ${o.notify ?? true}::boolean)`;
}

const lockCall = (tx: postgres.TransactionSql, s: Scenario, date = MON) =>
  tx`select * from app.lock_standing_occurrence(${s.slotId}::uuid, ${date}::date)`;

/** The worker's shape: lock then book in one transaction. */
const lockAndBook = (s: Scenario, o: BookOver = {}) =>
  withWorker(async (tx) => {
    const [lock] = await lockCall(tx, s, o.date ?? MON);
    const [book] = await bookCall(tx, s, o);
    return { lock: lock!, book: book! };
  });

const count = async (q: Promise<postgres.RowList<postgres.Row[]>>): Promise<number> => Number((await q)[0]!['n']);

const occurrences = (s: Scenario) =>
  owner`select outcome, skip_reason, appointment_id from app.standing_occurrences where slot_id = ${s.slotId} order by local_date`;
const outbox = (s: Scenario, kind: string) =>
  owner`select count(*)::int as n from app.outbox_events where organization_id = ${s.b.orgId} and event_kind = ${kind}`;
const usedOf = async (packageId: string) =>
  Number((await owner`select used from app.workout_packages where id = ${packageId}`)[0]!['used']);

const open: postgres.Sql[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.end({ timeout: 5 })));
});

describe('app.lock_standing_occurrence and app.book_standing_occurrence: booking', () => {
  it('lock_then_book_writes_one_appointment_one_debit_one_event_and_a_booked_occurrence', async () => {
    const s = await scenario();
    const { lock, book } = await lockAndBook(s);
    expect(lock).toMatchObject({
      status: 'ok',
      series_id: s.seriesId,
      member_id: s.memberId,
      trainer_staff_id: s.trainer.staffId,
      provider_profile_id: s.profileId,
      appointment_type_id: s.typeId,
      weekday: 1,
      duration_minutes: 60,
      period_ids: [s.periodId],
    });
    expect((lock['books_from'] as Date).toISOString().slice(0, 10)).toBe('2027-01-03');
    expect(book['skip_reason']).toBeNull();
    const id = book['appointment_id'] as string;
    const [a] = await owner`
      select standing_series_id, status, kind, member_id, provider_staff_id, availability_period_id,
             created_by_staff_id, created_by_role, duration_minutes, starts_at, ends_at
        from app.appointments where id = ${id}`;
    expect(a).toMatchObject({
      standing_series_id: s.seriesId,
      status: 'confirmed',
      kind: 'trainer_session',
      member_id: s.memberId,
      provider_staff_id: s.trainer.staffId,
      availability_period_id: s.periodId,
      created_by_staff_id: s.trainer.staffId,
      created_by_role: 'trainer',
      duration_minutes: 60,
    });
    expect(new Date(a!['starts_at'] as Date).toISOString()).toBe('2027-01-04T17:00:00.000Z');
    expect(await usedOf(s.packageId)).toBe(1);
    const ledger = await owner`
      select entry_kind, delta, reason, package_id, actor_role from app.credit_ledger where appointment_id = ${id}`;
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({ entry_kind: 'consume', delta: -1, reason: 'booking', package_id: s.packageId, actor_role: 'system' });
    const events = await owner`select event_kind, appointment_version, actor_role from app.appointment_events where appointment_id = ${id}`;
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ event_kind: 'created', appointment_version: '1', actor_role: 'system' });
    const out = await owner`
      select aggregate_kind, aggregate_version, payload_version, payload, dedup_key
        from app.outbox_events where aggregate_id = ${id} and event_kind = 'appointment.created'`;
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      aggregate_kind: 'appointment',
      aggregate_version: '1',
      payload_version: 2,
      dedup_key: `appointment.created:${id}:1`,
    });
    expect(out[0]!['payload']).toEqual({ appointment_id: id, member_id: s.memberId, funded_by: 'package', usable_after: 2 });
    expect(await occurrences(s)).toEqual([{ outcome: 'booked', skip_reason: null, appointment_id: id }]);
  });

  it('a_settled_occurrence_is_reported_settled_and_not_booked_again', async () => {
    const s = await scenario();
    await lockAndBook(s);
    const lock = await withWorker((tx) => lockCall(tx, s));
    expect(lock[0]!['status']).toBe('settled');
    expect(await usedOf(s.packageId)).toBe(1);
  });

  it('booking_a_settled_occurrence_again_is_refused', async () => {
    const s = await scenario();
    await lockAndBook(s);
    await expectRule(lockAndBook(s), 'INVALID_REQUEST');
    expect(await usedOf(s.packageId)).toBe(1);
  });

  it('a_stopped_series_and_a_retired_slot_report_inactive', async () => {
    const s = await scenario();
    await owner`update app.standing_series_slots set retired_at = now() where id = ${s.slotId}`;
    expect((await withWorker((tx) => lockCall(tx, s)))[0]!['status']).toBe('inactive');
    const t = await scenario();
    await owner`update app.standing_series set state = 'stopped', stopped_at = now(), stop_reason = 'stopped_by_staff' where id = ${t.seriesId}`;
    expect((await withWorker((tx) => lockCall(tx, t)))[0]!['status']).toBe('inactive');
  });

  it('an_unknown_slot_is_not_found', async () => {
    const s = await scenario();
    await expectRule(withWorker((tx) => tx`select * from app.lock_standing_occurrence(${randomUUID()}::uuid, ${MON}::date)`), 'NOT_FOUND');
    await expectRule(withWorker((tx) => bookCall(tx, { ...s, slotId: randomUUID() })), 'NOT_FOUND');
  });

  it('an_assignment_moved_to_another_trainer_reports_reassigned_and_stops_the_series', async () => {
    const s = await scenario();
    const other = await seedProvider(s.b, 'trainer');
    await owner`update app.trainer_assignments set valid_until = now() - interval '1 minute'
                where member_id = ${s.memberId} and valid_until is null`;
    await owner`
      insert into app.trainer_assignments
        (organization_id, branch_id, member_id, trainer_staff_id, valid_from, reason, actor_role)
      values (${s.b.orgId}, ${s.b.branchId}, ${s.memberId}, ${other.staffId}, now() - interval '1 minute', 'moved', 'manager')`;
    const lock = await withWorker((tx) => lockCall(tx, s));
    expect(lock[0]!['status']).toBe('reassigned');
    const [row] = await owner`select state, stop_reason from app.standing_series where id = ${s.seriesId}`;
    expect(row).toEqual({ state: 'stopped', stop_reason: 'trainee_reassigned' });
    expect((await withWorker((tx) => lockCall(tx, s)))[0]!['status']).toBe('inactive');
  });

  it('no_credit_left_refuses_the_booking_and_leaves_nothing_behind', async () => {
    const s = await scenario({ count: 1 });
    const other = await seedProvider(s.b, 'trainer');
    await bookTrainerSession(owner, s.b, {
      memberId: s.memberId, staffId: other.staffId, profileId: other.profileId, typeId: s.typeId,
      periodId: await seedPeriod(s.b, other.profileId, SUN), packageId: s.packageId,
      startsAt: at(SUN, '10:00'), minutes: 60, accountId: s.trainer.accountId,
    });
    await expectRule(lockAndBook(s), 'FUNDING_CHANGED');
    expect(await usedOf(s.packageId)).toBe(1);
    expect(await occurrences(s)).toEqual([]);
    expect(await count(owner`select count(*)::int as n from app.appointments where standing_series_id = ${s.seriesId}`)).toBe(0);
  });

  it('an_expired_package_refuses_the_booking', async () => {
    const s = await scenario({ expiresOn: SUN });
    await expectRule(lockAndBook(s), 'FUNDING_CHANGED');
  });

  it('mismatched_times_are_invalid_requests', async () => {
    const s = await scenario();
    await expectRule(lockAndBook(s, { startsAt: at(MON, '18:00'), endsAt: at(MON, '19:00') }), 'INVALID_REQUEST');
    await expectRule(lockAndBook(s, { endsAt: at(MON, '20:30') }), 'INVALID_REQUEST');
    await expectRule(lockAndBook(s, { date: '2027-01-05', startsAt: at(MON, '19:00'), endsAt: at(MON, '20:00') }), 'INVALID_REQUEST');
    await expectRule(lockAndBook(s, { date: '2020-01-06', startsAt: at('2020-01-06', '19:00'), endsAt: at('2020-01-06', '20:00') }), 'INVALID_REQUEST');
    await expectRule(lockAndBook(s, { period: randomUUID() }), 'INVALID_REQUEST');
    expect(await usedOf(s.packageId)).toBe(0);
  });

  it('a_period_of_another_provider_is_an_invalid_request', async () => {
    const s = await scenario();
    const p2 = await seedProvider(s.b, 'trainer');
    const foreign = await seedPeriod(s.b, p2.profileId, SUN);
    await expectRule(lockAndBook(s, { period: foreign }), 'INVALID_REQUEST');
  });
});

describe('app.book_standing_occurrence: skips', () => {
  it('a_provider_appointment_at_that_time_is_a_slot_unavailable_skip_with_one_notice', async () => {
    const s = await scenario();
    const { memberId: m2 } = await seedMember(s.b);
    const p2 = await seedPackage(s.b, m2, { count: 2 });
    await bookTrainerSession(owner, s.b, {
      memberId: m2, staffId: s.trainer.staffId, profileId: s.profileId, typeId: s.typeId, periodId: s.periodId,
      packageId: p2, startsAt: at(MON, '19:00'), minutes: 60, accountId: s.trainer.accountId,
    });
    const { book } = await lockAndBook(s);
    expect(book).toMatchObject({ appointment_id: null, skip_reason: 'SLOT_UNAVAILABLE' });
    expect(await occurrences(s)).toEqual([{ outcome: 'skipped', skip_reason: 'SLOT_UNAVAILABLE', appointment_id: null }]);
    expect(await usedOf(s.packageId)).toBe(0);
    expect(await count(outbox(s, 'standing.occurrence_skipped'))).toBe(1);
    const [o] = await owner`
      select aggregate_kind, aggregate_id, payload, dedup_key from app.outbox_events
       where organization_id = ${s.b.orgId} and event_kind = 'standing.occurrence_skipped'`;
    expect(o).toMatchObject({ aggregate_kind: 'standing_series', aggregate_id: s.seriesId, dedup_key: `standing.skipped:${s.slotId}:${MON}` });
    expect(o!['payload']).toMatchObject({ series_id: s.seriesId, slot_id: s.slotId, local_date: MON, reason: 'SLOT_UNAVAILABLE' });
    // repeating the skip changes nothing
    await withWorker((tx) => tx`select app.record_standing_skip(${s.slotId}::uuid, ${MON}::date, ${at(MON, '19:00')}::timestamptz, 'SLOT_UNAVAILABLE', true)`);
    expect(await count(outbox(s, 'standing.occurrence_skipped'))).toBe(1);
    expect(await occurrences(s)).toHaveLength(1);
  });

  it('a_tour_of_the_trainer_at_that_time_is_a_slot_unavailable_skip_with_one_notice', async () => {
    const s = await scenario();
    // one person, two roles: the trainer also holds a receptionist grant and gives a tour at the slot's time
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
    const { book } = await lockAndBook(s);
    expect(book).toMatchObject({ appointment_id: null, skip_reason: 'SLOT_UNAVAILABLE' });
    expect(await occurrences(s)).toEqual([{ outcome: 'skipped', skip_reason: 'SLOT_UNAVAILABLE', appointment_id: null }]);
    expect(await usedOf(s.packageId)).toBe(0);
    expect(await count(outbox(s, 'standing.occurrence_skipped'))).toBe(1);
  });

  it('a_member_overlap_is_a_member_overlap_skip', async () => {
    const s = await scenario();
    const other = await seedProvider(s.b, 'trainer');
    const otherPeriod = await seedPeriod(s.b, other.profileId, SUN);
    await bookTrainerSession(owner, s.b, {
      memberId: s.memberId, staffId: other.staffId, profileId: other.profileId, typeId: s.typeId, periodId: otherPeriod,
      packageId: s.packageId, startsAt: at(MON, '19:30'), minutes: 60, accountId: s.trainer.accountId,
    });
    const { book } = await lockAndBook(s);
    expect(book).toMatchObject({ appointment_id: null, skip_reason: 'MEMBER_OVERLAP' });
    expect(await occurrences(s)).toEqual([{ outcome: 'skipped', skip_reason: 'MEMBER_OVERLAP', appointment_id: null }]);
    expect(await usedOf(s.packageId)).toBe(1); // only the other session's debit
  });

  it('a_booking_of_the_trainee_with_the_same_trainer_is_a_slot_unavailable_skip_that_keeps_the_credit', async () => {
    const s = await scenario();
    await bookTrainerSession(owner, s.b, {
      memberId: s.memberId, staffId: s.trainer.staffId, profileId: s.profileId, typeId: s.typeId, periodId: s.periodId,
      packageId: s.packageId, startsAt: at(MON, '19:30'), minutes: 60, accountId: s.trainer.accountId,
    });
    const { book } = await lockAndBook(s);
    expect(book).toMatchObject({ appointment_id: null, skip_reason: 'SLOT_UNAVAILABLE' });
    expect(await occurrences(s)).toEqual([{ outcome: 'skipped', skip_reason: 'SLOT_UNAVAILABLE', appointment_id: null }]);
    expect(await usedOf(s.packageId)).toBe(1); // only the self-booked session's debit; the skip rolled its own back
    expect(await count(owner`select count(*)::int as n from app.appointments where standing_series_id = ${s.seriesId}`)).toBe(0);
  });

  it('special_hours_closing_the_date_is_an_outside_branch_hours_skip_and_rolls_back_the_debit', async () => {
    const s = await scenario();
    await seedSpecialHours(s.b, { date: MON, closed: true, windows: [] });
    const { book } = await lockAndBook(s);
    expect(book).toMatchObject({ appointment_id: null, skip_reason: 'OUTSIDE_BRANCH_HOURS' });
    expect(await usedOf(s.packageId)).toBe(0);
    expect(await count(owner`select count(*)::int as n from app.appointments where standing_series_id = ${s.seriesId}`)).toBe(0);
    expect(await count(owner`select count(*)::int as n from app.credit_ledger where member_id = ${s.memberId} and entry_kind = 'consume'`)).toBe(0);
    expect(await count(outbox(s, 'standing.occurrence_skipped'))).toBe(1);
  });

  it('notify_false_writes_the_skip_without_an_outbox_event', async () => {
    const s = await scenario();
    await seedSpecialHours(s.b, { date: MON, closed: true, windows: [] });
    const { book } = await lockAndBook(s, { notify: false });
    expect(book['skip_reason']).toBe('OUTSIDE_BRANCH_HOURS');
    expect(await occurrences(s)).toHaveLength(1);
    expect(await count(outbox(s, 'standing.occurrence_skipped'))).toBe(0);
  });

  it('record_standing_skip_accepts_a_display_only_start_and_rejects_an_unknown_reason', async () => {
    const s = await scenario();
    // a start that is not local_date + local_time (a DST-gap display instant)
    await withWorker((tx) => tx`select app.record_standing_skip(${s.slotId}::uuid, ${MON}::date, ${at(MON, '20:00')}::timestamptz, 'INVALID_LOCAL_TIME', true)`);
    expect(await occurrences(s)).toEqual([{ outcome: 'skipped', skip_reason: 'INVALID_LOCAL_TIME', appointment_id: null }]);
    const t = await scenario();
    await expect(
      withWorker((tx) => tx`select app.record_standing_skip(${t.slotId}::uuid, ${MON}::date, ${at(MON, '19:00')}::timestamptz, 'NOT_A_REASON', true)`),
    ).rejects.toMatchObject({ code: '23514' });
  });
});

describe('app.worker_queue_standing_hours_notices', () => {
  it('queues_one_notice_for_a_booked_occurrence_that_no_longer_fits_the_hours', async () => {
    const s = await scenario();
    const { book } = await lockAndBook(s);
    const id = book['appointment_id'] as string;
    // drain whatever other tests left, then close the date
    await withWorker((tx) => tx`select app.worker_queue_standing_hours_notices()`);
    await seedSpecialHours(s.b, { date: MON, closed: true, windows: [] });
    const first = await withWorker((tx) => tx`select app.worker_queue_standing_hours_notices() as n`);
    expect(Number(first[0]!['n'])).toBeGreaterThanOrEqual(1);
    const [o] = await owner`
      select aggregate_kind, aggregate_id, payload, dedup_key from app.outbox_events
       where organization_id = ${s.b.orgId} and event_kind = 'standing.occurrence_outside_hours'`;
    expect(o).toMatchObject({ aggregate_kind: 'appointment', aggregate_id: id, dedup_key: `standing.outside_hours:${id}` });
    expect(o!['payload']).toEqual({ appointment_id: id, series_id: s.seriesId });
    const second = await withWorker((tx) => tx`select app.worker_queue_standing_hours_notices() as n`);
    expect(Number(second[0]!['n'])).toBe(0);
    expect(await count(outbox(s, 'standing.occurrence_outside_hours'))).toBe(1);
  });

  it('exactly_one_is_queued_when_it_is_the_only_one', async () => {
    const s = await scenario();
    await lockAndBook(s);
    await withWorker((tx) => tx`select app.worker_queue_standing_hours_notices()`);
    await seedSpecialHours(s.b, { date: MON, closed: true, windows: [] });
    // other test files run in parallel, so count only this branch's rows
    await withWorker((tx) => tx`select app.worker_queue_standing_hours_notices()`);
    expect(await count(outbox(s, 'standing.occurrence_outside_hours'))).toBe(1);
  });
});

describe('who may call the standing occurrence functions', () => {
  it('only_the_two_authenticators_may_call_them', async () => {
    const s = await scenario();
    // the owner connection is neither authenticator, even with the app_api role and a valid actor
    const asOwner = (fn: (tx: postgres.TransactionSql) => Promise<unknown>) =>
      owner.begin(async (tx) => {
        await tx`SET LOCAL ROLE app_api`;
        await applyApiContext(tx, ctxOf(s.b, s.trainer));
        return fn(tx);
      });
    await expectRule(asOwner((tx) => lockCall(tx, s)), 'FORBIDDEN');
    await expectRule(asOwner((tx) => bookCall(tx, s)), 'FORBIDDEN');
    await expectRule(asOwner((tx) => tx`select app.record_standing_skip(${s.slotId}::uuid, ${MON}::date, ${at(MON, '19:00')}::timestamptz, 'NO_CREDIT', true)`), 'FORBIDDEN');
    await expectRule(owner.begin(async (tx) => { await tx`SET LOCAL ROLE app_api`; return tx`select app.worker_queue_standing_hours_notices()`; }), 'FORBIDDEN');
    await expectRule(apiTx(ctxOf(s.b, s.trainer), (tx) => tx`select app.worker_queue_standing_hours_notices()`), 'FORBIDDEN');
  });

  it('the_series_trainer_and_a_branch_manager_may_book_through_the_api', async () => {
    const s = await scenario();
    const lock = await apiTx(ctxOf(s.b, s.trainer), (tx) => lockCall(tx, s));
    expect(lock[0]!['status']).toBe('ok');
    const t = await scenario();
    const booked = await apiTx(ctxOf(t.b, t.manager), async (tx) => {
      await lockCall(tx, t);
      return bookCall(tx, t);
    });
    expect(booked[0]!['skip_reason']).toBeNull();
    expect(await usedOf(t.packageId)).toBe(1);
  });

  it('another_trainer_and_a_read_only_manager_and_a_stranger_are_forbidden', async () => {
    const s = await scenario();
    const other = (await seedStaffActor(s.b, 'trainer', { write: true })) as Staff;
    const readOnly = (await seedStaffActor(s.b, 'manager', { write: false })) as Staff;
    for (const who of [other, readOnly]) {
      await expectRule(apiTx(ctxOf(s.b, who), (tx) => lockCall(tx, s)), 'FORBIDDEN');
      await expectRule(apiTx(ctxOf(s.b, who), (tx) => bookCall(tx, s)), 'FORBIDDEN');
    }
    const dead = { ...s.trainer, sessionId: randomUUID() };
    await expectRule(apiTx(ctxOf(s.b, dead), (tx) => lockCall(tx, s)), 'UNAUTHENTICATED');
    // another branch's manager sees no such slot
    const foreign = await scenario();
    await expectRule(apiTx(ctxOf(foreign.b, foreign.manager), (tx) => lockCall(tx, s)), 'NOT_FOUND');
    expect(await usedOf(s.packageId)).toBe(0);
  });
});

describe('lock order with other writers', () => {
  async function workerSession(): Promise<{ c: postgres.Sql; pid: number }> {
    const c = postgres(roleUrl('app_worker_authenticator', 'local-only-worker'), { onnotice: () => {}, max: 1 });
    open.push(c);
    await c`begin`;
    await c`set local role app_worker`;
    await c`set local lock_timeout = '5s'`;
    const [r] = await c`select pg_backend_pid() as pid`;
    return { c, pid: r!['pid'] as number };
  }
  async function apiSession(ctx: ApiContext): Promise<{ c: postgres.Sql; pid: number }> {
    const c = connect();
    open.push(c);
    await c`begin`;
    await c`set local lock_timeout = '5s'`;
    await c`set local role app_api`;
    await applyApiContext(c as unknown as postgres.TransactionSql, ctx);
    const [r] = await c`select pg_backend_pid() as pid`;
    return { c, pid: r!['pid'] as number };
  }
  async function waitUntilBlocked(pid: number): Promise<void> {
    for (let i = 0; i < 100; i++) {
      const [r] = await owner`select 1 as blocked from pg_stat_activity where pid = ${pid} and wait_event_type = 'Lock'`;
      if (r) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`backend ${pid} never blocked on a lock`);
  }
  const start = <T>(p: Promise<T>): Promise<T> => {
    p.catch(() => {});
    return p;
  };

  it('a_booking_scope_lock_for_the_same_member_waits_for_the_occurrence_lock', async () => {
    const s = await scenario();
    const a = await workerSession();
    const first = await a.c`select * from app.lock_standing_occurrence(${s.slotId}::uuid, ${MON}::date)`;
    expect(first[0]!['status']).toBe('ok');
    const b = await apiSession(ctxOf(s.b, s.trainer));
    const waiting = start(b.c`select app.lock_booking_scope(${s.memberId}::uuid, ${s.trainer.staffId}::uuid, null::uuid)`);
    await waitUntilBlocked(b.pid);
    await a.c`commit`;
    await waiting;
    await b.c`commit`;
  });

  it.each(['edit_first', 'occurrence_first'] as const)('availability_edit_and_occurrence_lock_do_not_deadlock_%s', async (order) => {
    const s = await scenario();
    const worker = await workerSession();
    const api = await apiSession(ctxOf(s.b, s.trainer));
    const edit = () => api.c`select * from app.lock_availability_edit(${s.profileId}::uuid, null::uuid)`;
    const occ = () => worker.c`select * from app.lock_standing_occurrence(${s.slotId}::uuid, ${MON}::date)`;
    if (order === 'edit_first') {
      await edit();
      const waiting = start(occ());
      await waitUntilBlocked(worker.pid);
      await api.c`commit`;
      await waiting;
      await worker.c`commit`;
    } else {
      await occ();
      const waiting = start(edit());
      await waitUntilBlocked(api.pid);
      await worker.c`commit`;
      await waiting;
      await api.c`commit`;
    }
  });
});
