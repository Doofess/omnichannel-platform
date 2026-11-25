import type { Me } from '@omni/api-contract';
import { isManagerFamily, mayGrant, ROLE_RANK, STAFF_ROLES, type StaffRole } from '@omni/booking-domain';
import { STAFF_ORDER } from './roles.js';

// Staff gates and the staff administration rules (plan 36; D325, D332-D335). Every gate is a pure function of the
// acting role's permission list from /me, except the relational rulings in the plan. Android ports these case for case
// in staff/StaffRules.kt.

export type StaffPowers = {
  manageWorkouts: boolean;
  manageConsultantMeetings: boolean;
  /** Consultant meetings only: manage_consultant_meetings without manage_workouts (the receptionist). */
  meetingsOnly: boolean;
  seesAllProviders: boolean;
  correctAfterStart: boolean;
  editBranchInfo: boolean;
  deskVerify: boolean;
  reassignsTrainer: boolean;
  /** Mirrors mayHandleConsultants on the server: the consultant role or manage_consultant_meetings. */
  handlesConsultants: boolean;
  sellsPersonal: boolean;
  sellsCounselling: boolean;
  extendsExpiry: boolean;
  setsActivity: boolean;
  editsClientNumber: boolean;
  /** Edit a member's Hebrew and English names (`members.edit_names`, L16). */
  editsNames: boolean;
  /** Register a member's phone (`members.register`, D466): receptionists and the manager family except the fitness manager. */
  registersMembers: boolean;
  managesStanding: boolean;
  managesAvailability: boolean;
  staffAdmin: boolean;
  grantBranchManager: boolean;
  /** staff.sessions_revoke: signs a staff member out of the branch on all devices (D384). */
  revokesStaffSessions: boolean;
  approvesImport: boolean;
  /** tours.read: sees the branch's tours (D380). */
  seesTours: boolean;
  /** tours.manage_own: books and changes only the tours they give. */
  booksOwnTours: boolean;
  /** tours.manage: books for any receptionist of the branch and may change the giver. */
  booksAnyTour: boolean;
};

export function staffPowers(permissions: readonly string[] | undefined, role: string | null | undefined): StaffPowers {
  const has = (p: string): boolean => permissions?.includes(p) ?? false;
  const manageWorkouts = has('appointments.manage_workouts');
  const manageConsultantMeetings = has('appointments.manage_consultant_meetings');
  return {
    manageWorkouts,
    manageConsultantMeetings,
    meetingsOnly: manageConsultantMeetings && !manageWorkouts,
    seesAllProviders: manageWorkouts || manageConsultantMeetings,
    correctAfterStart: has('appointments.correct_after_start'),
    editBranchInfo: has('branch.hours_and_info'),
    deskVerify: has('members.desk_verify'),
    reassignsTrainer: has('members.reassign_trainer'),
    handlesConsultants: (permissions !== undefined && role === 'consultant') || manageConsultantMeetings,
    sellsPersonal: has('packages.sell'),
    sellsCounselling: has('packages.sell_counselling'),
    extendsExpiry: has('packages.extend_expiry'),
    setsActivity: has('members.activity'),
    editsClientNumber: has('members.edit_client_number'),
    editsNames: has('members.edit_names'),
    registersMembers: has('members.register'),
    managesStanding: has('standing.manage_any'),
    managesAvailability: has('availability.manage_any'),
    staffAdmin: has('staff.admin'),
    grantBranchManager: has('staff.grant_branch_manager'),
    revokesStaffSessions: has('staff.sessions_revoke'),
    approvesImport: has('import.approve'),
    seesTours: has('tours.read'),
    booksOwnTours: has('tours.manage_own'),
    booksAnyTour: has('tours.manage'),
  };
}

export function isStaff(role: string | null | undefined): boolean {
  return role != null && role !== 'member';
}

export function mayHandoff(role: string | null | undefined, p: StaffPowers): boolean {
  return role === 'trainer' || p.manageWorkouts;
}

export function mayStandSeries(
  p: StaffPowers,
  role: string | null | undefined,
  ownStaffId: string | undefined,
  trainerId: string | null,
): boolean {
  return trainerId !== null && (p.managesStanding || (role === 'trainer' && ownStaffId === trainerId));
}

/** Whether any branch of the account lists a manager-family role (the PC-wide idle sign-out setting, ruling 1). */
export function holdsManagerFamily(me: Me): boolean {
  return me.branches.some((b) => b.staff_phone_ok !== false && b.staff_roles.some((r) => isManagerFamily(r)));
}

const KNOWN: readonly string[] = STAFF_ROLES;

/** The roles `acting` may grant (D297), in STAFF_ORDER. */
export function grantableRoles(acting: string): StaffRole[] {
  if (!KNOWN.includes(acting)) return [];
  return STAFF_ORDER.filter((r) => mayGrant(acting as StaffRole, r));
}

/** Whether the server's deactivate accepts the row: it needs mayGrant for every live role (an unknown name never passes). */
export function mayRemove(roles: readonly string[], acting: string): boolean {
  const ok = grantableRoles(acting) as readonly string[];
  return roles.every((r) => ok.includes(r));
}

/** Whether any known role in `roles` ranks above the acting role (the server's staff_outranks_actor). */
export function outranks(roles: readonly string[], acting: string): boolean {
  const own = (ROLE_RANK as Record<string, number>)[acting] ?? 0;
  return roles.some((r) => KNOWN.includes(r) && (ROLE_RANK as Record<string, number>)[r]! > own);
}

export function sortRoles(roles: readonly string[]): string[] {
  const idx = (r: string): number => {
    const i = (STAFF_ORDER as readonly string[]).indexOf(r);
    return i < 0 ? STAFF_ORDER.length : i;
  };
  return [...roles].sort((a, b) => idx(a) - idx(b));
}

export function roleDiff(before: readonly string[], after: readonly string[]): { add: StaffRole[]; remove: StaffRole[] } {
  const known = (r: string): boolean => KNOWN.includes(r);
  return {
    add: sortRoles(after.filter((r) => known(r) && !before.includes(r))) as StaffRole[],
    remove: sortRoles(before.filter((r) => known(r) && !after.includes(r))) as StaffRole[],
  };
}
