import { Temporal } from 'temporal-polyfill';

/** Prefilled expiry for a consultant-entered package: entry date plus one year; 29 Feb becomes 28 Feb (D161). */
export function defaultPackageExpiry(entryDate: Temporal.PlainDate): Temporal.PlainDate {
  return entryDate.add({ years: 1 }, { overflow: 'constrain' });
}
