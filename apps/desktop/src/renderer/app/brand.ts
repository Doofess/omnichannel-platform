import type { Me } from '@omni/api-contract';
import { branchOptions } from '@omni/client-core/roles';
import type { Brand } from '@omni/client-core/theme';

// D371, D452, D459: a PC where someone with a role at the branch has signed in keeps the Gold's look on its sign-in
// pages; any other PC, including one where only people with no role there have signed in, shows GymBro.
export const BRAND_KEY = 'omni.desktop.brand';

export function rememberedBrand(): Brand {
  try {
    return window.localStorage.getItem(BRAND_KEY) === 'golds' ? 'golds' : 'gymbro';
  } catch {
    return 'gymbro';
  }
}

/**
 * Written once a signed-in person has a role at the branch (D459) and never removed, also when every remembered
 * person is forgotten.
 */
export function rememberBrand(): void {
  try {
    window.localStorage.setItem(BRAND_KEY, 'golds');
  } catch {
    // Storage may be blocked or full: the next start shows the GymBro look, nothing else breaks.
  }
}

/**
 * The look on show (D459, as the phone's brandFor): Gold's exactly when the signed-in person holds a role at any listed
 * branch (D452, D459), GymBro when they hold none. With no `me` (signed out, or while it loads after a sign-in) the PC keeps its
 * remembered look, so a PC that knows Gold's does not flash GymBro on every sign-in.
 */
export function brandOf(s: { me: Me | null | undefined; pilotBranchId: string }): Brand {
  if (s.me) return branchOptions(s.me, { staffOnly: false }).length > 0 ? 'golds' : 'gymbro';
  return rememberedBrand();
}
