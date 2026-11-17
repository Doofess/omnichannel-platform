import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { formatPhone } from '../src/phone.js';

/**
 * The cases live in `phone-vectors.json`, which the Android test `PhoneFormatTest.kt` reads too: the two formatters
 * (this one and `PhoneFormat.kt`) must give the same text for every input, so a new case goes in that file.
 */
type Vector = { input: string; expected: string; why: string };
const VECTORS = JSON.parse(readFileSync(new URL('./phone-vectors.json', import.meta.url), 'utf8')) as Vector[];

describe('formatPhone (D439)', () => {
  it('has_the_shared_cases', () => {
    expect(VECTORS.length).toBeGreaterThanOrEqual(11);
  });

  it.each(VECTORS)('$why: "$input"', ({ input, expected }) => {
    expect(formatPhone(input)).toBe(expected);
  });
});
