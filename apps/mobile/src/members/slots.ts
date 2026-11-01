import type { StringKey } from '@omni/strings';

// Pure helpers for standing weekly times. Weekday 0 is Sunday and `local_time` is shown as sent: nothing here reads a
// Date, so the device zone, locale and first day of week cannot change a label (plan 19 Review Focus 5).

export type SlotLike = { weekday: number; local_time: string; duration_minutes: number };
type Translate = (k: StringKey, args?: Record<string, string | number>) => string;

export const MIN_MINUTES = 15;
export const MAX_MINUTES = 240;
export const STEP_MINUTES = 15;

const pad = (n: number) => String(n).padStart(2, '0');

/** The 30-minute grid a standing time may start on (D169): '06:00' to '22:30', 34 entries. */
export function gridTimes(): string[] {
  const out: string[] = [];
  for (let m = 6 * 60; m <= 22 * 60 + 30; m += 30) out.push(`${pad(Math.floor(m / 60))}:${pad(m % 60)}`);
  return out;
}

/** The nearest multiple of 15 inside 15..240. */
export function clampMinutes(n: number): number {
  const stepped = Math.round(n / STEP_MINUTES) * STEP_MINUTES;
  return Math.min(MAX_MINUTES, Math.max(MIN_MINUTES, stepped));
}

/** "יום א׳ 19:00 · 60 דקות" (Hebrew) or "Sun 19:00 · 60 min". */
export function formatSlot(slot: SlotLike, t: Translate): string {
  const day = t(`appointments.weekdayShort.${slot.weekday}` as StringKey);
  return `${day} ${slot.local_time} · ${t('standing.slotMinutes', { n: slot.duration_minutes })}`;
}
