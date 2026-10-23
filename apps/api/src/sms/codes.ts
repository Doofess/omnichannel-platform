import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

/** A fresh six-digit code, zero-padded (D200). */
export const newCode = (): string => String(randomInt(0, 1_000_000)).padStart(6, '0');

/** HMAC-SHA256 over the challenge id and the code: a digest of one challenge cannot be replayed against another. */
export function codeDigest(key: Buffer, challengeId: string, code: string): Buffer {
  return createHmac('sha256', key).update(`${challengeId}:${code}`).digest();
}

/** Constant-time check of `code` against the stored digest. A missing digest (an old row) never matches. */
export function codeMatches(key: Buffer, challengeId: string, code: string, stored: Buffer | null): boolean {
  const expected = stored ?? Buffer.alloc(32);
  const actual = codeDigest(key, challengeId, code);
  const same = expected.length === actual.length && timingSafeEqual(expected, actual);
  return stored !== null && same;
}

/** A value no six-digit input can equal: the digest of it is stored for a number that is sent nothing (D181). */
export const unguessable = (): string => randomBytes(16).toString('hex');
