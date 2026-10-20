import { createHmac, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { decryptToken, encryptToken, fingerprintToken, parsePushTokenKey } from '../src/notify/token-crypto.js';

const newKey = (): Buffer => randomBytes(32);
const TOKEN = 'ExponentPushToken[abcDEF123_-xyz]';

describe('push token crypto', () => {
  it('round-trips and lays the bytes out as iv || tag || ciphertext', () => {
    const key = newKey();
    const sealed = encryptToken(key, TOKEN);
    expect(sealed.length).toBe(12 + 16 + Buffer.byteLength(TOKEN));
    expect(decryptToken(key, sealed)).toBe(TOKEN);
    expect(sealed.includes(Buffer.from(TOKEN))).toBe(false);
  });

  it('uses a fresh iv every time', () => {
    const key = newKey();
    expect(encryptToken(key, TOKEN).equals(encryptToken(key, TOKEN))).toBe(false);
  });

  it('throws on a tampered iv, tag or ciphertext, a short input, or another key', () => {
    const key = newKey();
    const sealed = encryptToken(key, TOKEN);
    for (const at of [0, 12, 28]) {
      const bad = Buffer.from(sealed);
      bad[at] = (bad[at] ?? 0) ^ 1;
      expect(() => decryptToken(key, bad)).toThrow();
    }
    expect(() => decryptToken(key, sealed.subarray(0, 20))).toThrow();
    expect(() => decryptToken(newKey(), sealed)).toThrow();
  });

  it('fingerprints the same token alike and different keys or tokens apart', () => {
    const key = newKey();
    expect(fingerprintToken(key, TOKEN).equals(fingerprintToken(key, TOKEN))).toBe(true);
    expect(fingerprintToken(key, TOKEN).length).toBe(32);
    expect(fingerprintToken(newKey(), TOKEN).equals(fingerprintToken(key, TOKEN))).toBe(false);
    expect(fingerprintToken(key, TOKEN + 'x').equals(fingerprintToken(key, TOKEN))).toBe(false);
  });

  it('keeps the fingerprint key apart from the encryption key', () => {
    const key = newKey();
    
    const plain = createHmac('sha256', key).update(TOKEN).digest();
    expect(fingerprintToken(key, TOKEN).equals(plain)).toBe(false);
  });

  it('accepts only base64 of exactly 32 bytes as the key', () => {
    const good = randomBytes(32).toString('base64');
    expect(parsePushTokenKey(good).length).toBe(32);
    expect(() => parsePushTokenKey(randomBytes(31).toString('base64'))).toThrow();
    expect(() => parsePushTokenKey(randomBytes(33).toString('base64'))).toThrow();
    expect(() => parsePushTokenKey('not base64 !!')).toThrow();
    expect(() => parsePushTokenKey('')).toThrow();
  });
});
