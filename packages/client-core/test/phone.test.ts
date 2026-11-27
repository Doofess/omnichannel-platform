import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { formatPhone, formatPhoneTyping, normalizePhone, PHONE_EXAMPLE, phoneChars, phoneForEditing, readPhoneField } from '../src/phone.js';

/**
 * The cases live in `phone-vectors.json`, which the Android test `PhoneFormatTest.kt` reads too: the two formatters
 * (this one and `PhoneFormat.kt`) must give the same text for every input, so a new case goes in that file.
 * The reader, the typing format and the edit seed have the same arrangement: `phone-read-vectors.json`,
 * `phone-typing-vectors.json` and `phone-edit-vectors.json`.
 */
type Vector = { input: string; expected: string; why: string };
type ReadVector = { input: string; expected: string | null; why: string };
type TypingVector = { input: string; chars: string; shown: string; why: string };
const load = <T>(name: string): T[] => JSON.parse(readFileSync(new URL(`./${name}`, import.meta.url), 'utf8')) as T[];
const VECTORS = load<Vector>('phone-vectors.json');
const READ_VECTORS = load<ReadVector>('phone-read-vectors.json');
const TYPING_VECTORS = load<TypingVector>('phone-typing-vectors.json');
const EDIT_VECTORS = load<Vector>('phone-edit-vectors.json');

describe('formatPhone (D439)', () => {
  it('has_the_shared_cases', () => {
    expect(VECTORS.length).toBeGreaterThanOrEqual(11);
  });

  it.each(VECTORS)('$why: "$input"', ({ input, expected }) => {
    expect(formatPhone(input)).toBe(expected);
  });
});

describe('normalizePhone (S16)', () => {
  it('has_the_shared_cases', () => {
    expect(READ_VECTORS.length).toBeGreaterThanOrEqual(26);
  });

  it.each(READ_VECTORS)('$why: "$input"', ({ input, expected }) => {
    expect(normalizePhone(input)).toBe(expected);
  });
});

describe('phoneChars and formatPhoneTyping (S16)', () => {
  it('has_the_shared_cases', () => {
    expect(TYPING_VECTORS.length).toBeGreaterThanOrEqual(30);
  });

  it.each(TYPING_VECTORS)('$why: "$input"', ({ input, chars, shown }) => {
    expect(phoneChars(input)).toBe(chars);
    expect(formatPhoneTyping(chars)).toBe(shown);
  });
});

describe('phoneForEditing (S16)', () => {
  it('has_the_shared_cases', () => {
    expect(EDIT_VECTORS.length).toBeGreaterThanOrEqual(5);
  });

  it.each(EDIT_VECTORS)('$why: "$input"', ({ input, expected }) => {
    expect(phoneForEditing(input)).toBe(expected);
  });
});

describe('readPhoneField (S16)', () => {
  it.each([
    ['050123', '+97250123', '+97250123'],
    ['050-123', '+97250123', '+97250123'],
    ['0501234', '+97250123', null],
    ['0501234567', '+97250123', '+972501234567'],
    ['050123', null, null],
    ['0501234567', null, '+972501234567'],
  ])('"%s" with saved %s is %s', (text, stored, expected) => {
    expect(readPhoneField(text, stored)).toBe(expected);
  });
});

describe('PHONE_EXAMPLE (S16)', () => {
  it('is_the_grey_example_of_every_phone_field', () => {
    expect(PHONE_EXAMPLE).toBe('050-123-4567');
  });
});
