import type { Observance } from '@omni/api-contract';
import { StyleSheet, View } from 'react-native';
import type { PlainDate } from '../appointments/time';
import { useLocale } from '../i18n/LocaleProvider';
import { useTheme } from '../theme/ThemeProvider';
import { Text } from '../ui/Text';
import { useDateText } from './dates';
import { ObservanceRow } from './ObservanceRow';
import { hebrewDateFor } from './observanceText';

/** A day as words ("יום שלישי, 3 בנובמבר") above that day's rows. */
export function DayHeading({ day, observances }: { day: PlainDate; observances?: readonly Observance[] | undefined }) {
  const text = useDateText();
  const { lang } = useLocale();
  const { colors } = useTheme();
  const hebrew = observances ? hebrewDateFor(day, observances, lang) : null;
  return (
    <View style={styles.block}>
      <View style={styles.line}>
        <Text testID={`day-header-${day.toString()}`} accessibilityRole="header" style={styles.heading}>
          {text.day(day)}
        </Text>
        {hebrew ? <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 18 }}>{hebrew}</Text> : null}
      </View>
      <ObservanceRow day={day} observances={observances} hebrew={false} />
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: 2 },
  line: { flexDirection: 'row', alignItems: 'baseline', columnGap: 8, flexWrap: 'wrap' },
  heading: { fontWeight: '700' },
});
