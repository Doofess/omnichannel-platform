import { randomUUID } from 'node:crypto';
import type { CreatePackageBody, CreatePackageResult, CreditEntry, ExtendExpiryBody, Package } from '@omni/api-contract';
import { DomainError, isExpiryExtension } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import { currentTrainer, loadMember, loadProfile, loadViewer, paginate } from '../booking/load.js';
import type { ActorContext, Tx } from '../db/client.js';
import { InvalidRequestError } from '../http/problem.js';
import { loadMemberView } from './project.js';

// Package entry, expiry extension and the package and credit reads (plan 14, Task 5).
//
// Lock order of the writes (the plan's Global Constraints): the member row FOR UPDATE, then the member's packages
// FOR UPDATE in id order, then the current trainer assignment FOR UPDATE. Booking takes the member row first too
// (app.lock_booking_scope_core), so a package entry and a booking queue behind each other and never cycle.

const TS = `YYYY-MM-DD"T"HH24:MI:SS.US"Z"`;

type PackageRow = {
  id: string;
  member_id: string;
  count: number;
  used: number;
  expires_on: string | null;
  price_per_workout_minor: number | null;
  purchased_at: string | null;
  version: number;
  created_at: string;
};

const PACKAGE_COLUMNS = sql`p.id::text as id, p.member_id::text as member_id, p.count::int as count, p.used::int as used,
  p.expires_on::text as expires_on, p.price_per_workout_minor::int as price_per_workout_minor,
  to_char(p.purchased_at at time zone 'UTC', ${TS}) as purchased_at, p.version::int as version,
  to_char(p.created_at at time zone 'UTC', ${TS}) as created_at`;

function toPackage(row: PackageRow, today: Temporal.PlainDate): Package {
  return {
    id: row.id,
    member_id: row.member_id,
    count: row.count,
    used: row.used,
    remaining: row.count - row.used,
    expires_on: row.expires_on,
    // inclusive: the expiry date itself still counts (D135)
    expired_now: row.expires_on !== null && Temporal.PlainDate.compare(today, Temporal.PlainDate.from(row.expires_on)) > 0,
    price_per_workout_minor: row.price_per_workout_minor,
    purchased_at: row.purchased_at,
    version: row.version,
  };
}

async function selectPackage(tx: Tx, id: string): Promise<PackageRow | undefined> {
  const rows = await tx.execute<PackageRow>(sql`select ${PACKAGE_COLUMNS} from app.workout_packages p where p.id = ${id}::uuid`);
  return rows[0];
}

// ------------------------------------------------------------------------------------------------------ locks

/** Step 1 of the lock order. A member the actor cannot see is NOT_FOUND. Returns the member's version. */
export async function lockMember(tx: Tx, memberId: string): Promise<number> {
  const rows = await tx.execute<{ version: number }>(sql`
    select m.version::int as version from app.member_records m where m.id = ${memberId}::uuid for update`);
  if (rows[0] === undefined) throw new DomainError('NOT_FOUND');
  return rows[0].version;
}

/** Step 2: every package of the member, ascending id. Returns their ids. */
async function lockPackages(tx: Tx, memberId: string): Promise<string[]> {
  const rows = await tx.execute<{ id: string }>(sql`
    select p.id::text as id from app.workout_packages p where p.member_id = ${memberId}::uuid order by p.id for update`);
  return rows.map((r) => r.id);
}

/** Step 3: the current trainer assignment (database clock), locked. Null when the member has none. */
async function lockCurrentTrainer(tx: Tx, memberId: string): Promise<string | null> {
  const rows = await tx.execute<{ trainer: string }>(sql`
    select ta.trainer_staff_id::text as trainer from app.trainer_assignments ta
    where ta.member_id = ${memberId}::uuid and ta.valid_from <= now() and (ta.valid_until is null or ta.valid_until > now())
    order by ta.valid_from desc limit 1 for update`);
  return rows[0]?.trainer ?? null;
}

async function audit(
  tx: Tx,
  actor: ActorContext,
  a: { subjectId: string; action: 'package.create' | 'package.extend_expiry'; before: unknown; after: unknown; reason: string | null; operationId: string },
): Promise<void> {
  const before = a.before === null ? null : JSON.stringify(a.before);
  await tx.execute(sql`
    insert into app.audit_log
      (organization_id, branch_id, subject_kind, subject_id, action, actor_user_id, actor_staff_id, actor_role,
       actor_session_id, operation_id, before_redacted, after_redacted, reason)
    values (${actor.orgId}::uuid, ${actor.branchId}::uuid, 'package', ${a.subjectId}::uuid, ${a.action},
            app.ctx_account(), app.actor_staff_id(), app.ctx_role(), app.ctx_session(), ${a.operationId}::uuid,
            ${before}::text::jsonb, ${JSON.stringify(a.after)}::text::jsonb, ${a.reason})`);
}

// ------------------------------------------------------------------------------------------------------ writes

/** Enters a purchased package for a member (D101). Only a consultant or a manager may. */
export async function createPackage(
  tx: Tx,
  actor: ActorContext,
  memberId: string,
  body: CreatePackageBody,
  operationId: string,
  today: Temporal.PlainDate,
): Promise<CreatePackageResult> {
  const org = actor.orgId;
  const branch = actor.branchId;
  if (org === undefined || branch === undefined) throw new DomainError('FORBIDDEN');
  if (actor.role !== 'consultant' && actor.role !== 'manager') throw new DomainError('FORBIDDEN');
  // the expiry date itself still counts, so only an earlier date is refused
  if (body.expires_on !== undefined && Temporal.PlainDate.compare(Temporal.PlainDate.from(body.expires_on), today) < 0) {
    throw new DomainError('PACKAGE_INVALID');
  }
  const viewer = await loadViewer(tx, actor);
  if (viewer.staffId === null) throw new DomainError('STAFF_GRANT_REQUIRED');
  const staffId = viewer.staffId;

  const version = await lockMember(tx, memberId);
  if (version !== body.expected_member_version) throw new DomainError('VERSION_CONFLICT');
  await lockPackages(tx, memberId);
  const trainer = await lockCurrentTrainer(tx, memberId);

  // The first trainer is needed exactly when the member has none (D101); the trainer must work as one in this branch.
  if (trainer === null) {
    if (body.first_trainer_staff_id === undefined) throw new DomainError('TRAINER_NOT_ASSIGNED');
    const profile = await loadProfile(tx, branch, body.first_trainer_staff_id, 'trainer');
    if (profile === undefined || !profile.enabled || profile.state !== 'active' || !profile.granted) {
      throw new DomainError('PROVIDER_UNAVAILABLE');
    }
  } else if (body.first_trainer_staff_id !== undefined) {
    throw new InvalidRequestError([{ field: 'first_trainer_staff_id', message: 'The member already has a trainer.' }]);
  }

  const packageId = randomUUID();
  await tx.execute(sql`
    insert into app.workout_packages
      (id, organization_id, branch_id, member_id, count, used, expires_on, purchased_at, source, entered_by_staff_id,
       price_per_workout_minor)
    values (${packageId}::uuid, ${org}::uuid, ${branch}::uuid, ${memberId}::uuid, ${body.count}, 0,
            ${body.expires_on ?? null}::date, now(), 'consultant_entry', ${staffId}::uuid,
            ${body.price_per_workout_minor ?? null}::int)`);
  await tx.execute(sql`
    insert into app.credit_ledger
      (organization_id, branch_id, member_id, package_id, entry_kind, delta, reason, actor_user_id, actor_staff_id,
       actor_role, actor_session_id, operation_id)
    values (${org}::uuid, ${branch}::uuid, ${memberId}::uuid, ${packageId}::uuid, 'opening', ${body.count},
            ${body.reason ?? 'package entry'}, app.ctx_account(), ${staffId}::uuid, app.ctx_role(), app.ctx_session(),
            ${operationId}::uuid)`);
  if (trainer === null) {
    await tx.execute(sql`
      insert into app.trainer_assignments
        (organization_id, branch_id, member_id, trainer_staff_id, valid_from, reason, actor_user_id, actor_staff_id,
         actor_role, actor_session_id)
      values (${org}::uuid, ${branch}::uuid, ${memberId}::uuid, ${body.first_trainer_staff_id!}::uuid, now(),
              ${body.reason ?? 'first trainer on package entry'}, app.ctx_account(), ${staffId}::uuid, app.ctx_role(),
              app.ctx_session())`);
  }
  // the first purchase marks the workout history as known; the update also moves the member's version
  await tx.execute(sql`update app.member_records set workout_history_state = 'has_purchase' where id = ${memberId}::uuid`);
  await audit(tx, actor, {
    subjectId: packageId,
    action: 'package.create',
    before: null,
    after: {
      member_id: memberId,
      count: body.count,
      expires_on: body.expires_on ?? null,
      price_per_workout_minor: body.price_per_workout_minor ?? null,
      first_trainer_staff_id: trainer === null ? (body.first_trainer_staff_id ?? null) : null,
    },
    reason: body.reason ?? null,
    operationId,
  });

  const row = await selectPackage(tx, packageId);
  if (row === undefined) throw new DomainError('NOT_FOUND');
  return { package: toPackage(row, today), member: await loadMemberView(tx, actor, memberId, today) };
}

/** A manager moves a package's expiry later or removes it (D115, D222). */
export async function extendExpiry(
  tx: Tx,
  actor: ActorContext,
  memberId: string,
  packageId: string,
  body: ExtendExpiryBody,
  operationId: string,
  today: Temporal.PlainDate,
): Promise<Package> {
  if (actor.role !== 'manager') throw new DomainError('FORBIDDEN');
  await lockMember(tx, memberId);
  const ids = await lockPackages(tx, memberId);
  if (!ids.includes(packageId)) throw new DomainError('NOT_FOUND');
  const current = await selectPackage(tx, packageId);
  if (current === undefined) throw new DomainError('NOT_FOUND');
  if (current.version !== body.expected_version) throw new DomainError('VERSION_CONFLICT');

  const before = current.expires_on === null ? null : Temporal.PlainDate.from(current.expires_on);
  const next = body.expires_on === null ? null : Temporal.PlainDate.from(body.expires_on);
  if (!isExpiryExtension(before, next)) throw new DomainError('EXPIRY_NOT_EXTENDED');
  // moving the expiry to a date that has already passed would extend nothing
  if (next !== null && Temporal.PlainDate.compare(next, today) < 0) throw new DomainError('PACKAGE_INVALID');

  await tx.execute(sql`update app.workout_packages set expires_on = ${body.expires_on}::date where id = ${packageId}::uuid`);
  await audit(tx, actor, {
    subjectId: packageId,
    action: 'package.extend_expiry',
    before: { expires_on: current.expires_on },
    after: { expires_on: body.expires_on },
    reason: body.reason,
    operationId,
  });
  const row = await selectPackage(tx, packageId);
  if (row === undefined) throw new DomainError('NOT_FOUND');
  return toPackage(row, today);
}

// ------------------------------------------------------------------------------------------------------- reads

/**
 * Who reads a member's packages and credits (D133): the member themself, the member's current trainer, consultants
 * and managers. A member the actor's row policies hide is NOT_FOUND; a visible one the actor may not read about
 * (a former trainer, a receptionist) is FORBIDDEN.
 */
async function assertMayRead(tx: Tx, actor: ActorContext, memberId: string): Promise<'staff' | 'member'> {
  const viewer = await loadViewer(tx, actor);
  if (viewer.role === 'member') {
    if (viewer.memberId !== memberId) throw new DomainError('NOT_FOUND');
    return 'member';
  }
  if ((await loadMember(tx, memberId)) === undefined) throw new DomainError('NOT_FOUND');
  switch (viewer.role) {
    case 'consultant':
    case 'manager':
      return 'staff';
    case 'trainer':
      if (viewer.staffId !== null && (await currentTrainer(tx, memberId)) === viewer.staffId) return 'staff';
      throw new DomainError('FORBIDDEN');
    default:
      throw new DomainError('FORBIDDEN');
  }
}

/** A page of the member's packages, newest first. `after` is the decoded cursor [created_at, id]. */
export async function listPackages(
  tx: Tx,
  actor: ActorContext,
  memberId: string,
  today: Temporal.PlainDate,
  after: string[] | null,
  limit: number,
) {
  await assertMayRead(tx, actor, memberId);
  const rows = await tx.execute<PackageRow>(sql`
    select ${PACKAGE_COLUMNS} from app.workout_packages p
    where p.member_id = ${memberId}::uuid
      ${after === null ? sql`` : sql`and (p.created_at, p.id) < (${after[0]!}::timestamptz, ${after[1]!}::uuid)`}
    order by p.created_at desc, p.id desc limit ${limit + 1}`);
  const page = paginate([...rows], limit, (r) => [r.created_at, r.id]);
  return { ...page, rows: page.rows.map((r) => toPackage(r, today)) };
}

type CreditRow = {
  id: string;
  package_id: string | null;
  appointment_id: string | null;
  entry_kind: string;
  delta: number;
  reason: string;
  actor_staff_id: string | null;
  actor_role: string;
  created_at: string;
};

/** A page of the member's credit ledger, newest first. A member sees neither the reason nor the actor. */
export async function listCredits(tx: Tx, actor: ActorContext, memberId: string, after: string[] | null, limit: number) {
  const reader = await assertMayRead(tx, actor, memberId);
  const rows = await tx.execute<CreditRow>(sql`
    select l.id::text as id, l.package_id::text as package_id, l.appointment_id::text as appointment_id,
           l.entry_kind, l.delta::int as delta, l.reason, l.actor_staff_id::text as actor_staff_id, l.actor_role,
           to_char(l.created_at at time zone 'UTC', ${TS}) as created_at
    from app.credit_ledger l
    where l.member_id = ${memberId}::uuid
      ${after === null ? sql`` : sql`and (l.created_at, l.id) < (${after[0]!}::timestamptz, ${after[1]!}::uuid)`}
    order by l.created_at desc, l.id desc limit ${limit + 1}`);
  const page = paginate([...rows], limit, (r) => [r.created_at, r.id]);
  const entries = page.rows.map(
    (r): CreditEntry => ({
      id: r.id,
      package_id: r.package_id,
      appointment_id: r.appointment_id,
      kind: r.entry_kind,
      delta: r.delta,
      created_at: r.created_at,
      ...(reader === 'member'
        ? {}
        : {
            reason: r.reason,
            ...(r.actor_staff_id === null ? {} : { actor: { id: r.actor_staff_id, role: r.actor_role } }),
          }),
    }),
  );
  return { ...page, rows: entries };
}
