import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkNames } from '../src/names.js';

/**
 * The cases live in `name-vectors.json`, which the Android test `PersonNamesTest.kt` reads too: the two checkers
 * (this one and `PersonNames.kt`) must give the same answer for every input, so a new case goes in that file.
 */
type Vector = {
  he: string;
  en: string;
  storedHe?: string | null;
  storedEn?: string | null;
  expected: {
    name_he: string | null;
    name_en: string | null;
    heError: string | null;
    enError: string | null;
    missing: boolean;
  };
  why: string;
};
const VECTORS = JSON.parse(readFileSync(new URL('./name-vectors.json', import.meta.url), 'utf8')) as Vector[];

describe('checkNames (L16)', () => {
  it('has_the_shared_cases', () => {
    expect(VECTORS.length).toBeGreaterThanOrEqual(16);
  });

  it.each(VECTORS)('$why', ({ he, en, storedHe, storedEn, expected }) => {
    const stored = storedHe === undefined && storedEn === undefined ? undefined : { he: storedHe ?? null, en: storedEn ?? null };
    const got = checkNames({ he, en }, stored);
    expect({
      name_he: got.name_he,
      name_en: got.name_en,
      heError: got.heError,
      enError: got.enError,
      missing: got.missing,
    }).toEqual(expected);
    expect(got.ok).toBe(!got.missing && got.heError === null && got.enError === null);
  });
});
