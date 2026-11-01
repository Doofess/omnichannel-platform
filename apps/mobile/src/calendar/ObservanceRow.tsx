import type { Observance } from '@omni/api-contract';
import { StyleSheet, View } from 'react-native';
import type { PlainDate } from '../appointments/time';
import { useLocale } from '../i18n/LocaleProvider';
import { useTheme } from '../theme/ThemeProvider';
import { Text } from '../ui/Text';
import { hebrewDateFor, observanceLabel } from './observanceText';

/**
 * The holidays and memorial days of one day as plain muted text (D212): never the yellow accent or a palette colour
 * (D143), and the day itself is not dimmed (D087). `hebrew` also shows the Hebrew date where the server flagged one.
 */
export function ObservanceRow({
  day,
  observances,
  hebrew = true,
}: {
  day: PlainDate;
  observances: readonly Observance[] | undefined;
  hebrew?: boolean;
}) {
  const { lang } = useLocale();
  const { colors } = useTheme();
  if (!observances?.length) return null;
  const date = hebrew ? hebrewDateFor(day, observances, lang) : null;
  return (
    <View testID={`day-observances-${day.toString()}`} style={styles.row}>
      {observances.map((o) => (
        <Text key={o.key} style={[styles.text, { color: colors.muted }]}>
          {observanceLabel(o, lang)}
        </Text>
      ))}
      {date ? <Text style={[styles.text, { color: colors.muted }]}>{date}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 8 },
  text: { fontSize: 13, lineHeight: 18 },
});
