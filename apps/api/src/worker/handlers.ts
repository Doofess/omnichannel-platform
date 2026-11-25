import { randomUUID } from 'node:crypto';
import {
  PILOT_TIME_ZONE,
  formFromAccount,
  joinNames,
  localInstant,
  nameArgs,
  planReminders,
  reminderVerdict,
  thresholdCrossed,
  type AppointmentKind,
  type CreditOutcome,
  type Form,
  type NameArgKey,
  type SpokenName,
  type StandingSkipReason,
  type TemplateArgs,
  type TemplateKey,
  PROVIDER_KIND,
  ROLE,
} from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import type { Tx } from '../db/client.js';
import type { WorkerClock } from './db.js';
import { lockAndLoadAppointment } from './reminders.js';
import { mayReceive, resolveRecipient, staffMayHear, type Recipient } from './recipients.js';

// Outbox event handlers (plan 4, Task 3; §2.5, §4.3 step 4, §4.4 step 5, §4.5). Each runs inside the transaction that
// claimed the event, so its rows and the `processed` mark commit together or not at all (X3). Every write is idempotent
// as well (`on conflict do nothing`), so a replay after a lost commit cannot duplicate anything.

export class WorkerError extends Error {
  readonly code: string;
  constructor(code: string, message?: string) {
    super(message ?? code);
    this.name = 'WorkerError';
    this.code = code;
  }
}

export type OutboxEvent = {
  id: string;
  organizationId: string;
  branchId: string;
  aggregateKind: string;
  aggregateId: string;
  aggregateVersion: number;
  eventKind: string;
  payloadVersion: number;
  payload: Record<string, unknown>;
  occurredAt: Temporal.Instant;
};
/** `now` is the clock read after the event's row lock; `clock` reads it again (after further locks, X5). */
export type HandlerCtx = { tx: Tx; event: OutboxEvent; now: Temporal.Instant; clock: WorkerClock };
export type Handler = (ctx: HandlerCtx) => Promise<void>;
export type Handlers = Record<string, Handler>;

// ------------------------------------------------------------------------------------------------------- helpers

type AppointmentRow = {
  member_id: string;
  /** A couples session's second member (null for every other kind). */
  partner_member_id: string | null;
  provider_staff_id: string;
  kind: AppointmentKind;
  status: string;
  version: number;
  starts_at: string;
};
type EventRow = {
  actor_role: string;
  before_redacted: Record<string, unknown> | null;
  after_redacted: Record<string, unknown>;
};

const TS = `YYYY-MM-DD"T"HH24:MI:SS.US"Z"`;
const str = (v: unknown, what: string): string => {
  if (typeof v !== 'string' || v === '') throw new WorkerError('PAYLOAD_INVALID', `${what} missing`);
  return v;
};
const instant = (v: unknown, what: string): Temporal.Instant => Temporal.Instant.from(str(v, what));

async function appointmentOf(tx: Tx, id: string): Promise<AppointmentRow> {
  const rows = await tx.execute<AppointmentRow>(sql`
    select member_id::text as member_id, partner_member_id::text as partner_member_id, provider_staff_id::text as provider_staff_id,
           kind, status, version::int as version, to_char(starts_at at time zone 'UTC', ${TS}) as starts_at
    from app.appointments where id = ${id}::uuid`);
  if (rows[0] === undefined) throw new WorkerError('APPOINTMENT_NOT_FOUND');
  return rows[0];
}

/** The `appointment_events` row of the event's own version (the redacted snapshots and who acted). */
async function eventRowOf(ctx: HandlerCtx): Promise<EventRow> {
  const kind = ctx.event.eventKind.replace(/^appointment\./, '');
  const rows = await ctx.tx.execute<EventRow>(sql`
    select actor_role, before_redacted, after_redacted from app.appointment_events
    where appointment_id = ${ctx.event.aggregateId}::uuid and appointment_version = ${ctx.event.aggregateVersion}::bigint
      and event_kind = ${kind}`);
  if (rows[0] === undefined) throw new WorkerError('EVENT_ROW_NOT_FOUND');
  return rows[0];
}

/** A staff member's own form of address, for Hebrew words about them in someone else's notice. */
async function staffForm(tx: Tx, staffId: string): Promise<Form> {
  const rows = await tx.execute<{ form: string | null }>(sql`select form_of_address as form from app.staff_members where id = ${staffId}::uuid`);
  if (rows[0] === undefined) throw new WorkerError('STAFF_NOT_FOUND');
  return formFromAccount(rows[0].form);
}

/** A staff member's name in each language (the other language's name when there is only one). */
async function staffName(tx: Tx, staffId: string): Promise<SpokenName> {
  const rows = await tx.execute<{ he: string; en: string }>(sql`
    select app.name_in(name_he, name_en, 'he') as he, app.name_in(name_he, name_en, 'en') as en
    from app.staff_members where id = ${staffId}::uuid`);
  if (rows[0] === undefined) throw new WorkerError('STAFF_NOT_FOUND');
  return { he: rows[0].he, en: rows[0].en };
}

type Names = Partial<Record<NameArgKey, SpokenName>>;
/** The name arguments one template takes. */
type NameKeysOf<K extends TemplateKey> = Extract<keyof TemplateArgs[K], NameArgKey>;
/**
 * A notice's arguments as a handler gives them: the plain ones, and the person names apart as `names`, in both
 * languages. A template that names someone requires each of its names, so a handler cannot leave one out.
 */
type PlainArgs<K extends TemplateKey> = Omit<TemplateArgs[K], NameArgKey | 'en_names'> &
  ([NameKeysOf<K>] extends [never] ? { names?: never } : { names: Record<NameKeysOf<K>, SpokenName> });

/**
 * The stored arguments: the plain ones plus the person names, Hebrew-first in each `*_name` argument with an `en_names`
 * sidecar that `render` overlays for an English reader (so a language switch also switches the names).
 */
const stored = <K extends TemplateKey>(plain: object, names: Names): TemplateArgs[K] =>
  ({ ...plain, ...nameArgs(names) }) as unknown as TemplateArgs[K];

/** The members a notice about the appointment goes to: its member and, on a couples session, the second member. */
const participants = (appt: { member_id: string; partner_member_id: string | null }): string[] =>
  appt.partner_member_id === null ? [appt.member_id] : [appt.member_id, appt.partner_member_id];

/** What staff text calls the appointment's member(s): both names on a couples session. */
async function subjectNames(
  tx: Tx,
  appt: { member_id: string; partner_member_id: string | null },
  branchId: string,
): Promise<SpokenName | null> {
  let joined: SpokenName | null = null;
  for (const id of participants(appt)) {
    // D500: staff text still names a member whose card is hidden; their kept appointments stay in the staff's work
    const r = await resolveRecipient(tx, { memberId: id }, branchId, { includeHidden: true });
    if (r === null) return null;
    joined = joined === null ? r.name : joinNames(joined, r.name);
  }
  return joined;
}

type To = { memberId: string } | { staffId: string };
type Target = { kind: 'appointment' | 'period' | 'standing_series' | 'member' | 'couple' | 'couple_request' | 'credit_request' | 'tour' | 'staff'; id: string };

/**
 * One inbox row (`on conflict do nothing`: a replayed event writes it once). `not_before` is the processing instant. No row
 * for a recipient whose account access is revoked (`mayReceive`): re-enabling must not surface notices of the revoked period.
 */
async function put<K extends TemplateKey>(
  ctx: HandlerCtx,
  to: To,
  key: K,
  args: PlainArgs<K>,
  category: 'appointment' | 'credit' | 'availability' | 'standing' | 'assignment' | 'couple' | 'account',
  target: Target,
  opts: { grantOptional?: boolean } = {},
): Promise<void> {
  const who = opts.grantOptional === true ? { grantOptional: { organizationId: ctx.event.organizationId } } : {};
  if (!mayReceive(await resolveRecipient(ctx.tx, to, ctx.event.branchId, who))) return;
  const member = 'memberId' in to ? to.memberId : null;
  const staff = 'staffId' in to ? to.staffId : null;
  const { names, ...plain } = args as { names?: Names };
  const storedArgs = stored<K>(plain, names ?? {});
  await ctx.tx.execute(sql`
    insert into app.notification_inbox
      (organization_id, branch_id, recipient_member_id, recipient_staff_id, source_event_id, kind, template_key,
       template_args, target_kind, target_id, not_before)
    values (${ctx.event.organizationId}::uuid, ${ctx.event.branchId}::uuid, ${member}::uuid, ${staff}::uuid,
            ${ctx.event.id}::uuid, ${category}, ${key}, ${JSON.stringify(storedArgs)}::text::jsonb, ${target.kind},
            ${target.id}::uuid, ${ctx.now.toString()}::timestamptz)
    on conflict do nothing`);
}

/** Reminder jobs for one appointment version; older versions' scheduled jobs are obsolete. */
async function replan(ctx: HandlerCtx, appointmentId: string, version: number, startsAt: Temporal.Instant): Promise<void> {
  const { tx, event } = ctx;
  await tx.execute(sql`
    update app.reminder_jobs set state = 'obsolete', reason_code = 'superseded'
    where appointment_id = ${appointmentId}::uuid and appointment_version < ${version}::bigint and state = 'scheduled'`);
  for (const plan of planReminders(startsAt, event.occurredAt)) {
    await tx.execute(sql`
      insert into app.reminder_jobs
        (organization_id, branch_id, appointment_id, appointment_version, kind, nominal_due_at, deliver_after, state, reason_code)
      values (${event.organizationId}::uuid, ${event.branchId}::uuid, ${appointmentId}::uuid, ${version}::bigint, ${plan.kind},
              ${plan.nominalDueAt.toString()}::timestamptz, ${plan.deliverAfter.toString()}::timestamptz, ${plan.state}, ${plan.reasonCode})
      on conflict (appointment_id, appointment_version, kind) do nothing`);
  }
  // A late event (handled after a newer version or the cancel) must not leave live jobs behind.
  const current = await appointmentOf(tx, appointmentId);
  if (current.status !== 'confirmed' || current.version !== version) {
    await tx.execute(sql`
      update app.reminder_jobs set state = 'obsolete', reason_code = 'superseded'
      where appointment_id = ${appointmentId}::uuid and appointment_version = ${version}::bigint and state = 'scheduled'`);
  }
}

// ------------------------------------------------------------------------------------------------------ handlers

const created: Handler = async (ctx) => {
  const { tx, event } = ctx;
  const row = await eventRowOf(ctx);
  const appt = await appointmentOf(tx, event.aggregateId);
  const after = row.after_redacted;
  const startsAt = instant(after['starts_at'], 'starts_at');
  const target: Target = { kind: 'appointment', id: event.aggregateId };
  const providerId = str(after['provider_staff_id'], 'provider_staff_id');
  const providerName = await staffName(tx, providerId);

  await replan(ctx, event.aggregateId, event.aggregateVersion, startsAt);

  if (row.actor_role !== 'member') {
    // staff booked it: every participant (both partners of a couples session) gets the usual notice
    for (const memberId of participants(appt)) {
      if ((await resolveRecipient(tx, { memberId }, event.branchId)) === null) continue;
      await put(ctx, { memberId }, 'appointment_booked_by_staff', {
        appointment_kind: appt.kind,
        starts_at: startsAt,
        names: { provider_name: providerName },
      }, 'appointment', target);
    }
  } else {
    // a member booked it: on a couples session, the booker is the partner whose account created it (payload v2)
    const bookedBy = event.payload['booked_by_member_id'];
    const bookerId = typeof bookedBy === 'string' && participants(appt).includes(bookedBy) ? bookedBy : appt.member_id;
    const booker = await resolveRecipient(tx, { memberId: bookerId }, event.branchId);
    const trainer = await staffMayHear(tx, providerId, event.branchId, {
      memberId: appt.member_id,
      partnerMemberId: appt.partner_member_id,
      providerStaffId: appt.provider_staff_id,
    }, ctx.now);
    if (booker !== null && trainer !== null) {
      await put(ctx, { staffId: providerId }, 'trainee_self_booked', {
        starts_at: startsAt,
        names: { member_name: booker.name },
      }, 'appointment', target);
    }
    // the other partner learns of it; the booker is told nothing
    for (const memberId of participants(appt).filter((id) => id !== bookerId)) {
      if (booker === null) break;
      await put(ctx, { memberId }, 'couples_booked_by_partner', { starts_at: startsAt, names: { partner_name: booker.name } }, 'appointment', target);
    }
  }

  // D175: a package-funded booking that leaves 1 or 0 usable workouts; payload version 2 carries the facts.
  if (event.payloadVersion >= 2) {
    if (appt.partner_member_id === null) {
      // a counselling meeting counts the member's counselling sessions and has its own wording (plan 21)
      const own = appt.kind === 'consultant_meeting' ? 'counselling' : 'personal';
      await creditThresholdEvent(ctx, appt.member_id, event.payload['usable_after'], event.payload['funded_by'] === 'package', own);
    } else {
      // a couples session: each partner's own couples count and own funding (an override for one side tells the other's
      // package nothing wrong), and a separate event per partner
      await creditThresholdEvent(ctx, appt.member_id, event.payload['usable_after'], event.payload['member_funded_by'] === 'package', 'couples');
      await creditThresholdEvent(ctx, appt.partner_member_id, event.payload['partner_usable_after'], event.payload['partner_funded_by'] === 'package', 'couples');
    }
  }
};

/** Writes the derived credit.threshold event when a package-funded booking left `memberId` with 1 or 0 usable workouts. */
async function creditThresholdEvent(
  ctx: HandlerCtx,
  memberId: string,
  usable: unknown,
  byPackage: boolean,
  kind: 'personal' | 'couples' | 'counselling',
): Promise<void> {
  const { tx, event } = ctx;
  if (typeof usable !== 'number') return;
  const threshold = thresholdCrossed(usable, byPackage);
  if (threshold === null) return;
  const couples = kind === 'couples';
  const payload = {
    appointment_id: event.aggregateId,
    member_id: memberId,
    threshold,
    usable,
    ...(couples ? { couples: true } : {}),
    ...(kind === 'counselling' ? { counselling: true } : {}),
  };
  await tx.execute(sql`
    insert into app.outbox_events
      (id, organization_id, branch_id, aggregate_kind, aggregate_id, aggregate_version, event_kind, payload_version,
       payload, dedup_key, occurred_at, available_at)
    values (${randomUUID()}::uuid, ${event.organizationId}::uuid, ${event.branchId}::uuid, 'appointment',
            ${event.aggregateId}::uuid, ${event.aggregateVersion}::int, 'credit.threshold', 1,
            ${JSON.stringify(payload)}::text::jsonb,
            ${couples ? `credit.threshold:${event.aggregateId}:${memberId}` : `credit.threshold:${event.aggregateId}`},
            ${event.occurredAt.toString()}::timestamptz, ${ctx.now.toString()}::timestamptz)
    on conflict (organization_id, branch_id, dedup_key) do nothing`);
}

/** moved and duration_changed share the replan and the staff-actor member notice; a hand-off adds the trainers' notices. */
const changed: Handler = async (ctx) => {
  const { tx, event } = ctx;
  const row = await eventRowOf(ctx);
  const appt = await appointmentOf(tx, event.aggregateId);
  const before = row.before_redacted ?? {};
  const after = row.after_redacted;
  const startsAt = instant(after['starts_at'], 'starts_at');
  const target: Target = { kind: 'appointment', id: event.aggregateId };
  const providerId = str(after['provider_staff_id'], 'provider_staff_id');
  const providerName = await staffName(tx, providerId);

  await replan(ctx, event.aggregateId, event.aggregateVersion, startsAt);

  if (row.actor_role !== 'member') {
    for (const memberId of participants(appt)) {
      if ((await resolveRecipient(tx, { memberId }, event.branchId)) === null) continue;
      if (event.eventKind === 'appointment.moved') {
        await put(ctx, { memberId }, 'appointment_moved', {
          appointment_kind: appt.kind,
          from: instant(before['starts_at'], 'before.starts_at'),
          to: startsAt,
          names: { provider_name: providerName },
        }, 'appointment', target);
      } else {
        const minutes = after['duration_minutes'];
        if (typeof minutes !== 'number') throw new WorkerError('PAYLOAD_INVALID', 'duration_minutes missing');
        await put(ctx, { memberId }, 'appointment_duration_changed', {
          appointment_kind: appt.kind,
          starts_at: startsAt,
          duration_minutes: minutes,
          names: { provider_name: providerName },
        }, 'appointment', target);
      }
    }
  }

  const handOff = event.payload['hand_off'] as { from_provider_staff_id?: string; to_provider_staff_id?: string } | undefined;
  if (event.eventKind === 'appointment.moved' && handOff?.from_provider_staff_id && handOff.to_provider_staff_id) {
    const memberName = await subjectNames(tx, appt, event.branchId);
    if (memberName !== null) {
      const ref = { memberId: appt.member_id, partnerMemberId: appt.partner_member_id, providerStaffId: appt.provider_staff_id };
      const oldName = await staffName(tx, handOff.from_provider_staff_id);
      const newName = await staffName(tx, handOff.to_provider_staff_id);
      // The previous provider is told about their former session even when they are not the member's assigned trainer (a
      // substitute); `put` still requires an active, granted, enabled recipient. Only the receiving trainer is checked
      // against the assignment (X8).
      await put(ctx, { staffId: handOff.from_provider_staff_id }, 'appointment_handed_over_from_you', {
        other_trainer_form: await staffForm(tx, handOff.to_provider_staff_id),
        starts_at: startsAt,
        names: { member_name: memberName, other_trainer_name: newName },
      }, 'appointment', target);
      if ((await staffMayHear(tx, handOff.to_provider_staff_id, event.branchId, ref, ctx.now)) !== null) {
        await put(ctx, { staffId: handOff.to_provider_staff_id }, 'appointment_handed_over_to_you', {
          starts_at: startsAt,
          names: { member_name: memberName, other_trainer_name: oldName },
        }, 'appointment', target);
      }
    }
  }
};

const cancelled: Handler = async (ctx) => {
  const { tx, event } = ctx;
  const row = await eventRowOf(ctx);
  const appt = await appointmentOf(tx, event.aggregateId);
  await tx.execute(sql`
    update app.reminder_jobs set state = 'obsolete', reason_code = 'cancelled'
    where appointment_id = ${event.aggregateId}::uuid and state = 'scheduled'`);
  // each partner of a couples session hears their own outcome: the first member's is `credit`, the second's `partner_credit`
  const sides: [string, string][] = [[appt.member_id, 'credit']];
  if (appt.partner_member_id !== null) sides.push([appt.partner_member_id, 'partner_credit']);
  for (const [memberId, field] of sides) {
    if ((await resolveRecipient(tx, { memberId }, event.branchId)) === null) continue;
    await put(ctx, { memberId }, 'appointment_cancelled', {
      appointment_kind: appt.kind,
      starts_at: Temporal.Instant.from(appt.starts_at),
      credit_outcome: (row.after_redacted[field] as CreditOutcome | undefined) ?? 'none',
      names: { provider_name: await staffName(tx, appt.provider_staff_id) },
    }, 'appointment', { kind: 'appointment', id: event.aggregateId });
  }
};

const creditThreshold: Handler = async (ctx) => {
  const { event } = ctx;
  const memberId = str(event.payload['member_id'], 'member_id');
  const usable = event.payload['usable'];
  if (typeof usable !== 'number') throw new WorkerError('PAYLOAD_INVALID', 'usable missing');
  if ((await resolveRecipient(ctx.tx, { memberId }, event.branchId)) === null) return;
  const target: Target = { kind: 'appointment', id: str(event.payload['appointment_id'], 'appointment_id') };
  // a couples count has its own wording (and its own two thresholds), computed from the member's couples packages
  if (event.payload['couples'] === true) return put(ctx, { memberId }, 'couples_workouts_low', { usable }, 'credit', target);
  // fitness counselling sessions have their own wording too (plan 21)
  if (event.payload['counselling'] === true) return put(ctx, { memberId }, 'counselling_low', { usable }, 'credit', target);
  await put(ctx, { memberId }, event.payload['threshold'] === 0 ? 'credit_low_0' : 'credit_low_1', { usable }, 'credit', target);
};

/**
 * availability.published (plan 5). The period is published either way; "new times" is only news when the provider is still
 * bookable now (the predicate `materializeBranch` uses: enabled profile, active staff member, live role grant of the
 * profile's kind) and the publication has at least one window. Otherwise the event completes with no fan-out.
 */
const availabilityPublished: Handler = async (ctx) => {
  const { tx, event } = ctx;
  const periodId = str(event.payload['period_id'], 'period_id');
  const rows = await tx.execute<{ staff_id: string; provider_kind: string; starts_on: string; bookable: boolean; windows: boolean }>(sql`
    select p.staff_id::text as staff_id, p.provider_kind, a.starts_on::text as starts_on,
           (p.enabled and sm.state = 'active'
             and exists (select 1 from app.staff_role_grants g where g.staff_id = p.staff_id and g.branch_id = p.branch_id
                           and g.role = p.provider_kind and g.revoked_at is null)) as bookable,
           exists (select 1 from app.published_availability_windows w where w.period_id = a.id) as windows
    from app.availability_periods a
    join app.provider_profiles p on p.id = a.provider_profile_id
    join app.staff_members sm on sm.id = p.staff_id
    where a.id = ${periodId}::uuid and a.branch_id = ${event.branchId}::uuid`);
  const period = rows[0];
  if (period === undefined) throw new WorkerError('PERIOD_NOT_FOUND');
  if (!period.bookable || !period.windows) return;
  const periodStart = localInstant(Temporal.PlainDate.from(period.starts_on), Temporal.PlainTime.from('00:00'), PILOT_TIME_ZONE);
  const name = await staffName(tx, period.staff_id);
  const target: Target = { kind: 'period', id: periodId };

  if (period.provider_kind === PROVIDER_KIND.trainer) {
    // X13: the trainer's trainees as of the event's occurred_at (inactive members included, D098)
    const members = await tx.execute<{ member_id: string }>(sql`
      select distinct a.member_id::text as member_id from app.trainer_assignments a
      where a.branch_id = ${event.branchId}::uuid and a.trainer_staff_id = ${period.staff_id}::uuid
        and a.valid_from <= ${event.occurredAt.toString()}::timestamptz
        and (a.valid_until is null or a.valid_until > ${event.occurredAt.toString()}::timestamptz)
      order by 1`);
    for (const m of members) {
      await put(ctx, { memberId: m.member_id }, 'slots_published_trainer', { period_start: periodStart, names: { trainer_name: name } }, 'availability', target);
    }
  } else {
    const staff = await tx.execute<{ id: string }>(sql`
      select distinct s.id::text as id from app.staff_members s
      join app.staff_role_grants g on g.staff_id = s.id
      where g.branch_id = ${event.branchId}::uuid and g.role = ${ROLE.receptionist} and g.revoked_at is null and s.state = 'active'
      order by 1`);
    for (const s of staff) {
      await put(ctx, { staffId: s.id }, 'slots_published_consultant', { period_start: periodStart, names: { consultant_name: name } }, 'availability', target);
    }
  }
};

/**
 * reminder.due for a provider lock reminder (plan 5, Task 4): under the publisher's locks, check that the period is still a
 * draft before its lock instant, and that the provider is still bookable (the predicate `materializeBranch` uses), then give
 * the provider's staff member the inbox row. Members never get one.
 */
const providerLockDue: Handler = async (ctx) => {
  const { tx, event } = ctx;
  const jobId = str(event.payload['job_id'], 'job_id');
  const periodId = str(event.payload['period_id'], 'period_id');
  const jobs = await tx.execute<{ period_id: string | null; kind: string; deliver_after: string }>(sql`
    select period_id::text as period_id, kind, to_char(deliver_after at time zone 'UTC', ${TS}) as deliver_after
    from app.reminder_jobs where id = ${jobId}::uuid`);
  const job = jobs[0];
  if (job === undefined || job.period_id !== periodId || job.kind !== 'provider_lock') throw new WorkerError('JOB_NOT_FOUND');

  const locked = await tx.execute<{ state: string; locks_at: string }>(sql`
    select state, to_char(locks_at at time zone 'UTC', ${TS}) as locks_at from app.worker_lock_period(${periodId}::uuid)`);
  const now = await ctx.clock(tx); // after the period lock (X5)
  const period = locked[0];
  if (period === undefined || period.state !== 'draft') return;
  const locksAt = Temporal.Instant.from(period.locks_at);
  if (Temporal.Instant.compare(now, locksAt) >= 0) return;

  const rows = await tx.execute<{ staff_id: string; starts_on: string }>(sql`
    select pp.staff_id::text as staff_id, a.starts_on::text as starts_on
    from app.availability_periods a
    join app.provider_profiles pp on pp.id = a.provider_profile_id
    join app.staff_members sm on sm.id = pp.staff_id
    where a.id = ${periodId}::uuid and a.branch_id = ${event.branchId}::uuid
      and pp.enabled and sm.state = 'active'
      and exists (select 1 from app.staff_role_grants g where g.staff_id = pp.staff_id and g.branch_id = pp.branch_id
                    and g.role = pp.provider_kind and g.revoked_at is null)`);
  const provider = rows[0];
  if (provider === undefined) return;
  const to = await resolveRecipient(tx, { staffId: provider.staff_id }, event.branchId);
  if (!mayReceive(to)) return;
  const args: TemplateArgs['provider_lock_reminder'] = {
    period_start: localInstant(Temporal.PlainDate.from(provider.starts_on), Temporal.PlainTime.from('00:00'), PILOT_TIME_ZONE),
    locks_at: locksAt,
  };
  await tx.execute(sql`
    insert into app.notification_inbox
      (organization_id, branch_id, recipient_member_id, recipient_staff_id, source_event_id, kind, template_key,
       template_args, target_kind, target_id, not_before)
    values (${event.organizationId}::uuid, ${event.branchId}::uuid, null, ${to.id}::uuid, ${event.id}::uuid, 'availability',
            'provider_lock_reminder', ${JSON.stringify(args)}::text::jsonb, 'period', ${periodId}::uuid,
            ${Temporal.Instant.from(job.deliver_after).toString()}::timestamptz)
    on conflict do nothing`);
};

/**
 * reminder.due (§4.5, X4, D174, D178): under a share lock on the appointment, re-check the verdict at handling time, then
 * give the member and the appointment's current provider their inbox row. `not_before` is the job's `deliver_after`, so a
 * reminder held to 07:00 is shown from 07:00. An obsolete or late verdict writes nothing (the job is already `emitted`).
 */
const reminderDue: Handler = async (ctx) => {
  const { tx, event } = ctx;
  if (event.payload['kind'] === 'provider_lock') return providerLockDue(ctx);
  const jobId = str(event.payload['job_id'], 'job_id');
  const appointmentId = str(event.payload['appointment_id'], 'appointment_id');
  const jobs = await tx.execute<{ appointment_id: string; appointment_version: number; kind: string; deliver_after: string }>(sql`
    select appointment_id::text as appointment_id, appointment_version::int as appointment_version, kind,
           to_char(deliver_after at time zone 'UTC', ${TS}) as deliver_after
    from app.reminder_jobs where id = ${jobId}::uuid`);
  const job = jobs[0];
  if (job === undefined || job.appointment_id !== appointmentId) throw new WorkerError('JOB_NOT_FOUND');
  const key = job.kind === 'member_24h' ? 'reminder_24h' : job.kind === 'member_2h' ? 'reminder_2h' : null;
  if (key === null) throw new WorkerError('PAYLOAD_INVALID', 'reminder kind');

  const appt = await lockAndLoadAppointment(tx, appointmentId);
  if (appt === null) return;
  const deliverAfter = Temporal.Instant.from(job.deliver_after);
  const now = await ctx.clock(tx); // after the appointment lock (X5)
  if (reminderVerdict({ deliverAfter, appointmentVersion: job.appointment_version }, appt, now) !== 'emit') return;

  const memberIds = appt.partnerMemberId === null ? [appt.memberId] : [appt.memberId, appt.partnerMemberId];
  // `members` are who the reminder goes to (a hidden card is none, D500); `names` are who the provider's reminder names,
  // a hidden card included, because its kept appointment is still the provider's work
  const members: Recipient[] = [];
  const names: SpokenName[] = [];
  for (const id of memberIds) {
    const r = await resolveRecipient(tx, { memberId: id }, event.branchId);
    if (r !== null) members.push(r);
    const named = r ?? (await resolveRecipient(tx, { memberId: id }, event.branchId, { includeHidden: true }));
    if (named !== null) names.push(named.name);
  }
  const provider = await resolveRecipient(tx, { staffId: appt.providerStaffId }, event.branchId);
  const give = async (to: Recipient, counterpart: SpokenName): Promise<void> => {
    const args = stored<'reminder_24h'>({ appointment_kind: appt.kind, starts_at: appt.startsAt }, { counterpart_name: counterpart });
    await tx.execute(sql`
      insert into app.notification_inbox
        (organization_id, branch_id, recipient_member_id, recipient_staff_id, source_event_id, kind, template_key,
         template_args, target_kind, target_id, not_before)
      values (${event.organizationId}::uuid, ${event.branchId}::uuid, ${to.kind === 'member' ? to.id : null}::uuid,
              ${to.kind === 'staff' ? to.id : null}::uuid, ${event.id}::uuid, 'appointment', ${key},
              ${JSON.stringify(args)}::text::jsonb, 'appointment', ${appointmentId}::uuid, ${deliverAfter.toString()}::timestamptz)
      on conflict do nothing`);
  };
  // X9: an unbound member still gets the row; an account whose access is revoked does not, member or staff alike. Staff
  // need an active grant, but a provider who lost it does not cost the member their reminder: the name is read on its own
  // (Codex T4). A couples session reminds both partners (D127 applies to the one job, so to each), and the provider hears
  // both names.
  const providerName = await staffName(tx, appt.providerStaffId);
  for (const member of members) if (mayReceive(member)) await give(member, providerName);
  if (mayReceive(provider) && names.length === memberIds.length) await give(provider, names.reduce(joinNames));
};

/**
 * standing.occurrence_skipped (plan 8; D190): the series' trainer is told that an occurrence was not booked. The trainee is
 * told nothing. The notice is about the series, so its target is the series.
 */
const standingSkipped: Handler = async (ctx) => {
  const { tx, event } = ctx;
  const seriesId = str(event.payload['series_id'], 'series_id');
  const rows = await tx.execute<{ member_id: string; partner_member_id: string | null; trainer_staff_id: string }>(sql`
    select member_id::text as member_id, partner_member_id::text as partner_member_id,
           trainer_staff_id::text as trainer_staff_id
    from app.standing_series where id = ${seriesId}::uuid and branch_id = ${event.branchId}::uuid`);
  const series = rows[0];
  if (series === undefined) throw new WorkerError('SERIES_NOT_FOUND');
  // a couples series names both members (D190: the trainer alone is told)
  const names = await subjectNames(tx, series, event.branchId);
  if (names === null) return;
  const ref = { memberId: series.member_id, partnerMemberId: series.partner_member_id, providerStaffId: series.trainer_staff_id };
  if ((await staffMayHear(tx, series.trainer_staff_id, event.branchId, ref, ctx.now)) === null) return;
  await put(ctx, { staffId: series.trainer_staff_id }, 'standing_occurrence_skipped', {
    starts_at: instant(event.payload['starts_at'], 'starts_at'),
    reason: str(event.payload['reason'], 'reason') as StandingSkipReason,
    names: { member_name: names },
  }, 'standing', { kind: 'standing_series', id: seriesId });
};

/**
 * standing.occurrence_outside_hours (plan 8; D154, D190): a booked standing occurrence the branch hours no longer cover.
 * The appointment's current provider is told, once, if it is still booked.
 */
const standingOutsideHours: Handler = async (ctx) => {
  const { tx, event } = ctx;
  const appointmentId = str(event.payload['appointment_id'], 'appointment_id');
  const seriesId = str(event.payload['series_id'], 'series_id');
  const appt = await appointmentOf(tx, appointmentId);
  if (appt.status !== 'confirmed') return;
  const names = await subjectNames(tx, appt, event.branchId);
  if (names === null) return;
  const ref = { memberId: appt.member_id, partnerMemberId: appt.partner_member_id, providerStaffId: appt.provider_staff_id };
  if ((await staffMayHear(tx, appt.provider_staff_id, event.branchId, ref, ctx.now)) === null) return;
  await put(ctx, { staffId: appt.provider_staff_id }, 'standing_occurrence_outside_hours', {
    starts_at: Temporal.Instant.from(appt.starts_at),
    names: { member_name: names },
  }, 'standing', { kind: 'standing_series', id: seriesId });
};

/**
 * member.trainer_reassigned (plan 14; D124): the receiving trainer is told they have a new trainee, the former trainer that
 * the member now trains elsewhere (their booked sessions stay until changed). A first assignment has no former trainer. The
 * member is told nothing here. `put` leaves out a trainer who is no longer an active, granted recipient.
 */
const trainerReassigned: Handler = async (ctx) => {
  const { tx, event } = ctx;
  const memberId = str(event.payload['member_id'], 'member_id');
  const toId = str(event.payload['to_trainer_staff_id'], 'to_trainer_staff_id');
  const fromRaw = event.payload['from_trainer_staff_id'];
  const fromId = fromRaw === null || fromRaw === undefined ? null : str(fromRaw, 'from_trainer_staff_id');
  const member = await resolveRecipient(tx, { memberId }, event.branchId);
  if (member === null) return;
  const target: Target = { kind: 'member', id: memberId };
  await put(ctx, { staffId: toId }, 'trainee_assigned_to_you', { names: { member_name: member.name } }, 'assignment', target);
  if (fromId !== null) {
    await put(ctx, { staffId: fromId }, 'trainee_reassigned_from_you', {
      names: { member_name: member.name, new_trainer_name: await staffName(tx, toId) },
    }, 'assignment', target);
  }
};

/**
 * member.consultant_reassigned (plan 21, ruling 6): the new consultant hears about the member, the old one that the member
 * moved on. Like trainerReassigned, the member is told nothing; booked meetings stay with the old consultant.
 */
const consultantReassigned: Handler = async (ctx) => {
  const { tx, event } = ctx;
  const memberId = str(event.payload['member_id'], 'member_id');
  const toId = str(event.payload['to_staff_id'], 'to_staff_id');
  const fromRaw = event.payload['from_staff_id'];
  const fromId = fromRaw === null || fromRaw === undefined ? null : str(fromRaw, 'from_staff_id');
  const member = await resolveRecipient(tx, { memberId }, event.branchId);
  if (member === null) return;
  const target: Target = { kind: 'member', id: memberId };
  await put(ctx, { staffId: toId }, 'counselling_member_assigned_to_you', { names: { member_name: member.name } }, 'assignment', target);
  if (fromId !== null) {
    await put(ctx, { staffId: fromId }, 'counselling_member_reassigned_from_you', { names: { member_name: member.name } }, 'assignment', target);
  }
};

/**
 * couple.unlinked (plan 15): recorded for the audit trail and later consumers; nothing is sent. Without a handler the worker
 * would fail the event as UNKNOWN_EVENT_KIND and retry it. couple_request.created and couple_request.declined (plan 21) are
 * consumed the same way since plan 33 (D321): the request flow is closed, so nobody hears of a request that no longer
 * exists. Old inbox rows still render from the kept templates.
 */
const coupleRecorded: Handler = async () => {};

/** Two members, by the ids the event payload names. */
async function requestMembers(ctx: HandlerCtx, aKey: string, bKey: string) {
  const { tx, event } = ctx;
  const a = await resolveRecipient(tx, { memberId: str(event.payload[aKey], aKey) }, event.branchId);
  const b = await resolveRecipient(tx, { memberId: str(event.payload[bKey], bKey) }, event.branchId);
  return a === null || b === null ? null : { a, b };
}

/**
 * couple.linked (plan 15; plan 21, ruling 10; plan 33, D320): both members hear it (couple_linked). A direct link (payload
 * `linked_by_staff_id`) tells nobody else; a request link (`request_id`) also tells the staff member who asked
 * (couple_link_done). The payload is checked against app.couples first, so a forged event sends nothing: the couple must
 * exist in the event's organization and branch, be live, and name the payload's two members. An event with neither id
 * predates both flows and sends nothing.
 */
const coupleLinked: Handler = async (ctx) => {
  const { tx, event } = ctx;
  const requestId = event.payload['request_id'];
  if (typeof requestId !== 'string' && typeof event.payload['linked_by_staff_id'] !== 'string') return;
  const coupleId = str(event.payload['couple_id'], 'couple_id');
  const memberA = str(event.payload['member_a'], 'member_a');
  const memberB = str(event.payload['member_b'], 'member_b');
  const rows = await tx.execute<{ member_a: string; member_b: string }>(sql`
    select member_a::text as member_a, member_b::text as member_b
    from app.couples
    where id = ${coupleId}::uuid and organization_id = ${event.organizationId}::uuid and branch_id = ${event.branchId}::uuid
      and unlinked_at is null`);
  const couple = rows[0];
  if (couple === undefined || [memberA, memberB].sort().join() !== [couple.member_a, couple.member_b].join()) return;
  const pair = await requestMembers(ctx, 'member_a', 'member_b');
  if (pair === null) return;
  const { a, b } = pair;
  const target: Target = { kind: 'couple', id: coupleId };
  await put(ctx, { memberId: a.id }, 'couple_linked', { names: { partner_name: b.name } }, 'couple', target);
  await put(ctx, { memberId: b.id }, 'couple_linked', { names: { partner_name: a.name } }, 'couple', target);
  if (typeof requestId === 'string') {
    const staffId = str(event.payload['requested_by_staff_id'], 'requested_by_staff_id');
    await put(ctx, { staffId }, 'couple_link_done', { names: { member_a_name: a.name, member_b_name: b.name } }, 'couple', target);
  }
};

const REQUEST_KINDS = ['free_workout', 'no_charge_cancel'] as const;
const requestKind = (v: unknown): (typeof REQUEST_KINDS)[number] => {
  if (v === 'free_workout' || v === 'no_charge_cancel') return v;
  throw new WorkerError('PAYLOAD_INVALID', 'kind');
};

/**
 * credit_request.created (plan 32, D311-D314): every active staff member of the branch whose live grant's role may decide
 * the request's kind hears of it, once however many such roles they hold; never the requester, never another branch.
 */
const creditRequestCreated: Handler = async (ctx) => {
  const { tx, event } = ctx;
  const kind = requestKind(event.payload['kind']);
  const requesterId = str(event.payload['requested_by_staff_id'], 'requested_by_staff_id');
  const permission = kind === 'free_workout' ? 'requests.decide_free_workout' : 'requests.decide_no_charge';
  const member = await resolveRecipient(tx, { memberId: str(event.payload['member_id'], 'member_id') }, event.branchId);
  if (member === null) return;
  const requesterName = await staffName(tx, requesterId);
  const deciders = await tx.execute<{ id: string }>(sql`
    select s.id::text as id
    from app.staff_members s
    where s.organization_id = ${event.organizationId}::uuid and s.state = 'active' and s.id <> ${requesterId}::uuid
      and exists (select 1 from app.staff_role_grants g
                  join app.role_permissions rp on rp.role = g.role and rp.permission = ${permission}
                  where g.staff_id = s.id and g.branch_id = ${event.branchId}::uuid and g.revoked_at is null)
    order by s.id`);
  const target: Target = { kind: 'credit_request', id: str(event.payload['request_id'], 'request_id') };
  for (const d of deciders) {
    if (kind === 'free_workout') {
      await put(ctx, { staffId: d.id }, 'credit_request_free_workout', { names: { member_name: member.name, requester_name: requesterName } }, 'credit', target);
    } else {
      await put(
        ctx,
        { staffId: d.id },
        'credit_request_no_charge',
        { starts_at: instant(event.payload['starts_at'], 'starts_at'), names: { member_name: member.name, requester_name: requesterName } },
        'credit',
        target,
      );
    }
  }
};

/**
 * credit_request.decided: the requester hears the outcome, also after losing the role they filed it in (D314), while their
 * staff record is active.
 */
const creditRequestDecided: Handler = async (ctx) => {
  const { tx, event } = ctx;
  const kind = requestKind(event.payload['kind']);
  const state = event.payload['state'];
  if (state !== 'approved' && state !== 'rejected') throw new WorkerError('PAYLOAD_INVALID', 'state');
  const member = await resolveRecipient(tx, { memberId: str(event.payload['member_id'], 'member_id') }, event.branchId);
  if (member === null) return;
  const note = event.payload['note'];
  const args = { request_kind: kind, note: typeof note === 'string' ? note : null, names: { member_name: member.name } };
  const target: Target = { kind: 'credit_request', id: str(event.payload['request_id'], 'request_id') };
  const to = { staffId: str(event.payload['requested_by_staff_id'], 'requested_by_staff_id') };
  await put(ctx, to, state === 'approved' ? 'credit_request_approved' : 'credit_request_rejected', args, 'credit', target, { grantOptional: true });
};

/** A staff member who may be told of a tour: an active receptionist grant at the branch (a lost or read-only grant, or a disabled record, gets nothing). */
async function mayGiveTours(tx: Tx, staffId: string, branchId: string): Promise<boolean> {
  const rows = await tx.execute<{ n: number }>(sql`
    select count(*)::int as n from app.staff_members sm
    where sm.id = ${staffId}::uuid and sm.state = 'active'
      and exists (select 1 from app.staff_role_grants g
                   where g.staff_id = sm.id and g.branch_id = ${branchId}::uuid and g.role = ${ROLE.receptionist}
                     and g.can_write and g.revoked_at is null)`);
  return rows[0]!.n > 0;
}

/**
 * tour.created / tour.moved / tour.cancelled (D400): the giver hears of a change somebody else made, and the previous
 * giver hears when a tour was taken from them. Nothing for one's own changes, and nothing names the guest (the payload
 * never carries it). Corrections, marks and auto-joins write no event.
 */
const tourChanged: Handler = async (ctx) => {
  const { tx, event } = ctx;
  const giverId = str(event.payload['giver_staff_id'], 'giver_staff_id');
  const actorId = str(event.payload['actor_staff_id'], 'actor_staff_id');
  const startsAt = instant(event.payload['starts_at'], 'starts_at');
  const target: Target = { kind: 'tour', id: str(event.payload['tour_id'], 'tour_id') };
  const previousId = event.payload['previous_giver_staff_id'];
  const actorName = async (): Promise<{ actor_name: SpokenName }> => ({ actor_name: await staffName(tx, actorId) });
  const tell = async (staffId: string): Promise<boolean> => staffId !== actorId && (await mayGiveTours(tx, staffId, event.branchId));

  if (event.eventKind === 'tour.cancelled') {
    if (await tell(giverId)) {
      await put(ctx, { staffId: giverId }, 'tour_cancelled_for_you', { starts_at: startsAt, names: await actorName() }, 'appointment', target);
    }
    return;
  }
  if (event.eventKind === 'tour.moved' && typeof previousId === 'string' && previousId !== giverId) {
    if (await tell(previousId)) {
      // the start the previous giver had: a hand-off combined with a move carries it as `from`
      const hadStart = event.payload['from'] === undefined ? startsAt : instant(event.payload['from'], 'from');
      await put(ctx, { staffId: previousId }, 'tour_taken_from_you', { starts_at: hadStart, names: await actorName() }, 'appointment', target);
    }
    if (await tell(giverId)) {
      await put(ctx, { staffId: giverId }, 'tour_booked_for_you', { starts_at: startsAt, names: await actorName() }, 'appointment', target);
    }
    return;
  }
  if (!(await tell(giverId))) return;
  if (event.eventKind === 'tour.created') {
    await put(ctx, { staffId: giverId }, 'tour_booked_for_you', { starts_at: startsAt, names: await actorName() }, 'appointment', target);
  } else {
    await put(
      ctx,
      { staffId: giverId },
      'tour_moved_for_you',
      { from: instant(event.payload['from'], 'from'), to: instant(event.payload['to'], 'to'), names: await actorName() },
      'appointment',
      target,
    );
  }
};

/**
 * staff.contact_changed (D512d): a manager changed the person's email or home address. One notice for that person, with no
 * arguments: neither the event (its payload is the staff id) nor the notice carries a value. Their record may have no live
 * grant at this branch by now, so the recipient check is the credit-request one (`grantOptional`, D314); an inactive record or
 * a revoked account gets nothing.
 */
const staffContactChanged: Handler = async (ctx) => {
  const staffId = str(ctx.event.payload['staff_id'], 'staff_id');
  await put(ctx, { staffId }, 'staff_contact_changed', {}, 'account', { kind: 'staff', id: staffId }, { grantOptional: true });
};

export const HANDLERS: Handlers = {
  'appointment.created': created,
  'appointment.moved': changed,
  'appointment.duration_changed': changed,
  'appointment.cancelled': cancelled,
  'credit.threshold': creditThreshold,
  'availability.published': availabilityPublished,
  'reminder.due': reminderDue,
  'standing.occurrence_skipped': standingSkipped,
  'standing.occurrence_outside_hours': standingOutsideHours,
  'member.trainer_reassigned': trainerReassigned,
  'member.consultant_reassigned': consultantReassigned,
  'couple.linked': coupleLinked,
  'couple_request.created': coupleRecorded,
  'couple_request.declined': coupleRecorded,
  'couple.unlinked': coupleRecorded,
  'credit_request.created': creditRequestCreated,
  'credit_request.decided': creditRequestDecided,
  'tour.created': tourChanged,
  'tour.moved': tourChanged,
  'tour.cancelled': tourChanged,
  'staff.contact_changed': staffContactChanged,
};
