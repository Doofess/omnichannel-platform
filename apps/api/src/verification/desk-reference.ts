import { createHmac, randomBytes } from 'node:crypto';
import type { Env } from '../env.js';

// The desk reference (D393): six upper-case hex characters from three random bytes, shown only to the person who asked for a
// desk sign-in. The database keeps HMAC-SHA256(deskReferenceKey, reference), so a database read cannot recover one; the staff
// member's typed reference is digested the same way before it is compared. Nothing here logs or returns a key or a digest.

/** A new reference: three random bytes as six upper-case hex characters. */
export function newDeskReference(): string {
  return randomBytes(3).toString('hex').toUpperCase();
}

/** The key the digests are made with, derived from REQUEST_DIGEST_KEY (the pattern of `pinPepperFrom`). */
export function deskReferenceKeyFrom(env: Env): Buffer {
  return createHmac('sha256', env.REQUEST_DIGEST_KEY).update('desk-reference').digest();
}

/** The 32-byte digest of a reference; case does not matter. */
export function deskReferenceDigest(key: Buffer, reference: string): Buffer {
  return createHmac('sha256', key).update(reference.toUpperCase()).digest();
}
