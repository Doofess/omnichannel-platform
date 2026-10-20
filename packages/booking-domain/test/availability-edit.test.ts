import { describe, it, expect } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import {
  PILOT_TIME_ZONE,
  DomainError,
  normalizeWindows,
  removedBookings,
  windowsToWire,
  type Window,
  type WindowInput,
  type BookedRange,
} from '../src/index.js';

const TZ = PILOT_TIME_ZONE;
const w = (day_offset: number, local_start: string, local_end: string): WindowInput => ({
  day_offset,
  local_start,
  local_end,
});
const invalid = (input: WindowInput[]) => {
  try {
    normalizeWindows(input);
  } catch (e) {
    return e instanceof DomainError ? e.code : e;
  }
  return null;
};

const DAY = Temporal.PlainDate.from('2027-01-03');
const inst = (hhmm: string) =>
  DAY.toPlainDateTime(Temporal.PlainTime.from(hhmm)).toZonedDateTime(TZ).toInstant();
const win = (a: string, b: string): Window => ({
  startsAt: inst(a),
  endsAt: inst(b),
  periodId: 'p1',
  periodVersion: 1,
  state: 'draft',
  windowId: null,
});
const booking = (id: string, a: string, b: string): BookedRange => ({ id, startsAt: inst(a), endsAt: inst(b) });

describe('normalizeWindows', () => {
  it('accepts_quarter_hour_edges_and_sorts', () => {
    const out = normalizeWindows([w(1, '10:00', '11:15'), w(0, '06:00', '07:15')]);
    expect(out.map((o) => o.dayOffset)).toEqual([0, 1]);
    expect(out[0]!.end.toString()).toBe('07:15:00');
  });
  it('rejects_non_quarter_edges', () => {
    expect(invalid([w(0, '06:10', '08:00')])).toBe('WINDOW_INVALID');
  });
  it('rejects_start_not_before_end', () => {
    expect(invalid([w(0, '08:00', '08:00')])).toBe('WINDOW_INVALID');
    expect(invalid([w(0, '09:00', '08:00')])).toBe('WINDOW_INVALID');
  });
  it('rejects_overlap_same_day', () => {
    expect(invalid([w(2, '06:00', '08:00'), w(2, '07:45', '09:00')])).toBe('WINDOW_INVALID');
    expect(invalid([w(2, '06:00', '08:00'), w(3, '07:45', '09:00')])).toBeNull();
  });
  it('merges_touching_windows', () => {
    const out = normalizeWindows([w(0, '06:00', '08:00'), w(0, '08:00', '09:30')]);
    expect(out).toHaveLength(1);
    expect(out[0]!.start.toString()).toBe('06:00:00');
    expect(out[0]!.end.toString()).toBe('09:30:00');
  });
  it('rejects_bad_offset_and_format', () => {
    expect(invalid([w(-1, '06:00', '08:00')])).toBe('WINDOW_INVALID');
    expect(invalid([w(7, '06:00', '08:00')])).toBe('WINDOW_INVALID');
    expect(invalid([w(1.5, '06:00', '08:00')])).toBe('WINDOW_INVALID');
    expect(invalid([w(0, '6:00', '08:00')])).toBe('WINDOW_INVALID');
    expect(invalid([w(0, '06:00', '24:00')])).toBe('WINDOW_INVALID');
  });
  it('rejects_more_than_eight_windows_a_day', () => {
    const nine = Array.from({ length: 9 }, (_, i) => w(4, `${String(i * 2).padStart(2, '0')}:00`, `${String(i * 2).padStart(2, '0')}:30`));
    expect(invalid(nine)).toBe('WINDOW_INVALID');
    expect(invalid(nine.slice(0, 8))).toBeNull();
  });
  it('empty_list_is_valid', () => {
    expect(normalizeWindows([])).toEqual([]);
  });
  it('wire_round_trip', () => {
    const x = [w(1, '10:00', '11:15'), w(0, '08:00', '09:30'), w(0, '06:00', '08:00')];
    expect(windowsToWire(normalizeWindows(x))).toEqual([w(0, '06:00', '09:30'), w(1, '10:00', '11:15')]);
  });
});

describe('removedBookings', () => {
  it('a_booking_inside_removed_time_is_reported', () => {
    const out = removedBookings(
      [win('06:00', '12:00')],
      [win('06:00', '09:00')],
      [booking('in', '10:00', '11:00'), booking('kept', '07:00', '08:00')],
    );
    expect(out.map((b) => b.id)).toEqual(['in']);
  });
  it('a_booking_not_covered_before_the_edit_is_not_removed', () => {
    expect(removedBookings([win('06:00', '12:00')], [], [booking('out', '13:00', '14:00')])).toEqual([]);
  });
  it('a_booking_split_across_two_after_windows_is_removed', () => {
    const out = removedBookings(
      [win('06:00', '12:00')],
      [win('06:00', '09:00'), win('09:00', '12:00')],
      [booking('split', '08:30', '09:30')],
    );
    expect(out.map((b) => b.id)).toEqual(['split']);
  });
});
