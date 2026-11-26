import { describe, it, expect } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import { render, joinNames, nameArgs, formFromAccount, TEMPLATE_KEYS, STANDING_SKIP_REASONS, type TemplateKey, type TemplateArgs, type Locale } from '../src/index.js';

const at = (local: string) => Temporal.PlainDateTime.from(local).toZonedDateTime('Asia/Jerusalem').toInstant();
const T = at('2026-11-10T08:05');
const T2 = at('2026-11-12T17:30');

const ARGS: { [K in TemplateKey]: TemplateArgs[K] } = {
  appointment_booked_by_staff: { appointment_kind: 'trainer_session', provider_name: 'Dana', starts_at: T },
  trainee_self_booked: { member_name: 'Avi', starts_at: T },
  appointment_moved: { appointment_kind: 'trainer_session', provider_name: 'Dana', from: T, to: T2 },
  appointment_handed_over_to_you: { member_name: 'Avi', other_trainer_name: 'Noa', starts_at: T },
  appointment_handed_over_from_you: { member_name: 'Avi', other_trainer_name: 'Noa', other_trainer_form: 'feminine', starts_at: T },
  appointment_duration_changed: { appointment_kind: 'trainer_session', provider_name: 'Dana', starts_at: T, duration_minutes: 45 },
  appointment_cancelled: { appointment_kind: 'trainer_session', provider_name: 'Dana', starts_at: T, credit_outcome: 'returned' },
  credit_low_1: { usable: 1 },
  credit_low_0: { usable: 0 },
  reminder_24h: { appointment_kind: 'trainer_session', counterpart_name: 'Dana', starts_at: T },
  reminder_2h: { appointment_kind: 'trainer_session', counterpart_name: 'Dana', starts_at: T },
  slots_published_trainer: { trainer_name: 'Dana', period_start: T },
  slots_published_consultant: { consultant_name: 'Dana', period_start: T },
  provider_lock_reminder: { period_start: at('2027-01-10T00:00'), locks_at: at('2027-01-08T12:00') },
  standing_occurrence_skipped: { member_name: 'Avi', starts_at: T, reason: 'NO_CREDIT' },
  standing_occurrence_outside_hours: { member_name: 'Avi', starts_at: T },
  trainee_assigned_to_you: { member_name: 'Avi' },
  trainee_reassigned_from_you: { member_name: 'Avi', new_trainer_name: 'Noa' },
  couples_booked_by_partner: { partner_name: 'Dana', starts_at: T },
  couples_workouts_low: { usable: 1 },
  counselling_low: { usable: 1 },
  counselling_member_assigned_to_you: { member_name: 'Avi' },
  counselling_member_reassigned_from_you: { member_name: 'Avi' },
  couple_link_request: { partner_name: 'Dana' },
  couple_link_declined: { member_name: 'Avi' },
  couple_linked: { partner_name: 'Dana' },
  couple_link_done: { member_a_name: 'Avi', member_b_name: 'Dana' },
  credit_request_free_workout: { member_name: 'Avi', requester_name: 'Dana' },
  credit_request_no_charge: { member_name: 'Avi', requester_name: 'Dana', starts_at: T },
  credit_request_approved: { member_name: 'Avi', request_kind: 'free_workout', note: 'ok' },
  credit_request_rejected: { member_name: 'Avi', request_kind: 'no_charge_cancel', note: null },
  tour_booked_for_you: { actor_name: 'Dana', starts_at: T },
  tour_moved_for_you: { actor_name: 'Dana', from: T, to: T2 },
  tour_cancelled_for_you: { actor_name: 'Dana', starts_at: T },
  tour_taken_from_you: { actor_name: 'Dana', starts_at: T },
  staff_contact_changed: {},
};

const EN: Locale = { language: 'en', form: 'slash' };
const call = (key: TemplateKey, locale: Locale, args: unknown = ARGS[key], subject?: Locale['form']) =>
  render(key, args as never, locale, subject);

describe('standing notices', () => {
  it('every_skip_reason_renders_in_he_and_en', () => {
    for (const reason of STANDING_SKIP_REASONS) {
      for (const locale of [{ language: 'he', form: 'masculine' }, { language: 'he', form: 'feminine' }, EN] as Locale[]) {
        const r = render('standing_occurrence_skipped', { member_name: 'Avi', starts_at: T, reason }, locale);
        expect(r.body).toContain('Avi');
        expect(r.body).toContain('08:05');
        expect(r.body).not.toMatch(/undefined|\{[a-z_]+\}/);
      }
    }
  });
  it('copy_is_exact', () => {
    const en = render('standing_occurrence_skipped', { member_name: 'Avi', starts_at: T, reason: 'NO_CREDIT' }, EN);
    expect(en.title).toBe('Standing Session Not Booked');
    expect(en.body).toBe("Avi's session on Tuesday 10/11 at 08:05 wasn't booked: no sessions left on the package. You can book another time from your availability.");
    const he = render('standing_occurrence_outside_hours', { member_name: 'Avi', starts_at: T }, { language: 'he', form: 'slash' });
    expect(he.body).toBe('האימון של Avi ביום שלישי 10/11 בשעה 08:05 נמצא עכשיו מחוץ לשעות הפעילות של המכון. הוא עדיין רשום. הזז/י או בטל/י אותו.');
  });
});

describe('assignment notices (D124)', () => {
  const he = (form: Locale['form']): Locale => ({ language: 'he', form });
  it('trainee_assigned_to_you_copy_is_exact_in_three_forms_and_en', () => {
    const a = ARGS.trainee_assigned_to_you;
    expect(call('trainee_assigned_to_you', he('masculine'), a, 'masculine')).toEqual({ title: 'מתאמן חדש', body: 'Avi שובץ אליך לאימונים אישיים.' });
    expect(call('trainee_assigned_to_you', he('masculine'), a, 'feminine')).toEqual({ title: 'מתאמנת חדשה', body: 'Avi שובצה אליך לאימונים אישיים.' });
    expect(call('trainee_assigned_to_you', he('masculine'), a, 'slash')).toEqual({ title: 'מתאמן/ת חדש/ה', body: 'Avi שובץ/ה אליך לאימונים אישיים.' });
    expect(call('trainee_assigned_to_you', EN, a)).toEqual({ title: 'New Trainee', body: 'Avi is now assigned to you for personal training.' });
  });
  it('trainee_reassigned_from_you_copy_is_exact_in_three_forms_and_en', () => {
    const a = ARGS.trainee_reassigned_from_you;
    const tail = 'אימונים שכבר נקבעו איתך נשארים עד שישונו.';
    expect(call('trainee_reassigned_from_you', he('feminine'), a, 'masculine')).toEqual({ title: 'שינוי מאמן', body: `Avi עבר להתאמן אצל Noa. ${tail}` });
    expect(call('trainee_reassigned_from_you', he('feminine'), a, 'feminine')).toEqual({ title: 'שינוי מאמן', body: `Avi עברה להתאמן אצל Noa. ${tail}` });
    expect(call('trainee_reassigned_from_you', he('feminine'), a, 'slash')).toEqual({ title: 'שינוי מאמן', body: `Avi עבר/ה להתאמן אצל Noa. ${tail}` });
    expect(call('trainee_reassigned_from_you', EN, a)).toEqual({
      title: 'Trainee Reassigned',
      body: 'Avi now trains with Noa. Sessions already booked with you stay until changed.',
    });
  });
});

describe('tour_taken_from_you copy', () => {
  it('says the tour is no longer with the reader, in all three forms', () => {
    const body = 'הסיור ב-10/11 בשעה 08:05 כבר לא אצלך. הועבר על ידי Dana.';
    for (const form of ['masculine', 'feminine', 'slash'] as const) {
      const r = render('tour_taken_from_you', { actor_name: 'Dana', starts_at: T }, { language: 'he', form });
      expect(r.title).toBe('סיור הועבר ממך');
      expect(r.body).toBe(body);
    }
  });
});

describe('staff_contact_changed copy (D512d)', () => {
  it('says a manager updated the contact details, in all three Hebrew forms and in English, and names no value', () => {
    for (const form of ['masculine', 'feminine', 'slash'] as const) {
      const r = render('staff_contact_changed', {}, { language: 'he', form });
      expect(r.title).toBe('פרטי הקשר שלך עודכנו');
      expect(r.body).toBe('האימייל או כתובת המגורים שלך עודכנו על ידי מנהל. ניתן לראות אותם בהגדרות.');
    }
    expect(render('staff_contact_changed', {}, EN)).toEqual({
      title: 'Your contact details were updated',
      body: 'A manager updated your email or home address. You can see them in Settings.',
    });
  });

  it('ignores any argument it is given, so a stored row can never render a value', () => {
    const r = render('staff_contact_changed', { email: 'x@example.invalid', street: 'Herzl' } as never, EN);
    expect(r.title + r.body).not.toMatch(/example|Herzl/);
  });
});

describe('render', () => {
  it('covers_every_key', () => {
    expect([...TEMPLATE_KEYS].sort()).toEqual(Object.keys(ARGS).sort());
    expect(TEMPLATE_KEYS).toHaveLength(36);
  });

  for (const key of Object.keys(ARGS) as TemplateKey[]) {
    it(`${key}_renders_non_empty_in_every_form_and_en`, () => {
      const locales: Locale[] = [
        { language: 'he', form: 'masculine' },
        { language: 'he', form: 'feminine' },
        { language: 'he', form: 'slash' },
        EN,
      ];
      for (const locale of locales) {
        const r = call(key, locale);
        expect(r.title.trim().length).toBeGreaterThan(0);
        expect(r.body.trim().length).toBeGreaterThan(0);
        expect(r.title + r.body).not.toMatch(/undefined|\[object|\{[a-z_]+\}/);
      }
    });
    // A template with no arguments has nothing to be missing.
    it.skipIf(Object.keys(ARGS[key] as object).length === 0)(`${key}_missing_args_throw`, () => {
      expect(() => call(key, EN, {})).toThrow();
    });
  }

  it('times_and_dates_are_local_hh_mm_and_dd_mm', () => {
    // 2026-11-10T08:05 local is 06:05Z; no UTC leakage.
    const he = call('appointment_booked_by_staff', { language: 'he', form: 'slash' });
    const en = call('appointment_booked_by_staff', EN);
    for (const r of [he, en]) {
      expect(r.body).toContain('08:05');
      expect(r.body).toContain('10/11');
      expect(r.body).not.toContain('06:05');
    }
    expect(en.body).toContain('Dana');
    const moved = call('appointment_moved', EN);
    for (const s of ['10/11', '08:05', '12/11', '17:30']) expect(moved.body).toContain(s);
  });

  it('hebrew_agrees_with_reader_form', () => {
    const m = call('reminder_2h', { language: 'he', form: 'masculine' });
    const f = call('reminder_2h', { language: 'he', form: 'feminine' });
    const n = call('reminder_2h', { language: 'he', form: 'slash' });
    expect(new Set([JSON.stringify(m), JSON.stringify(f), JSON.stringify(n)]).size).toBe(3);
    // The slash form (D152) is the fallback for prefer_not_to_say and unknown.
    expect(n.body).toContain('מוכן/ה');
    expect(m.body).not.toContain('מוכן/ה');
    expect(f.body).not.toContain('מוכן/ה');
  });

  it('staff_text_about_member_uses_subject_form', () => {
    const loc: Locale = { language: 'he', form: 'masculine' };
    const m = call('trainee_self_booked', loc, ARGS.trainee_self_booked, 'masculine');
    const f = call('trainee_self_booked', loc, ARGS.trainee_self_booked, 'feminine');
    const n = call('trainee_self_booked', loc, ARGS.trainee_self_booked, 'slash');
    const none = call('trainee_self_booked', loc, ARGS.trainee_self_booked);
    expect(n.body).toContain('קבע/ה');
    expect(new Set([m.body, f.body, n.body]).size).toBe(3);
    // Unknown subject form never silently becomes masculine (D149).
    expect(none).toEqual(n);
    // The reader's own form does not change third-person words about the member.
    const readerF = call('trainee_self_booked', { language: 'he', form: 'feminine' }, ARGS.trainee_self_booked, 'masculine');
    expect(readerF).toEqual(m);
    for (const r of [m, f, n]) expect(r.body).toContain('Avi');
  });

  it('member_facing_keys_never_mention_a_member_name', () => {
    const memberFacing: TemplateKey[] = [
      'appointment_booked_by_staff',
      'appointment_moved',
      'appointment_duration_changed',
      'appointment_cancelled',
      'credit_low_1',
      'credit_low_0',
    ];
    for (const key of memberFacing) {
      expect(Object.keys(ARGS[key])).not.toContain('member_name');
      // An extra member_name arg is ignored, never rendered.
      for (const locale of [EN, { language: 'he', form: 'feminine' } as Locale]) {
        const r = call(key, locale, { ...ARGS[key], member_name: 'LEAKED' });
        expect(r.title + r.body).not.toContain('LEAKED');
      }
    }
  });

  it('cancelled_has_four_distinct_credit_texts', () => {
    const outcomes = ['returned', 'kept', 'override_reversed', 'none'] as const;
    for (const language of ['he', 'en'] as const) {
      const bodies = outcomes.map(
        (credit_outcome) =>
          call('appointment_cancelled', { language, form: 'slash' }, { ...ARGS.appointment_cancelled, credit_outcome }).body,
      );
      expect(new Set(bodies).size).toBe(4);
    }
    const reversed = call('appointment_cancelled', EN, { ...ARGS.appointment_cancelled, credit_outcome: 'override_reversed' });
    expect(reversed.body).toContain('no session credit was returned');
    expect(() => call('appointment_cancelled', EN, { ...ARGS.appointment_cancelled, credit_outcome: 'bogus' })).toThrow();
  });

  it('handed_over_keys_name_the_other_trainer', () => {
    const to = call('appointment_handed_over_to_you', EN);
    const from = call('appointment_handed_over_from_you', EN);
    expect(to.body).toContain('Noa');
    expect(from.body).toContain('Noa');
    expect(to.body).not.toEqual(from.body);
  });

  it('hebrew_prefixes_attach_to_names_without_a_hyphen', () => {
    const he: Locale = { language: 'he', form: 'masculine' };
    const to = call('appointment_handed_over_to_you', he, { ...ARGS.appointment_handed_over_to_you, other_trainer_name: 'דנה' });
    const from = call('appointment_handed_over_from_you', he, { ...ARGS.appointment_handed_over_from_you, other_trainer_name: 'עידו' });
    expect(to.body).toContain('אליך מדנה.');
    expect(from.body).toContain('הועבר לעידו.');
    expect(call('appointment_moved', he).body).toContain('מ-10/11'); // a hyphen stays before digits
  });

  it('handed_over_from_you_title_agrees_with_the_other_trainer', () => {
    const he: Locale = { language: 'he', form: 'masculine' };
    const title = (other_trainer_form: string) =>
      call('appointment_handed_over_from_you', he, { ...ARGS.appointment_handed_over_from_you, other_trainer_form }).title;
    expect(title('masculine')).toBe('האימון הועבר למאמן אחר');
    expect(title('feminine')).toBe('האימון הועבר למאמנת אחרת');
    expect(title('slash')).toBe('האימון הועבר למאמן/ת אחר/ת');
    expect(() => title('bogus')).toThrow();
  });

  it('workouts_left_says_nishar', () => {
    const he: Locale = { language: 'he', form: 'feminine' };
    expect(call('credit_low_1', he).body).toBe('נשאר אימון אחד בחבילה. כדאי שתחדשי אותה בקרוב.');
    expect(call('credit_low_0', he).body).toBe('לא נשארו אימונים בחבילה. כדי להמשיך להתאמן, פני למזכירות.');
  });

  it('couples_booked_by_partner_copy_follows_the_partner_form', () => {
    const a = ARGS.couples_booked_by_partner;
    const he: Locale = { language: 'he', form: 'feminine' };
    expect(call('couples_booked_by_partner', he, a, 'masculine').body).toBe('Dana קבע אימון זוגי ב-10/11 בשעה 08:05.');
    expect(call('couples_booked_by_partner', he, a, 'feminine').body).toBe('Dana קבעה אימון זוגי ב-10/11 בשעה 08:05.');
    expect(call('couples_booked_by_partner', he, a, 'slash').body).toBe('Dana קבע/ה אימון זוגי ב-10/11 בשעה 08:05.');
    expect(call('couples_booked_by_partner', EN, a)).toEqual({
      title: 'Couples Session Booked',
      body: 'Dana booked a couples session for you both on 10/11 at 08:05.',
    });
  });

  it('couples_workouts_low_differs_for_1_and_0_and_says_couples', () => {
    const he: Locale = { language: 'he', form: 'feminine' };
    expect(call('couples_workouts_low', he, { usable: 1 }).body).toBe('נשאר אימון אחד בחבילה הזוגית. כדאי שתחדשי אותה בקרוב.');
    expect(call('couples_workouts_low', he, { usable: 0 }).body).toBe('לא נשארו אימונים בחבילה הזוגית. כדי להמשיך להתאמן, פני למזכירות.');
    expect(call('couples_workouts_low', EN, { usable: 1 }).body).toMatch(/1 session.*couples/);
    expect(call('couples_workouts_low', EN, { usable: 0 }).title).not.toEqual(call('couples_workouts_low', EN, { usable: 1 }).title);
  });

  it('formFromAccount_maps_to_slash_fallback', () => {
    expect(formFromAccount('masculine')).toBe('masculine');
    expect(formFromAccount('feminine')).toBe('feminine');
    expect(formFromAccount('prefer_not_to_say')).toBe('slash');
    expect(formFromAccount(null)).toBe('slash');
  });

  it('credit_low_counts_workouts_left', () => {
    expect(call('credit_low_1', EN).body).toMatch(/1 session\b/);
    expect(call('credit_low_0', EN).title).not.toEqual(call('credit_low_1', EN).title);
  });

  describe('consultant meetings', () => {
    const MEETING_KEYS = [
      'appointment_booked_by_staff',
      'appointment_moved',
      'appointment_duration_changed',
      'appointment_cancelled',
      'reminder_24h',
      'reminder_2h',
    ] as const;
    const meetingArgs = (key: (typeof MEETING_KEYS)[number]) => ({
      ...ARGS[key],
      appointment_kind: 'consultant_meeting',
      ...(key === 'appointment_cancelled' ? { credit_outcome: 'none' } : {}),
    });
    const locales: Locale[] = [
      { language: 'he', form: 'masculine' },
      { language: 'he', form: 'feminine' },
      { language: 'he', form: 'slash' },
      EN,
    ];

    for (const key of MEETING_KEYS) {
      it(`${key}_says_meeting_not_workout`, () => {
        for (const locale of locales) {
          const r = call(key, locale, meetingArgs(key));
          const text = r.title + ' ' + r.body;
          if (locale.language === 'he') {
            expect(text).toContain('פגישה');
            expect(text).not.toContain('אימון');
          } else {
            expect(text.toLowerCase()).toContain('meeting');
            expect(text.toLowerCase()).not.toContain('workout');
          }
          const session = call(key, locale);
          expect(session.title + session.body).not.toEqual(text);
        }
      });
    }

    it('hebrew_agrees_with_the_feminine_noun', () => {
      const he: Locale = { language: 'he', form: 'slash' };
      const cancelled = call('appointment_cancelled', he, meetingArgs('appointment_cancelled'));
      expect(cancelled.title).toBe('הפגישה בוטלה');
      expect(cancelled.body).toContain('בוטלה.');
      expect(call('appointment_cancelled', he).title).toBe('האימון בוטל');
      expect(call('appointment_booked_by_staff', he, meetingArgs('appointment_booked_by_staff')).title).toBe('נקבעה לך פגישה');
      expect(call('appointment_moved', he, meetingArgs('appointment_moved')).body).toContain('הועברה');
      expect(call('reminder_2h', he, meetingArgs('reminder_2h')).body).toContain('מתחילה');
      expect(call('reminder_2h', he, meetingArgs('reminder_2h')).title).toBe('הפגישה מתקרבת');
    });

    it('a_funded_meeting_cancel_names_the_meeting_not_the_workout_for_every_credit_outcome', () => {
      for (const credit_outcome of ['returned', 'kept', 'override_reversed']) {
        for (const locale of locales) {
          const r = call('appointment_cancelled', locale, { ...meetingArgs('appointment_cancelled'), credit_outcome });
          const text = r.title + ' ' + r.body;
          if (locale.language === 'he') {
            expect(text).toContain('פגישה');
            expect(text).not.toContain('אימון');
          } else {
            expect(text.toLowerCase()).toContain('meeting');
            expect(text.toLowerCase()).not.toContain('workout');
          }
        }
        // the three outcomes read differently
      }
      const bodies = ['returned', 'kept', 'override_reversed', 'none'].map(
        (credit_outcome) => call('appointment_cancelled', EN, { ...meetingArgs('appointment_cancelled'), credit_outcome }).body,
      );
      expect(new Set(bodies).size).toBe(4);
    });

    it('missing_or_bad_appointment_kind_throws', () => {
      for (const key of MEETING_KEYS) {
        const { appointment_kind: _omit, ...rest } = ARGS[key] as Record<string, unknown>;
        expect(() => call(key, EN, rest)).toThrow();
        expect(() => call(key, EN, { ...rest, appointment_kind: 'class' })).toThrow();
      }
    });
  });
});

describe('notice guidance is direct (D462)', () => {
  const KEYS = [
    'slots_published_consultant',
    'provider_lock_reminder',
    'standing_occurrence_skipped',
    'standing_occurrence_outside_hours',
    'couple_linked',
    'credit_request_free_workout',
    'credit_request_no_charge',
  ] as const;
  const FORMS = ['masculine', 'feminine', 'slash'] as const;
  it('no_passive_guidance_in_any_form', () => {
    for (const key of KEYS) {
      for (const form of FORMS) {
        expect(call(key, { language: 'he', form }).body).not.toContain('ניתן ל');
      }
    }
  });
  it('provider_lock_reminder_exact_in_all_forms', () => {
    const head = 'הזמינות שלך לשבוע שמתחיל ב-10/01 תינעל ותפורסם ב-08/01 בשעה 12:00. ';
    const args = { period_start: at('2027-01-10T00:00'), locks_at: at('2027-01-08T12:00') };
    const want = { masculine: 'שנה אותה עד אז.', feminine: 'שני אותה עד אז.', slash: 'שנה/י אותה עד אז.' };
    for (const form of FORMS) {
      expect(call('provider_lock_reminder', { language: 'he', form }, args).body).toBe(head + want[form]);
    }
  });
});

describe('provider_lock_reminder', () => {
  const start = at('2027-01-10T00:00');
  const locks = at('2027-01-08T12:00');
  const HE: Locale = { language: 'he', form: 'masculine' };
  it('he_weekly', () => {
    const c = render('provider_lock_reminder', { period_start: start, locks_at: locks }, HE);
    expect(c.title).toBe('תזכורת: הזמינות ננעלת ביום שישי');
    expect(c.body).toBe('הזמינות שלך לשבוע שמתחיל ב-10/01 תינעל ותפורסם ב-08/01 בשעה 12:00. שנה אותה עד אז.');
  });
  it('en_weekly', () => {
    const c = render('provider_lock_reminder', { period_start: start, locks_at: locks }, EN);
    expect(c.title).toBe('Availability locks on Friday');
    expect(c.body).toBe('Your availability for the week starting 10/01 locks and is published on 08/01 at 12:00. You can change it until then.');
  });
  it('weekly_ahead_reminder_names_both_dates', () => {
    const ahead = { period_start: at('2027-01-17T00:00'), locks_at: at('2027-01-08T12:00') };
    expect(render('provider_lock_reminder', ahead, HE).body).toBe(
      'הזמינות שלך לשבוע שמתחיל ב-17/01 תינעל ותפורסם ב-08/01 בשעה 12:00. שנה אותה עד אז.',
    );
    expect(render('provider_lock_reminder', ahead, EN).body).toBe(
      'Your availability for the week starting 17/01 locks and is published on 08/01 at 12:00. You can change it until then.',
    );
  });
  it('key_listed', () => {
    expect(TEMPLATE_KEYS).toContain('provider_lock_reminder');
  });
});

describe('counselling and couple-link notices (plan 21)', () => {
  const NEW_KEYS = [
    'counselling_low',
    'counselling_member_assigned_to_you',
    'counselling_member_reassigned_from_you',
    'couple_link_request',
    'couple_link_declined',
    'couple_linked',
    'couple_link_done',
  ] as const;
  it('every_new_key_renders_he_and_en_without_placeholders', () => {
    for (const key of NEW_KEYS) {
      expect(TEMPLATE_KEYS).toContain(key);
      for (const locale of [
        { language: 'he', form: 'masculine' },
        { language: 'he', form: 'feminine' },
        { language: 'he', form: 'slash' },
        EN,
      ] as Locale[]) {
        for (const subject of ['masculine', 'feminine', 'slash'] as const) {
          const r = call(key, locale, ARGS[key], subject);
          expect(r.title.length).toBeGreaterThan(0);
          expect(r.body.length).toBeGreaterThan(0);
          expect(`${r.title} ${r.body}`).not.toMatch(/undefined|[{}]/);
        }
      }
    }
  });
  it('params_appear_in_the_text', () => {
    const he: Locale = { language: 'he', form: 'slash' };
    expect(call('counselling_member_assigned_to_you', he).body).toContain('Avi');
    expect(call('counselling_member_reassigned_from_you', EN).body).toContain('Avi');
    expect(call('couple_link_request', he).body).toContain('Dana');
    expect(call('couple_link_declined', EN).body).toContain('Avi');
    expect(call('couple_linked', EN).body).toContain('Dana');
    const done = call('couple_link_done', he);
    expect(done.body).toContain('Avi');
    expect(done.body).toContain('Dana');
  });
  it('counselling_low_differs_for_1_and_0', () => {
    const he: Locale = { language: 'he', form: 'feminine' };
    expect(call('counselling_low', he, { usable: 1 })).not.toEqual(call('counselling_low', he, { usable: 0 }));
    expect(call('counselling_low', EN, { usable: 1 }).title).not.toEqual(call('counselling_low', EN, { usable: 0 }).title);
    expect(call('counselling_low', EN, { usable: 1 }).body).toMatch(/1 .*session/);
    expect(call('counselling_low', EN, { usable: 0 }).body).toMatch(/counselling/i);
  });
  it('missing_args_throw', () => {
    expect(() => call('couple_link_done', EN, { member_a_name: 'Avi' })).toThrow();
  });
});

describe('credit request notices (plan 32)', () => {
  const HE_FORMS = ['masculine', 'feminine', 'slash'] as const;
  it('every_key_renders_in_all_forms_and_en_without_placeholders', () => {
    for (const key of ['credit_request_free_workout', 'credit_request_no_charge', 'credit_request_approved', 'credit_request_rejected'] as const) {
      expect(TEMPLATE_KEYS).toContain(key);
      for (const locale of [...HE_FORMS.map((form) => ({ language: 'he', form })), EN] as Locale[]) {
        const r = call(key, locale);
        expect(`${r.title} ${r.body}`).not.toMatch(/undefined|null|[{}]|free_workout|no_charge_cancel/);
        expect(r.body).toContain('Avi');
      }
    }
  });
  it('the_kind_is_words_and_the_note_is_shown_only_when_there_is_one', () => {
    const he: Locale = { language: 'he', form: 'slash' };
    expect(call('credit_request_approved', he).body).toContain('אימון מתנה');
    expect(call('credit_request_approved', he).body).toContain('ok');
    expect(call('credit_request_rejected', he).body).toContain('החזרת אימון');
    expect(call('credit_request_rejected', EN).body).toBe('Your session credit return request for Avi was rejected.');
    expect(call('credit_request_approved', EN).body).toBe('Your free session request for Avi was approved. Note: ok');
  });
  it('the_start_is_shown_in_israel_time', () => {
    expect(call('credit_request_no_charge', EN).body).toContain('10/11 at 08:05');
    expect(call('credit_request_no_charge', { language: 'he', form: 'feminine' }).body).toContain('10/11 בשעה 08:05');
  });
  it('a_bad_kind_throws', () => {
    expect(() => call('credit_request_approved', EN, { member_name: 'Avi', request_kind: 'other', note: null })).toThrow();
  });
});

describe('person names in two languages (L16)', () => {
  const HE: Locale = { language: 'he', form: 'slash' };
  const args = { member_name: 'דנה לוי', en_names: { member_name: 'Dana Levi' }, starts_at: T };
  it('en_names_overlay_only_for_en', () => {
    expect(render('trainee_self_booked', args, EN).body).toContain('Dana Levi');
    expect(render('trainee_self_booked', args, EN).body).not.toContain('דנה');
    expect(render('trainee_self_booked', args, HE).body).toContain('דנה לוי');
    expect(render('trainee_self_booked', args, HE).body).not.toContain('Dana');
  });
  it('old_args_without_en_names_render_as_before', () => {
    const old = { member_name: 'Avi', starts_at: T };
    expect(render('trainee_self_booked', old, EN).body).toContain('Avi booked');
    expect(render('trainee_self_booked', old, HE).body).toContain('Avi');
  });
  it('nameArgs_omits_equal_values', () => {
    expect(nameArgs({ member_name: { he: 'דנה לוי', en: 'Dana Levi' }, provider_name: { he: 'Noa', en: 'Noa' } })).toEqual({
      member_name: 'דנה לוי',
      provider_name: 'Noa',
      en_names: { member_name: 'Dana Levi' },
    });
    expect(nameArgs({ member_name: { he: 'Avi', en: 'Avi' } })).toEqual({ member_name: 'Avi' });
  });
  it('joinNames_joins_each_language', () => {
    expect(joinNames({ he: 'דנה', en: 'Dana' }, { he: 'אבי', en: 'Avi' })).toEqual({ he: 'דנה & אבי', en: 'Dana & Avi' });
  });
  it('unknown_en_names_key_is_ignored', () => {
    const a = { member_name: 'Avi', en_names: { provider_name: 'Zed' }, starts_at: T };
    expect(render('trainee_self_booked', a as never, EN).body).toBe(render('trainee_self_booked', { member_name: 'Avi', starts_at: T }, EN).body);
  });
});
