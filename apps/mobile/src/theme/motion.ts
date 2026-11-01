import { useEffect, useState } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';

export type GlassModeParams = {
  os: 'ios' | 'android';
  iosLiquid: boolean;
  androidApi: number;
  reduceTransparency: boolean;
  hasTarget: boolean;
};

/** Which surface a floating part gets (D211). Pure so the table can be tested without a device. */
export function glassMode(p: GlassModeParams): 'liquid' | 'blur' | 'solid' {
  if (p.os === 'ios') {
    if (p.reduceTransparency) return 'solid';
    return p.iosLiquid ? 'liquid' : 'blur';
  }
  return p.androidApi >= 31 && p.hasTarget ? 'blur' : 'solid';
}

/** The device's "reduce motion" (both platforms) and "reduce transparency" (iOS only) settings, kept live. */
export function useMotionPrefs(): {
  reduceMotion: boolean;
  reduceTransparency: boolean;
} {
  const [reduceMotion, setReduceMotion] = useState(false);
  const [reduceTransparency, setReduceTransparency] = useState(false);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((v) => alive && setReduceMotion(v))
      .catch(() => {});
    const subs = [AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion)];
    if (Platform.OS === 'ios') {
      AccessibilityInfo.isReduceTransparencyEnabled()
        .then((v) => alive && setReduceTransparency(v))
        .catch(() => {});
      subs.push(AccessibilityInfo.addEventListener('reduceTransparencyChanged', setReduceTransparency));
    }
    return () => {
      alive = false;
      subs.forEach((s) => s.remove());
    };
  }, []);
  return { reduceMotion, reduceTransparency };
}
