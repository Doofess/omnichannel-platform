import { CLIENT_NUMBER } from '@omni/api-contract';
import { normaliseText, type CellRead } from './cells.js';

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

export function fullName(c: CellRead): Norm<string> {
  return withText(c, (text) => ([...text].length <= 120 ? ok(text) : fail('invalid')));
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
