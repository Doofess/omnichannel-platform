import { Temporal } from 'temporal-polyfill';
import { PILOT_TIME_ZONE } from './time.js';
import { applyQuietHours, planMemberReminders, type ReminderPlan } from './reminders.js';

/** Reminder schedule for an appointment version, judged against the event's `occurred_at` (§4.5). */
export function planReminders(startsAt: Temporal.Instant, occurredAt: Temporal.Instant): [ReminderPlan, ReminderPlan] {
  return planMemberReminders(startsAt, occurredAt, PILOT_TIME_ZONE);
}

/** Quiet hours (D109): identity outside [22:00, 07:00) local, otherwise the next local 07:00. */
export function quietHoldUntil(at: Temporal.Instant): Temporal.Instant {
  return applyQuietHours(at, PILOT_TIME_ZONE);
}

export type ReminderVerdict = 'emit' | 'obsolete' | 'drop_late';

/** Re-check a due reminder job against the current appointment (§4.5 "Current state", D127). */
export function reminderVerdict(
  job: { deliverAfter: Temporal.Instant; appointmentVersion: number },
  appt: { status: 'confirmed' | 'cancelled'; version: number; startsAt: Temporal.Instant },
  now: Temporal.Instant,
): ReminderVerdict {
  if (appt.status !== 'confirmed' || appt.version !== job.appointmentVersion) return 'obsolete';
  if (Temporal.Instant.compare(now, appt.startsAt) >= 0) return 'drop_late';
  return 'emit';
}

/** D175: a package-funded booking that leaves 1 or 0 usable workouts crosses a credit threshold. */
export function thresholdCrossed(usableAfter: number, fundedByPackage: boolean): 1 | 0 | null {
  if (!fundedByPackage) return null;
  if (usableAfter === 1) return 1;
  if (usableAfter === 0) return 0;
  return null;
}

const BACKOFF_MINUTES = {
  outbox: [1, 5, 15, 60, 360],
  push: [1, 5, 15],
} as const;

/**
 * Next attempt time, or null to give up. `attempts` is the number of failures so far (1-based).
 * Outbox backoff is 1, 5, 15, 60, 360 min, so 6 tries in total (initial + 5 retries).
 * Push backoff is 1, 5, 15 min, so 4 tries in total (initial + 3 retries).
 */
export function nextRetryAt(
  kind: 'outbox' | 'push',
  attempts: number,
  now: Temporal.Instant,
): Temporal.Instant | null {
  if (!Number.isInteger(attempts) || attempts < 1) {
    throw new RangeError(`attempts must be a positive integer, got ${attempts}`);
  }
  const minutes = (BACKOFF_MINUTES[kind] as readonly number[])[attempts - 1];
  return minutes === undefined ? null : now.add({ minutes });
}
