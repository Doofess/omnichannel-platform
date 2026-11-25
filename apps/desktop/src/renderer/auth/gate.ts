import type { Me } from '@omni/api-contract';
import { branchEntry, branchOptions, rolesAt } from '@omni/client-core/roles';

export type DesktopRoute = 'sign-in' | 'loading' | 'pending' | 'staff-only' | 'set-pin' | 'choose-branch' | 'details' | 'app';

/**
 * Which screen the signed-in or signed-out window shows. A session on Windows exists only after a WhatsApp code,
 * reception or the person's PIN (D376-D379), so the gate no longer asks for a code of its own. Pending and staff-only
 * show no data. A missing PIN (`Me.pin_set` absent counts as missing) or a forgotten one (`pinReset`) comes before the
 * branch chooser and the details form, so the 10-minute set-PIN window is not spent on either.
 *
 * Windows lists staff branches only. With none usable the person is `staff-only` (a role at the build's branch) or
 * `pending`. A chosen branch that is not usable (any more) counts as none chosen. With none chosen the chooser shows
 * when `asked` (the Settings row, or the branch in use ended) or when every sign-in would choose (two or more usable branches, `fresh`); with one
 * usable branch the screen stays `loading` while the automatic choice runs.
 */
export function desktopRoute(s: {
  session: boolean;
  me: Me | undefined;
  pinReset: boolean;
  pilotBranchId: string;
  branchId: string | null;
  lastBranchId: string | null;
  asked: boolean;
}): DesktopRoute {
  if (!s.session) return 'sign-in';
  const me = s.me;
  if (!me) return 'loading';
  const options = branchOptions(me, { staffOnly: true });
  const entry = branchEntry(options, { lastBranchId: s.lastBranchId, fallbackBranchId: s.pilotBranchId, fresh: true });
  if (entry.kind === 'none') return rolesAt(me, s.pilotBranchId).length > 0 ? 'staff-only' : 'pending';
  if (me.pin_set !== true || s.pinReset) return 'set-pin';
  const chosen = s.branchId !== null && options.some((o) => o.branchId === s.branchId && o.state === 'usable');
  if (!chosen) return s.asked || entry.kind === 'choose' ? 'choose-branch' : 'loading';
  if (s.asked) return 'choose-branch';
  if (me.profile_completion_required) return 'details';
  return 'app';
}

/**
 * The branch to enter without asking (the person has exactly one usable staff branch), or null. The root calls the
 * bridge's `branch.choose` for it while the route is `loading`.
 */
export function automaticBranch(s: { me: Me | undefined; pilotBranchId: string; lastBranchId: string | null }): string | null {
  if (!s.me) return null;
  const entry = branchEntry(branchOptions(s.me, { staffOnly: true }), { lastBranchId: s.lastBranchId, fallbackBranchId: s.pilotBranchId, fresh: true });
  return entry.kind === 'enter' ? entry.branchId : null;
}
