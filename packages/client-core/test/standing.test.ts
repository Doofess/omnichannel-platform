import { describe, expect, it } from 'vitest';
import { clampMinutes, formatSlot, gridTimes, ownSkipKey } from '../src/standing.js';

// The helpers the phone and the desktop share (plan 25 task 7). The phone's own tests keep covering them through its re-export.
describe('standing helpers', () => {
  it('the grid runs 06:00 to 22:30 every 30 minutes', () => {
    const g = gridTimes();
    expect([g.length, g[0], g[1], g[33]]).toEqual([34, '06:00', '06:30', '22:30']);
  });

  it('minutes are clamped to 15..240 in steps of 15', () => {
    expect([clampMinutes(10), clampMinutes(250), clampMinutes(62), clampMinutes(60)]).toEqual([15, 240, 60, 60]);
  });

  it('a slot reads the weekday from the catalog and keeps the local time as sent', () => {
    const t = (k: string, a?: Record<string, string | number>) => (a ? `${k}:${a.n}` : k);
    expect(formatSlot({ weekday: 5, local_time: '07:30', duration_minutes: 45 }, t)).toBe('appointments.weekdayShort.5 07:30 · standing.slotMinutes:45');
  });

  it('only the two standing-time codes have their own skip copy', () => {
    expect(ownSkipKey('MEMBER_OVERLAP')).toBe('standing.skip.MEMBER_OVERLAP');
    expect(ownSkipKey('TYPE_DISABLED')).toBe('standing.skip.TYPE_DISABLED');
    expect(ownSkipKey('NO_CREDIT')).toBeNull();
    expect(ownSkipKey(undefined)).toBeNull();
  });
});
