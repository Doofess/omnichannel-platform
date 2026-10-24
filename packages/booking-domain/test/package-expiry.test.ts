import { describe, it, expect } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import { defaultPackageExpiry, isExpiryExtension } from '../src/index.js';

describe('default package expiry (D161)', () => {
  it('is the same calendar date one year after entry', () => {
    expect(defaultPackageExpiry(Temporal.PlainDate.from('2026-10-19')).toString()).toBe('2027-10-19');
    expect(defaultPackageExpiry(Temporal.PlainDate.from('2026-12-31')).toString()).toBe('2027-12-31');
  });

  it('moves 29 February to 28 February', () => {
    expect(defaultPackageExpiry(Temporal.PlainDate.from('2028-02-29')).toString()).toBe('2029-02-28');
  });

  it('keeps 28 February of a leap-year successor', () => {
    expect(defaultPackageExpiry(Temporal.PlainDate.from('2027-02-28')).toString()).toBe('2028-02-28');
  });
});

describe('isExpiryExtension (D115, D222)', () => {
  const d = (s: string) => Temporal.PlainDate.from(s);
  it('accepts later dates and removal only', () => {
    expect(isExpiryExtension(d('2027-01-10'), d('2027-01-11'))).toBe(true);
    expect(isExpiryExtension(d('2027-01-10'), null)).toBe(true);
    expect(isExpiryExtension(d('2027-01-10'), d('2027-01-10'))).toBe(false);
    expect(isExpiryExtension(d('2027-01-10'), d('2027-01-09'))).toBe(false);
    expect(isExpiryExtension(null, d('2027-01-10'))).toBe(false);
    expect(isExpiryExtension(null, null)).toBe(false);
  });
});
