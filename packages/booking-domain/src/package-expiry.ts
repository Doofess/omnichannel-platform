import { Temporal } from 'temporal-polyfill';

/** Prefilled expiry for a consultant-entered package: entry date plus one year; 29 Feb becomes 28 Feb (D161). */
export function defaultPackageExpiry(entryDate: Temporal.PlainDate): Temporal.PlainDate {
  return entryDate.add({ years: 1 }, { overflow: 'constrain' });
}

/** True only when the new expiry is later than the current one, or an existing expiry is removed (D115, D222). */
export function isExpiryExtension(current: Temporal.PlainDate | null, next: Temporal.PlainDate | null): boolean {
  if (current === null) return false;
  if (next === null) return true;
  return Temporal.PlainDate.compare(next, current) > 0;
}
