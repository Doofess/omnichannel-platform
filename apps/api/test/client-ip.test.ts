import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { clientIpFrom, ipDigest, ipKeyFrom, keyDigest, normaliseIp } from '../src/http/client-ip.js';
import { testEnv } from './support/harness.js';

describe('clientIpFrom', () => {
  it('on Vercel x-real-ip wins, then the first x-forwarded-for entry', () => {
    expect(clientIpFrom(new Headers({ 'x-real-ip': '198.51.100.1', 'x-forwarded-for': '203.0.113.9, 10.0.0.1' }), '127.0.0.1', true)).toBe('198.51.100.1');
    expect(clientIpFrom(new Headers({ 'x-forwarded-for': '203.0.113.9, 10.0.0.1' }), '127.0.0.1', true)).toBe('203.0.113.9');
  });

  it('off Vercel the headers are ignored', () => {
    expect(clientIpFrom(new Headers({ 'x-real-ip': '198.51.100.1' }), '127.0.0.1', false)).toBe('127.0.0.1');
    expect(clientIpFrom(new Headers(), undefined, false)).toBe('local');
  });

  it('on Vercel without either header the socket address, then local', () => {
    expect(clientIpFrom(new Headers(), '127.0.0.1', true)).toBe('127.0.0.1');
    expect(clientIpFrom(new Headers(), undefined, true)).toBe('local');
  });
});

describe('ipDigest', () => {
  it('IPv6 addresses in one /64 share a key; IPv4-mapped equals IPv4', () => {
    const k = Buffer.alloc(32, 7);
    expect(ipDigest(k, '2001:db8:1:2:aaaa::1').equals(ipDigest(k, '2001:DB8:1:2:bbbb::2'))).toBe(true);
    expect(ipDigest(k, '2001:db8:1:2::1').equals(ipDigest(k, '2001:db8:1:3::1'))).toBe(false);
    expect(ipDigest(k, '::ffff:192.0.2.1').equals(ipDigest(k, '192.0.2.1'))).toBe(true);
    expect(ipDigest(k, '::ffff:c000:201').equals(ipDigest(k, '192.0.2.1'))).toBe(true);
  });

  it('is the plain HMAC-SHA256 of the normalised address', () => {
    const k = Buffer.alloc(32, 9);
    expect(ipDigest(k, '192.0.2.1').equals(keyDigest(k, normaliseIp('192.0.2.1')))).toBe(true);
    expect(keyDigest(k, '+972500000001').equals(createHmac('sha256', k).update('+972500000001').digest())).toBe(true);
    expect(ipDigest(k, '192.0.2.1').equals(ipDigest(k, '192.0.2.2'))).toBe(false);
  });
});

describe('ipKeyFrom', () => {
  it('uses IP_KEY when set and otherwise HMAC-SHA256(REQUEST_DIGEST_KEY, "ip-key")', () => {
    const set = 'i'.repeat(40);
    expect(ipKeyFrom({ ...testEnv, IP_KEY: set }).equals(Buffer.from(set))).toBe(true);
    const derived = createHmac('sha256', testEnv.REQUEST_DIGEST_KEY).update('ip-key').digest();
    expect(ipKeyFrom({ ...testEnv }).equals(derived)).toBe(true);
  });
});
