import { useEffect, useState } from 'react';
import { ICONS } from './icons';

/** Where the day number sits on the icon's 256 grid, and how big it is: the same numbers as the phone app (`TodayCalendarIcon.kt`). */
export const TODAY_ICON_CENTRE_X = 128;
export const TODAY_ICON_CENTRE_Y = 152;
export const TODAY_ICON_FONT = 96;

const RECHECK_MS = 60_000;
const DAY_MS = 86_400_000;

const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Jerusalem',
  hourCycle: 'h23',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

function jerusalemParts(now: Date) {
  const all = clock.formatToParts(now);
  const get = (type: string) => Number(all.find((p) => p.type === type)?.value ?? 0);
  return { day: get('day'), h: get('hour') % 24, m: get('minute'), s: get('second'), ms: ((now.getTime() % 1000) + 1000) % 1000 };
}

/** The day of the month in Israel, 1 to 31 and in Western digits, whatever the PC's zone or the language. */
export function dayOfMonthInIsrael(now: Date): number {
  return jerusalemParts(now).day;
}

/** Milliseconds until the next midnight in Israel, always above zero. Counted on the wall clock, so it is an hour off on a night the clocks change: the hook also re-checks every minute. */
function msToNextMidnight(now: Date): number {
  const { h, m, s, ms } = jerusalemParts(now);
  return DAY_MS - (h * 3_600_000 + m * 60_000 + s * 1000 + ms);
}

/** Today's day of the month in Israel, read again at midnight (and at least once a minute, since a timer does not follow a PC that slept). */
export function useTodayDay(): number {
  const [day, setDay] = useState(() => dayOfMonthInIsrael(new Date()));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const arm = () => {
      timer = setTimeout(() => {
        setDay(dayOfMonthInIsrael(new Date()));
        arm();
      }, Math.min(msToNextMidnight(new Date()), RECHECK_MS));
    };
    arm();
    return () => clearTimeout(timer);
  }, []);
  return day;
}

/** The calendar page with the day of the month on it (D445), in the icon's colour. The number is decoration, as the icon is. */
export function TodayCalendarIcon({ day, size = 20 }: { day: number; size?: number }) {
  const { tone, line } = ICONS['calendar-blank'];
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 256 256"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
      data-icon="calendar-blank"
      data-day={day}
    >
      <path d={tone} opacity={0.2} />
      <path d={line} />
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
    </svg>
  );
}
