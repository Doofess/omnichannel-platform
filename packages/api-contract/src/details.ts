import { z } from 'zod';

/**
 * The shared rules for the details collected at first sign-in (D464, D465, D471). Dates are plain `YYYY-MM-DD`
 * strings and `today` is always passed in (Asia/Jerusalem, decided by the caller). `packages/client-core/src/details.ts`
 * re-exports this for the desktop and the Kotlin port applies the same rules; the shared cases are in
 * `packages/client-core/test/details-vectors.json`.
 */
export const GENDERS = ['male', 'female', 'other', 'prefer_not_to_say'] as const;
export const Gender = z.enum(GENDERS);
export type Gender = z.infer<typeof Gender>;

export const BIRTH_DATE_MIN = '1900-01-01';
export const EMAIL_MAX = 254;
export const STREET_MIN = 2;
export const STREET_MAX = 200;
export const HOUSE_NUMBER_MAX = 10;

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseDate(s: string): { y: number; m: number; d: number } | null {
  const match = DATE_RE.exec(s);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (m < 1 || m > 12 || d < 1) return null;
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]!;
  return d > days ? null : { y, m, d };
}

/** A real calendar date from 1900-01-01 to `today`, inclusive. */
export function isBirthDate(s: string, today: string): boolean {
  if (parseDate(s) === null) return false;
  return s >= BIRTH_DATE_MIN && s <= today;
}

/** The earliest start date in the chain a staff member can have (D510). */
export const START_DATE_MIN = '1980-01-01';

/** The same day one year later; 29 February gives 28 February. `today` is a real `YYYY-MM-DD` date. */
export function latestStartDate(today: string): string {
  const t = parseDate(today);
  if (t === null) throw new Error('latestStartDate needs a YYYY-MM-DD date');
  const y = t.y + 1;
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const d = t.m === 2 && t.d === 29 && !leap ? 28 : t.d;
  return `${String(y).padStart(4, '0')}-${String(t.m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** A real calendar date from 1980-01-01 to one year after `today`, inclusive (D510 allows a future start; the limit catches a mistyped year). */
export function isStartDate(s: string, today: string): boolean {
  if (parseDate(s) === null) return false;
  return s >= START_DATE_MIN && s <= latestStartDate(today);
}

/**
 * Whole years and months from a start date to `today` (S05, D511), rounded down: a month is complete on the same day of
 * the next month, and a start on the 31st is not complete before the day exists in a shorter month (31 January to 28
 * February is 0 months; to 1 March it is 1). `null` when there is no start date, it is not a real date, or it lies after
 * `today`. Throws on a bad `today`, like `latestStartDate`.
 */
export function tenure(startedOn: string | null | undefined, today: string): { years: number; months: number } | null {
  const t = parseDate(today);
  if (t === null) throw new Error('tenure needs a YYYY-MM-DD date');
  if (startedOn === null || startedOn === undefined) return null;
  const s = parseDate(startedOn);
  if (s === null || startedOn > today) return null;
  const total = (t.y - s.y) * 12 + (t.m - s.m) - (t.d < s.d ? 1 : 0);
  return { years: Math.floor(total / 12), months: total % 12 };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isEmail(s: string): boolean {
  const t = s.trim();
  return t.length <= EMAIL_MAX && EMAIL_RE.test(t);
}

/** The length is in characters (code points), as the database CHECK counts it with `char_length`. */
export function isStreet(s: string): boolean {
  const n = [...s.trim()].length;
  return n >= STREET_MIN && n <= STREET_MAX;
}

/** Digits, Latin letters, Hebrew letters (alef to tav, the final forms included) and `/`; the same pattern as the database CHECK. */
const HOUSE_NUMBER_RE = /^[0-9A-Za-z\u05D0-\u05EA/]{1,10}$/;

export function isHouseNumber(s: string): boolean {
  return HOUSE_NUMBER_RE.test(s.trim());
}

/** What a house number field keeps while typing: only the allowed characters, the first ten. */
export function houseNumberInput(s: string): string {
  return s.replace(/[^0-9A-Za-z\u05D0-\u05EA/]/g, '').slice(0, HOUSE_NUMBER_MAX);
}

export type AddressField = 'city_code' | 'street' | 'house_number';
export type AddressValues = { city_code: number | null; street: string | null; house_number: string | null };

const text = (v: string | null): string | null => {
  const t = v === null ? '' : v.trim();
  return t === '' ? null : t;
};

/**
 * The fields the tree makes required right now (they drive the stars, D503): the city while the street or the house
 * number holds text, the street while the house number holds text. A blank value counts as empty.
 */
export function requiredAddressFields(a: AddressValues): AddressField[] {
  const out: AddressField[] = [];
  const street = text(a.street) !== null;
  const house = text(a.house_number) !== null;
  if (street || house) out.push('city_code');
  if (house) out.push('street');
  return out;
}

/**
 * The required fields that are empty, so the tree is broken (a street needs a city; a house number needs both). An
 * address equal to `stored` field by field (after trimming and blank-to-null) is left as it is and gives `[]`: rows
 * saved before the city existed hold a street alone, and reopening the form must not refuse them.
 */
export function missingAddressFields(a: AddressValues, stored?: AddressValues | null): AddressField[] {
  if (
    stored !== undefined &&
    stored !== null &&
    a.city_code === stored.city_code &&
    text(a.street) === text(stored.street) &&
    text(a.house_number) === text(stored.house_number)
  ) {
    return [];
  }
  return requiredAddressFields(a).filter((f) => (f === 'city_code' ? a.city_code === null : text(a[f]) === null));
}

export function formForGender(g: Gender | null): 'masculine' | 'feminine' | 'prefer_not_to_say' | null {
  if (g === null) return null;
  if (g === 'male') return 'masculine';
  if (g === 'female') return 'feminine';
  return 'prefer_not_to_say';
}

export type PersonKind = 'member' | 'staff';
export type DetailField = 'name_he' | 'name_en' | 'names' | 'gender' | 'birth_date' | 'email';

type Details = {
  name_he: string | null;
  name_en: string | null;
  gender: string | null;
  birth_date: string | null;
  email: string | null;
};

const has = (v: string | null): boolean => v !== null && v.trim() !== '';

/** Members need a name (either language), gender and birth date; staff also need both names and an email. The home address is optional (D505). */
export function missingDetails(kind: PersonKind, d: Details): DetailField[] {
  const out: DetailField[] = [];
  if (kind === 'member') {
    if (!has(d.name_he) && !has(d.name_en)) out.push('names');
  } else {
    if (!has(d.name_he)) out.push('name_he');
    if (!has(d.name_en)) out.push('name_en');
  }
  if (!has(d.gender)) out.push('gender');
  if (!has(d.birth_date)) out.push('birth_date');
  if (kind === 'staff') {
    if (!has(d.email)) out.push('email');
  }
  return out;
}

export const LOCKABLE_FIELDS = ['name_he', 'name_en', 'gender', 'birth_date'] as const;
export type LockedField = (typeof LOCKABLE_FIELDS)[number];

/**
 * D467: a reopened form (the account confirmed it once) only fills what is empty. The names, gender and birth date a
 * record holds are locked, so the form shows them read-only and the server refuses a changed value; email and the home
 * address stay editable. A first form (never confirmed) locks nothing. Mirrors `app.set_my_details`, which keeps a held
 * value with COALESCE.
 */
export function lockedDetails(confirmed: boolean, d: Details): LockedField[] {
  if (!confirmed) return [];
  return LOCKABLE_FIELDS.filter((f) => d[f] !== null);
}

/** Whole years on `today`; a 29 February birthday counts on 1 March in a non-leap year (ruling 10). */
export function ageOn(birth: string, today: string): number {
  const b = parseDate(birth);
  const t = parseDate(today);
  if (b === null || t === null) throw new Error('ageOn needs YYYY-MM-DD dates');
  const before = t.m < b.m || (t.m === b.m && t.d < b.d);
  return t.y - b.y - (before ? 1 : 0);
}

export type Credit = { available: number; expired_unused: number; bought: boolean };
export type WorkoutPart = { kind: 'personal' | 'couples'; state: 'count' | 'renew'; n: number };

export function workoutLine(credit: Credit | null, couples: Credit | null): WorkoutPart[] {
  const out: WorkoutPart[] = [];
  const add = (kind: WorkoutPart['kind'], c: Credit | null): void => {
    if (c === null || !c.bought) return;
    out.push(c.available <= 0 ? { kind, state: 'renew', n: 0 } : { kind, state: 'count', n: c.available });
  };
  add('personal', credit);
  add('couples', couples);
  return out;
}
