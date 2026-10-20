import {
  PILOT_TIME_ZONE,
  effectiveDraftWindows,
  effectiveWindows,
  localDateOf,
  localInstant,
  type RegularHoursRow,
  type SpecialDate,
  type Window,
} from '@omni/booking-domain';
import { Temporal } from 'temporal-polyfill';
import type { Tx } from '../db/client.js';
import {
  branchHours,
  overrideWindows,
  publishedWindows,
  templateWindows,
  type PeriodRow,
} from './load.js';

// The one place that turns periods into candidate windows. GET /availability and POST /appointments both call it, so
// what is offered and what can be booked cannot drift apart.

/** An RFC 3339 instant with an explicit offset; a bare local time is not an instant. */
export const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/i;

/**
 * A published window clipped to the current effective branch hours (D153): hours and special dates may change after a
 * period is published, and the published window then only counts where the branch is open. A window can be cut in
 * several pieces (all keep its id); a local time that does not exist or is ambiguous drops that piece.
 */
export function clipToBranchHours(
  w: Window,
  regular: readonly RegularHoursRow[],
  specials: readonly SpecialDate[],
): Window[] {
  const out: Window[] = [];
  const last = localDateOf(w.endsAt.subtract({ nanoseconds: 1 }), PILOT_TIME_ZONE);
  for (let date = localDateOf(w.startsAt, PILOT_TIME_ZONE); Temporal.PlainDate.compare(date, last) <= 0; date = date.add({ days: 1 })) {
    for (const b of effectiveWindows(date, regular, specials)) {
      let s: Temporal.Instant;
      let e: Temporal.Instant;
      try {
        s = localInstant(date, b.start, PILOT_TIME_ZONE);
        e = localInstant(date, b.end, PILOT_TIME_ZONE);
      } catch {
        continue;
      }
      const startsAt = Temporal.Instant.compare(s, w.startsAt) >= 0 ? s : w.startsAt;
      const endsAt = Temporal.Instant.compare(e, w.endsAt) <= 0 ? e : w.endsAt;
      if (Temporal.Instant.compare(startsAt, endsAt) < 0) out.push({ ...w, startsAt, endsAt });
    }
  }
  return out;
}

/**
 * Candidate windows overlapping [from, to): the provider's published windows (clipped to the current branch hours)
 * for everyone, plus (staff only) the
 * effective windows of every draft period among `periods` (template, override or branch hours). `fromDate` and
 * `toDateInclusive` are the local dates of `from` and of the last nanosecond before `to`.
 */
export async function assembleWindows(
  tx: Tx,
  a: {
    branchId: string;
    providerStaffId: string;
    profileId: string;
    periods: readonly PeriodRow[];
    from: Temporal.Instant;
    to: Temporal.Instant;
    fromDate: Temporal.PlainDate;
    toDateInclusive: Temporal.PlainDate;
    includeDrafts: boolean;
  },
): Promise<Window[]> {
  const published: Window[] = await publishedWindows(tx, a.branchId, a.providerStaffId, a.from, a.to);
  // the hours cover the dates of the request and of every published window (a window may reach past the request)
  let hoursFrom = a.fromDate;
  let hoursTo = a.toDateInclusive;
  for (const p of published) {
    const first = localDateOf(p.startsAt, PILOT_TIME_ZONE);
    const last = localDateOf(p.endsAt.subtract({ nanoseconds: 1 }), PILOT_TIME_ZONE);
    if (Temporal.PlainDate.compare(first, hoursFrom) < 0) hoursFrom = first;
    if (Temporal.PlainDate.compare(last, hoursTo) > 0) hoursTo = last;
  }
  const hours = await branchHours(tx, a.branchId, hoursFrom, hoursTo);
  const windows: Window[] = published.flatMap((p) => clipToBranchHours(p, hours.regular, hours.specials));
  if (!a.includeDrafts) return windows;
  const drafts = a.periods.filter((p) => p.state === 'draft');
  if (drafts.length === 0) return windows;
  const template = await templateWindows(tx, a.profileId);
  for (const p of drafts) {
    windows.push(
      ...effectiveDraftWindows({
        period: {
          id: p.id,
          version: p.version,
          startsOn: Temporal.PlainDate.from(p.starts_on),
          endsOn: Temporal.PlainDate.from(p.ends_on),
          overrideMode: p.override_mode,
        },
        templateWindows: template,
        overrideWindows: p.override_mode === 'replace' ? await overrideWindows(tx, p.id) : [],
        regular: hours.regular,
        specials: hours.specials,
        timeZone: PILOT_TIME_ZONE,
      }),
    );
  }
  return windows;
}
