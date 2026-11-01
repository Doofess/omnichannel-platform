export type ThemeName = 'light' | 'dark';

export type ThemeColors = {
  bg: string;
  surface: string;
  text: string;
  muted: string;
  border: string;
  accent: string;
  onAccent: string;
  danger: string;
  success: string;
  glassTint: string;
  glassSolid: string;
  shadow: string;
  highlight: string;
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
    danger: '#B42318',
    success: '#067647',
    glassTint: 'rgba(255,255,255,0.72)',
    glassSolid: '#FFFFFF',
    shadow: 'rgba(0,0,0,0.12)',
    highlight: 'rgba(255,255,255,0.9)',
  },
  dark: {
    bg: '#0B0B0B',
    surface: '#171717',
    text: '#F5F5F5',
    muted: '#A6A6A6',
    border: '#2C2C2C',
    accent: '#FFC800',
    onAccent: '#111111',
    danger: '#F97066',
    success: '#47CD89',
    glassTint: 'rgba(11,11,11,0.72)',
    glassSolid: '#0B0B0B',
    shadow: 'rgba(0,0,0,0.6)',
    highlight: 'rgba(255,255,255,0.08)',
  },
};
