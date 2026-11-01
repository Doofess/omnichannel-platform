import { useRef, type ReactNode } from 'react';
import { Animated, Pressable, type AccessibilityRole, type StyleProp, type ViewStyle } from 'react-native';
import { useMotionPrefs } from '../theme/motion';

/** A pressable that dips to 0.97 while held. No animation when the device asks for reduced motion. */
export function Pressable3D({
  onPress,
  disabled,
  style,
  children,
  testID,
  accessibilityRole,
  ...rest
}: {
  onPress?: () => void;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
  testID?: string;
  accessibilityRole?: AccessibilityRole;
  accessibilityLabel?: string;
  accessibilityState?: { disabled?: boolean; busy?: boolean };
}) {
  const { reduceMotion } = useMotionPrefs();
  const scale = useRef(new Animated.Value(1)).current;
  const to = (v: number) => {
    if (reduceMotion) return;
    Animated.timing(scale, {
      toValue: v,
      duration: 90,
      useNativeDriver: true,
    }).start();
  };
  return (
    <Pressable
      testID={testID}
      accessibilityRole={accessibilityRole}
      disabled={disabled}
      onPress={onPress}
      onPressIn={() => to(0.97)}
      onPressOut={() => to(1)}
      {...rest}
    >
      <Animated.View style={[style, { transform: [{ scale }] }]}>{children}</Animated.View>
    </Pressable>
  );
}
