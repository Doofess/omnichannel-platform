import { z } from 'zod';

// Request schemas are strict: an unknown key is refused (and named in `field_errors`), so a client typo is caught
// instead of silently ignored. The API parses most requests with these same schemas; the phone-challenge issue route
// checks its body by hand (against PHONE_E164 below) so a malformed number stays PHONE_INVALID and the response floor
// is not affected, and PhoneChallengeBody only describes that body for clients.

const FORM_OF_ADDRESS = z.enum(['masculine', 'feminine', 'prefer_not_to_say']);
const EXPECTED_VERSION = z.number().int().min(1);
// Any 8-4-4-4-12 hex id, as the API has always accepted (an id of another version names no row and is NOT_FOUND).
const ID = z.guid();
const CODE = z.string().regex(/^\d{6}$/, 'Must be a six-digit code.');

export const PHONE_E164 = /^\+[1-9]\d{7,14}$/;

export const PhoneChallengeBody = z.strictObject({
  phone_e164: z.string().regex(PHONE_E164, 'Must be an E.164 number.'),
});
export type PhoneChallengeBody = z.output<typeof PhoneChallengeBody>;

export const PhoneVerifyBody = z.strictObject({ code: CODE });
export type PhoneVerifyBody = z.output<typeof PhoneVerifyBody>;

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

/** A member whose code did not arrive asks the branch desk to verify them in person (D201). */
export const DeskRequestBody = z.strictObject({
  branch_id: ID,
  phone_e164: z.string().regex(PHONE_E164, 'Must be an E.164 number.'),
});
export type DeskRequestBody = z.output<typeof DeskRequestBody>;

/** The subjects the staff member was shown for the request's phone (null = none shown); at least one is required.
 *  Approval binds that member and/or verifies that staff member's phone, and only if they are still current (D203). */
export const DeskApproveBody = z
  .strictObject({
    member_id: ID.nullable(),
    staff_id: ID.nullable(),
    /** The six characters the person's screen shows. Required for a sign-in request, ignored for a phone-attach one. */
    reference: z.string().regex(/^[0-9A-Fa-f]{6}$/).optional(),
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
    form_of_address: FORM_OF_ADDRESS.optional(),
    expected_version: EXPECTED_VERSION,
  })
  .refine((b) => b.language !== undefined || b.form_of_address !== undefined, {
    path: ['language'],
    message: 'Provide language or form_of_address.',
  });
export type PreferencesBody = z.output<typeof PreferencesBody>;

export const SignupProfileBody = z.strictObject({
  form_of_address: FORM_OF_ADDRESS,
  expected_version: EXPECTED_VERSION,
});
export type SignupProfileBody = z.output<typeof SignupProfileBody>;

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
    id_checked: z.literal(true),
    reason: z.string().trim().min(1).max(200),
  })
  .refine((b) => (b.member_id === null) !== (b.staff_id === null), {
    message: 'Name exactly one of member_id and staff_id.',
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
