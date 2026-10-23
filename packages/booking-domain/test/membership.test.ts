import { describe, it, expect } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import { memberActiveOn } from '../src/index.js';

const d = (s: string) => Temporal.PlainDate.from(s);

describe('memberActiveOn (D213, D221)', () => {
  it('no expiry date: the switch decides', () => {
    expect(memberActiveOn({ active: true, membershipExpiresOn: null }, d('2027-01-10'))).toBe(true);
    expect(memberActiveOn({ active: false, membershipExpiresOn: null }, d('2027-01-10'))).toBe(false);
  });
  it('expiry is inclusive', () => {
    expect(memberActiveOn({ active: true, membershipExpiresOn: d('2027-01-10') }, d('2027-01-10'))).toBe(true);
    expect(memberActiveOn({ active: true, membershipExpiresOn: d('2027-01-10') }, d('2027-01-11'))).toBe(false);
  });
});
