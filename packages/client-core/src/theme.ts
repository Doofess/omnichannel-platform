import type { ColourKey } from '@omni/booking-domain';

export type ThemeName = 'light' | 'dark';

export type ThemeColors = {
  bg: string;
  surface: string;
  text: string;
  muted: string;
  border: string;
  accent: string;
  onAccent: string;
  /** The soft tone every yellow button fills with (D533), under [onAccentSoft] text; marks keep [accent]. */
  accentSoft: string;
  onAccentSoft: string;
  danger: string;
  success: string;
  glassTint: string;
  glassSolid: string;
  shadow: string;
  highlight: string;
  /** The appointment colours (plan 22, D246; eleven since D469), keyed as on the wire. */
  palette: Record<ColourKey, string>;
};

export const space = { xs: 4, s: 8, m: 12, l: 16, xl: 20, xxl: 24 } as const;
export const radius = { s: 8, m: 12, l: 16, xl: 24, pill: 999 } as const;

// D143: mostly white with black/yellow accents. Yellow is a fill under onAccent text, never text on white.
export const tokens: Record<ThemeName, ThemeColors> = {
  light: {
    bg: '#FFFFFF',
    surface: '#F5F5F3',
    text: '#111111',
    muted: '#595959',
    border: '#E3E3E0',
    accent: '#FFC800',
    onAccent: '#111111',
    accentSoft: '#FFE48A',
    onAccentSoft: '#111111',
    danger: '#B42318',
    success: '#067647',
    glassTint: 'rgba(255,255,255,0.72)',
    glassSolid: '#FFFFFF',
    shadow: 'rgba(0,0,0,0.12)',
    highlight: 'rgba(255,255,255,0.9)',
    palette: {
      blue: '#2B8FD0', navy: '#1F2C66', petrol: '#0B5563', teal: '#00856A', green: '#22611E', brown: '#9A6A44',
      orange: '#D55E00', pink: '#D6457A', berry: '#8E3A7E', violet: '#6A4BB5', graphite: '#5F6368',
    },
  },
  dark: {
    bg: '#1F1F1F',
    surface: '#2A2A2A',
    text: '#F5F5F5',
    muted: '#A6A6A6',
    border: '#3D3D3D',
    accent: '#FFC800',
    onAccent: '#111111',
    accentSoft: '#4A3D00',
    onAccentSoft: '#FFE48A',
    danger: '#FF7A8A',
    success: '#47CD89',
    glassTint: 'rgba(31,31,31,0.72)',
    glassSolid: '#1F1F1F',
    shadow: 'rgba(0,0,0,0.6)',
    highlight: 'rgba(255,255,255,0.08)',
    palette: {
      blue: '#8FD0F5', navy: '#6F86E8', petrol: '#9EE3EE', teal: '#2FC9A0', green: '#9BE58A', brown: '#C49A78',
      orange: '#F08A4B', pink: '#C94F86', berry: '#D38BC6', violet: '#B39CF0', graphite: '#A8ADB3',
    },
  },
};

export type Brand = 'gymbro' | 'golds';

// D452: the GymBro default look is today's greys with a black (dark mode: near-white) accent in place of yellow, and
// grey soft-tone buttons (D533).
export const brandTokens: Record<Brand, Record<ThemeName, ThemeColors>> = {
  golds: tokens,
  gymbro: {
    light: { ...tokens.light, accent: '#111111', onAccent: '#FFFFFF', accentSoft: '#CCCCC8', onAccentSoft: '#111111' },
    dark: { ...tokens.dark, accent: '#F5F5F5', onAccent: '#111111', accentSoft: '#575757', onAccentSoft: '#F5F5F5' },
  },
};
