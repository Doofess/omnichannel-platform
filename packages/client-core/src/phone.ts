/** A phone number as a person reads it (D439): Israeli numbers in the national form `050-970-0001`, others as `+digits`. */
export function formatPhone(e164: string): string {
  const rest = e164.startsWith('+') ? e164.slice(1) : e164;
  if (!/^\d+$/.test(rest)) return e164;
  if (rest.startsWith('972')) {
    const national = `0${rest.slice(3)}`;
    if (national.length === 10) return `${national.slice(0, 3)}-${national.slice(3, 6)}-${national.slice(6)}`;
    if (national.length === 9) return `${national.slice(0, 2)}-${national.slice(2, 5)}-${national.slice(5)}`;
  }
  return `+${rest}`;
}

/** The grey example every phone field shows while empty (S16): digits only, so it needs no catalog key. */
export const PHONE_EXAMPLE = '050-123-4567';

/**
 * Characters the reader drops, by code point (Java's `\s` is ASCII-only, so the port lists them too): the invisible marks
 * of `apps/api/src/members/search.ts` and the separators, including no-break spaces and the Unicode dashes.
 */
const DROPPED = new Set<number>([
  // invisible marks
  0x00ad, 0x061c, 0x200b, 0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2060, 0x2066, 0x2067, 0x2068, 0x2069,
  0xfeff,
  // separators: ASCII white space, no-break and narrow no-break spaces, hyphen-like dashes, dot and brackets
  0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x20, 0x00a0, 0x202f, 0x002d, 0x05be, 0x2212, 0x2e, 0x28, 0x29,
]);

function isDropped(code: number): boolean {
  return DROPPED.has(code) || (code >= 0x2000 && code <= 0x200a) || (code >= 0x2010 && code <= 0x2015);
}

/** Digits count of an Israeli national number by its first digit, or null when no Israeli number starts so. */
function nationalLength(first: string): number | null {
  if ('23489'.includes(first)) return 8;
  if (first === '5' || first === '7') return 9;
  if (first === '1') return 10;
  return null;
}

function israeli(rest: string): string | null {
  const national = rest.startsWith('0') ? rest.slice(1) : rest;
  if (national === '') return null;
  const length = nationalLength(national[0] as string);
  return length !== null && national.length === length ? `+972${national}` : null;
}

/**
 * Reads what a person typed or pasted as an E.164 number, or null (S16). Israeli numbers need the right length for
 * their first digit; other countries must be `+` and 8 to 15 digits.
 */
export function normalizePhone(raw: string): string | null {
  let compact = '';
  for (const ch of raw) if (!isDropped(ch.codePointAt(0) as number)) compact += ch;
  if (!/^\+?\d+$/.test(compact)) return null;
  if (compact.startsWith('+972')) return israeli(compact.slice(4));
  if (compact.startsWith('00972')) return israeli(compact.slice(5));
  if (compact.startsWith('972')) return israeli(compact.slice(3));
  let other: string;
  if (compact.startsWith('+')) other = compact;
  else if (compact.startsWith('00')) other = `+${compact.slice(2)}`;
  else if (compact.startsWith('0')) return israeli(compact);
  else return null;
  return /^\+[1-9]\d{7,14}$/.test(other) ? other : null;
}

/**
 * What a phone field means (S16): the text read by `normalizePhone`; or, when that reads nothing, the `stored` number when the
 * field still shows the number the form opened on (an old number of an impossible length stays what it was); otherwise null.
 */
export function readPhoneField(text: string, stored: string | null): string | null {
  const read = normalizePhone(text);
  if (read !== null) return read;
  return stored !== null && phoneChars(text) === phoneChars(phoneForEditing(stored)) ? stored : null;
}

/** What a phone field keeps of its text (S16): ASCII digits, and a `+` only as the first kept character. */
export function phoneChars(text: string): string {
  let kept = '';
  for (const ch of text) {
    if (ch >= '0' && ch <= '9') kept += ch;
    else if (ch === '+' && kept === '') kept = '+';
  }
  return kept;
}

/** Splits `digits` after the given group sizes; the dash shows only once a digit follows it, and the rest stays in the last group. */
function grouped(digits: string, sizes: number[]): string {
  const parts: string[] = [];
  let at = 0;
  for (const size of sizes) {
    if (at >= digits.length) break;
    parts.push(digits.slice(at, at + size));
    at += size;
  }
  if (at < digits.length) parts.push(digits.slice(at));
  return parts.join('-');
}

function nationalGrouped(digits: string): string {
  const second = digits[1];
  if (second === '5' || second === '7') return grouped(digits, [3, 3]);
  if (second !== undefined && '23489'.includes(second)) return grouped(digits, [2, 3]);
  return digits;
}

/** The held characters with the dashes a person expects while typing (S16); display only, nothing is replaced. */
export function formatPhoneTyping(chars: string): string {
  if (chars.startsWith('+972')) {
    const rest = chars.slice(4);
    if (rest === '') return '+972';
    const first = rest[0] as string;
    let shown = rest;
    if (first === '0') shown = nationalGrouped(rest);
    else if (first === '5' || first === '7') shown = grouped(rest, [2, 3]);
    else if ('2349'.includes(first) || first === '8') shown = grouped(rest, [1, 3]);
    else if (first === '1') shown = grouped(rest, [1, 3, 3]);
    return `+972 ${shown}`;
  }
  return chars.startsWith('0') ? nationalGrouped(chars) : chars;
}

/** What an edit form shows for a stored number (S16, D439): `+972` numbers in the national form, any other value as stored. */
export function phoneForEditing(e164: string): string {
  return /^\+972[2-9]/.test(e164) ? `0${e164.slice(4)}` : e164;
}
