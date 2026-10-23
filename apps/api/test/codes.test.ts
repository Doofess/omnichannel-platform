import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { codeDigest, codeMatches, newCode, unguessable } from '../src/verification/codes.js';

const key = randomBytes(32);
const id = '11111111-1111-4111-8111-111111111111';

describe('codes', () => {
  it('newCode is always six digits', () => {
    for (let i = 0; i < 1000; i++) expect(newCode()).toMatch(/^\d{6}$/);
  });

  it('matches the same id and code', () => {
    expect(codeMatches(key, id, '012345', codeDigest(key, id, '012345'))).toBe(true);
  });

  it('does not match another id, another code, another key or a missing digest', () => {
    const d = codeDigest(key, id, '012345');
    expect(codeMatches(key, '22222222-2222-4222-8222-222222222222', '012345', d)).toBe(false);
    expect(codeMatches(key, id, '012346', d)).toBe(false);
    expect(codeMatches(randomBytes(32), id, '012345', d)).toBe(false);
    expect(codeMatches(key, id, '012345', null)).toBe(false);
    expect(codeMatches(key, id, '012345', Buffer.alloc(5))).toBe(false);
  });

  it('unguessable is never a six-digit code and differs each time', () => {
    const a = unguessable();
    expect(a).not.toMatch(/^\d{6}$/);
    expect(a).not.toBe(unguessable());
  });
});
