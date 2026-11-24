import type { Availability, FreeWindow } from '@omni/api-contract';
import { addDays, formatTime, localDate, rangeOf, todayLocal, weekOf, type PlainDate } from '@omni/client-core';
import { startsByDay, type DaySlot } from '@omni/client-core/slots';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Temporal } from 'temporal-polyfill';
import { failureOf, useFailureText, type Failure } from '../app/failure';
import { useT } from '../app/Providers';
import { useDateText } from '../calendar/dates';
import { Banner } from '../ui/Banner';
import { Icon } from '../ui/Icon';
import { RequiredMark } from '../ui/RequiredMark';
import { fetchAvailability, type ActingRole } from './api';
import './appointments.css';

type Props = {
  branchId: string;
  role: ActingRole;
  providerId: string;
  typeId: string;
  durationMinutes: number;
  value: string | null;
  onChange: (startsAt: string) => void;
  initialDate?: PlainDate;
  excludeAppointmentId?: string;
  /** Asks for the week at `durationMinutes` (moving or handing off a session whose length is not the type's default). */
  sendDuration?: boolean;
  /** Offers only published time (a hand-off needs it); draft periods are left out. */
  publishedOnly?: boolean;
  /**
   * Tells whether `value` is among the free starts of the shown week: null while that is not known (loading, no value,
   * or the value is on another week). A parent can hold its confirm button back on `false`.
   */
  onValueFree?: (free: boolean | null) => void;
  /** The red star (D503) after the week title: the picker has no label of its own. */
  required?: boolean;
};

const sundayOf = (d: PlainDate) => weekOf(d)[0]!;

/**
 * Week strip (Sunday to Saturday, back and forward) over the provider's availability, with the free starts of the
 * chosen day as buttons (phone WeekStrip + TimeChips). Draft-period starts say so. It opens on `initialDate`'s week,
 * otherwise on the first week with a free start in the next 30 days (phone `useFirstFreeWeek`); pressing a week, day
 * or time button ends that search. A `value` that is not among the free starts is not selected and gets a note.
 */
export function TimePicker({ branchId, role, providerId, typeId, durationMinutes, value, onChange, initialDate, excludeAppointmentId, sendDuration, publishedOnly, onValueFree, required }: Props) {
  const t = useT();
  const dates = useDateText();
  const failureText = useFailureText();
  const [weekStart, setWeekStart] = useState<PlainDate>(() => sundayOf(initialDate ?? (value ? localDate(value) : todayLocal())));
  const [picked, setPicked] = useState<PlainDate | null>(initialDate ?? (value ? localDate(value) : null));
  const [data, setData] = useState<{ key: string; availability: Availability } | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [noneSoon, setNoneSoon] = useState(false);
  const armed = useRef(initialDate === undefined && value === null);

  const days = useMemo(() => weekOf(weekStart), [weekStart]);
  const inputs = `${branchId}|${role}|${providerId}|${typeId}|${excludeAppointmentId ?? ''}|${sendDuration ? durationMinutes : ''}`;
  const offered = (windows: FreeWindow[]) => (publishedOnly ? windows.filter((w) => w.state === 'published_locked') : windows);
  const key = `${inputs}|${weekStart.toString()}`;

  const query = (from: string, to: string) => ({
    provider_staff_id: providerId,
    appointment_type_id: typeId,
    from,
    to,
    ...(excludeAppointmentId ? { exclude_appointment_id: excludeAppointmentId } : {}),
    ...(sendDuration ? { duration_minutes: durationMinutes } : {}),
  });

  // The shown week.
  useEffect(() => {
    let live = true;
    const { from, to } = rangeOf(days[0]!, days[6]!);
    void fetchAvailability(branchId, role, query(from, to)).then((r) => {
      if (!live) return;
      setFailure(failureOf(r));
      if (r.ok) setData({ key, availability: r.data });
    });
    return () => {
      live = false;
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps -- `key` holds every input of the query

  // The first free week: one wider look over today ... today + 29, until the first answer or the first press.
  useEffect(() => {
    if (!armed.current) return;
    let live = true;
    const today = todayLocal();
    const { from, to } = rangeOf(today, addDays(today, 29));
    void fetchAvailability(branchId, role, query(from, to)).then((r) => {
      if (!live || !armed.current) return;
      armed.current = false;
      if (!r.ok) return;
      const first = [...startsByDay(offered(r.data.free_windows), durationMinutes, Temporal.Now.instant()).keys()].sort()[0];
      if (first === undefined) {
        setNoneSoon(true);
        return;
      }
      const day = Temporal.PlainDate.from(first);
      setWeekStart(sundayOf(day));
      setPicked(day);
    });
    return () => {
      live = false;
    };
  }, [inputs]); // eslint-disable-line react-hooks/exhaustive-deps

  const loaded = data !== null && data.key === key;
  const byDay = useMemo(
    () => (loaded ? startsByDay(offered(data.availability.free_windows), durationMinutes, Temporal.Now.instant()) : new Map<string, DaySlot[]>()),
    [data, loaded, durationMinutes, publishedOnly], // eslint-disable-line react-hooks/exhaustive-deps -- `offered` only reads `publishedOnly`
  );
  const selectedDay = picked && days.some((d) => d.equals(picked)) ? picked : (days.find((d) => byDay.has(d.toString())) ?? null);
  const starts = selectedDay ? (byDay.get(selectedDay.toString()) ?? []) : [];
  const valueDay = value ? localDate(value) : null;
  const valueFree =
    loaded && value !== null && valueDay !== null && days.some((d) => d.equals(valueDay))
      ? (byDay.get(valueDay.toString()) ?? []).some((s) => s.startsAt === value)
      : null;
  const valueGone = valueFree === false;
  const reportFree = useRef(onValueFree);
  reportFree.current = onValueFree;
  useEffect(() => reportFree.current?.(valueFree), [valueFree]);
  const today = todayLocal();
  const stop = () => {
    armed.current = false;
  };
  const goWeek = (by: number) => {
    stop();
    setWeekStart(addDays(weekStart, by));
    setPicked(null);
  };

  return (
    <div className="time-picker">
      <div className="week-head">
        <button type="button" className="week-nav" aria-label={t('appointments.prevWeek')} onClick={() => goWeek(-7)}>
          <Icon name="caret-left" size={20} />
        </button>
        <span className="week-title">
          <span aria-live="polite">{dates.week(days)}</span>
          {required ? <RequiredMark /> : null}
        </span>
        <button type="button" className="week-nav" aria-label={t('appointments.nextWeek')} onClick={() => goWeek(7)}>
          <Icon name="caret-right" size={20} />
        </button>
      </div>
      <div className="week-strip" role="group" aria-label={dates.week(days)}>
        {days.map((d) => {
          const k = d.toString();
          const none = loaded && !byDay.has(k);
          const on = selectedDay?.equals(d) ?? false;
          return (
            <button
              key={k}
              type="button"
              data-day={k}
              className="week-day"
              aria-pressed={on}
              disabled={none}
              aria-label={`${dates.day(d)}${none ? `, ${t('appointments.noTimes')}` : ''}`}
              onClick={() => {
                stop();
                setPicked(d);
              }}
            >
              <span className="week-day-letter">{t(`appointments.weekdayLetter.${d.dayOfWeek % 7}` as 'appointments.weekdayLetter.0')}</span>
              <span className="week-day-num">{dates.dayNumber(d)}</span>
              {d.equals(today) ? <span className="week-day-today">{t('appointments.today')}</span> : null}
            </button>
          );
        })}
      </div>
      {failure ? <Banner tone="danger">{failureText(failure)}</Banner> : null}
      {noneSoon ? <p className="appt-note">{t('appointments.noTimesAny')}</p> : null}
      {valueGone ? (
        <p className="appt-note" role="status">
          {t('appointments.notFreeNote')}
        </p>
      ) : null}
      <div className="time-chips">
        {starts.map((s) => {
          const on = s.startsAt === value;
          return (
            <button
              key={s.startsAt}
              type="button"
              data-time={s.startsAt}
              className="time-chip"
              aria-pressed={on}
              onClick={() => {
                stop();
                onChange(s.startsAt);
              }}
            >
              <bdi dir="ltr">{formatTime(s.startsAt)}</bdi>
              {s.state === 'draft' ? <span className="time-chip-tag">{t('appointments.draftTag')}</span> : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
