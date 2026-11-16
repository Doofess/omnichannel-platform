import { describe, expect, it } from 'vitest';
import { formatPhone } from '../src/phone.js';

describe('formatPhone (D439)', () => {
  it('writes an Israeli mobile number in the national form', () => {
    expect(formatPhone('+972509700001')).toBe('050-970-0001');
    expect(formatPhone('972509700001')).toBe('050-970-0001');
    expect(formatPhone('+972771234567')).toBe('077-123-4567');
  });

  it('groups a nine-digit national number 2-3-4', () => {
    expect(formatPhone('+97231234567')).toBe('03-123-4567');
  });

  it('keeps other countries in the plus form', () => {
    expect(formatPhone('+15551234567')).toBe('+15551234567');
    expect(formatPhone('15551234567')).toBe('+15551234567');
  });

  it('returns anything else as given', () => {
    expect(formatPhone('+9721234')).toBe('+9721234');
    expect(formatPhone('')).toBe('');
    expect(formatPhone('abc')).toBe('abc');
  });
});
