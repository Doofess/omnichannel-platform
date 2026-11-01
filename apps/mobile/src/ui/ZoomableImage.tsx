import type { MediaRef } from '@omni/api-contract';
import { StyleSheet, View } from 'react-native';
import {
  GestureDetector,
  usePanGesture,
  usePinchGesture,
  useSimultaneousGestures,
  useTapGesture,
} from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useMotionPrefs } from '../theme/motion';
import { MediaImage } from './MediaImage';

export const MIN_SCALE = 1;
export const MAX_SCALE = 4;
export const DOUBLE_TAP_SCALE = 2.5;

function clamp(value: number, min: number, max: number): number {
  'worklet';
  return Math.min(Math.max(value, min), max);
}

/** A picture that pinches between 1x and 4x, pans inside its scaled bounds and toggles 1x/2.5x on a double tap. */
export function ZoomableImage({
  media,
  accessibilityLabel,
  onExpired,
}: {
  media: MediaRef;
  accessibilityLabel: string;
  onExpired?: () => void;
}) {
  const { reduceMotion } = useMotionPrefs();
  const width = useSharedValue(0);
  const height = useSharedValue(0);
  const scale = useSharedValue(1);
  const startScale = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const startX = useSharedValue(0);
  const startY = useSharedValue(0);
  // The pager keeps the swipe while the picture is at 1x; panning takes over only once it is zoomed.
  const zoomed = useSharedValue(false);

  const settle = (target: number, duration: number) => {
    'worklet';
    return reduceMotion ? target : withTiming(target, { duration });
  };

  const limitPan = () => {
    'worklet';
    const maxX = (width.value * scale.value - width.value) / 2;
    const maxY = (height.value * scale.value - height.value) / 2;
    x.value = settle(clamp(x.value, -maxX, maxX), 150);
    y.value = settle(clamp(y.value, -maxY, maxY), 150);
    zoomed.value = scale.value > MIN_SCALE;
  };

  const pinch = usePinchGesture({
    onBegin: () => {
      'worklet';
      startScale.value = scale.value;
    },
    onUpdate: (e) => {
      'worklet';
      scale.value = clamp(startScale.value * e.scale, MIN_SCALE, MAX_SCALE);
    },
    onFinalize: () => {
      'worklet';
      limitPan();
    },
  });

  const pan = usePanGesture({
    enabled: zoomed,
    onBegin: () => {
      'worklet';
      startX.value = x.value;
      startY.value = y.value;
    },
    onUpdate: (e) => {
      'worklet';
      const maxX = (width.value * scale.value - width.value) / 2;
      const maxY = (height.value * scale.value - height.value) / 2;
      x.value = clamp(startX.value + e.translationX, -maxX, maxX);
      y.value = clamp(startY.value + e.translationY, -maxY, maxY);
    },
  });

  const doubleTap = useTapGesture({
    numberOfTaps: 2,
    onActivate: () => {
      'worklet';
      const zoomIn = scale.value <= MIN_SCALE;
      scale.value = settle(zoomIn ? DOUBLE_TAP_SCALE : MIN_SCALE, 200);
      if (!zoomIn) {
        x.value = settle(0, 200);
        y.value = settle(0, 200);
      }
      zoomed.value = zoomIn;
    },
  });

  const gesture = useSimultaneousGestures(pinch, pan, doubleTap);
  const style = useAnimatedStyle(() => ({
    transform: [{ translateX: x.value }, { translateY: y.value }, { scale: scale.value }],
  }));

  return (
    <GestureDetector gesture={gesture}>
      <View
        style={styles.fill}
        onLayout={(e) => {
          width.value = e.nativeEvent.layout.width;
          height.value = e.nativeEvent.layout.height;
        }}
      >
        <Animated.View style={[styles.fill, style]}>
          <MediaImage
            media={media}
            style={styles.fill}
            contentFit="contain"
            onExpired={onExpired}
            accessibilityLabel={accessibilityLabel}
          />
        </Animated.View>
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({ fill: { width: '100%', height: '100%' } });
