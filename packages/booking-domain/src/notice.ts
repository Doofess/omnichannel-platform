import { Temporal } from 'temporal-polyfill';

/** Trainer minimum notice is an integer 6-36 hours (D114). */
export function isValidNoticeHours(hours: number): boolean {
  return Number.isInteger(hours) && hours >= 6 && hours <= 36;
}

/** Applies to members only; exactly the notice period is enough. */
export function meetsMemberNotice(
  startsAt: Temporal.Instant,
  now: Temporal.Instant,
  minNoticeHours: number,
): boolean {
  return Temporal.Instant.compare(startsAt.subtract({ hours: minNoticeHours }), now) >= 0;
}
