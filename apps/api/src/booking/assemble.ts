import { PILOT_TIME_ZONE, effectiveDraftWindows, type Window } from '@omni/booking-domain';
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
 * Candidate windows overlapping [from, to): the provider's published windows for everyone, plus (staff only) the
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
  const windows: Window[] = await publishedWindows(tx, a.branchId, a.providerStaffId, a.from, a.to);
  if (!a.includeDrafts) return windows;
  const drafts = a.periods.filter((p) => p.state === 'draft');
  if (drafts.length === 0) return windows;
  const hours = await branchHours(tx, a.branchId, a.fromDate, a.toDateInclusive);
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
