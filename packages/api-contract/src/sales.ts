import { z } from 'zod';

// Purchase history and monthly branch totals (plan 31, Task 6; D295). Responses are tolerant: a kind or source the
// client does not know is a plain string. The NIS fields (`price_minor`, `total_minor`) are left out of a trainer's
// reply entirely (history.read_amounts), never sent as null.

const open = <const T extends readonly [string, ...string[]]>(known: T) => z.union([z.enum(known), z.string()]);

export const PURCHASE_SOURCES = ['sale', 'import', 'free_workout'] as const;
export const PURCHASE_KINDS = ['personal', 'couples'] as const;

/** The staff member who sold or gave it; the whole object is null for an import. */
export const PurchaseSeller = z.object({ staff_id: z.string(), display_name: z.string() });
export type PurchaseSeller = z.output<typeof PurchaseSeller>;

/** The other member of a couples purchase; null for a personal one. */
export const PurchasePartner = z.object({ member_id: z.string(), display_name: z.string() });
export type PurchasePartner = z.output<typeof PurchasePartner>;

/** One sale, import or free workout of the member. A couples sale lists under both partners. */
export const PurchaseRow = z.object({
  sale_id: z.string(),
  source: open(PURCHASE_SOURCES),
  kind: open(PURCHASE_KINDS),
  /** The workouts each credited member received. */
  size: z.number().int(),
  /** Null for a free workout. */
  level: z.number().int().nullable(),
  /** Integer agorot; absent without history.read_amounts. */
  price_minor: z.number().int().optional(),
  /** The Asia/Jerusalem local date, YYYY-MM-DD. */
  sold_on: z.string(),
  sold_by: PurchaseSeller.nullable(),
  reason: z.string().nullable(),
  partner: PurchasePartner.nullable(),
});
export type PurchaseRow = z.output<typeof PurchaseRow>;

/** Packages, workouts and (with history.read_amounts) NIS of one kind; counts sales and imports, not free workouts. */
export const PurchaseKindTotals = z.object({
  packages: z.number().int(),
  workouts: z.number().int(),
  total_minor: z.number().int().optional(),
});
export type PurchaseKindTotals = z.output<typeof PurchaseKindTotals>;

/** Free workouts given, by kind. */
export const FreeWorkoutTotals = z.object({ personal: z.number().int(), couples: z.number().int() });
export type FreeWorkoutTotals = z.output<typeof FreeWorkoutTotals>;

export const PurchaseTotals = z.object({
  personal: PurchaseKindTotals,
  couples: PurchaseKindTotals,
  free_workouts: FreeWorkoutTotals,
});
export type PurchaseTotals = z.output<typeof PurchaseTotals>;

/** `GET /branches/{branch_id}/members/{id}/purchases`: newest first, unpaginated. */
export const PurchaseHistory = z.object({ sales: z.array(PurchaseRow), totals: PurchaseTotals });
export type PurchaseHistory = z.output<typeof PurchaseHistory>;

/**
 * Query of the monthly totals (S10, D518): each of `from` and `to` is a day `YYYY-MM-DD` or a month `YYYY-MM`. A month as
 * `from` means its first day and a month as `to` its last day. `to` is not before `from`; the range touches at most 24
 * calendar months (the API checks both).
 */
// Years 1900-2099: a year the date type rejects (0000) must answer 400, not a database error.
const DAY_OR_MONTH = /^(19|20)\d{2}-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?$/;
const DAY_OR_MONTH_MESSAGE = 'Must be a day, YYYY-MM-DD, or a month, YYYY-MM.';
/**
 * A day such as 2026-02-30 matches the pattern but is no calendar day: the date round trip refuses it. A value the pattern
 * already refused passes here, so it gets one issue and not two. The published schema carries the pattern only.
 */
const isRealDayOrMonth = (value: string): boolean => {
  if (!DAY_OR_MONTH.test(value) || value.length === 7) return true;
  const [y, m, d] = value.split('-').map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
};
const dayOrMonth = z.string().regex(DAY_OR_MONTH, DAY_OR_MONTH_MESSAGE).refine(isRealDayOrMonth, DAY_OR_MONTH_MESSAGE);
export const MonthlyQuery = z.strictObject({ from: dayOrMonth, to: dayOrMonth });
export type MonthlyQuery = z.output<typeof MonthlyQuery>;

/** Sold packages and NIS of one kind in one month; a couples sale counts once. */
export const MonthKindTotals = z.object({ packages: z.number().int(), total_minor: z.number().int() });
export type MonthKindTotals = z.output<typeof MonthKindTotals>;

export const MonthTotals = z.object({
  /** `YYYY-MM`. */
  month: z.string(),
  personal: MonthKindTotals,
  couples: MonthKindTotals,
  free_workouts: FreeWorkoutTotals,
});
export type MonthTotals = z.output<typeof MonthTotals>;

/** `GET /branches/{branch_id}/reports/monthly`: every month from `from` to `to`, months without sales included. */
export const MonthlyReport = z.object({ months: z.array(MonthTotals) });
export type MonthlyReport = z.output<typeof MonthlyReport>;
