const E164 = /^\+[1-9][0-9]{7,14}$/;
/** An Israeli number has 8 (landline) or 9 (mobile) national digits and no trunk zero after the country code. */
const ISRAEL = /^\+972[1-9][0-9]{7,8}$/;

/**
 * The manager's phone as E.164. Accepts Meta's form without a plus ('9725…'), spaced or dashed international form,
 * and an Israeli local number ('05…'). Returns null for anything else: '+972 054…', which can never be verified, and
 * other digits with no plus ('547109495' is a local number that lost its zero), which would be read as another
 * country's number. Either way the manager would stay invited.
 */
export function normalisePhone(raw: string): string | null {
  const s = raw.replace(/[\s\-().]/g, '');
  let candidate: string;
  if (/^0[0-9]{8,9}$/.test(s)) candidate = `+972${s.slice(1)}`;
  else if (/^972[0-9]+$/.test(s)) candidate = `+${s}`;
  else candidate = s;
  if (!E164.test(candidate)) return null;
  return candidate.startsWith('+972') && !ISRAEL.test(candidate) ? null : candidate;
}

/** The first 4 and last 2 characters, the rest hidden, so output never shows the whole number. */
export function maskPhone(e164: string): string {
  return e164.slice(0, 4) + '•'.repeat(Math.max(0, e164.length - 6)) + e164.slice(-2);
}
