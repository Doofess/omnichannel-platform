import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Temporal } from 'temporal-polyfill';
import {
  addDays,
  dayRange,
  formatRange,
  formatTime,
  localDate,
  minutesFromDayStart,
  rangeOf,
  todayLocal,
  weekOf,
} from '../src/time.js';

const d = (s: string) => Temporal.PlainDate.from(s);

describe('appointment time helpers (Asia/Jerusalem)', () => {
  it('weekOf starts on Sunday', () => {
    const week = weekOf(d('2026-10-28'));
    expect(week).toHaveLength(7);
    expect(week[0]!.toString()).toBe('2026-10-25');
    expect(week[6]!.toString()).toBe('2026-10-31');
  });

  it('dayRange of the 23-hour spring day', () => {
    expect(dayRange(d('2027-03-26'))).toEqual({ from: '2027-03-25T22:00:00Z', to: '2027-03-26T21:00:00Z' });
  });

  it('dayRange of Friday 27 March 2026 spans 23 hours (the clock moves forward at 02:00)', () => {
    const range = dayRange(d('2026-03-27'));
    expect(range).toEqual({ from: '2026-03-26T22:00:00Z', to: '2026-03-27T21:00:00Z' });
    expect((Date.parse(range.to) - Date.parse(range.from)) / 3_600_000).toBe(23);
  });

  it('dayRange of the 25-hour autumn day', () => {
    expect(dayRange(d('2026-10-25'))).toEqual({ from: '2026-10-24T21:00:00Z', to: '2026-10-25T22:00:00Z' });
  });

  it('rangeOf runs from the first midnight to the midnight after the last day', () => {
    expect(rangeOf(d('2026-10-25'), d('2026-10-31'))).toEqual({
      from: '2026-10-24T21:00:00Z',
      to: '2026-10-31T22:00:00Z',
    });
  });

  it('formatTime reads the Jerusalem wall clock before and after the DST start', () => {
    expect(formatTime('2026-10-27T05:30:00Z')).toBe('07:30');
    expect(formatTime('2027-03-26T05:30:00Z')).toBe('08:30');
  });

  it('formatRange joins two times', () => {
    expect(formatRange('2026-10-27T05:30:00Z', '2026-10-27T06:30:00Z')).toBe('07:30–08:30');
  });

  it('minutesFromDayStart counts wall-clock minutes', () => {
    expect(minutesFromDayStart('2027-03-26T05:00:00Z', d('2027-03-26'))).toBe(480);
  });

  it('localDate, addDays and todayLocal use the Jerusalem date', () => {
    expect(localDate('2026-10-27T22:30:00Z').toString()).toBe('2026-10-28');
    expect(addDays(d('2026-10-30'), 3).toString()).toBe('2026-11-02');
    expect(todayLocal(Temporal.Instant.from('2026-10-27T22:30:00Z')).toString()).toBe('2026-10-28');
  });



  it('the client-core sources never use device-zone date APIs', () => {
    const dir = join(import.meta.dirname, '..', 'src');
    for (const f of readdirSync(dir)) {
      const text = readFileSync(join(dir, f), 'utf8');
      expect(text).not.toMatch(/toLocaleTimeString|getHours|getDate/);
    }
  });
});
