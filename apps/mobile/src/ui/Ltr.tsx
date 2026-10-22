import type { ReactNode } from 'react';
import { StyleSheet, Text as RNText } from 'react-native';

/** Left-to-right isolate for phone numbers, emails and codes shown inside RTL text. */
export function Ltr({ children }: { children: ReactNode }) {
  return <RNText style={styles.ltr}>{children}</RNText>;
}

const styles = StyleSheet.create({
  ltr: { writingDirection: 'ltr' },
});
