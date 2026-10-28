import { useMemo, type CSSProperties } from 'react';
import type { Appointment, Observance } from '@omni/api-contract';
import { formatTime, localDate, weeksOfMonth, type PlainDate, type PlainYearMonth } from '@omni/client-core';
import { useLocale } from '../app/Providers';
import { appointmentHue } from './AppointmentBlock';
import { useDateText } from './dates';
import { observanceLabel, observancesOn } from './observances';

/** Chips drawn in one cell before "+N more". A fixed count, so the cell reads the same at any window size. */
export const MAX_CHIPS = 3;

const byStart = (a: Appointment, b: Appointment) => Date.parse(a.starts_at) - Date.parse(b.starts_at) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * A month as weeks of seven day cells, Sunday first. Each cell lists its appointments as chips (time, then the member)
 * with a start edge in the appointment's colour. The neighbouring months' days fill the ends, muted. A chip opens the
 * details; the day number and "+N more" open that day. There is no drag and no booking from an empty cell here.
 */
export function MonthView({
  month,
  appts,
  observances,
  today,
  selectedId,
  onOpen,
  onDay,
}: {
  month: PlainYearMonth;
  appts: readonly Appointment[];
  observances: readonly Observance[];
  today: PlainDate;
  selectedId: string | null;
  onOpen: (id: string) => void;
  onDay: (day: PlainDate) => void;
}) {
  const { t, lang } = useLocale();
  const dateText = useDateText();
  const weeks = useMemo(() => weeksOfMonth(month.year, month.month), [month.year, month.month]);
  // Bucketed by the Asia/Jerusalem start date, never the device's, and in start order.
  const byDay = useMemo(() => {
    const map = new Map<string, Appointment[]>();
    for (const a of [...appts].sort(byStart)) {
      const key = localDate(a.starts_at).toString();
      map.set(key, [...(map.get(key) ?? []), a]);
    }
    return map;
  }, [appts]);

  return (
    <div className="mv" data-testid="month-view" style={{ '--weeks': weeks.length } as CSSProperties}>
      <div className="mv-head">
        {weeks[0]!.map((d) => (
          <span key={d.dayOfWeek} className="mv-weekday">
            {dateText.weekday(d)}
          </span>
        ))}
      </div>
      {weeks.map((week) => (
        <div key={week[0]!.toString()} className="mv-week">
          {week.map((d) => {
            const key = d.toString();
            const outside = d.year !== month.year || d.month !== month.month;
            const isToday = d.equals(today);
            const list = byDay.get(key) ?? [];
            const names = observancesOn(key, observances).map((o) => observanceLabel(o, lang));
            const hidden = list.length - MAX_CHIPS;
            return (
              <div key={key} className="mv-cell" data-month-cell={key} data-outside={outside || undefined} data-today={isToday || undefined}>
                <div className="mv-top">
                  <button type="button" className="mv-daybtn" data-day-btn aria-label={dateText.day(d)} onClick={() => onDay(d)}>
                    {dateText.dayNumber(d)}
                  </button>
                  {names.map((n) => (
                    <span key={n} className="mv-obs" title={n}>
                      {n}
                    </span>
                  ))}
                </div>
                {list.slice(0, MAX_CHIPS).map((a) => {
                  const time = formatTime(a.starts_at);
                  const name = a.member.display_name ?? '—';
                  return (
                    <button
                      key={a.id}
                      type="button"
                      className={`mv-chip${a.status === 'cancelled' ? ' mv-chip-cancelled' : ''}`}
                      style={{ '--hue': appointmentHue(a) } as CSSProperties}
                      data-appt={a.id}
                      aria-label={`${name}, ${time}`}
                      aria-pressed={a.id === selectedId}
                      onClick={() => onOpen(a.id)}
                    >
                      <bdi className="mv-time" dir="ltr" data-chip-time>
                        {time}
                      </bdi>
                      <span className="mv-name" dir="auto" data-chip-name>
                        {name}
                      </span>
                    </button>
                  );
                })}
                {hidden > 0 ? (
                  <button type="button" className="mv-more" data-more onClick={() => onDay(d)}>
                    {t('calendar.moreCount', { n: hidden })}
                  </button>
                ) : null}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
