import { describe, expect, it } from 'vitest';
import { computeDigest } from '../src/digest.js';
import { readWorkbook } from '../src/reader.js';
import { validateWorkbook } from '../src/validate.js';
import { ctx, member, pkg } from './support/raw.js';
import { buildWorkbook } from './support/workbook.js';

describe('the validation digest of the version 3 fixture', () => {
  it('is_the_value_it_had_before_the_reader_dropped_versions_1_and_2', async () => {
    const raw = await readWorkbook(
      await buildWorkbook([member(), member({ client_id: '01235', phone: '0500000002', gender: 'נקבה' })], [pkg()], { version: 3 }),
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
    expect(digest.toString('hex')).toBe('820ec3b4a92daff9083add6cc75600f52cd42438bf5d371b3a528c2e5be4976f');
  });
});
