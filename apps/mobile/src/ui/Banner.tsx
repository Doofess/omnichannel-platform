import { StyleSheet, View } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import { Text } from './Text';

export function Banner({
  kind,
  message,
  testID,
}: {
  kind: 'error' | 'success' | 'info';
  message: string;
  testID?: string;
}) {
  const { colors } = useTheme();
  const edge = kind === 'error' ? colors.danger : kind === 'success' ? colors.success : colors.accent;
  return (
    <View
      testID={testID}
      accessible
      accessibilityRole={kind === 'error' ? 'alert' : undefined}
      accessibilityLiveRegion={kind === 'error' ? 'assertive' : 'polite'}
      style={[styles.box, { backgroundColor: colors.surface, borderColor: colors.border, borderStartColor: edge }]}
    >
      <Text variant={kind === 'error' ? 'danger' : kind === 'success' ? 'success' : 'body'}>{message}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderWidth: 1, borderStartWidth: 6, borderRadius: 12, padding: 12 },
});
