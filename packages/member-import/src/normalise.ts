import {
  CLIENT_NUMBER,
  GENDERS,
  checkLanguage,
  isBirthDate,
  isEmail,
  type Gender,
  type NameLang,
} from '@omni/api-contract';
import { normaliseText, type CellRead } from './cells.js';
import { GENDER_WORDS } from './template-v3.js';

export type Norm<T> = { ok: true; value: T } | { ok: false; code: 'missing' | 'malformed' | 'invalid' };

const ok = <T>(value: T): Norm<T> => ({ ok: true, value });
const fail = (code: 'missing' | 'malformed' | 'invalid'): Norm<never> => ({ ok: false, code });

/** Blank is `missing`; a cell of the wrong kind is `malformed`. The text is normalised again, so direct callers are safe. */
function withText<T>(c: CellRead, f: (text: string) => Norm<T>): Norm<T> {
  if (c.kind === 'blank') return fail('missing');
  if (c.kind !== 'text') return fail('malformed');
  const text = normaliseText(c.text);
  return text === '' ? fail('missing') : f(text);
}

export function clientId(c: CellRead): Norm<string> {
  return withText(c, (text) => (CLIENT_NUMBER.test(text) ? ok(text) : fail('invalid')));
}

/** A member's name as the four parts of template version 4 (D544), in the column keys of `import_rows`. */
export interface PartFields {
  first_name_he: string | null;
  last_name_he: string | null;
  first_name_en: string | null;
  last_name_en: string | null;
}

type NameCode = 'missing' | 'malformed' | 'invalid';
export type PersonNamePartsResult = { ok: true; value: PartFields } | { ok: false; codes: NameCode[] };

const LANGS: readonly NameLang[] = ['he', 'en'];

/**
 * A member's four name parts from one row (D542, D543): each language through the part rule of the API contract
 * (`checkLanguage`, with no stored value, so the letter rule applies to every part), then at least one language present.
 * A part problem of `missing` (a language with one part) is `missing`; `letters` or `too_long` (over NAME_PART_MAX) is
 * `invalid`; a part cell that is not text is `malformed`, and its language is not checked further. Blank cells are no
 * part. A failure lists each distinct code once, in the order found (`missing` for no language only when nothing else
 * failed). The cell text is normalised again, so direct callers are safe.
 */
export function personNameParts(cells: Readonly<Record<string, CellRead>>): PersonNamePartsResult {
  const codes: NameCode[] = [];
  const add = (code: NameCode): void => {
    if (!codes.includes(code)) codes.push(code);
  };
  const value: PartFields = { first_name_he: null, last_name_he: null, first_name_en: null, last_name_en: null };
  // A blank cell is an empty part; a cell that is not text is null (malformed).
  const read = (key: string): string | null => {
    const c = cells[key];
    if (c === undefined || c.kind === 'blank') return '';
    return c.kind === 'text' ? normaliseText(c.text) : null;
  };
  let present = false;
  for (const lang of LANGS) {
    const first = read(`first_name_${lang}`);
    const last = read(`last_name_${lang}`);
    if (first === null || last === null) {
      add('malformed');
      present = true;
      continue;
    }
    const check = checkLanguage(lang, { first, last });
    for (const problem of [check.firstProblem, check.lastProblem]) {
      if (problem !== null) add(problem === 'missing' ? 'missing' : 'invalid');
    }
    if (check.first !== null || check.last !== null) present = true;
    value[`first_name_${lang}` as const] = check.first;
    value[`last_name_${lang}` as const] = check.last;
  }
  if (codes.length > 0) return { ok: false, codes };
  return present ? { ok: true, value } : { ok: false, codes: ['missing'] };
}

/** Accepts 05XXXXXXXX, +9725XXXXXXXX and 9725XXXXXXXX with separators, or a number 5XXXXXXXX that lost its zero. Returns +9725XXXXXXXX. */
export function phone(c: CellRead): Norm<string> {
  if (c.kind === 'blank') return fail('missing');
  if (c.kind === 'number') {
    return Number.isInteger(c.value) && /^5[0-9]{8}$/.test(String(c.value)) ? ok(`+972${c.value}`) : fail('invalid');
  }
  return withText(c, (text) => {
    const digits = text.replace(/[\s\-.()]/g, '');
    const national =
      /^05[0-9]{8}$/.test(digits) ? digits.slice(1)
      : /^\+9725[0-9]{8}$/.test(digits) ? digits.slice(4)
      : /^9725[0-9]{8}$/.test(digits) ? digits.slice(3)
      : null;
    return national === null ? fail('invalid') : ok(`+972${national}`);
  });
}

function plainDate(y: number, m: number, d: number): Norm<string> {
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
  if (days === undefined || d < 1 || d > days) return fail('invalid');
  return ok(`${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
}

/** A date cell is read through its UTC components; text is DD/MM/YYYY or YYYY-MM-DD. Returns YYYY-MM-DD. */
export function localDate(c: CellRead): Norm<string> {
  if (c.kind === 'date') {
    const t = c.date.getTime();
    return Number.isNaN(t) ? fail('malformed') : plainDate(c.date.getUTCFullYear(), c.date.getUTCMonth() + 1, c.date.getUTCDate());
  }
  return withText(c, (text) => {
    const dmy = /^([0-9]{1,2})\/([0-9]{1,2})\/([0-9]{4})$/.exec(text);
    if (dmy) return plainDate(Number(dmy[3]), Number(dmy[2]), Number(dmy[1]));
    const iso = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(text);
    if (iso) return plainDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
    return fail('malformed');
  });
}

// The dropdown words and the wire values are in the same order (male, female, other, prefer_not_to_say), so zipping them
// keeps the template and this parser together. A Map, not an object: a cell reading `constructor` must not match.
const GENDER_BY_WORD: ReadonlyMap<string, Gender> = new Map(GENDER_WORDS.map((word, i) => [word, GENDERS[i]!]));

/**
 * The gender column (D468): the Hebrew words of the dropdown, or the four wire values (`GENDERS` of the API contract),
 * English in any case. Blank is `missing`; the caller decides that this is an error (gender is required in v3).
 */
export function gender(c: CellRead): Norm<Gender> {
  return withText(c, (text) => {
    const byWord = GENDER_BY_WORD.get(text);
    if (byWord !== undefined) return ok(byWord);
    const wire = GENDERS.find((g) => g === text.toLowerCase());
    return wire === undefined ? fail('invalid') : ok(wire);
  });
}

/**
 * The birth-date column: a date as `localDate` reads it, which must also be a birth date (`isBirthDate` of the API
 * contract, the one rule: from 1900-01-01 to `today`, inclusive). `today` is the import's run date in Asia/Jerusalem.
 */
export function birthDate(c: CellRead, today: string): Norm<string> {
  const date = localDate(c);
  if (!date.ok) return date;
  return isBirthDate(date.value, today) ? date : fail('invalid');
}

/** The email column: the shared rule (`isEmail` of the API contract); the text is already trimmed. */
export function email(c: CellRead): Norm<string> {
  return withText(c, (text) => (isEmail(text) ? ok(text) : fail('malformed')));
}

export function activity(c: CellRead): Norm<boolean> {
  return withText(c, (text) => {
    switch (text.toLowerCase()) {
      case 'פעיל':
      case 'active':
        return ok(true);
      case 'לא פעיל':
      case 'inactive':
        return ok(false);
      default:
        return fail('invalid');
    }
  });
}

export function packageKind(c: CellRead): Norm<'personal' | 'couples' | 'counselling'> {
  return withText(c, (text) => {
    switch (text) {
      case 'אישי':
        return ok('personal');
      case 'זוגי':
        return ok('couples');
      case 'ייעוץ':
        return ok('counselling');
      default:
        return fail('invalid');
    }
  });
}

const DECIMAL = /^(-?)([0-9]+)(?:\.([0-9]+))?$/;

export function wholeNumber(c: CellRead): Norm<number> {
  if (c.kind === 'blank') return fail('missing');
  const check = (value: number): Norm<number> =>
    Number.isSafeInteger(value) && value >= 0 ? ok(value) : fail('invalid');
  if (c.kind === 'number') return check(c.value);
  return withText(c, (text) => {
    const m = DECIMAL.exec(text);
    return m ? check(Number(text)) : fail('malformed');
  });
}

/** Shekels to agorot, by decimal digits and never float × 100. At most two decimals (trailing zeros allowed), not negative. */
export function shekelsToAgorot(c: CellRead): Norm<number> {
  if (c.kind === 'blank') return fail('missing');
  const parse = (text: string, unparsable: 'malformed' | 'invalid'): Norm<number> => {
    const m = DECIMAL.exec(text);
    if (!m) return fail(unparsable);
    const [, sign, whole, fraction = ''] = m;
    const trimmed = fraction.replace(/0+$/, '');
    if (sign === '-' || trimmed.length > 2) return fail('invalid');
    const agorot = Number(whole) * 100 + Number(trimmed.padEnd(2, '0'));
    return Number.isSafeInteger(agorot) ? ok(agorot) : fail('invalid');
  };
  // String(number) is the shortest decimal that round-trips, so 1.15 stays "1.15".
  if (c.kind === 'number') return Number.isFinite(c.value) ? parse(String(c.value), 'invalid') : fail('invalid');
  return withText(c, (text) => parse(text, 'malformed'));
}
