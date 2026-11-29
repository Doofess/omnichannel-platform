/**
 * The part rule for a person's name (Q1, D542, D543): in each language a name is a first name and a last name, and a
 * language that has any part needs both. Each part is trimmed and 1 to `NAME_PART_MAX` characters, and the letter rule
 * of `names.ts` applies to each part that differs from its stored value. A stored one-word name (a first name with no
 * last name, from the split of an old full name) passes while its language is untouched.
 * `PersonNames.kt` applies the same rule; the shared cases are in `packages/api-contract/test/name-part-vectors.json`.
 */
import { isEnglishName, isHebrewName } from './names.js';

export const NAME_PART_MAX = 50;

export type NameLang = 'he' | 'en';
export type NameParts = { first: string | null; last: string | null };
export type PartInput = { first: string; last: string };
export type PartProblem = 'missing' | 'letters' | 'too_long';
export type LanguageCheck = NameParts & { firstProblem: PartProblem | null; lastProblem: PartProblem | null };
export type NamesNeed = 'none' | 'one' | 'both';
export type PersonCheck = { he: LanguageCheck; en: LanguageCheck; noLanguage: boolean; ok: boolean };

/** Splits a full name at its first space: the first word, then the trimmed rest (null when there is none). */
export function splitFullName(s: string | null | undefined): NameParts {
  const t = (s ?? '').trim();
  if (t === '') return { first: null, last: null };
  const at = t.indexOf(' ');
  if (at < 0) return { first: t, last: null };
  return { first: t.slice(0, at), last: t.slice(at + 1).trim() };
}

/** The full name "first last": null without a first name, the first alone without a last name. */
export function joinName(first: string | null | undefined, last: string | null | undefined): string | null {
  const f = (first ?? '').trim();
  const l = (last ?? '').trim();
  if (f === '') return null;
  return l === '' ? f : `${f} ${l}`;
}

function partProblem(lang: NameLang, value: string, stored: string | null | undefined): PartProblem | null {
  if (value === '') return 'missing';
  if ([...value].length > NAME_PART_MAX) return 'too_long';
  if (value !== (stored ?? '').trim() && !(lang === 'he' ? isHebrewName(value) : isEnglishName(value))) return 'letters';
  return null;
}

/** Checks one language's two parts against its stored parts. Both empty is an absent language, with no problem. */
export function checkLanguage(lang: NameLang, input: PartInput, stored?: NameParts | null): LanguageCheck {
  const first = input.first.trim();
  const last = input.last.trim();
  if (first === '' && last === '') return { first: null, last: null, firstProblem: null, lastProblem: null };
  const storedFirst = stored?.first == null ? null : stored.first.trim();
  if (storedFirst !== null && stored?.last == null && first === storedFirst && last === '') {
    return { first, last: null, firstProblem: null, lastProblem: null };
  }
  return {
    first: first === '' ? null : first,
    last: last === '' ? null : last,
    firstProblem: partProblem(lang, first, stored?.first),
    lastProblem: partProblem(lang, last, stored?.last),
  };
}

function hasProblem(c: LanguageCheck): boolean {
  return c.firstProblem !== null || c.lastProblem !== null;
}

/**
 * Checks both languages. A language is absent when both its parts are empty. `need: 'one'` asks for at least one
 * language that is not absent (`noLanguage` otherwise; a started language with a missing part reports that part
 * instead); `need: 'both'` marks both parts of an absent language `missing`.
 */
export function checkPersonParts(
  input: { he: PartInput; en: PartInput },
  stored: { he: NameParts; en: NameParts } | null | undefined,
  need: NamesNeed,
): PersonCheck {
  let he = checkLanguage('he', input.he, stored?.he);
  let en = checkLanguage('en', input.en, stored?.en);
  const absent = (c: LanguageCheck): boolean => c.first === null && c.last === null && !hasProblem(c);
  const noLanguage = need === 'one' && absent(he) && absent(en);
  if (need === 'both') {
    if (absent(he)) he = { ...he, firstProblem: 'missing', lastProblem: 'missing' };
    if (absent(en)) en = { ...en, firstProblem: 'missing', lastProblem: 'missing' };
  }
  return { he, en, noLanguage, ok: !noLanguage && !hasProblem(he) && !hasProblem(en) };
}
