import { describe, it, expect } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import {
  PILOT_TIME_ZONE,
  localInstant,
  planReminders,
  quietHoldUntil,
  reminderVerdict,
  thresholdCrossed,
  nextRetryAt,
} from '../src/index.js';

const tz = PILOT_TIME_ZONE;
const at = (local: string) => Temporal.PlainDateTime.from(local).toZonedDateTime(tz).toInstant();
const local = (i: Temporal.Instant) => i.toZonedDateTimeISO(tz).toPlainDateTime().toString();
const NOW = at('2026-11-01T12:00');

describe('planReminders', () => {
  it('0630_appointment_two_hour_dropped', () => {
    const [h24, h2] = planReminders(at('2026-11-10T06:30'), NOW);
    expect(h2).toMatchObject({ kind: 'member_2h', state: 'dropped', reasonCode: 'quiet_hold_reaches_start' });
    expect(h24).toMatchObject({ kind: 'member_24h', state: 'scheduled', reasonCode: null });
  });
  it('0700_appointment_two_hour_dropped_on_equality', () => {
    const [, h2] = planReminders(at('2026-11-10T07:00'), NOW);
    expect(h2).toMatchObject({ state: 'dropped', reasonCode: 'quiet_hold_reaches_start' });
  });
  it('0800_appointment_two_hour_delivered_at_0700', () => {
    const [, h2] = planReminders(at('2026-11-10T08:00'), NOW);
    expect(h2.state).toBe('scheduled');
    expect(local(h2.nominalDueAt)).toBe('2026-11-10T06:00:00');
    expect(local(h2.deliverAfter)).toBe('2026-11-10T07:00:00');
  });
  it('2300_nominal_held_to_next_0700', () => {
    // 24 h before 2026-11-11T23:00 is 2026-11-10T23:00.
    const [h24] = planReminders(at('2026-11-11T23:00'), NOW);
    expect(local(h24.nominalDueAt)).toBe('2026-11-10T23:00:00');
    expect(local(h24.deliverAfter)).toBe('2026-11-11T07:00:00');
    expect(h24.state).toBe('scheduled');
  });
  it('booking_at_0800_for_0900_skips_both', () => {
    const occurred = at('2026-11-10T08:00');
    const plans = planReminders(at('2026-11-10T09:00'), occurred);
    expect(plans.map((p) => [p.kind, p.state, p.reasonCode])).toEqual([
      ['member_24h', 'skipped', 'offset_passed'],
      ['member_2h', 'skipped', 'offset_passed'],
    ]);
  });
  it('nominal_equal_to_occurred_at_is_due_now', () => {
    const start = at('2026-11-12T10:00');
    const occurred = start.subtract({ hours: 24 });
    const [h24] = planReminders(start, occurred);
    expect(h24.state).toBe('scheduled');
    expect(h24.deliverAfter.equals(occurred)).toBe(true);
  });
  it('spring_forward_night_hold_is_local_0700', () => {
    // 2027-03-26 is the spring-forward day (+02:00 -> +03:00 at 02:00 local).
    // Start 2027-03-27T02:30+03:00 is 23:30Z on the 26th, so the elapsed-24h nominal is
    // 23:30Z on the 25th, which is 01:30 local (+02:00) on the 26th.
    const [h24] = planReminders(at('2027-03-27T02:30'), at('2027-03-20T12:00'));
    expect(local(h24.nominalDueAt)).toBe('2027-03-26T01:30:00');
    const expected = localInstant(Temporal.PlainDate.from('2027-03-26'), Temporal.PlainTime.from('07:00'), tz);
    expect(h24.state).toBe('scheduled');
    expect(h24.deliverAfter.equals(expected)).toBe(true);
    expect(h24.deliverAfter.toString()).toBe('2027-03-26T04:00:00Z');
  });
  it('spring_forward_evening_hold_crosses_the_change_to_0700', () => {
    // Nominal 2027-03-25T23:00 local (+02:00), held across the DST change to 07:00 (+03:00).
    const [h24] = planReminders(at('2027-03-27T00:00'), at('2027-03-20T12:00'));
    expect(local(h24.nominalDueAt)).toBe('2027-03-25T23:00:00');
    expect(h24.deliverAfter.toString()).toBe('2027-03-26T04:00:00Z');
  });
});

describe('quietHoldUntil', () => {
  it('identity_outside_quiet_hours', () => {
    for (const t of ['2026-11-10T07:00', '2026-11-10T12:00', '2026-11-10T21:59']) {
      expect(quietHoldUntil(at(t)).equals(at(t))).toBe(true);
    }
  });
  it('held_to_next_0700', () => {
    expect(local(quietHoldUntil(at('2026-11-10T22:00')))).toBe('2026-11-11T07:00:00');
    expect(local(quietHoldUntil(at('2026-11-10T23:59')))).toBe('2026-11-11T07:00:00');
    expect(local(quietHoldUntil(at('2026-11-10T00:00')))).toBe('2026-11-10T07:00:00');
    expect(local(quietHoldUntil(at('2026-11-10T06:59')))).toBe('2026-11-10T07:00:00');
  });
});

describe('reminderVerdict', () => {
  const startsAt = at('2026-11-10T10:00');
  const job = { deliverAfter: at('2026-11-10T08:00'), appointmentVersion: 3 };
  const appt = { status: 'confirmed' as const, version: 3, startsAt };
  it('emit_when_current', () => {
    expect(reminderVerdict(job, appt, at('2026-11-10T08:00'))).toBe('emit');
  });
  it('cancelled_is_obsolete', () => {
    expect(reminderVerdict(job, { ...appt, status: 'cancelled' }, at('2026-11-10T08:00'))).toBe('obsolete');
  });
  it('version_mismatch_is_obsolete', () => {
    expect(reminderVerdict(job, { ...appt, version: 4 }, at('2026-11-10T08:00'))).toBe('obsolete');
  });
  it('at_or_after_start_is_drop_late', () => {
    expect(reminderVerdict(job, appt, startsAt)).toBe('drop_late');
    expect(reminderVerdict(job, appt, startsAt.add({ minutes: 1 }))).toBe('drop_late');
    expect(reminderVerdict(job, appt, startsAt.subtract({ seconds: 1 }))).toBe('emit');
  });
  it('obsolete_wins_over_late', () => {
    expect(reminderVerdict(job, { ...appt, status: 'cancelled' }, startsAt)).toBe('obsolete');
  });
});

describe('thresholdCrossed', () => {
  it('package_funded_leaving_one_or_zero', () => {
    expect(thresholdCrossed(1, true)).toBe(1);
    expect(thresholdCrossed(0, true)).toBe(0);
  });
  it('otherwise_null', () => {
    expect(thresholdCrossed(2, true)).toBeNull();
    expect(thresholdCrossed(0, false)).toBeNull();
    expect(thresholdCrossed(1, false)).toBeNull();
  });
});

describe('nextRetryAt', () => {
  const now = at('2026-11-10T12:00');
  const minutes = (kind: 'outbox' | 'push', attempts: number) => {
    const r = nextRetryAt(kind, attempts, now);
    return r === null ? null : r.since(now).total('minutes');
  };
  it('outbox_backoff_then_give_up', () => {
    expect([1, 2, 3, 4, 5].map((n) => minutes('outbox', n))).toEqual([1, 5, 15, 60, 360]);
    expect(minutes('outbox', 6)).toBeNull();
  });
  it('push_backoff_then_give_up', () => {
    expect([1, 2, 3].map((n) => minutes('push', n))).toEqual([1, 5, 15]);
    expect(minutes('push', 4)).toBeNull();
  });
  it('rejects_nonpositive_attempts', () => {
    expect(() => nextRetryAt('outbox', 0, now)).toThrow();
  });
});
