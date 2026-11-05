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
] as const;
export type ImportIssueCode = (typeof IMPORT_ISSUE_CODES)[number];

/** The code the manager matches against the report: the first and last four hex characters of the digest, lower case. */
export function importShortCode(hex: string): string {
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error('importShortCode needs a 64-character hex digest');
  return `${hex.slice(0, 4)}-${hex.slice(-4)}`.toLowerCase();
}
