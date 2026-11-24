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
  // A staff phone that does not match (`staff_phone_ok === false`; absent reads as ok) drops the staff roles, not `member`.
  if (branch.staff_phone_ok !== false) for (const r of branch.staff_roles) if (KNOWN_STAFF.includes(r)) roles.push(r as ActingRole);
  return roles;
}

export type BranchOptionState = 'usable' | 'signed_out' | 'access_off';
export interface BranchOption {
  branchId: string;
  nameHe: string | null;
  nameEn: string | null;
  roles: ActingRole[];
  state: BranchOptionState;
}

const STATE_RANK: Record<BranchOptionState, number> = { usable: 0, signed_out: 1, access_off: 2 };

/**
 * The branches the chooser offers. Roles are `rolesAt`, minus the staff roles where the staff phone does not match
 * (`staff_phone_ok === false`; absent reads as ok) and minus `member` when `staffOnly`. With roles left the row is
 * `signed_out` or `usable`; with none left it is `access_off` when staff access is off, otherwise not listed. Order:
 * usable, signed out, access off, each group in the order of `me.branches`.
 */
export function branchOptions(me: Me, opts: { staffOnly: boolean }): BranchOption[] {
  const rows: BranchOption[] = [];
  for (const b of me.branches) {
    let roles = rolesAt(me, b.branch_id);
    if (opts.staffOnly) roles = roles.filter((r) => r !== 'member');
    let state: BranchOptionState;
    if (roles.length > 0) state = b.signed_out === true ? 'signed_out' : 'usable';
    else if (b.staff_access_off === true) state = 'access_off';
    else continue;
    rows.push({ branchId: b.branch_id, nameHe: b.branch_name_he ?? null, nameEn: b.branch_name_en ?? null, roles, state });
  }
  // Array.prototype.sort is stable, so each group keeps the order of me.branches.
  return rows.sort((x, y) => STATE_RANK[x.state] - STATE_RANK[y.state]);
}

export type BranchEntry = { kind: 'enter'; branchId: string } | { kind: 'choose'; preselect: string | null } | { kind: 'none' };

/**
 * Where a sign-in or cold start goes, from the chooser's options. Only `usable` rows count. None: `none`. One: enter it.
 * Two or more: enter the last-used branch when this is not a fresh sign-in and it is usable; otherwise choose, with the
 * last-used branch preselected if usable, else the build's branch if usable, else the first usable one.
 */
export function branchEntry(
  options: readonly BranchOption[],
  s: { lastBranchId: string | null; fallbackBranchId: string; fresh: boolean },
): BranchEntry {
  const usable = options.filter((o) => o.state === 'usable').map((o) => o.branchId);
  if (usable.length === 0) return { kind: 'none' };
  if (usable.length === 1) return { kind: 'enter', branchId: usable[0]! };
  const last = s.lastBranchId !== null && usable.includes(s.lastBranchId) ? s.lastBranchId : null;
  if (!s.fresh && last !== null) return { kind: 'enter', branchId: last };
  return { kind: 'choose', preselect: last ?? (usable.includes(s.fallbackBranchId) ? s.fallbackBranchId : usable[0]!) };
}

/** The Settings "Switch branch" row shows when two or more branches are listed, in any state. */
export function showsSwitchRow(options: readonly BranchOption[]): boolean {
  return options.length >= 2;
}

/** The highest held staff role (STAFF_ORDER), otherwise member. */
export function defaultRole(roles: readonly ActingRole[]): ActingRole | null {
  return STAFF_ORDER.find((r) => roles.includes(r)) ?? (roles.includes('member') ? 'member' : null);
}

/** The stored choice when it is still held, otherwise the default. */
export function resolveActingRole(roles: readonly ActingRole[], stored: ActingRole | null): ActingRole | null {
  return stored && roles.includes(stored) ? stored : defaultRole(roles);
}
