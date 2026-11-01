import type { ActingRole } from '@omni/api-client';
import { rolesAt } from '@omni/client-core/roles';
import type { Me } from '@omni/api-contract';

export type Route = '/sign-in' | '/form-of-address' | '/phone' | '/desk-pending' | '/pending' | '/home';

export { STAFF_ORDER, rolesAt, defaultRole, resolveActingRole } from '@omni/client-core/roles';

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
