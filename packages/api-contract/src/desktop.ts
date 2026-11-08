import { z } from 'zod';

// Desktop sign-in (plan 23, D250/D251). Bodies are strict, as everywhere in the contract. The device token is an opaque
// string here: the server judges it by its digest, and a token it does not know (even a malformed one) is
// DESKTOP_DEVICE_UNKNOWN, never a validation error, so a client has one path for "this PC is not remembered".

const LOCALE = z.enum(['he', 'en']);
const CODE = z.string().regex(/^\d{6}$/, 'Must be a six-digit code.');
const DEVICE_TOKEN = z.string().min(1).max(200);
const GUID = z.guid();

export const DesktopQuickStartBody = z.strictObject({ device_token: DEVICE_TOKEN, locale: LOCALE });
export type DesktopQuickStartBody = z.output<typeof DesktopQuickStartBody>;

export const DesktopQuickSessionBody = z.strictObject({
  device_token: DEVICE_TOKEN,
  challenge_id: GUID,
  code: CODE,
});
export type DesktopQuickSessionBody = z.output<typeof DesktopQuickSessionBody>;

const PIN = z.string().regex(/^\d{4}$/, 'Must be four digits.');

/** The Windows PIN: exactly four digits. A set PIN is refused if it is too simple (PIN_TOO_SIMPLE). */
export const PinBody = z.strictObject({ pin: PIN });
export type PinBody = z.output<typeof PinBody>;

/** Change the PIN with the current one (D391); a wrong current PIN counts toward the same five-try lock. */
export const PinChangeBody = z.strictObject({ current_pin: PIN, pin: PIN });
export type PinChangeBody = z.output<typeof PinChangeBody>;

export const PinSessionBody = z.strictObject({ device_token: DEVICE_TOKEN, pin: PIN });
export type PinSessionBody = z.output<typeof PinSessionBody>;

export const DesktopRevokeBody = z.strictObject({ device_token: DEVICE_TOKEN });
export type DesktopRevokeBody = z.output<typeof DesktopRevokeBody>;

export const DesktopChallengeIssued = z.object({
  challenge_id: z.string(),
  resend_after: z.string(),
});
export type DesktopChallengeIssued = z.output<typeof DesktopChallengeIssued>;

export const DesktopQuickSession = z.object({
  access_token: z.string(),
  refresh_token: z.string(),
  /** Unix seconds, as Supabase reports it. */
  expires_at: z.number().int(),
  device_token: z.string(),
  device_expires_at: z.string(),
});
export type DesktopQuickSession = z.output<typeof DesktopQuickSession>;

export const DesktopRevoked = z.object({ revoked: z.boolean() });
export type DesktopRevoked = z.output<typeof DesktopRevoked>;
