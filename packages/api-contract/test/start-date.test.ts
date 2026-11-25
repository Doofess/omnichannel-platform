import { describe, expect, it } from 'vitest';
import { START_DATE_MIN, isStartDate, latestStartDate } from '../src/details.js';

describe('the start date in the chain (D510)', () => {
  const today = '2026-11-25';

  it('starts at 1980-01-01', () => {
    expect(START_DATE_MIN).toBe('1980-01-01');
  });

  it.each([
    ['1979-12-31', false],
    ['1980-01-01', true],
    ['2026-11-25', true],
    ['2027-11-25', true],
    ['2027-11-26', false],
    ['2026-02-30', false],
    ['2025-02-29', false],
    ['not-a-date', false],
    ['2026-4-1', false],
  ])('isStartDate(%s) is %s with today 2026-11-25', (s, want) => {
    expect(isStartDate(s, today)).toBe(want);
  });

  it('latestStartDate is the same day a year later; 29 February gives 28 February', () => {
    expect(latestStartDate('2026-11-25')).toBe('2027-11-25');
    expect(latestStartDate('2028-02-29')).toBe('2029-02-28');
    expect(latestStartDate('2027-12-31')).toBe('2028-12-31');
  });

  it('a leap day is a valid start date in a leap year only', () => {
    expect(isStartDate('2024-02-29', today)).toBe(true);
    expect(isStartDate('2023-02-29', today)).toBe(false);
  });
});
