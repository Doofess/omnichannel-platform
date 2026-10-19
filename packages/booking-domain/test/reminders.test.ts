import { describe, it, expect } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import { PILOT_TIME_ZONE, planMemberReminders } from '../src/index.js';

const tz = PILOT_TIME_ZONE;
const at = (local: string) => Temporal.PlainDateTime.from(local).toZonedDateTime(tz).toInstant();
const NOW = Temporal.Instant.from('2026-11-01T12:00:00+02:00');
const local = (i: Temporal.Instant) => i.toZonedDateTimeISO(tz).toPlainDateTime().toString();

describe('planMemberReminders', () => {
  it('two_hour_held_to_start_is_dropped', () => {
    const [h24, h2] = planMemberReminders(at('2026-11-10T06:30'), NOW, tz);
    expect(h2.kind).toBe('member_2h');
    expect(h2.state).toBe('dropped');
    expect(h2.reasonCode).toBe('quiet_hold_reaches_start');
    expect(h24.kind).toBe('member_24h');
    expect(h24.state).toBe('scheduled');
    expect(h24.reasonCode).toBeNull();
    expect(local(h24.nominalDueAt)).toBe('2026-11-09T06:30:00');
    expect(local(h24.deliverAfter)).toBe('2026-11-09T07:00:00');
  });
  it('hold_equal_to_start_is_dropped', () => {
    const [, h2] = planMemberReminders(at('2026-11-10T07:00'), NOW, tz);
    expect(h2.state).toBe('dropped');
    expect(h2.reasonCode).toBe('quiet_hold_reaches_start');
  });
  it('held_before_start_is_scheduled', () => {
    const [, h2] = planMemberReminders(at('2026-11-10T08:00'), NOW, tz);
    expect(h2.state).toBe('scheduled');
    expect(local(h2.deliverAfter)).toBe('2026-11-10T07:00:00');
  });
  it('late_evening_hold_moves_to_next_morning', () => {
    const [h24, h2] = planMemberReminders(at('2026-11-11T00:30'), NOW, tz);
    expect(h2.state).toBe('dropped');
    expect(local(h2.deliverAfter)).toBe('2026-11-11T07:00:00');
    expect(h24.state).toBe('scheduled');
    expect(local(h24.nominalDueAt)).toBe('2026-11-10T00:30:00');
    expect(local(h24.deliverAfter)).toBe('2026-11-10T07:00:00');
  });
  it('daytime_not_held', () => {
    for (const p of planMemberReminders(at('2026-11-10T15:00'), NOW, tz)) {
      expect(p.state).toBe('scheduled');
      expect(p.deliverAfter.equals(p.nominalDueAt)).toBe(true);
    }
  });
  it('passed_offsets_skipped', () => {
    const plans = planMemberReminders(at('2026-11-10T09:00'), at('2026-11-10T08:00'), tz);
    for (const p of plans) {
      expect(p.state).toBe('skipped');
      expect(p.reasonCode).toBe('offset_passed');
    }
  });
  it('equality_is_due_now', () => {
    const [h24, h2] = planMemberReminders(at('2026-11-10T12:00'), at('2026-11-10T10:00'), tz);
    expect(h2.state).toBe('scheduled');
    expect(h24.state).toBe('skipped');
  });
  it('elapsed_24h_across_fall_back', () => {
    const [h24] = planMemberReminders(
      Temporal.Instant.from('2026-10-25T10:00:00+02:00'),
      Temporal.Instant.from('2026-10-01T00:00:00Z'),
      tz,
    );
    expect(h24.nominalDueAt.equals(Temporal.Instant.from('2026-10-24T11:00:00+03:00'))).toBe(true);
  });
});
