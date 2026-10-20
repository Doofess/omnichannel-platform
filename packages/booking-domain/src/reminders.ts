import { Temporal } from 'temporal-polyfill';
import { localDateOf, localInstant } from './time.js';

export type ReminderKind = 'member_24h' | 'member_2h';
export type ReminderPlan = {
  kind: ReminderKind;
  nominalDueAt: Temporal.Instant;
  deliverAfter: Temporal.Instant;
  state: 'scheduled' | 'skipped' | 'dropped';
  reasonCode: null | 'offset_passed' | 'quiet_hold_reaches_start';
};

const SEVEN = Temporal.PlainTime.from('07:00');
const TWENTY_TWO = Temporal.PlainTime.from('22:00');

/** Quiet hours (D109): [22:00,24:00) and [00:00,07:00) are held to the next local 07:00. */
export function applyQuietHours(nominal: Temporal.Instant, timeZone: string): Temporal.Instant {
  const time = nominal.toZonedDateTimeISO(timeZone).toPlainTime();
  const date = localDateOf(nominal, timeZone);
  if (Temporal.PlainTime.compare(time, TWENTY_TWO) >= 0) {
    return localInstant(date.add({ days: 1 }), SEVEN, timeZone);
  }
  if (Temporal.PlainTime.compare(time, SEVEN) < 0) {
    return localInstant(date, SEVEN, timeZone);
  }
  return nominal;
}

function plan(
  kind: ReminderKind,
  hours: number,
  startsAt: Temporal.Instant,
  now: Temporal.Instant,
  timeZone: string,
): ReminderPlan {
  const nominalDueAt = startsAt.subtract({ hours });
  if (Temporal.Instant.compare(nominalDueAt, now) < 0) {
    return { kind, nominalDueAt, deliverAfter: nominalDueAt, state: 'skipped', reasonCode: 'offset_passed' };
  }
  const deliverAfter = applyQuietHours(nominalDueAt, timeZone);
  if (Temporal.Instant.compare(deliverAfter, startsAt) >= 0) {
    return { kind, nominalDueAt, deliverAfter, state: 'dropped', reasonCode: 'quiet_hold_reaches_start' };
  }
  return { kind, nominalDueAt, deliverAfter, state: 'scheduled', reasonCode: null };
}

export function planMemberReminders(
  startsAt: Temporal.Instant,
  now: Temporal.Instant,
  timeZone: string,
): [ReminderPlan, ReminderPlan] {
  return [
    plan('member_24h', 24, startsAt, now, timeZone),
    plan('member_2h', 2, startsAt, now, timeZone),
  ];
}
