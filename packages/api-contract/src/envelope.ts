import { z } from 'zod';

export type { ErrorCode as ProblemCode } from '@omni/booking-domain';

// Responses are forward compatible: an installed store app is older than the API (D119), so an additive server
// change (a new key, a new value of an open enum) must not break it. `z.object` ignores keys it does not know.
// Request schemas are the opposite and stay strict (see requests.ts).

/** Success envelope (section 5.1): `{data, operation_id?, request_id}`. */
export const Ok = <S extends z.ZodType>(data: S) =>
  z.object({ data, operation_id: z.string().optional(), request_id: z.string() });
export type Ok<T> = { data: T; operation_id?: string | undefined; request_id: string };

export const Page = z.object({
  next_cursor: z.string().nullable(),
  has_more: z.boolean(),
  as_of: z.string(),
  /** Inbox only: where the next `since` poll starts. */
  next_since: z.string().optional(),
});
export type Page = z.output<typeof Page>;

/** List envelope (section 5.1): `{data: [...], page, request_id}`. */
export const OkList = <S extends z.ZodType>(item: S) =>
  z.object({ data: z.array(item), page: Page, request_id: z.string() });
export type OkList<T> = { data: T[]; page: Page; request_id: string };

export const FieldError = z.object({ field: z.string(), message: z.string() });
export type FieldError = z.output<typeof FieldError>;

/**
 * Problem body (application/problem+json). `code` is a string: a code added later must still parse on an old app, which
 * treats an unknown one as a generic failure. Other keys (`conflicts`, `overlap_confirmation`, ...) pass through.
 */
export const Problem = z.looseObject({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  code: z.string(),
  detail: z.string(),
  request_id: z.string(),
  operation_id: z.string().optional(),
  retry_after_seconds: z.number().optional(),
  current_version: z.number().optional(),
  field_errors: z.array(FieldError).optional(),
  conflicts: z.array(z.looseObject({})).optional(),
  overlap_confirmation: z.string().optional(),
  /** SLOT_UNAVAILABLE on a tour: the giver's first free 5-minute start that day inside branch hours, or null. */
  details: z.looseObject({ next_free_starts_at: z.string().nullable().optional() }).optional(),
  /** CONSULTANT_CONFIRMATION_REQUIRED: the member's assigned consultant. */
  assigned_consultant: z.object({ staff_id: z.string(), display_name: z.string() }).optional(),
  /** CLIENT_MOVE_CONFIRMATION_REQUIRED (D500): the live client whose card would be hidden; `name` is in the actor's language. */
  client: z.object({ member_id: z.string(), name: z.string(), workouts_left: z.number().int() }).optional(),
});
export type Problem = z.output<typeof Problem>;
