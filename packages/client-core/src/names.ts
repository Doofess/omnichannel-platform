import { isEnglishName, isHebrewName, nameIn } from '@omni/api-contract';

export type NameField = 'names.heLetters' | 'names.enLetters' | null;
export type NameCheck = {
  name_he: string | null;
  name_en: string | null;
  heError: NameField;
  enError: NameField;
  missing: boolean;
  ok: boolean;
};

/**
 * Checks the two name fields of a form (L16). Both are trimmed; an empty one is null. A field is checked by its letters
 * only when its trimmed value differs from the stored one, so an old mixed name that nobody touched still saves. Both
 * empty is `missing`. There is no length error here: the form cuts each field to `NAME_MAX`, and the API rejects more.
 * The same rule, on the same vectors, is `PersonNames.kt`.
 */
export function checkNames(
  input: { he: string; en: string },
  stored?: { he: string | null; en: string | null },
): NameCheck {
  const he = input.he.trim();
  const en = input.en.trim();
  const heError: NameField = he !== '' && he !== (stored?.he ?? '').trim() && !isHebrewName(he) ? 'names.heLetters' : null;
  const enError: NameField = en !== '' && en !== (stored?.en ?? '').trim() && !isEnglishName(en) ? 'names.enLetters' : null;
  const missing = he === '' && en === '';
  return {
    name_he: he === '' ? null : he,
    name_en: en === '' ? null : en,
    heError,
    enError,
    missing,
    ok: !missing && heError === null && enError === null,
  };
}

export const shownName = nameIn;
