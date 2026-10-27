import { useEffect, useRef } from 'react';
import { Pressable, ScrollView, StyleSheet, View, type ScrollViewInstance } from 'react-native';
import { Temporal } from 'temporal-polyfill';
import { PILOT_TIME_ZONE } from '@omni/booking-domain';
import { useLocale } from '../i18n/LocaleProvider';
import { useMotionPrefs } from '../theme/motion';
import { useTheme } from '../theme/ThemeProvider';
import { radius } from '../theme/tokens';
import { Ltr } from '../ui/Ltr';
import { Text } from '../ui/Text';
import { ColourBar } from './ColourBar';
import { look } from './colour';
import type { LayoutItem } from './layout';
import { formatRange, todayLocal, type PlainDate } from './time';

// The widest regular branch hours (D150), the same for every day (ruling 4).
export const START_HOUR = 6;
export const END_HOUR = 23;
export const PX_PER_HOUR = 64;
const LABEL_WIDTH = 48;
const HEIGHT = (END_HOUR - START_HOUR) * PX_PER_HOUR;

/** The type colour as a 16% tint; anything that is not #RRGGBB falls back to the surface. */

function currentTop(day: PlainDate): number | null {
  const now = Temporal.Now.instant().toZonedDateTimeISO(PILOT_TIME_ZONE);
  if (!now.toPlainDate().equals(day)) return null;
  const minutes = now.hour * 60 + now.minute;
  return Math.min(Math.max(((minutes - START_HOUR * 60) * PX_PER_HOUR) / 60, 0), HEIGHT);
}

/**
 * One day on a vertical time axis: appointment blocks (tinted fill, solid leading bar) and free time (dashed outline,
 * with a "+"). Hour labels sit on the start edge. It scrolls once per day to the first block or gap, or to the current
 * time today; with reduced motion the jump is not animated.
 */
export function DayTimeline({
  day,
  items,
  onAppt,
  onFree,
  party = 'member',
}: {
  day: PlainDate;
  items: LayoutItem[];
  onAppt: (id: string) => void;
  /** Absent when the viewer may not book this provider: free time is still shown, as a label only. */
  onFree?: ((startsAt: string, item: LayoutItem) => void) | undefined;
  /** Whom a block names: the member (staff) or the provider (a member's own timeline). */
  party?: 'member' | 'provider';
}) {
  const { t, lang } = useLocale();
  const { colors } = useTheme();
  const { reduceMotion } = useMotionPrefs();
  const scroller = useRef<ScrollViewInstance>(null);
  const scrolledFor = useRef<string | null>(null);

  const dayKey = day.toString();
  const firstTop = items[0]?.top ?? null;
  useEffect(() => {
    const key = `${dayKey}|${firstTop !== null}`;
    if (scrolledFor.current === key) return;
    const target = currentTop(day) ?? firstTop;
    if (target === null) return;
    scrolledFor.current = key;
    scroller.current?.scrollTo({ y: Math.max(target - PX_PER_HOUR / 2, 0), animated: !reduceMotion });
  }, [day, dayKey, firstTop, reduceMotion]);

  const hours = Array.from({ length: END_HOUR - START_HOUR + 1 }, (_, i) => START_HOUR + i);

  return (
    <ScrollView ref={scroller} testID="day-timeline" style={styles.scroll} nestedScrollEnabled>
      <View style={[styles.canvas, { height: HEIGHT }]}>
        {hours.map((h) => (
          <View key={h} style={[styles.hourRow, { top: (h - START_HOUR) * PX_PER_HOUR }]} pointerEvents="none">
            <View style={styles.labelGap} />
            <View style={[styles.line, { backgroundColor: colors.border }]} />
          </View>
        ))}
        {/* outside the 1 dp rows: Android cuts a child at its parent's edge */}
        {hours.map((h) => (
          <Text
            key={h}
            variant="muted"
            style={[styles.hourLabel, { top: (h - START_HOUR) * PX_PER_HOUR }]}
            testID={`hour-label-${h}`}
          >
            <Ltr>{`${String(h).padStart(2, '0')}:00`}</Ltr>
          </Text>
        ))}
        <View style={styles.track}>
          {items.map((item) => {
            const range = formatRange(item.startsAt, item.endsAt);
            const pos = { top: item.top, height: Math.max(item.height, 28) };
            if (item.kind === 'free') {
              const label = t(item.state === 'draft' ? 'appointments.freeDraft' : 'appointments.free');
              if (!onFree) {
                return (
                  <View
                    key={`free-${item.id}`}
                    testID={`free-${item.id}`}
                    accessible
                    accessibilityLabel={`${label}, ${range}`}
                    style={[styles.block, styles.free, pos, { borderColor: colors.border }]}
                  >
                    <Text variant="muted" style={styles.freeText} numberOfLines={1}>
                      {label}
                    </Text>
                  </View>
                );
              }
              return (
                <Pressable
                  key={`free-${item.id}`}
                  testID={`free-${item.id}`}
                  accessibilityRole="button"
                  accessibilityLabel={`${label}, ${range}`}
                  onPress={() => onFree(item.startsAt, item)}
                  style={[styles.block, styles.free, pos, { borderColor: colors.border }]}
                >
                  <Text variant="muted" style={styles.freeText} numberOfLines={1}>
                    {label}
                  </Text>
                  <Text variant="muted" accessibilityElementsHidden importantForAccessibility="no">
                    +
                  </Text>
                </Pressable>
              );
            }
            const a = item.appt!;
            const typeName = lang === 'en' ? (a.type.name_en ?? a.type.name_he) : a.type.name_he;
            const who =
              party === 'provider'
                ? (a.provider.display_name ?? '')
                : [a.member.display_name, a.partner_display_name].filter(Boolean).join(' + ');
            const tags = [
              a.status === 'cancelled' ? t('appointments.cancelled') : null,
              a.history ? t('appointments.historyTag') : null,
            ].filter(Boolean);
            const { cancelled, fill, bar } = look(colors, a);
            return (
              <Pressable
                key={`appt-${item.id}`}
                testID={`appt-block-${item.id}`}
                accessibilityRole="button"
                accessibilityLabel={[range, who, typeName, ...tags].join(', ')}
                onPress={() => onAppt(item.id)}
                style={[styles.block, styles.appt, pos, { backgroundColor: fill }]}
              >
                <ColourBar testID={`appt-block-bar-${item.id}`} color={bar} cancelled={cancelled} />
                <View style={styles.body}>
                  <Text style={styles.time} numberOfLines={1}>
                    <Ltr>{range}</Ltr>
                    {who ? `  ${who}` : ''}
                  </Text>
                  <Text numberOfLines={1} style={cancelled ? styles.struck : undefined}>
                    {[typeName, ...tags].join(' · ')}
                  </Text>
                </View>
              </Pressable>
            );
          })}
        </View>
      </View>
    </ScrollView>
  );
}

// Labels and the track are positioned with logical `start`, so Hebrew puts the hour labels on the right.
const styles = StyleSheet.create({
  scroll: { flex: 1 },
  canvas: { position: 'relative' },
  hourRow: { position: 'absolute', start: 0, end: 0, flexDirection: 'row', alignItems: 'center', height: 1 },
  labelGap: { width: LABEL_WIDTH },
  hourLabel: { position: 'absolute', start: 0, width: LABEL_WIDTH, fontSize: 12, lineHeight: 20, textAlign: 'center', marginTop: -10 },
  line: { flex: 1, height: StyleSheet.hairlineWidth },
  track: { position: 'absolute', top: 0, bottom: 0, start: LABEL_WIDTH, end: 0 },
  block: { position: 'absolute', start: 0, end: 0, borderRadius: radius.s, overflow: 'hidden' },
  appt: { flexDirection: 'row' },
  struck: { textDecorationLine: 'line-through' },
  body: { flex: 1, paddingHorizontal: 8, paddingVertical: 2, justifyContent: 'center' },
  time: { fontWeight: '700', fontSize: 13, lineHeight: 18 },
  free: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    borderWidth: 1,
    borderStyle: 'dashed',
  },
  freeText: { flex: 1 },
});
