import { StyleSheet } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import type { ThemeColors } from '../theme/tokens';
import { GlassSurface } from './GlassSurface';

/** `headerBackground` for stacks that use `headerTransparent: true`. */
export const GlassHeader = () => <GlassSurface style={StyleSheet.absoluteFill} />;

/**
 * Stack options for a floating glass header. The title and back button take the theme's text colour; without it
 * React Navigation's light default draws them dark on the dark theme.
 */
export function glassHeaderOptions(colors: ThemeColors) {
  return {
    headerShown: true,
    headerTransparent: true,
    headerBackground: GlassHeader,
    headerTintColor: colors.text,
    headerTitleStyle: { color: colors.text },
  };
}

export function useGlassHeaderOptions() {
  return glassHeaderOptions(useTheme().colors);
}
