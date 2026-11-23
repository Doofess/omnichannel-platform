import { randomUUID } from 'node:crypto';
import type { CreatePackageBody, CreatePackageResult, CreditEntry, ExtendExpiryBody, Package } from '@omni/api-contract';
import { DomainError, PROVIDER_KIND, ROLE, can, isExpiryExtension } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import { currentTrainer, loadMember, loadProfile, loadViewer, packageKindOf, paginate, staffAccessOn } from '../booking/load.js';
import { requirePermission } from '../auth/permissions.js';
import { linkPair } from '../couples/link.js';
import type { ActorContext, Tx } from '../db/client.js';
import { InvalidRequestError } from '../http/problem.js';
import { lockEntryForSale, type SaleEntry } from '../sales/prices.js';
import { insertSale } from '../sales/sales.js';
import { loadMemberView } from './project.js';

// Package entry, expiry extension and the package and credit reads (plan 14, Task 5).
//
// Lock order of the writes (the plan's Global Constraints): the member row FOR UPDATE, then the member's packages
// FOR UPDATE in id order, then the current trainer assignment FOR UPDATE. Booking takes the member row first too
// (app.lock_booking_scope_core), so a package entry and a booking queue behind each other and never cycle.
// A couples write (plan 15) touches both partners: both member rows FOR UPDATE in ascending id order, then the couple
// row FOR SHARE, then both partners' packages in id order, then both current assignments.

const TS = `YYYY-MM-DD"T"HH24:MI:SS.US"Z"`;

type PackageRow = {
  id: string;
  member_id: string;
  count: number;
  used: number;
  expires_on: string | null;
  price_per_workout_minor: number | null;
  kind: string;
  couple_purchase_id: string | null;
  purchased_at: string | null;
  version: number;
  created_at: string;
};

const PACKAGE_COLUMNS = sql`p.id::text as id, p.member_id::text as member_id, p.count::int as count, p.used::int as used,
  p.expires_on::text as expires_on, p.price_per_workout_minor::int as price_per_workout_minor,
  p.kind, p.couple_purchase_id::text as couple_purchase_id,
  to_char(p.purchased_at at time zone 'UTC', ${TS}) as purchased_at, p.version::int as version,
  to_char(p.created_at at time zone 'UTC', ${TS}) as created_at`;

export function toPackage(row: PackageRow, today: Temporal.PlainDate): Package {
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
    kind: packageKindOf(row.kind),
    couple_purchase_id: row.couple_purchase_id,
    purchased_at: row.purchased_at,
    version: row.version,
  };
}

export async function selectPackage(tx: Tx, id: string): Promise<PackageRow | undefined> {
  const rows = await tx.execute<PackageRow>(sql`select ${PACKAGE_COLUMNS} from app.workout_packages p where p.id = ${id}::uuid`);
  return rows[0];
}

// ------------------------------------------------------------------------------------------------------ locks

/** Step 1 of the lock order. A member the actor cannot see is NOT_FOUND. Returns the member's version. */
export async function lockMember(tx: Tx, memberId: string, allowHidden = false): Promise<number> {
  const rows = await tx.execute<{ version: number }>(sql`
    select m.version::int as version from app.member_records m
    where m.id = ${memberId}::uuid and (${allowHidden} or m.hidden_at is null) for update`);
  if (rows[0] === undefined) throw new DomainError('NOT_FOUND');
  return rows[0].version;
}

/** The member's live partner (plan 15), or null when unlinked. A member the actor cannot see is NOT_FOUND. */
export async function livePartnerOf(tx: Tx, memberId: string): Promise<string | null> {
  const rows = await tx.execute<{ partner: string | null }>(sql`
    select (select case when c.member_a = m.id then c.member_b else c.member_a end::text
              from app.couples c where c.id = m.couple_id and c.unlinked_at is null) as partner
    from app.member_records m where m.id = ${memberId}::uuid and m.hidden_at is null`);
  if (rows[0] === undefined) throw new DomainError('NOT_FOUND');
  return rows[0].partner;
}

/**
 * Both partners' member rows FOR UPDATE, one at a time in ascending id order. Returns each member's version. The first
 * id is the member the actor acts on and must be visible (NOT_FOUND when hidden). The second is its partner: a hidden
 * card (D500) is NOT_FOUND too unless the caller passes `allowHiddenPartner`, which keeps a pair write whole without
 * showing the card. The strict lock is the default, so a new caller has to ask for the allowance.
 */
export async function lockMemberPair(
  tx: Tx,
  ids: readonly [string, string],
  allowHiddenPartner = false,
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (const id of [...ids].sort()) out.set(id, await lockMember(tx, id, allowHiddenPartner && id !== ids[0]));
  return out;
}

/** The couple rows naming exactly these two members (live or past), FOR SHARE: a link or unlink waits for this write. */
export async function shareCouples(tx: Tx, ids: readonly [string, string]): Promise<void> {
  const [lo, hi] = [...ids].sort() as [string, string];
  await tx.execute(sql`
    select c.id from app.couples c where c.member_a = ${lo}::uuid and c.member_b = ${hi}::uuid order by c.id for share`);
}

/** Both partners' packages FOR UPDATE in id order. Returns their ids. */
export async function lockPackagesOf(tx: Tx, ids: readonly [string, string]): Promise<string[]> {
  const rows = await tx.execute<{ id: string }>(sql`
    select p.id::text as id from app.workout_packages p
    where p.member_id in (${ids[0]}::uuid, ${ids[1]}::uuid) order by p.id for update`);
  return rows.map((r) => r.id);
}

/** Both partners' current trainer assignments FOR UPDATE (database clock), in id order. */
export async function lockAssignmentsOf(tx: Tx, ids: readonly [string, string]): Promise<void> {
  await tx.execute(sql`
    select ta.id from app.trainer_assignments ta
    where ta.member_id in (${ids[0]}::uuid, ${ids[1]}::uuid) and ta.valid_from <= now()
      and (ta.valid_until is null or ta.valid_until > now())
    order by ta.id for update`);
}

/** Step 2: every package of the member, ascending id. Returns their ids. */
export async function lockPackages(tx: Tx, memberId: string): Promise<string[]> {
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

export async function audit(
  tx: Tx,
  actor: ActorContext,
  a: { subjectId: string; action: 'package.create' | 'package.extend_expiry' | 'package.free_workout'; before: unknown; after: unknown; reason: string | null; operationId: string },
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

/**
 * The locks of a couples write on the member's live couple (plan 15): the partner (COUPLE_REQUIRED when unlinked), both
 * member rows FOR UPDATE in id order, the version check (VERSION_CONFLICT; skipped without an expected version), the couple row FOR SHARE, both partners'
 * packages and both current assignments. Shared by a couples sale and a couples free workout. Returns the partner and
 * the live couple's id.
 */
export async function lockCouplePair(
  tx: Tx,
  memberId: string,
  expectedVersion: number | undefined,
): Promise<{ partnerId: string; coupleId: string }> {
  const partnerId = await livePartnerOf(tx, memberId);
  if (partnerId === null) throw new DomainError('COUPLE_REQUIRED');
  // the partner's card may be hidden (D500): it is locked all the same, and refused as COUPLE_REQUIRED just below
  const versions = await lockMemberPair(tx, [memberId, partnerId], true);
  // the link may have changed before the locks were taken
  if ((await livePartnerOf(tx, memberId)) !== partnerId) throw new DomainError('COUPLE_REQUIRED');
  // D500: a hidden card is frozen, so a couples sale or free workout (which credits both partners) needs both cards live
  await assertNotHidden(tx, partnerId, 'COUPLE_REQUIRED');
  if (expectedVersion !== undefined && versions.get(memberId) !== expectedVersion) throw new DomainError('VERSION_CONFLICT');
  await shareCouples(tx, [memberId, partnerId]);
  await lockPackagesOf(tx, [memberId, partnerId]);
  await lockAssignmentsOf(tx, [memberId, partnerId]);

  const [lo, hi] = [memberId, partnerId].sort() as [string, string];
  const couples = await tx.execute<{ id: string }>(sql`
    select c.id::text as id from app.couples c
    where c.member_a = ${lo}::uuid and c.member_b = ${hi}::uuid and c.unlinked_at is null`);
  if (couples[0] === undefined) throw new DomainError('COUPLE_REQUIRED');
  return { partnerId, coupleId: couples[0].id };
}

/**
 * One package of a sale (or free workout) with its opening ledger entry: `count` workouts for the member, the sale's id
 * on the INSERT (the guard refuses a later change), no per-workout price. A couples package carries the couple purchase
 * id its partner's package shares. Returns the package id.
 */
export async function insertSalePackage(
  tx: Tx,
  p: {
    org: string;
    branch: string;
    staffId: string;
    memberId: string;
    count: number;
    expiresOn: string | null;
    saleId: string;
    couplePurchaseId: string | null;
    reason: string;
    operationId: string;
  },
): Promise<string> {
  const packageId = randomUUID();
  await tx.execute(sql`
    insert into app.workout_packages
      (id, organization_id, branch_id, member_id, count, used, expires_on, purchased_at, source, entered_by_staff_id,
       price_per_workout_minor, kind, couple_purchase_id, sale_id)
    values (${packageId}::uuid, ${p.org}::uuid, ${p.branch}::uuid, ${p.memberId}::uuid, ${p.count}, 0,
            ${p.expiresOn}::date, now(), 'consultant_entry', ${p.staffId}::uuid, null,
            ${p.couplePurchaseId === null ? 'personal' : 'couples'}, ${p.couplePurchaseId}::uuid, ${p.saleId}::uuid)`);
  await tx.execute(sql`
    insert into app.credit_ledger
      (organization_id, branch_id, member_id, package_id, entry_kind, delta, reason, actor_user_id, actor_staff_id,
       actor_role, actor_session_id, operation_id)
    values (${p.org}::uuid, ${p.branch}::uuid, ${p.memberId}::uuid, ${packageId}::uuid, 'opening', ${p.count}, ${p.reason},
            app.ctx_account(), ${p.staffId}::uuid, app.ctx_role(), app.ctx_session(), ${p.operationId}::uuid)`);
  return packageId;
}

// ------------------------------------------------------------------------------------------------------ writes

/**
 * Enters a purchased package for a member (D101). Only a consultant or a manager may enter a personal or couples package;
 * a counselling package (plan 21, ruling 5) may also be entered by a receptionist.
 */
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
  const priced = body.price_id !== undefined;
  requirePermission(actor.role, !priced && body.kind === 'counselling' ? 'packages.sell_counselling' : 'packages.sell');
  // A personal or couples sale names a list entry and carries no count or per-workout price; counselling is the reverse.
  if (priced) {
    if (body.count !== undefined || body.price_per_workout_minor !== undefined || body.kind === 'counselling') {
      throw new DomainError('PACKAGE_INVALID');
    }
  } else if (body.kind !== 'counselling' || body.count === undefined) {
    throw new DomainError('PACKAGE_INVALID');
  }
  // the partner fields (D316) come as a pair and only with a list entry
  if ((body.partner_member_id === undefined) !== (body.expected_partner_version === undefined)) throw new DomainError('PACKAGE_INVALID');
  if (body.partner_member_id !== undefined && !priced) throw new DomainError('PACKAGE_INVALID');
  // the expiry date itself still counts, so only an earlier date is refused
  if (body.expires_on !== undefined && Temporal.PlainDate.compare(Temporal.PlainDate.from(body.expires_on), today) < 0) {
    throw new DomainError('PACKAGE_INVALID');
  }
  const viewer = await loadViewer(tx, actor);
  if (viewer.staffId === null) throw new DomainError('STAFF_GRANT_REQUIRED');
  const staffId = viewer.staffId;
  const who = { org, branch, staffId };
  if (!priced) return createCounsellingPackage(tx, actor, who, memberId, body, operationId, today);

  // The entry comes first (live, in this branch, FOR SHARE) and its own kind decides the path; a body kind that
  // disagrees with it is refused.
  const entry = await lockEntryForSale(tx, actor, body.price_id!);
  if (body.kind !== undefined && body.kind !== entry.kind) throw new DomainError('PACKAGE_INVALID');
  if (entry.kind === 'couples') return createCouplesPackage(tx, actor, who, memberId, body, entry, operationId, today);
  if (body.partner_member_id !== undefined) throw new DomainError('PACKAGE_INVALID');

  const version = await lockMember(tx, memberId);
  if (version !== body.expected_member_version) throw new DomainError('VERSION_CONFLICT');
  await lockPackages(tx, memberId);
  const trainer = await lockCurrentTrainer(tx, memberId);

  // The first trainer is needed exactly when the member has none (D101); the trainer must work as one in this branch.
  if (trainer === null) {
    if (body.first_trainer_staff_id === undefined) throw new DomainError('TRAINER_NOT_ASSIGNED');
    const profile = await loadProfile(tx, branch, body.first_trainer_staff_id, PROVIDER_KIND.trainer);
    if (profile === undefined || !profile.enabled || profile.state !== 'active' || !profile.granted) {
      throw new DomainError('PROVIDER_UNAVAILABLE');
    }
    // D499: a member is not given a trainer whose access to the branch is off
    if (!(await staffAccessOn(tx, body.first_trainer_staff_id, branch))) throw new DomainError('PROVIDER_ACCESS_OFF');
  } else if (body.first_trainer_staff_id !== undefined) {
    throw new InvalidRequestError([{ field: 'first_trainer_staff_id', message: 'The member already has a trainer.' }]);
  }

  // the sale row first; the package carries its sale_id from the INSERT (the guard refuses a later change)
  const saleId = await insertSale(tx, {
    org, branch, source: 'sale', kind: 'personal', size: entry.size, level: entry.level, priceMinor: entry.priceMinor,
    priceId: entry.id, soldOn: today, memberId, coupleId: null, staffId, reason: null,
  });
  const packageId = await insertSalePackage(tx, {
    org, branch, staffId, memberId, count: entry.size, expiresOn: body.expires_on ?? null, saleId, couplePurchaseId: null,
    reason: body.reason ?? 'package entry', operationId,
  });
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
      price_id: entry.id,
      price_minor: entry.priceMinor,
      size: entry.size,
      level: entry.level,
      sale_id: saleId,
      expires_on: body.expires_on ?? null,
      first_trainer_staff_id: trainer === null ? (body.first_trainer_staff_id ?? null) : null,
    },
    reason: body.reason ?? null,
    operationId,
  });

  const row = await selectPackage(tx, packageId);
  if (row === undefined) throw new DomainError('NOT_FOUND');
  return { package: toPackage(row, today), member: await loadMemberView(tx, actor, memberId, today) };
}

/**
 * A counselling purchase (plan 21): fitness counselling sessions for the member alone. It has no trainer to name and does
 * not touch the workout history, so only the package, its opening entry and its audit row are written.
 */
async function createCounsellingPackage(
  tx: Tx,
  actor: ActorContext,
  who: { org: string; branch: string; staffId: string },
  memberId: string,
  body: CreatePackageBody,
  operationId: string,
  today: Temporal.PlainDate,
): Promise<CreatePackageResult> {
  if (body.first_trainer_staff_id !== undefined) {
    throw new InvalidRequestError([{ field: 'first_trainer_staff_id', message: 'A counselling entry takes no trainer.' }]);
  }
  const count = body.count!; // createPackage refused a counselling entry without one
  const version = await lockMember(tx, memberId);
  if (version !== body.expected_member_version) throw new DomainError('VERSION_CONFLICT');
  // member_records_touch_version bumps the version on any update, so a retry with the old version is refused.
  await tx.execute(sql`update app.member_records set updated_at = now() where id = ${memberId}::uuid`);
  await lockPackages(tx, memberId);

  const packageId = randomUUID();
  await tx.execute(sql`
    insert into app.workout_packages
      (id, organization_id, branch_id, member_id, count, used, expires_on, purchased_at, source, entered_by_staff_id,
       price_per_workout_minor, kind)
    values (${packageId}::uuid, ${who.org}::uuid, ${who.branch}::uuid, ${memberId}::uuid, ${count}, 0,
            ${body.expires_on ?? null}::date, now(), 'consultant_entry', ${who.staffId}::uuid,
            ${body.price_per_workout_minor ?? null}::int, 'counselling')`);
  await tx.execute(sql`
    insert into app.credit_ledger
      (organization_id, branch_id, member_id, package_id, entry_kind, delta, reason, actor_user_id, actor_staff_id,
       actor_role, actor_session_id, operation_id)
    values (${who.org}::uuid, ${who.branch}::uuid, ${memberId}::uuid, ${packageId}::uuid, 'opening', ${count},
            ${body.reason ?? 'package entry'}, app.ctx_account(), ${who.staffId}::uuid, app.ctx_role(), app.ctx_session(),
            ${operationId}::uuid)`);
  await audit(tx, actor, {
    subjectId: packageId,
    action: 'package.create',
    before: null,
    after: {
      member_id: memberId,
      kind: 'counselling',
      count,
      expires_on: body.expires_on ?? null,
      price_per_workout_minor: body.price_per_workout_minor ?? null,
    },
    reason: body.reason ?? null,
    operationId,
  });

  const row = await selectPackage(tx, packageId);
  if (row === undefined) throw new DomainError('NOT_FOUND');
  return { package: toPackage(row, today), member: await loadMemberView(tx, actor, memberId, today) };
}

/**
 * A couples sale (plan 15, D205; plan 31): one sale row at the list price of a couples entry, and the entry's size and the
 * expiry credited to both partners of the member's live couple, as two rows of one purchase sharing the sale_id. The
 * member's own row comes first. The couple already has its trainer (D224), so a first trainer is refused. The database's deferred check (app.check_couple_purchase) is the final guard on the pair.
 */
async function createCouplesPackage(
  tx: Tx,
  actor: ActorContext,
  who: { org: string; branch: string; staffId: string },
  memberId: string,
  body: CreatePackageBody,
  entry: SaleEntry,
  operationId: string,
  today: Temporal.PlainDate,
): Promise<CreatePackageResult> {
  if (body.first_trainer_staff_id !== undefined) {
    throw new InvalidRequestError([{ field: 'first_trainer_staff_id', message: 'A couples entry uses the trainer of the couple.' }]);
  }
  if (body.partner_member_id !== undefined) {
    // D316: a new partner. The entry is locked already; the link takes both member rows with the member's own version, and
    // the pair lock after it must not re-check that version (the link moved it). Any refusal rolls the link back.
    if (body.partner_member_id.toLowerCase() === memberId.toLowerCase()) throw new DomainError('PACKAGE_INVALID');
    await linkPair(
      tx,
      actor,
      [
        { memberId, expectedVersion: body.expected_member_version },
        { memberId: body.partner_member_id, expectedVersion: body.expected_partner_version! },
      ],
      'sale',
      operationId,
      today,
    );
  }
  const { partnerId, coupleId } = await lockCouplePair(
    tx,
    memberId,
    body.partner_member_id === undefined ? body.expected_member_version : undefined,
  );
  // the sale row first, then the two packages with its id (one sale per couple purchase, D300)
  const saleId = await insertSale(tx, {
    org: who.org, branch: who.branch, source: 'sale', kind: 'couples', size: entry.size, level: entry.level,
    priceMinor: entry.priceMinor, priceId: entry.id, soldOn: today, memberId, coupleId,
    staffId: who.staffId, reason: null,
  });

  const purchaseId = randomUUID();
  const packageIds: string[] = [];
  for (const owner of [memberId, partnerId]) {
    const packageId = await insertSalePackage(tx, {
      org: who.org, branch: who.branch, staffId: who.staffId, memberId: owner, count: entry.size,
      expiresOn: body.expires_on ?? null, saleId, couplePurchaseId: purchaseId, reason: body.reason ?? 'package entry',
      operationId,
    });
    packageIds.push(packageId);
    await audit(tx, actor, {
      subjectId: packageId,
      action: 'package.create',
      before: null,
      after: {
        member_id: owner,
        kind: 'couples',
        couple_purchase_id: purchaseId,
        price_id: entry.id,
        price_minor: entry.priceMinor,
        size: entry.size,
        level: entry.level,
        sale_id: saleId,
        expires_on: body.expires_on ?? null,
      },
      reason: body.reason ?? null,
      operationId,
    });
  }
  // the first purchase marks the workout history as known; the update also moves both members' versions
  await tx.execute(sql`
    update app.member_records set workout_history_state = 'has_purchase'
    where id in (${memberId}::uuid, ${partnerId}::uuid)`);

  const first = await selectPackage(tx, packageIds[0]!);
  const second = await selectPackage(tx, packageIds[1]!);
  if (first === undefined || second === undefined) throw new DomainError('NOT_FOUND');
  return {
    packages: [toPackage(first, today), toPackage(second, today)],
    member: await loadMemberView(tx, actor, memberId, today),
  };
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
  requirePermission(actor.role, 'packages.extend_expiry');
  // A couples row extends together with its sibling (D218), live couple or not: look the sibling up before locking.
  const peek = await tx.execute<{ purchase: string | null; sibling_member: string | null }>(sql`
    select p.couple_purchase_id::text as purchase,
           (select s.member_id::text from app.workout_packages s
             where s.couple_purchase_id = p.couple_purchase_id and s.id <> p.id) as sibling_member
    from app.workout_packages p where p.id = ${packageId}::uuid and p.member_id = ${memberId}::uuid`);
  const purchase = peek[0]?.purchase ?? null;
  let ids: string[];
  if (purchase === null) {
    await lockMember(tx, memberId);
    ids = await lockPackages(tx, memberId);
  } else {
    if (peek[0]?.sibling_member == null) throw new DomainError('INTERNAL_ERROR');
    const pair: [string, string] = [memberId, peek[0].sibling_member];
    await lockMemberPair(tx, pair, true); // D500: the sibling's card may be hidden; its package row still moves with this one
    await shareCouples(tx, pair);
    ids = await lockPackagesOf(tx, pair);
  }
  if (!ids.includes(packageId)) throw new DomainError('NOT_FOUND');
  const current = await selectPackage(tx, packageId);
  if (current === undefined) throw new DomainError('NOT_FOUND');
  if (current.version !== body.expected_version) throw new DomainError('VERSION_CONFLICT');

  const before = current.expires_on === null ? null : Temporal.PlainDate.from(current.expires_on);
  const next = body.expires_on === null ? null : Temporal.PlainDate.from(body.expires_on);
  if (!isExpiryExtension(before, next)) throw new DomainError('EXPIRY_NOT_EXTENDED');
  // moving the expiry to a date that has already passed would extend nothing
  if (next !== null && Temporal.PlainDate.compare(next, today) < 0) throw new DomainError('PACKAGE_INVALID');

  const touched =
    purchase === null
      ? await tx.execute<{ id: string }>(sql`
          update app.workout_packages set expires_on = ${body.expires_on}::date where id = ${packageId}::uuid returning id::text as id`)
      : await tx.execute<{ id: string }>(sql`
          update app.workout_packages set expires_on = ${body.expires_on}::date
          where couple_purchase_id = ${purchase}::uuid returning id::text as id`);
  for (const t of touched) {
    await audit(tx, actor, {
      subjectId: t.id,
      action: 'package.extend_expiry',
      before: { expires_on: current.expires_on },
      after: { expires_on: body.expires_on },
      reason: body.reason,
      operationId,
    });
  }
  const row = await selectPackage(tx, packageId);
  if (row === undefined) throw new DomainError('NOT_FOUND');
  return toPackage(row, today);
}

// ------------------------------------------------------------------------------------------------------- reads

/** D500: a hidden client card is out of every staff read; its packages are frozen, not shown. */
export async function assertNotHidden(tx: Tx, memberId: string, code: 'NOT_FOUND' | 'COUPLE_REQUIRED' = 'NOT_FOUND'): Promise<void> {
  const rows = await tx.execute<{ hidden: boolean }>(
    sql`select hidden_at is not null as hidden from app.member_records where id = ${memberId}::uuid`,
  );
  if (rows[0]?.hidden === true) throw new DomainError(code);
}

/**
 * Who reads a member's packages and credits (D133): the member themself, the member's current trainer, consultants
 * and managers, and (plan 21, ruling 4) receptionists, who read counselling entries only (the row policies narrow them).
 * A trainer reads no counselling entries. A member the actor's row policies hide is NOT_FOUND; a visible one the actor
 * may not read about (a former trainer) is FORBIDDEN.
 */

async function assertMayRead(
  tx: Tx,
  actor: ActorContext,
  memberId: string,
): Promise<{ reader: 'staff' | 'member'; hideCounselling: boolean }> {
  const viewer = await loadViewer(tx, actor);
  if (viewer.role === 'member') {
    if (viewer.memberId !== memberId) throw new DomainError('NOT_FOUND');
    return { reader: 'member', hideCounselling: false };
  }
  if ((await loadMember(tx, memberId)) === undefined) throw new DomainError('NOT_FOUND');
  await assertNotHidden(tx, memberId);
  if (viewer.role === ROLE.trainer) {
    if (viewer.staffId !== null && (await currentTrainer(tx, memberId)) === viewer.staffId) {
      return { reader: 'staff', hideCounselling: true };
    }
    throw new DomainError('FORBIDDEN');
  }
  if (can(viewer.role, 'history.read_counts')) return { reader: 'staff', hideCounselling: false };
  throw new DomainError('FORBIDDEN');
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
  const { hideCounselling } = await assertMayRead(tx, actor, memberId);
  const rows = await tx.execute<PackageRow>(sql`
    select ${PACKAGE_COLUMNS} from app.workout_packages p
    where p.member_id = ${memberId}::uuid
      ${hideCounselling ? sql`and p.kind <> 'counselling'` : sql``}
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
  package_kind: string | null;
  couple_purchase_id: string | null;
  created_at: string;
};

/** A page of the member's credit ledger, newest first. A member sees neither the reason nor the actor. */
export async function listCredits(tx: Tx, actor: ActorContext, memberId: string, after: string[] | null, limit: number) {
  const { reader, hideCounselling } = await assertMayRead(tx, actor, memberId);
  const rows = await tx.execute<CreditRow>(sql`
    select l.id::text as id, l.package_id::text as package_id, l.appointment_id::text as appointment_id,
           l.entry_kind, l.delta::int as delta, l.reason, l.actor_staff_id::text as actor_staff_id, l.actor_role,
           pk.kind as package_kind, pk.couple_purchase_id::text as couple_purchase_id,
           to_char(l.created_at at time zone 'UTC', ${TS}) as created_at
    from app.credit_ledger l
    left join app.workout_packages pk on pk.id = l.package_id
    where l.member_id = ${memberId}::uuid
      ${
        hideCounselling
          ? sql`and not (coalesce(pk.kind = 'counselling', false)
                       or (l.package_id is null and exists (
                             select 1 from app.appointments a where a.id = l.appointment_id and a.kind = 'consultant_meeting')))`
          : sql``
      }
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
      package_kind: r.package_kind === null ? null : packageKindOf(r.package_kind),
      couple_purchase_id: r.couple_purchase_id,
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
