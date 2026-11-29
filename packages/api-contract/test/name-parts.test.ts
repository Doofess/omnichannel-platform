import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  NAME_PART_MAX,
  checkLanguage,
  checkPersonParts,
  joinName,
  splitFullName,
  type LanguageCheck,
  type NameLang,
  type NameParts,
  type NamesNeed,
  type PartInput,
} from '../src/name-parts.js';

/**
 * The cases live in `name-part-vectors.json`, which the Kotlin port `PersonNames.kt` reads too: every port must give
 * the same answer for every input, so a new case goes in that file. A person case's `expected` may also pin a whole
 * language (`he`, `en`) where the case is about it.
 */
type Vectors = {
  split: { in: string; first: string | null; last: string | null }[];
  join: { first: string | null; last: string | null; out: string | null }[];
  language: { lang: NameLang; first: string; last: string; stored?: NameParts; expected: LanguageCheck; why: string }[];
  person: {
    need: NamesNeed;
    he: PartInput;
    en: PartInput;
    stored?: { he: NameParts; en: NameParts };
    expected: { noLanguage: boolean; ok: boolean; he?: LanguageCheck; en?: LanguageCheck };
    why: string;
  }[];
};
const V = JSON.parse(readFileSync(new URL('./name-part-vectors.json', import.meta.url), 'utf8')) as Vectors;

describe('name parts (Q1, D542)', () => {
  it('has_the_shared_cases', () => {
    expect(NAME_PART_MAX).toBe(50);
    expect(V.split.length).toBeGreaterThanOrEqual(8);
    expect(V.join.length).toBeGreaterThanOrEqual(5);
    expect(V.language.length).toBeGreaterThanOrEqual(24);
    expect(V.person.length).toBeGreaterThanOrEqual(8);
  });

  it.each(V.split)('splitFullName($in)', (c) => {
    expect(splitFullName(c.in)).toEqual({ first: c.first, last: c.last });
  });

  it.each(V.join)('joinName($first, $last)', (c) => {
    expect(joinName(c.first, c.last)).toBe(c.out);
  });

  it.each(V.language)('language: $why', (c) => {
    expect(checkLanguage(c.lang, { first: c.first, last: c.last }, c.stored)).toEqual(c.expected);
  });

  it.each(V.person)('person: $why', (c) => {
    const got = checkPersonParts({ he: c.he, en: c.en }, c.stored, c.need);
    expect({ noLanguage: got.noLanguage, ok: got.ok }).toEqual({ noLanguage: c.expected.noLanguage, ok: c.expected.ok });
    if (c.expected.he) expect(got.he).toEqual(c.expected.he);
    if (c.expected.en) expect(got.en).toEqual(c.expected.en);
  });

  it.each(['דנה בן דוד', 'Dana Levi'])('split_then_join_round_trips(%s)', (full) => {
    const { first, last } = splitFullName(full);
    expect(joinName(first, last)).toBe(full);
  });
});
