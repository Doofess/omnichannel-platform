import type { ReactNode } from 'react';
import { StyleSheet, Text as RNText, type TextProps } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';

export type TextVariant = 'body' | 'title' | 'muted' | 'danger' | 'success';

export function Text({
  variant = 'body',
  children,
  style,
  ...rest
}: TextProps & { variant?: TextVariant; children?: ReactNode }) {
  const { colors } = useTheme();
  const color =
    variant === 'muted'
      ? colors.muted
      : variant === 'danger'
        ? colors.danger
        : variant === 'success'
          ? colors.success
          : colors.text;
  return (
    <RNText {...rest} style={[styles.base, variant === 'title' && styles.title, { color }, style]}>
      {children}
    </RNText>
  );
}

const styles = StyleSheet.create({
  base: { fontSize: 16, lineHeight: 24 },
  title: { fontSize: 24, lineHeight: 32, fontWeight: '700' },
});
