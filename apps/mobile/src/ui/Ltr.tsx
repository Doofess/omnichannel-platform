import type { ReactNode } from 'react';
import { StyleSheet, Text as RNText } from 'react-native';

const LRI = '\u2066';
const PDI = '\u2069';

/**
 * Left-to-right isolate for phone numbers, emails and codes shown inside RTL text. `writingDirection` works on iOS
 * only, so text children are also wrapped in LRI/PDI isolates, which Android's text layout honours.
 */
export function Ltr({ children }: { children: ReactNode }) {
  const content = typeof children === 'string' || typeof children === 'number' ? `${LRI}${children}${PDI}` : children;
  return <RNText style={styles.ltr}>{content}</RNText>;
}

const styles = StyleSheet.create({
  ltr: { writingDirection: 'ltr' },
});
