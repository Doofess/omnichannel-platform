import { BlurView } from 'expo-blur';
import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import { createContext, useContext, type ComponentRef, type ReactNode, type RefObject } from 'react';
import { Platform, View, type StyleProp, type ViewStyle } from 'react-native';
import { glassMode, useMotionPrefs } from '../theme/motion';
import { useTheme } from '../theme/ThemeProvider';

export type GlassTarget = RefObject<ComponentRef<typeof View> | null>;

/** The focused screen's blur target (Android); the tab bar and headers blur it. */
export const GlassTargetContext = createContext<{
  target: GlassTarget | null;
  setTarget(t: GlassTarget | null): void;
}>({
  target: null,
  setTarget: () => {},
});

/** A floating surface: Liquid Glass, blur, or a solid fill, following the device and accessibility settings. */
export function GlassSurface({
  style,
  children,
  blurTarget,
}: {
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
  blurTarget?: GlassTarget | null;
}) {
  const { colors, name } = useTheme();
  const { reduceTransparency } = useMotionPrefs();
  const ctx = useContext(GlassTargetContext);
  const target = blurTarget ?? ctx.target;
  const mode = glassMode({
    os: Platform.OS === 'android' ? 'android' : 'ios',
    iosLiquid: Platform.OS === 'ios' && isLiquidGlassAvailable(),
    androidApi: Platform.OS === 'android' ? Number(Platform.Version) : 0,
    reduceTransparency,
    hasTarget: !!target,
  });
  if (mode === 'liquid') {
    return (
      <GlassView testID="glass-surface" glassEffectStyle="regular" style={style}>
        {children}
      </GlassView>
    );
  }
  if (mode === 'blur') {
    const android =
      Platform.OS === 'android'
        ? {
            blurMethod: 'dimezisBlurViewSdk31Plus' as const,
            blurTarget: target ?? undefined,
          }
        : {};
    return (
      <BlurView
        testID="glass-surface"
        intensity={40}
        tint={name === 'dark' ? 'dark' : 'light'}
        {...android}
        style={style}
      >
        {children}
      </BlurView>
    );
  }
  // Solid; on Android without a blur target a translucent fill still reads as a floating part.
  const bg = Platform.OS === 'android' && !target ? colors.glassTint : colors.glassSolid;
  return (
    <View testID="glass-surface" style={[{ backgroundColor: bg }, style]}>
      {children}
    </View>
  );
}
