import { z } from 'zod';
import { Gender } from './details.js';
import { NAME_MAX } from './names.js';
import { NAME_PART_MAX } from './name-parts.js';

// The same rules as `PersonName` and `PersonNamePart` in members.ts. They are repeated here because members.ts imports
// from this file.
const PERSON_NAME = z.string().trim().min(1).max(NAME_MAX);
const PERSON_NAME_PART = z.string().trim().min(1).max(NAME_PART_MAX);

// Request schemas are strict: an unknown key is refused (and named in `field_errors`), so a client typo is caught
// instead of silently ignored. The API parses most requests with these same schemas.

const EXPECTED_VERSION = z.number().int().min(1);
// Any 8-4-4-4-12 hex id, as the API has always accepted (an id of another version names no row and is NOT_FOUND).
const ID = z.guid();
const CODE = z.string().regex(/^\d{6}$/, 'Must be a six-digit code.');

export const PHONE_E164 = /^\+[1-9]\d{7,14}$/;

/** Asks for a sign-in code before any account exists (no session). `install_id` is made once by the app; the
 *  `Idempotency-Key` header makes a retry return the same challenge. */
export const SignInCodeBody = z.strictObject({
  phone_e164: z.string().regex(PHONE_E164, 'Must be an E.164 number.'),
  install_id: ID,
  locale: z.enum(['he', 'en']),
  client: z.enum(['android', 'windows']),
});
export type SignInCodeBody = z.output<typeof SignInCodeBody>;

/** Checks the code of a sign-in challenge. The challenge id is in the path; `install_id` is the one that asked for it. */
export const SignInVerifyBody = z.strictObject({ code: CODE, install_id: ID });
export type SignInVerifyBody = z.output<typeof SignInVerifyBody>;

export const AdmissionCheckBody = z.strictObject({ branch_id: ID });
export type AdmissionCheckBody = z.output<typeof AdmissionCheckBody>;

/** The subjects the staff member was shown for the request's phone (null = none shown); at least one is required.
 *  Approval binds that member and/or verifies that staff member's phone, and only if they are still current (D203). */
export const DeskApproveBody = z
  .strictObject({
    member_id: ID.nullable(),
    staff_id: ID.nullable(),
    /** The six characters the person's screen shows (the server keeps only a digest; three wrong ones close the request). */
    reference: z.string().regex(/^[0-9A-Fa-f]{6}$/),
  })
  .refine((b) => b.member_id !== null || b.staff_id !== null, { message: 'A member or a staff member is required.' });
export type DeskApproveBody = z.output<typeof DeskApproveBody>;

/** A person with no session asks a branch desk for one (desk sign-in). `install_id` is the app install asking. */
export const DeskSignInBody = z.strictObject({
  branch_id: ID,
  phone_e164: z.string().regex(PHONE_E164, 'Must be an E.164 number.'),
  install_id: ID,
  client: z.enum(['android', 'windows']),
});
export type DeskSignInBody = z.output<typeof DeskSignInBody>;

/** The secret the opening device holds; the server keeps only its SHA-256 (43 characters of base64url = 32 bytes). */
export const PickupBody = z.strictObject({ pickup_token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) });
export type PickupBody = z.output<typeof PickupBody>;

export const PreferencesBody = z
  .strictObject({
    language: z.enum(['he', 'en']).optional(),
    expected_version: EXPECTED_VERSION,
  })
  .refine((b) => b.language !== undefined, {
    path: ['language'],
    message: 'Provide language.',
  });
export type PreferencesBody = z.output<typeof PreferencesBody>;

/**
 * The home address a person sends (D507): the city by its code, the street and the house number as text. Every key
 * is optional and null or missing means empty, because the Android client leaves null keys out. The country is not
 * here: the server sets it to Israel exactly when a city is set. The API trims the text and checks the tree
 * (DETAILS_INCOMPLETE) and the values (DETAILS_INVALID).
 */
export const HomeAddressInput = z.strictObject({
  city_code: z.number().int().nullable().optional(),
  street: z.string().nullable().optional(),
  house_number: z.string().nullable().optional(),
});
export type HomeAddressInput = z.output<typeof HomeAddressInput>;

/**
 * The details form (D464), the whole of it at once: every key is sent, a field the person leaves empty as null. Which
 * fields are required depends on the person (a client or a staff member); the API decides that and answers
 * DETAILS_INCOMPLETE, so a missing key is INVALID_REQUEST and an empty one is not. Dates are `YYYY-MM-DD`; the format and
 * range checks are DETAILS_INVALID (`details.ts`).
 */
export const MyDetailsBody = z.strictObject({
  /** The legacy full names (Q1): used for a language only when neither of its parts is sent, split at the first space. */
  name_he: PERSON_NAME.nullable().optional(),
  name_en: PERSON_NAME.nullable().optional(),
  gender: Gender,
  birth_date: z.string(),
  email: z.string().nullable(),
  home_address: HomeAddressInput.nullable(),
  expected_version: EXPECTED_VERSION,
  /**
   * Q1 (D542, D543): the first and last names. A language that has any part needs both (NAME_INVALID); a language with
   * neither part and no full name is empty. A language the reopened form holds (`locked`) keeps its stored parts: a sent
   * value that differs is FORBIDDEN, and leaving its keys out is fine.
   */
  first_name_he: PERSON_NAME_PART.nullable().optional(),
  last_name_he: PERSON_NAME_PART.nullable().optional(),
  first_name_en: PERSON_NAME_PART.nullable().optional(),
  last_name_en: PERSON_NAME_PART.nullable().optional(),
});
export type MyDetailsBody = z.output<typeof MyDetailsBody>;

/**
 * What a person changes later in Settings (D467): the email (null clears it) and, for staff, the home address (null
 * clears it, D505). Names, gender and birth date are not here. At least one of the two fields is sent.
 */
export const MyContactBody = z
  .strictObject({
    email: z.string().nullable().optional(),
    home_address: HomeAddressInput.nullable().optional(),
    expected_version: EXPECTED_VERSION,
  })
  .refine((b) => b.email !== undefined || b.home_address !== undefined, {
    path: ['email'],
    message: 'Provide email or home_address.',
  });
export type MyContactBody = z.output<typeof MyContactBody>;

/** A manager revokes every session of a staff member or a member; the reason goes into the audit row. */
export const RevokeSessionsBody = z.strictObject({ reason: z.string().trim().min(1).max(200) });
export type RevokeSessionsBody = z.output<typeof RevokeSessionsBody>;

/**
 * A manager moves a member or a staff member (exactly one) to a new number after an in-person ID check (D097). The
 * route checks the number by hand first, so a malformed one stays PHONE_INVALID.
 */
export const RecoveryBody = z
  .strictObject({
    member_id: ID.nullable(),
    staff_id: ID.nullable(),
    new_phone_e164: z.string().regex(PHONE_E164, 'Must be an E.164 number.'),
    id_checked: z.boolean(),
    reason: z.string().trim().min(1).max(200),
  })
  .refine((b) => (b.member_id === null) !== (b.staff_id === null), {
    message: 'Name exactly one of member_id and staff_id.',
  })
  .refine((b) => b.member_id === null || b.id_checked, {
    message: 'A member needs id_checked true.',
  });
export type RecoveryBody = z.output<typeof RecoveryBody>;

export const SignoutBody =z.strictObject({ installation_id: z.uuid().optional() });
export type SignoutBody = z.output<typeof SignoutBody>;

/**
 * Inbox query string. Every value is text on the wire; the API checks the range of `limit`, the instant in `since`
 * and the cursor itself.
 */
export const InboxQuery = z.strictObject({
  unread_only: z.enum(['true', 'false'], { error: 'Must be true or false.' }).optional(),
  since: z.string().optional(),
  cursor: z.string().optional(),
  limit: z.string().regex(/^[0-9]{1,4}$/, 'Must be an integer.').optional(),
});
export type InboxQuery = z.output<typeof InboxQuery>;
