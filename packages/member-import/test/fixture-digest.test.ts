import { describe, expect, it } from 'vitest';
import { computeDigest } from '../src/digest.js';
import { readWorkbook } from '../src/reader.js';
import { validateWorkbook } from '../src/validate.js';
import { ctx, member, pkg } from './support/raw.js';
import { buildWorkbook } from './support/workbook.js';

// The digest follows IncludedMember, which gained the four name parts in template version 4 (D544), so the pinned value
// changed with it; no batch has ever been approved, so no stored approval is affected.
describe('the validation digest of the version 4 fixture', () => {
  it('is_the_value_recorded_for_template_version_4', async () => {
    const raw = await readWorkbook(
      await buildWorkbook([member(), member({ client_id: '01235', phone: '0500000002', gender: 'נקבה' })], [pkg()], { version: 4 }),
    );
    const v = validateWorkbook(raw, ctx());
    const digest = computeDigest({
      templateVersion: raw.templateVersion,
      sourceChecksum: 'fixture',
      cutover: '2026-11-30',
      staffMappings: v.staffMappings,
      priceSnapshot: v.priceSnapshot,
      members: v.members,
      packages: v.packages.map(({ priceId: _priceId, ...p }) => p),
      excluded: v.excluded.map((e) => ({ sheet: e.sheet, rowNumber: e.rowNumber, codes: e.issues.map((i) => `${i.field}:${i.code}`) })),
    });
    expect(digest.toString('hex')).toBe('5aedcab9ebc9366fde95f3a90db2b39830e6461c34a9c8e8ccf3c6c15057af27');
  });
});
