import type { ActingRole } from '@omni/api-client';
import type { Me } from '@omni/api-contract';

export const STAFF_ORDER = ['chain_admin', 'area_manager', 'manager', 'vice_manager', 'fitness_manager', 'receptionist', 'consultant', 'trainer'] as const;
const KNOWN_STAFF: readonly string[] = STAFF_ORDER;

/** The roles this account holds at one branch: `member` when admitted, then each known staff role. */
export function rolesAt(me: Me, branchId: string): ActingRole[] {
  const branch = me.branches.find((b) => b.branch_id === branchId);
  if (!branch) return [];
  const roles: ActingRole[] = [];
  // The admission enum is open: any value other than `admitted` is not admitted.
  if (branch.admission === 'admitted') roles.push('member');
  for (const r of branch.staff_roles) if (KNOWN_STAFF.includes(r)) roles.push(r as ActingRole);
  return roles;
}

/** The highest held staff role (STAFF_ORDER), otherwise member. */
export function defaultRole(roles: readonly ActingRole[]): ActingRole | null {
  return STAFF_ORDER.find((r) => roles.includes(r)) ?? (roles.includes('member') ? 'member' : null);
}

/** The stored choice when it is still held, otherwise the default. */
export function resolveActingRole(roles: readonly ActingRole[], stored: ActingRole | null): ActingRole | null {
  return stored && roles.includes(stored) ? stored : defaultRole(roles);
}
