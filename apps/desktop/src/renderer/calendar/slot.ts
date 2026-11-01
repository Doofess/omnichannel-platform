import { PILOT_TIME_ZONE } from '@omni/booking-domain';
import type { PlainDate } from '@omni/client-core';

export const SLOT_MINUTES = 30;

/**
 * Minutes from local midnight of the 30-minute slot under `y` pixels from the top of a day column, or null when
 * the point is outside the drawn hours (before the first hour line or at or after the last).
 */
export function minutesAtY(y: number, startHour: number, endHour: number, pxPerHour: number): number | null {
  const raw = startHour * 60 + (y / pxPerHour) * 60;
  const floored = Math.floor(raw / SLOT_MINUTES) * SLOT_MINUTES;
  return floored < startHour * 60 || floored >= endHour * 60 ? null : floored;
}

/**
 * The instant of a wall-clock time in Asia/Jerusalem. Never the PC's zone (Review Focus 1); a time that does not
 * exist on the spring-forward day moves forward ('compatible'), as the server reads it.
 */
export function slotInstant(date: PlainDate, minutes: number): string {
  return date
    .toPlainDateTime({ hour: Math.floor(minutes / 60), minute: minutes % 60 })
    .toZonedDateTime(PILOT_TIME_ZONE, { disambiguation: 'compatible' })
    .toInstant()
    .toString();
}
