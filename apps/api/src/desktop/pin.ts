import { createHmac } from 'node:crypto';
import type { Env } from '../env.js';

// The Windows PIN: four digits per person. The API never stores or logs one; it keeps HMAC-SHA256(pepper, account || salt
// || pin) with a 16-byte random salt per PIN. The pepper lives outside the database, so a database read alone cannot
// test guesses; the lock after five wrong tries bounds an online guesser.

/** Bytes of the random salt kept with each PIN (the column is checked to 16). */
export const PIN_SALT_BYTES = 16;

/**
 * A PIN that is too easy to guess: all four digits the same, or a straight run up or down by one (1234, 6789, 9876, 3210).
 * 7890 and 0987 do not wrap, so they are allowed.
 */
export function pinTooSimple(pin: string): boolean {
  const d = [...pin].map(Number);
  if (d.every((x) => x === d[0])) return true;
  const steps = d.slice(1).map((x, i) => x - (d[i] as number));
  return steps.every((s) => s === 1) || steps.every((s) => s === -1);
}

/** The 32-byte digest of a PIN for an account: the account id (ASCII), then the salt, then the PIN (ASCII). */
export function pinDigest(pepper: Buffer, accountId: string, salt: Buffer, pin: string): Buffer {
  return createHmac('sha256', pepper).update(accountId, 'ascii').update(salt).update(pin, 'ascii').digest();
}

/**
 * PIN_PEPPER when set; otherwise a key derived from REQUEST_DIGEST_KEY, so the API still starts before the owner sets one.
 * Setting PIN_PEPPER later makes every stored PIN fail: those people unlock with the quick code and set a new PIN.
 */
export function pinPepperFrom(env: Env): Buffer {
  if (env.PIN_PEPPER !== undefined) return Buffer.from(env.PIN_PEPPER);
  return createHmac('sha256', env.REQUEST_DIGEST_KEY).update('pin-pepper').digest();
}
