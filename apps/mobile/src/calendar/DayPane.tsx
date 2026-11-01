import { useMemo } from 'react';
import type { Appointment, FreeWindow } from '@omni/api-contract';
import { useErrorText } from '../auth/errors';
import { DayTimeline, END_HOUR, PX_PER_HOUR, START_HOUR } from '../appointments/DayTimeline';
import { layoutDay, type LayoutItem } from '../appointments/layout';
import { addDays, localDate, todayLocal, weekOf, type PlainDate } from '../appointments/time';
import { WeekStrip } from '../appointments/WeekStrip';
import { useLocale } from '../i18n/LocaleProvider';
import { Banner } from '../ui/Banner';
import { PeriodHeader } from '../ui/PeriodHeader';
import { Text } from '../ui/Text';
import { useDateText } from './dates';
import { ObservanceRow } from './ObservanceRow';
import { useObservances } from './useObservances';

const NO_FREE: readonly FreeWindow[] = [];

/**
 * The Day view for every role: the week header and strip, then one day on the timeline. Staff pass free windows and a
 * way to book them; a member passes neither and sees their own appointments only (ruling 8). `appts` undefined means
 * "not loaded yet", so the empty line only shows for a loaded, empty day.
 */
export function DayPane({
  selected,
  onSelect,
  appts,
  free = NO_FREE,
  error,
  party,
  onAppt,
  onFree,
}: {
  selected: PlainDate;
  onSelect: (d: PlainDate) => void;
  appts: readonly Appointment[] | undefined;
  free?: readonly FreeWindow[];
  error?: unknown;
  party?: 'member' | 'provider';
  onAppt: (id: string) => void;
  onFree?: ((startsAt: string, item: LayoutItem) => void) | undefined;
}) {
  const { t } = useLocale();
  const errorText = useErrorText();
  const dateText = useDateText();
  const today = todayLocal();
  const days = weekOf(selected);
  const { byDay } = useObservances(days[0]!.toString(), days[6]!.toString());

  const layout = useMemo(
    () =>
      layoutDay(selected, appts ?? [], free, { startHour: START_HOUR, endHour: END_HOUR, pxPerHour: PX_PER_HOUR }),
    [selected, appts, free],
  );
  const emptyDay = appts !== undefined && !appts.some((a) => localDate(a.starts_at).equals(selected));

  return (
    <>
      <PeriodHeader
        testID="week-header"
        title={dateText.week(days)}
        prevLabel={t('appointments.prevWeek')}
        nextLabel={t('appointments.nextWeek')}
        onPrev={() => onSelect(addDays(selected, -7))}
        onNext={() => onSelect(addDays(selected, 7))}
        onToday={days.some((d) => d.equals(today)) ? undefined : () => onSelect(today)}
      />
      <WeekStrip days={days} selected={selected} onSelect={onSelect} />
      <ObservanceRow day={selected} observances={byDay.get(selected.toString())} />
      {error ? <Banner kind="error" message={errorText(error)} testID="calendar-error" /> : null}
      {emptyDay ? (
        <Text variant="muted" testID="day-empty">
          {t('calendar.empty.day')}
        </Text>
      ) : null}
      {layout.hiddenBefore > 0 ? (
        <Text variant="muted" testID="hidden-before">
          {t('appointments.hiddenBefore', { n: layout.hiddenBefore })}
        </Text>
      ) : null}
      <DayTimeline day={selected} items={layout.items} onAppt={onAppt} onFree={onFree} party={party ?? 'member'} />
      {layout.hiddenAfter > 0 ? (
        <Text variant="muted" testID="hidden-after">
          {t('appointments.hiddenAfter', { n: layout.hiddenAfter })}
        </Text>
      ) : null}
    </>
  );
}
