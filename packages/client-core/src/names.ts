import { checkPersonParts, nameIn, type NamesNeed, type PartProblem } from '@omni/api-contract';

export { NAME_PART_MAX, joinName, splitFullName } from '@omni/api-contract';
export type { NamesNeed } from '@omni/api-contract';

export type PartKey = 'firstHe' | 'lastHe' | 'firstEn' | 'lastEn';
/** What the four fields of a person form hold, as typed. */
export type NamePartsInput = Record<PartKey, string>;
/** The four parts as a person row, a card or `me.details` carries them (a part that is empty is null or left out). */
export type StoredNameParts = {
  first_name_he?: string | null | undefined;
  last_name_he?: string | null | undefined;
  first_name_en?: string | null | undefined;
  last_name_en?: string | null | undefined;
};
export type PartError = 'names.firstMissing' | 'names.lastMissing' | 'names.heLetters' | 'names.enLetters' | null;
export type NamePartsCheck = {
  first_name_he: string | null;
  last_name_he: string | null;
  first_name_en: string | null;
  last_name_en: string | null;
  errors: Record<PartKey, PartError>;
  /** Neither language has any text and the form needs one (`need: 'one'`). */
  missing: boolean;
  ok: boolean;
};

export function inputOf(p: StoredNameParts | null | undefined): NamePartsInput {
  return { firstHe: p?.first_name_he ?? '', lastHe: p?.last_name_he ?? '', firstEn: p?.first_name_en ?? '', lastEn: p?.last_name_en ?? '' };
}

const storedOf = (p: StoredNameParts | null | undefined) => ({
  he: { first: p?.first_name_he ?? null, last: p?.last_name_he ?? null },
  en: { first: p?.first_name_en ?? null, last: p?.last_name_en ?? null },
});

/** A missing part is its own message; a part with other letters than its language, or too long, reads as the letters message. */
const errorOf = (lang: 'he' | 'en', part: 'first' | 'last', problem: PartProblem | null): PartError =>
  problem === null ? null : problem === 'missing' ? (part === 'first' ? 'names.firstMissing' : 'names.lastMissing') : lang === 'he' ? 'names.heLetters' : 'names.enLetters';

/**
 * Checks the four fields of a form (Q1, D542, D543) by the shared part rule: each language is a first and a last name, a
 * language with any part needs both, and `need` says how many languages the form asks for (`none`, `one` or `both`). Parts are
 * trimmed and an empty one is null. A part equal to its stored value is not checked again, and a stored one-word name passes
 * while its language is untouched. The same rule, on the same vectors, is `PersonNames.kt`; the rule itself is
 * `checkPersonParts` in api-contract.
 */
export function checkNameParts(input: NamePartsInput, stored: StoredNameParts | null | undefined, need: NamesNeed): NamePartsCheck {
  const c = checkPersonParts(
    { he: { first: input.firstHe, last: input.lastHe }, en: { first: input.firstEn, last: input.lastEn } },
    storedOf(stored),
    need,
  );
  return {
    first_name_he: c.he.first,
    last_name_he: c.he.last,
    first_name_en: c.en.first,
    last_name_en: c.en.last,
    errors: {
      firstHe: errorOf('he', 'first', c.he.firstProblem),
      lastHe: errorOf('he', 'last', c.he.lastProblem),
      firstEn: errorOf('en', 'first', c.en.firstProblem),
      lastEn: errorOf('en', 'last', c.en.lastProblem),
    },
    missing: c.noLanguage,
    ok: c.ok,
  };
}

/**
 * The red star of a part (D503, D542): `both` stars all four, `oneOf` stars the language that has text and, while neither does,
 * all four, and `none` stars a part only once its language has text (a started language needs both parts).
 */
export function partRequired(rule: 'none' | 'oneOf' | 'both', input: NamePartsInput, key: PartKey): boolean {
  if (rule === 'both') return true;
  const he = key === 'firstHe' || key === 'lastHe';
  const own = he ? input.firstHe.trim() !== '' || input.lastHe.trim() !== '' : input.firstEn.trim() !== '' || input.lastEn.trim() !== '';
  if (own) return true;
  if (rule === 'none') return false;
  const other = he ? input.firstEn.trim() !== '' || input.lastEn.trim() !== '' : input.firstHe.trim() !== '' || input.lastHe.trim() !== '';
  return !other;
}

/** Some typed part differs, trimmed, from the stored one. */
export function namePartsChanged(input: NamePartsInput, stored: StoredNameParts | null | undefined): boolean {
  const was = inputOf(stored);
  return (Object.keys(was) as PartKey[]).some((k) => input[k].trim() !== was[k].trim());
}

export const shownName = nameIn;
