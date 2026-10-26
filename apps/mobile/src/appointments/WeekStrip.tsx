import { Pressable, StyleSheet, View } from 'react-native';
import { useLocale } from '../i18n/LocaleProvider';
import { useTheme } from '../theme/ThemeProvider';
import { radius } from '../theme/tokens';
import { Ltr } from '../ui/Ltr';
import { Text } from '../ui/Text';
import { todayLocal, type PlainDate } from './time';

/**
 * Seven day cells, Sunday at the start edge (the row flips with RTL). `none` days say so to a screen reader and are
 * not pressable; the selected day is a yellow fill under dark text and also says so. Arrows show only with a handler.
 */
export function WeekStrip({
  days,
  selected,
  onSelect,
  marks,
  onPrevWeek,
  onNextWeek,
}: {
  days: PlainDate[];
  selected: PlainDate;
  onSelect: (d: PlainDate) => void;
  marks?: Map<string, 'has' | 'none'>;
  onPrevWeek?: () => void;
  onNextWeek?: () => void;
}) {
  const { t, isRTL } = useLocale();
  const { colors } = useTheme();
  const today = todayLocal();
  return (
    <View testID="week-strip" style={styles.row}>
      {onPrevWeek ? (
        <Pressable
          testID="week-prev"
          accessibilityRole="button"
          accessibilityLabel={t('appointments.prevWeek')}
          onPress={onPrevWeek}
          style={styles.arrow}
        >
          <Text accessibilityElementsHidden importantForAccessibility="no">
            {isRTL ? '›' : '‹'}
          </Text>
        </Pressable>
      ) : null}
      {days.map((d) => {
        const key = d.toString();
        const none = marks?.get(key) === 'none';
        const isSelected = d.equals(selected);
        const isToday = d.equals(today);
        const letter = t(`appointments.weekdayLetter.${d.dayOfWeek % 7}` as 'appointments.weekdayLetter.0');
        return (
          <Pressable
            key={key}
            testID={`week-day-${key}`}
            accessibilityRole="button"
            accessibilityLabel={`${letter} ${d.day}${none ? `, ${t('appointments.noTimes')}` : ''}`}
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
          </Pressable>
        );
      })}
      {onNextWeek ? (
        <Pressable
          testID="week-next"
          accessibilityRole="button"
          accessibilityLabel={t('appointments.nextWeek')}
          onPress={onNextWeek}
          style={styles.arrow}
        >
          <Text accessibilityElementsHidden importantForAccessibility="no">
            {isRTL ? '‹' : '›'}
          </Text>
        </Pressable>
      ) : null}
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
  arrow: { width: 32, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
});
