import { brandTokens, radius, space, tokens, type Brand, type ThemeName } from '@omni/client-core/theme';

// D143/D144: the CSS custom properties are the single bridge from @omni/client-core/theme to the style sheets.
// Yellow (--accent, under the golds brand) is a fill under --on-accent text, never text on a light surface.
export function themeVars(name: ThemeName, brand: Brand = 'golds'): Record<string, string> {
  const c = brandTokens[brand][name];
  const vars: Record<string, string> = {
    '--bg': c.bg,
    '--surface': c.surface,
    '--text': c.text,
    '--muted': c.muted,
    '--border': c.border,
    '--accent': c.accent,
    '--on-accent': c.onAccent,
    '--accent-soft': c.accentSoft,
    '--on-accent-soft': c.onAccentSoft,
    '--danger': c.danger,
    '--success': c.success,
    '--glass-tint': c.glassTint,
    '--glass-solid': c.glassSolid,
    '--shadow': c.shadow,
    '--highlight': c.highlight,
  };
  for (const [key, value] of Object.entries(c.palette)) vars[`--palette-${key}`] = value;
  // Charcoal comes from the dark theme's surface so the backdrop keeps its depth in both modes.
  vars['--charcoal'] = tokens.dark.surface;
  for (const [key, value] of Object.entries(space)) vars[`--space-${key}`] = `${value}px`;
  for (const [key, value] of Object.entries(radius)) vars[`--radius-${key}`] = `${value}px`;
  return vars;
}

export function applyThemeVars(el: HTMLElement, name: ThemeName, brand: Brand = 'golds'): void {
  for (const [key, value] of Object.entries(themeVars(name, brand))) el.style.setProperty(key, value);
}
