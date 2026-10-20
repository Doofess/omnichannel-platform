import { Temporal } from 'temporal-polyfill';
import { effectiveWindows, type LocalWindow, type RegularHoursRow, type SpecialDate } from './branch-hours.js';
import { DomainError } from './errors.js';
import { meetsMemberNotice } from './notice.js';
import { localInstant } from './time.js';

/** A local availability window of a template or period override; `dayOffset` counts days from the period start. */
export type OffsetWindow = LocalWindow & { dayOffset: number };

export type Window = {
  startsAt: Temporal.Instant;
  endsAt: Temporal.Instant;
  periodId: string;
  periodVersion: number;
  state: 'draft' | 'published_locked';
  windowId: string | null;
};

const compareTime = Temporal.PlainTime.compare;

function latest(a: Temporal.PlainTime, b: Temporal.PlainTime): Temporal.PlainTime {
  return compareTime(a, b) >= 0 ? a : b;
}
function earliest(a: Temporal.PlainTime, b: Temporal.PlainTime): Temporal.PlainTime {
  return compareTime(a, b) <= 0 ? a : b;
}

/** Local wall time to instant, or null when it is nonexistent or ambiguous (never shifted). */
function instantOrNull(date: Temporal.PlainDate, time: Temporal.PlainTime, timeZone: string): Temporal.Instant | null {
  try {
    return localInstant(date, time, timeZone);
  } catch (e) {
    if (e instanceof DomainError && e.code === 'INVALID_LOCAL_TIME') return null;
    throw e;
  }
}

/**
 * Draft effective windows of a period (D139/D147/D153): `replace` uses the override windows, `inherit` the template,
 * and no template means the branch hours. Every window is clipped to its date's effective branch hours. A window
 * with an endpoint on a nonexistent or ambiguous local time is dropped. `endsOn` is exclusive.
 */
export function effectiveDraftWindows(input: {
  period: {
    id: string;
    version: number;
    startsOn: Temporal.PlainDate;
    endsOn: Temporal.PlainDate;
    overrideMode: 'inherit' | 'replace';
  };
  templateWindows: readonly OffsetWindow[] | null;
  overrideWindows: readonly OffsetWindow[];
  regular: readonly RegularHoursRow[];
  specials: readonly SpecialDate[];
  timeZone: string;
}): Window[] {
  const { period, templateWindows, overrideWindows, regular, specials, timeZone } = input;
  const source: readonly OffsetWindow[] | null = period.overrideMode === 'replace' ? overrideWindows : templateWindows;
  const out: Window[] = [];
  let date = period.startsOn;
  let offset = 0;
  while (Temporal.PlainDate.compare(date, period.endsOn) < 0) {
    const branch = effectiveWindows(date, regular, specials);
    const wanted: LocalWindow[] = source === null ? branch : source.filter((w) => w.dayOffset === offset);
    for (const w of wanted) {
      for (const b of branch) {
        const start = latest(w.start, b.start);
        const end = earliest(w.end, b.end);
        if (compareTime(start, end) >= 0) continue;
        const startsAt = instantOrNull(date, start, timeZone);
        const endsAt = instantOrNull(date, end, timeZone);
        if (startsAt === null || endsAt === null) continue;
        out.push({
          startsAt,
          endsAt,
          periodId: period.id,
          periodVersion: period.version,
          state: 'draft',
          windowId: null,
        });
      }
    }
    date = date.add({ days: 1 });
    offset += 1;
  }
  return out.sort((a, b) => Temporal.Instant.compare(a.startsAt, b.startsAt));
}

/** Subtracts the provider's confirmed appointments from the windows, half-open [start,end). */
export function freeWindows(
  windows: readonly Window[],
  busy: readonly { startsAt: Temporal.Instant; endsAt: Temporal.Instant }[],
): Window[] {
  const sortedBusy = [...busy].sort((a, b) => Temporal.Instant.compare(a.startsAt, b.startsAt));
  const out: Window[] = [];
  for (const w of windows) {
    let cursor = w.startsAt;
    for (const b of sortedBusy) {
      if (Temporal.Instant.compare(b.endsAt, cursor) <= 0) continue;
      if (Temporal.Instant.compare(b.startsAt, w.endsAt) >= 0) break;
      if (Temporal.Instant.compare(b.startsAt, cursor) > 0) out.push({ ...w, startsAt: cursor, endsAt: b.startsAt });
      cursor = b.endsAt;
      if (Temporal.Instant.compare(cursor, w.endsAt) >= 0) break;
    }
    if (Temporal.Instant.compare(cursor, w.endsAt) < 0) {
      out.push(cursor === w.startsAt ? w : { ...w, startsAt: cursor });
    }
  }
  return out;
}

/** First local grid point (minutes since midnight a multiple of `gridMinutes`) at or after `dt`. */
function ceilToGrid(dt: Temporal.PlainDateTime, gridMinutes: number): Temporal.PlainDateTime {
  const minuteFloor = dt.with({ second: 0, millisecond: 0, microsecond: 0, nanosecond: 0 });
  const exact = minuteFloor.equals(dt);
  const minutes = minuteFloor.hour * 60 + minuteFloor.minute;
  const rem = minutes % gridMinutes;
  if (rem === 0) return exact ? minuteFloor : minuteFloor.add({ minutes: gridMinutes });
  return minuteFloor.add({ minutes: gridMinutes - rem });
}

/**
 * Start times on the local :00/:30 grid (D169) whose whole duration fits one free window and that meet the member
 * notice when `minNoticeHours` is non-null. Local times that do not exist or are ambiguous are never offered.
 */
export function offeredStarts(
  free: readonly Window[],
  durationMinutes: number,
  opts: { now: Temporal.Instant; minNoticeHours: number | null; gridMinutes: 30; timeZone: string },
): { startsAt: Temporal.Instant; window: Window }[] {
  const { now, minNoticeHours, gridMinutes, timeZone } = opts;
  const out: { startsAt: Temporal.Instant; window: Window }[] = [];
  for (const window of free) {
    const limit = window.endsAt.toZonedDateTimeISO(timeZone).toPlainDateTime();
    let candidate = ceilToGrid(window.startsAt.toZonedDateTimeISO(timeZone).toPlainDateTime(), gridMinutes);
    while (Temporal.PlainDateTime.compare(candidate, limit) <= 0) {
      const startsAt = instantOrNull(candidate.toPlainDate(), candidate.toPlainTime(), timeZone);
      if (
        startsAt !== null &&
        Temporal.Instant.compare(startsAt, window.startsAt) >= 0 &&
        Temporal.Instant.compare(startsAt.add({ minutes: durationMinutes }), window.endsAt) <= 0 &&
        (minNoticeHours === null || meetsMemberNotice(startsAt, now, minNoticeHours))
      ) {
        out.push({ startsAt, window });
      }
      candidate = candidate.add({ minutes: gridMinutes });
    }
  }
  return out;
}

type Interval = { startsAt: Temporal.Instant; endsAt: Temporal.Instant };

/**
 * The windows a publication stores (D154): draft windows plus already-booked intervals, with touching and
 * overlapping intervals merged, sorted by start.
 */
export function publicationSnapshot(drafts: readonly Interval[], booked: readonly Interval[]): Interval[] {
  const all = [...drafts, ...booked].sort(
    (a, b) =>
      Temporal.Instant.compare(a.startsAt, b.startsAt) || Temporal.Instant.compare(a.endsAt, b.endsAt),
  );
  const out: Interval[] = [];
  for (const iv of all) {
    const prev = out[out.length - 1];
    if (prev && Temporal.Instant.compare(iv.startsAt, prev.endsAt) <= 0) {
      if (Temporal.Instant.compare(iv.endsAt, prev.endsAt) > 0) prev.endsAt = iv.endsAt;
    } else {
      out.push({ startsAt: iv.startsAt, endsAt: iv.endsAt });
    }
  }
  return out;
}
