import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Temporal } from 'temporal-polyfill';

// The acknowledgment a staff member gives for "this member already has an appointment at that time" (X10). It is a
// stateless HMAC over everything the acknowledgment is about, so a change in any of it (another conflict, a conflict
// that changed version, another range, member, provider or appointment) makes the old token useless. Booking and
// moving share it: a move passes the id of the appointment being moved.

export type OverlapScope = {
  branchId: string;
  memberId: string;
  /** The second member of a couples session (its `memberId` is then the first member); omitted for other bookings. */
  partnerId?: string | null;
  providerStaffId: string;
  startsAt: Temporal.Instant;
  endsAt: Temporal.Instant;
  /** The conflicting appointments with the version they had when the staff member was shown them. */
  conflicts: readonly { id: string; version: number }[];
  /** The appointment being moved; null when creating. */
  appointmentId: string | null;
};

function canonical(scope: OverlapScope): string {
  const pairs = scope.conflicts.map((c) => `${c.id}:${c.version}`).sort();
  return JSON.stringify([
    'overlap.v1',
    scope.branchId,
    scope.memberId,
    scope.providerStaffId,
    scope.startsAt.toString(),
    scope.endsAt.toString(),
    scope.appointmentId,
    pairs,
    // appended only for a couples session, so the token of every other booking stays what it was
    ...(scope.partnerId === undefined || scope.partnerId === null ? [] : [scope.partnerId]),
  ]);
}

/** base64url HMAC-SHA256 (43 characters) of the scope. */
export function overlapToken(key: string, scope: OverlapScope): string {
  return createHmac('sha256', key).update(canonical(scope)).digest('base64url');
}

/** True when `presented` is the token of this exact scope (constant-time compare). */
export function overlapTokenMatches(key: string, scope: OverlapScope, presented: string | undefined): boolean {
  if (presented === undefined) return false;
  const expected = Buffer.from(overlapToken(key, scope));
  const given = Buffer.from(presented);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
