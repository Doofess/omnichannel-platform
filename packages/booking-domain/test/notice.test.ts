import { describe, it, expect } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import { isValidNoticeHours, meetsMemberNotice } from '../src/index.js';

describe('trainer notice (D114)', () => {
  it('accepts integers 6-36 only', () => {
    expect(isValidNoticeHours(6)).toBe(true);
    expect(isValidNoticeHours(36)).toBe(true);
    expect(isValidNoticeHours(5)).toBe(false);
    expect(isValidNoticeHours(37)).toBe(false);
    expect(isValidNoticeHours(6.5)).toBe(false);
  });
  it('meetsMemberNotice is inclusive at exactly the notice', () => {
    const start = Temporal.Instant.from('2026-11-10T10:00:00Z');
    const now = start.subtract({ hours: 6 });
    expect(meetsMemberNotice(start, now, 6)).toBe(true);
    expect(meetsMemberNotice(start, now.add({ seconds: 1 }), 6)).toBe(false);
  });
});
