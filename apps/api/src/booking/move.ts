import { randomUUID } from 'node:crypto';
import {
  DomainError,
  PILOT_TIME_ZONE,
  PROVIDER_KIND,
  ROLE,
  assertCan,
  can,
  isWorkoutKind,
  localInstant,
  memberConflicts,
  type Actor,
  type ApptAction,
  type ApptFacts,
} from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import type { ActorContext, Tx } from '../db/client.js';
import { InvalidRequestError, OverlapConfirmationRequiredError, VersionConflictError } from '../http/problem.js';
import { compareIds, containingWindow, lockScope, periodIdsForRange } from './containment.js';
import {
  getAppointment,
  loadProfile,
  loadViewer,
  memberBusy,
  staffAccessOn,
  type AppointmentRow,
  type MemberBusyRow,
  type Viewer,
} from './load.js';
import { overlapToken, overlapTokenMatches } from './overlap-token.js';

// POST /appointments/{id}/move and PATCH /appointments/{id}/duration (plan 3, Task 7; spec 4.3). Both are one change of
// the existing row's range, and share one path. One transaction, in this order: the member/provider/period scope locks,
// the appointment row lock, assertCan, the version check, the target range (grid, hand-off rules, the past rule,
// containment, branch hours), the overlap acknowledgment, then the writes. The row is updated IN PLACE (never a second
// reservation beside its own old range): the provider exclusion compares the new range only against other rows.
//
// The event and the outbox row are written BEFORE the update, in the same transaction, while the acting trainer is still
// the row's provider. The database lets a trainer write those rows only for an appointment they provide (a hand-off
// leaves the row with the target trainer), so a trainer cannot enqueue notices about another trainer's session. The
// version they carry is the one the update produces (the touch trigger adds exactly 1, verified after the update).
//
// A couples session (plan 15, Task 6) is one appointment of two members: both are locked in ascending member id before
// the row, both are checked for overlaps (one confirmation covers the pair, D123), and a hand-off (D136) moves the
// session while both partners' trainer assignments stay. Neither partner's activity nor their packages' expiry is
// consulted: an existing session may move (D135, D148), and its debits stay.

const GRID_MINUTES = 30;

export type MoveBody = {
  starts_at: string;
  duration_minutes?: number | undefined;
  provider_staff_id?: string | undefined;
  expected_version: number;
  confirmed: boolean;
  reason: string;
  overlap_confirmation?: string | undefined;
};

export type DurationBody = {
  duration_minutes: number;
  expected_version: number;
  confirmed: true;
  reason: string;
  overlap_confirmation?: string | undefined;
};

type Change = {
  action: 'move' | 'duration';
  expected_version: number;
  reason: string;
  confirmed: boolean;
  overlap_confirmation?: string | undefined;
  starts_at?: string | undefined;
  duration_minutes?: number | undefined;
  provider_staff_id?: string | undefined;
};

function invalid(field: string, message: string): never {
  throw new InvalidRequestError([{ field, message }]);
}

function facts(row: AppointmentRow): ApptFacts {
  return {
    kind: row.kind,
    providerStaffId: row.provider_staff_id,
    memberId: row.member_id,
    partnerMemberId: row.partner_member_id,
    status: row.status,
    startsAt: Temporal.Instant.from(row.starts_at),
  };
}

function check(action: ApptAction, row: AppointmentRow, viewer: Viewer, at: Temporal.Instant): void {
  const actor: Actor = { role: viewer.role, staffId: viewer.staffId, memberId: viewer.memberId, trainsMember: row.trains_member };
  assertCan(action, actor, facts(row), at);
}

const snapshot = (version: number, startsAt: string, endsAt: string, minutes: number, providerStaffId: string) => ({
  version,
  starts_at: startsAt,
  ends_at: endsAt,
  duration_minutes: minutes,
  provider_staff_id: providerStaffId,
});

async function change(
  tx: Tx,
  actor: ActorContext,
  id: string,
  body: Change,
  now: Temporal.Instant,
  clock: () => Promise<Temporal.Instant>,
  operationId: string,
  tokenKey: string,
): Promise<AppointmentRow> {
  const orgId = actor.orgId;
  const branchId = actor.branchId;
  if (orgId === undefined || branchId === undefined) throw new DomainError('FORBIDDEN');
  const viewer = await loadViewer(tx, actor);

  // ---- an unlocked read finds the member and providers to lock; a refusal here tells nothing the locked check would not
  const first = await getAppointment(tx, id, now);
  if (first === undefined) throw new DomainError('NOT_FOUND');
  check(body.action, first, viewer, now);

  const targetProvider = body.provider_staff_id ?? first.provider_staff_id;
  // The period locks come before the row lock, in the order a booking and a publication use: publication takes the period
  // FOR UPDATE and then updates the appointment rows of that period, so a move holding the row while waiting for the
  // period would deadlock with it (40P01), and a move out of the period that never locked it could be missed by the
  // publication's snapshot. They are taken in ascending id over the union of the SOURCE period and the periods the
  // TARGET range overlaps, because a template edit locks all of a profile's draft periods FOR UPDATE in id order: a move
  // that held the source and then asked for a lower-id target would deadlock with it. The source is read unlocked, the
  // target range comes from the body and the unlocked row; both are re-checked under the row lock below.
  const source = await tx.execute<{ period_id: string }>(
    sql`select a.availability_period_id::text as period_id from app.appointments a where a.id = ${id}::uuid`,
  );
  if (source[0] === undefined) throw new DomainError('NOT_FOUND');
  const sourcePeriod = source[0].period_id;
  const firstKind = isWorkoutKind(first.kind) ? PROVIDER_KIND.trainer : PROVIDER_KIND.consultant;
  // the stored first member (the smaller id) and, for a couples session, the second: locked in this order
  const members = first.partner_member_id === null ? [first.member_id] : [first.member_id, first.partner_member_id].sort(compareIds);
  const targetPeriods = async (from: AppointmentRow): Promise<string[]> => {
    // a malformed start, an unknown provider: nothing to pre-lock; the checks below refuse the request
    const profile = await loadProfile(tx, branchId, targetProvider, firstKind);
    if (profile === undefined) return [];
    let range: { startsAt: Temporal.Instant; endsAt: Temporal.Instant };
    try {
      const startsAt = Temporal.Instant.from(body.action === 'move' ? body.starts_at! : from.starts_at);
      range = { startsAt, endsAt: startsAt.add({ minutes: body.duration_minutes ?? from.duration_minutes }) };
    } catch {
      return [];
    }
    return periodIdsForRange(tx, branchId, profile.profile_id, range.startsAt, range.endsAt);
  };
  const toLock = [...new Set([sourcePeriod, ...(await targetPeriods(first))])].sort(compareIds);
  for (const periodId of toLock) for (const memberId of members) await lockScope(tx, memberId, targetProvider, periodId);
  const locked = await tx.execute<{ id: string; period_id: string; version: number }>(
    sql`select a.id::text as id, a.availability_period_id::text as period_id, a.version::int as version
        from app.appointments a where a.id = ${id}::uuid for update`,
  );
  if (locked[0] === undefined) throw new DomainError('FORBIDDEN');
  // Another move landed between the unlocked read and the row lock: the period locked above is not the row's.
  if (locked[0].period_id !== sourcePeriod) throw new VersionConflictError(locked[0].version);

  // ---- everything below reads the row as it is now, under the locks; the past is judged by the clock read after them
  const row = await getAppointment(tx, id, now);
  if (row === undefined) throw new DomainError('NOT_FOUND');
  const lockedNow = await clock();
  check(body.action, row, viewer, lockedNow);
  if (body.expected_version !== row.version) throw new VersionConflictError(row.version);
  // The target periods, recomputed from the locked row (a duration change reads its length from it): any period not
  // already locked above would be locked after the row, out of order, so the request is refused as a conflict instead.
  if ((await targetPeriods(row)).some((periodId) => !toLock.includes(periodId))) throw new VersionConflictError(row.version);

  // ---- the target range
  const handOff = targetProvider !== row.provider_staff_id;
  const duration = body.duration_minutes ?? row.duration_minutes;
  if (body.action === 'move' && duration !== row.duration_minutes) check('duration', row, viewer, lockedNow);
  const startsAt = Temporal.Instant.from(body.action === 'move' ? body.starts_at! : row.starts_at);
  const endsAt = startsAt.add({ minutes: duration });
  if (body.action === 'move') {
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
  }

  // ---- the provider. Only a trainer handing over their own session, or a manager, changes it, and only for a trainer
  // workout session (other provider changes stay Q14); the target must be a bookable trainer of the branch (C2).
  const providerKind = isWorkoutKind(row.kind) ? PROVIDER_KIND.trainer : PROVIDER_KIND.consultant;
  const profile = await loadProfile(tx, branchId, targetProvider, providerKind);
  if (handOff) {
    if (!isWorkoutKind(row.kind) || (viewer.role !== ROLE.trainer && !can(viewer.role, 'appointments.manage_workouts'))) {
      throw new DomainError('FORBIDDEN');
    }
    if (!body.confirmed) invalid('confirmed', 'A hand-off needs confirmation.');
    if (profile === undefined || !profile.enabled || profile.state !== 'active' || !profile.granted) {
      throw new DomainError('PROVIDER_UNAVAILABLE');
    }
  } else if (profile === undefined) {
    throw new DomainError('PROVIDER_UNAVAILABLE');
  }
  // D499: an appointment whose provider's access is off can only be cancelled or handed to someone whose access is on. A
  // hand-off to an off provider, and a time or length change that keeps one, are refused here, before any availability or
  // overlap answer; the database trigger is the final guard.
  const timeChanges =
    Temporal.Instant.compare(startsAt, Temporal.Instant.from(row.starts_at)) !== 0 || duration !== row.duration_minutes;
  if ((handOff || timeChanges) && !(await staffAccessOn(tx, targetProvider, branchId))) throw new DomainError('PROVIDER_ACCESS_OFF');

  // ---- the past (D141): nobody moves a session into the past, except a manager correcting a session whose own start
  // has already passed
  const judgeTime = (at: Temporal.Instant): boolean => {
    check(body.action, row, viewer, at);
    if (body.action === 'move' && duration !== row.duration_minutes) check('duration', row, viewer, at);
    const past = Temporal.Instant.compare(Temporal.Instant.from(row.starts_at), at) <= 0;
    if (Temporal.Instant.compare(startsAt, at) <= 0 && !(can(viewer.role, 'appointments.correct_after_start') && past)) {
      throw new DomainError('OUTSIDE_AVAILABILITY');
    }
    return past;
  };
  judgeTime(lockedNow);

  // ---- containment: a hand-off needs the target trainer's published free window; other staff moves may use draft time
  // (D129). The branch hours (D153) apply to everyone.
  const window = await containingWindow(tx, {
    branchId,
    memberId: row.member_id,
    providerStaffId: targetProvider,
    profileId: profile.profile_id,
    startsAt,
    endsAt,
    includeDrafts: !handOff,
    requirePublished: false,
  });
  // containingWindow takes the availability-period locks; time that passed while waiting for them counts (Codex T7)
  const afterLocks = await clock();
  const originalPast = judgeTime(afterLocks);

  // ---- the member's other appointments (D123), and the second member's for a couples session: one confirmation covers
  // the pair. The moved row's own range never counts against itself.
  const overlapping: MemberBusyRow[] = await memberBusy(tx, row.member_id, startsAt, endsAt, id);
  if (row.partner_member_id !== null) {
    for (const r of await memberBusy(tx, row.partner_member_id, startsAt, endsAt, id)) {
      if (!overlapping.some((o) => o.id === r.id)) overlapping.push(r);
    }
    overlapping.sort((x, y) => (x.starts_at < y.starts_at ? -1 : x.starts_at > y.starts_at ? 1 : compareIds(x.id, y.id)));
  }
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
    const scope = {
      branchId,
      memberId: row.member_id,
      partnerId: row.partner_member_id,
      providerStaffId: targetProvider,
      startsAt,
      endsAt,
      conflicts: conflicts.map((r) => ({ id: r.id, version: r.version })),
      appointmentId: id,
    };
    if (!overlapTokenMatches(tokenKey, scope, body.overlap_confirmation)) {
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

  // ---- the writes: event and outbox row (see the header), then the in-place update, then the D141 audit row
  const newVersion = row.version + 1;
  const before = snapshot(row.version, row.starts_at, row.ends_at, row.duration_minutes, row.provider_staff_id);
  const after = snapshot(newVersion, startsAt.toString(), endsAt.toString(), duration, targetProvider);
  const eventKind = body.action === 'move' ? 'moved' : 'duration_changed';
  const beforeJson = JSON.stringify(before);
  const afterJson = JSON.stringify({ ...after, ...(handOff ? { hand_off: true } : {}) });
  await tx.execute(sql`
    insert into app.appointment_events
      (organization_id, branch_id, appointment_id, appointment_version, event_kind, before_redacted, after_redacted,
       actor_user_id, actor_staff_id, actor_role, actor_session_id, operation_id)
    values (${orgId}::uuid, ${branchId}::uuid, ${id}::uuid, ${newVersion}::int, ${eventKind}, ${beforeJson}::text::jsonb,
            ${afterJson}::text::jsonb, app.ctx_account(), app.actor_staff_id(), app.ctx_role(), app.ctx_session(),
            ${operationId}::uuid)`);

  // No RETURNING: the outbox is readable by the operator only. A hand-off names both trainers.
  const payload = JSON.stringify({
    appointment_id: id,
    member_id: row.member_id,
    ...(row.partner_member_id === null ? {} : { partner_member_id: row.partner_member_id }),
    before,
    after,
    ...(handOff ? { hand_off: { from_provider_staff_id: row.provider_staff_id, to_provider_staff_id: targetProvider } } : {}),
  });
  await tx.execute(sql`
    insert into app.outbox_events
      (id, organization_id, branch_id, aggregate_kind, aggregate_id, aggregate_version, event_kind, payload_version,
       payload, dedup_key, occurred_at, available_at)
    values (${randomUUID()}::uuid, ${orgId}::uuid, ${branchId}::uuid, 'appointment', ${id}::uuid, ${newVersion}::int,
            ${`appointment.${eventKind}`}, 1, ${payload}::text::jsonb, ${`appointment.${eventKind}:${id}:${newVersion}`},
            ${afterLocks.toString()}::timestamptz, ${afterLocks.toString()}::timestamptz)`);

  const updated = await tx.execute<{ version: number }>(sql`
    update app.appointments
    set provider_staff_id = ${targetProvider}::uuid, provider_profile_id = ${profile.profile_id}::uuid,
        starts_at = ${startsAt.toString()}::timestamptz, ends_at = ${endsAt.toString()}::timestamptz,
        duration_minutes = ${duration}::int, availability_period_id = ${window.periodId}::uuid,
        availability_window_id = ${window.windowId ?? null}::uuid
    where id = ${id}::uuid and version = ${row.version}::int and status = 'confirmed'
    returning version::int as version`);
  if (updated[0] === undefined) throw new VersionConflictError(row.version);
  if (updated[0].version !== newVersion) throw new DomainError('INTERNAL_ERROR'); // rolls the event and outbox row back

  if (originalPast) {
    // Only a manager gets here (assertCan): the correction of a session that has started is audited (D141).
    await tx.execute(sql`
      insert into app.audit_log
        (organization_id, branch_id, subject_kind, subject_id, action, actor_user_id, actor_staff_id, actor_role,
         actor_session_id, operation_id, before_redacted, after_redacted, reason)
      values (${orgId}::uuid, ${branchId}::uuid, 'appointment', ${id}::uuid,
              ${body.action === 'move' ? 'appointment_moved_after_start' : 'appointment_duration_changed_after_start'},
              app.ctx_account(), app.actor_staff_id(), app.ctx_role(), app.ctx_session(), ${operationId}::uuid,
              ${beforeJson}::text::jsonb, ${afterJson}::text::jsonb, ${body.reason})`);
  }

  const result = await getAppointment(tx, id, now);
  if (result === undefined) throw new DomainError('INTERNAL_ERROR');
  return result;
}

/** Moves one appointment (and, with `provider_staff_id`, hands a trainer session to another trainer, D136). */
export function moveAppointment(
  tx: Tx,
  actor: ActorContext,
  id: string,
  body: MoveBody,
  now: Temporal.Instant,
  clock: () => Promise<Temporal.Instant>,
  operationId: string,
  tokenKey: string,
): Promise<AppointmentRow> {
  return change(tx, actor, id, { action: 'move', ...body }, now, clock, operationId, tokenKey);
}

/** Changes the length of one appointment; the start and the provider stay. */
export function changeDuration(
  tx: Tx,
  actor: ActorContext,
  id: string,
  body: DurationBody,
  now: Temporal.Instant,
  clock: () => Promise<Temporal.Instant>,
  operationId: string,
  tokenKey: string,
): Promise<AppointmentRow> {
  return change(tx, actor, id, { action: 'duration', ...body }, now, clock, operationId, tokenKey);
}
