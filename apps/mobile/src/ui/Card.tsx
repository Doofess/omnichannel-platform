import type { ReactNode } from 'react';
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { radius } from '../theme/tokens';
import { useTheme } from '../theme/ThemeProvider';
import { Pressable3D } from './Pressable3D';

/** Depth for solid surfaces: a soft shadow (iOS) or elevation (Android). Cards never use glass (D211). */
export function useDepth(): ViewStyle {
  const { colors } = useTheme();
  return Platform.OS === 'android'
    ? { elevation: 2 }
    : {
        shadowColor: colors.shadow,
        shadowOpacity: 1,
        shadowRadius: 8,
        shadowOffset: { width: 0, height: 2 },
      };
}

export function Card({
  children,
  onPress,
  style,
  testID,
}: {
  children?: ReactNode;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  const { colors } = useTheme();
  const depth = useDepth();
  const look = [styles.card, { backgroundColor: colors.surface, borderTopColor: colors.highlight }, depth, style];
  if (onPress) {
    return (
      <Pressable3D testID={testID} accessibilityRole="button" onPress={onPress} style={look}>
        {children}
      </Pressable3D>
    );
  }
  return (
    <View testID={testID} style={look}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.l, borderTopWidth: 1, padding: 16, gap: 8 },
});
