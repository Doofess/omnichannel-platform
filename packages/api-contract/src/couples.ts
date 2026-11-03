import { z } from 'zod';
import { CouplePartner, Member } from './members.js';

// Couple link and unlink (plan 15, Task 3; D224-D227). Request schemas are strict, responses tolerant (see envelope.ts).

/** A pair of members linked by staff. `member_a` is the smaller id, whatever order the request named them in. */
export const Couple = z.object({
  id: z.string(),
  member_a: CouplePartner,
  member_b: CouplePartner,
  linked_at: z.string(),
  unlinked_at: z.string().nullable(),
  version: z.number().int(),
});
export type Couple = z.output<typeof Couple>;

/**
 * A consultant or a manager-family member links two members who share the same current trainer (D315, D323); versions
 * follow `member_ids`.
 */
export const LinkCoupleBody = z.strictObject({
  member_ids: z.tuple([z.guid(), z.guid()]),
  expected_member_versions: z.tuple([z.number().int().min(1), z.number().int().min(1)]),
});
export type LinkCoupleBody = z.output<typeof LinkCoupleBody>;

/**
 * A consultant or a manager asks to link two members who share the same current trainer (plan 21, ruling 7). Nothing is
 * linked until both members confirm.
 */
export const CreateCoupleRequestBody = z.strictObject({
  member_ids: z.tuple([z.guid(), z.guid()]),
});
export type CreateCoupleRequestBody = z.output<typeof CreateCoupleRequestBody>;

/** A consultant or a manager withdraws an open request. */
export const WithdrawCoupleRequestBody = z.strictObject({ expected_version: z.number().int().min(1) });
export type WithdrawCoupleRequestBody = z.output<typeof WithdrawCoupleRequestBody>;

/** What a member's answer to a link request can be. */
export const CoupleRequestAnswer = z.enum(['confirm', 'decline']);

/** A receptionist or a manager records a member's answer given at the desk (D201). */
export const DeskAnswerCoupleRequestBody = z.strictObject({
  member_id: z.guid(),
  answer: CoupleRequestAnswer,
});
export type DeskAnswerCoupleRequestBody = z.output<typeof DeskAnswerCoupleRequestBody>;

/** Unlinking needs a reason and the couple's version; it is refused while future couples sessions are booked. */
export const UnlinkCoupleBody = z.strictObject({
  reason: z.string().trim().min(1).max(500),
  expected_version: z.number().int().min(1),
});
export type UnlinkCoupleBody = z.output<typeof UnlinkCoupleBody>;

/** The couple and both Member cards, in the order the request named them (unlink: ascending member id). */
export const CoupleResult = z.object({ couple: Couple, members: z.tuple([Member, Member]) });
export type CoupleResult = z.output<typeof CoupleResult>;

/** One side of a link request: the member, and their answer once given (`via` says where: the app, or the desk). */
export const CoupleRequestParty = z.object({
  member_id: z.string(),
  display_name: z.string(),
  answer: z.string().nullable(),
  via: z.string().nullable(),
});
export type CoupleRequestParty = z.output<typeof CoupleRequestParty>;

/**
 * A couple link request as staff read it (plan 21). `member_a` is the smaller member id. `state` is open, linked, declined,
 * withdrawn or expired; an open request whose `expires_at` has passed counts as expired (ruling 8). `couple_id` is set once linked.
 */
export const CoupleRequest = z.object({
  id: z.string(),
  state: z.string(),
  member_a: CoupleRequestParty,
  member_b: CoupleRequestParty,
  requested_by_staff_id: z.string(),
  requested_at: z.string(),
  expires_at: z.string(),
  couple_id: z.string().nullable(),
  version: z.number().int(),
});
export type CoupleRequest = z.output<typeof CoupleRequest>;

/** What a member sees of a request waiting for their answer: the partner's name and the last day to answer. */
export const MemberCoupleRequest = z.object({ id: z.string(), partner_name: z.string(), expires_at: z.string() });
export type MemberCoupleRequest = z.output<typeof MemberCoupleRequest>;

/** The outcome of a member's confirm or decline: `linked` (with `couple_id`) after the second confirmation, `declined`, or still `open`. */
export const CoupleRequestAnswered = z.object({
  id: z.string(),
  state: z.string(),
  couple_id: z.string().nullable(),
});
export type CoupleRequestAnswered = z.output<typeof CoupleRequestAnswered>;
