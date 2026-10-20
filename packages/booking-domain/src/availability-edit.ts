import { Temporal } from 'temporal-polyfill';
import type { OffsetWindow, Window } from './availability.js';
import { DomainError } from './errors.js';

/** Wire shape of an availability window: a day offset 0-6 and local HH:mm edges on 15-minute steps (D187). */
export type WindowInput = { day_offset: number; local_start: string; local_end: string };

export type BookedRange = { id: string; startsAt: Temporal.Instant; endsAt: Temporal.Instant };

const MAX_WINDOWS_PER_DAY = 8;
const EDGE = /^([01]\d|2[0-3]):(00|15|30|45)$/;
const compareTime = Temporal.PlainTime.compare;

function invalid(message: string): never {
  throw new DomainError('WINDOW_INVALID', message);
}

function parseEdge(value: unknown): Temporal.PlainTime {
  if (typeof value !== 'string' || !EDGE.test(value)) invalid(`bad window edge: ${String(value)}`);
  return Temporal.PlainTime.from(value);
}

/**
 * Validates and canonicalizes window input (D187): quarter-hour edges, start before end, no overlap on a day,
 * at most 8 windows a day. Touching windows merge. Sorted by (dayOffset, start).
 */
export function normalizeWindows(input: readonly WindowInput[]): OffsetWindow[] {
  const parsed: OffsetWindow[] = input.map((w) => {
    if (!Number.isInteger(w.day_offset) || w.day_offset < 0 || w.day_offset > 6) invalid('bad day_offset');
    const start = parseEdge(w.local_start);
    const end = parseEdge(w.local_end);
    if (compareTime(start, end) >= 0) invalid('local_start must be before local_end');
    return { dayOffset: w.day_offset, start, end };
  });
  parsed.sort((a, b) => a.dayOffset - b.dayOffset || compareTime(a.start, b.start));
  const out: OffsetWindow[] = [];
  for (const w of parsed) {
    const prev = out[out.length - 1];
    if (prev && prev.dayOffset === w.dayOffset) {
      const cmp = compareTime(w.start, prev.end);
      if (cmp < 0) invalid('windows overlap on the same day');
      if (cmp === 0) {
        out[out.length - 1] = { ...prev, end: w.end };
        continue;
      }
    }
    out.push(w);
  }
  const perDay = new Map<number, number>();
  for (const w of out) {
    const n = (perDay.get(w.dayOffset) ?? 0) + 1;
    if (n > MAX_WINDOWS_PER_DAY) invalid(`more than ${MAX_WINDOWS_PER_DAY} windows on a day`);
    perDay.set(w.dayOffset, n);
  }
  return out;
}

/** Inverse of `normalizeWindows`, for responses. */
export function windowsToWire(w: readonly OffsetWindow[]): WindowInput[] {
  const hhmm = (t: Temporal.PlainTime) => t.toString({ smallestUnit: 'minute' });
  return w.map((x) => ({ day_offset: x.dayOffset, local_start: hhmm(x.start), local_end: hhmm(x.end) }));
}

function inside(b: BookedRange, w: Window): boolean {
  return Temporal.Instant.compare(b.startsAt, w.startsAt) >= 0 && Temporal.Instant.compare(b.endsAt, w.endsAt) <= 0;
}

/**
 * Bookings wholly inside one `before` window and inside no single `after` window (D129). A booking that was not
 * covered before the edit never counts as removed (D154).
 */
export function removedBookings(
  before: readonly Window[],
  after: readonly Window[],
  booked: readonly BookedRange[],
): BookedRange[] {
  return booked.filter((b) => before.some((w) => inside(b, w)) && !after.some((w) => inside(b, w)));
}
