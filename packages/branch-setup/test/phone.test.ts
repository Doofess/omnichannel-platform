import { describe, expect, it } from 'vitest';
import { maskPhone, normalisePhone } from '../src/phone.js';

describe('normalisePhone', () => {
  it.each(['972547109495', '+972 54-710-9495', '054-710-9495'])('normalises %s', (raw) => {
    expect(normalisePhone(raw)).toBe('+972547109495');
  });

  it.each(['12', 'abc', ''])('refuses %j', (raw) => {
    expect(normalisePhone(raw)).toBeNull();
  });

  // The Israeli trunk zero kept after the country code gives a number no phone can ever verify.
  it.each(['+972 054-710-9495', '+972 (0)54-710-9495', '9720547109495', '+97254710949512'])(
    'refuses the Israeli number %j',
    (raw) => {
      expect(normalisePhone(raw)).toBeNull();
    },
  );

  // Digits without a plus are Meta's '972…' form or a local '0…' number. Anything else is ambiguous: '547109495' is an
  // Israeli mobile that lost its zero, and reading it as international gives +547… (Argentina), a manager who never
  // verifies.
  it.each(['547109495', '50 123 4567', '447911123456'])('refuses digits with no country code %j', (raw) => {
    expect(normalisePhone(raw)).toBeNull();
  });

  it('keeps a foreign number written with a plus', () => {
    expect(normalisePhone('+44 7911 123456')).toBe('+447911123456');
  });
});

describe('maskPhone', () => {
  it('keeps the first 4 and last 2 characters', () => {
    expect(maskPhone('+972547109495')).toBe('+972•••••••95');
  });
});
