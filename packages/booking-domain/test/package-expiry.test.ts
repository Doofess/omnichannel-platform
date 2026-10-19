import { describe, it, expect } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import { defaultPackageExpiry } from '../src/index.js';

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
