import type { Appointment, Observance } from '@omni/api-contract';
import { useEffect, useMemo, useRef } from 'react';
import { Pressable, ScrollView, StyleSheet, View, type ScrollViewInstance } from 'react-native';
import { Temporal } from 'temporal-polyfill';
import { PILOT_TIME_ZONE } from '@omni/booking-domain';
import { END_HOUR, START_HOUR } from '../appointments/DayTimeline';
import { look } from '../appointments/colour';
import { layoutDay } from '../appointments/layout';
import { formatRange, formatTime, todayLocal, type PlainDate } from '../appointments/time';
import { useLocale } from '../i18n/LocaleProvider';
import { useMotionPrefs } from '../theme/motion';
import { useTheme } from '../theme/ThemeProvider';
import { radius } from '../theme/tokens';
import { Ltr } from '../ui/Ltr';
import { Text } from '../ui/Text';
import { useDateText } from './dates';
import { lanesOf } from './lanes';
import { observanceLabel } from './observanceText';
import { useObservances } from './useObservances';

const PX_PER_HOUR = 48;
const HOUR_WIDTH = 32;
const HEIGHT = (END_HOUR - START_HOUR) * PX_PER_HOUR;
/** A block shows its start time only when it is tall enough to hold a line of text. */
const TIME_MIN_HEIGHT = 24;
const NAME_MIN_HEIGHT = 40;
const MIN_BLOCK = 32; // the shortest a block is drawn, so a half-hour session is a target a finger can find (D237)
const TOUCH_TARGET = 44;
// One all-day observance bar: one line for a span, two for a single day ("ערב יום כיפור" is wider than a column).
const BAR_ROW_ONE = 20;
const BAR_ROW_TWO = 32;

/** The type colour as a 16% tint; anything that is not #RRGGBB falls back to the surface. */

function currentTop(): number {
  const now = Temporal.Now.instant().toZonedDateTimeISO(PILOT_TIME_ZONE);
  const minutes = now.hour * 60 + now.minute;
  return Math.min(Math.max(((minutes - START_HOUR * 60) * PX_PER_HOUR) / 60, 0), HEIGHT);
}

/**
 * A week as a Google-style time grid (ruling 8): an hour column on the start edge, then seven day columns, Sunday
 * first. Rows are plain `row`s, so React Native flips them with the layout direction (Sunday at the right in Hebrew).
 * Appointments only; free time stays in the Day view. A day heading opens that day; a block opens its appointment.
 * `viewer` decides who a block names: the member for staff, the provider for a member.
 */
export function WeekGrid({
  days,
  appts,
  viewer = 'staff',
  onAppt,
  onDay,
}: {
  days: PlainDate[];
  appts: readonly Appointment[];
  viewer?: 'member' | 'staff';
  onAppt: (id: string) => void;
  onDay: (d: PlainDate) => void;
}) {
  const { t, lang } = useLocale();
  const { colors } = useTheme();
  const { reduceMotion } = useMotionPrefs();
  const dateText = useDateText();
  const { byDay } = useObservances(days[0]?.toString() ?? '', days[days.length - 1]?.toString() ?? '', days.length > 0);
  const today = todayLocal();
  const scroller = useRef<ScrollViewInstance>(null);
  const scrolledFor = useRef<string | null>(null);

  const columns = useMemo(
    () =>
      days.map((d) => {
        const layout = layoutDay(d, appts, [], { startHour: START_HOUR, endHour: END_HOUR, pxPerHour: PX_PER_HOUR });
        return { day: d, laned: lanesOf(layout.items, MIN_BLOCK), before: layout.hiddenBefore, after: layout.hiddenAfter };
      }),
    [days, appts],
  );
  // One bar per observance, clipped to the visible week; overlapping bars take the next row down.
  const bars = useMemo(() => {
    const seen = new Map<string, { o: Observance; from: number; to: number }>();
    days.forEach((d, i) => {
      for (const o of byDay.get(d.toString()) ?? []) {
        const id = `${o.key}-${o.starts_on}`;
        const hit = seen.get(id);
        if (hit) hit.to = i;
        else seen.set(id, { o, from: i, to: i });
      }
    });
    const rowEnds: number[] = [];
    return [...seen.entries()]
      .sort(([, a], [, b]) => a.from - b.from || b.to - a.to)
      .map(([id, b]) => {
        let row = rowEnds.findIndex((end) => end < b.from);
        if (row < 0) row = rowEnds.length;
        rowEnds[row] = b.to;
        return { id, ...b, row };
      });
  }, [days, byDay]);
  const bandRows = bars.reduce((n, b) => Math.max(n, b.row + 1), 0);
  const barRow = bars.some((b) => b.from === b.to) ? BAR_ROW_TWO : BAR_ROW_ONE;

  const hiddenBefore = columns.reduce((n, c) => n + c.before, 0);
  const hiddenAfter = columns.reduce((n, c) => n + c.after, 0);
  const firstTop = columns.reduce<number | null>((m, c) => {
    const top = c.laned[0]?.item.top ?? null;
    return top === null ? m : m === null ? top : Math.min(m, top);
  }, null);

  // Once per week: to the current time when today is in it, else to the first block.
  const weekKey = days[0]?.toString() ?? '';
  const hasToday = days.some((d) => d.equals(today));
  useEffect(() => {
    const key = `${weekKey}|${firstTop !== null}`;
    if (scrolledFor.current === key) return;
    const target = hasToday ? currentTop() : firstTop;
    if (target === null) return;
    scrolledFor.current = key;
    scroller.current?.scrollTo({ y: Math.max(target - PX_PER_HOUR / 2, 0), animated: !reduceMotion });
  }, [weekKey, hasToday, firstTop, reduceMotion]);

  const hours = Array.from({ length: END_HOUR - START_HOUR + 1 }, (_, i) => START_HOUR + i);

  return (
    <View testID="week-grid" style={styles.grid}>
      <View testID="week-head-row" style={styles.headRow}>
        <View style={styles.hourCol} />
        {days.map((d) => {
          const key = d.toString();
          const isToday = d.equals(today);
          const letter = t(`appointments.weekdayLetter.${d.dayOfWeek % 7}` as 'appointments.weekdayLetter.0');
          const names = (byDay.get(key) ?? []).map((o) => observanceLabel(o, lang));
          return (
            <Pressable
              key={key}
              testID={`week-col-${key}`}
              accessibilityRole="button"
              accessibilityLabel={`${dateText.day(d)}${names.length ? `, ${names.join(', ')}` : ''}${isToday ? `, ${t('appointments.today')}` : ''}`}
              onPress={() => onDay(d)}
              style={styles.head}
            >
              <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 18 }}>{letter}</Text>
              <View style={[styles.number, isToday && { backgroundColor: colors.accent }]}>
                <Text style={{ color: isToday ? colors.onAccent : colors.text, fontWeight: '700' }}>
                  <Ltr>{d.day}</Ltr>
                </Text>
              </View>
            </Pressable>
          );
        })}
      </View>
      {bars.length > 0 ? (
        <View testID="week-allday" style={styles.bandRow}>
          <View style={styles.hourCol} />
          <View style={[styles.band, { height: bandRows * barRow }]}>
            {bars.map((b) => (
              <View
                key={b.id}
                testID={`week-obs-${b.id}`}
                accessible
                accessibilityLabel={observanceLabel(b.o, lang)}
                style={[
                  styles.bar,
                  {
                    top: b.row * barRow,
                    height: barRow - 2,
                    start: `${(b.from / days.length) * 100}%`,
                    width: `${((b.to - b.from + 1) / days.length) * 100}%`,
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Text numberOfLines={b.from === b.to ? 2 : 1} style={[styles.barText, { color: colors.muted }]}>
                  {observanceLabel(b.o, lang)}
                </Text>
              </View>
            ))}
          </View>
        </View>
      ) : null}
      {hiddenBefore > 0 ? (
        <Text variant="muted" testID="week-hidden-before">
          {t('appointments.hiddenBefore', { n: hiddenBefore })}
        </Text>
      ) : null}
      <ScrollView ref={scroller} testID="week-scroll" style={styles.fill} nestedScrollEnabled>
        <View testID="week-body-row" style={[styles.bodyRow, { height: HEIGHT }]}>
          <View testID="week-hours" style={styles.hourCol}>
            {hours.map((h) => (
              <Text
                key={h}
                variant="muted"
                style={[styles.hourLabel, { top: (h - START_HOUR) * PX_PER_HOUR }]}
                accessibilityElementsHidden
                importantForAccessibility="no"
              >
                <Ltr>{String(h).padStart(2, '0')}</Ltr>
              </Text>
            ))}
          </View>
          {columns.map(({ day, laned }) => (
            <View
              key={day.toString()}
              testID={`week-body-${day.toString()}`}
              style={[styles.column, { borderColor: colors.border }]}
            >
              {hours.map((h) => (
                <View
                  key={h}
                  pointerEvents="none"
                  style={[styles.line, { top: (h - START_HOUR) * PX_PER_HOUR, backgroundColor: colors.border }]}
                />
              ))}
              {laned.map(({ item, lane, lanes }) => {
                const a = item.appt!;
                const typeName = lang === 'en' ? (a.type.name_en ?? a.type.name_he) : a.type.name_he;
                const who =
                  viewer === 'member'
                    ? (a.provider.display_name ?? '')
                    : [a.member.display_name, a.partner_display_name].filter(Boolean).join(' + ');
                const { cancelled, fill, bar } = look(colors, a);
                const height = Math.max(item.height, MIN_BLOCK);
                // The block grows down from its start time; the touch area reaches 44 px for a short one.
                const slop = Math.max(0, Math.ceil((TOUCH_TARGET - height) / 2));
                return (
                  <Pressable
                    key={item.id}
                    testID={`week-appt-${item.id}`}
                    accessibilityRole="button"
                    accessibilityLabel={[typeName, formatRange(a.starts_at, a.ends_at), who, cancelled ? t('appointments.cancelled') : null]
                      .filter(Boolean)
                      .join(', ')}
                    onPress={() => onAppt(item.id)}
                    hitSlop={{ top: slop, bottom: slop }}
                    style={[
                      styles.block,
                      {
                        top: item.top,
                        height,
                        start: `${(lane / lanes) * 100}%`,
                        width: `${100 / lanes}%`,
                        backgroundColor: fill,
                        borderStartColor: bar,
                        borderStyle: cancelled ? 'dashed' : 'solid',
                      },
                    ]}
                  >
                    {item.height >= TIME_MIN_HEIGHT ? (
                      <Text style={[styles.time, cancelled && styles.struck]} numberOfLines={1}>
                        <Ltr>{formatTime(a.starts_at)}</Ltr>
                      </Text>
                    ) : null}
                    {item.height >= NAME_MIN_HEIGHT && who ? (
                      <Text style={styles.who} numberOfLines={1}>
                        {who}
                      </Text>
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
          ))}
        </View>
      </ScrollView>
      {hiddenAfter > 0 ? (
        <Text variant="muted" testID="week-hidden-after">
          {t('appointments.hiddenAfter', { n: hiddenAfter })}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  // Reaches into the page padding so a day heading is 44 wide even on a narrow phone.
  grid: { flex: 1, marginHorizontal: -12 },
  headRow: { flexDirection: 'row', alignItems: 'center' },
  bodyRow: { flexDirection: 'row' },
  bandRow: { flexDirection: 'row' },
  band: { flex: 1, position: 'relative' },
  bar: {
    position: 'absolute',
    borderRadius: radius.s,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 4,
    justifyContent: 'center',
    overflow: 'hidden',
  },
  barText: { fontSize: 11, lineHeight: 14 },
  hourCol: { width: HOUR_WIDTH },
  hourLabel: { position: 'absolute', start: 0, end: 4, textAlign: 'center', fontSize: 11, lineHeight: 14, marginTop: -7 },
  head: { flex: 1, minHeight: 56, alignItems: 'center', justifyContent: 'center', gap: 2 },
  number: { minWidth: 28, height: 28, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  column: { flex: 1, borderStartWidth: StyleSheet.hairlineWidth, position: 'relative' },
  line: { position: 'absolute', start: 0, end: 0, height: StyleSheet.hairlineWidth },
  block: {
    position: 'absolute',
    borderRadius: radius.s,
    borderStartWidth: 4,
    paddingHorizontal: 2,
    overflow: 'hidden',
  },
  time: { fontWeight: '700', fontSize: 11, lineHeight: 14 },
  struck: { textDecorationLine: 'line-through' },
  who: { fontSize: 10, lineHeight: 13 },
});
