import { StyleSheet } from 'react-native';
import type { PlainDate } from '../appointments/time';
import { Text } from '../ui/Text';
import { useDateText } from './dates';

/** A day as words ("יום שלישי, 3 בנובמבר") above that day's rows. */
export function DayHeading({ day }: { day: PlainDate }) {
  const text = useDateText();
  return (
    <Text testID={`day-header-${day.toString()}`} accessibilityRole="header" style={styles.heading}>
      {text.day(day)}
    </Text>
  );
}

const styles = StyleSheet.create({
  heading: { fontWeight: '700' },
});
