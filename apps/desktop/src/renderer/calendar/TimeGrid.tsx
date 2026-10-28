import { useMemo, useState, type CSSProperties, type KeyboardEvent, type MouseEvent } from 'react';
import type { Appointment, Observance } from '@omni/api-contract';
import { lanesOf, layoutDay, minutesFromDayStart, type PlainDate } from '@omni/client-core';
import { useLocale } from '../app/Providers';
import { AppointmentBlock, MIN_BLOCK } from './AppointmentBlock';
import { useDateText } from './dates';
import { observanceLabel, observancesOn } from './observances';
import { minutesAtY, SLOT_MINUTES } from './slot';

/** 06:00 to 23:00: the widest regular branch hours (D153). Later and earlier appointments are counted, not drawn. */
export const START_HOUR = 6;
export const END_HOUR = 23;
export const PX_PER_HOUR = 56;
const HOURS = Array.from({ length: END_HOUR - START_HOUR }, (_, i) => START_HOUR + i);
const pad = (n: number) => String(n).padStart(2, '0');
const FIRST_SLOT = START_HOUR * 60;
const LAST_SLOT = END_HOUR * 60 - SLOT_MINUTES;
/** Where the keyboard cursor of an empty-slot layer starts: the middle of the working morning. */
const CURSOR_START = 9 * 60;
const clockText = (minutes: number) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;

/**
 * The time grid shared by the day and week views: an hour gutter on the start edge, then one column per day. Every
 * position comes from the client-core helpers, which read wall-clock time in Asia/Jerusalem, so a 25-hour day keeps
 * its 17 hour rows and a 09:00 block sits on the 09:00 line whatever the PC's time zone is.
 */
export function TimeGrid({
  days,
  appts,
  observances,
  today,
  nowIso,
  selectedId,
  onOpen,
  onDay,
  onSlot,
}: {
  days: readonly PlainDate[];
  appts: readonly Appointment[];
  observances: readonly Observance[];
  today: PlainDate;
  nowIso: string;
  selectedId: string | null;
  onOpen: (id: string) => void;
  onDay?: ((d: PlainDate) => void) | undefined;
  /** An empty time was chosen: the day and the minutes from local midnight, floored to 30. */
  onSlot?: ((day: PlainDate, minutes: number) => void) | undefined;
}) {
  const { t, lang } = useLocale();
  const dateText = useDateText();

  const columns = useMemo(
    () =>
      days.map((d) => {
        const layout = layoutDay(d, appts, [], { startHour: START_HOUR, endHour: END_HOUR, pxPerHour: PX_PER_HOUR });
        return { day: d, laned: lanesOf(layout.items, MIN_BLOCK), before: layout.hiddenBefore, after: layout.hiddenAfter };
      }),
    [days, appts],
  );

  // The keyboard cursor of the empty-slot layer that has focus: Up and Down move it by 30 minutes, Enter chooses it.
  const [cursor, setCursor] = useState(CURSOR_START);
  const onColumnClick = (day: PlainDate) => (e: MouseEvent<HTMLElement>) => {
    if (!onSlot || e.button !== 0 || e.defaultPrevented) return;
    if (e.target instanceof Element && e.target.closest('[data-appt]')) return; // a block opens its own details
    const minutes = minutesAtY(e.clientY - e.currentTarget.getBoundingClientRect().top, START_HOUR, END_HOUR, PX_PER_HOUR);
    if (minutes !== null) onSlot(day, minutes);
  };
  const onLayerKey = (day: PlainDate) => (e: KeyboardEvent<HTMLElement>) => {
    if (!onSlot || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'ArrowDown') setCursor((c) => Math.min(LAST_SLOT, c + SLOT_MINUTES));
    else if (e.key === 'ArrowUp') setCursor((c) => Math.max(FIRST_SLOT, c - SLOT_MINUTES));
    else if (e.key === 'Enter') onSlot(day, cursor);
    else return;
    e.preventDefault();
  };

  const style = { '--cols': days.length, '--px-hour': `${PX_PER_HOUR}px`, '--hours': END_HOUR - START_HOUR } as CSSProperties;
  return (
    <div className="tg" style={style} data-testid="time-grid">
      <div className="tg-head">
        <div className="tg-corner" />
        {columns.map(({ day, before, after }) => {
          const key = day.toString();
          const isToday = day.equals(today);
          const names = observancesOn(key, observances).map((o) => observanceLabel(o, lang));
          const head = (
            <>
              <span className="tg-weekday">{dateText.weekday(day)}</span>
              <span className={`tg-daynum${isToday ? ' tg-daynum-today' : ''}`}>{dateText.dayNumber(day)}</span>
            </>
          );
          return (
            <div key={key} className="tg-headcell" data-day-head={key} data-today={isToday || undefined}>
              {onDay ? (
                <button type="button" className="tg-daybtn" onClick={() => onDay(day)} aria-label={dateText.day(day)}>
                  {head}
                </button>
              ) : (
                <div className="tg-daybtn tg-daybtn-static" aria-label={dateText.day(day)}>
                  {head}
                </div>
              )}
              {names.map((n) => (
                <span key={n} className="tg-obs">
                  {n}
                </span>
              ))}
              {before > 0 ? (
                <span className="tg-hidden" title={t('appointments.hiddenBefore', { n: before })}>
                  ↑{before}
                </span>
              ) : null}
              {after > 0 ? (
                <span className="tg-hidden" title={t('appointments.hiddenAfter', { n: after })}>
                  ↓{after}
                </span>
              ) : null}
            </div>
          );
        })}
      </div>
      <div className="tg-body">
        <div className="tg-gutter" aria-hidden="true">
          {HOURS.map((h, i) => (
            <bdi key={h} className="tg-hour" dir="ltr" data-hour={pad(h)} style={{ '--i': i } as CSSProperties}>
              {pad(h)}:00
            </bdi>
          ))}
          <bdi className="tg-hour tg-hour-end" dir="ltr" style={{ '--i': HOURS.length } as CSSProperties}>
            {pad(END_HOUR)}:00
          </bdi>
        </div>
        {columns.map(({ day, laned }) => {
          const nowTop = day.equals(today)
            ? ((minutesFromDayStart(nowIso, day) - START_HOUR * 60) * PX_PER_HOUR) / 60
            : null;
          return (
            <div key={day.toString()} className="tg-col" data-day={day.toString()} onClick={onSlot ? onColumnClick(day) : undefined}>
              {onSlot ? (
                <div
                  className="tg-slots"
                  role="slider"
                  tabIndex={0}
                  data-slot-layer={day.toString()}
                  aria-orientation="vertical"
                  aria-valuemin={FIRST_SLOT}
                  aria-valuemax={LAST_SLOT}
                  aria-valuenow={cursor}
                  aria-valuetext={clockText(cursor)}
                  aria-label={t('calendar.slotLayer', { day: dateText.day(day) })}
                  onKeyDown={onLayerKey(day)}
                >
                  <span className="tg-cursor" style={{ '--top': `${((cursor - FIRST_SLOT) * PX_PER_HOUR) / 60}px` } as CSSProperties}>
                    <bdi dir="ltr">{clockText(cursor)}</bdi>
                  </span>
                </div>
              ) : null}
              {laned.map((l) => (
                <AppointmentBlock
                  key={l.item.id}
                  laned={l}
                  name={l.item.appt!.member.display_name ?? '—'}
                  selected={l.item.id === selectedId}
                  onOpen={onOpen}
                />
              ))}
              {nowTop !== null && nowTop >= 0 && nowTop <= (END_HOUR - START_HOUR) * PX_PER_HOUR ? (
                <div className="tg-now" style={{ '--top': `${nowTop}px` } as CSSProperties} data-testid="now-line" />
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
