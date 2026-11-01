import { View } from 'react-native';
import Svg, { Circle, Ellipse, Line, Path } from 'react-native-svg';
import type { SocialPlatform } from '@omni/booking-domain/profile';
import { useTheme } from '../theme/ThemeProvider';
import { BRAND_ICONS } from './brandIcons.generated';

function channel(v: number): number {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? [...h].map((x) => x + x).join('') : h, 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

/** WCAG contrast ratio of two `#RRGGBB` colours, 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** The brand colour when it has at least 3:1 against the background, otherwise the theme's text colour (ruling 9). */
export function iconColor(hex: string, background: string, fallback: string): string {
  return contrastRatio(hex, background) >= 3 ? hex : fallback;
}

// Material "link" glyph, 24 px grid: the generic mark for LinkedIn (ruling 9 fallback).
const LINK_PATH =
  'M3.9 12c0-1.71 1.39-3.1 3.1-3.1h4V7H7c-2.76 0-5 2.24-5 5s2.24 5 5 5h4v-1.9H7c-1.71 0-3.1-1.39-3.1-3.1zM8 13h8v-2H8v2zm9-6h-4v1.9h4c1.71 0 3.1 1.39 3.1 3.1s-1.39 3.1-3.1 3.1h-4V17h4c2.76 0 5-2.24 5-5s-2.24-5-5-5z';

/** A platform logo in its brand colour (or the text colour when that would be hard to see); LinkedIn and websites use generic marks. */
export function BrandIcon({ platform, size = 24 }: { platform: SocialPlatform | string; size?: number }) {
  return (
    <View testID={`brand-icon-${platform}`}>
      <Glyph platform={platform} size={size} />
    </View>
  );
}

function Glyph({ platform, size }: { platform: string; size: number }) {
  const { colors } = useTheme();
  const brand = platform in BRAND_ICONS ? BRAND_ICONS[platform as keyof typeof BRAND_ICONS] : null;
  if (brand) {
    return (
      <Svg width={size} height={size} viewBox="0 0 24 24" accessibilityElementsHidden importantForAccessibility="no">
        <Path d={brand.path} fill={iconColor(brand.hex, colors.bg, colors.text)} />
      </Svg>
    );
  }
  if (platform === 'website') {
    return (
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" accessibilityElementsHidden importantForAccessibility="no">
        <Circle cx="12" cy="12" r="9" stroke={colors.text} strokeWidth="1.8" />
        <Ellipse cx="12" cy="12" rx="4" ry="9" stroke={colors.text} strokeWidth="1.8" />
        <Line x1="3" y1="12" x2="21" y2="12" stroke={colors.text} strokeWidth="1.8" />
      </Svg>
    );
  }
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" accessibilityElementsHidden importantForAccessibility="no">
      <Path d={LINK_PATH} fill={colors.text} />
    </Svg>
  );
}

/** An eye with a slash, next to the word "hidden" (state is never carried by the icon alone). */
export function EyeOffIcon({ size = 16, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" accessibilityElementsHidden importantForAccessibility="no">
      <Path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" stroke={color} strokeWidth="1.8" />
      <Circle cx="12" cy="12" r="3" stroke={color} strokeWidth="1.8" />
      <Line x1="4" y1="20" x2="20" y2="4" stroke={color} strokeWidth="1.8" />
    </Svg>
  );
}
