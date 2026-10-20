import { describe, it, expect } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import { PILOT_TIME_ZONE, periodSchedule, isPeriodEditable, periodStartsToMaterialize, PERIOD_HORIZON_DAYS, DomainError } from '../src/index.js';

const d = (s: string) => Temporal.PlainDate.from(s);
const z = (s: string) => Temporal.Instant.from(s);
const tz = PILOT_TIME_ZONE;

describe('periodSchedule', () => {
  it('weekly_schedule', () => {
    const p = periodSchedule({ startsOn: d('2026-11-01'), kind: 'weekly', anchorSunday: null, timeZone: tz });
    expect(p.endsOn.toString()).toBe('2026-11-08');
    expect(p.locksAt.equals(z('2026-10-30T10:00Z'))).toBe(true);
    expect(p.lockReminderAt.equals(z('2026-10-28T16:00Z'))).toBe(true);
  });
  it('lock_instants_in_fall_back_week', () => {
    const p = periodSchedule({ startsOn: d('2026-10-25'), kind: 'weekly', anchorSunday: null, timeZone: tz });
    expect(p.locksAt.equals(z('2026-10-23T09:00Z'))).toBe(true);
    expect(p.lockReminderAt.equals(z('2026-10-21T15:00Z'))).toBe(true);
  });
  it('lock_instants_in_spring_forward_week', () => {
    const p = periodSchedule({ startsOn: d('2027-03-28'), kind: 'weekly', anchorSunday: null, timeZone: tz });
    expect(p.locksAt.equals(z('2027-03-26T09:00Z'))).toBe(true);
    expect(p.lockReminderAt.equals(z('2027-03-24T16:00Z'))).toBe(true);
  });
  it('two_weekly_congruent', () => {
    const anchorSunday = d('2026-11-01');
    const p = periodSchedule({ startsOn: d('2026-11-15'), kind: 'two_weekly', anchorSunday, timeZone: tz });
    expect(p.endsOn.toString()).toBe('2026-11-29');
    expect(() =>
      periodSchedule({ startsOn: d('2026-11-08'), kind: 'two_weekly', anchorSunday, timeZone: tz }),
    ).toThrowError(expect.objectContaining({ code: 'INVALID_REQUEST' }));
    expect(() =>
      periodSchedule({ startsOn: d('2026-11-15'), kind: 'two_weekly', anchorSunday: null, timeZone: tz }),
    ).toThrowError(expect.objectContaining({ code: 'CONFIGURATION_INCOMPLETE' }));
    expect(() =>
      periodSchedule({ startsOn: d('2026-11-02'), kind: 'weekly', anchorSunday: null, timeZone: tz }),
    ).toThrowError(expect.objectContaining({ code: 'INVALID_REQUEST' }));
  });
  it('editable_until_lock', () => {
    const locksAt = z('2026-10-30T10:00Z');
    expect(isPeriodEditable(locksAt, locksAt.subtract({ seconds: 1 }))).toBe(true);
    expect(isPeriodEditable(locksAt, locksAt)).toBe(false);
  });
});

describe('periodStartsToMaterialize', () => {
  const str = (a: Temporal.PlainDate[]) => a.map(String);
  it('horizon_constant', () => expect(PERIOD_HORIZON_DAYS).toBe(28));
  it('weekly', () => {
    expect(
      str(periodStartsToMaterialize({ kind: 'weekly', anchorSunday: null, today: d('2027-01-06'), horizonDays: 28 })),
    ).toEqual(['2027-01-10', '2027-01-17', '2027-01-24', '2027-01-31']);
  });
  it('excludes_today_when_sunday', () => {
    const r = str(periodStartsToMaterialize({ kind: 'weekly', anchorSunday: null, today: d('2027-01-10'), horizonDays: 28 }));
    expect(r).not.toContain('2027-01-10');
    expect(r[0]).toBe('2027-01-17');
  });
  it('two_weekly_aligned', () => {
    expect(
      str(periodStartsToMaterialize({ kind: 'two_weekly', anchorSunday: d('2027-01-03'), today: d('2027-01-06'), horizonDays: 28 })),
    ).toEqual(['2027-01-17', '2027-01-31']);
  });
  it('two_weekly_null_anchor_throws', () => {
    try {
      periodStartsToMaterialize({ kind: 'two_weekly', anchorSunday: null, today: d('2027-01-06'), horizonDays: 28 });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(DomainError);
      expect((e as DomainError).code).toBe('CONFIGURATION_INCOMPLETE');
    }
  });
});
