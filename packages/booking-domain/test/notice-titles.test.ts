import { describe, it, expect } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import { render, titleCase, type TemplateKey, type TemplateArgs, type Locale } from '../src/index.js';

const at = (local: string) => Temporal.PlainDateTime.from(local).toZonedDateTime('Asia/Jerusalem').toInstant();
const T = at('2026-11-10T08:05');
const T2 = at('2026-11-12T17:30');

type Variants = { [K in TemplateKey]: TemplateArgs[K][] };

// Every notice kind, typed so a new kind fails to compile without an entry; kinds whose text depends on the
// arguments (session or meeting, one or none left, credit outcome, request kind) list each variant.
const VARIANTS: Variants = {
  appointment_booked_by_staff: [
    { appointment_kind: 'trainer_session', provider_name: 'Dana', starts_at: T },
    { appointment_kind: 'consultant_meeting', provider_name: 'Dana', starts_at: T },
  ],
  trainee_self_booked: [{ member_name: 'Avi', starts_at: T }],
  appointment_moved: [
    { appointment_kind: 'trainer_session', provider_name: 'Dana', from: T, to: T2 },
    { appointment_kind: 'consultant_meeting', provider_name: 'Dana', from: T, to: T2 },
  ],
  appointment_handed_over_to_you: [{ member_name: 'Avi', other_trainer_name: 'Noa', starts_at: T }],
  appointment_handed_over_from_you: [
    { member_name: 'Avi', other_trainer_name: 'Noa', other_trainer_form: 'feminine', starts_at: T },
  ],
  appointment_duration_changed: [
    { appointment_kind: 'trainer_session', provider_name: 'Dana', starts_at: T, duration_minutes: 45 },
    { appointment_kind: 'consultant_meeting', provider_name: 'Dana', starts_at: T, duration_minutes: 45 },
  ],
  appointment_cancelled: (['returned', 'kept', 'override_reversed', 'none'] as const).flatMap((credit_outcome) =>
    (['trainer_session', 'consultant_meeting'] as const).map((appointment_kind) => ({
      appointment_kind,
      provider_name: 'Dana',
      starts_at: T,
      credit_outcome,
    })),
  ),
  credit_low_1: [{ usable: 1 }],
  credit_low_0: [{ usable: 0 }],
  reminder_24h: [
    { appointment_kind: 'trainer_session', counterpart_name: 'Dana', starts_at: T },
    { appointment_kind: 'consultant_meeting', counterpart_name: 'Dana', starts_at: T },
  ],
  reminder_2h: [
    { appointment_kind: 'trainer_session', counterpart_name: 'Dana', starts_at: T },
    { appointment_kind: 'consultant_meeting', counterpart_name: 'Dana', starts_at: T },
  ],
  slots_published_trainer: [{ trainer_name: 'Dana', period_start: T }],
  slots_published_consultant: [{ consultant_name: 'Dana', period_start: T }],
  provider_lock_reminder: [{ period_start: at('2027-01-10T00:00'), locks_at: at('2027-01-08T12:00') }],
  standing_occurrence_skipped: (
    [
      'OUTSIDE_BRANCH_HOURS',
      'OUTSIDE_AVAILABILITY',
      'NO_CREDIT',
      'PACKAGE_EXPIRED',
      'POLICY_UNRESOLVED',
      'MEMBER_OVERLAP',
      'SLOT_UNAVAILABLE',
      'MEMBER_INACTIVE',
      'TYPE_DISABLED',
      'PROVIDER_UNAVAILABLE',
      'INVALID_LOCAL_TIME',
    ] as const
  ).map((reason) => ({ member_name: 'Avi', starts_at: T, reason })),
  standing_occurrence_outside_hours: [{ member_name: 'Avi', starts_at: T }],
  trainee_assigned_to_you: [{ member_name: 'Avi' }],
  trainee_reassigned_from_you: [{ member_name: 'Avi', new_trainer_name: 'Noa' }],
  couples_booked_by_partner: [{ partner_name: 'Dana', starts_at: T }],
  couples_workouts_low: [{ usable: 0 }, { usable: 1 }],
  counselling_low: [{ usable: 0 }, { usable: 1 }],
  counselling_member_assigned_to_you: [{ member_name: 'Avi' }],
  counselling_member_reassigned_from_you: [{ member_name: 'Avi' }],
  couple_link_request: [{ partner_name: 'Dana' }],
  couple_link_declined: [{ member_name: 'Avi' }],
  couple_linked: [{ partner_name: 'Dana' }],
  couple_link_done: [{ member_a_name: 'Avi', member_b_name: 'Dana' }],
  credit_request_free_workout: [{ member_name: 'Avi', requester_name: 'Dana' }],
  credit_request_no_charge: [{ member_name: 'Avi', requester_name: 'Dana', starts_at: T }],
  credit_request_approved: [
    { member_name: 'Avi', request_kind: 'free_workout', note: 'ok' },
    { member_name: 'Avi', request_kind: 'no_charge_cancel', note: null },
  ],
  credit_request_rejected: [
    { member_name: 'Avi', request_kind: 'free_workout', note: null },
    { member_name: 'Avi', request_kind: 'no_charge_cancel', note: 'no' },
  ],
  tour_booked_for_you: [{ actor_name: 'Dana', starts_at: T }],
  tour_moved_for_you: [{ actor_name: 'Dana', from: T, to: T2 }],
  tour_cancelled_for_you: [{ actor_name: 'Dana', starts_at: T }],
  tour_taken_from_you: [{ actor_name: 'Dana', starts_at: T }],
  staff_contact_changed: [{}],
};

/** Titles that are sentences stay as written (the user's answer, S13). */
const SENTENCE_NOTICE_TITLES: readonly TemplateKey[] = [
  'appointment_moved',
  'reminder_2h',
  'provider_lock_reminder',
  'tour_moved_for_you',
  'tour_cancelled_for_you',
  'staff_contact_changed',
];

const EN: Locale = { language: 'en', form: 'slash' };

describe('English notice titles (S12, S13)', () => {
  for (const key of Object.keys(VARIANTS) as TemplateKey[]) {
    it(`${key}_says_session_and_has_a_title_case_title`, () => {
      for (const args of VARIANTS[key]) {
        const { title, body } = render(key, args as never, EN);
        expect(title, `${key} title`).not.toMatch(/workout|front desk/i);
        expect(body, `${key} body`).not.toMatch(/workout|front desk/i);
        if (!SENTENCE_NOTICE_TITLES.includes(key)) expect(titleCase(title), `${key} title`).toBe(title);
      }
    });
  }
});
