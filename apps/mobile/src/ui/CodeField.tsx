import { StyleSheet, TextInput } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';

export type CodeFieldProps = {
  length: number;
  value: string;
  onChange: (v: string) => void;
  testID?: string;
};

/** One-time code entry: digits only, with one-time-code autofill hints. The code is never logged. */
export function CodeField({ length, value, onChange, testID }: CodeFieldProps) {
  const { colors } = useTheme();
  return (
    <TextInput
      testID={testID}
      value={value}
      onChangeText={(v) => onChange(v.replace(/\D/g, '').slice(0, length))}
      maxLength={length}
      keyboardType="number-pad"
      textContentType="oneTimeCode"
      autoComplete="one-time-code"
      autoCorrect={false}
      style={[styles.input, { color: colors.text, backgroundColor: colors.surface, borderColor: colors.border }]}
    />
  );
}

const styles = StyleSheet.create({
  input: {
    minHeight: 56,
    borderWidth: 1,
    borderRadius: 12,
    fontSize: 28,
    letterSpacing: 8,
    textAlign: 'center',
    writingDirection: 'ltr',
  },
});
