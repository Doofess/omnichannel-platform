import { describe, it, expect } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import { PILOT_TIME_ZONE, periodSchedule, periodKindFor, isPeriodEditable, periodStartsToMaterialize, PERIOD_HORIZON_DAYS } from '../src/index.js';

const d = (s: string) => Temporal.PlainDate.from(s);
const z = (s: string) => Temporal.Instant.from(s);
const tz = PILOT_TIME_ZONE;

describe('periodSchedule', () => {
  it('weekly_schedule', () => {
    const p = periodSchedule({ startsOn: d('2026-11-01'), kind: 'weekly', timeZone: tz });
    expect(p.endsOn.toString()).toBe('2026-11-08');
    expect(p.locksAt.equals(z('2026-10-30T10:00Z'))).toBe(true);
    expect(p.lockReminderAt.equals(z('2026-10-28T16:00Z'))).toBe(true);
  });
  it('lock_instants_in_fall_back_week', () => {
    const p = periodSchedule({ startsOn: d('2026-10-25'), kind: 'weekly', timeZone: tz });
    expect(p.locksAt.equals(z('2026-10-23T09:00Z'))).toBe(true);
    expect(p.lockReminderAt.equals(z('2026-10-21T15:00Z'))).toBe(true);
  });
  it('lock_instants_in_spring_forward_week', () => {
    const p = periodSchedule({ startsOn: d('2027-03-28'), kind: 'weekly', timeZone: tz });
    expect(p.locksAt.equals(z('2027-03-26T09:00Z'))).toBe(true);
    expect(p.lockReminderAt.equals(z('2027-03-24T16:00Z'))).toBe(true);
  });
  it('weekly_ahead_schedule', () => {
    const p = periodSchedule({ startsOn: d('2027-01-17'), kind: 'weekly_ahead', timeZone: tz });
    expect(p.endsOn.toString()).toBe('2027-01-24');
    expect(p.locksAt.equals(z('2027-01-08T10:00Z'))).toBe(true);
    expect(p.lockReminderAt.equals(z('2027-01-06T16:00Z'))).toBe(true);
  });
  it('weekly_schedule_2027_01_10', () => {
    const p = periodSchedule({ startsOn: d('2027-01-10'), kind: 'weekly', timeZone: tz });
    expect(p.endsOn.toString()).toBe('2027-01-17');
    expect(p.locksAt.equals(z('2027-01-08T10:00Z'))).toBe(true);
    expect(p.lockReminderAt.equals(z('2027-01-06T16:00Z'))).toBe(true);
  });
  it('weekly_ahead_spring_forward', () => {
    const p = periodSchedule({ startsOn: d('2027-04-04'), kind: 'weekly_ahead', timeZone: tz });
    expect(p.locksAt.equals(z('2027-03-26T09:00Z'))).toBe(true);
    expect(p.lockReminderAt.equals(z('2027-03-24T16:00Z'))).toBe(true);
  });
  it('weekly_ahead_fall_back', () => {
    const p = periodSchedule({ startsOn: d('2026-11-01'), kind: 'weekly_ahead', timeZone: tz });
    expect(p.locksAt.equals(z('2026-10-23T09:00Z'))).toBe(true);
    expect(p.lockReminderAt.equals(z('2026-10-21T15:00Z'))).toBe(true);
  });
  it('non_sunday_start_throws', () => {
    for (const kind of ['weekly', 'weekly_ahead'] as const) {
      expect(() => periodSchedule({ startsOn: d('2026-11-02'), kind, timeZone: tz })).toThrowError(
        expect.objectContaining({ code: 'INVALID_REQUEST' }),
      );
    }
  });
  it('period_kind_for_provider', () => {
    expect(periodKindFor('trainer')).toBe('weekly');
    expect(periodKindFor('consultant')).toBe('weekly_ahead');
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
      str(periodStartsToMaterialize({ today: d('2027-01-06'), horizonDays: 28 })),
    ).toEqual(['2027-01-10', '2027-01-17', '2027-01-24', '2027-01-31']);
  });
  it('excludes_today_when_sunday', () => {
    const r = str(periodStartsToMaterialize({ today: d('2027-01-10'), horizonDays: 28 }));
    expect(r).not.toContain('2027-01-10');
    expect(r[0]).toBe('2027-01-17');
  });
});
