import { describe, expect, it } from 'vitest';
import { probeKeys, validateWorkbook, type Issue } from '../src/validate.js';
import { C20, T12, P_COUPLES_12_1, P_PERSONAL_12_2, ctx, member, pkg, raw } from './support/raw.js';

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
        fullName: 'מנוי בדיקה א',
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
