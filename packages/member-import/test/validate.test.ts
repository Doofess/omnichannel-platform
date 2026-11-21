import { describe, expect, it } from 'vitest';
import { probeKeys, todayInJerusalem, validateWorkbook, type Issue } from '../src/validate.js';
import { C20, T12, P_COUPLES_12_1, P_PERSONAL_12_2, ctx, member, memberV2, pkg, raw, rawV1, rawV2 } from './support/raw.js';

const A = '01234';
const B = '01235';

const issue = (field: string, code: string): Issue => ({ field, code }) as Issue;
const excludedMember = (v: ReturnType<typeof validateWorkbook>, clientId: string) =>
  v.excluded.find((e) => e.sheet === 'members' && e.clientId === clientId);
const memberIssues = (v: ReturnType<typeof validateWorkbook>, clientId: string): Issue[] => excludedMember(v, clientId)?.issues ?? [];

describe('validateWorkbook', () => {
  it('a_clean_member_with_a_personal_package_is_included', () => {
    const v = validateWorkbook(raw([member()], [pkg()]), ctx());
    expect(v.excluded).toEqual([]);
    expect(v.orphanPackageRows).toEqual([]);
    expect(v.members).toEqual([
      {
        rowNumber: 3,
        clientId: A,
        nameHe: 'מנוי בדיקה א',
        nameEn: null,
        gender: 'male',
        birthDate: '1990-05-15',
        email: null,
        phone: '+972500000001',
        active: true,
        membershipExpiresOn: null,
        trainerNo: '12',
        trainerStaffId: T12,
        consultantNo: null,
        consultantStaffId: null,
        partnerClientId: null,
      },
    ]);
    expect(v.packages).toEqual([
      {
        rowNumber: 3,
        clientId: A,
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
        priceId: P_PERSONAL_12_2.id,
      },
    ]);
    expect(v.staffMappings).toEqual({ trainer: { '12': T12 }, consultant: {} });
    expect(v.priceSnapshot).toEqual([P_PERSONAL_12_2]);
  });

  it('the_optional_cells_are_read_when_present', () => {
    const v = validateWorkbook(
      raw([member({ membership_expires_on: '31/01/2027', consultant_no: 20 })], [pkg({ expires_on: '15/06/2027' })]),
      ctx(),
    );
    expect(v.excluded).toEqual([]);
    expect(v.members[0]).toMatchObject({ membershipExpiresOn: '2027-01-31', consultantNo: '20', consultantStaffId: C20 });
    expect(v.packages[0]).toMatchObject({ expiresOn: '2027-06-15' });
    expect(v.staffMappings).toEqual({ trainer: { '12': T12 }, consultant: { '20': C20 } });
  });

  it('normaliser_failures_name_the_template_field', () => {
    const v = validateWorkbook(raw([member({ phone: '12345', full_name: undefined, client_id: 1234 })], []), ctx());
    expect(v.members).toEqual([]);
    expect(v.excluded).toEqual([
      {
        sheet: 'members',
        rowNumber: 3,
        clientId: null,
        fullName: null,
        issues: [
          issue('external_member_key', 'malformed'),
          issue('display_name', 'missing'),
          issue('phone_e164', 'invalid'),
        ],
      },
    ]);
  });

  it('in_file_duplicates_exclude_every_row_that_shares_the_value', () => {
    const dupId = validateWorkbook(raw([member(), member({ phone: '0500000002' })], []), ctx());
    expect(dupId.members).toEqual([]);
    expect(dupId.excluded.map((e) => e.issues)).toEqual([[issue('external_member_key', 'duplicate')], [issue('external_member_key', 'duplicate')]]);

    const dupPhone = validateWorkbook(raw([member(), member({ client_id: B }), member({ client_id: '01236', phone: '0500000003' })], []), ctx());
    expect(dupPhone.members.map((m) => m.clientId)).toEqual(['01236']);
    expect(dupPhone.excluded.map((e) => [e.rowNumber, e.issues])).toEqual([
      [3, [issue('phone_e164', 'duplicate')]],
      [4, [issue('phone_e164', 'duplicate')]],
    ]);
  });

  it('collisions_from_the_database_exclude_the_member', () => {
    const v = validateWorkbook(
      raw([member(), member({ client_id: B, phone: '0500000002' })], []),
      ctx({ collisions: [{ rowNumber: 4, field: 'phone_e164', code: 'collision' }] }),
    );
    expect(v.members.map((m) => m.clientId)).toEqual([A]);
    expect(memberIssues(v, B)).toEqual([issue('phone_e164', 'collision')]);
  });

  it('a staff_phone collision marks the row excluded with phone_e164/staff_phone', () => {
    const v = validateWorkbook(
      raw([member(), member({ client_id: B, phone: '0500000002' })], []),
      ctx({ collisions: [{ rowNumber: 4, field: 'phone_e164', code: 'staff_phone' }] }),
    );
    expect(v.members.map((m) => m.clientId)).toEqual([A]);
    expect(memberIssues(v, B)).toEqual([issue('phone_e164', 'staff_phone')]);
  });

  it('blank_activity_is_missing', () => {
    const v = validateWorkbook(raw([member({ active: undefined })], []), ctx());
    expect(memberIssues(v, A)).toEqual([issue('active', 'missing')]);
  });

  it('inactive_members_are_included_as_inactive', () => {
    const v = validateWorkbook(raw([member({ active: 'לא פעיל' })], []), ctx());
    expect(v.members[0]?.active).toBe(false);
  });

  it('trainer_required_with_workouts_left_or_a_partner', () => {
    const noTrainer = { trainer_no: undefined };
    const left = validateWorkbook(raw([member(noTrainer)], [pkg({ remaining: 1 })]), ctx());
    expect(memberIssues(left, A)).toContainEqual(issue('trainer_external_key', 'missing'));

    const spent = validateWorkbook(raw([member(noTrainer)], [pkg({ remaining: 0 })]), ctx());
    expect(spent.excluded).toEqual([]);
    expect(spent.members[0]?.trainerNo).toBeNull();

    const counselling = validateWorkbook(raw([member(noTrainer)], [pkg({ kind: 'ייעוץ', size: 3, level: undefined, remaining: 2 })]), ctx());
    expect(counselling.excluded).toEqual([]);

    const partnered = validateWorkbook(
      raw([member({ ...noTrainer, partner_client_id: B }), member({ client_id: B, phone: '0500000002', partner_client_id: A })], []),
      ctx(),
    );
    expect(memberIssues(partnered, A)).toContainEqual(issue('trainer_external_key', 'missing'));
  });

  it('serials_of_the_wrong_kind_or_unknown_are_foreign', () => {
    const v = validateWorkbook(raw([member({ trainer_no: 20, consultant_no: 99 })], []), ctx());
    expect(memberIssues(v, A)).toEqual([issue('trainer_external_key', 'foreign'), issue('consultant_external_key', 'foreign')]);
    const wrongKind = validateWorkbook(raw([member({ consultant_no: 12 })], []), ctx());
    expect(memberIssues(wrongKind, A)).toEqual([issue('consultant_external_key', 'foreign')]);
  });

  it.each([
    ['personal size 7', { size: 7 }, 'size:invalid'],
    ['remaining 13 of 12', { remaining: 13 }, 'remaining_workouts:invalid'],
    ['remaining blank', { remaining: undefined }, 'remaining_workouts:missing'],
    ['personal level blank', { level: undefined }, 'level:missing'],
    ['personal 12/1', { level: 1 }, 'level:not_listed'],
    ['level 0', { level: '0' }, 'level:invalid'],
    ['level text', { level: 'גבוה' }, 'level:malformed'],
    ['counselling 101', { kind: 'ייעוץ', size: 101, level: undefined }, 'size:invalid'],
    ['counselling level', { kind: 'ייעוץ', size: 3, level: 2 }, 'level:invalid'],
    ['session price on personal', { session_price: 150 }, 'price_per_workout_minor:invalid'],
    ['sold after cutover', { sold_on: '01/12/2026' }, 'sold_on:invalid'],
    ['sold blank', { sold_on: undefined }, 'sold_on:missing'],
    ['expiry before sale', { expires_on: '01/02/2026' }, 'expires_on:invalid'],
    ['partner_remaining on personal', { partner_remaining: 2 }, 'partner_remaining:invalid'],
    ['kind blank', { kind: undefined }, 'kind:missing'],
  ])('package_bounds_%s', (_label, override, expected) => {
    const v = validateWorkbook(raw([member()], [pkg(override)]), ctx());
    const [field, code] = expected.split(':');
    expect(v.packages).toEqual([]);
    expect(v.members).toEqual([]);
    const row = v.excluded.find((e) => e.sheet === 'packages');
    expect(row?.issues).toContainEqual(issue(field!, code!));
    expect(memberIssues(v, A)).toEqual([issue('packages', 'cascade')]);
  });

  it('counselling_session_price_is_stored_in_agorot', () => {
    const v = validateWorkbook(raw([member()], [pkg({ kind: 'ייעוץ', size: 3, level: undefined, remaining: 3, session_price: 150 })]), ctx());
    expect(v.excluded).toEqual([]);
    expect(v.packages[0]).toMatchObject({ kind: 'counselling', level: null, listPriceMinor: null, pricePerWorkoutMinor: 15000, priceId: null });
    expect(v.priceSnapshot).toEqual([]);
  });

  it('a_package_error_excludes_its_member_with_cascade', () => {
    const v = validateWorkbook(raw([member(), member({ client_id: B, phone: '0500000002' })], [pkg({ size: 7 }), pkg({ client_id: B })]), ctx());
    expect(v.members.map((m) => m.clientId)).toEqual([B]);
    expect(v.packages.map((p) => p.clientId)).toEqual([B]);
    expect(memberIssues(v, A)).toEqual([issue('packages', 'cascade')]);
  });

  it('a_package_for_an_unknown_client_id_is_excluded_and_counted', () => {
    const v = validateWorkbook(raw([member()], [pkg(), pkg({ client_id: '1234' })], 8), ctx());
    expect(v.members.map((m) => m.clientId)).toEqual(['01234']);
    expect(v.excluded).toContainEqual(
      expect.objectContaining({ sheet: 'packages', rowNumber: 9, issues: [{ field: 'external_member_key', code: 'foreign' }] }),
    );
    expect(v.orphanPackageRows).toEqual([9]);
  });

  it('a_package_with_a_malformed_client_id_is_excluded_and_counted_as_an_orphan', () => {
    const v = validateWorkbook(raw([member()], [pkg(), pkg({ client_id: 1234 })], 8), ctx());
    expect(v.excluded).toContainEqual(
      expect.objectContaining({ sheet: 'packages', rowNumber: 9, clientId: null, issues: [{ field: 'external_member_key', code: 'malformed' }] }),
    );
    expect(v.orphanPackageRows).toEqual([9]);
    expect(v.members.map((m) => m.clientId)).toEqual([A]);
  });

  it('couples_link_must_be_symmetric', () => {
    const pair = (a: Record<string, unknown>, b: Record<string, unknown>) =>
      validateWorkbook(raw([member(a), member({ client_id: B, phone: '0500000002', ...b })], []), ctx());

    const oneSided = pair({ partner_client_id: B }, {});
    expect(oneSided.members).toEqual([]);
    expect(memberIssues(oneSided, A)).toContainEqual(issue('partner_external_key', 'mismatch'));
    expect(memberIssues(oneSided, B)).toContainEqual(issue('partner_external_key', 'mismatch'));

    const both = pair({ partner_client_id: B }, { partner_client_id: A });
    expect(both.excluded).toEqual([]);
    expect(both.members.map((m) => m.partnerClientId)).toEqual([B, A]);

    const self = pair({ partner_client_id: A }, {});
    expect(memberIssues(self, A)).toEqual([issue('partner_external_key', 'invalid')]);
    expect(self.members.map((m) => m.clientId)).toEqual([B]);

    const unknown = pair({ partner_client_id: '09999' }, {});
    expect(memberIssues(unknown, A)).toEqual([issue('partner_external_key', 'foreign')]);
  });

  it('partners_must_share_the_trainer', () => {
    const v = validateWorkbook(
      raw([member({ partner_client_id: B }), member({ client_id: B, phone: '0500000002', partner_client_id: A, trainer_no: 13 })], []),
      ctx(),
    );
    expect(v.members).toEqual([]);
    expect(memberIssues(v, A)).toEqual([issue('trainer_external_key', 'mismatch')]);
    expect(memberIssues(v, B)).toEqual([issue('trainer_external_key', 'mismatch')]);
  });

  const couple = (pkgs: Record<string, unknown>[], aOver: Record<string, unknown> = { partner_client_id: B }) =>
    validateWorkbook(raw([member(aOver), member({ client_id: B, phone: '0500000002', partner_client_id: A })], pkgs), ctx());

  it('a_couples_package_names_either_partner_and_needs_partner_remaining', () => {
    const ok = couple([pkg({ kind: 'זוגי', size: 12, level: 1, remaining: 3, partner_remaining: 6 })]);
    expect(ok.excluded).toEqual([]);
    expect(ok.packages[0]).toMatchObject({
      clientId: A,
      partnerClientId: B,
      kind: 'couples',
      remaining: 3,
      partnerRemaining: 6,
      listPriceMinor: 288000,
      priceId: P_COUPLES_12_1.id,
    });

    const onPartner = couple([pkg({ client_id: B, kind: 'זוגי', size: 12, level: 1, remaining: 3, partner_remaining: 6 })]);
    expect(onPartner.excluded).toEqual([]);
    expect(onPartner.packages[0]).toMatchObject({ clientId: B, partnerClientId: A });

    const missing = couple([pkg({ kind: 'זוגי', size: 12, level: 1, remaining: 3 })]);
    expect(missing.members).toEqual([]);
    expect(missing.excluded.find((e) => e.sheet === 'packages')?.issues).toEqual([issue('partner_remaining', 'missing')]);
    expect(memberIssues(missing, A)).toEqual([issue('packages', 'cascade')]);
    expect(memberIssues(missing, B)).toEqual([issue('packages', 'cascade')]);

    const tooMany = couple([pkg({ kind: 'זוגי', size: 12, level: 1, remaining: 3, partner_remaining: 13 })]);
    expect(tooMany.excluded.find((e) => e.sheet === 'packages')?.issues).toEqual([issue('partner_remaining', 'invalid')]);
  });

  it('couples_packages_without_a_current_partner_are_errors', () => {
    const live = validateWorkbook(raw([member()], [pkg({ kind: 'זוגי', size: 12, level: 1, remaining: 3, partner_remaining: 3 })]), ctx());
    expect(live.packages).toEqual([]);
    expect(live.excluded.find((e) => e.sheet === 'packages')?.issues).toContainEqual(issue('partner_external_key', 'mismatch'));

    const spent = validateWorkbook(raw([member()], [pkg({ kind: 'זוגי', size: 12, level: 1, remaining: 0, partner_remaining: 0 })]), ctx());
    expect(spent.packages).toEqual([]);
    expect(spent.excluded.find((e) => e.sheet === 'packages')?.issues).toContainEqual(issue('partner_external_key', 'mismatch'));
    expect(memberIssues(spent, A)).toEqual([issue('packages', 'cascade')]);
  });

  it('cascade_reaches_a_fixed_point', () => {
    const v = couple([pkg({ client_id: B, size: 7 }), pkg({ client_id: A })]);
    expect(v.members).toEqual([]);
    expect(v.packages).toEqual([]);
    expect(memberIssues(v, B)).toEqual([issue('packages', 'cascade')]);
    expect(memberIssues(v, A)).toEqual([issue('partner_external_key', 'cascade')]);
    const rows = v.excluded.filter((e) => e.sheet === 'packages');
    expect(rows.find((r) => r.clientId === B)?.issues).toEqual([issue('size', 'invalid')]);
    expect(rows.find((r) => r.clientId === A)?.issues).toEqual([issue('external_member_key', 'cascade')]);
  });

  it('a_member_excluded_for_a_collision_cascades_to_its_partner_and_packages', () => {
    const v = validateWorkbook(
      raw([member({ partner_client_id: B }), member({ client_id: B, phone: '0500000002', partner_client_id: A })], [pkg()]),
      ctx({ collisions: [{ rowNumber: 4, field: 'external_member_key', code: 'collision' }] }),
    );
    expect(v.members).toEqual([]);
    expect(memberIssues(v, A)).toEqual([issue('partner_external_key', 'cascade')]);
    expect(v.excluded.find((e) => e.sheet === 'packages')?.issues).toEqual([issue('external_member_key', 'cascade')]);
  });
});

describe('probeKeys', () => {
  it('lists_row_numbers_ids_and_phones_of_rows_whose_id_and_phone_both_normalise', () => {
    const probe = probeKeys(raw([member(), member({ client_id: B, phone: 'bad' }), member({ client_id: '01236', phone: '050 000 0003' })], []));
    expect(probe).toEqual({ rowNumbers: [3, 5], clientIds: [A, '01236'], phones: ['+972500000001', '+972500000003'] });
  });
});

describe('validateWorkbook: names in two languages (L16, D443, D444)', () => {
  const names = (v: ReturnType<typeof validateWorkbook>) => v.members.map((m) => [m.nameHe, m.nameEn]);

  it('v2_english_only_row', () => {
    const v = validateWorkbook(raw([memberV2({ name_he: undefined, name_en: 'Dana Levi' })], [pkg()]), ctx());
    expect(v.excluded).toEqual([]);
    expect(names(v)).toEqual([[null, 'Dana Levi']]);
  });

  it('v2_hebrew_only_row', () => {
    const v = validateWorkbook(raw([memberV2({ name_he: 'דנה לוי' })], []), ctx());
    expect(v.excluded).toEqual([]);
    expect(names(v)).toEqual([['דנה לוי', null]]);
  });

  it('v2_both_names_are_kept_each_in_its_own_field', () => {
    const v = validateWorkbook(raw([memberV2({ name_he: 'דנה לוי', name_en: 'Dana Levi' })], []), ctx());
    expect(names(v)).toEqual([['דנה לוי', 'Dana Levi']]);
  });

  it('v2_latin_in_hebrew_column_issue', () => {
    const v = validateWorkbook(raw([memberV2({ name_he: 'Dana Levi' })], []), ctx());
    expect(v.members).toEqual([]);
    expect(memberIssues(v, A)).toEqual([issue('display_name', 'invalid')]);
  });

  it('v2_hebrew_in_english_column_issue', () => {
    const v = validateWorkbook(raw([memberV2({ name_he: undefined, name_en: 'דנה לוי' })], []), ctx());
    expect(v.members).toEqual([]);
    expect(memberIssues(v, A)).toEqual([issue('display_name', 'invalid')]);
  });

  it('v2_a_name_in_a_third_script_is_an_issue', () => {
    const v = validateWorkbook(raw([memberV2({ name_he: undefined, name_en: 'دانا' })], []), ctx());
    expect(memberIssues(v, A)).toEqual([issue('display_name', 'invalid')]);
  });

  it('v2_both_names_empty_is_an_issue_not_a_crash', () => {
    const v = validateWorkbook(raw([memberV2({ name_he: undefined })], []), ctx());
    expect(v.members).toEqual([]);
    expect(excludedMember(v, A)).toMatchObject({ clientId: A, fullName: null, issues: [issue('display_name', 'missing')] });
  });

  it('v2_blank_looking_names_count_as_empty', () => {
    const v = validateWorkbook(raw([memberV2({ name_he: '   ', name_en: ' ' })], []), ctx());
    expect(memberIssues(v, A)).toEqual([issue('display_name', 'missing')]);
  });

  it('v2_names_with_leading_and_trailing_spaces_are_trimmed', () => {
    const v = validateWorkbook(raw([memberV2({ name_he: '  דנה   לוי ', name_en: ' Dana Levi  ' })], []), ctx());
    expect(v.excluded).toEqual([]);
    expect(names(v)).toEqual([['דנה לוי', 'Dana Levi']]);
  });

  it('v2_a_name_of_120_letters_passes_and_121_is_an_issue', () => {
    const ok120 = validateWorkbook(raw([memberV2({ name_he: undefined, name_en: 'a'.repeat(120) })], []), ctx());
    expect(names(ok120)).toEqual([[null, 'a'.repeat(120)]]);
    const v = validateWorkbook(raw([memberV2({ name_he: 'א'.repeat(121) })], []), ctx());
    expect(memberIssues(v, A)).toEqual([issue('display_name', 'invalid')]);
  });

  it('v2_a_name_cell_that_is_not_text_is_malformed', () => {
    const v = validateWorkbook(raw([memberV2({ name_he: 12345 })], []), ctx());
    expect(memberIssues(v, A)).toEqual([issue('display_name', 'malformed')]);
  });

  it('v2_one_good_name_does_not_hide_a_bad_other_one', () => {
    const v = validateWorkbook(raw([memberV2({ name_he: 'דנה לוי', name_en: 'דנה' })], []), ctx());
    expect(v.members).toEqual([]);
    expect(memberIssues(v, A)).toEqual([issue('display_name', 'invalid')]);
  });

  it('v2_the_report_name_of_an_excluded_row_is_the_hebrew_name_first', () => {
    const v = validateWorkbook(raw([memberV2({ name_he: 'דנה לוי', name_en: 'Dana Levi', phone: '12345' })], []), ctx());
    expect(excludedMember(v, A)?.fullName).toBe('דנה לוי');
    const en = validateWorkbook(raw([memberV2({ name_he: undefined, name_en: 'Dana Levi', phone: '12345' })], []), ctx());
    expect(excludedMember(en, A)?.fullName).toBe('Dana Levi');
  });

  it('v1_full_name_placed_by_letters', () => {
    // A version 1 row is refused for gender and birth date (D468), but its name is still read and placed.
    const v = validateWorkbook(
      rawV1(
        [
          member({ client_id: '01234', full_name: 'דנה לוי', phone: '0500000001' }),
          member({ client_id: '01235', full_name: 'Dana Levi', phone: '0500000002' }),
          member({ client_id: '01236', full_name: 'Moshe כהן', phone: '0500000003' }),
        ],
        [],
      ),
      ctx(),
    );
    expect(v.members).toEqual([]);
    expect(v.excluded.map((e) => [e.clientId, e.fullName, e.issues])).toEqual([
      ['01234', 'דנה לוי', [issue('gender', 'missing'), issue('birth_date', 'missing')]],
      ['01235', 'Dana Levi', [issue('gender', 'missing'), issue('birth_date', 'missing')]],
      ['01236', 'Moshe כהן', [issue('gender', 'missing'), issue('birth_date', 'missing')]],
    ]);
  });

  it('v1_full_name_keeps_its_old_checks', () => {
    const v = validateWorkbook(
      rawV1(
        [
          member({ client_id: '01234', full_name: undefined, phone: '0500000001' }),
          member({ client_id: '01235', full_name: 'א'.repeat(121), phone: '0500000002' }),
          member({ client_id: '01236', full_name: 7, phone: '0500000003' }),
        ],
        [],
      ),
      ctx(),
    );
    const name = (id: string) => memberIssues(v, id).filter((i) => i.field === 'display_name');
    expect(name('01234')).toEqual([issue('display_name', 'missing')]);
    expect(name('01235')).toEqual([issue('display_name', 'invalid')]);
    expect(name('01236')).toEqual([issue('display_name', 'malformed')]);
  });
});

describe('validateWorkbook: gender, birth date and email (L25, L27, D468)', () => {
  const only = (over: Record<string, unknown>, today = '2026-11-21') =>
    validateWorkbook(raw([member(over)], []), ctx({ today }));
  const issuesOf = (v: ReturnType<typeof validateWorkbook>): Issue[] => v.excluded[0]?.issues ?? [];

  it('a v3 row without gender is missing', () => {
    const v = only({ gender: undefined });
    expect(v.members).toEqual([]);
    expect(issuesOf(v)).toEqual([issue('gender', 'missing')]);
  });

  it('a v3 row without a birth date is missing', () => {
    const v = only({ birth_date: undefined });
    expect(v.members).toEqual([]);
    expect(issuesOf(v)).toEqual([issue('birth_date', 'missing')]);
  });

  it('a v2 file reads and every row is refused for gender and birth_date', () => {
    const v = validateWorkbook(rawV2([memberV2(), memberV2({ client_id: B, phone: '0500000002' })], [pkg()]), ctx());
    expect(v.members).toEqual([]);
    expect(v.excluded.filter((e) => e.sheet === 'members').map((e) => e.issues)).toEqual([
      [issue('gender', 'missing'), issue('birth_date', 'missing')],
      [issue('gender', 'missing'), issue('birth_date', 'missing')],
    ]);
  });

  it('the gender words and wire values normalise onto the four wire values', () => {
    const cases: [string, string][] = [
      ['זכר', 'male'],
      ['נקבה', 'female'],
      ['אחר', 'other'],
      ['לא לציין', 'prefer_not_to_say'],
      ['male', 'male'],
      [' Female ', 'female'],
      ['OTHER', 'other'],
      ['Prefer_Not_To_Say', 'prefer_not_to_say'],
    ];
    for (const [word, wire] of cases) expect(only({ gender: word }).members[0]?.gender, word).toBe(wire);
  });

  it('an unknown gender word is invalid and a number in the gender cell is malformed', () => {
    expect(issuesOf(only({ gender: 'robot' }))).toEqual([issue('gender', 'invalid')]);
    expect(issuesOf(only({ gender: 7 }))).toEqual([issue('gender', 'malformed')]);
  });

  it('birth date 2030-01-01 is invalid', () => {
    expect(issuesOf(only({ birth_date: '2030-01-01' }))).toEqual([issue('birth_date', 'invalid')]);
  });

  it('a birth date of today is valid and one of tomorrow is invalid', () => {
    expect(only({ birth_date: '21/11/2026' }).members[0]?.birthDate).toBe('2026-11-21');
    expect(issuesOf(only({ birth_date: '22/11/2026' }))).toEqual([issue('birth_date', 'invalid')]);
    // The run date decides: the day after is fine once the run date has moved on.
    expect(only({ birth_date: '22/11/2026' }, '2026-11-22').members[0]?.birthDate).toBe('2026-11-22');
  });

  it('a birth date before 1900 is invalid and 1 January 1900 is valid', () => {
    expect(issuesOf(only({ birth_date: '31/12/1899' }))).toEqual([issue('birth_date', 'invalid')]);
    expect(only({ birth_date: '01/01/1900' }).members[0]?.birthDate).toBe('1900-01-01');
  });

  it('every date form the date reader accepts works for a birth date', () => {
    expect(only({ birth_date: '5/3/1988' }).members[0]?.birthDate).toBe('1988-03-05');
    expect(only({ birth_date: '1988-03-05' }).members[0]?.birthDate).toBe('1988-03-05');
    expect(only({ birth_date: new Date(Date.UTC(1988, 2, 5)) }).members[0]?.birthDate).toBe('1988-03-05');
  });

  it('an impossible, unreadable or numeric birth date is refused', () => {
    expect(issuesOf(only({ birth_date: '30/02/1990' }))).toEqual([issue('birth_date', 'invalid')]);
    expect(issuesOf(only({ birth_date: 'last spring' }))).toEqual([issue('birth_date', 'malformed')]);
    expect(issuesOf(only({ birth_date: 19900515 }))).toEqual([issue('birth_date', 'malformed')]);
  });

  it('email blank is fine, "x@" is malformed', () => {
    expect(only({ email: undefined }).members[0]?.email).toBeNull();
    expect(issuesOf(only({ email: 'x@' }))).toEqual([issue('email', 'malformed')]);
    expect(issuesOf(only({ email: 'no at sign.com' }))).toEqual([issue('email', 'malformed')]);
    expect(issuesOf(only({ email: 12 }))).toEqual([issue('email', 'malformed')]);
  });

  it('an email with surrounding spaces is kept trimmed, a too long one is malformed', () => {
    expect(only({ email: '  dana@example.com ' }).members[0]?.email).toBe('dana@example.com');
    expect(issuesOf(only({ email: `${'a'.repeat(250)}@b.co` }))).toEqual([issue('email', 'malformed')]);
  });

  it('a bad email alone excludes the row, as the other cells do', () => {
    const v = validateWorkbook(raw([member({ email: 'x@' }), member({ client_id: B, phone: '0500000002' })], []), ctx());
    expect(v.members.map((m) => m.clientId)).toEqual([B]);
  });
});

describe('todayInJerusalem', () => {
  it('reads the date in Asia/Jerusalem, not in UTC', () => {
    // 22:30 UTC on 21 November is 00:30 on 22 November in Israel (winter time, UTC+2); in summer it is UTC+3.
    expect(todayInJerusalem(new Date('2026-11-21T22:30:00Z'))).toBe('2026-11-22');
    expect(todayInJerusalem(new Date('2026-11-21T21:30:00Z'))).toBe('2026-11-21');
    expect(todayInJerusalem(new Date('2026-07-21T21:30:00Z'))).toBe('2026-07-22');
  });
});
