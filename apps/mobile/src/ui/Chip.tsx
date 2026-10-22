import { Pressable, StyleSheet } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import { Text } from './Text';

/**
 * A choice in a group of options. The selected one has an accent fill, a check mark and the selected accessibility
 * state, so it never relies on color alone.
 */
export function Chip({
  label,
  selected,
  onPress,
  disabled = false,
  testID,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  disabled?: boolean;
  testID?: string;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[
        styles.chip,
        selected
          ? { backgroundColor: colors.accent, borderColor: colors.text }
          : { backgroundColor: colors.bg, borderColor: colors.border },
        disabled && styles.disabled,
      ]}
    >
      <Text style={{ color: selected ? colors.onAccent : colors.text, fontWeight: selected ? '700' : '400' }}>
        {selected ? `✓ ${label}` : label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: { minHeight: 44, paddingHorizontal: 16, borderRadius: 22, borderWidth: 2, justifyContent: 'center' },
  disabled: { opacity: 0.5 },
});
