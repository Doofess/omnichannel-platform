import { splitFullName } from '@omni/api-contract';

/** What a version 4 test row gets when it does not say: a male, born on this date. A key present with `undefined` stays blank. */
export const DEFAULT_GENDER = 'זכר';
export const DEFAULT_BIRTH_DATE = '15/05/1990';

/**
 * Turns a test member row into a version 4 row (D544):
 * - the old `full_name` key becomes the Hebrew name, and `name_he` and `name_en` become that language's two parts, split
 *   at the first space ("מנוי בדיקה א" is מנוי / בדיקה א);
 * - a name value that is not a string (rich text, a number, `undefined`) goes into the first-name cell as it is, so a test
 *   of a cell kind still reaches the reader and the normaliser;
 * - the part keys themselves pass through, and win over a full name of the same language;
 * - `gender` and `birth_date` get defaults unless the row names them (even as `undefined`, which is a blank cell).
 */
export function asV4Row(row: Record<string, unknown>): Record<string, unknown> {
  const { full_name: fullName, name_he: nameHe, name_en: nameEn, ...rest } = row;
  const out: Record<string, unknown> = {};
  const place = (lang: 'he' | 'en', present: boolean, value: unknown): void => {
    if (!present || `first_name_${lang}` in rest || `last_name_${lang}` in rest) return;
    if (typeof value === 'string') {
      const parts = splitFullName(value);
      out[`first_name_${lang}`] = parts.first ?? undefined;
      out[`last_name_${lang}`] = parts.last ?? undefined;
    } else {
      out[`first_name_${lang}`] = value;
    }
  };
  place('he', 'full_name' in row && !('name_he' in row), fullName);
  place('he', 'name_he' in row, nameHe);
  place('en', 'name_en' in row, nameEn);
  Object.assign(out, rest);
  if (!('gender' in out)) out['gender'] = DEFAULT_GENDER;
  if (!('birth_date' in out)) out['birth_date'] = DEFAULT_BIRTH_DATE;
  return out;
}
