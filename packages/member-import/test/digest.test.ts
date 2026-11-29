import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { canonicalJson, computeDigest, type DigestInput } from '../src/digest.js';
import type { IncludedMember } from '../src/validate.js';
import { P_COUPLES_12_1, P_PERSONAL_12_2, T12, T13 } from './support/raw.js';

const m = (n: number, over: Partial<IncludedMember> = {}): IncludedMember => ({
  rowNumber: n,
  clientId: `0123${n}`,
  nameHe: `מנוי בדיקה ${n}`,
  nameEn: null,
  firstNameHe: 'מנוי',
  lastNameHe: `בדיקה ${n}`,
  firstNameEn: null,
  lastNameEn: null,
  gender: 'female',
  birthDate: '1990-05-15',
  email: null,
  phone: `+97250000000${n}`,
  active: true,
  membershipExpiresOn: null,
  trainerNo: '12',
  trainerStaffId: T12,
  consultantNo: null,
  consultantStaffId: null,
  partnerClientId: null,
  ...over,
});

const base = (): DigestInput => ({
  templateVersion: 1,
  sourceChecksum: 'a'.repeat(64),
  cutover: '2026-11-30',
  staffMappings: { trainer: { '12': T12 }, consultant: {} },
  priceSnapshot: [P_PERSONAL_12_2, P_COUPLES_12_1],
  members: [m(3), m(4), m(5)],
  packages: [
    {
      rowNumber: 3,
      clientId: '01233',
      partnerClientId: null,
      kind: 'personal',
      size: 12,
      level: 2,
      soldOn: '2026-03-01',
      expiresOn: null,
      remaining: 5,
      partnerRemaining: null,
      listPriceMinor: 210000,
      pricePerWorkoutMinor: null,
    },
    {
      rowNumber: 4,
      clientId: '01234',
      partnerClientId: null,
      kind: 'counselling',
      size: 3,
      level: null,
      soldOn: '2026-04-01',
      expiresOn: null,
      remaining: 3,
      partnerRemaining: null,
      listPriceMinor: null,
      pricePerWorkoutMinor: 15000,
    },
  ],
  excluded: [
    { sheet: 'members', rowNumber: 6, codes: ['phone_e164:invalid', 'active:missing'] },
    { sheet: 'packages', rowNumber: 5, codes: ['size:invalid'] },
  ],
});

const digestOf = (i: DigestInput): string => computeDigest(i).toString('hex');

describe('canonicalJson', () => {
  it('canonical_json_sorts_keys_and_has_no_whitespace', () => {
    expect(canonicalJson({ b: 1, a: { d: null, c: 'x' } })).toBe('{"a":{"c":"x","d":null},"b":1}');
    expect(canonicalJson([3, { z: true, y: [] }])).toBe('[3,{"y":[],"z":true}]');
    expect(canonicalJson('א"ב')).toBe('"א\\"ב"');
  });

  it('canonical_json_refuses_what_it_cannot_pin', () => {
    expect(() => canonicalJson(1.5)).toThrow();
    expect(() => canonicalJson(Number.NaN)).toThrow();
    expect(() => canonicalJson(Number.POSITIVE_INFINITY)).toThrow();
    expect(() => canonicalJson({ a: undefined })).toThrow();
    expect(() => canonicalJson([undefined])).toThrow();
    expect(() => canonicalJson(new Date(0))).toThrow();
    expect(() => canonicalJson(10n)).toThrow();
  });
});

describe('computeDigest', () => {
  it('the_digest_hashes_the_canonical_form', () => {
    const tiny: DigestInput = {
      templateVersion: 1,
      sourceChecksum: 'abc',
      cutover: '2026-11-30',
      staffMappings: { trainer: {}, consultant: {} },
      priceSnapshot: [],
      members: [],
      packages: [],
      excluded: [],
    };
    const literal =
      '{"cutover":"2026-11-30","excluded":[],"members":[],"packages":[],"priceSnapshot":[],"sourceChecksum":"abc","staffMappings":{"consultant":{},"trainer":{}},"templateVersion":1}';
    expect(computeDigest(tiny)).toEqual(createHash('sha256').update(literal).digest());
    expect(computeDigest(tiny)).toHaveLength(32);
  });

  it('the_digest_ignores_input_order', () => {
    const i = base();
    const shuffled: DigestInput = {
      ...i,
      members: [...i.members].reverse(),
      packages: [...i.packages].reverse(),
      priceSnapshot: [...i.priceSnapshot].reverse(),
      excluded: [...i.excluded].reverse().map((e) => ({ ...e, codes: [...e.codes].reverse() })),
    };
    expect(digestOf(shuffled)).toBe(digestOf(i));
  });

  it('the_digest_does_not_mutate_its_input', () => {
    const i = base();
    const before = JSON.stringify(i);
    computeDigest({ ...i, members: [...i.members].reverse() });
    expect(JSON.stringify(i)).toBe(before);
  });

  const changes: [string, (i: DigestInput) => DigestInput][] = [
    ['the_source_checksum', (i) => ({ ...i, sourceChecksum: 'b'.repeat(64) })],
    ['the_cutover', (i) => ({ ...i, cutover: '2026-11-29' })],
    ['the_template_version', (i) => ({ ...i, templateVersion: 2 })],
    ['a_staff_mapping_uuid', (i) => ({ ...i, staffMappings: { trainer: { '12': T13 }, consultant: {} } })],
    ['a_snapshot_price', (i) => ({ ...i, priceSnapshot: [{ ...P_PERSONAL_12_2, priceMinor: 210001 }, P_COUPLES_12_1] })],
    ['a_member_hebrew_name', (i) => ({ ...i, members: [m(3, { nameHe: 'מנוי אחר' }), m(4), m(5)] })],
    ['a_member_english_name', (i) => ({ ...i, members: [m(3, { nameEn: 'Test Member' }), m(4), m(5)] })],
    ['a_name_moved_to_the_other_language', (i) => ({ ...i, members: [m(3, { nameHe: null, nameEn: 'מנוי בדיקה 3' }), m(4), m(5)] })],
    // D544: the same full name split another way is another approval ("אנה מריה כהן" as אנה / מריה כהן or אנה מריה / כהן)
    ['a_member_first_name_part', (i) => ({ ...i, members: [m(3, { firstNameHe: 'מנוי בדיקה', lastNameHe: '3' }), m(4), m(5)] })],
    ['a_member_english_last_name_part', (i) => ({ ...i, members: [m(3, { lastNameEn: 'Member' }), m(4), m(5)] })],
    ['a_member_gender', (i) => ({ ...i, members: [m(3, { gender: 'male' }), m(4), m(5)] })],
    ['a_member_birth_date', (i) => ({ ...i, members: [m(3, { birthDate: '1990-05-16' }), m(4), m(5)] })],
    ['a_member_email', (i) => ({ ...i, members: [m(3, { email: 'a@b.co' }), m(4), m(5)] })],
    ['a_member_phone',(i) => ({ ...i, members: [m(3, { phone: '+972500000009' }), m(4), m(5)] })],
    ['active', (i) => ({ ...i, members: [m(3, { active: false }), m(4), m(5)] })],
    ['membership_expiry', (i) => ({ ...i, members: [m(3, { membershipExpiresOn: '2027-01-31' }), m(4), m(5)] })],
    ['a_package_remaining', (i) => ({ ...i, packages: [{ ...i.packages[0]!, remaining: 4 }, i.packages[1]!] })],
    ['a_package_expiry', (i) => ({ ...i, packages: [{ ...i.packages[0]!, expiresOn: '2027-06-15' }, i.packages[1]!] })],
    ['an_excluded_rows_codes', (i) => ({ ...i, excluded: [{ ...i.excluded[0]!, codes: ['phone_e164:invalid'] }, i.excluded[1]!] })],
    ['an_extra_excluded_row', (i) => ({ ...i, excluded: [...i.excluded, { sheet: 'members', rowNumber: 9, codes: ['active:missing'] }] })],
  ];
  it.each(changes)('the_digest_changes_with_%s', (_label, change) => {
    expect(digestOf(change(base()))).not.toBe(digestOf(base()));
  });
});
