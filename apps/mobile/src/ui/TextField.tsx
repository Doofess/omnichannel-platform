import type { ComponentRef, Ref } from 'react';
import { StyleSheet, TextInput, View, type KeyboardTypeOptions } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import { Text } from './Text';

/** Numbers, phone numbers and addresses are typed left to right even in a right-to-left layout. */
const LTR_KEYBOARDS: readonly KeyboardTypeOptions[] = ['phone-pad', 'email-address', 'number-pad', 'numeric'];

export type TextFieldProps = {
  label: string;
  value: string;
  onChangeText: (v: string) => void;
  error?: string;
  secure?: boolean;
  keyboardType?: KeyboardTypeOptions;
  testID?: string;
  onBlur?: () => void;
  multiline?: boolean;
  maxLength?: number;
  /** Turns typing off and dims the field. */
  disabled?: boolean;
  /** Reaches the inner input, so a screen can focus the first field that is missing. */
  inputRef?: Ref<ComponentRef<typeof TextInput>>;
};

export function TextField({
  label,
  value,
  onChangeText,
  error,
  secure,
  keyboardType,
  testID,
  onBlur,
  multiline,
  maxLength,
  disabled,
  inputRef,
}: TextFieldProps) {
  const { colors } = useTheme();
  const ltr = keyboardType !== undefined && LTR_KEYBOARDS.includes(keyboardType);
  return (
    <View style={styles.wrap}>
      <Text variant="muted">{label}</Text>
      <TextInput
        ref={inputRef}
        testID={testID}
        value={value}
        onChangeText={onChangeText}
        onBlur={onBlur}
        multiline={multiline}
        maxLength={maxLength}
        editable={!disabled}
        secureTextEntry={secure}
        keyboardType={keyboardType}
        autoCapitalize="none"
        autoCorrect={false}
        accessibilityLabel={label}
        placeholderTextColor={colors.muted}
        style={[
          styles.input,
          { color: colors.text, backgroundColor: colors.surface, borderColor: error ? colors.danger : colors.border },
          ltr && styles.ltr,
          multiline && styles.multiline,
          disabled && { opacity: 0.5 },
        ]}
      />
      {error ? (
        <Text variant="danger" testID={testID ? `${testID}-error` : undefined}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 6 },
  input: { minHeight: 48, borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, fontSize: 16 },
  ltr: { writingDirection: 'ltr', textAlign: 'left' },
  multiline: { minHeight: 120, paddingTop: 12, textAlignVertical: 'top' },
});
