import { GENDERS } from '@omni/api-contract';
import type { Gender, ImportIssueCode, ImportIssueField } from '@omni/api-contract';
import { MEMBER_COLUMNS, PACKAGE_COLUMNS } from './template-v1.js';
import { GENDER_WORDS, MEMBER_COLUMNS_V3 } from './template-v3.js';
import type { Issue } from './validate.js';

// Field labels are the template labels, so the report and the template cannot drift apart.
const templateLabel = (columns: typeof MEMBER_COLUMNS, key: string): string => {
  const column = columns.find((c) => c.key === key);
  if (!column) throw new Error(`no template column ${key}`);
  return column.label;
};
const member = (key: string): string => templateLabel(MEMBER_COLUMNS, key);
const pkg = (key: string): string => templateLabel(PACKAGE_COLUMNS, key);
const memberV3 = (key: string): string => templateLabel(MEMBER_COLUMNS_V3, key);

/** The Hebrew of the named report. The user approved it as written (plan, "Hebrew strings for the user's approval"). */
export const REPORT_SHEETS = {
  summary: 'סיכום',
  excluded: 'לא ייובאו',
  included: 'ייובאו',
  staff: 'מיפוי עובדים',
  prices: 'מחירים',
} as const;

export const SUMMARY_LABELS = {
  batch: 'מזהה ייבוא',
  cutover: 'תאריך המעבר',
  includedMembers: 'מנויים לייבוא',
  excludedMembers: 'מנויים שלא ייובאו',
  includedPackages: 'חבילות לייבוא',
  excludedPackages: 'שורות חבילה שלא ייובאו',
  orphanPackages: 'שורות חבילה ללא מנוי',
  shortCode: 'קוד בדיקה',
  digest: 'חתימה מלאה',
} as const;

export const EXCLUDED_COLUMNS = ['גיליון', 'שורה', 'מספר לקוח', 'שם מלא', 'סיבות'] as const;

export const INCLUDED_COLUMNS = [
  'שורה',
  'מספר לקוח',
  'שם מלא',
  'טלפון נייד',
  'סטטוס מנוי',
  'תוקף מנוי',
  'מאמן',
  'יועץ',
  'בן/בת זוג – מספר לקוח',
  'חבילות',
  'אימונים שנותרו',
  memberV3('gender'),
  memberV3('birth_date'),
  memberV3('email'),
] as const;

export const STAFF_COLUMNS = ['מספר עובד', 'שם', 'תפקיד'] as const;
export const STAFF_ROLE = { trainer: 'מאמן', consultant: 'יועץ' } as const;

export const PRICE_COLUMNS = ['סוג', 'גודל', 'רמה', 'מחיר ₪'] as const;

/** Sheet names in the report's "גיליון" column. */
export const SHEET_TEXT = { members: 'חברים', packages: 'חבילות' } as const;

export const ACTIVITY_TEXT = { active: 'פעיל', inactive: 'לא פעיל' } as const;

export const KIND_TEXT = { personal: 'אישי', couples: 'זוגי', counselling: 'ייעוץ' } as const;

/** A gender as the Hebrew word the template accepts for it (the same order as `GENDERS`, as `normalise.ts` reads it). */
export const genderWord = (g: Gender): string => GENDER_WORDS[GENDERS.indexOf(g)]!;

export const FIELD_LABELS: Record<ImportIssueField, string> = {
  external_member_key: member('client_id'),
  // Every name problem has this one field; since template version 4 (D544) the names are four part columns, so the label
  // names the parts rather than the version 1 "full name" column.
  display_name: 'שם פרטי ושם משפחה',
  gender: memberV3('gender'),
  birth_date: memberV3('birth_date'),
  email: memberV3('email'),
  phone_e164: member('phone'),
  active: member('active'),
  membership_expires_on: member('membership_expires_on'),
  trainer_external_key: member('trainer_no'),
  // The old staging-only field for the mapped trainer; the report shows it as the trainer column it comes from.
  mapped_trainer_staff_id: member('trainer_no'),
  consultant_external_key: member('consultant_no'),
  partner_external_key: member('partner_client_id'),
  packages: 'חבילות',
  kind: pkg('kind'),
  size: pkg('size'),
  level: pkg('level'),
  sold_on: pkg('sold_on'),
  expires_on: pkg('expires_on'),
  remaining_workouts: pkg('remaining'),
  partner_remaining: pkg('partner_remaining'),
  price_per_workout_minor: pkg('session_price'),
};

export const CODE_TEXT: Record<ImportIssueCode, string> = {
  missing: 'חסר',
  malformed: 'בפורמט שגוי',
  invalid: 'ערך לא תקין',
  duplicate: 'מופיע יותר מפעם אחת בקובץ',
  foreign: 'לא נמצא',
  collision: 'כבר קיים במערכת',
  staff_phone: 'שייך לעובד',
  not_listed: 'לא מופיע במחירון',
  mismatch: 'לא תואם לבן/בת הזוג',
  cascade: 'נפסל בגלל שורה קשורה',
  // The importer never writes these two (they come from older staging data); they read as the generic invalid text.
  negative: 'ערך לא תקין',
  zero_credit: 'ערך לא תקין',
};

/** `<field label>: <issue text>` for each issue, joined with `; `. */
export function reasonText(issues: Issue[]): string {
  return issues.map((i) => `${FIELD_LABELS[i.field]}: ${CODE_TEXT[i.code]}`).join('; ');
}
