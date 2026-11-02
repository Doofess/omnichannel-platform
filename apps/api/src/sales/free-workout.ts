import { randomUUID } from 'node:crypto';
import type { CreatePackageResult, FreeWorkoutBody } from '@omni/api-contract';
import { DomainError } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import { requirePermission } from '../auth/permissions.js';
import { loadViewer } from '../booking/load.js';
import type { ActorContext, Tx } from '../db/client.js';
import {
  audit,
  insertSalePackage,
  lockCouplePair,
  lockMember,
  lockPackages,
  selectPackage,
  toPackage,
} from '../members/packages.js';
import { loadMemberView } from '../members/project.js';
import { insertSale } from './sales.js';

// Free workouts (plan 31, Task 5; D303, D308, D309). A free workout is a sale row (source 'free_workout', size 1, no
// level, price 0, no price entry, the reason and the giver) and one workout package per beneficiary: the member alone,
// or both partners of a live couple with one couples workout each. No trainer is assigned (D308), the optional expiry
// is the giver's (D309), and the workout history state does not change: a free workout is not a purchase.

/**
 * Gives a free workout to a member (credits.grant_free_workout). Order: permission, then everything in
 * `applyFreeWorkout`: an expiry before today's Asia/Jerusalem date (PACKAGE_INVALID), the member lock, for couples the
 * live link (COUPLE_REQUIRED, checked first because the partner's id is needed to take both locks in order) and the
 * caller's member version (VERSION_CONFLICT).
 */
export async function grantFreeWorkout(
  tx: Tx,
  actor: ActorContext,
  memberId: string,
  body: FreeWorkoutBody,
  operationId: string,
  today: Temporal.PlainDate,
): Promise<CreatePackageResult> {
  if (actor.orgId === undefined || actor.branchId === undefined) throw new DomainError('FORBIDDEN');
  requirePermission(actor.role, 'credits.grant_free_workout');
  return applyFreeWorkout(
    tx,
    actor,
    memberId,
    { kind: body.kind, reason: body.reason, ...(body.expires_on === undefined ? {} : { expires_on: body.expires_on }) },
    operationId,
    today,
    body.expected_member_version,
  );
}

/**
 * The locked grant, shared by the direct grant and by an approved free-workout request (plan 32, D303). It checks no
 * permission: the caller has. The sale is sold by the acting staff member. With `expectedMemberVersion` the member's
 * version must match (the direct grant); without it (an approval) the member's current version is taken as it stands
 * under the lock.
 */
export async function applyFreeWorkout(
  tx: Tx,
  actor: ActorContext,
  memberId: string,
  body: { kind: 'personal' | 'couples'; reason: string; expires_on?: string },
  operationId: string,
  today: Temporal.PlainDate,
  expectedMemberVersion?: number,
): Promise<CreatePackageResult> {
  const org = actor.orgId;
  const branch = actor.branchId;
  if (org === undefined || branch === undefined) throw new DomainError('FORBIDDEN');
  // the expiry date itself still counts, so only an earlier date is refused
  if (body.expires_on !== undefined && Temporal.PlainDate.compare(Temporal.PlainDate.from(body.expires_on), today) < 0) {
    throw new DomainError('PACKAGE_INVALID');
  }
  const viewer = await loadViewer(tx, actor);
  if (viewer.staffId === null) throw new DomainError('STAFF_GRANT_REQUIRED');
  const staffId = viewer.staffId;
  const expiresOn = body.expires_on ?? null;

  const owners: string[] = [memberId];
  let coupleId: string | null = null;
  if (body.kind === 'couples') {
    const pair = await lockCouplePair(tx, memberId, expectedMemberVersion);
    owners.push(pair.partnerId);
    coupleId = pair.coupleId;
  } else {
    const version = await lockMember(tx, memberId);
    if (expectedMemberVersion !== undefined && version !== expectedMemberVersion) throw new DomainError('VERSION_CONFLICT');
    await lockPackages(tx, memberId);
  }

  // the sale row first, then the package(s) with its id; the deferred check_sale_packages trigger validates at commit
  const saleId = await insertSale(tx, {
    org, branch, source: 'free_workout', kind: body.kind, size: 1, level: null, priceMinor: 0, priceId: null, soldOn: today,
    memberId, coupleId, staffId, reason: body.reason,
  });
  const purchaseId = body.kind === 'couples' ? randomUUID() : null;
  const packageIds: string[] = [];
  for (const owner of owners) {
    const packageId = await insertSalePackage(tx, {
      org, branch, staffId, memberId: owner, count: 1, expiresOn, saleId, couplePurchaseId: purchaseId,
      reason: body.reason, operationId,
    });
    packageIds.push(packageId);
    await audit(tx, actor, {
      subjectId: packageId,
      action: 'package.free_workout',
      before: null,
      after: {
        member_id: owner,
        kind: body.kind,
        couple_purchase_id: purchaseId,
        sale_id: saleId,
        reason: body.reason,
        expires_on: expiresOn,
      },
      reason: body.reason,
      operationId,
    });
  }
  // member_records_touch_version bumps the version on any update, so a retry with the old version is refused; the
  // workout history state stays as it was
  await tx.execute(sql`update app.member_records set updated_at = now() where id in (${sql.join(owners.map((id) => sql`${id}::uuid`), sql`, `)})`);

  const first = await selectPackage(tx, packageIds[0]!);
  const second = packageIds[1] === undefined ? undefined : await selectPackage(tx, packageIds[1]);
  if (first === undefined) throw new DomainError('NOT_FOUND');
  const member = await loadMemberView(tx, actor, memberId, today);
  if (body.kind === 'personal') return { package: toPackage(first, today), member };
  if (second === undefined) throw new DomainError('NOT_FOUND');
  return { packages: [toPackage(first, today), toPackage(second, today)], member };
}
