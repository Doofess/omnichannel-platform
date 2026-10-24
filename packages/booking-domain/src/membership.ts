import { Temporal } from 'temporal-polyfill';

/** Active = switch on and membership expiry (inclusive) not passed; no date means the switch decides (D213, D221). */
export function memberActiveOn(
  m: { active: boolean; membershipExpiresOn: Temporal.PlainDate | null },
  localDate: Temporal.PlainDate,
): boolean {
  if (!m.active) return false;
  return m.membershipExpiresOn === null || Temporal.PlainDate.compare(localDate, m.membershipExpiresOn) <= 0;
}
