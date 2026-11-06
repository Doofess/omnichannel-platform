const E164 = /^\+[1-9][0-9]{7,14}$/;

/**
 * The manager's phone as E.164. Accepts Meta's form without a plus ('9725…'), spaced or dashed international form,
 * and an Israeli local number ('05…'). Returns null for anything else.
 */
export function normalisePhone(raw: string): string | null {
  const s = raw.replace(/[\s\-().]/g, '');
  let candidate: string;
  if (/^0[0-9]{8,9}$/.test(s)) candidate = `+972${s.slice(1)}`;
  else if (/^[0-9]+$/.test(s)) candidate = `+${s}`;
  else candidate = s;
  return E164.test(candidate) ? candidate : null;
}

/** The first 4 and last 2 characters, the rest hidden, so output never shows the whole number. */
export function maskPhone(e164: string): string {
  return e164.slice(0, 4) + '•'.repeat(Math.max(0, e164.length - 6)) + e164.slice(-2);
}
