import { createHmac } from 'node:crypto';
import { isIPv4, isIPv6 } from 'node:net';
import type { Context } from 'hono';
import type { AppEnv } from '../app.js';
import type { Env } from '../env.js';

// The caller's address for the public limits. On Vercel the platform sets x-real-ip and x-forwarded-for, so they are
// trusted there and nowhere else (anywhere else a caller could send any value). Only a keyed digest of the address
// is ever stored or used as a limit key.

/** The address the limits count: x-real-ip, then the first x-forwarded-for entry (Vercel only), else the socket. */
export function clientIpFrom(headers: Headers, socketAddress: string | undefined, onVercel: boolean): string {
  if (onVercel) {
    const real = headers.get('x-real-ip')?.trim();
    if (real !== undefined && real !== '') return real;
    const forwarded = headers.get('x-forwarded-for')?.split(',')[0]?.trim();
    if (forwarded !== undefined && forwarded !== '') return forwarded;
  }
  return socketAddress !== undefined && socketAddress !== '' ? socketAddress : 'local';
}

/** The request's client address; see `clientIpFrom`. The socket address exists under `@hono/node-server` only. */
export function clientIp(c: Context<AppEnv>): string {
  const env = c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined;
  const vercel = c.get('deps').env.VERCEL_ENV;
  return clientIpFrom(c.req.raw.headers, env?.incoming?.socket?.remoteAddress, vercel !== undefined && vercel !== '');
}

/** Eight 16-bit groups of an IPv6 address, or null when it does not parse (an embedded IPv4 tail is two groups). */
function ipv6Groups(ip: string): number[] | null {
  let text = ip;
  const tail = /(\d{1,3}(?:\.\d{1,3}){3})$/.exec(text);
  if (tail !== null) {
    const parts = tail[1]!.split('.').map(Number);
    if (parts.some((p) => p > 255)) return null;
    const hi = ((parts[0]! << 8) | parts[1]!).toString(16);
    const lo = ((parts[2]! << 8) | parts[3]!).toString(16);
    text = text.slice(0, text.length - tail[1]!.length) + `${hi}:${lo}`;
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] === '' ? [] : halves[0]!.split(':');
  const rest = halves.length === 2 ? (halves[1] === '' ? [] : halves[1]!.split(':')) : [];
  const fill = halves.length === 2 ? 8 - head.length - rest.length : 0;
  if (fill < 0 || (halves.length === 1 && head.length !== 8)) return null;
  const groups = [...head, ...Array<string>(fill).fill('0'), ...rest].map((g) => Number.parseInt(g, 16));
  return groups.length === 8 && groups.every((g) => Number.isInteger(g) && g >= 0 && g <= 0xffff) ? groups : null;
}

/** IPv4-mapped IPv6 becomes IPv4, any other IPv6 is cut to its /64, an IPv4 address stays as it is. */
export function normaliseIp(ip: string): string {
  const value = ip.trim().toLowerCase();
  if (isIPv4(value)) return value;
  if (!isIPv6(value)) return value;
  const g = ipv6Groups(value);
  if (g === null) return value;
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) {
    return `${g[6]! >> 8}.${g[6]! & 255}.${g[7]! >> 8}.${g[7]! & 255}`;
  }
  return `${g.slice(0, 4).map((x) => x.toString(16).padStart(4, '0')).join(':')}::/64`;
}

/** Plain HMAC-SHA256 of a value (a normalised address or a phone number) under `key`. */
export function keyDigest(key: Buffer, value: string): Buffer {
  return createHmac('sha256', key).update(value).digest();
}

/** The limit key of an address. */
export function ipDigest(key: Buffer, ip: string): Buffer {
  return keyDigest(key, normaliseIp(ip));
}

/** IP_KEY when set; otherwise a key derived from REQUEST_DIGEST_KEY, so the API still starts before the owner sets one. */
export function ipKeyFrom(env: Env): Buffer {
  if (env.IP_KEY !== undefined) return Buffer.from(env.IP_KEY);
  return createHmac('sha256', env.REQUEST_DIGEST_KEY).update('ip-key').digest();
}
