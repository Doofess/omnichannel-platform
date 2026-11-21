import { describe, expect, it } from 'vitest';
import { IMPORT_ISSUE_CODES, IMPORT_ISSUE_FIELDS, importShortCode } from '../src/index.js';

describe('import issue vocabulary', () => {
  it('import_short_code_is_the_first_and_last_four_hex', () => {
    expect(importShortCode('ABCD' + '0'.repeat(56) + '1234')).toBe('abcd-1234');
    expect(() => importShortCode('xyz')).toThrow();
  });

  it('the_vocabulary_keeps_the_original_names_and_adds_the_importer_ones', () => {
    expect(IMPORT_ISSUE_FIELDS).toEqual(
      expect.arrayContaining(['external_member_key', 'mapped_trainer_staff_id', 'membership_expires_on', 'packages', 'price_per_workout_minor']),
    );
    expect(IMPORT_ISSUE_FIELDS).toEqual(expect.arrayContaining(['gender', 'birth_date', 'email']));
    expect(IMPORT_ISSUE_FIELDS).toHaveLength(21);
    expect(IMPORT_ISSUE_CODES).toEqual(expect.arrayContaining(['collision', 'zero_credit', 'not_listed', 'mismatch', 'cascade', 'staff_phone']));
    expect(IMPORT_ISSUE_CODES).toHaveLength(12);
  });
});
