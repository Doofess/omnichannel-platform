import type { HoursDay } from '@omni/api-contract';
import type { StringKey } from '@omni/strings';
import { StyleSheet, View } from 'react-native';
import { useLocale } from '../i18n/LocaleProvider';
import { useTheme } from '../theme/ThemeProvider';
import { space } from '../theme/tokens';
import { Card } from '../ui/Card';
import { Ltr } from '../ui/Ltr';
import { Text } from '../ui/Text';

const jerusalemDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Jerusalem',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** The branch's local date as `YYYY-MM-DD`. */
export function todayInJerusalem(now: Date = new Date()): string {
  return jerusalemDate.format(now);
}

const range = (w: { local_start: string; local_end: string }) => `${w.local_start}–${w.local_end}`;

/** This week, Sunday to Saturday: the first seven of the 14 days. Today, closed and special days carry a word (ruling 4). */
export function HoursWeek({ days, today }: { days: readonly HoursDay[]; today: string }) {
  const { t } = useLocale();
  const { colors } = useTheme();
  return (
    <Card>
      <Text variant="title">{t('hours.title')}</Text>
      {days.slice(0, 7).map((day) => {
        const isToday = day.local_date === today;
        const closed = day.closed || day.windows.length === 0;
        return (
          <View
            key={day.local_date}
            testID={`hours-day-${day.local_date}`}
            style={[styles.row, isToday && { borderColor: colors.accent, backgroundColor: colors.bg }]}
          >
            <View style={styles.dayCol}>
              <Text style={isToday ? styles.bold : undefined}>{t(`hours.weekday.${day.weekday}` as StringKey)}</Text>
              {isToday ? <Text variant="muted">{t('hours.today')}</Text> : null}
            </View>
            <View style={styles.hoursCol}>
              {day.special ? (
                <View style={styles.special}>
                  <Text
                    testID={`hours-special-icon-${day.local_date}`}
                    accessibilityElementsHidden
                    importantForAccessibility="no"
                  >
                    {'★'}
                  </Text>
                  <Text variant="muted">{t('hours.special')}</Text>
                </View>
              ) : null}
              {closed ? <Text>{t('hours.closed')}</Text> : (
                <Text>
                  <Ltr>{day.windows.map(range).join(', ')}</Ltr>
                </Text>
              )}
            </View>
          </View>
        );
      })}
    </Card>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: space.m,
    paddingVertical: space.s,
    paddingHorizontal: space.s,
    borderWidth: 2,
    borderColor: 'transparent',
    borderRadius: 8,
  },
  dayCol: { flexDirection: 'row', alignItems: 'center', gap: space.s },
  hoursCol: { alignItems: 'flex-end', flexShrink: 1 },
  special: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  bold: { fontWeight: '700' },
});
