import { Temporal } from 'temporal-polyfill';

export type TimedAppointment = {
  id: string;
  startsAt: Temporal.Instant;
  endsAt: Temporal.Instant;
  status: 'confirmed' | 'cancelled';
};

/** Half-open [start,end) overlap. */
export function intervalsOverlap(
  aStart: Temporal.Instant,
  aEnd: Temporal.Instant,
  bStart: Temporal.Instant,
  bEnd: Temporal.Instant,
): boolean {
  return Temporal.Instant.compare(aStart, bEnd) < 0 && Temporal.Instant.compare(bStart, aEnd) < 0;
}

/** Ids of confirmed appointments overlapping the interval, in input order (D123/D130). */
export function memberConflicts(
  existing: readonly TimedAppointment[],
  startsAt: Temporal.Instant,
  endsAt: Temporal.Instant,
): string[] {
  return existing
    .filter((a) => a.status === 'confirmed' && intervalsOverlap(a.startsAt, a.endsAt, startsAt, endsAt))
    .map((a) => a.id);
}
