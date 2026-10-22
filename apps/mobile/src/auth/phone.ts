import { PHONE_E164 } from '@omni/api-contract';

/**
 * Turns what a person types into E.164, or null. Israeli local numbers (`05X-XXX-XXXX`) become `+9725X…`; a
 * leading `+972` is kept, with a stray trunk `0` after it dropped; any other `+` number is kept as typed.
 */
export function normalizePhone(input: string): string | null {
  const compact = input.replace(/[\s\-().]/g, '');
  let e164: string;
  if (compact.startsWith('+972')) e164 = `+972${compact.slice(4).replace(/^0/, '')}`;
  else if (compact.startsWith('+')) e164 = compact;
  else if (compact.startsWith('972')) e164 = `+972${compact.slice(3).replace(/^0/, '')}`;
  else if (compact.startsWith('0')) e164 = `+972${compact.slice(1)}`;
  else return null;
  return PHONE_E164.test(e164) ? e164 : null;
}

/** Whole seconds until an ISO instant, or `fallback` when it is missing, unreadable, past or implausibly far. */
export function secondsUntil(iso: string | undefined, fallback = 60): number {
  const s = Math.ceil((Date.parse(iso ?? '') - Date.now()) / 1000);
  return Number.isFinite(s) && s >= 1 && s <= 600 ? s : fallback;
}
