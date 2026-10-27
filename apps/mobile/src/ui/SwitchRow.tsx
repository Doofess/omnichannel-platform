import { Pressable, StyleSheet, Switch } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import { Text } from './Text';

/**
 * A labelled on/off row where the whole row is the target: one switch for assistive technology, at least 44dp high.
 * The visible Switch only shows the state (a bare Switch is a 27dp target and the label did nothing).
 */
export function SwitchRow({
  label,
  value,
  onValueChange,
  testID,
  disabled = false,
}: {
  label: string;
  value: boolean;
  onValueChange: (next: boolean) => void;
  testID: string;
  disabled?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value, disabled }}
      disabled={disabled}
      onPress={() => onValueChange(!value)}
      style={[styles.row, { opacity: disabled ? 0.5 : 1 }]}
    >
      <Text style={styles.grow}>{label}</Text>
      <Switch
        testID={`${testID}-switch`}
        value={value}
        disabled={disabled}
        onValueChange={onValueChange}
        trackColor={{ true: colors.accent }}
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingVertical: 4 },
  grow: { flex: 1 },
});
