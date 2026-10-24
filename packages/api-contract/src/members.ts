import { z } from 'zod';
import { PHONE_E164 } from './requests.js';
import { OkList } from './envelope.js';

// Member administration (plan 14). Request schemas are strict, responses tolerant (see envelope.ts).

const open = <const T extends readonly [string, ...string[]]>(known: T) => z.union([z.enum(known), z.string()]);

export const MEMBER_ADMISSION_STATES = ['registered', 'revoked'] as const;
const FORM_OF_ADDRESS = z.enum(['masculine', 'feminine', 'prefer_not_to_say']);

export const MemberCredit = z.object({
  available: z.number().int(),
  expired_unused: z.number().int(),
  override_consumptions: z.number().int(),
});
export type MemberCredit = z.output<typeof MemberCredit>;

/**
 * A member as the actor may see them. `credit` is null for a receptionist and for a trainer who is not the member's
 * current trainer (D133). `bookable` is the active switch and the membership expiry on the request's local date
 * (D213, D221); `membership_current` is the expiry alone.
 */
export const Member = z.object({
  id: z.string(),
  branch_id: z.string(),
  display_name: z.string(),
  form_of_address: z.string().nullable(),
  phone_e164: z.string(),
  active: z.boolean(),
  membership_expires_on: z.string().nullable(),
  membership_current: z.boolean(),
  bookable: z.boolean(),
  admission_state: open(MEMBER_ADMISSION_STATES),
  assigned_trainer: z.object({ staff_id: z.string(), display_name: z.string() }).nullable(),
  credit: MemberCredit.nullable(),
  version: z.number().int(),
});
export type Member = z.output<typeof Member>;

export const MemberList = OkList(Member);
export type MemberList = z.output<typeof MemberList>;

/** The phone is checked by hand first (a malformed number is PHONE_INVALID); a new member starts inactive (D220). */
export const RegisterMemberBody = z.strictObject({
  display_name: z.string().trim().min(1).max(120),
  phone_e164: z.string().regex(PHONE_E164, 'Must be an E.164 number.'),
  form_of_address: FORM_OF_ADDRESS.optional(),
});
export type RegisterMemberBody = z.output<typeof RegisterMemberBody>;

/** Member list query string; every value is text on the wire. `limit` (1-100) and `cursor` are checked by the API. */
export const MemberListQuery = z.strictObject({
  search: z.string().optional(),
  phone_e164: z.string().regex(PHONE_E164, 'Must be an E.164 number.').optional(),
  assigned_trainer_id: z.guid().optional(),
  active: z.enum(['true', 'false'], { error: 'Must be true or false.' }).optional(),
  cursor: z.string().optional(),
  limit: z.string().regex(/^[0-9]{1,4}$/, 'Must be an integer.').optional(),
});
export type MemberListQuery = z.output<typeof MemberListQuery>;
