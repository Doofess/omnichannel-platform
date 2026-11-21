import { z } from 'zod';

// The member importer's issue vocabulary, shared by the importer (which writes issues into staging) and the API's
// import-batch projection (which lets only these names through). An issue names a field and a code, never a value.

export const IMPORT_ISSUE_FIELDS = [
  'external_member_key',
  'display_name',
  'phone_e164',
  'remaining_workouts',
  'expires_on',
  'trainer_external_key',
  'mapped_trainer_staff_id',
  'active',
  'membership_expires_on',
  'consultant_external_key',
  'partner_external_key',
  'packages',
  'kind',
  'size',
  'level',
  'sold_on',
  'partner_remaining',
  'price_per_workout_minor',
  'gender',
  'birth_date',
  'email',
] as const;
export type ImportIssueField = (typeof IMPORT_ISSUE_FIELDS)[number];

export const IMPORT_ISSUE_CODES = [
  'duplicate',
  'missing',
  'foreign',
  'invalid',
  'malformed',
  'negative',
  'zero_credit',
  'collision',
  'not_listed',
  'mismatch',
  'cascade',
  'staff_phone',
] as const;
export type ImportIssueCode = (typeof IMPORT_ISSUE_CODES)[number];

/** The code the manager matches against the report: the first and last four hex characters of the digest, lower case. */
export function importShortCode(hex: string): string {
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error('importShortCode needs a 64-character hex digest');
  return `${hex.slice(0, 4)}-${hex.slice(-4)}`.toLowerCase();
}

// The batch review wire shapes (spec §3). A batch is projected without names, phones or the organization: rows are
// named by row number only, and an issue by its field and code.

export const ImportIssueEntry = z.object({
  field: z.enum(IMPORT_ISSUE_FIELDS).or(z.literal('unknown')),
  code: z.enum(IMPORT_ISSUE_CODES).or(z.literal('unknown')),
});
export type ImportIssueEntry = z.output<typeof ImportIssueEntry>;

export const ImportBatch = z.object({
  id: z.string(),
  state: z.string(),
  validated_digest: z.string().nullable(),
  row_counts: z.object({ valid: z.number().int(), error: z.number().int(), pending: z.number().int() }),
  issues_sample: z.array(z.object({ row_number: z.number().int(), issues: z.array(ImportIssueEntry) })),
  approved_digest: z.string().optional(),
  approved_at: z.string().optional(),
  approved_by_staff_id: z.string().optional(),
  version: z.number().int(),
});
export type ImportBatch = z.output<typeof ImportBatch>;

export const ImportBatchList = z.object({ batches: z.array(ImportBatch) });
export type ImportBatchList = z.output<typeof ImportBatchList>;

/** `GET /branches/{branch_id}/import-batches`: only validated batches are listed. */
export const ImportBatchListQuery = z.strictObject({ state: z.enum(['validated']).default('validated') });
export type ImportBatchListQuery = z.input<typeof ImportBatchListQuery>;

export const ImportApprovalBody = z.strictObject({
  approved_digest: z.string().regex(/^[0-9a-f]{64}$/i),
  expected_version: z.number().int().min(1),
});
export type ImportApprovalBody = z.output<typeof ImportApprovalBody>;
