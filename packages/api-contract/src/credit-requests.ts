import { z } from 'zod';
import { FreeWorkoutKind } from './members.js';

// Credit requests (plan 32, Task 4; D291, D303, D311-D314). A requester asks a decider for a free workout, or for the
// return of a workout whose cancellation kept the credit (the no-charge cancel, filed with the cancel itself). Responses
// are tolerant: a kind or state the client does not know is a plain string. Requests are strict.

const open = <const T extends readonly [string, ...string[]]>(known: T) => z.union([z.enum(known), z.string()]);

const LOCAL_DATE = z.iso.date({ error: 'Must be a date as YYYY-MM-DD.' });
const REASON = z.string().trim().min(1).max(500);
const NOTE = z.string().trim().max(500);
const EXPECTED_VERSION = z.number().int().min(1);

export const CREDIT_REQUEST_KINDS = ['free_workout', 'no_charge_cancel'] as const;
export const CREDIT_REQUEST_STATES = ['open', 'approved', 'rejected', 'withdrawn'] as const;

/** A requester (trainer, consultant or receptionist) asks for a free workout for the member (credits.request_free_workout). */
export const FreeWorkoutRequestBody = z.strictObject({ kind: FreeWorkoutKind, reason: REASON });
export type FreeWorkoutRequestBody = z.output<typeof FreeWorkoutRequestBody>;

/** `GET /branches/{branch_id}/credit-requests`: the state to list (default open). */
export const CreditRequestListQuery = z.strictObject({ state: z.enum(CREDIT_REQUEST_STATES).optional() });
export type CreditRequestListQuery = z.output<typeof CreditRequestListQuery>;

/** A decider approves. `expires_on` is for a free workout only (D309); a no-charge request takes none. */
export const ApproveCreditRequestBody = z.strictObject({
  note: NOTE.optional(),
  expected_version: EXPECTED_VERSION,
  expires_on: LOCAL_DATE.optional(),
});
export type ApproveCreditRequestBody = z.output<typeof ApproveCreditRequestBody>;

export const RejectCreditRequestBody = z.strictObject({ note: NOTE.optional(), expected_version: EXPECTED_VERSION });
export type RejectCreditRequestBody = z.output<typeof RejectCreditRequestBody>;

export const WithdrawCreditRequestBody = z.strictObject({ expected_version: EXPECTED_VERSION });
export type WithdrawCreditRequestBody = z.output<typeof WithdrawCreditRequestBody>;

export const CreditRequestMember = z.object({ member_id: z.string(), display_name: z.string() });
export type CreditRequestMember = z.output<typeof CreditRequestMember>;

export const CreditRequestStaff = z.object({ staff_id: z.string(), display_name: z.string() });
export type CreditRequestStaff = z.output<typeof CreditRequestStaff>;

/** The cancelled workout a no-charge request concerns. */
export const CreditRequestAppointment = z.object({ id: z.string(), starts_at: z.string(), kind: z.string() });
export type CreditRequestAppointment = z.output<typeof CreditRequestAppointment>;

export const CreditRequest = z.object({
  id: z.string(),
  kind: open(CREDIT_REQUEST_KINDS),
  state: open(CREDIT_REQUEST_STATES),
  /** The member the request is for (for a couples request, the partner it was filed under). */
  member: CreditRequestMember,
  /** The other member of a couples request; null otherwise. */
  partner: CreditRequestMember.nullable(),
  /** A free workout's kind; null for a no-charge cancel. */
  workout_kind: z.string().nullable(),
  /** A no-charge cancel's appointment; null for a free workout. */
  appointment: CreditRequestAppointment.nullable(),
  reason: z.string(),
  requested_by: CreditRequestStaff,
  /** The acting role the request was filed in. */
  requested_role: z.string(),
  decided_by: CreditRequestStaff.nullable(),
  decision_note: z.string().nullable(),
  created_at: z.string(),
  decided_at: z.string().nullable(),
  /** The free-workout sale an approval granted through; null otherwise. */
  sale_id: z.string().nullable(),
  version: z.number().int(),
});
export type CreditRequest = z.output<typeof CreditRequest>;

/** Newest first, at most 100. */
export const CreditRequestList = z.object({ requests: z.array(CreditRequest) });
export type CreditRequestList = z.output<typeof CreditRequestList>;
