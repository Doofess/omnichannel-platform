import { randomUUID } from 'node:crypto';
import {
  DomainError,
  PILOT_TIME_ZONE,
  PROVIDER_KIND,
  ROLE,
  can,
  isFundedKind,
  isWorkoutKind,
  localDateOf,
  localInstant,
  meetsMemberNotice,
  memberConflicts,
  packageKindFor,
  selectCouplesFunding,
  selectFundingPackage,
  type AppointmentKind,
  type FundingPackage,
  type FundingResult,
} from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import type { ActorContext, Tx } from '../db/client.js';
import { ConsultantConfirmationRequiredError, InvalidRequestError, OverlapConfirmationRequiredError } from '../http/problem.js';
import { currentConsultantCard } from '../members/consultants.js';
import { compareIds, containingWindow, lockScope } from './containment.js';
import {
  currentTrainer,
  getAppointment,
  liveCoupleOf,
  loadMember,
  lockCouplePackages,
  memberBookableOn,
  loadProfile,
  loadType,
  loadViewer,
  memberBusy,
  memberOwnConfirmed,
  memberDirectory,
  memberPackages,
  partnerActiveOn,
  partnerHasOverlap,
  type CoupleRef,
  type Viewer,
  type MemberBusyRow,
  type AppointmentRow,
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
  /** Counselling only: book with a consultant other than the member's assigned one (ruling 6). */
  other_consultant_confirmed?: true | undefined;
};

const GRID_MINUTES = 30;
const TS = `YYYY-MM-DD"T"HH24:MI:SS.US"Z"`;
/**
 * Who may book which kind of appointment; the database insert policies enforce the same table. A member books a
 * workout for themself, a trainer one of their own trainees' workouts (the relational check follows below), a
 * consultant any kind (D103), and every other role through the permission for the kind (spec 3).
 */
function mayBook(role: Viewer['role'], kind: AppointmentKind): boolean {
  const workout = isWorkoutKind(kind);
  if (role === ROLE.member || role === ROLE.trainer) return workout;
  if (role === ROLE.consultant) return true;
  return can(role, workout ? 'appointments.manage_workouts' : 'appointments.manage_consultant_meetings');
}

/** The zero-credit override (D142) keeps its old holder set, M, A and X. Temporary: plan 32 removes the override (D303). */
function mayOverrideCredit(role: Viewer['role']): boolean {
  return can(role, 'credits.cancel_no_charge');
}

function invalid(field: string, message: string): never {
  throw new InvalidRequestError([{ field, message }]);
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
    if (body.credit_override !== undefined && !mayOverrideCredit(viewer.role)) throw new DomainError('FORBIDDEN');
  }

  // ---- the type is read first only to know whether one or two members are locked; it is judged below, after the locks
  const type = await loadType(tx, body.appointment_type_id);
  const isCouples = type?.kind === 'couples_session';
  if (isCouples && !mayBook(viewer.role, 'couples_session')) throw new DomainError('FORBIDDEN');
  // A trainer who is not the named member's trainer cannot read that member's couple: refuse it as every other booking
  // by an untrained trainer is refused, before the couple lookup could answer NOT_FOUND. Re-checked under the locks below.
  if (
    isCouples &&
    viewer.role === ROLE.trainer &&
    (body.provider_staff_id !== viewer.staffId || (await currentTrainer(tx, memberId)) !== viewer.staffId)
  ) {
    throw new DomainError('FORBIDDEN');
  }

  // ---- locks first (X2-X4); everything after reads a state nobody can change under us.
  // A couples session locks both partners through lockScope, in ascending member id with the same provider, so it
  // queues behind a personal booking of either partner (which locks that member first) and never crosses it (X13).
  let couple: CoupleRef | null = null;
  if (isCouples) {
    const found = await liveCoupleOf(tx, viewer, memberId);
    if (found === undefined) throw new DomainError('NOT_FOUND');
    if (found === null) throw new DomainError('COUPLE_REQUIRED');
    for (const id of [found.memberA, found.memberB]) await lockScope(tx, id, body.provider_staff_id, null);
    // a link or unlink waits for the member locks, so the couple read under them is the one that stays
    if ((await liveCoupleOf(tx, viewer, memberId))?.coupleId !== found.coupleId) throw new DomainError('COUPLE_REQUIRED');
    couple = found;
  } else {
    await lockScope(tx, memberId, body.provider_staff_id, null);
  }
  const partnerId = couple === null ? null : memberId === couple.memberA ? couple.memberB : couple.memberA;
  // what the appointment row stores: the first member (the smaller id) and the second
  const storedMemberId = couple === null ? memberId : couple.memberA;
  const storedPartnerId = couple === null ? null : couple.memberB;

  const member = await loadMember(tx, memberId);
  if (member === undefined) throw new DomainError('NOT_FOUND');
  const startDate = localDateOf(Temporal.Instant.from(body.starts_at), PILOT_TIME_ZONE);
  if (!memberBookableOn(member, startDate)) throw new DomainError('MEMBER_INACTIVE');
  // the partner's own failure is PARTNER_INACTIVE; a member learns only this boolean (D225)
  if (partnerId !== null && !(await partnerActiveOn(tx, orgId, branchId, partnerId, startDate))) {
    throw new DomainError('PARTNER_INACTIVE');
  }

  if (type === undefined || !type.enabled) throw new DomainError('NOT_FOUND');
  if (!mayBook(viewer.role, type.kind)) throw new DomainError('FORBIDDEN');
  const workout = isWorkoutKind(type.kind);
  const funded = isFundedKind(type.kind); // a workout, or a counselling meeting (plan 21)
  const providerKind = workout ? PROVIDER_KIND.trainer : PROVIDER_KIND.consultant;

  // ---- provider
  let profileId: string;
  let minNotice: number | null = null;
  if (isMember) {
    const assigned = (await memberDirectory(tx)).find((r) => r.assigned && r.provider_kind === PROVIDER_KIND.trainer);
    if (assigned === undefined || assigned.staff_id !== body.provider_staff_id) throw new DomainError('TRAINER_NOT_ASSIGNED');
    if (assigned.profile_id === null || assigned.enabled !== true || !assigned.eligible) throw new DomainError('PROVIDER_UNAVAILABLE');
    profileId = assigned.profile_id;
    minNotice = assigned.min_notice_hours;
    if (minNotice === null) throw new DomainError('NOTICE_NOT_CONFIGURED');
  } else {
    if (viewer.role === ROLE.trainer) {
      // a couples session needs the trainer to train both partners (they share one, D224)
      if (
        body.provider_staff_id !== viewer.staffId ||
        (await currentTrainer(tx, memberId)) !== viewer.staffId ||
        (partnerId !== null && (await currentTrainer(tx, partnerId)) !== viewer.staffId)
      ) {
        throw new DomainError('FORBIDDEN');
      }
    }
    const profile = await loadProfile(tx, branchId, body.provider_staff_id, providerKind);
    if (profile === undefined || !profile.enabled || profile.state !== 'active' || !profile.granted) throw new DomainError('PROVIDER_UNAVAILABLE');
    profileId = profile.profile_id;
  }

  // ---- the assigned consultant (plan 21, ruling 6): a counselling meeting needs one, and another provider needs the
  // staff member's say-so. Judged under the member lock, after the member and provider checks and before funding.
  if (type.kind === 'consultant_meeting') {
    const assigned = await currentConsultantCard(tx, memberId);
    if (assigned === null) throw new DomainError('CONSULTANT_REQUIRED');
    if (assigned.staff_id !== body.provider_staff_id && body.other_consultant_confirmed !== true) {
      throw new ConsultantConfirmationRequiredError(assigned);
    }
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
  const window = await containingWindow(tx, {
    branchId,
    memberId,
    providerStaffId: body.provider_staff_id,
    profileId,
    startsAt,
    endsAt,
    includeDrafts: !isMember,
    requirePublished: isMember,
  });
  const lockedNow = await clock(); // after the locks: time that passed while waiting for them counts
  if (isMember) {
    if (!meetsMemberNotice(startsAt, lockedNow, minNotice!) || Temporal.Instant.compare(startsAt, lockedNow) <= 0) {
      throw new DomainError('NOTICE_TOO_SHORT');
    }
  } else if (Temporal.Instant.compare(startsAt, lockedNow) <= 0) {
    throw new DomainError('OUTSIDE_AVAILABILITY');
  }

  // ---- overlapping appointments. A member reads its own rows (as first or second member of a couples session); staff
  // go through app.member_busy so appointments the acting role cannot read (a receptionist and a trainer session) still
  // count (D123, C1). Staff booking a couple read both partners' rows: one confirmation covers the pair.
  const own: MemberBusyRow[] = isMember
    ? await memberOwnConfirmed(tx, memberId, startsAt, endsAt)
    : await memberBusy(tx, memberId, startsAt, endsAt, null);
  const partnerRows: MemberBusyRow[] =
    partnerId !== null && !isMember ? await memberBusy(tx, partnerId, startsAt, endsAt, null) : [];
  const overlapping = [...own];
  for (const r of partnerRows) if (!overlapping.some((o) => o.id === r.id)) overlapping.push(r);
  overlapping.sort((x, y) => (x.starts_at < y.starts_at ? -1 : x.starts_at > y.starts_at ? 1 : compareIds(x.id, y.id)));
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
      memberId: storedMemberId,
      partnerId: storedPartnerId,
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
  // A member cannot read the partner's schedule; the definer answers only whether it is busy (no detail, no bypass).
  if (isMember && partnerId !== null && (await partnerHasOverlap(tx, startsAt, endsAt, null))) {
    throw new DomainError('PARTNER_OVERLAP');
  }

  // ---- funding (workouts and counselling): select under a lock on the packages, then the guarded debits.
  // A couples booking locks every package of both partners in one ascending id order (staff directly; a member through
  // the definer, which also returns the partner's couples packages): one global order keeps it deadlock-free against a
  // personal booking, which holds its member row first.
  const appointmentId = randomUUID();
  type Side = { memberId: string; packageId: string | null; overrideId: string | null; partnerSide: boolean };
  const sides: Side[] = [];
  const packagesOf = new Map<string, FundingPackage[]>();
  if (funded && couple === null) {
    const packageKind = packageKindFor(type.kind)!;
    await tx.execute(sql`select p.id from app.workout_packages p where p.member_id = ${memberId}::uuid order by p.id for update`);
    const pkgs = await memberPackages(tx, memberId, packageKind);
    packagesOf.set(memberId, pkgs);
    const funding = selectFundingPackage(pkgs, startDate, packageKind);
    if (funding.ok) {
      sides.push({ memberId, packageId: funding.packageId, overrideId: null, partnerSide: false });
    } else if (funding.code === 'NO_CREDIT' && mayOverrideCredit(viewer.role) && body.credit_override !== undefined) {
      sides.push({ memberId, packageId: null, overrideId: randomUUID(), partnerSide: false });
    } else {
      throw new DomainError(funding.code);
    }
  } else if (workout && couple !== null && partnerId !== null) {
    if (isMember) {
      packagesOf.set(partnerId, await lockCouplePackages(tx));
    } else {
      await tx.execute(sql`
        select p.id from app.workout_packages p
        where p.member_id in (${couple.memberA}::uuid, ${couple.memberB}::uuid) order by p.id for update`);
      packagesOf.set(partnerId, await memberPackages(tx, partnerId, 'couples'));
    }
    packagesOf.set(memberId, await memberPackages(tx, memberId, 'couples'));
    const both = selectCouplesFunding(packagesOf.get(couple.memberA)!, packagesOf.get(couple.memberB)!, startDate);
    const resultOf = (id: string): FundingResult => (id === couple!.memberA ? both.a : both.b);
    // the requested member's side reports the existing codes; the other partner's the PARTNER_* ones. Both sides are
    // judged before anything is written, so a failing partner leaves the requested member's package untouched.
    for (const id of [memberId, partnerId]) {
      const res = resultOf(id);
      const partnerSide = id === partnerId;
      if (res.ok) {
        sides.push({ memberId: id, packageId: res.packageId, overrideId: null, partnerSide });
      } else if (res.code === 'NO_CREDIT' && mayOverrideCredit(viewer.role) && body.credit_override !== undefined) {
        sides.push({ memberId: id, packageId: null, overrideId: randomUUID(), partnerSide });
      } else {
        throw new DomainError(partnerSide ? partnerCodeOf(res.code) : res.code);
      }
    }
    // package debits in ascending package id, whichever side they belong to
    sides.sort((x, y) => compareIds(x.packageId ?? '', y.packageId ?? ''));
  }
  // The debits. A member's partner side waits for the appointment row (below): the definer function that debits it
  // needs the appointment, and the ledger's appointment foreign key is immediate.
  for (const side of sides) {
    if (side.packageId !== null && !(isMember && side.partnerSide)) {
      const debited = await tx.execute<{ id: string }>(sql`
        update app.workout_packages set used = used + 1
        where id = ${side.packageId}::uuid and used < count returning id::text as id`);
      if (debited[0] === undefined) throw new DomainError(side.partnerSide ? 'PARTNER_NO_CREDIT' : 'NO_CREDIT');
    }
    if (side.overrideId !== null) {
      await tx.execute(sql`
        insert into app.credit_overrides (id, organization_id, branch_id, member_id, appointment_id, manager_staff_id, reason)
        values (${side.overrideId}::uuid, ${orgId}::uuid, ${branchId}::uuid, ${side.memberId}::uuid, ${appointmentId}::uuid,
                ${viewer.staffId}::uuid, ${body.credit_override!.reason})`);
    }
  }

  // ---- the appointment, its ledger rows, its event and its outbox event
  await tx.execute(sql`
    insert into app.appointments
      (id, organization_id, branch_id, member_id, partner_member_id, couple_id, provider_staff_id, provider_profile_id,
       appointment_type_id, kind, starts_at, ends_at, availability_period_id, availability_window_id,
       type_name_he_snapshot, type_name_en_snapshot, color_snapshot, duration_minutes,
       created_by_account_id, created_by_staff_id, created_by_role)
    select ${appointmentId}::uuid, ${orgId}::uuid, ${branchId}::uuid, ${storedMemberId}::uuid, ${storedPartnerId}::uuid,
           ${couple?.coupleId ?? null}::uuid, ${body.provider_staff_id}::uuid,
           ${profileId}::uuid, t.id, t.kind, ${startsAt.toString()}::timestamptz, ${endsAt.toString()}::timestamptz,
           ${window.periodId}::uuid, ${window.windowId}::uuid, t.name_he, t.name_en, t.color, ${duration}::int,
           app.ctx_account(), app.actor_staff_id(), app.ctx_role()
    from app.appointment_types t
    where t.id = ${type.id}::uuid and t.branch_id = ${branchId}::uuid`);

  for (const side of sides) {
    if (isMember && side.partnerSide) {
      // the partner's package use and consume entry, written by the definer for an appointment this member created
      await tx.execute(sql`select app.member_debit_partner(${appointmentId}::uuid, ${side.packageId}::uuid, ${operationId}::uuid)`);
      continue;
    }
    await tx.execute(sql`
      insert into app.credit_ledger
        (organization_id, branch_id, member_id, package_id, override_id, appointment_id, entry_kind, delta, reason,
         actor_user_id, actor_staff_id, actor_role, actor_session_id, operation_id)
      values (${orgId}::uuid, ${branchId}::uuid, ${side.memberId}::uuid, ${side.packageId}::uuid, ${side.overrideId}::uuid,
              ${appointmentId}::uuid, ${side.overrideId === null ? 'consume' : 'override_consume'}, -1,
              ${side.overrideId === null ? 'booking' : 'booking_credit_override'},
              app.ctx_account(), app.actor_staff_id(), app.ctx_role(), app.ctx_session(), ${operationId}::uuid)`);
  }

  const anyOverride = sides.some((x) => x.overrideId !== null);
  const after = JSON.stringify({
    status: 'confirmed',
    kind: type.kind,
    provider_staff_id: body.provider_staff_id,
    appointment_type_id: type.id,
    starts_at: startsAt.toString(),
    ends_at: endsAt.toString(),
    duration_minutes: duration,
    funding: funded ? (anyOverride ? 'manager_override' : 'package') : 'none',
    ...(couple === null ? {} : { couple_id: couple.coupleId, partner_member_id: storedPartnerId }),
  });
  await tx.execute(sql`
    insert into app.appointment_events
      (organization_id, branch_id, appointment_id, appointment_version, event_kind, before_redacted, after_redacted,
       actor_user_id, actor_staff_id, actor_role, actor_session_id, operation_id)
    values (${orgId}::uuid, ${branchId}::uuid, ${appointmentId}::uuid, 1, 'created', null, ${after}::text::jsonb,
            app.ctx_account(), app.actor_staff_id(), app.ctx_role(), app.ctx_session(), ${operationId}::uuid)`);

  // No RETURNING here: the outbox is readable by the operator only, so a member's insert could not return the row.
  // payload v2 (X12): how the booking was funded and what the member can still use afterwards (a counselling meeting
  // counts counselling sessions; null only where nothing funds the appointment).
  // `usable_after` counts the packages that can fund a session on this start's local date, after the debits above; a
  // couples session also carries the second member and what that member can still use (null for other kinds).
  const usableAfter = (member: string): number =>
    (packagesOf.get(member) ?? [])
      .filter((p) => p.expiresOn === null || Temporal.PlainDate.compare(startDate, p.expiresOn) <= 0)
      .reduce((sum, p) => {
        const debited = sides.some((x) => x.memberId === member && x.packageId === p.id);
        return sum + Math.max(p.count - p.used - (debited ? 1 : 0), 0);
      }, 0);
  const fundingOf = (member: string): 'package' | 'override' | null => {
    const side = sides.find((x) => x.memberId === member);
    return side === undefined ? null : side.overrideId !== null ? 'override' : 'package';
  };
  const payload = JSON.stringify({
    appointment_id: appointmentId,
    member_id: storedMemberId,
    funded_by: funded ? (anyOverride ? 'override' : 'package') : null,
    usable_after: funded ? usableAfter(storedMemberId) : null,
    partner_member_id: storedPartnerId,
    partner_usable_after: storedPartnerId === null ? null : usableAfter(storedPartnerId),
    // A couples session is funded per side and booked by one partner; the worker needs both to tell each partner the
    // right thing (a low-workout notice only for a package-funded side, the booker's name for the other partner).
    ...(storedPartnerId === null
      ? {}
      : {
          member_funded_by: fundingOf(storedMemberId),
          partner_funded_by: fundingOf(storedPartnerId),
          booked_by_member_id: isMember ? memberId : null,
        }),
  });
  await tx.execute(sql`
    insert into app.outbox_events
      (id, organization_id, branch_id, aggregate_kind, aggregate_id, aggregate_version, event_kind, payload_version,
       payload, dedup_key, occurred_at, available_at)
    values (${randomUUID()}::uuid, ${orgId}::uuid, ${branchId}::uuid, 'appointment', ${appointmentId}::uuid, 1,
            'appointment.created', 2, ${payload}::text::jsonb, ${`appointment.created:${appointmentId}:1`},
            ${lockedNow.toString()}::timestamptz, ${lockedNow.toString()}::timestamptz)`);

  const row = await getAppointment(tx, appointmentId, now);
  if (row === undefined) throw new DomainError('INTERNAL_ERROR');
  return row;
}

/** The partner's side of a funding failure: the same reasons, reported with the PARTNER_* codes. */
function partnerCodeOf(
  code: Exclude<FundingResult, { ok: true }>['code'],
): 'PARTNER_NO_CREDIT' | 'PARTNER_PACKAGE_EXPIRED' | 'POLICY_UNRESOLVED' {
  return code === 'NO_CREDIT' ? 'PARTNER_NO_CREDIT' : code === 'PACKAGE_EXPIRED' ? 'PARTNER_PACKAGE_EXPIRED' : code;
}
