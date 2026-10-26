import { StyleSheet, View } from 'react-native';
import { useLocale } from '../i18n/LocaleProvider';
import { Button } from './Button';
import { Text } from './Text';

/**
 * [previous][title][next] with a word on each button (D237), the title wrapping rather than cut. A button shows only
 * with its handler (the first week cannot go back before today). "היום" shows below when `onToday` is given.
 */
export function PeriodHeader({
  title,
  prevLabel,
  nextLabel,
  onPrev,
  onNext,
  onToday,
  testID,
}: {
  title: string;
  prevLabel: string;
  nextLabel: string;
  onPrev?: (() => void) | undefined;
  onNext?: (() => void) | undefined;
  onToday?: (() => void) | undefined;
  testID: string;
}) {
  const { t } = useLocale();
  return (
    <View testID={testID} style={styles.box}>
      <View style={styles.row}>
        {onPrev ? <Button title={prevLabel} variant="secondary" onPress={onPrev} testID={`${testID}-prev`} /> : null}
        <Text accessibilityRole="header" testID={`${testID}-title`} style={styles.title}>
          {title}
        </Text>
        {onNext ? <Button title={nextLabel} variant="secondary" onPress={onNext} testID={`${testID}-next`} /> : null}
      </View>
      {onToday ? (
        <Button title={t('appointments.today')} variant="secondary" onPress={onToday} testID={`${testID}-today`} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { flex: 1, textAlign: 'center', fontWeight: '700' },
});
