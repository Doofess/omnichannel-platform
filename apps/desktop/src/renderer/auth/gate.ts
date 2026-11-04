import type { Me } from '@omni/api-contract';
import { rolesAt } from '@omni/client-core/roles';
import { isStaff } from '@omni/client-core/staff';

export type DesktopRoute =
  | 'sign-in'
  | 'loading'
  | 'code'
  | 'phone'
  | 'desk-pending'
  | 'form-of-address'
  | 'pending'
  | 'staff-only'
  | 'app';

/**
 * Which screen the signed-in or signed-out window shows. Plan 23 ruling 1: nothing but the sign-in, loading and
 * verification screens appears before the desktop code is done, so the order below is the whole security story.
 * `desktopCodeDone` is true after the desktop code, after a quick sign-in, or after the phone step in this session.
 */
export function desktopRoute(s: {
  session: boolean;
  me: Me | undefined;
  desktopCodeDone: boolean;
  pilotBranchId: string;
}): DesktopRoute {
  if (!s.session) return 'sign-in';
  const me = s.me;
  if (!me) return 'loading';
  if (me.phone_verification_required) return me.desk_verification?.state === 'open' ? 'desk-pending' : 'phone';
  // Pending and staff-only come before the code: the code screen sends a paid WhatsApp code on mount, and these
  // two screens show no data, so ruling 1 still holds.
  const roles = rolesAt(me, s.pilotBranchId);
  if (roles.length === 0) return 'pending';
  if (!roles.some((r) => isStaff(r))) return 'staff-only';
  if (!s.desktopCodeDone) return 'code';
  if (me.profile_completion_required) return 'form-of-address';
  return 'app';
}
