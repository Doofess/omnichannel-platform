/** Staff roles and the permission map (D288-D290, D297, D304). The matrix is spec section 3 of the roles design. */

export const STAFF_ROLES = [
  'trainer',
  'consultant',
  'receptionist',
  'manager',
  'vice_manager',
  'fitness_manager',
  'area_manager',
  'chain_admin',
] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

/** Role values as constants, so callers do not write string literals. */
export const ROLE = {
  trainer: 'trainer',
  consultant: 'consultant',
  receptionist: 'receptionist',
  manager: 'manager',
  vice_manager: 'vice_manager',
  fitness_manager: 'fitness_manager',
  area_manager: 'area_manager',
  chain_admin: 'chain_admin',
  member: 'member',
} as const satisfies Record<StaffRole | 'member', StaffRole | 'member'>;

/** `manager` is the branch manager (stored value unchanged). */
export const MANAGER_FAMILY: readonly StaffRole[] = [
  'manager',
  'vice_manager',
  'fitness_manager',
  'area_manager',
  'chain_admin',
];

export function isManagerFamily(role: string): boolean {
  return (MANAGER_FAMILY as readonly string[]).includes(role);
}

const T: StaffRole = 'trainer';
const C: StaffRole = 'consultant';
const R: StaffRole = 'receptionist';
const M: StaffRole = 'manager';
const V: StaffRole = 'vice_manager';
const F: StaffRole = 'fitness_manager';
const A: StaffRole = 'area_manager';
const X: StaffRole = 'chain_admin';

const FAMILY = [M, V, F, A, X] as const;
const FAMILY_NO_FITNESS = [M, V, A, X] as const;

/**
 * Permission -> roles holding it. Relational rows (a trainer's own trainees' sessions, a consultant's booking of
 * workouts and own meetings) are not entries here; entitled() in permissions.ts keeps those branches.
 */
const GRANTS = {
  'appointments.manage_workouts': FAMILY,
  'appointments.manage_consultant_meetings': [R, ...FAMILY],
  'appointments.correct_after_start': FAMILY,
  'credits.cancel_no_charge': [M, A, X],
  'credits.request_no_charge': [T, C, V, F],
  'credits.grant_free_workout': FAMILY,
  'credits.request_free_workout': [T, C, R],
  'requests.decide_free_workout': FAMILY,
  'requests.decide_no_charge': [M, A, X],
  'packages.sell': [C, ...FAMILY],
  'packages.sell_counselling': [C, R, ...FAMILY],
  'packages.extend_expiry': FAMILY,
  'price_list.read': [C, R, ...FAMILY],
  'price_list.edit': [X],
  'history.read_amounts': [C, R, ...FAMILY],
  // The trainer's "own trainees" limit is relational and comes with plan 31.
  'history.read_counts': [T, C, R, ...FAMILY],
  'reports.branch_totals': FAMILY,
  // D466: registering a client is for receptionists and the manager family without the fitness manager.
  'members.register': [R, ...FAMILY_NO_FITNESS],
  // D442: every staff role may edit a member's two names and, with D467, gender and birth date (a trainer only for their own
  // trainees); this is wider than members.register since D466.
  'members.edit_names': STAFF_ROLES,
  'members.edit_client_number': FAMILY_NO_FITNESS,
  'members.reassign_trainer': [C, ...FAMILY],
  'members.couples': [C, ...FAMILY],
  'members.activity': FAMILY_NO_FITNESS,
  'members.admission': FAMILY_NO_FITNESS,
  'members.desk_verify': [R, ...FAMILY_NO_FITNESS],
  'members.sessions_revoke': FAMILY_NO_FITNESS, // D384: the fitness manager is left out, as for members.admission
  'availability.manage_any': FAMILY,
  'standing.manage_any': FAMILY,
  'branch.hours_and_info': FAMILY_NO_FITNESS,
  'cards.manage': FAMILY,
  'catalog.manage': FAMILY_NO_FITNESS,
  'import.approve': FAMILY_NO_FITNESS,
  'staff.admin': FAMILY_NO_FITNESS,
  // D499: switching a staff member's access to the branch off and on; the vice and the fitness manager are left out.
  'staff.access': [M, A, X],
  'staff.grant_branch_manager': [A, X],
  'staff.sessions_revoke': FAMILY_NO_FITNESS,
  'accounts.recover': FAMILY_NO_FITNESS, // D097 as revised: the fitness manager is left out, as for members.admission
  'tours.read': [R, ...FAMILY],
  'tours.manage_own': [R],
  'tours.manage': FAMILY_NO_FITNESS,
} as const satisfies Record<string, readonly StaffRole[]>;

export type Permission = keyof typeof GRANTS;

export const PERMISSIONS = Object.keys(GRANTS) as readonly Permission[];

export const ROLE_PERMISSIONS: Readonly<Record<StaffRole, readonly Permission[]>> = Object.fromEntries(
  STAFF_ROLES.map((role) => [
    role,
    PERMISSIONS.filter((p) => (GRANTS[p] as readonly StaffRole[]).includes(role)),
  ]),
) as unknown as Record<StaffRole, readonly Permission[]>;

/** `member` is never granted a staff permission. */
export function can(role: StaffRole | 'member', p: Permission): boolean {
  return role !== 'member' && ROLE_PERMISSIONS[role].includes(p);
}

export const ROLE_RANK: Readonly<Record<StaffRole, number>> = {
  chain_admin: 5,
  area_manager: 4,
  manager: 3,
  vice_manager: 2,
  fitness_manager: 1,
  trainer: 1,
  consultant: 1,
  receptionist: 1,
};

/**
 * D297: may `granter` grant `role`? Area manager and chain admin are operator-only. A branch manager needs
 * staff.grant_branch_manager. Every other role needs staff.admin and a rank not above the granter's.
 */
export function mayGrant(granter: StaffRole, role: StaffRole): boolean {
  if (role === 'area_manager' || role === 'chain_admin') return false;
  if (role === 'manager') return can(granter, 'staff.grant_branch_manager');
  return can(granter, 'staff.admin') && ROLE_RANK[role] <= ROLE_RANK[granter];
}
