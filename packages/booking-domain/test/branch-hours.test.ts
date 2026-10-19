import { describe, it, expect } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import {
  PILOT_TIME_ZONE,
  effectiveWindows,
  fitsBranchHours,
  isOutsideBranchHours,
  type SpecialDate,
} from '../src/index.js';
import { BRANCH_HOURS_CASES, PILOT_REGULAR_HOURS } from './cases/branch-hours-cases.js';

function specialsOf(c: (typeof BRANCH_HOURS_CASES)[number]): SpecialDate[] {
  if (!c.special) return [];
  return [
    {
      date: Temporal.PlainDate.from(c.special.date),
      closed: c.special.closed,
      windows: c.special.windows.map(([s, e]) => ({
        start: Temporal.PlainTime.from(s),
        end: Temporal.PlainTime.from(e),
      })),
    },
  ];
}

describe('branch hours', () => {
  it.each(BRANCH_HOURS_CASES)('$name', (c) => {
    const args = [
      Temporal.Instant.from(c.startsAt),
      Temporal.Instant.from(c.endsAt),
      PILOT_REGULAR_HOURS,
      specialsOf(c),
      PILOT_TIME_ZONE,
    ] as const;
    expect(fitsBranchHours(...args)).toBe(c.expected);
    expect(isOutsideBranchHours(...args)).toBe(!c.expected);
  });

  it('saturday has two windows in start order', () => {
    const w = effectiveWindows(Temporal.PlainDate.from('2026-11-07'), PILOT_REGULAR_HOURS, []);
    expect(w.map((x) => `${x.start.toString()}-${x.end.toString()}`)).toEqual(['08:00:00-13:00:00', '17:00:00-22:00:00']);
  });
});
