/** What a version 3 test row gets when it does not say: a male, born on this date. A key present with `undefined` stays blank. */
export const DEFAULT_GENDER = 'זכר';
export const DEFAULT_BIRTH_DATE = '15/05/1990';

/**
 * Turns a test member row into a version 3 row: the old `full_name` key becomes `name_he`, and `gender` and
 * `birth_date` get defaults unless the row names them (even as `undefined`, which is a blank cell).
 */
export function asV3Row(row: Record<string, unknown>): Record<string, unknown> {
  const { full_name: fullName, ...rest } = row;
  const out: Record<string, unknown> = 'full_name' in row ? { ...rest, name_he: fullName } : { ...rest };
  if (!('gender' in out)) out['gender'] = DEFAULT_GENDER;
  if (!('birth_date' in out)) out['birth_date'] = DEFAULT_BIRTH_DATE;
  return out;
}
