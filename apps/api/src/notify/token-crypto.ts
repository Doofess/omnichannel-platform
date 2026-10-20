import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';

// Push tokens at rest (D172): AES-256-GCM under PUSH_TOKEN_KEY, stored as iv (12) || tag (16) || ciphertext.
// The fingerprint that makes a token findable is HMAC-SHA256 under a subkey derived from the same key with the
// label `fingerprint`, so it never shares key material with the encryption.

const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const FINGERPRINT_LABEL = 'fingerprint';

/** PUSH_TOKEN_KEY as bytes: base64 (canonical, padded) of exactly 32 bytes, else it throws. */
export function parsePushTokenKey(b64: string): Buffer {
  const key = Buffer.from(b64, 'base64');
  if (key.length !== KEY_BYTES || key.toString('base64') !== b64) {
    throw new Error('PUSH_TOKEN_KEY must be base64 of exactly 32 bytes');
  }
  return key;
}

function checkKey(key: Buffer): void {
  if (key.length !== KEY_BYTES) throw new Error('push token key must be 32 bytes');
}

/** iv || tag || ciphertext, with a fresh random iv per call. */
export function encryptToken(key: Buffer, token: string): Buffer {
  checkKey(key);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
  const body = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]);
}

/** The token text, or a throw when the bytes were altered, truncated or sealed under another key. */
export function decryptToken(key: Buffer, sealed: Buffer): string {
  checkKey(key);
  if (sealed.length < IV_BYTES + TAG_BYTES) throw new Error('sealed push token is too short');
  const iv = sealed.subarray(0, IV_BYTES);
  const tag = sealed.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
  const body = sealed.subarray(IV_BYTES + TAG_BYTES);
  const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
}

/** HMAC-SHA256 of the token under the derived fingerprint key (32 bytes). */
export function fingerprintToken(key: Buffer, token: string): Buffer {
  checkKey(key);
  const sub = Buffer.from(hkdfSync('sha256', key, Buffer.alloc(0), FINGERPRINT_LABEL, KEY_BYTES));
  return createHmac('sha256', sub).update(token, 'utf8').digest();
}
