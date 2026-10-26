import { useMemo } from 'react';
import { Temporal } from 'temporal-polyfill';
import type { StringKey } from '@omni/strings';
import { useLocale } from '../i18n/LocaleProvider';
import type { PlainDate } from '../appointments/time';

/** Numbers stay left to right inside right-to-left text. */
const ltr = (n: number) => `\u2066${n}\u2069`;

/** Dates as words ("יום שני, 3 בנובמבר"), never `YYYY-MM-DD` (D237). */
export function useDateText() {
  const { t } = useLocale();
  return useMemo(() => {
    const monthName = (m: number) => t(`calendar.month.${m}` as StringKey);
    return {
      day: (d: PlainDate) =>
        t('calendar.dayHeading', {
          weekday: t(`hours.weekday.${d.dayOfWeek % 7}` as StringKey),
          day: ltr(d.day),
          month: monthName(d.month),
        }),
      long: (d: PlainDate | string) => {
        const p = typeof d === 'string' ? Temporal.PlainDate.from(d) : d;
        return t('calendar.longDate', { day: ltr(p.day), month: monthName(p.month), year: ltr(p.year) });
      },
      month: (year: number, month: number) => t('calendar.monthYear', { month: monthName(month), year: ltr(year) }),
      week: (days: PlainDate[]) => {
        const first = days[0]!;
        const last = days[days.length - 1]!;
        if (first.year !== last.year) {
          return t('calendar.weekAcrossYears', {
            from: ltr(first.day),
            fromMonth: monthName(first.month),
            fromYear: ltr(first.year),
            to: ltr(last.day),
            toMonth: monthName(last.month),
            toYear: ltr(last.year),
          });
        }
        if (first.month !== last.month) {
          return t('calendar.weekAcrossMonths', {
            from: ltr(first.day),
            fromMonth: monthName(first.month),
            to: ltr(last.day),
            toMonth: monthName(last.month),
            year: ltr(last.year),
          });
        }
        return t('calendar.weekSameMonth', {
          from: ltr(first.day),
          to: ltr(last.day),
          month: monthName(first.month),
          year: ltr(first.year),
        });
      },
    };
  }, [t]);
}
