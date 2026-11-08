import type { Me } from '@omni/api-contract';
import { rolesAt } from '@omni/client-core/roles';
import { isStaff } from '@omni/client-core/staff';

export type DesktopRoute = 'sign-in' | 'loading' | 'pending' | 'staff-only' | 'set-pin' | 'form-of-address' | 'app';

/**
 * Which screen the signed-in or signed-out window shows. A session on Windows exists only after a WhatsApp code,
 * reception or the person's PIN (D376-D379), so the gate no longer asks for a code of its own. Pending and staff-only
 * show no data. A missing PIN (`Me.pin_set` absent counts as missing) or a forgotten one (`pinReset`) comes before the
 * form of address, so the 10-minute set-PIN window is not spent on it.
 */
export function desktopRoute(s: { session: boolean; me: Me | undefined; pinReset: boolean; pilotBranchId: string }): DesktopRoute {
  if (!s.session) return 'sign-in';
  const me = s.me;
  if (!me) return 'loading';
  const roles = rolesAt(me, s.pilotBranchId);
  if (roles.length === 0) return 'pending';
  if (!roles.some((r) => isStaff(r))) return 'staff-only';
  if (me.pin_set !== true || s.pinReset) return 'set-pin';
  if (me.profile_completion_required) return 'form-of-address';
  return 'app';
}
