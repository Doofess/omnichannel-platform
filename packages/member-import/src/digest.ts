import { createHash } from 'node:crypto';
import type { IncludedMember, IncludedPackage, PriceEntry, StaffMappings } from './validate.js';

export interface DigestInput {
  templateVersion: number;
  sourceChecksum: string;
  cutover: string;
  staffMappings: StaffMappings;
  priceSnapshot: PriceEntry[];
  members: IncludedMember[];
  packages: Omit<IncludedPackage, 'priceId'>[];
  excluded: { sheet: 'members' | 'packages'; rowNumber: number; codes: string[] }[];
}

/**
 * JSON with sorted keys and no whitespace. It refuses what it cannot pin to one text: non-integer or unsafe
 * numbers, undefined, bigint, Date and any object that is not a plain object or array.
 */
export function canonicalJson(value: unknown): string {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'string':
    case 'boolean':
      return JSON.stringify(value);
    case 'number':
      if (!Number.isSafeInteger(value)) throw new Error('canonicalJson: only safe integers are allowed');
      return String(value);
    case 'object': {
      if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v)).join(',')}]`;
      const proto: unknown = Object.getPrototypeOf(value);
      if (proto !== Object.prototype && proto !== null) throw new Error('canonicalJson: only plain objects are allowed');
      const record = value as Record<string, unknown>;
      const keys = Object.keys(record).sort();
      return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(record[k])}`).join(',')}}`;
    }
    default:
      throw new Error(`canonicalJson: ${typeof value} is not allowed`);
  }
}

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * SHA-256 over the canonical JSON of the whole input, after ordering what has no meaningful order: members and
 * packages by row number, excluded rows by sheet and row number, each row's codes, and the price snapshot by id.
 * Validate and apply both call this with the same staging read-back (plan item 20).
 */
export function computeDigest(input: DigestInput): Buffer {
  const sorted = {
    templateVersion: input.templateVersion,
    sourceChecksum: input.sourceChecksum,
    cutover: input.cutover,
    staffMappings: input.staffMappings,
    priceSnapshot: [...input.priceSnapshot].sort((a, b) => byText(a.id, b.id)),
    members: [...input.members].sort((a, b) => a.rowNumber - b.rowNumber),
    packages: [...input.packages].sort((a, b) => a.rowNumber - b.rowNumber),
    excluded: input.excluded
      .map((e) => ({ ...e, codes: [...e.codes].sort(byText) }))
      .sort((a, b) => byText(a.sheet, b.sheet) || a.rowNumber - b.rowNumber),
  };
  return createHash('sha256').update(canonicalJson(sorted)).digest();
}
