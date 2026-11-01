import { ActivityIndicator, StyleSheet, Text as RNText } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import { useDepth } from './Card';
import { Pressable3D } from './Pressable3D';

export type ButtonProps = {
  title: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'danger';
  disabled?: boolean;
  loading?: boolean;
  testID?: string;
};

export function Button({
  title,
  onPress,
  variant = 'primary',
  disabled = false,
  loading = false,
  testID,
}: ButtonProps) {
  const { colors } = useTheme();
  const depth = useDepth();
  const blocked = disabled || loading;
  const look =
    variant === 'primary'
      ? { bg: colors.accent, fg: colors.onAccent, border: colors.accent }
      : variant === 'danger'
        ? { bg: colors.bg, fg: colors.danger, border: colors.danger }
        : { bg: colors.bg, fg: colors.text, border: colors.border };
  return (
    <Pressable3D
      testID={testID}
      accessibilityRole="button"
      // Without an explicit label Android keeps announcing "busy" after loading ends.
      accessibilityLabel={title}
      accessibilityState={{ disabled: blocked, busy: loading }}
      disabled={blocked}
      onPress={() => {
        if (!blocked) onPress();
      }}
      style={[styles.base, { backgroundColor: look.bg, borderColor: look.border }, depth, blocked && styles.blocked]}
    >
      {loading ? (
        <ActivityIndicator color={look.fg} />
      ) : (
        <RNText style={[styles.label, { color: look.fg }]}>{title}</RNText>
      )}
    </Pressable3D>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: 48,
    paddingHorizontal: 20,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  blocked: { opacity: 0.5 },
  label: { fontSize: 16, fontWeight: '600' },
});
