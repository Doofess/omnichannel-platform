import type { FreeWindow } from '@omni/api-contract';
import { localDateOf, offeredStarts, PILOT_TIME_ZONE, type Window } from '@omni/booking-domain';
import { Temporal } from 'temporal-polyfill';

export type DaySlot = { startsAt: string; state: 'draft' | 'published_locked' };

function toWindow(w: FreeWindow): Window {
  return {
    startsAt: Temporal.Instant.from(w.starts_at),
    endsAt: Temporal.Instant.from(w.ends_at),
    periodId: w.period_id,
    periodVersion: w.period_version,
    state: w.state === 'draft' ? 'draft' : 'published_locked',
    windowId: w.window_id ?? null,
  };
}

/**
 * Bookable start times on the :00/:30 grid for a duration, grouped by Jerusalem date. The server has already applied
 * the member notice to the windows, so none is applied here.
 */
export function startsByDay(
  free: readonly FreeWindow[],
  durationMinutes: number,
  now: Temporal.Instant,
): Map<string, DaySlot[]> {
  const out = new Map<string, DaySlot[]>();
  const starts = offeredStarts(free.map(toWindow), durationMinutes, {
    now,
    minNoticeHours: null,
    gridMinutes: 30,
    timeZone: PILOT_TIME_ZONE,
  });
  for (const s of starts) {
    const key = localDateOf(s.startsAt, PILOT_TIME_ZONE).toString();
    const list = out.get(key) ?? [];
    list.push({ startsAt: s.startsAt.toString(), state: s.window.state });
    out.set(key, list);
  }
  return out;
}
