import type { Brand } from '@omni/client-core/theme';

// D371, D452: a PC that has seen a sign-in keeps the Gold's look on its sign-in pages; a PC that never has shows GymBro.
export const BRAND_KEY = 'omni.desktop.brand';

export function rememberedBrand(): Brand {
  try {
    return window.localStorage.getItem(BRAND_KEY) === 'golds' ? 'golds' : 'gymbro';
  } catch {
    return 'gymbro';
  }
}

/** Written when any sign-in completes and never removed, also when every remembered person is forgotten. */
export function rememberBrand(): void {
  try {
    window.localStorage.setItem(BRAND_KEY, 'golds');
  } catch {
    // Storage may be blocked or full: the next start shows the GymBro look, nothing else breaks.
  }
}

export function brandOf(signedIn: boolean): Brand {
  return signedIn ? 'golds' : rememberedBrand();
}
