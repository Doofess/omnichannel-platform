import type { ActingRole } from '@omni/api-client';
import type { Me } from '@omni/api-contract';

export type Route = '/sign-in' | '/form-of-address' | '/phone' | '/desk-pending' | '/pending' | '/home';

const STAFF_ORDER = ['manager', 'receptionist', 'consultant', 'trainer'] as const;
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

/** manager, receptionist, consultant, trainer, otherwise member. */
export function defaultRole(roles: readonly ActingRole[]): ActingRole | null {
  return STAFF_ORDER.find((r) => roles.includes(r)) ?? (roles.includes('member') ? 'member' : null);
}

/** The stored choice when it is still held, otherwise the default. */
export function resolveActingRole(roles: readonly ActingRole[], stored: ActingRole | null): ActingRole | null {
  return stored && roles.includes(stored) ? stored : defaultRole(roles);
}

export function nextRoute(s: {
  session: boolean;
  me: Me | undefined;
  pilotBranchId: string;
  actingRole: ActingRole | null;
}): Route | 'loading' {
  if (!s.session) return '/sign-in';
  const me = s.me;
  if (!me) return 'loading';
  if (me.phone_verification_required) return me.desk_verification?.state === 'open' ? '/desk-pending' : '/phone';
  if (me.profile_completion_required) return '/form-of-address';
  const roles = rolesAt(me, s.pilotBranchId);
  if (roles.length === 0) return '/pending';
  return '/home';
}

const GATE_ROUTES: readonly string[] = ['/', '/sign-in', '/form-of-address', '/phone', '/desk-pending', '/pending'];

/**
 * Whether the app at `pathname` must be sent to the gate target. Gate screens and the entry route always follow
 * the target, except the public branch page. Once the target is `/home`, any other path (tabs, inbox items) is left alone.
 */
export function shouldRedirect(pathname: string, target: Route): boolean {
  // The branch page is public: it opens before sign-in and stays open for a signed-in user (plan 17, ruling 3).
  if (pathname === '/branch-public') return false;
  if (pathname === target) return false;
  if (target === '/home') return GATE_ROUTES.includes(pathname);
  return true;
}
