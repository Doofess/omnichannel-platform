import { Temporal } from 'temporal-polyfill';
import { DomainError } from './errors.js';
import type { AppointmentKind } from './kinds.js';
import { PILOT_TIME_ZONE } from './time.js';
import { STANDING_SKIP_REASONS, type StandingSkipReason } from './standing.js';

/**
 * Notification copy (D172, D173, D149, D152). Every string lives in the MESSAGES table below.
 * The Hebrew copy is a proposal pending the user's native-speaker review.
 */

export type Language = 'he' | 'en';
/** 'slash' is the D152 fallback (prefer_not_to_say or unknown): slash forms such as פנה/י. */
export type Form = 'masculine' | 'feminine' | 'slash';
export type Locale = { language: Language; form: Form };
export type Copy = { title: string; body: string };
export type { AppointmentKind };
export type CreditRequestKind = 'free_workout' | 'no_charge_cancel';
export type CreditOutcome = 'returned' | 'kept' | 'override_reversed' | 'none';

/** Map an account/profile `form_of_address` to a copy form. Null, unknown or prefer_not_to_say give 'slash' (D152). */
export function formFromAccount(formOfAddress: string | null | undefined): Form {
  if (formOfAddress === 'masculine') return 'masculine';
  if (formOfAddress === 'feminine') return 'feminine';
  return 'slash';
}

/** Typed arguments per template. Member-facing keys deliberately have no `member_name`. */
type BaseTemplateArgs = {
  /** Member-facing. `provider_name` is the trainer or consultant. */
  appointment_booked_by_staff: {
    appointment_kind: AppointmentKind;
    provider_name: string;
    starts_at: Temporal.Instant;
  };
  /** Trainer-facing; third-person words about the member follow `subjectForm`. */
  trainee_self_booked: { member_name: string; starts_at: Temporal.Instant };
  /** Member-facing. */
  appointment_moved: {
    appointment_kind: AppointmentKind;
    provider_name: string;
    from: Temporal.Instant;
    to: Temporal.Instant;
  };
  /** Receiving-trainer-facing; `other_trainer_name` is the trainer who handed it over. */
  appointment_handed_over_to_you: { member_name: string; other_trainer_name: string; starts_at: Temporal.Instant };
  /** Handing-over-trainer-facing; `other_trainer_name` is the trainer who received it. */
  appointment_handed_over_from_you: {
    member_name: string;
    other_trainer_name: string;
    /** The receiving trainer's own form of address: the title's "another trainer" agrees with it. */
    other_trainer_form: Form;
    starts_at: Temporal.Instant;
  };
  /** Member-facing. */
  appointment_duration_changed: {
    appointment_kind: AppointmentKind;
    provider_name: string;
    starts_at: Temporal.Instant;
    duration_minutes: number;
  };
  /** Member-facing. `credit_outcome` is 'none' for a meeting booked before counselling packages (legacy); a funded meeting has the real outcome. */
  appointment_cancelled: {
    appointment_kind: AppointmentKind;
    provider_name: string;
    starts_at: Temporal.Instant;
    credit_outcome: CreditOutcome;
  };
  /** Member-facing. */
  credit_low_1: { usable: number };
  /** Member-facing. */
  credit_low_0: { usable: number };
  /** Sent to both the member and the provider; `counterpart_name` is the other party. */
  reminder_24h: { appointment_kind: AppointmentKind; counterpart_name: string; starts_at: Temporal.Instant };
  /** Sent to both the member and the provider; `counterpart_name` is the other party. */
  reminder_2h: { appointment_kind: AppointmentKind; counterpart_name: string; starts_at: Temporal.Instant };
  /** Trainee-facing. */
  slots_published_trainer: { trainer_name: string; period_start: Temporal.Instant };
  /** Receptionist-facing. */
  slots_published_consultant: { consultant_name: string; period_start: Temporal.Instant };
  /** Provider-facing: the Wednesday reminder before the Friday 12:00 lock. */
  provider_lock_reminder: {
    period_start: Temporal.Instant;
    locks_at: Temporal.Instant;
  };
  /** Trainer-facing (D190): a standing occurrence was not booked. Never sent to the trainee. */
  standing_occurrence_skipped: { member_name: string; starts_at: Temporal.Instant; reason: StandingSkipReason };
  /** Trainer-facing (D190): a booked standing occurrence is now outside branch hours (D154). */
  standing_occurrence_outside_hours: { member_name: string; starts_at: Temporal.Instant };
  /** Receiving-trainer-facing (D124): a member is now assigned to the reader. Words about the member follow `subjectForm`. */
  trainee_assigned_to_you: { member_name: string };
  /** Former-trainer-facing (D124): the member trains with `new_trainer_name` now; booked sessions stay. */
  trainee_reassigned_from_you: { member_name: string; new_trainer_name: string };
  /** Partner-facing: the other partner of a linked couple booked a couples workout for both. Words about the partner follow `subjectForm`. */
  couples_booked_by_partner: { partner_name: string; starts_at: Temporal.Instant };
  /** Member-facing: 1 or 0 couples workouts left on the couples package. */
  couples_workouts_low: { usable: number };
  /** Member-facing: 1 or 0 fitness counselling sessions left on the counselling package. */
  counselling_low: { usable: number };
  /** Receiving-consultant-facing: a member is now assigned to the reader. Words about the member follow `subjectForm`. */
  counselling_member_assigned_to_you: { member_name: string };
  /** Former-consultant-facing: the member has another regular consultant now. Words about the member follow `subjectForm`. */
  counselling_member_reassigned_from_you: { member_name: string };
  /** Member-facing: staff asked to link the reader with `partner_name` for couples workouts. */
  couple_link_request: { partner_name: string };
  /** Other-member- and requesting-staff-facing: `member_name` declined the link request. Words about the member follow `subjectForm`. */
  couple_link_declined: { member_name: string };
  /** Member-facing: the link with `partner_name` is confirmed. */
  couple_linked: { partner_name: string };
  /** Requesting-staff-facing: both members confirmed and are now linked. */
  couple_link_done: { member_a_name: string; member_b_name: string };
  /** Decider-facing: `requester_name` asks for a free workout for `member_name`. */
  credit_request_free_workout: { member_name: string; requester_name: string };
  /** Decider-facing: `requester_name` cancelled `member_name`'s workout at `starts_at` keeping the credit and asks to return it. */
  credit_request_no_charge: { member_name: string; requester_name: string; starts_at: Temporal.Instant };
  /** Requester-facing: the request was approved. `note` is the decider's note, null when there is none. */
  credit_request_approved: { member_name: string; request_kind: CreditRequestKind; note: string | null };
  /** Requester-facing: the request was rejected. */
  credit_request_rejected: { member_name: string; request_kind: CreditRequestKind; note: string | null };
  /** Giver-facing (D400): someone else booked a tour for them. The guest is never named. */
  tour_booked_for_you: { actor_name: string; starts_at: Temporal.Instant };
  /** Giver-facing: someone else moved their tour. */
  tour_moved_for_you: { actor_name: string; from: Temporal.Instant; to: Temporal.Instant };
  /** Giver-facing: someone else cancelled their tour. */
  tour_cancelled_for_you: { actor_name: string; starts_at: Temporal.Instant };
  /** Previous-giver-facing: the tour was given to another receptionist. */
  tour_taken_from_you: { actor_name: string; starts_at: Temporal.Instant };
  /** Staff-facing (D512d): a manager changed the reader's email or home address. No arguments: it never carries a value. */
  staff_contact_changed: Record<never, never>;
};

/** The twelve argument keys that hold a person's name. */
export type NameArgKey = {
  [K in keyof BaseTemplateArgs]: keyof BaseTemplateArgs[K] & `${string}_name`;
}[keyof BaseTemplateArgs];

/**
 * Every `*_name` argument holds the Hebrew-first name; `en_names` holds, per name key, the
 * English-first name where it differs. Rows stored without `en_names` render as before.
 */
export type TemplateArgs = { [K in keyof BaseTemplateArgs]: BaseTemplateArgs[K] & { en_names?: Partial<Record<NameArgKey, string>> } };

export type TemplateKey = keyof BaseTemplateArgs;

export type SpokenName = { he: string; en: string };

/** What `nameArgs` returns: name arguments (Hebrew-first) plus `en_names`, to spread into notice args. */
export type NamedArgs = Partial<Record<NameArgKey, string>> & { en_names?: Partial<Record<NameArgKey, string>> };

/** Two names joined for one notice argument, each language joined in its own order. */
export function joinNames(a: SpokenName, b: SpokenName): SpokenName {
  return { he: `${a.he} & ${b.he}`, en: `${a.en} & ${b.en}` };
}

/** Name arguments for a notice: the Hebrew-first name, and `en_names` only where English differs. */
export function nameArgs(names: Partial<Record<NameArgKey, SpokenName>>): NamedArgs {
  const out: Record<string, unknown> = {};
  const en: Record<string, string> = {};
  for (const [key, n] of Object.entries(names) as [string, SpokenName | undefined][]) {
    if (!n) continue;
    out[key] = n.he;
    if (n.en !== n.he) en[key] = n.en;
  }
  if (Object.keys(en).length > 0) out.en_names = en;
  return out as NamedArgs;
}

export const TEMPLATE_KEYS = [
  'appointment_booked_by_staff',
  'trainee_self_booked',
  'appointment_moved',
  'appointment_handed_over_to_you',
  'appointment_handed_over_from_you',
  'appointment_duration_changed',
  'appointment_cancelled',
  'credit_low_1',
  'credit_low_0',
  'reminder_24h',
  'reminder_2h',
  'slots_published_trainer',
  'slots_published_consultant',
  'provider_lock_reminder',
  'standing_occurrence_skipped',
  'standing_occurrence_outside_hours',
  'trainee_assigned_to_you',
  'trainee_reassigned_from_you',
  'couples_booked_by_partner',
  'couples_workouts_low',
  'counselling_low',
  'counselling_member_assigned_to_you',
  'counselling_member_reassigned_from_you',
  'couple_link_request',
  'couple_link_declined',
  'couple_linked',
  'couple_link_done',
  'credit_request_free_workout',
  'credit_request_no_charge',
  'credit_request_approved',
  'credit_request_rejected',
  'tour_booked_for_you',
  'tour_moved_for_you',
  'tour_cancelled_for_you',
  'tour_taken_from_you',
  'staff_contact_changed',
] as const satisfies readonly TemplateKey[];

// --- formatting -----------------------------------------------------------------------------

const two = (n: number) => String(n).padStart(2, '0');
const zoned = (i: Temporal.Instant) => i.toZonedDateTimeISO(PILOT_TIME_ZONE);
/** dd/MM in Asia/Jerusalem. */
const D = (i: Temporal.Instant) => {
  const z = zoned(i);
  return `${two(z.day)}/${two(z.month)}`;
};
/** HH:mm in Asia/Jerusalem. */
const T = (i: Temporal.Instant) => {
  const z = zoned(i);
  return `${two(z.hour)}:${two(z.minute)}`;
};

/** "10/11 at 08:05". */
const dtEn = (i: Temporal.Instant) => `${D(i)} at ${T(i)}`;
/** "10/11 בשעה 08:05". */
const dtHe = (i: Temporal.Instant) => `${D(i)} בשעה ${T(i)}`;

const WEEKDAY_HE = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
const WEEKDAY_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** "יום שלישי" (Saturday is "יום שבת"), Asia/Jerusalem. */
const dayHe = (i: Temporal.Instant) => `יום ${WEEKDAY_HE[zoned(i).dayOfWeek % 7]}`;
const dayEn = (i: Temporal.Instant) => WEEKDAY_EN[zoned(i).dayOfWeek % 7];

const SKIP_REASON_HE: Record<StandingSkipReason, string> = {
  OUTSIDE_BRANCH_HOURS: 'המכון סגור בשעה הזו',
  OUTSIDE_AVAILABILITY: 'השעה לא בזמינות השבוע',
  NO_CREDIT: 'לא נשארו אימונים בכרטיסייה',
  PACKAGE_EXPIRED: 'תוקף הכרטיסייה פג',
  POLICY_UNRESOLVED: 'צריך בירור בקבלה לגבי הכרטיסייה',
  MEMBER_OVERLAP: 'כבר יש למתאמן אימון בשעה הזו',
  SLOT_UNAVAILABLE: 'השעה כבר תפוסה',
  MEMBER_INACTIVE: 'המנוי לא פעיל',
  TYPE_DISABLED: 'סוג האימון לא זמין',
  PROVIDER_UNAVAILABLE: 'המאמן לא זמין לקביעת אימונים',
  INVALID_LOCAL_TIME: 'השעה לא קיימת בגלל מעבר שעון',
};
const SKIP_REASON_EN: Record<StandingSkipReason, string> = {
  OUTSIDE_BRANCH_HOURS: 'the gym is closed then',
  OUTSIDE_AVAILABILITY: "that time isn't in this week's availability",
  NO_CREDIT: 'no sessions left on the package',
  PACKAGE_EXPIRED: 'the package has expired',
  POLICY_UNRESOLVED: 'the package needs a check at reception',
  MEMBER_OVERLAP: 'the trainee already has a booking then',
  SLOT_UNAVAILABLE: 'that time is already taken',
  MEMBER_INACTIVE: "the membership isn't active",
  TYPE_DISABLED: "the session type isn't available",
  PROVIDER_UNAVAILABLE: "the trainer isn't available for bookings",
  INVALID_LOCAL_TIME: 'the clocks change at that time',
};

const workoutsEn = (n: number) => (n === 0 ? 'no sessions' : n === 1 ? '1 session' : `${n} sessions`);
const leftHe = (n: number) => (n === 0 ? 'לא נשארו אימונים' : n === 1 ? 'נשאר אימון אחד' : `נשארו ${n} אימונים`);

type Kind = { appointment_kind: AppointmentKind };
const meeting = (a: Kind) => a.appointment_kind === 'consultant_meeting';
/** Hebrew: אימון is masculine, פגישה is feminine; `fem` adds the feminine ending to agreeing verbs. */
const noun = (a: Kind) => (meeting(a) ? 'פגישה' : 'אימון');
const the = (a: Kind) => `ה${noun(a)}`;
const fem = (a: Kind, ending: string) => (meeting(a) ? ending : '');
const nounEn = (a: Kind) => (meeting(a) ? 'meeting' : 'session');
const capEn = (a: Kind) => (meeting(a) ? 'Meeting' : 'Session');

const OTHER_TRAINER_HE: Record<Form, string> = {
  masculine: 'למאמן אחר',
  feminine: 'למאמנת אחרת',
  slash: 'למאמן/ת אחר/ת',
};

const CREDIT_HE: Record<CreditOutcome, string> = {
  returned: ' האימון הוחזר לחבילה שלך.',
  kept: ' האימון לא הוחזר לחבילה.',
  override_reversed: ' האימון נרשם כחריגה והחריגה בוטלה, ולא הוחזר אימון לחבילה.',
  none: '',
};
const CREDIT_EN: Record<CreditOutcome, string> = {
  returned: ' The session credit was returned to your package.',
  kept: ' The session credit was not returned to your package.',
  override_reversed:
    ' It had been booked as an exception; the exception was reversed and no session credit was returned to your package.',
  none: '',
};
// A counselling meeting spends a counselling session (plan 21): the same three outcomes, in the meeting's words.
const MEETING_CREDIT_HE: Record<CreditOutcome, string> = {
  returned: ' הפגישה הוחזרה לחבילה שלך.',
  kept: ' הפגישה לא הוחזרה לחבילה.',
  override_reversed: ' הפגישה נרשמה כחריגה והחריגה בוטלה, ולא הוחזרה פגישה לחבילה שלך.',
  none: '',
};
const MEETING_CREDIT_EN: Record<CreditOutcome, string> = {
  returned: ' The meeting was returned to your package.',
  kept: ' The meeting was not returned to your package.',
  override_reversed:
    ' It had been booked as an exception; the exception was reversed and no meeting was returned to your package.',
  none: '',
};
const creditHe = (a: Kind & { credit_outcome: CreditOutcome }): string => (meeting(a) ? MEETING_CREDIT_HE : CREDIT_HE)[a.credit_outcome];
const creditEn = (a: Kind & { credit_outcome: CreditOutcome }): string => (meeting(a) ? MEETING_CREDIT_EN : CREDIT_EN)[a.credit_outcome];

// --- argument validation --------------------------------------------------------------------

type ArgKind = 'string' | 'skip_reason' | 'instant' | 'number' | 'credit_outcome' | 'appointment_kind' | 'form' | 'request_kind' | 'note';
type Schema<A> = { [P in keyof A]-?: ArgKind };

function checkArg(kind: ArgKind, v: unknown): boolean {
  switch (kind) {
    case 'string':
      return typeof v === 'string' && v.trim().length > 0;
    case 'instant':
      return v instanceof Temporal.Instant;
    case 'number':
      return typeof v === 'number' && Number.isFinite(v);
    case 'appointment_kind':
      return v === 'trainer_session' || v === 'consultant_meeting' || v === 'couples_session';
    case 'credit_outcome':
      return typeof v === 'string' && Object.hasOwn(CREDIT_HE, v);
    case 'skip_reason':
      return typeof v === 'string' && (STANDING_SKIP_REASONS as readonly string[]).includes(v);
    case 'form':
      return typeof v === 'string' && Object.hasOwn(OTHER_TRAINER_HE, v);
    case 'request_kind':
      return v === 'free_workout' || v === 'no_charge_cancel';
    case 'note':
      return v === null || typeof v === 'string';
  }
}

// --- the table ------------------------------------------------------------------------------

type Entry<A> = {
  args: Schema<A>;
  /** Which form selects the Hebrew variant: the reader's own, or the member the text is about (D149). */
  agreement: 'reader' | 'subject';
  /** Extra cross-arg check; returns a problem description or null. */
  refine?: (a: A) => string | null;
  he: Record<Form, (a: A) => Copy>;
  en: (a: A) => Copy;
};

/** Same wording for all three Hebrew forms. */
function allForms<A>(f: (a: A) => Copy): Record<Form, (a: A) => Copy> {
  return { masculine: f, feminine: f, slash: f };
}

/** Closing sentence of trainee_reassigned_from_you (D124). */
const STAY_HE = 'אימונים שכבר נקבעו איתך נשארים עד שישונו.';
const STAY_MEETINGS_HE = 'פגישות שכבר נקבעו איתך נשארות עד שישונו.';

const REQUEST_KIND_HE: Record<CreditRequestKind, string> = { free_workout: 'אימון מתנה', no_charge_cancel: 'החזרת אימון שבוטל' };
const REQUEST_KIND_EN: Record<CreditRequestKind, string> = { free_workout: 'free session', no_charge_cancel: 'session credit return' };
/** The decider's note as a closing sentence, nothing when there is none. */
const noteHe = (n: string | null) => (n === null || n.trim() === '' ? '' : ` הערה: ${n.trim()}`);
const noteEn = (n: string | null) => (n === null || n.trim() === '' ? '' : ` Note: ${n.trim()}`);

const MESSAGES: { [K in TemplateKey]: Entry<BaseTemplateArgs[K]> } = {
  appointment_booked_by_staff: {
    args: { appointment_kind: 'appointment_kind', provider_name: 'string', starts_at: 'instant' },
    agreement: 'reader',
    he: allForms((a) => ({
      title: `נקבע${fem(a, 'ה')} לך ${noun(a)}`,
      body: `קבענו לך ${noun(a)} עם ${a.provider_name} ב-${dtHe(a.starts_at)}.`,
    })),
    en: (a) => ({
      title: `${capEn(a)} Booked`,
      body: `A ${nounEn(a)} with ${a.provider_name} was booked for you on ${dtEn(a.starts_at)}.`,
    }),
  },

  trainee_self_booked: {
    args: { member_name: 'string', starts_at: 'instant' },
    agreement: 'subject',
    he: {
      masculine: (a) => ({ title: 'אימון חדש נקבע', body: `${a.member_name} קבע אימון ב-${dtHe(a.starts_at)}.` }),
      feminine: (a) => ({ title: 'אימון חדש נקבע', body: `${a.member_name} קבעה אימון ב-${dtHe(a.starts_at)}.` }),
      slash: (a) => ({ title: 'אימון חדש נקבע', body: `${a.member_name} קבע/ה אימון ב-${dtHe(a.starts_at)}.` }),
    },
    en: (a) => ({ title: 'New Session Booked', body: `${a.member_name} booked a session on ${dtEn(a.starts_at)}.` }),
  },

  appointment_moved: {
    args: { appointment_kind: 'appointment_kind', provider_name: 'string', from: 'instant', to: 'instant' },
    agreement: 'reader',
    he: allForms((a) => ({
      title: `${the(a)} שלך הועבר${fem(a, 'ה')}`,
      body: `${the(a)} עם ${a.provider_name} הועבר${fem(a, 'ה')} מ-${dtHe(a.from)} אל ${dtHe(a.to)}.`,
    })),
    en: (a) => ({
      title: `Your ${nounEn(a)} was moved`,
      body: `Your ${nounEn(a)} with ${a.provider_name} was moved from ${dtEn(a.from)} to ${dtEn(a.to)}.`,
    }),
  },

  appointment_handed_over_to_you: {
    args: { member_name: 'string', other_trainer_name: 'string', starts_at: 'instant' },
    agreement: 'subject',
    he: allForms((a) => ({
      title: 'אימון הועבר אליך',
      body: `האימון של ${a.member_name} ב-${dtHe(a.starts_at)} הועבר אליך מ${a.other_trainer_name}.`,
    })),
    en: (a) => ({
      title: 'Session Handed Over to You',
      body: `${a.member_name}'s session on ${dtEn(a.starts_at)} was handed over to you by ${a.other_trainer_name}.`,
    }),
  },

  appointment_handed_over_from_you: {
    args: { member_name: 'string', other_trainer_name: 'string', other_trainer_form: 'form', starts_at: 'instant' },
    agreement: 'subject',
    he: allForms((a) => ({
      title: `האימון הועבר ${OTHER_TRAINER_HE[a.other_trainer_form]}`,
      body: `האימון של ${a.member_name} ב-${dtHe(a.starts_at)} הועבר ל${a.other_trainer_name}.`,
    })),
    en: (a) => ({
      title: 'Session Handed Over',
      body: `${a.member_name}'s session on ${dtEn(a.starts_at)} was handed over to ${a.other_trainer_name}.`,
    }),
  },

  appointment_duration_changed: {
    args: {
      appointment_kind: 'appointment_kind',
      provider_name: 'string',
      starts_at: 'instant',
      duration_minutes: 'number',
    },
    agreement: 'reader',
    he: allForms((a) => ({
      title: `משך ${the(a)} השתנה`,
      body: `משך ${the(a)} עם ${a.provider_name} ב-${dtHe(a.starts_at)} עודכן ל-${a.duration_minutes} דקות.`,
    })),
    en: (a) => ({
      title: `${capEn(a)} Length Changed`,
      body: `Your ${nounEn(a)} with ${a.provider_name} on ${dtEn(a.starts_at)} is now ${a.duration_minutes} minutes.`,
    }),
  },

  appointment_cancelled: {
    args: {
      appointment_kind: 'appointment_kind',
      provider_name: 'string',
      starts_at: 'instant',
      credit_outcome: 'credit_outcome',
    },
    agreement: 'reader',
    he: allForms((a) => ({
      title: `${the(a)} בוטל${fem(a, 'ה')}`,
      body: `${the(a)} עם ${a.provider_name} ב-${dtHe(a.starts_at)} בוטל${fem(a, 'ה')}.${creditHe(a)}`,
    })),
    en: (a) => ({
      title: `${capEn(a)} Cancelled`,
      body: `Your ${nounEn(a)} with ${a.provider_name} on ${dtEn(a.starts_at)} was cancelled.${creditEn(a)}`,
    }),
  },

  credit_low_1: {
    args: { usable: 'number' },
    agreement: 'reader',
    he: {
      masculine: (a) => ({ title: 'נשאר לך אימון אחד', body: `${leftHe(a.usable)} בחבילה. כדאי שתחדש אותה בקרוב.` }),
      feminine: (a) => ({ title: 'נשאר לך אימון אחד', body: `${leftHe(a.usable)} בחבילה. כדאי שתחדשי אותה בקרוב.` }),
      slash: (a) => ({ title: 'נשאר לך אימון אחד', body: `${leftHe(a.usable)} בחבילה. כדאי שתחדש/י אותה בקרוב.` }),
    },
    en: (a) => ({
      title: 'One Session Left',
      body: `You have ${workoutsEn(a.usable)} left in your package. Consider renewing it soon.`,
    }),
  },

  credit_low_0: {
    args: { usable: 'number' },
    agreement: 'reader',
    he: {
      masculine: (a) => ({ title: 'האימונים בחבילה נגמרו', body: `${leftHe(a.usable)} בחבילה. כדי להמשיך להתאמן, פנה למזכירות.` }),
      feminine: (a) => ({ title: 'האימונים בחבילה נגמרו', body: `${leftHe(a.usable)} בחבילה. כדי להמשיך להתאמן, פני למזכירות.` }),
      slash: (a) => ({ title: 'האימונים בחבילה נגמרו', body: `${leftHe(a.usable)} בחבילה. כדי להמשיך להתאמן, פנה/י למזכירות.` }),
    },
    en: (a) => ({
      title: 'No Sessions Left',
      body: `You have ${workoutsEn(a.usable)} left in your package. Contact reception to renew it.`,
    }),
  },

  reminder_24h: {
    args: { appointment_kind: 'appointment_kind', counterpart_name: 'string', starts_at: 'instant' },
    agreement: 'reader',
    he: allForms((a) => ({
      title: `תזכורת ל${noun(a)}`,
      body: `${noun(a)} עם ${a.counterpart_name} ב-${dtHe(a.starts_at)}. נתראה!`,
    })),
    en: (a) => ({
      title: `${capEn(a)} Reminder`,
      body: `${capEn(a)} with ${a.counterpart_name} on ${dtEn(a.starts_at)}. See you there!`,
    }),
  },

  reminder_2h: {
    args: { appointment_kind: 'appointment_kind', counterpart_name: 'string', starts_at: 'instant' },
    agreement: 'reader',
    he: {
      masculine: (a) => ({
        title: `${the(a)} מתקרב${fem(a, 'ת')}`,
        body: `מוכן? ${the(a)} עם ${a.counterpart_name} מתחיל${fem(a, 'ה')} ב-${dtHe(a.starts_at)}.`,
      }),
      feminine: (a) => ({
        title: `${the(a)} מתקרב${fem(a, 'ת')}`,
        body: `מוכנה? ${the(a)} עם ${a.counterpart_name} מתחיל${fem(a, 'ה')} ב-${dtHe(a.starts_at)}.`,
      }),
      slash: (a) => ({
        title: `${the(a)} מתקרב${fem(a, 'ת')}`,
        body: `מוכן/ה? ${the(a)} עם ${a.counterpart_name} מתחיל${fem(a, 'ה')} ב-${dtHe(a.starts_at)}.`,
      }),
    },
    en: (a) => ({
      title: `Your ${nounEn(a)} is coming up`,
      body: `Your ${nounEn(a)} with ${a.counterpart_name} starts on ${dtEn(a.starts_at)}.`,
    }),
  },

  slots_published_trainer: {
    args: { trainer_name: 'string', period_start: 'instant' },
    agreement: 'reader',
    he: {
      masculine: (a) => ({
        title: 'זמינות חדשה לאימונים',
        body: `פורסמה זמינות חדשה אצל ${a.trainer_name} החל מ-${D(a.period_start)}. קבע אימון עכשיו.`,
      }),
      feminine: (a) => ({
        title: 'זמינות חדשה לאימונים',
        body: `פורסמה זמינות חדשה אצל ${a.trainer_name} החל מ-${D(a.period_start)}. קבעי אימון עכשיו.`,
      }),
      slash: (a) => ({
        title: 'זמינות חדשה לאימונים',
        body: `פורסמה זמינות חדשה אצל ${a.trainer_name} החל מ-${D(a.period_start)}. קבע/י אימון עכשיו.`,
      }),
    },
    en: (a) => ({
      title: 'New Availability',
      body: `${a.trainer_name} has new availability starting ${D(a.period_start)}. You can book a session now.`,
    }),
  },

  slots_published_consultant: {
    args: { consultant_name: 'string', period_start: 'instant' },
    agreement: 'reader',
    he: {
      masculine: (a) => ({ title: 'פורסמה זמינות חדשה', body: `פורסמה זמינות חדשה אצל ${a.consultant_name} החל מ-${D(a.period_start)}. קבע פגישות כבר עכשיו.` }),
      feminine: (a) => ({ title: 'פורסמה זמינות חדשה', body: `פורסמה זמינות חדשה אצל ${a.consultant_name} החל מ-${D(a.period_start)}. קבעי פגישות כבר עכשיו.` }),
      slash: (a) => ({ title: 'פורסמה זמינות חדשה', body: `פורסמה זמינות חדשה אצל ${a.consultant_name} החל מ-${D(a.period_start)}. קבע/י פגישות כבר עכשיו.` }),
    },
    en: (a) => ({
      title: 'New Availability Published',
      body: `${a.consultant_name} has new availability starting ${D(a.period_start)}. Bookings can be made now.`,
    }),
  },

  provider_lock_reminder: {
    args: { period_start: 'instant', locks_at: 'instant' },
    agreement: 'reader',
    he: {
      masculine: (a) => ({ title: 'תזכורת: הזמינות ננעלת ביום שישי', body: `הזמינות שלך לשבוע שמתחיל ב-${D(a.period_start)} תינעל ותפורסם ב-${dtHe(a.locks_at)}. שנה אותה עד אז.` }),
      feminine: (a) => ({ title: 'תזכורת: הזמינות ננעלת ביום שישי', body: `הזמינות שלך לשבוע שמתחיל ב-${D(a.period_start)} תינעל ותפורסם ב-${dtHe(a.locks_at)}. שני אותה עד אז.` }),
      slash: (a) => ({ title: 'תזכורת: הזמינות ננעלת ביום שישי', body: `הזמינות שלך לשבוע שמתחיל ב-${D(a.period_start)} תינעל ותפורסם ב-${dtHe(a.locks_at)}. שנה/י אותה עד אז.` }),
    },
    en: (a) => ({
      title: 'Availability locks on Friday',
      body: `Your availability for the week starting ${D(a.period_start)} locks and is published on ${dtEn(a.locks_at)}. You can change it until then.`,
    }),
  },

  standing_occurrence_skipped: {
    args: { member_name: 'string', starts_at: 'instant', reason: 'skip_reason' },
    agreement: 'reader',
    he: {
      masculine: (a) => ({ title: 'אימון קבוע לא נקבע', body: `האימון של ${a.member_name} ב${dayHe(a.starts_at)} ${D(a.starts_at)} בשעה ${T(a.starts_at)} לא נקבע: ${SKIP_REASON_HE[a.reason]}. קבע מועד אחר דרך הזמינות.` }),
      feminine: (a) => ({ title: 'אימון קבוע לא נקבע', body: `האימון של ${a.member_name} ב${dayHe(a.starts_at)} ${D(a.starts_at)} בשעה ${T(a.starts_at)} לא נקבע: ${SKIP_REASON_HE[a.reason]}. קבעי מועד אחר דרך הזמינות.` }),
      slash: (a) => ({ title: 'אימון קבוע לא נקבע', body: `האימון של ${a.member_name} ב${dayHe(a.starts_at)} ${D(a.starts_at)} בשעה ${T(a.starts_at)} לא נקבע: ${SKIP_REASON_HE[a.reason]}. קבע/י מועד אחר דרך הזמינות.` }),
    },
    en: (a) => ({
      title: 'Standing Session Not Booked',
      body: `${a.member_name}'s session on ${dayEn(a.starts_at)} ${D(a.starts_at)} at ${T(a.starts_at)} wasn't booked: ${SKIP_REASON_EN[a.reason]}. You can book another time from your availability.`,
    }),
  },

  standing_occurrence_outside_hours: {
    args: { member_name: 'string', starts_at: 'instant' },
    agreement: 'reader',
    he: {
      masculine: (a) => ({ title: 'אימון קבוע מחוץ לשעות הפעילות', body: `האימון של ${a.member_name} ב${dayHe(a.starts_at)} ${D(a.starts_at)} בשעה ${T(a.starts_at)} נמצא עכשיו מחוץ לשעות הפעילות של המכון. הוא עדיין רשום. הזז או בטל אותו.` }),
      feminine: (a) => ({ title: 'אימון קבוע מחוץ לשעות הפעילות', body: `האימון של ${a.member_name} ב${dayHe(a.starts_at)} ${D(a.starts_at)} בשעה ${T(a.starts_at)} נמצא עכשיו מחוץ לשעות הפעילות של המכון. הוא עדיין רשום. הזיזי או בטלי אותו.` }),
      slash: (a) => ({ title: 'אימון קבוע מחוץ לשעות הפעילות', body: `האימון של ${a.member_name} ב${dayHe(a.starts_at)} ${D(a.starts_at)} בשעה ${T(a.starts_at)} נמצא עכשיו מחוץ לשעות הפעילות של המכון. הוא עדיין רשום. הזז/י או בטל/י אותו.` }),
    },
    en: (a) => ({
      title: 'Standing Session Outside Opening Hours',
      body: `${a.member_name}'s session on ${dayEn(a.starts_at)} ${D(a.starts_at)} at ${T(a.starts_at)} is now outside the gym's hours. It's still booked; move or cancel it.`,
    }),
  },

  trainee_assigned_to_you: {
    args: { member_name: 'string' },
    agreement: 'subject',
    he: {
      masculine: (a) => ({ title: 'מתאמן חדש', body: `${a.member_name} שובץ אליך לאימונים אישיים.` }),
      feminine: (a) => ({ title: 'מתאמנת חדשה', body: `${a.member_name} שובצה אליך לאימונים אישיים.` }),
      slash: (a) => ({ title: 'מתאמן/ת חדש/ה', body: `${a.member_name} שובץ/ה אליך לאימונים אישיים.` }),
    },
    en: (a) => ({ title: 'New Trainee', body: `${a.member_name} is now assigned to you for personal training.` }),
  },

  trainee_reassigned_from_you: {
    args: { member_name: 'string', new_trainer_name: 'string' },
    agreement: 'subject',
    he: {
      masculine: (a) => ({ title: 'שינוי מאמן', body: `${a.member_name} עבר להתאמן אצל ${a.new_trainer_name}. ${STAY_HE}` }),
      feminine: (a) => ({ title: 'שינוי מאמן', body: `${a.member_name} עברה להתאמן אצל ${a.new_trainer_name}. ${STAY_HE}` }),
      slash: (a) => ({ title: 'שינוי מאמן', body: `${a.member_name} עבר/ה להתאמן אצל ${a.new_trainer_name}. ${STAY_HE}` }),
    },
    en: (a) => ({
      title: 'Trainee Reassigned',
      body: `${a.member_name} now trains with ${a.new_trainer_name}. Sessions already booked with you stay until changed.`,
    }),
  },

  couples_booked_by_partner: {
    args: { partner_name: 'string', starts_at: 'instant' },
    agreement: 'subject',
    he: {
      masculine: (a) => ({ title: 'נקבע אימון זוגי', body: `${a.partner_name} קבע אימון זוגי ב-${dtHe(a.starts_at)}.` }),
      feminine: (a) => ({ title: 'נקבע אימון זוגי', body: `${a.partner_name} קבעה אימון זוגי ב-${dtHe(a.starts_at)}.` }),
      slash: (a) => ({ title: 'נקבע אימון זוגי', body: `${a.partner_name} קבע/ה אימון זוגי ב-${dtHe(a.starts_at)}.` }),
    },
    en: (a) => ({
      title: 'Couples Session Booked',
      body: `${a.partner_name} booked a couples session for you both on ${dtEn(a.starts_at)}.`,
    }),
  },

  couples_workouts_low: {
    args: { usable: 'number' },
    agreement: 'reader',
    he: {
      masculine: (a) =>
        a.usable === 0
          ? { title: 'האימונים בחבילה הזוגית נגמרו', body: `${leftHe(a.usable)} בחבילה הזוגית. כדי להמשיך להתאמן, פנה למזכירות.` }
          : { title: 'נשאר אימון זוגי אחד', body: `${leftHe(a.usable)} בחבילה הזוגית. כדאי שתחדש אותה בקרוב.` },
      feminine: (a) =>
        a.usable === 0
          ? { title: 'האימונים בחבילה הזוגית נגמרו', body: `${leftHe(a.usable)} בחבילה הזוגית. כדי להמשיך להתאמן, פני למזכירות.` }
          : { title: 'נשאר אימון זוגי אחד', body: `${leftHe(a.usable)} בחבילה הזוגית. כדאי שתחדשי אותה בקרוב.` },
      slash: (a) =>
        a.usable === 0
          ? { title: 'האימונים בחבילה הזוגית נגמרו', body: `${leftHe(a.usable)} בחבילה הזוגית. כדי להמשיך להתאמן, פנה/י למזכירות.` }
          : { title: 'נשאר אימון זוגי אחד', body: `${leftHe(a.usable)} בחבילה הזוגית. כדאי שתחדש/י אותה בקרוב.` },
    },
    en: (a) =>
      a.usable === 0
        ? {
            title: 'No Couples Sessions Left',
            body: `You have ${workoutsEn(a.usable)} left in your couples package. Contact reception to renew it.`,
          }
        : {
            title: 'One Couples Session Left',
            body: `You have ${workoutsEn(a.usable)} left in your couples package. Consider renewing it soon.`,
          },
  },
  counselling_low: {
    args: { usable: 'number' },
    agreement: 'reader',
    he: {
      masculine: (a) =>
        a.usable === 0
          ? { title: 'פגישות הייעוץ בחבילה נגמרו', body: 'לא נשארו פגישות ייעוץ כושר בחבילה. כדי להמשיך להיפגש, פנה לקבלה.' }
          : { title: 'נשארה פגישת ייעוץ אחת', body: 'נשארה פגישת ייעוץ כושר אחת בחבילה. כדאי שתחדש אותה בקרוב.' },
      feminine: (a) =>
        a.usable === 0
          ? { title: 'פגישות הייעוץ בחבילה נגמרו', body: 'לא נשארו פגישות ייעוץ כושר בחבילה. כדי להמשיך להיפגש, פני לקבלה.' }
          : { title: 'נשארה פגישת ייעוץ אחת', body: 'נשארה פגישת ייעוץ כושר אחת בחבילה. כדאי שתחדשי אותה בקרוב.' },
      slash: (a) =>
        a.usable === 0
          ? { title: 'פגישות הייעוץ בחבילה נגמרו', body: 'לא נשארו פגישות ייעוץ כושר בחבילה. כדי להמשיך להיפגש, פנה/י לקבלה.' }
          : { title: 'נשארה פגישת ייעוץ אחת', body: 'נשארה פגישת ייעוץ כושר אחת בחבילה. כדאי שתחדש/י אותה בקרוב.' },
    },
    en: (a) =>
      a.usable === 0
        ? {
            title: 'No Counselling Sessions Left',
            body: 'You have no fitness counselling sessions left in your counselling package. Contact reception to renew it.',
          }
        : {
            title: 'One Counselling Session Left',
            body: 'You have 1 fitness counselling session left in your counselling package. Consider renewing it soon.',
          },
  },

  counselling_member_assigned_to_you: {
    args: { member_name: 'string' },
    agreement: 'subject',
    he: {
      masculine: (a) => ({ title: 'שיוך חדש לייעוץ כושר', body: `${a.member_name} שובץ אליך לייעוץ כושר.` }),
      feminine: (a) => ({ title: 'שיוך חדש לייעוץ כושר', body: `${a.member_name} שובצה אליך לייעוץ כושר.` }),
      slash: (a) => ({ title: 'שיוך חדש לייעוץ כושר', body: `${a.member_name} שובץ/ה אליך לייעוץ כושר.` }),
    },
    en: (a) => ({
      title: 'New Counselling Member',
      body: `${a.member_name} is now assigned to you for fitness counselling.`,
    }),
  },

  counselling_member_reassigned_from_you: {
    args: { member_name: 'string' },
    agreement: 'subject',
    he: {
      masculine: (a) => ({ title: 'שינוי יועץ', body: `${a.member_name} עבר ליועץ קבוע אחר. ${STAY_MEETINGS_HE}` }),
      feminine: (a) => ({ title: 'שינוי יועץ', body: `${a.member_name} עברה ליועץ קבוע אחר. ${STAY_MEETINGS_HE}` }),
      slash: (a) => ({ title: 'שינוי יועץ', body: `${a.member_name} עבר/ה ליועץ קבוע אחר. ${STAY_MEETINGS_HE}` }),
    },
    en: (a) => ({
      title: 'Consultant Changed',
      body: `${a.member_name} now has another regular consultant. Meetings already booked with you stay until changed.`,
    }),
  },

  couple_link_request: {
    args: { partner_name: 'string' },
    agreement: 'reader',
    he: allForms((a) => ({
      title: 'בקשת קישור לאימוני זוגות',
      body: `הצוות ביקש לקשר אותך עם ${a.partner_name} לאימוני זוגות.`,
    })),
    en: (a) => ({
      title: 'Couples Link Request',
      body: `The staff asked to link you with ${a.partner_name} for couples sessions.`,
    }),
  },

  couple_link_declined: {
    args: { member_name: 'string' },
    agreement: 'subject',
    he: {
      masculine: (a) => ({ title: 'בקשת הקישור נדחתה', body: `${a.member_name} דחה את בקשת הקישור לאימוני זוגות.` }),
      feminine: (a) => ({ title: 'בקשת הקישור נדחתה', body: `${a.member_name} דחתה את בקשת הקישור לאימוני זוגות.` }),
      slash: (a) => ({ title: 'בקשת הקישור נדחתה', body: `${a.member_name} דחה/תה את בקשת הקישור לאימוני זוגות.` }),
    },
    en: (a) => ({
      title: 'Link Request Declined',
      body: `${a.member_name} declined the request to link for couples sessions.`,
    }),
  },

  couple_linked: {
    args: { partner_name: 'string' },
    agreement: 'reader',
    he: {
      masculine: (a) => ({ title: 'הקישור אושר', body: `הקישור עם ${a.partner_name} לאימוני זוגות אושר. קבע אימוני זוגות כבר עכשיו.` }),
      feminine: (a) => ({ title: 'הקישור אושר', body: `הקישור עם ${a.partner_name} לאימוני זוגות אושר. קבעי אימוני זוגות כבר עכשיו.` }),
      slash: (a) => ({ title: 'הקישור אושר', body: `הקישור עם ${a.partner_name} לאימוני זוגות אושר. קבע/י אימוני זוגות כבר עכשיו.` }),
    },
    en: (a) => ({
      title: 'Link Confirmed',
      body: `Your link with ${a.partner_name} for couples sessions is confirmed. Couples sessions can be booked now.`,
    }),
  },

  couple_link_done: {
    args: { member_a_name: 'string', member_b_name: 'string' },
    agreement: 'reader',
    he: allForms((a) => ({
      title: 'הקישור הושלם',
      body: `שני הצדדים אישרו, והקישור בין ${a.member_a_name} ל-${a.member_b_name} לאימוני זוגות הושלם.`,
    })),
    en: (a) => ({
      title: 'Link Completed',
      body: `Both members confirmed. ${a.member_a_name} and ${a.member_b_name} are now linked for couples sessions.`,
    }),
  },

  credit_request_free_workout: {
    args: { member_name: 'string', requester_name: 'string' },
    agreement: 'reader',
    he: {
      masculine: (a) => ({ title: 'בקשה לאימון מתנה', body: `התקבלה בקשה מ${a.requester_name} לאימון מתנה עבור ${a.member_name}. אשר או דחה.` }),
      feminine: (a) => ({ title: 'בקשה לאימון מתנה', body: `התקבלה בקשה מ${a.requester_name} לאימון מתנה עבור ${a.member_name}. אשרי או דחי.` }),
      slash: (a) => ({ title: 'בקשה לאימון מתנה', body: `התקבלה בקשה מ${a.requester_name} לאימון מתנה עבור ${a.member_name}. אשר/י או דחה/י.` }),
    },
    en: (a) => ({
      title: 'Free Session Request',
      body: `${a.requester_name} asked for a free session for ${a.member_name}. You can approve or reject it.`,
    }),
  },

  credit_request_no_charge: {
    args: { member_name: 'string', requester_name: 'string', starts_at: 'instant' },
    agreement: 'reader',
    he: {
      masculine: (a) => ({ title: 'בקשה להחזרת אימון', body: `התקבלה בקשה מ${a.requester_name} להחזיר את האימון של ${a.member_name} ב-${dtHe(a.starts_at)}, שבוטל בלי להחזיר אותו. אשר או דחה.` }),
      feminine: (a) => ({ title: 'בקשה להחזרת אימון', body: `התקבלה בקשה מ${a.requester_name} להחזיר את האימון של ${a.member_name} ב-${dtHe(a.starts_at)}, שבוטל בלי להחזיר אותו. אשרי או דחי.` }),
      slash: (a) => ({ title: 'בקשה להחזרת אימון', body: `התקבלה בקשה מ${a.requester_name} להחזיר את האימון של ${a.member_name} ב-${dtHe(a.starts_at)}, שבוטל בלי להחזיר אותו. אשר/י או דחה/י.` }),
    },
    en: (a) => ({
      title: 'Session Credit Return Request',
      body: `${a.requester_name} asked to return the credit for ${a.member_name}'s session on ${dtEn(a.starts_at)}, which was cancelled without returning it. You can approve or reject it.`,
    }),
  },

  credit_request_approved: {
    args: { member_name: 'string', request_kind: 'request_kind', note: 'note' },
    agreement: 'reader',
    he: allForms((a) => ({
      title: 'הבקשה אושרה',
      body: `הבקשה ל${REQUEST_KIND_HE[a.request_kind]} עבור ${a.member_name} אושרה.${noteHe(a.note)}`,
    })),
    en: (a) => ({
      title: 'Request Approved',
      body: `Your ${REQUEST_KIND_EN[a.request_kind]} request for ${a.member_name} was approved.${noteEn(a.note)}`,
    }),
  },

  credit_request_rejected: {
    args: { member_name: 'string', request_kind: 'request_kind', note: 'note' },
    agreement: 'reader',
    he: allForms((a) => ({
      title: 'הבקשה נדחתה',
      body: `הבקשה ל${REQUEST_KIND_HE[a.request_kind]} עבור ${a.member_name} נדחתה.${noteHe(a.note)}`,
    })),
    en: (a) => ({
      title: 'Request Rejected',
      body: `Your ${REQUEST_KIND_EN[a.request_kind]} request for ${a.member_name} was rejected.${noteEn(a.note)}`,
    }),
  },

  // Tour notices (D400). The action is in the passive, the actor is named separately, and nothing names the guest,
  // so no Hebrew word here depends on anyone's gender; the three forms are the same wording.
  tour_booked_for_you: {
    args: { actor_name: 'string', starts_at: 'instant' },
    agreement: 'reader',
    he: allForms((a) => ({
      title: 'נקבע לך סיור',
      body: `נקבע לך סיור ב-${dtHe(a.starts_at)}. נקבע על ידי ${a.actor_name}.`,
    })),
    en: (a) => ({
      title: 'Tour Booked for You',
      body: `A tour was booked for you on ${dtEn(a.starts_at)}. Booked by ${a.actor_name}.`,
    }),
  },

  tour_moved_for_you: {
    args: { actor_name: 'string', from: 'instant', to: 'instant' },
    agreement: 'reader',
    he: allForms((a) => ({
      title: 'הסיור שלך הוזז',
      body: `הסיור שלך הוזז מ-${dtHe(a.from)} אל ${dtHe(a.to)}. הוזז על ידי ${a.actor_name}.`,
    })),
    en: (a) => ({
      title: 'Your tour was moved',
      body: `Your tour was moved from ${dtEn(a.from)} to ${dtEn(a.to)}. Moved by ${a.actor_name}.`,
    }),
  },

  tour_cancelled_for_you: {
    args: { actor_name: 'string', starts_at: 'instant' },
    agreement: 'reader',
    he: allForms((a) => ({
      title: 'הסיור שלך בוטל',
      body: `הסיור שלך ב-${dtHe(a.starts_at)} בוטל. בוטל על ידי ${a.actor_name}.`,
    })),
    en: (a) => ({
      title: 'Your tour was cancelled',
      body: `Your tour on ${dtEn(a.starts_at)} was cancelled. Cancelled by ${a.actor_name}.`,
    }),
  },

  tour_taken_from_you: {
    args: { actor_name: 'string', starts_at: 'instant' },
    agreement: 'reader',
    he: allForms((a) => ({
      title: 'סיור הועבר ממך',
      body: `הסיור ב-${dtHe(a.starts_at)} כבר לא אצלך. הועבר על ידי ${a.actor_name}.`,
    })),
    en: (a) => ({
      title: 'Tour Taken from You',
      body: `Your tour on ${dtEn(a.starts_at)} was given to another staff member. Changed by ${a.actor_name}.`,
    }),
  },

  staff_contact_changed: {
    args: {},
    agreement: 'reader',
    he: allForms(() => ({
      title: 'פרטי הקשר שלך עודכנו',
      body: 'האימייל או כתובת המגורים שלך עודכנו על ידי מנהל. ניתן לראות אותם בהגדרות.',
    })),
    en: () => ({
      title: 'Your contact details were updated',
      body: 'A manager updated your email or home address. You can see them in Settings.',
    }),
  },
};

/**
 * Render a notification in the recipient's language and form (D173).
 *
 * `locale.form` is the reader's own form. For staff-facing keys about a member, third-person words
 * about the member follow `subjectForm` (D149); an unknown subject form is 'slash' (D152), never
 * silently masculine. Args are validated at runtime: a missing or mistyped arg throws
 * `DomainError('INVALID_REQUEST')`. Args a template does not use are ignored, never rendered.
 */
export function render<K extends TemplateKey>(
  key: K,
  rawArgs: TemplateArgs[K],
  locale: Locale,
  subjectForm?: Form,
): Copy {
  type A = BaseTemplateArgs[K];
  const entry = (MESSAGES as unknown as Record<string, Entry<A> | undefined>)[key];
  if (!entry) throw new DomainError('INVALID_REQUEST', `unknown notification template ${String(key)}`);
  let given = rawArgs as Record<string, unknown> | null | undefined;
  if (given && 'en_names' in given && given.en_names !== undefined) {
    const en = given.en_names;
    if (typeof en !== 'object' || en === null || Array.isArray(en) || !Object.values(en).every((v) => typeof v === 'string')) {
      throw new DomainError('INVALID_REQUEST', `notification ${key}: invalid arg en_names`);
    }
    // English readers see the English-first name; keys that are not name args of this template are ignored.
    if (locale.language === 'en') {
      const overlay: Record<string, unknown> = { ...given };
      for (const [name, value] of Object.entries(en as Record<string, string>)) {
        if (Object.hasOwn(entry.args, name) && name.endsWith('_name')) overlay[name] = value;
      }
      given = overlay;
    }
  }
  for (const [name, kind] of Object.entries(entry.args) as [string, ArgKind][]) {
    if (!given || !checkArg(kind, given[name])) {
      throw new DomainError('INVALID_REQUEST', `notification ${key}: missing or invalid arg ${name}`);
    }
  }
  const args = given as A;
  const problem = entry.refine?.(args);
  if (problem) throw new DomainError('INVALID_REQUEST', `notification ${key}: ${problem}`);
  if (locale.language === 'en') return entry.en(args);
  const form = entry.agreement === 'subject' ? (subjectForm ?? 'slash') : locale.form;
  return entry.he[form](args);
}
