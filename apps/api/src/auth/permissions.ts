import { DomainError, ROLE, STAFF_ROLES, can, isManagerFamily, type ErrorCode, type Permission, type StaffRole } from '@omni/booking-domain';
import type { ActingRole } from '../db/client.js';

/**
 * Refuses unless the acting role holds the permission (spec 3 of the roles design). The check runs before any write, so
 * the database policy that backs it never has to be the thing that answers.
 */
export function requirePermission(role: ActingRole, permission: Permission, code: ErrorCode = 'FORBIDDEN'): void {
  if (!hasPermission(role, permission)) throw new DomainError(code);
}

/** True when the acting role holds the permission. The `account` pseudo-role holds none. */
export function hasPermission(role: ActingRole, permission: Permission): boolean {
  return role !== 'account' && can(role, permission);
}

/**
 * May this acting role manage staff cards (hide or show them, edit another person's, upload their pictures)? One helper
 * for every card call site (plan 37b, ruling 1; D335). `member`, `account` and any other non-staff value answer false.
 */
export function mayManageCards(role: string): boolean {
  return (STAFF_ROLES as readonly string[]).includes(role) && can(role as StaffRole, 'cards.manage');
}

/**
 * Who sees a member's workout credit (personal and couples): the consultant and the manager family. Not the receptionist
 * (D133), although `history.read_counts` lists her, and a trainer only for their own trainee (relational, the caller's).
 */
export function seesWorkoutCredit(role: ActingRole): boolean {
  return role === ROLE.consultant || isManagerFamily(role);
}

/** Who sees a member's counselling credit (plan 21, ruling 4): `history.read_counts` without the trainer. */
export function seesCounsellingCredit(role: ActingRole): boolean {
  return role !== ROLE.trainer && hasPermission(role, 'history.read_counts');
}

/**
 * Who assigns or lists a member's consultant (plan 21): the consultant, and whoever manages consultant meetings
 * (the receptionist and the manager family). The consultant_assignments policies name the same set.
 */
export function mayHandleConsultants(role: ActingRole): boolean {
  return role === ROLE.consultant || hasPermission(role, 'appointments.manage_consultant_meetings');
}

/**
 * Returning a workout's credit when it is cancelled (the no-charge cancel, D291, D311): the deciders only. A requester
 * (trainer, consultant, vice or fitness manager) cancels keeping the credit and files a request instead.
 */
export function mayReturnWorkoutCredit(role: ActingRole): boolean {
  return hasPermission(role, 'credits.cancel_no_charge');
}
