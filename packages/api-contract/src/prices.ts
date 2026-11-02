import { z } from 'zod';

// The branch package price list (plan 31, Task 4; D294, D310). Request schemas are strict, responses tolerant.

const REASON = z.string().trim().min(1).max(500);

/** The kinds a price list entry can have; counselling is never in the list. */
export const PRICE_KINDS = ['personal', 'couples'] as const;
/** The package sizes the list offers. */
export const PRICE_SIZES = [1, 6, 12, 24, 48] as const;

/** A kind in a request body; a named component, so generated clients get a specific type name. */
export const PriceKindInput = z.enum(PRICE_KINDS);

/** One live entry of the list. `version` is what a change or retirement sends as `expected_version`. */
export const PriceEntry = z.object({
  price_id: z.string(),
  kind: z.union([z.enum(PRICE_KINDS), z.string()]),
  size: z.number().int(),
  level: z.number().int(),
  price_minor: z.number().int(),
  version: z.number().int(),
});
export type PriceEntry = z.output<typeof PriceEntry>;

/** `GET /branches/{branch_id}/price-list`: the live entries by kind, size, level. */
export const PriceList = z.object({ prices: z.array(PriceEntry) });
export type PriceList = z.output<typeof PriceList>;

/** Add an entry (price_list.edit, the chain admin). The kind, size and level must not be live in the list already. */
export const CreatePriceBody = z.strictObject({
  kind: PriceKindInput,
  size: z.union([z.literal(1), z.literal(6), z.literal(12), z.literal(24), z.literal(48)]),
  level: z.number().int().min(1).max(9),
  price_minor: z.number().int().min(1).max(100_000_000),
  reason: REASON,
});
export type CreatePriceBody = z.output<typeof CreatePriceBody>;

/** Change an entry's price. Sales already made keep the price they sold for. */
export const UpdatePriceBody = z.strictObject({
  price_minor: z.number().int().min(1).max(100_000_000),
  reason: REASON,
  expected_version: z.number().int().min(1),
});
export type UpdatePriceBody = z.output<typeof UpdatePriceBody>;

/** Take an entry off the list. It never returns; a new entry takes its place. */
export const RetirePriceBody = z.strictObject({
  reason: REASON,
  expected_version: z.number().int().min(1),
});
export type RetirePriceBody = z.output<typeof RetirePriceBody>;
