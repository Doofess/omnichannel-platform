import { randomUUID } from 'node:crypto';
import {
  DomainError,
  PILOT_TIME_ZONE,
  localDateOf,
  localInstant,
  meetsMemberNotice,
  memberConflicts,
  selectFundingPackage,
  type Window,
} from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import type { ActorContext, Tx } from '../db/client.js';
import { InvalidRequestError, OverlapConfirmationRequiredError } from '../http/problem.js';
import { assembleWindows } from './assemble.js';
import {
  currentTrainer,
  getAppointment,
  loadMember,
  loadProfile,
  loadType,
  loadViewer,
  memberBusy,
  publishedWindows,
  memberDirectory,
  memberPackages,
  type MemberBusyRow,
  periodsOverlapping,
  type AppointmentRow,
  type PeriodRow,
} from './load.js';
import { overlapToken, overlapTokenMatches } from './overlap-token.js';

// POST /appointments (plan 3, Task 5). One transaction, in this order (X1): locks, checks, funding, the guarded package
// debit (or the credit override), the appointment, the ledger row, the created event, the outbox event. The ledger's
// appointment foreign key is not deferrable, so the appointment must exist before its ledger row; the override's is.

export type CreateAppointmentBody = {
  member_id?: string | undefined;
  provider_staff_id: string;
  appointment_type_id: string;
  starts_at: string;
  duration_minutes?: number | undefined;
  credit_override?: { reason: string } | undefined;
  overlap_confirmation?: string | undefined;
};

const GRID_MINUTES = 30;
const TS = `YYYY-MM-DD"T"HH24:MI:SS.US"Z"`;
// Who may book which kind of appointment; the database insert policies enforce the same table.
const MAY_BOOK = {
  trainer_session: ['member', 'trainer', 'consultant', 'manager'],
  consultant_meeting: ['receptionist', 'manager'],
} as const;

function invalid(field: string, message: string): never {
  throw new InvalidRequestError([{ field, message }]);
}

async function lockScope(tx: Tx, memberId: string, providerStaffId: string, periodId: string | null): Promise<void> {
  await tx.execute(sql`select app.lock_booking_scope(${memberId}::uuid, ${providerStaffId}::uuid, ${periodId}::uuid)`);
}

/**
 * Books one appointment as `actor`. Throws DomainError (business rules) or the raw database error (the caller maps it:
 * an exclusion violation is SLOT_UNAVAILABLE). `now` is the API clock at the request start (it only stamps the
 * projection); the notice rule and the past are judged by `clock()`, read after the locks are held (C3).
 * `tokenKey` is REQUEST_DIGEST_KEY, the key of the overlap acknowledgment.
 */
export async function bookAppointment(
  tx: Tx,
  actor: ActorContext,
  body: CreateAppointmentBody,
  now: Temporal.Instant,
  clock: () => Promise<Temporal.Instant>,
  operationId: string,
  tokenKey: string,
): Promise<AppointmentRow> {
  const branchId = actor.branchId;
  const orgId = actor.orgId;
  if (branchId === undefined || orgId === undefined) throw new DomainError('FORBIDDEN');
  const viewer = await loadViewer(tx, actor);
  const isMember = viewer.role === 'member';

  // ---- who the member is
  let memberId: string;
  if (isMember) {
    if (viewer.memberId === null) throw new DomainError('FORBIDDEN');
    if (body.duration_minutes !== undefined) invalid('duration_minutes', 'Not allowed for a member.');
    if (body.credit_override !== undefined) invalid('credit_override', 'Not allowed for a member.');
    if (body.member_id !== undefined && body.member_id !== viewer.memberId) throw new DomainError('FORBIDDEN');
    memberId = viewer.memberId;
  } else {
    if (body.member_id === undefined) invalid('member_id', 'Required.');
    memberId = body.member_id;
    if (body.credit_override !== undefined && viewer.role !== 'manager') throw new DomainError('FORBIDDEN');
  }

  // ---- locks first (X2-X4); everything after reads a state nobody can change under us
  await lockScope(tx, memberId, body.provider_staff_id, null);

  const member = await loadMember(tx, memberId);
  if (member === undefined) throw new DomainError('NOT_FOUND');
  if (!member.active) throw new DomainError('MEMBER_INACTIVE');

  const type = await loadType(tx, body.appointment_type_id);
  if (type === undefined || !type.enabled) throw new DomainError('NOT_FOUND');
  if (!(MAY_BOOK[type.kind] as readonly string[]).includes(viewer.role)) throw new DomainError('FORBIDDEN');
  const providerKind = type.kind === 'trainer_session' ? 'trainer' : 'consultant';

  // ---- provider
  let profileId: string;
  let minNotice: number | null = null;
  if (isMember) {
    const assigned = (await memberDirectory(tx)).find((r) => r.assigned && r.provider_kind === 'trainer');
    if (assigned === undefined || assigned.staff_id !== body.provider_staff_id) throw new DomainError('TRAINER_NOT_ASSIGNED');
    if (assigned.profile_id === null || assigned.enabled !== true || !assigned.eligible) throw new DomainError('PROVIDER_UNAVAILABLE');
    profileId = assigned.profile_id;
    minNotice = assigned.min_notice_hours;
    if (minNotice === null) throw new DomainError('NOTICE_NOT_CONFIGURED');
  } else {
    if (viewer.role === 'trainer') {
      if (body.provider_staff_id !== viewer.staffId || (await currentTrainer(tx, memberId)) !== viewer.staffId) {
        throw new DomainError('FORBIDDEN');
      }
    }
    const profile = await loadProfile(tx, branchId, body.provider_staff_id, providerKind);
    if (profile === undefined || !profile.enabled || profile.state !== 'active' || !profile.granted) throw new DomainError('PROVIDER_UNAVAILABLE');
    profileId = profile.profile_id;
  }

  // ---- the range
  const duration = isMember ? type.default_duration_minutes : (body.duration_minutes ?? type.default_duration_minutes);
  const startsAt = Temporal.Instant.from(body.starts_at);
  const endsAt = startsAt.add({ minutes: duration });
  const local = startsAt.toZonedDateTimeISO(PILOT_TIME_ZONE);
  const onGrid =
    local.minute % GRID_MINUTES === 0 &&
    local.second === 0 &&
    local.millisecond === 0 &&
    local.microsecond === 0 &&
    local.nanosecond === 0;
  if (!onGrid) invalid('starts_at', 'off_grid');
  // A start that is not a real local time (spring-forward gap) or is ambiguous (fall-back) throws INVALID_LOCAL_TIME.
  localInstant(local.toPlainDate(), local.toPlainTime(), PILOT_TIME_ZONE);

  // ---- containment: the same assembly GET /availability offers from
  const fromDate = localDateOf(startsAt, PILOT_TIME_ZONE);
  const toDate = localDateOf(endsAt.subtract({ nanoseconds: 1 }), PILOT_TIME_ZONE);
  let periods: PeriodRow[] = await periodsOverlapping(tx, branchId, profileId, fromDate, toDate);
  if (periods.length > 0) {
    for (const p of periods) await lockScope(tx, memberId, body.provider_staff_id, p.id);
    periods = await periodsOverlapping(tx, branchId, profileId, fromDate, toDate); // a publication may have landed meanwhile
  }
  const published = periods.filter((p) => p.state === 'published_locked');
  if (isMember ? published.length === 0 : periods.length === 0) throw new DomainError('PERIOD_UNPUBLISHED');
  const windows: Window[] = await assembleWindows(tx, {
    branchId,
    providerStaffId: body.provider_staff_id,
    profileId,
    periods,
    from: startsAt,
    to: endsAt,
    fromDate,
    toDateInclusive: toDate,
    includeDrafts: !isMember,
  });
  const window = windows.find(
    (w) => Temporal.Instant.compare(w.startsAt, startsAt) <= 0 && Temporal.Instant.compare(w.endsAt, endsAt) >= 0,
  );
  if (window === undefined) {
    // A published window that covers the range but is clipped away by the current branch hours (D153) is reported
    // as the branch-hours failure it is, as before the clipping moved into the assembly (the SQL guard's code).
    const raw = await publishedWindows(tx, branchId, body.provider_staff_id, startsAt, endsAt);
    const covered = raw.some(
      (w) => Temporal.Instant.compare(w.startsAt, startsAt) <= 0 && Temporal.Instant.compare(w.endsAt, endsAt) >= 0,
    );
    throw new DomainError(covered ? 'OUTSIDE_BRANCH_HOURS' : 'OUTSIDE_AVAILABILITY');
  }
  const lockedNow = await clock(); // after the locks: time that passed while waiting for them counts
  if (isMember) {
    if (!meetsMemberNotice(startsAt, lockedNow, minNotice!) || Temporal.Instant.compare(startsAt, lockedNow) <= 0) {
      throw new DomainError('NOTICE_TOO_SHORT');
    }
  } else if (Temporal.Instant.compare(startsAt, lockedNow) <= 0) {
    throw new DomainError('OUTSIDE_AVAILABILITY');
  }

  // ---- the member's own overlapping appointments. A member reads its own rows; staff go through app.member_busy so
  // appointments the acting role cannot read (a receptionist and a trainer session) still count (D123, C1).
  const overlapping: MemberBusyRow[] = isMember
    ? (
        await tx.execute<{ id: string; version: number; starts_at: string; ends_at: string }>(sql`
          select a.id::text as id, a.version::int as version,
                 to_char(a.starts_at at time zone 'UTC', ${TS}) as starts_at,
                 to_char(a.ends_at at time zone 'UTC', ${TS}) as ends_at
          from app.appointments a
          where a.member_id = ${memberId}::uuid and a.status = 'confirmed'
            and a.starts_at < ${endsAt.toString()}::timestamptz and a.ends_at > ${startsAt.toString()}::timestamptz
          order by a.starts_at, a.id`)
      ).map((r) => ({ ...r, visible: true }))
    : await memberBusy(tx, memberId, startsAt, endsAt, null);
  const hits = new Set(
    memberConflicts(
      overlapping.map((r) => ({
        id: r.id,
        startsAt: Temporal.Instant.from(r.starts_at),
        endsAt: Temporal.Instant.from(r.ends_at),
        status: 'confirmed' as const,
      })),
      startsAt,
      endsAt,
    ),
  );
  const conflicts = overlapping.filter((r) => hits.has(r.id));
  if (conflicts.length > 0) {
    if (isMember) throw new DomainError('MEMBER_SELF_BOOKING_OVERLAP');
    const scope = {
      branchId,
      memberId,
      providerStaffId: body.provider_staff_id,
      startsAt,
      endsAt,
      conflicts: conflicts.map((r) => ({ id: r.id, version: r.version })),
      appointmentId: null,
    };
    if (!overlapTokenMatches(tokenKey, scope, body.overlap_confirmation)) {
      // every conflict is listed with its times; the id only when the actor may read that appointment
      throw new OverlapConfirmationRequiredError(
        conflicts.map((r) => ({
          ...(r.visible ? { appointment_id: r.id } : {}),
          starts_at: Temporal.Instant.from(r.starts_at).toString(),
          ends_at: Temporal.Instant.from(r.ends_at).toString(),
        })),
        overlapToken(tokenKey, scope),
      );
    }
  }

  // ---- funding (trainer sessions only): select under a lock on the member's packages, then the guarded debit
  const appointmentId = randomUUID();
  let packageId: string | null = null;
  let overrideId: string | null = null;
  if (type.kind === 'trainer_session') {
    await tx.execute(sql`select p.id from app.workout_packages p where p.member_id = ${memberId}::uuid order by p.id for update`);
    const funding = selectFundingPackage(await memberPackages(tx, memberId), localDateOf(startsAt, PILOT_TIME_ZONE));
    if (funding.ok) {
      const debited = await tx.execute<{ id: string }>(sql`
        update app.workout_packages set used = used + 1
        where id = ${funding.packageId}::uuid and used < count returning id::text as id`);
      if (debited[0] === undefined) throw new DomainError('NO_CREDIT');
      packageId = funding.packageId;
    } else if (funding.code === 'NO_CREDIT' && viewer.role === 'manager' && body.credit_override !== undefined) {
      overrideId = randomUUID();
      await tx.execute(sql`
        insert into app.credit_overrides (id, organization_id, branch_id, member_id, appointment_id, manager_staff_id, reason)
        values (${overrideId}::uuid, ${orgId}::uuid, ${branchId}::uuid, ${memberId}::uuid, ${appointmentId}::uuid,
                ${viewer.staffId}::uuid, ${body.credit_override.reason})`);
    } else {
      throw new DomainError(funding.code);
    }
  }

  // ---- the appointment, its ledger row, its event and its outbox event
  await tx.execute(sql`
    insert into app.appointments
      (id, organization_id, branch_id, member_id, provider_staff_id, provider_profile_id,
       appointment_type_id, kind, starts_at, ends_at, availability_period_id, availability_window_id,
       type_name_he_snapshot, type_name_en_snapshot, color_snapshot, duration_minutes,
       created_by_account_id, created_by_staff_id, created_by_role)
    select ${appointmentId}::uuid, ${orgId}::uuid, ${branchId}::uuid, ${memberId}::uuid, ${body.provider_staff_id}::uuid,
           ${profileId}::uuid, t.id, t.kind, ${startsAt.toString()}::timestamptz, ${endsAt.toString()}::timestamptz,
           ${window.periodId}::uuid, ${window.windowId}::uuid, t.name_he, t.name_en, t.color, ${duration}::int,
           app.ctx_account(), app.actor_staff_id(), app.ctx_role()
    from app.appointment_types t
    where t.id = ${type.id}::uuid and t.branch_id = ${branchId}::uuid`);

  if (type.kind === 'trainer_session') {
    await tx.execute(sql`
      insert into app.credit_ledger
        (organization_id, branch_id, member_id, package_id, override_id, appointment_id, entry_kind, delta, reason,
         actor_user_id, actor_staff_id, actor_role, actor_session_id, operation_id)
      values (${orgId}::uuid, ${branchId}::uuid, ${memberId}::uuid, ${packageId}::uuid, ${overrideId}::uuid,
              ${appointmentId}::uuid, ${overrideId === null ? 'consume' : 'override_consume'}, -1,
              ${overrideId === null ? 'booking' : 'booking_credit_override'},
              app.ctx_account(), app.actor_staff_id(), app.ctx_role(), app.ctx_session(), ${operationId}::uuid)`);
  }

  const after = JSON.stringify({
    status: 'confirmed',
    kind: type.kind,
    provider_staff_id: body.provider_staff_id,
    appointment_type_id: type.id,
    starts_at: startsAt.toString(),
    ends_at: endsAt.toString(),
    duration_minutes: duration,
    funding: type.kind === 'trainer_session' ? (overrideId === null ? 'package' : 'manager_override') : 'none',
  });
  await tx.execute(sql`
    insert into app.appointment_events
      (organization_id, branch_id, appointment_id, appointment_version, event_kind, before_redacted, after_redacted,
       actor_user_id, actor_staff_id, actor_role, actor_session_id, operation_id)
    values (${orgId}::uuid, ${branchId}::uuid, ${appointmentId}::uuid, 1, 'created', null, ${after}::text::jsonb,
            app.ctx_account(), app.actor_staff_id(), app.ctx_role(), app.ctx_session(), ${operationId}::uuid)`);

  // No RETURNING here: the outbox is readable by the operator only, so a member's insert could not return the row.
  const payload = JSON.stringify({ appointment_id: appointmentId, member_id: memberId });
  await tx.execute(sql`
    insert into app.outbox_events
      (id, organization_id, branch_id, aggregate_kind, aggregate_id, aggregate_version, event_kind, payload_version,
       payload, dedup_key, occurred_at, available_at)
    values (${randomUUID()}::uuid, ${orgId}::uuid, ${branchId}::uuid, 'appointment', ${appointmentId}::uuid, 1,
            'appointment.created', 1, ${payload}::text::jsonb, ${`appointment.created:${appointmentId}:1`}, now(), now())`);

  const row = await getAppointment(tx, appointmentId, now);
  if (row === undefined) throw new DomainError('INTERNAL_ERROR');
  return row;
}
