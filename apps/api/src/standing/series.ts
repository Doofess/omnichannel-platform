import {
  DomainError,
  PILOT_TIME_ZONE,
  ROLE,
  occurrenceRange,
  slotsOutsideTemplate,
  validateStandingSlots,
  type StandingSlot,
} from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import { z } from 'zod';
import type { AvailabilityProfile } from '../availability/load.js';
import { hasPermission, mayReturnWorkoutCredit } from '../auth/permissions.js';
import { audit, reasonOf } from '../availability/edit.js';
import { cancelAppointment } from '../booking/cancel.js';
import { branchHours, liveCoupleOf, loadType, loadViewer, staffAccessOn, templateWindows } from '../booking/load.js';
import type { ActorContext, Tx } from '../db/client.js';
import { UUID, uuidField } from '../http/body.js';
import { InvalidRequestError, OutsideDefaultWeekError, VersionConflictError } from '../http/problem.js';
import { isOwnProfile } from '../routes/provider-availability.js';
import { findDueOccurrences } from './due.js';
import { bookStandingOccurrence, type OccurrenceOutcome } from './occurrence.js';

// Standing series writes and reads over HTTP (plan 8, Task 6; D188, D191). Every write is one transaction, in this order:
//   1. authority (the own trainer or a manager), then the manager's reason;
//   2. the slots: validateStandingSlots, then slotsOutsideTemplate against the provider's default week;
//   3. lockSeriesScope: app.lock_booking_scope for the member (both partners of a couple, ascending) and the trainer's
//      assignment and settings, then once per
//      availability period of the profile that has not ended (FOR SHARE, ascending id), before any cancel or booking;
//   4. for booked_future = 'cancel', the series' future confirmed appointments with the series' trainer are cancelled
//      with their credit back (one handed to another provider is theirs and stays);
//   5. books_from, then app.save_standing_series / app.stop_standing_series (they lock the series row);
//   6. on create and change, every due (slot, date) of this series is booked or recorded as a skip;
//   7. the audit row for a manager.
// Lock order: the weekly worker's booker locks the branch settings and the member before the series row. Step 3
// therefore comes before any cancel or save, which lock the series: taking the series first here would deadlock
// against the worker. The periods are all taken in step 3, ascending by id, whatever dates are booked later: a template
// edit locks every draft period of the profile in id order and a publication locks a period before its appointments, so
// taking periods one occurrence at a time (in date order) or after the appointments would form cycles with them. The
// occurrences are still booked chronologically. The unlocked reads before step 3 take no row lock.

const HHMM = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const uuid = uuidField;

const isRealDate = (v: string): boolean => {
  try {
    Temporal.PlainDate.from(v, { overflow: 'reject' });
    return true;
  } catch {
    return false;
  }
};

const SlotBody = z.strictObject({
  weekday: z.number().int().min(0).max(6),
  local_time: z.string().regex(HHMM, 'Must be a time, HH:MM.'),
  duration_minutes: z.number().int().optional(),
});
const bookedFuture = z.enum(['keep', 'cancel']);

export const CreateSeriesBody = z.strictObject({
  member_id: uuid,
  appointment_type_id: uuid,
  books_from: z.string().regex(DATE, 'Must be a date, YYYY-MM-DD.').refine(isRealDate, 'Must be a real date.').optional(),
  slots: z.array(SlotBody),
  reason: z.string().optional(),
});
export const ChangeSeriesBody = z.strictObject({
  expected_version: z.number().int().min(1),
  slots: z.array(SlotBody),
  booked_future: bookedFuture.optional(),
  reason: z.string().optional(),
});
export const StopSeriesBody = z.strictObject({
  expected_version: z.number().int().min(1),
  booked_future: bookedFuture.optional(),
  reason: z.string().optional(),
});

export type Clock = () => Promise<Temporal.Instant>;
type Env = { tx: Tx; actor: ActorContext; profile: AvailabilityProfile; operationId: string; clock: Clock };

const localDateOf = (at: Temporal.Instant): Temporal.PlainDate => at.toZonedDateTimeISO(PILOT_TIME_ZONE).toPlainDate();

/** Only a trainer or a manager can use these routes; checked before the profile is read, so a member learns nothing of it. */
export function assertRoleMayUse(actor: ActorContext): void {
  if (actor.role !== ROLE.trainer && !hasPermission(actor.role, 'standing.manage_any')) throw new DomainError('FORBIDDEN');
}

/** The own trainer of this trainer profile, or a manager; anyone else is FORBIDDEN (D104, D114). Reads follow the writes. */
export async function assertMayUse(tx: Tx, actor: ActorContext, profile: AvailabilityProfile): Promise<void> {
  if (hasPermission(actor.role, 'standing.manage_any')) return;
  if (actor.role === ROLE.trainer && (await isOwnProfile(tx, actor, profile))) return;
  throw new DomainError('FORBIDDEN');
}

/**
 * `booked_future: 'cancel'` is a run of workout cancels. A decider returns each credit (D191, the no-charge rule); a
 * requester (the own trainer) keeps them and files one no-charge request per cancelled session, with the reason it
 * needs here (D311). Anyone else is refused. Refused before any write; the request reason is returned (null when none is filed).
 */
function assertMayCancelBooked(actor: ActorContext, mode: 'keep' | 'cancel' | undefined, body: { reason?: string | undefined }): string | null {
  if (mode !== 'cancel' || mayReturnWorkoutCredit(actor.role)) return null;
  if (!hasPermission(actor.role, 'credits.request_no_charge')) throw new DomainError('FORBIDDEN');
  const reason = body.reason?.trim() ?? '';
  if (reason.length < 1 || reason.length > 500) {
    throw new InvalidRequestError([{ field: 'reason', message: 'Cancelling booked sessions without returning the session credits needs a reason, 1 to 500 characters.' }]);
  }
  return reason;
}

const SLOT_FIELD: Record<string, string> = { localTime: 'local_time', durationMinutes: 'duration_minutes' };
const SLOT_MESSAGE = {
  count: 'A series has 1 to 14 slots.',
  weekday: 'The weekday is 0 (Sunday) to 6 (Saturday).',
  off_grid: 'Times are on the half hour; durations are 15 to 240 minutes in steps of 15.',
  overlap: 'Slots on one weekday must not overlap.',
} as const;

/** The body's slots as domain slots (`duration_minutes` defaults to the type's), validated; throws on the first problem. */
function toSlots(body: readonly z.output<typeof SlotBody>[], defaultMinutes: number): StandingSlot[] {
  const slots = body.map((s) => ({
    weekday: s.weekday,
    localTime: Temporal.PlainTime.from(s.local_time),
    durationMinutes: s.duration_minutes ?? defaultMinutes,
  }));
  const checked = validateStandingSlots(slots);
  if (!checked.ok) {
    const field = checked.field.replace(/\.(\w+)$/, (_, k: string) => `.${SLOT_FIELD[k] ?? k}`);
    throw new InvalidRequestError([{ field, message: SLOT_MESSAGE[checked.reason] }]);
  }
  return slots;
}

/** D188: every slot lies inside one window of the provider's default week (the branch's regular hours before a template exists). */
async function assertInsideDefaultWeek(
  tx: Tx,
  branchId: string,
  profileId: string,
  slots: readonly StandingSlot[],
  today: Temporal.PlainDate,
): Promise<void> {
  const template = await templateWindows(tx, profileId);
  const windows =
    template ??
    (await branchHours(tx, branchId, today, today)).regular.map((r) => ({ dayOffset: r.weekday, start: r.start, end: r.end }));
  const outside = slotsOutsideTemplate(
    slots,
    windows.map((w) => ({ dayOffset: w.dayOffset, localStart: w.start, localEnd: w.end })),
  );
  if (outside.length > 0) throw new OutsideDefaultWeekError(outside);
}

type SeriesRow = {
  id: string;
  version: number;
  member_id: string;
  partner_member_id: string | null;
  trainer_staff_id: string;
  provider_profile_id: string;
  appointment_type_id: string;
  books_from: string;
  state: 'active' | 'stopped';
};

/** The members a series locks: its member and, for a couples series, the second member. */
const membersOf = (s: { member_id: string; partner_member_id: string | null }): string[] =>
  s.partner_member_id === null ? [s.member_id] : [s.member_id, s.partner_member_id];

/** The series by id, through RLS (the own trainer or a manager). An unlocked read: the SQL functions judge the locked row. */
async function loadSeries(tx: Tx, id: string | undefined, profileId: string): Promise<SeriesRow> {
  if (id === undefined || !UUID.test(id)) throw new DomainError('NOT_FOUND');
  const rows = await tx.execute<SeriesRow>(sql`
    select s.id::text as id, s.version::int as version, s.member_id::text as member_id,
           s.partner_member_id::text as partner_member_id, s.trainer_staff_id::text as trainer_staff_id, s.provider_profile_id::text as provider_profile_id,
           s.appointment_type_id::text as appointment_type_id, s.books_from::text as books_from, s.state
    from app.standing_series s where s.id = ${id}::uuid`);
  const row = rows[0];
  if (row === undefined || row.provider_profile_id !== profileId) throw new DomainError('NOT_FOUND');
  return row;
}

/**
 * Step 3 for the three writes: the member (both partners of a couples series, ascending) and the trainer's settings
 * (no period), then, once, a FOR SHARE on every
 * availability period of this provider profile in this branch that has not ended, in every state, in ascending id.
 * app_api has no right to lock periods itself, so each goes through app.lock_booking_scope, which re-takes the rows it
 * already holds and then the period. Taking them all here, before any cancel or booking, keeps this transaction out of
 * the cycles that a template edit (every draft period of the profile, ascending id) and a publication (period, then
 * appointments) would otherwise form with the per-occurrence period locks of bookDue and the appointment locks of
 * cancelFuture.
 */
export async function lockSeriesScope(
  tx: Tx,
  branchId: string,
  profileId: string,
  memberIds: string | readonly string[],
  trainerStaffId: string,
  today: Temporal.PlainDate,
): Promise<void> {
  const members = (typeof memberIds === 'string' ? [memberIds] : [...memberIds]).sort();
  const memberId = members[0]!;
  for (const id of members) {
    await tx.execute(sql`select app.lock_booking_scope(${id}::uuid, ${trainerStaffId}::uuid, null::uuid)`);
  }
  const periods = await tx.execute<{ id: string }>(sql`
    select p.id::text as id from app.availability_periods p
    where p.branch_id = ${branchId}::uuid and p.provider_profile_id = ${profileId}::uuid and p.ends_on > ${today.toString()}::date
    order by p.id`);
  for (const period of periods) {
    await tx.execute(sql`select app.lock_booking_scope(${memberId}::uuid, ${trainerStaffId}::uuid, ${period.id}::uuid)`);
  }
}

/**
 * The series' confirmed appointments that start after now, cancelled one by one with the credit returned (D191), or, for
 * a requester (`requestReason` set), kept and each asked for as a no-charge request (D311). One
 * that was handed to another provider now belongs to that provider (its cancellation is not the series trainer's to
 * make), so only appointments still with the series' trainer are cancelled.
 */
async function cancelFuture(
  tx: Tx,
  actor: ActorContext,
  seriesId: string,
  trainerStaffId: string,
  reason: string,
  requestReason: string | null,
  clock: Clock,
  operationId: string,
): Promise<string[]> {
  const now = await clock();
  const rows = await tx.execute<{ id: string; version: number }>(sql`
    select a.id::text as id, a.version::int as version
    from app.appointments a
    where a.standing_series_id = ${seriesId}::uuid and a.status = 'confirmed' and a.starts_at > ${now.toString()}::timestamptz
      and a.provider_staff_id = ${trainerStaffId}::uuid
    order by a.starts_at, a.id`);
  const cancelled: string[] = [];
  for (const row of rows) {
    // an occurrence funded only by an override has nothing to ask for: its cancel reverses the override (D142) either way
    const used =
      requestReason !== null &&
      (await tx.execute<{ id: string }>(sql`
        select l.id::text as id from app.credit_ledger l
        where l.appointment_id = ${row.id}::uuid and l.entry_kind = 'consume' limit 1`)).length > 0;
    await cancelAppointment(
      tx,
      actor,
      row.id,
      {
        expected_version: row.version,
        confirmed: true,
        reason,
        return_credit: requestReason === null,
        ...(used ? { no_charge_request: { reason: requestReason! } } : {}),
      },
      now,
      clock,
      operationId,
    );
    cancelled.push(row.id);
  }
  return cancelled;
}

/** Books every due (slot, date) of one series in this transaction, like the worker's pass (the shared scan). */
async function bookDue(
  tx: Tx,
  seriesId: string,
  clock: Clock,
  notifySkip: boolean,
  reopen: readonly string[] = [],
): Promise<OccurrenceOutcome[]> {
  const now = await clock();
  const due = await findDueOccurrences(tx, { today: localDateOf(now).toString(), seriesId, reopen });
  const outcomes: OccurrenceOutcome[] = [];
  for (const row of due) {
    const date = Temporal.PlainDate.from(row.local_date);
    const range = occurrenceRange(
      date,
      { weekday: row.weekday, localTime: Temporal.PlainTime.from(row.local_time), durationMinutes: row.duration_minutes },
      PILOT_TIME_ZONE,
    );
    // the booker refuses an occurrence that has started, so it is never offered one
    if (range.ok && Temporal.Instant.compare(range.startsAt, now) <= 0) continue;
    outcomes.push(await bookStandingOccurrence(tx, row.slot_id, date, { notifySkip, now }));
  }
  return outcomes;
}

function outcomeWire(o: OccurrenceOutcome): Record<string, unknown> {
  const base = { local_date: o.localDate, local_time: o.localTime, outcome: o.outcome };
  if (o.outcome === 'booked') return { ...base, appointment_id: o.appointmentId };
  if (o.outcome === 'skipped') return { ...base, reason: o.reason };
  return base;
}

type SeriesBase = {
  id: string;
  version: number;
  member_id: string;
  member_name: string | null;
  partner_member_id: string | null;
  partner_name: string | null;
  appointment_type_id: string;
  books_from: string;
  state: 'active' | 'stopped';
  stop_reason: string | null;
};

const SERIES_COLUMNS = sql`s.id::text as id, s.version::int as version, s.member_id::text as member_id,
  (select app.shown_name(c.name_he, c.name_en) from app.member_records m join app.customers c on c.id = m.customer_id where m.id = s.member_id) as member_name,
  s.partner_member_id::text as partner_member_id,
  (select app.shown_name(c.name_he, c.name_en) from app.member_records m join app.customers c on c.id = m.customer_id where m.id = s.partner_member_id) as partner_name,
  s.appointment_type_id::text as appointment_type_id, s.books_from::text as books_from, s.state, s.stop_reason`;

type SlotRow = { series_id: string; id: string; weekday: number; local_time: string; duration_minutes: number };

async function slotsOf(tx: Tx, seriesIds: readonly string[]): Promise<SlotRow[]> {
  if (seriesIds.length === 0) return [];
  const rows = await tx.execute<SlotRow>(sql`
    select sl.series_id::text as series_id, sl.id::text as id, sl.weekday::int as weekday,
           to_char(sl.local_time, 'HH24:MI') as local_time, sl.duration_minutes::int as duration_minutes
    from app.standing_series_slots sl
    where sl.retired_at is null and sl.series_id in (${sql.join(seriesIds.map((i) => sql`${i}::uuid`), sql`, `)})
    order by sl.weekday, sl.local_time`);
  return [...rows];
}

const withSlots = (s: SeriesBase, slots: readonly SlotRow[]) => ({
  ...s,
  slots: slots
    .filter((l) => l.series_id === s.id)
    .map((l) => ({ id: l.id, weekday: l.weekday, local_time: l.local_time, duration_minutes: l.duration_minutes })),
});

/** The series after a write: its fields and live slots. */
async function seriesView(tx: Tx, id: string) {
  const rows = await tx.execute<SeriesBase>(sql`select ${SERIES_COLUMNS} from app.standing_series s where s.id = ${id}::uuid`);
  if (rows[0] === undefined) throw new DomainError('NOT_FOUND');
  return withSlots(rows[0], await slotsOf(tx, [id]));
}

const STOPPED_VISIBLE_HOURS = 28 * 24;

/** GET: the profile's active series and those stopped within 28 days, each with its occurrences from today on. */
export async function listSeries(tx: Tx, profile: AvailabilityProfile, clock: Clock) {
  const now = await clock();
  const since = now.subtract({ hours: STOPPED_VISIBLE_HOURS });
  const series = await tx.execute<SeriesBase>(sql`
    select ${SERIES_COLUMNS} from app.standing_series s
    where s.provider_profile_id = ${profile.id}::uuid
      and (s.state = 'active' or s.stopped_at > ${since.toString()}::timestamptz)
    order by s.created_at, s.id`);
  const ids = series.map((s) => s.id);
  const slots = await slotsOf(tx, ids);
  const occurrences =
    ids.length === 0
      ? []
      : await tx.execute<{
          series_id: string;
          local_date: string;
          local_time: string;
          outcome: string;
          skip_reason: string | null;
          appointment_id: string | null;
          appointment_status: string | null;
        }>(sql`
          select o.series_id::text as series_id, o.local_date::text as local_date,
                 to_char(sl.local_time, 'HH24:MI') as local_time, o.outcome, o.skip_reason,
                 o.appointment_id::text as appointment_id, a.status as appointment_status
          from app.standing_occurrences o
          join app.standing_series_slots sl on sl.id = o.slot_id
          left join app.appointments a on a.id = o.appointment_id
          where o.local_date >= ${localDateOf(now).toString()}::date
            and o.series_id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})
          order by o.local_date, sl.local_time, o.slot_id`);
  return {
    series: series.map((s) => ({
      ...withSlots(s, slots),
      occurrences: occurrences
        .filter((o) => o.series_id === s.id)
        .map((o) => ({
          local_date: o.local_date,
          local_time: o.local_time,
          outcome: o.outcome,
          ...(o.skip_reason === null ? {} : { reason: o.skip_reason }),
          ...(o.appointment_id === null ? {} : { appointment_id: o.appointment_id, appointment_status: o.appointment_status }),
        })),
    })),
  };
}

/**
 * The trainee must be the profile's trainer's now. Read before the lock so another trainer's trainee is
 * TRAINER_NOT_ASSIGNED, not the FORBIDDEN that lock_booking_scope gives a staff member who cannot see the member; the
 * SQL save checks it again under lock.
 */
async function assertAssigned(tx: Tx, memberId: string, trainerStaffId: string): Promise<void> {
  const rows = await tx.execute<{ id: string }>(sql`
    select ta.id::text as id from app.trainer_assignments ta
    where ta.member_id = ${memberId}::uuid and ta.trainer_staff_id = ${trainerStaffId}::uuid
      and ta.valid_from <= now() and (ta.valid_until is null or ta.valid_until > now())`);
  if (rows[0] === undefined) throw new DomainError('TRAINER_NOT_ASSIGNED');
}

const slotsJson = (slots: readonly StandingSlot[]): string =>
  JSON.stringify(
    slots.map((s) => ({
      weekday: s.weekday,
      local_time: s.localTime.toString({ smallestUnit: 'minute' }),
      duration_minutes: s.durationMinutes,
    })),
  );

/**
 * D499: a series that keeps running needs a trainer whose access to the branch is on; the due-date search leaves an off
 * trainer out, so a save would otherwise answer 200 with nothing booked. Stopping a series is not judged here.
 */
async function assertTrainerAccessOn(tx: Tx, branchId: string, trainerStaffId: string): Promise<void> {
  if (!(await staffAccessOn(tx, trainerStaffId, branchId))) throw new DomainError('PROVIDER_ACCESS_OFF');
}

export async function createSeries(env: Env, body: z.output<typeof CreateSeriesBody>) {
  const { tx, actor, profile, operationId, clock } = env;
  await assertMayUse(tx, actor, profile);
  await assertTrainerAccessOn(tx, actor.branchId!, profile.staff_id);
  const reason = reasonOf(actor, body);
  const type = await loadType(tx, body.appointment_type_id);
  if (type === undefined) throw new DomainError('NOT_FOUND');
  const slots = toSlots(body.slots, type.default_duration_minutes);
  const today = localDateOf(await clock());
  const booksFrom = body.books_from === undefined ? today : Temporal.PlainDate.from(body.books_from);
  if (Temporal.PlainDate.compare(booksFrom, today) < 0) {
    throw new InvalidRequestError([{ field: 'books_from', message: 'Must not be before today.' }]);
  }
  await assertInsideDefaultWeek(tx, actor.branchId!, profile.id, slots, today);
  await assertAssigned(tx, body.member_id, profile.staff_id);
  // A couples type: the named member is either partner of a live couple, and both must be this trainer's trainees (D224).
  let memberIds = [body.member_id];
  let coupleId: string | null = null;
  if (type.kind === 'couples_session') {
    const couple = await liveCoupleOf(tx, await loadViewer(tx, actor), body.member_id);
    if (couple === undefined) throw new DomainError('NOT_FOUND');
    if (couple === null) throw new DomainError('COUPLE_REQUIRED');
    memberIds = [couple.memberA, couple.memberB];
    coupleId = couple.coupleId;
    await assertAssigned(tx, couple.memberA === body.member_id ? couple.memberB : couple.memberA, profile.staff_id);
  }

  await lockSeriesScope(tx, actor.branchId!, profile.id, memberIds, profile.staff_id, today);
  // a link or unlink waits for the member locks, so the couple read under them is the one that stays
  if (coupleId !== null && (await liveCoupleOf(tx, await loadViewer(tx, actor), body.member_id))?.coupleId !== coupleId) {
    throw new DomainError('COUPLE_REQUIRED');
  }
  const saved = await tx.execute<{ series_id: string }>(sql`
    select series_id::text as series_id from app.save_standing_series(
      null::uuid, ${profile.id}::uuid, ${body.member_id}::uuid, ${body.appointment_type_id}::uuid,
      ${booksFrom.toString()}::date, ${slotsJson(slots)}::text::jsonb, null::bigint)`);
  const seriesId = saved[0]!.series_id;
  const occurrences = await bookDue(tx, seriesId, clock, !(await isOwnProfile(tx, actor, profile)));
  const series = await seriesView(tx, seriesId);
  if (reason !== null) {
    await audit(tx, actor, {
      subjectKind: 'standing_series',
      subjectId: seriesId,
      action: 'standing_series_created',
      before: null,
      after: series,
      reason,
      operationId,
    });
  }
  return { series, occurrences: occurrences.map(outcomeWire) };
}

/**
 * `keep` books only weeks created after the existing ones, so a week already settled is not booked again. The caller
 * keeps the series' own `books_from` as a floor: a change never moves the start earlier than the trainer chose.
 */
async function keepBooksFrom(tx: Tx, branchId: string, profileId: string, today: Temporal.PlainDate): Promise<Temporal.PlainDate> {
  const rows = await tx.execute<{ last: string | null }>(sql`
    select max(p.ends_on)::text as last from app.availability_periods p
    where p.branch_id = ${branchId}::uuid and p.provider_profile_id = ${profileId}::uuid`);
  const last = rows[0]?.last;
  if (last === null || last === undefined) return today;
  const end = Temporal.PlainDate.from(last);
  return Temporal.PlainDate.compare(end, today) > 0 ? end : today;
}

export async function changeSeries(env: Env, seriesId: string | undefined, body: z.output<typeof ChangeSeriesBody>) {
  const { tx, actor, profile, operationId, clock } = env;
  await assertMayUse(tx, actor, profile);
  await assertTrainerAccessOn(tx, actor.branchId!, profile.staff_id);
  const requestReason = assertMayCancelBooked(actor, body.booked_future, body);
  const reason = reasonOf(actor, body);
  const current = await loadSeries(tx, seriesId, profile.id);
  if (body.expected_version !== current.version) throw new VersionConflictError(current.version);
  const type = await loadType(tx, current.appointment_type_id);
  if (type === undefined) throw new DomainError('NOT_FOUND');
  const slots = toSlots(body.slots, type.default_duration_minutes);
  const today = localDateOf(await clock());
  await assertInsideDefaultWeek(tx, actor.branchId!, profile.id, slots, today);

  await lockSeriesScope(tx, actor.branchId!, profile.id, membersOf(current), current.trainer_staff_id, today);
  const before = await seriesView(tx, current.id);
  const mode = body.booked_future ?? 'keep';
  const cancelled =
    mode === 'cancel' ? await cancelFuture(tx, actor, current.id, current.trainer_staff_id, reason ?? requestReason ?? 'standing series changed', requestReason, clock, operationId) : [];
  // keep: only weeks created from now on (the old bookings stay), or the series' own start if later;
  // cancel: today on, or the series' own start if later
  let booksFrom: Temporal.PlainDate;
  if (mode === 'keep') {
    const after = await keepBooksFrom(tx, actor.branchId!, profile.id, today);
    const original = Temporal.PlainDate.from(current.books_from);
    booksFrom = Temporal.PlainDate.compare(original, after) > 0 ? original : after;
  } else {
    const original = Temporal.PlainDate.from(current.books_from);
    booksFrom = Temporal.PlainDate.compare(original, today) > 0 ? original : today;
  }
  await tx.execute(sql`
    select series_id from app.save_standing_series(
      ${current.id}::uuid, ${profile.id}::uuid, ${current.member_id}::uuid, ${current.appointment_type_id}::uuid,
      ${booksFrom.toString()}::date, ${slotsJson(slots)}::text::jsonb, ${body.expected_version}::bigint)`);
  // only the bookings this change just cancelled are reopened; a date cancelled or skipped earlier stays settled
  const occurrences = await bookDue(tx, current.id, clock, !(await isOwnProfile(tx, actor, profile)), cancelled);
  const series = await seriesView(tx, current.id);
  if (reason !== null) {
    await audit(tx, actor, {
      subjectKind: 'standing_series',
      subjectId: current.id,
      action: 'standing_series_updated',
      before,
      after: { ...series, cancelled },
      reason,
      operationId,
    });
  }
  return { series, occurrences: occurrences.map(outcomeWire), cancelled };
}

export async function stopSeries(env: Env, seriesId: string | undefined, body: z.output<typeof StopSeriesBody>) {
  const { tx, actor, profile, operationId, clock } = env;
  await assertMayUse(tx, actor, profile);
  const requestReason = assertMayCancelBooked(actor, body.booked_future, body);
  const reason = reasonOf(actor, body);
  const current = await loadSeries(tx, seriesId, profile.id);
  if (body.expected_version !== current.version) throw new VersionConflictError(current.version);

  const today = localDateOf(await clock());
  await lockSeriesScope(tx, actor.branchId!, profile.id, membersOf(current), current.trainer_staff_id, today);
  const before = await seriesView(tx, current.id);
  const cancelled =
    (body.booked_future ?? 'keep') === 'cancel'
      ? await cancelFuture(tx, actor, current.id, current.trainer_staff_id, reason ?? requestReason ?? 'standing series stopped', requestReason, clock, operationId)
      : [];
  await tx.execute(sql`
    select app.stop_standing_series(${current.id}::uuid, ${body.expected_version}::bigint, 'stopped_by_staff'::text)`);
  const series = await seriesView(tx, current.id);
  if (reason !== null) {
    await audit(tx, actor, {
      subjectKind: 'standing_series',
      subjectId: current.id,
      action: 'standing_series_stopped',
      before,
      after: { ...series, cancelled },
      reason,
      operationId,
    });
  }
  return { series, cancelled };
}
