import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkNameParts, inputOf, namePartsChanged, partRequired, storedPartsOf, type PartError, type StoredNameParts } from '../src/names.js';

/**
 * The cases live in `packages/api-contract/test/name-part-vectors.json`, which `name-parts.test.ts` and the Android port
 * read too: this mapping to string keys must agree with them for every input (Q1, D542, D543).
 */
type Lang = { first: string | null; last: string | null; firstProblem: string | null; lastProblem: string | null };
type Stored = { first: string | null; last: string | null };
type Vectors = {
  language: { lang: 'he' | 'en'; first: string; last: string; stored?: Stored; expected: Lang; why: string }[];
  person: {
    need: 'none' | 'one' | 'both';
    he: { first: string; last: string };
    en: { first: string; last: string };
    stored?: { he: Stored; en: Stored };
    expected: { noLanguage: boolean; ok: boolean; he?: Lang; en?: Lang };
    why: string;
  }[];
};
const V = JSON.parse(readFileSync(new URL('../../api-contract/test/name-part-vectors.json', import.meta.url), 'utf8')) as Vectors;

const BLANK = { first_name_he: null, last_name_he: null, first_name_en: null, last_name_en: null } satisfies StoredNameParts;
const keyOf = (lang: 'he' | 'en', problem: string | null, part: 'first' | 'last'): PartError =>
  problem === null ? null : problem === 'missing' ? (part === 'first' ? 'names.firstMissing' : 'names.lastMissing') : lang === 'he' ? 'names.heLetters' : 'names.enLetters';
const storedOf = (s: { he: Stored; en: Stored } | undefined): StoredNameParts | undefined =>
  s === undefined ? undefined : { first_name_he: s.he.first, last_name_he: s.he.last, first_name_en: s.en.first, last_name_en: s.en.last };

describe('checkNameParts on the shared vectors (Q1)', () => {
  it('has_the_shared_cases', () => {
    expect(V.language.length).toBeGreaterThanOrEqual(15);
    expect(V.person.length).toBeGreaterThanOrEqual(10);
  });

  it.each(V.language)('language: $why', ({ lang, first, last, stored, expected }) => {
    const input = { firstHe: '', lastHe: '', firstEn: '', lastEn: '', ...(lang === 'he' ? { firstHe: first, lastHe: last } : { firstEn: first, lastEn: last }) };
    const s: StoredNameParts | undefined =
      stored === undefined ? undefined : lang === 'he' ? { ...BLANK, first_name_he: stored.first, last_name_he: stored.last } : { ...BLANK, first_name_en: stored.first, last_name_en: stored.last };
    const got = checkNameParts(input, s, 'none');
    const [f, l] = lang === 'he' ? ['first_name_he', 'last_name_he'] as const : ['first_name_en', 'last_name_en'] as const;
    expect([got[f], got[l]]).toEqual([expected.first, expected.last]);
    const [fk, lk] = lang === 'he' ? (['firstHe', 'lastHe'] as const) : (['firstEn', 'lastEn'] as const);
    expect([got.errors[fk], got.errors[lk]]).toEqual([keyOf(lang, expected.firstProblem, 'first'), keyOf(lang, expected.lastProblem, 'last')]);
    expect(got.ok).toBe(expected.firstProblem === null && expected.lastProblem === null);
  });

  it.each(V.person)('person: $why', ({ need, he, en, stored, expected }) => {
    const input = { firstHe: he.first, lastHe: he.last, firstEn: en.first, lastEn: en.last };
    const got = checkNameParts(input, storedOf(stored), need);
    expect(got.missing).toBe(expected.noLanguage);
    expect(got.ok).toBe(expected.ok);
    for (const [lang, want] of [['he', expected.he], ['en', expected.en]] as const) {
      if (want === undefined) continue;
      const [f, l] = lang === 'he' ? (['firstHe', 'lastHe'] as const) : (['firstEn', 'lastEn'] as const);
      expect([got.errors[f], got.errors[l]]).toEqual([keyOf(lang, want.firstProblem, 'first'), keyOf(lang, want.lastProblem, 'last')]);
      expect([got[`first_name_${lang}`], got[`last_name_${lang}`]]).toEqual([want.first, want.last]);
    }
  });
});

describe('checkNameParts body values', () => {
  it('trims each part and sends an empty one as null', () => {
    const got = checkNameParts({ firstHe: ' דנה ', lastHe: ' לוי ', firstEn: '  ', lastEn: '' }, undefined, 'one');
    expect(got).toMatchObject({ first_name_he: 'דנה', last_name_he: 'לוי', first_name_en: null, last_name_en: null, ok: true, missing: false });
  });

  it('a stored one-word Hebrew name stays one word while its language is untouched', () => {
    const stored = { ...BLANK, first_name_he: 'דנה', first_name_en: 'Dana', last_name_en: 'Levi' };
    const got = checkNameParts({ firstHe: 'דנה', lastHe: '', firstEn: 'Danny', lastEn: 'Levi' }, stored, 'one');
    expect(got).toMatchObject({ first_name_he: 'דנה', last_name_he: null, first_name_en: 'Danny', last_name_en: 'Levi', ok: true });
  });

  it('a too-long part reads as the letters error of its language', () => {
    const got = checkNameParts({ firstHe: 'ד'.repeat(51), lastHe: 'לוי', firstEn: '', lastEn: '' }, undefined, 'one');
    expect(got.errors.firstHe).toBe('names.heLetters');
    expect(got.ok).toBe(false);
  });
});

describe('partRequired', () => {
  const none = { firstHe: '', lastHe: '', firstEn: '', lastEn: '' };
  it('both stars every part', () => {
    for (const k of ['firstHe', 'lastHe', 'firstEn', 'lastEn'] as const) expect(partRequired('both', none, k)).toBe(true);
  });
  it('none stars a part only once its language has text', () => {
    expect(partRequired('none', none, 'lastHe')).toBe(false);
    expect(partRequired('none', { ...none, firstHe: 'דנה' }, 'lastHe')).toBe(true);
    expect(partRequired('none', { ...none, firstHe: 'דנה' }, 'firstEn')).toBe(false);
  });
  it('oneOf stars all four while empty, then only the language that has text', () => {
    for (const k of ['firstHe', 'lastHe', 'firstEn', 'lastEn'] as const) expect(partRequired('oneOf', none, k)).toBe(true);
    const he = { ...none, firstHe: 'דנה' };
    expect(partRequired('oneOf', he, 'lastHe')).toBe(true);
    expect(partRequired('oneOf', he, 'firstEn')).toBe(false);
    expect(partRequired('oneOf', he, 'lastEn')).toBe(false);
  });
});

describe('inputOf and namePartsChanged', () => {
  it('inputOf turns missing parts into empty strings', () => {
    expect(inputOf(null)).toEqual({ firstHe: '', lastHe: '', firstEn: '', lastEn: '' });
    expect(inputOf({ first_name_he: 'דנה', last_name_he: null, first_name_en: 'Dana' })).toEqual({ firstHe: 'דנה', lastHe: '', firstEn: 'Dana', lastEn: '' });
  });
  it('namePartsChanged compares trimmed parts with the stored ones', () => {
    const stored = { first_name_he: 'דנה', last_name_he: 'לוי', first_name_en: null, last_name_en: null };
    expect(namePartsChanged({ firstHe: ' דנה ', lastHe: 'לוי', firstEn: '', lastEn: ' ' }, stored)).toBe(false);
    expect(namePartsChanged({ firstHe: 'דנה', lastHe: 'כהן', firstEn: '', lastEn: '' }, stored)).toBe(true);
    expect(namePartsChanged({ firstHe: '', lastHe: '', firstEn: '', lastEn: '' }, undefined)).toBe(false);
  });
  it('a language with no parts falls back to its full name split at the first space, as on Android', () => {
    const answer = { name_he: 'דנה בן דוד', name_en: 'Dana', first_name_en: null, last_name_en: null };
    expect(storedPartsOf(answer)).toEqual({ first_name_he: 'דנה', last_name_he: 'בן דוד', first_name_en: 'Dana', last_name_en: null });
    expect(inputOf(answer)).toEqual({ firstHe: 'דנה', lastHe: 'בן דוד', firstEn: 'Dana', lastEn: '' });
    expect(namePartsChanged({ firstHe: 'דנה', lastHe: 'בן דוד', firstEn: 'Dana', lastEn: '' }, answer)).toBe(false);
  });
  it('a part beside the full name wins over the split', () => {
    expect(storedPartsOf({ name_he: 'אנה מריה כהן', first_name_he: 'אנה מריה', last_name_he: 'כהן' })).toMatchObject({
      first_name_he: 'אנה מריה',
      last_name_he: 'כהן',
    });
  });
  it('a one-word full name from an answer with no parts is kept while its language is untouched', () => {
    const answer = { name_he: 'דנה' };
    const got = checkNameParts({ firstHe: 'דנה', lastHe: '', firstEn: 'Dana', lastEn: 'Levi' }, answer, 'one');
    expect(got).toMatchObject({ first_name_he: 'דנה', last_name_he: null, ok: true });
  });
});
