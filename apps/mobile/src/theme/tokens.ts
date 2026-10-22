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
};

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
  },
};
