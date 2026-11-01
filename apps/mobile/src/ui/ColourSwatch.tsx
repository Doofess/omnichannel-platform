import { Pressable, StyleSheet, View } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import { Text } from './Text';

/**
 * One choice in the colour picker: a 44 dp round swatch with its name under it, and a check mark before the name when chosen, so the
 * colour is never the only signal.
 */
export function ColourSwatch({
  color,
  label,
  selected,
  onPress,
  testID,
}: {
  color: string;
  label: string;
  selected: boolean;
  onPress: () => void;
  testID?: string;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={label}
      onPress={onPress}
      style={styles.row}
    >
      <View style={[styles.dot, { backgroundColor: color, borderColor: selected ? colors.text : 'transparent' }]} />
      <Text style={{ fontWeight: selected ? '700' : '400', textAlign: 'center' }}>{selected ? `✓ ${label}` : label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // The name sits under the dot and is centred, so it stays inside its third of the grid in either language.
  row: { flexDirection: 'column', alignItems: 'center', gap: 4, minHeight: 44 },
  dot: { width: 44, height: 44, borderRadius: 22, borderWidth: 3 },
});
