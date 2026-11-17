import type { TitleIconName } from '../ui/TitleIcon';

export type GreetingKey = 'greeting.morning' | 'greeting.afternoon' | 'greeting.evening' | 'greeting.night';

/** The Home title's icon for each greeting (D440): sunrise, sun, moon behind a cloud, moon. */
export const GREETING_ICON: Record<GreetingKey, TitleIconName> = {
  'greeting.morning': 'wb_twilight',
  'greeting.afternoon': 'wb_sunny',
  'greeting.evening': 'nights_stay',
  'greeting.night': 'bedtime',
};

const HOUR_MS = 3_600_000;
/** Hours (Israel wall time) at which the greeting changes. */
const CHANGES = [5, 12, 17, 22];

const parts = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Jerusalem',
  hourCycle: 'h23',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

function jerusalemClock(now: Date): { h: number; m: number; s: number; ms: number } {
  const all = parts.formatToParts(now);
  const get = (type: string) => Number(all.find((p) => p.type === type)?.value ?? 0);
  return { h: get('hour') % 24, m: get('minute'), s: get('second'), ms: ((now.getTime() % 1000) + 1000) % 1000 };
}

/** The greeting for the hour in Israel: morning 05-11, afternoon 12-16, evening 17-21, night 22-04. */
export function greetingKey(now: Date): GreetingKey {
  const { h } = jerusalemClock(now);
  if (h >= 5 && h < 12) return 'greeting.morning';
  if (h >= 12 && h < 17) return 'greeting.afternoon';
  if (h >= 17 && h < 22) return 'greeting.evening';
  return 'greeting.night';
}

/** Milliseconds until the next 05:00, 12:00, 17:00 or 22:00 in Israel, always above zero. Counted on the wall clock, so it is an hour off on a night the clocks change: the caller also re-checks every minute. */
export function msToNextGreeting(now: Date): number {
  const { h, m, s, ms } = jerusalemClock(now);
  const sinceMidnight = h * HOUR_MS + m * 60_000 + s * 1000 + ms;
  const next = CHANGES.map((c) => c * HOUR_MS).find((c) => c > sinceMidnight) ?? (24 + CHANGES[0]!) * HOUR_MS;
  return next - sinceMidnight;
}
