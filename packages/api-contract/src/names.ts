/**
 * The one rule for a person's name in two languages (L16). The Hebrew name holds Hebrew letters (U+05D0 to U+05EA) and
 * no Latin letter; the English name holds Latin letters and no Hebrew letter. Each needs at least one letter of its
 * own script, so digits alone fail. Marks (geresh, gershayim, apostrophe, hyphen, space) are neither script.
 * Since Q1 (D542) the rule is applied to each first and last name by `name-parts.ts`, which `packages/client-core` and
 * `PersonNames.kt` share; the shared cases are in `packages/api-contract/test/name-part-vectors.json`.
 */
export const NAME_MAX = 120;

const HEBREW_LETTER = /[א-ת]/u;
const LATIN_LETTER = /\p{Script=Latin}/u;

/** A letter of the Latin script: `\p{Script=Latin}` also matches marks and digits-like signs, so test it as a letter. */
function hasLatinLetter(s: string): boolean {
  for (const ch of s) if (LATIN_LETTER.test(ch) && /\p{L}/u.test(ch)) return true;
  return false;
}

/** True when the trimmed text has a Hebrew letter and no Latin letter. */
export function isHebrewName(s: string): boolean {
  const t = s.trim();
  return HEBREW_LETTER.test(t) && !hasLatinLetter(t);
}

/** True when the trimmed text has a Latin letter and no Hebrew letter. */
export function isEnglishName(s: string): boolean {
  const t = s.trim();
  return hasLatinLetter(t) && !HEBREW_LETTER.test(t);
}

/** Places one trimmed name by its letters: any Hebrew letter makes it the Hebrew name, anything else the English one. */
export function placeName(s: string): { name_he: string | null; name_en: string | null } {
  const t = s.trim();
  if (t === '') return { name_he: null, name_en: null };
  return HEBREW_LETTER.test(t) ? { name_he: t, name_en: null } : { name_he: null, name_en: t };
}

/** The name in the viewer's language, the other one when that is missing, empty when both are. */
export function nameIn(he: string | null | undefined, en: string | null | undefined, lang: 'he' | 'en'): string {
  const h = (he ?? '').trim();
  const e = (en ?? '').trim();
  return lang === 'he' ? h || e : e || h;
}
