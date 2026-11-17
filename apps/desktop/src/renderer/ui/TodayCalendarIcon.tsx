import { todayLocal } from '@omni/client-core';
import { useEffect, useState } from 'react';
import { Temporal } from 'temporal-polyfill';
import { Icon } from './Icon';

/** Where the day number sits on the icon's 256 grid, and how big it is: the same numbers as the phone app (`TodayCalendarIcon.kt`). */
export const TODAY_ICON_CENTRE_X = 128;
export const TODAY_ICON_CENTRE_Y = 152;
export const TODAY_ICON_FONT = 96;

const RECHECK_MS = 60_000;

/** The day of the month in Israel, 1 to 31 and in Western digits, whatever the PC's zone or the language. */
export function dayOfMonthInIsrael(now: Date): number {
  return todayLocal(Temporal.Instant.fromEpochMilliseconds(now.getTime())).day;
}

/** Today's day of the month in Israel, read again every minute: a new day shows up to a minute after midnight, and a PC that slept catches up. */
export function useTodayDay(): number {
  const [day, setDay] = useState(() => dayOfMonthInIsrael(new Date()));
  useEffect(() => {
    const timer = setInterval(() => setDay(dayOfMonthInIsrael(new Date())), RECHECK_MS);
    return () => clearInterval(timer);
  }, []);
  return day;
}

/** The calendar page with the day of the month on it (D445), in the icon's colour. The number is decoration, as the icon is. */
export function TodayCalendarIcon({ day, size = 20 }: { day: number; size?: number }) {
  return (
    <Icon name="calendar-blank" size={size} day={day}>
      <text
        x={TODAY_ICON_CENTRE_X}
        y={TODAY_ICON_CENTRE_Y}
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={TODAY_ICON_FONT}
        fontWeight={700}
      >
        {day}
      </text>
    </Icon>
  );
}
