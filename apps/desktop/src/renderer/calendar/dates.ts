import { useMemo } from 'react';
import type { PlainDate } from '@omni/client-core';
import type { StringKey } from '@omni/strings';
import { useLocale } from '../app/Providers';

/** Numbers stay left to right inside right-to-left text. */
const ltr = (n: number) => `⁦${n}⁩`;

/** Dates as words ("יום שני, 3 בנובמבר"), never `YYYY-MM-DD` (D237). Weekday 0 is Sunday. */
export function useDateText() {
  const { t } = useLocale();
  return useMemo(() => {
    const month = (m: number) => t(`calendar.month.${m}` as StringKey);
    const weekday = (d: PlainDate) => t(`hours.weekday.${d.dayOfWeek % 7}` as StringKey);
    return {
      weekday,
      dayNumber: (d: PlainDate) => ltr(d.day),
      day: (d: PlainDate) => t('calendar.dayHeading', { weekday: weekday(d), day: ltr(d.day), month: month(d.month) }),
      long: (d: PlainDate) => t('calendar.longDate', { day: ltr(d.day), month: month(d.month), year: ltr(d.year) }),
      month: (year: number, m: number) => t('calendar.monthYear', { month: month(m), year: ltr(year) }),
      week: (days: readonly PlainDate[]) => {
        const first = days[0]!;
        const last = days[days.length - 1]!;
        if (first.year !== last.year) {
          return t('calendar.weekAcrossYears', {
            from: ltr(first.day),
            fromMonth: month(first.month),
            fromYear: ltr(first.year),
            to: ltr(last.day),
            toMonth: month(last.month),
            toYear: ltr(last.year),
          });
        }
        if (first.month !== last.month) {
          return t('calendar.weekAcrossMonths', {
            from: ltr(first.day),
            fromMonth: month(first.month),
            to: ltr(last.day),
            toMonth: month(last.month),
            year: ltr(last.year),
          });
        }
        return t('calendar.weekSameMonth', {
          from: ltr(first.day),
          to: ltr(last.day),
          month: month(first.month),
          year: ltr(first.year),
        });
      },
    };
  }, [t]);
}
