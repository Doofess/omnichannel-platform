import { Pressable, StyleSheet, View } from 'react-native';
import { useDateText } from '../calendar/dates';
import { observanceLabel } from '../calendar/observanceText';
import { useObservances } from '../calendar/useObservances';
import { useLocale } from '../i18n/LocaleProvider';
import { useTheme } from '../theme/ThemeProvider';
import { radius } from '../theme/tokens';
import { Ltr } from '../ui/Ltr';
import { Text } from '../ui/Text';
import { todayLocal, type PlainDate } from './time';

/**
 * Seven day cells, Sunday at the start edge (the row flips with RTL). `none` days say so to a screen reader and are
 * not pressable; the selected day is a yellow fill under dark text and also says so. The week header pages the weeks.
 */
export function WeekStrip({
  days,
  selected,
  onSelect,
  marks,
}: {
  days: PlainDate[];
  selected: PlainDate;
  onSelect: (d: PlainDate) => void;
  marks?: Map<string, 'has' | 'none'>;
}) {
  const { t, lang } = useLocale();
  const dateText = useDateText();
  const { byDay } = useObservances(days[0]?.toString() ?? '', days[days.length - 1]?.toString() ?? '', days.length > 0);
  const { colors } = useTheme();
  const today = todayLocal();
  return (
    <View testID="week-strip" style={styles.row}>
      {days.map((d) => {
        const key = d.toString();
        const none = marks?.get(key) === 'none';
        const isSelected = d.equals(selected);
        const isToday = d.equals(today);
        const names = (byDay.get(key) ?? []).map((o) => observanceLabel(o, lang));
        const letter = t(`appointments.weekdayLetter.${d.dayOfWeek % 7}` as 'appointments.weekdayLetter.0');
        return (
          <Pressable
            key={key}
            testID={`week-day-${key}`}
            accessibilityRole="button"
            accessibilityLabel={`${names.length ? `${dateText.day(d)}, ${names.join(', ')}` : `${letter} ${d.day}`}${none ? `, ${t('appointments.noTimes')}` : ''}`}
            accessibilityState={{ selected: isSelected, disabled: none }}
            disabled={none}
            onPress={() => onSelect(d)}
            style={[
              styles.cell,
              { borderColor: isSelected ? colors.text : colors.border },
              isSelected && { backgroundColor: colors.accent },
              none && styles.none,
            ]}
          >
            <Text style={{ color: isSelected ? colors.onAccent : colors.muted, fontSize: 13, lineHeight: 18 }}>{letter}</Text>
            <Text style={{ color: isSelected ? colors.onAccent : colors.text, fontWeight: '700' }}>
              <Ltr>{d.day}</Ltr>
            </Text>
            {isToday ? (
              <Text style={{ color: isSelected ? colors.onAccent : colors.muted, fontSize: 11, lineHeight: 14 }}>
                {t('appointments.today')}
              </Text>
            ) : null}
            {names.length ? (
              <View
                testID={`week-obs-${key}`}
                style={[styles.obs, { borderColor: isSelected ? colors.onAccent : colors.muted }]}
              />
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  cell: {
    flex: 1,
    minHeight: 64,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderRadius: radius.m,
  },
  none: { opacity: 0.5 },
  // The same hollow ring the month grid uses, so a holiday never reads as an appointment.
  obs: { width: 6, height: 6, borderRadius: radius.pill, borderWidth: 1.5, marginTop: 2 },
});
