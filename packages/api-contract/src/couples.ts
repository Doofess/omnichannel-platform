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

/** Unlinking needs a reason and the couple's version; it is refused while future couples sessions are booked. */
export const UnlinkCoupleBody = z.strictObject({
  reason: z.string().trim().min(1).max(500),
  expected_version: z.number().int().min(1),
});
export type UnlinkCoupleBody = z.output<typeof UnlinkCoupleBody>;

/** The couple and both Member cards, in the order the request named them (unlink: ascending member id, a hidden card left out). */
export const CoupleResult = z.object({ couple: Couple, members: z.array(Member).min(1).max(2) });
export type CoupleResult = z.output<typeof CoupleResult>;
