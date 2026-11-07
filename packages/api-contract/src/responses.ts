import { z } from 'zod';
import { STAFF_ROLES } from '@omni/booking-domain';

// Values the server may extend are open: the known ones are listed for the client's switch statements, and any other
// string still parses (an old app shows a generic row or hides the feature instead of failing the whole response).
const open = <const T extends readonly [string, ...string[]]>(known: T) => z.union([z.enum(known), z.string()]);

export const SIGNUP_METHODS = ['google', 'email_password', 'apple'] as const;
export { STAFF_ROLES };
export const ADMISSION_STATES = ['admitted', 'pending', 'revoked'] as const;
export const NOTIFICATION_KINDS = ['appointment'] as const;

const FORM_OF_ADDRESS = z.enum(['masculine', 'feminine', 'prefer_not_to_say']);

export const AuthConfiguration = z.object({
  signup_methods: z.array(open(SIGNUP_METHODS)),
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
  staff_roles: z.array(open(STAFF_ROLES)),
  // Present exactly when staff_roles is not empty; optional so an older server still parses.
  staff_id: z.string().optional(),
  staff_display_name: z.string().optional(),
  // The permissions of each live grant role in this branch (plan 30); absent from an older server.
  role_permissions: z.array(z.object({ role: z.string(), permissions: z.array(z.string()) })).optional(),
});
export type MeBranch = z.output<typeof MeBranch>;

/** The caller's open desk verification request (D201). `state` is absent from an older server: it reads as open. */
export const MeDeskOpen = z.object({
  state: z.literal('open').default('open'),
  branch_id: z.string(),
  phone_e164: z.string(),
  requested_at: z.string(),
  /** Six characters the member's screen and the staff row both show; staff match them before approving. */
  reference: z.string(),
});
/** The caller's latest request was declined at the desk within the last 24 hours and none is open. */
export const MeDeskDeclined = z.object({
  state: z.literal('declined'),
  decided_at: z.string(),
});
/** The caller's latest request stayed open past its 24 hours: it expired, and the member may send a new one. */
export const MeDeskExpired = z.object({
  state: z.literal('expired'),
  requested_at: z.string(),
});
export const MeDeskVerification = z.union([MeDeskDeclined, MeDeskExpired, MeDeskOpen]);
export type MeDeskVerification = z.output<typeof MeDeskVerification>;

export const Me = z.object({
  account_id: z.string(),
  account_version: z.number().int(),
  language: z.enum(['he', 'en']),
  form_of_address: FORM_OF_ADDRESS.optional(),
  profile_completion_required: z.boolean(),
  phone_verification_required: z.boolean(),
  /** The number the account verified, or null. The API holds it; the app reads it from here. Absent (an older
   *  server, e.g. after a rollback) reads as null. */
  verified_phone_e164: z.string().nullable().default(null),
  /** The open, just declined or expired desk request while the account has no verified phone. Absent reads as null. */
  desk_verification: MeDeskVerification.nullable().default(null),
  branches: z.array(MeBranch),
  capabilities: z.array(z.string()),
  passkey_enrollment_available: z.boolean(),
  /** Whether a Windows PIN is set for the account. Absent (an older server) reads as not set. */
  pin_set: z.boolean().optional(),
});
export type Me = z.output<typeof Me>;

export const Preferences = z.object({
  language: z.enum(['he', 'en']),
  form_of_address: FORM_OF_ADDRESS.optional(),
  version: z.number().int(),
  updated_at: z.string(),
});
export type Preferences = z.output<typeof Preferences>;

export const PhoneChallengeIssued = z.object({
  challenge_id: z.string(),
  expires_at: z.string(),
  resend_after: z.string(),
});
export type PhoneChallengeIssued = z.output<typeof PhoneChallengeIssued>;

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

export const PhoneVerified = z.object({
  verified: z.literal(true),
  next: open(['admission']),
  session: SessionTokens.optional(),
});
export type PhoneVerified = z.output<typeof PhoneVerified>;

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

export const DeskRequestOpened = z.object({ state: open(['open']), requested_at: z.string(), reference: z.string() });
export type DeskRequestOpened = z.output<typeof DeskRequestOpened>;

export const DeskRequestWithdrawn = z.object({ state: open(['withdrawn']) });
export type DeskRequestWithdrawn = z.output<typeof DeskRequestWithdrawn>;

/** One waiting request as the receptionist or manager sees it. `member` is the branch's registered member for the
 *  phone, or null when the phone names none; `staff` is the organization's staff member recorded with the phone
 *  (active, with a live grant in the branch, not linked to another account), or null (D203). */
export const DeskRequestItem = z.object({
  id: z.string(),
  phone_e164: z.string(),
  requested_at: z.string(),
  reference: z.string(),
  member: z.object({ id: z.string(), display_name: z.string() }).nullable(),
  staff: z.object({ id: z.string(), display_name: z.string() }).nullable(),
  version: z.number().int(),
  /** `sign_in` for a request to sign in at the desk; `client` is the app that asked (null for a phone-attach request). */
  kind: open(['attach', 'sign_in']).optional(),
  client: open(['android', 'windows']).nullable().optional(),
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
