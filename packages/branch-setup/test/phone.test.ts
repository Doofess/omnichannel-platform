import { describe, expect, it } from 'vitest';
import { maskPhone, normalisePhone } from '../src/phone.js';

describe('normalisePhone', () => {
  it.each(['972547109495', '+972 54-710-9495', '054-710-9495'])('normalises %s', (raw) => {
    expect(normalisePhone(raw)).toBe('+972547109495');
  });

  it.each(['12', 'abc', ''])('refuses %j', (raw) => {
    expect(normalisePhone(raw)).toBeNull();
  });
});

describe('maskPhone', () => {
  it('keeps the first 4 and last 2 characters', () => {
    expect(maskPhone('+972547109495')).toBe('+972•••••••95');
  });
});
