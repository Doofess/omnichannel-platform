import { createHash, randomBytes } from 'node:crypto';

/** A remembered PC stays remembered this long after its last full or quick sign-in (D255). */
export const DESKTOP_DEVICE_TTL_DAYS = 30;
export const DESKTOP_DEVICE_TTL_SECONDS = DESKTOP_DEVICE_TTL_DAYS * 24 * 60 * 60;

/** 32 random bytes as 43 base64url characters. Sent only in request bodies; the server keeps `deviceDigest` of it. */
export function newDeviceToken(): string {
  return randomBytes(32).toString('base64url');
}

/** sha256 of the token, the 32 bytes stored in app.desktop_devices.token_digest. The token has 256 bits, so no salt. */
export function deviceDigest(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}
