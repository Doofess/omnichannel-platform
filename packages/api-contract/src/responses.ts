import { z } from 'zod';
import { STAFF_ROLES } from '@omni/booking-domain';
import { Gender, LOCKABLE_FIELDS } from './details.js';
import { HomeAddress } from './localities.js';

// Values the server may extend are open: the known ones are listed for the client's switch statements, and any other
// string still parses (an old app shows a generic row or hides the feature instead of failing the whole response).
const open = <const T extends readonly [string, ...string[]]>(known: T) => z.union([z.enum(known), z.string()]);

export { STAFF_ROLES };
export const ADMISSION_STATES = ['admitted', 'pending', 'revoked'] as const;
export const NOTIFICATION_KINDS = ['appointment'] as const;

const FORM_OF_ADDRESS = z.enum(['masculine', 'feminine', 'prefer_not_to_say']);

export const AuthConfiguration = z.object({
  passkey_supported: z.boolean(),
  phone_code_digits: z.number().int(),
});
export type AuthConfiguration = z.output<typeof AuthConfiguration>;

export const MeBranch = z.object({
  branch_id: z.string(),
  // `jsonb_strip_nulls` in app.me_branches() leaves these out when there is nothing to say.
  admission: open(ADMISSION_STATES).optional(),
  member_id: z.string().optional(),
  member_active: z.boolean().optional(),
  // The member's own name as staff registered it (customers.display_name); present exactly when member_id is.
  member_display_name: z.string().optional(),
  staff_roles: z.array(open(STAFF_ROLES)),
  // Present exactly when staff_roles is not empty; optional so an older server still parses.
  staff_id: z.string().optional(),
  staff_display_name: z.string().optional(),
  // The permissions of each live grant role in this branch (plan 30); absent from an older server.
  role_permissions: z.array(z.object({ role: z.string(), permissions: z.array(z.string()) })).optional(),
  // D499: true while this person's staff access to the branch is off (the entry then has no staff roles or permissions);
  // always sent by the server, optional so that an older server still parses.
  staff_access_off: z.boolean().optional(),
  // S03 part 2: on an entry with a staff_id, true while the staff row's phone is the account's verified phone. Optional so
  // that an older server still parses; absent reads as ok.
  staff_phone_ok: z.boolean().optional(),
  // S03: the branch's names as stored (name_en is left out when the branch has none), and whether this session was
  // signed out of the branch by a manager (the branch is still listed, with its roles). Always sent by the server;
  // optional so that an older server still parses.
  branch_name_he: z.string().optional(),
  branch_name_en: z.string().optional(),
  signed_out: z.boolean().optional(),
  // Q1 (D542): the member's and the staff row's saved first name in the viewer's language (the other language's when the
  // viewer's has none), for the greeting; left out when the person has no name. Optional so that an older server parses.
  member_first_name: z.string().optional(),
  staff_first_name: z.string().optional(),
});
export type MeBranch = z.output<typeof MeBranch>;

const DETAIL_FIELDS = ['name_he', 'name_en', 'names', 'gender', 'birth_date', 'email', 'photo'] as const;

/** Which record the details belong to. A named schema, so the Kotlin model is `DetailsKind`, not a bare `Kind`. */
export const DetailsKind = z.enum(['member', 'staff']);

/**
 * The person behind the account, for the details form and Settings (D464, D467). `missing` lists what the form still
 * needs (`names` for a client with neither name); it is empty once the person is complete. `photo` ends the list while
 * a staff member who has not finished the form has no photo on any card, and the form is refused until the photo is
 * saved on a card (D505). `home_address` is always null for a client.
 */
export const MyDetails = z.object({
  kind: DetailsKind,
  name_he: z.string().nullable(),
  name_en: z.string().nullable(),
  gender: Gender.nullable(),
  birth_date: z.string().nullable(),
  email: z.string().nullable(),
  home_address: HomeAddress.nullable(),
  missing: z.array(open(DETAIL_FIELDS)),
  /** The fields a reopened form shows read-only (D467): the held name_he, name_en, gender and birth_date. Empty on a first form. */
  locked: z.array(open(LOCKABLE_FIELDS)),
  /**
   * Q1 (D542): the first and last names behind `name_he` and `name_en` (null when empty). A locked language is locked as a
   * whole. Optional so that an older server still parses.
   */
  first_name_he: z.string().nullable().optional(),
  last_name_he: z.string().nullable().optional(),
  first_name_en: z.string().nullable().optional(),
  last_name_en: z.string().nullable().optional(),
});
export type MyDetails = z.output<typeof MyDetails>;

/** What PUT and PATCH /me/details answer: the account's new version and the details as GET /me now shows them. */
export const MyDetailsResult = z.object({
  account_version: z.number().int(),
  details: MyDetails,
});
export type MyDetailsResult = z.output<typeof MyDetailsResult>;

export const Me = z.object({
  account_id: z.string(),
  account_version: z.number().int(),
  language: z.enum(['he', 'en']),
  form_of_address: FORM_OF_ADDRESS.optional(),
  profile_completion_required: z.boolean(),
  /** The number the account verified, or null. The API holds it; the app reads it from here. */
  verified_phone_e164: z.string().nullable(),
  branches: z.array(MeBranch),
  capabilities: z.array(z.string()),
  passkey_enrollment_available: z.boolean(),
  /** Whether a Windows PIN is set for the account. */
  pin_set: z.boolean(),
  /** Null for an account linked to no person (still waiting for admission). */
  details: MyDetails.nullable(),
});
export type Me = z.output<typeof Me>;

export const Preferences = z.object({
  language: z.enum(['he', 'en']),
  form_of_address: FORM_OF_ADDRESS.optional(),
  version: z.number().int(),
  updated_at: z.string(),
});
export type Preferences = z.output<typeof Preferences>;

/** A sign-in code was asked for. The answer is the same for every well-formed number (D181). */
export const SignInCodeIssued = z.object({
  challenge_id: z.string(),
  expires_at: z.string(),
  resend_after: z.string(),
});
export type SignInCodeIssued = z.output<typeof SignInCodeIssued>;

/** The fresh Supabase session a verification returns: sent once with the first response, never on a replay. */
export const SessionTokens = z.object({
  access_token: z.string(),
  refresh_token: z.string(),
  expires_in: z.number().int(),
});
export type SessionTokens = z.output<typeof SessionTokens>;

/** A signed-in phone: the session and the account. `device` is the remembered-device token of a Windows sign-in. */
export const SignInCompleted = z.object({
  session: SessionTokens,
  account_id: z.string(),
  device: z.object({ device_token: z.string(), expires_at: z.string() }).optional(),
});
export type SignInCompleted = z.output<typeof SignInCompleted>;

export const AdmissionResult = z.object({
  state: open(ADMISSION_STATES),
  member: z.object({ id: z.string(), branch_id: z.string(), active: z.boolean() }).optional(),
  branch_whatsapp_url: z.string().nullable(),
});
export type AdmissionResult = z.output<typeof AdmissionResult>;

/** A desk sign-in was opened. The pickup token is shown once: only its digest is stored. */
export const DeskSignInOpened = z.object({
  reference: z.string(),
  pickup_token: z.string(),
  expires_at: z.string(),
});
export type DeskSignInOpened = z.output<typeof DeskSignInOpened>;

/** The state of a desk sign-in. `approved` carries the session exactly once; any later poll reads `claimed`. */
export const DeskSignInStatus = z.object({
  state: open(['open', 'approved', 'declined', 'withdrawn', 'expired', 'claimed']),
  session: SessionTokens.optional(),
  account_id: z.string().optional(),
  device: z.object({ device_token: z.string(), expires_at: z.string() }).optional(),
});
export type DeskSignInStatus = z.output<typeof DeskSignInStatus>;

export const DeskRequestWithdrawn = z.object({ state: open(['withdrawn']) });
export type DeskRequestWithdrawn = z.output<typeof DeskRequestWithdrawn>;

/** One waiting request as the receptionist or manager sees it. `member` is the branch's registered member for the
 *  phone, or null when the phone names none; `staff` is the organization's staff member recorded with the phone
 *  (active or invited, with a live grant in the branch), or null (D203). The reference the person reads out is never
 *  listed: the staff member types it. */
export const DeskRequestItem = z.object({
  id: z.string(),
  phone_e164: z.string(),
  requested_at: z.string(),
  member: z.object({ id: z.string(), display_name: z.string() }).nullable(),
  staff: z.object({ id: z.string(), display_name: z.string() }).nullable(),
  version: z.number().int(),
  /** Every listed request is a request to sign in at the desk; `client` is the app that asked. */
  kind: open(['sign_in']),
  client: open(['android', 'windows']),
});
export type DeskRequestItem = z.output<typeof DeskRequestItem>;

export const DeskRequestList = z.object({ items: z.array(DeskRequestItem) });
export type DeskRequestList = z.output<typeof DeskRequestList>;

export const DeskDecision = z.object({
  state: open(['approved', 'declined']),
  member_id: z.string().nullable().optional(),
  staff_id: z.string().nullable().optional(),
});
export type DeskDecision = z.output<typeof DeskDecision>;

export const Notification = z.object({
  id: z.string(),
  kind: open(NOTIFICATION_KINDS),
  title: z.string(),
  body: z.string(),
  target: z.object({ kind: z.string(), id: z.string() }),
  created_at: z.string(),
  read_at: z.string().nullable(),
});
export type Notification = z.output<typeof Notification>;

/** What a manager's session revoke ended: app sessions and remembered desktop devices. */
export const SessionsRevoked = z.object({ revoked_sessions: z.number().int(), revoked_devices: z.number().int() });
export type SessionsRevoked = z.output<typeof SessionsRevoked>;

/** A started account recovery: awaiting the person's next sign-in with the new number, or completed (no account). */
export const RecoveryStarted = z.object({
  recovery_id: z.string(),
  state: open(['awaiting_verification', 'completed']),
  revoked_sessions: z.number().int(),
  revoked_devices: z.number().int(),
});
export type RecoveryStarted = z.output<typeof RecoveryStarted>;

export const NotificationRead =z.object({ id: z.string(), read_at: z.string() });
export type NotificationRead = z.output<typeof NotificationRead>;
