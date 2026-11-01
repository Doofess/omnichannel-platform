import type { Appointment } from '@omni/api-contract';
import { useMemo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Temporal } from 'temporal-polyfill';
import { look } from '../appointments/colour';
import { localDate, todayLocal, type PlainDate } from '../appointments/time';
import { useLocale } from '../i18n/LocaleProvider';
import { useTheme } from '../theme/ThemeProvider';
import { radius } from '../theme/tokens';
import { Ltr } from '../ui/Ltr';
import { Text } from '../ui/Text';
import { useDateText } from './dates';
import { observanceLabel } from './observanceText';
import { useObservances } from './useObservances';

const MAX_DOTS = 3;

/** The weeks (Sunday to Saturday) that cover a month, as lists of seven dates. */
function weeksOf(year: number, month: number): PlainDate[][] {
  const first = Temporal.PlainDate.from({ year, month, day: 1 });
  const last = first.add({ months: 1 }).subtract({ days: 1 });
  const start = first.subtract({ days: first.dayOfWeek % 7 });
  const end = last.add({ days: 6 - (last.dayOfWeek % 7) });
  const count = start.until(end, { largestUnit: 'days' }).days + 1;
  const days = Array.from({ length: count }, (_, i) => start.add({ days: i }));
  return Array.from({ length: count / 7 }, (_, w) => days.slice(w * 7, w * 7 + 7));
}

/**
 * A month as weeks of seven day cells, Sunday first (rows are plain `row`s, so they flip with RTL). A cell shows the
 * day number and up to three dots in the types' colours, then "+N". Days of the neighbouring months fill the grid
 * greyed, with no marks, and cannot be pressed. Today is outlined.
 */
export function MonthGrid({
  year,
  month,
  appts,
  onDay,
}: {
  year: number;
  month: number;
  appts: readonly Appointment[];
  onDay: (d: PlainDate) => void;
}) {
  const { t, lang } = useLocale();
  const { colors } = useTheme();
  const dateText = useDateText();
  const today = todayLocal();
  const weeks = useMemo(() => weeksOf(year, month), [year, month]);
  // The month's own days only (at most 31): the neighbours' days carry no marks.
  const monthStart = Temporal.PlainDate.from({ year, month, day: 1 });
  const { byDay: observed } = useObservances(
    monthStart.toString(),
    monthStart.with({ day: monthStart.daysInMonth }).toString(),
  );
  const byDay = useMemo(() => {
    const map = new Map<string, Appointment[]>();
    for (const a of appts) {
      const key = localDate(a.starts_at).toString();
      map.set(key, [...(map.get(key) ?? []), a]);
    }
    return map;
  }, [appts]);

  return (
    <View testID="month-grid" style={styles.grid}>
      <View style={styles.row}>
        {[0, 1, 2, 3, 4, 5, 6].map((i) => (
          <View key={i} testID={`month-head-${i}`} style={styles.head}>
            <Text variant="muted" style={styles.headText}>
              {t(`appointments.weekdayLetter.${i}` as 'appointments.weekdayLetter.0')}
            </Text>
          </View>
        ))}
      </View>
      {weeks.map((week) => (
        <View key={week[0]!.toString()} style={styles.row}>
          {week.map((d) => {
            const key = d.toString();
            const inMonth = d.year === year && d.month === month;
            const list = inMonth ? (byDay.get(key) ?? []) : [];
            const count = list.length;
            const countText =
              count === 0 ? t('calendar.empty.day') : count === 1 ? t('calendar.countOne') : t('calendar.count', { n: count });
            const isToday = d.equals(today);
            const names = inMonth ? (observed.get(key) ?? []).map((o) => observanceLabel(o, lang)) : [];
            return (
              <Pressable
                key={key}
                testID={`month-day-${key}`}
                accessibilityRole="button"
                accessibilityLabel={
                  inMonth ? `${dateText.day(d)}, ${countText}${names.length ? `, ${names.join(', ')}` : ''}` : dateText.day(d)
                }
                accessibilityState={{ disabled: !inMonth }}
                disabled={!inMonth}
                onPress={() => onDay(d)}
                style={[
                  styles.cell,
                  { borderColor: isToday ? colors.text : colors.border, borderWidth: isToday ? 2 : StyleSheet.hairlineWidth },
                  !inMonth && styles.outside,
                ]}
              >
                <Text style={{ color: inMonth ? colors.text : colors.muted, fontWeight: isToday ? '700' : '400' }}>
                  <Ltr>{d.day}</Ltr>
                </Text>
                {count > 0 || names.length > 0 ? (
                  <View style={styles.dots}>
                    {names.length > 0 ? (
                      <View testID={`month-obs-${key}`} style={[styles.obs, { borderColor: colors.muted }]} />
                    ) : null}
                    {list.slice(0, MAX_DOTS).map((a, i) => (
                      <View
                        key={a.id + i}
                        testID={`month-dot-${key}`}
                        style={[styles.dot, { backgroundColor: look(colors, a).bar }]}
                      />
                    ))}
                    {count > MAX_DOTS ? (
                      <Text style={[styles.more, { color: colors.muted }]}>{`+${count - MAX_DOTS}`}</Text>
                    ) : null}
                  </View>
                ) : null}
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { gap: 4 },
  row: { flexDirection: 'row' },
  head: { flex: 1, alignItems: 'center', minHeight: 24, justifyContent: 'center' },
  headText: { fontSize: 13, lineHeight: 18 },
  cell: {
    flex: 1,
    minHeight: 52,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    borderRadius: radius.m,
    paddingVertical: 4,
  },
  outside: { opacity: 0.4 },
  dots: { flexDirection: 'row', alignItems: 'center', gap: 2, flexWrap: 'wrap', justifyContent: 'center' },
  dot: { width: 6, height: 6, borderRadius: radius.pill },
  obs: { width: 6, height: 6, borderRadius: radius.pill, borderWidth: 1.5 },
  more: { fontSize: 10, lineHeight: 12 },
});
