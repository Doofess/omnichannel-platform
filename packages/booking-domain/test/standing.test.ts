import { describe, it, expect } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import {
  validateStandingSlots,
  slotsOutsideTemplate,
  occurrenceRange,
  occurrenceDates,
  occurrenceDisplayInstant,
  STANDING_SKIP_REASONS,
  ERROR_HTTP_STATUS,
  type StandingSlot,
} from '../src/index.js';

const t = (s: string) => Temporal.PlainTime.from(s);
const slot = (weekday: number, time: string, durationMinutes = 60): StandingSlot => ({
  weekday,
  localTime: t(time),
  durationMinutes,
});
const d = (s: string) => Temporal.PlainDate.from(s);

describe('validateStandingSlots', () => {
  it('rejects_zero_and_fifteen_slots', () => {
    expect(validateStandingSlots([])).toMatchObject({ ok: false, reason: 'count' });
    const fifteen = Array.from({ length: 15 }, (_, i) => slot(i % 7, `${String(6 + i).padStart(2, "0")}:00`, 30));
    expect(validateStandingSlots(fifteen)).toMatchObject({ ok: false, reason: 'count' });
  });
  it('rejects_weekday_7', () => {
    expect(validateStandingSlots([slot(7, '19:00')])).toMatchObject({ ok: false, reason: 'weekday', field: 'slots[0].weekday' });
  });
  it('accepts_the_staff_duration_rule_15_to_240_in_15_minute_steps', () => {
    expect(validateStandingSlots([slot(1, '19:00', 45)])).toEqual({ ok: true });
    expect(validateStandingSlots([slot(1, '19:00', 240)])).toEqual({ ok: true });
    for (const bad of [0, 10, 20, 255]) {
      expect(validateStandingSlots([slot(1, '19:00', bad)])).toEqual({
        ok: false,
        field: 'slots[0].durationMinutes',
        reason: 'off_grid',
      });
    }
  });

  it('rejects_off_grid_times', () => {
    expect(validateStandingSlots([slot(1, '19:15')])).toMatchObject({ ok: false, reason: 'off_grid' });
  });
  it('rejects_same_weekday_overlap', () => {
    expect(validateStandingSlots([slot(1, '19:00'), slot(1, '19:30')])).toMatchObject({ ok: false, reason: 'overlap' });
  });
  it('accepts_different_weekdays', () => {
    expect(validateStandingSlots([slot(1, '19:00'), slot(4, '17:00')])).toEqual({ ok: true });
  });
});

describe('slotsOutsideTemplate', () => {
  const win = (dayOffset: number, a: string, b: string) => ({ dayOffset, localStart: t(a), localEnd: t(b) });
  it('contained_slot_is_inside', () => {
    expect(slotsOutsideTemplate([slot(1, '19:00')], [win(1, '18:00', '21:00')])).toEqual([]);
  });
  it('slot_past_the_window_end_is_outside', () => {
    expect(slotsOutsideTemplate([slot(1, '20:30')], [win(1, '18:00', '21:00')])).toEqual([0]);
  });
  it('touching_windows_do_not_combine', () => {
    expect(slotsOutsideTemplate([slot(1, '18:30')], [win(1, '18:00', '19:00'), win(1, '19:00', '20:00')])).toEqual([0]);
  });
  it('other_weekday_window_does_not_count', () => {
    expect(slotsOutsideTemplate([slot(2, '19:00')], [win(1, '18:00', '21:00')])).toEqual([0]);
  });
});

describe('occurrenceRange', () => {
  it('spring_forward_gap_is_invalid', () => {
    expect(occurrenceRange(d('2027-03-26'), slot(5, '02:00'), 'Asia/Jerusalem')).toEqual({
      ok: false,
      reason: 'INVALID_LOCAL_TIME',
    });
  });
  it('fall_back_overlap_takes_the_earlier_instant', () => {
    const r = occurrenceRange(d('2027-10-31'), slot(0, '01:30'), 'Asia/Jerusalem');
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.startsAt.toString()).toBe('2027-10-30T22:30:00Z');
  });
  it('ordinary_day', () => {
    const r = occurrenceRange(d('2026-11-02'), slot(1, '19:00'), 'Asia/Jerusalem');
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.startsAt.toString()).toBe('2026-11-02T17:00:00Z');
      expect(r.endsAt.toString()).toBe('2026-11-02T18:00:00Z');
    }
  });
});

describe('occurrenceDisplayInstant', () => {
  it('gap_time_still_gets_a_display_instant', () => {
    const i = occurrenceDisplayInstant(d('2027-03-26'), slot(5, '02:00'), 'Asia/Jerusalem');
    expect(i).toBeInstanceOf(Temporal.Instant);
  });
});

describe('occurrenceDates', () => {
  it('finds_the_weekday_in_the_week', () => {
    expect(occurrenceDates(d('2026-11-01'), d('2026-11-07'), slot(1, '19:00'), d('2026-11-01')).map(String)).toEqual(['2026-11-02']);
  });
  it('skips_dates_before_books_from', () => {
    expect(occurrenceDates(d('2026-11-01'), d('2026-11-07'), slot(1, '19:00'), d('2026-11-03'))).toEqual([]);
  });
});

describe('codes', () => {
  it('lists_every_skip_reason', () => {
    expect(STANDING_SKIP_REASONS).toHaveLength(11);
    expect(ERROR_HTTP_STATUS.STANDING_SERIES_EXISTS).toBe(409);
    expect(ERROR_HTTP_STATUS.OUTSIDE_DEFAULT_WEEK).toBe(422);
  });
});
