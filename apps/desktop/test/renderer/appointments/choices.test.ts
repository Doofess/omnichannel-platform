import { describe, expect, it } from 'vitest';
import type { AppointmentType, Member, Provider } from '@omni/api-contract';
import { memberTypeOptions, noCreditCode, preselectedType, sortTypes, staffForType, startChoice } from '../../../src/renderer/appointments/choices';

const type = (id: string, kind: string, name: string): AppointmentType =>
  ({ id, branch_id: 'b1', kind, name_he: name, name_en: name, color: '#000', default_duration_minutes: 60, enabled: true, version: 1 }) as AppointmentType;
const prof = (...kinds: string[]) => kinds.map((kind) => ({ id: `p-${kind}`, branch_id: 'b1', kind, enabled: true }));
const person = (id: string, ...kinds: string[]): Provider => ({ id, display_name: id, provider_profiles: prof(...kinds) }) as unknown as Provider;

const SESSION = type('T1', 'trainer_session', 'b');
const COUPLES = type('T3', 'couples_session', 'a');
const MEETING = type('T2', 'consultant_meeting', 'a');
const PEOPLE = [person('S1', 'trainer'), person('C1', 'consultant'), person('B1', 'trainer', 'consultant')];
const base = { role: 'manager' as const, ownStaffId: 'S1', providers: PEOPLE };

describe('choices', () => {
  it('sessions_couples_then_meetings_by_hebrew_name', () => {
    const second = type('T0', 'trainer_session', 'a');
    expect(sortTypes([MEETING, COUPLES, SESSION, second]).map((x) => x.id)).toEqual(['T0', 'T1', 'T3', 'T2']);
  });

  it('a_person_with_both_profiles_is_under_both_kinds', () => {
    expect(staffForType(SESSION, PEOPLE).map((p) => p.id)).toEqual(['S1', 'B1']);
    expect(staffForType(MEETING, PEOPLE).map((p) => p.id)).toEqual(['C1', 'B1']);
  });

  it('no_type_gives_no_staff', () => {
    expect(staffForType(null, PEOPLE)).toEqual([]);
  });

  it('an_empty_time_of_a_consultant_only_column_starts_a_meeting', () => {
    expect(startChoice({ ...base, types: [SESSION, COUPLES, MEETING], initialProviderId: 'C1' })).toEqual({ typeId: 'T2', providerId: 'C1' });
    expect(startChoice({ ...base, types: [COUPLES, SESSION, MEETING], initialProviderId: 'S1' })).toEqual({ typeId: 'T1', providerId: 'S1' });
  });

  it('an_empty_time_of_a_column_falls_back_to_a_type_its_owner_gives', () => {
    // A role that books meetings only (reception) on the column of a person with both profiles: no trainer session is
    // listed, so the form starts on the meeting they give, not empty.
    expect(startChoice({ ...base, role: 'receptionist', types: [MEETING], initialProviderId: 'B1' })).toEqual({ typeId: 'T2', providerId: 'B1' });
    expect(startChoice({ ...base, types: [COUPLES, MEETING], initialProviderId: 'B1' })).toEqual({ typeId: 'T3', providerId: 'B1' });
    // Nobody's type: the column's owner gives none of the listed types.
    expect(startChoice({ ...base, types: [SESSION, COUPLES], initialProviderId: 'C1' })).toEqual({ typeId: null, providerId: null });
  });

  const member = (over: Partial<Member>) => ({ assigned_trainer: null, assigned_consultant: null, ...over }) as unknown as Member;

  it('a_member_with_a_trainer_starts_on_a_session_with_them', () => {
    const m = member({ assigned_trainer: { staff_id: 'S1', display_name: 'S1' }, assigned_consultant: { staff_id: 'C1', display_name: 'C1' } });
    expect(startChoice({ ...base, types: [SESSION, MEETING], member: m })).toEqual({ typeId: 'T1', providerId: 'S1' });
  });

  it('a_member_with_only_a_consultant_starts_on_a_meeting_with_them', () => {
    const m = member({ assigned_consultant: { staff_id: 'C1', display_name: 'C1' } });
    expect(startChoice({ ...base, types: [SESSION, MEETING], member: m })).toEqual({ typeId: 'T2', providerId: 'C1' });
    // a role that books meetings only still gets the consultant when the member has a trainer too
    const both = member({ assigned_trainer: { staff_id: 'S1', display_name: 'S1' }, assigned_consultant: { staff_id: 'C1', display_name: 'C1' } });
    expect(startChoice({ ...base, types: [MEETING], member: both })).toEqual({ typeId: 'T2', providerId: 'C1' });
  });

  it('nothing_known_starts_empty', () => {
    expect(startChoice({ ...base, types: [SESSION, MEETING] })).toEqual({ typeId: null, providerId: null });
  });

  it('a_single_type_is_chosen_alone', () => {
    expect(startChoice({ ...base, types: [MEETING] })).toEqual({ typeId: 'T2', providerId: null });
  });
});

describe('member types', () => {
  const m = (over: Record<string, unknown>) => ({ couple_id: null, credit: null, couples_credit: null, partner: null, ...over }) as unknown as Member;
  const cr = (available: number) => ({ available, total: 10, used: 0, expires_on: null });
  const linked = { couple_id: 'K1' };
  const blocks = (o: ReturnType<typeof memberTypeOptions>) => o.map((x) => [x.type.id, x.block]);

  it('unlinked_member_gets_one_option_and_no_step', () => {
    expect(blocks(memberTypeOptions([SESSION, COUPLES], m({})))).toEqual([['T1', null]]);
  });
  it('linked_member_gets_both_in_type_order', () => {
    expect(blocks(memberTypeOptions([SESSION, COUPLES], m(linked)))).toEqual([['T1', null], ['T3', null]]);
  });
  it('zero_personal_blocks_the_session_and_preselects_couples', () => {
    const o = memberTypeOptions([SESSION, COUPLES], m({ ...linked, credit: cr(0), couples_credit: cr(2) }));
    expect(blocks(o)).toEqual([['T1', 'no_workouts'], ['T3', null]]);
    expect(preselectedType(o)?.id).toBe('T3');
  });
  it('zero_couples_blocks_couples_and_preselects_the_session', () => {
    const o = memberTypeOptions([SESSION, COUPLES], m({ ...linked, credit: cr(3), couples_credit: cr(0) }));
    expect(blocks(o)).toEqual([['T1', null], ['T3', 'no_couples_workouts']]);
    expect(preselectedType(o)?.id).toBe('T1');
  });
  it('both_usable_preselects_nothing', () => {
    expect(preselectedType(memberTypeOptions([SESSION, COUPLES], m({ ...linked, credit: cr(3), couples_credit: cr(2) })))).toBeNull();
  });
  it('both_zero_blocks_both_and_preselects_nothing', () => {
    const o = memberTypeOptions([SESSION, COUPLES], m({ ...linked, credit: cr(0), couples_credit: cr(0) }));
    expect(o.every((x) => x.block !== null)).toBe(true);
    expect(preselectedType(o)).toBeNull();
  });
  it('partner_at_zero_couples_blocks_couples_with_the_partner_block', () => {
    const o = memberTypeOptions([SESSION, COUPLES], m({ ...linked, credit: cr(3), couples_credit: cr(2), partner: { couples_available: 0 } }));
    expect(blocks(o)).toEqual([['T1', null], ['T3', 'partner_no_couples_workouts']]);
    expect(preselectedType(o)?.id).toBe('T1');
  });
  it('own_zero_couples_wins_over_the_partner_block', () => {
    const o = memberTypeOptions([SESSION, COUPLES], m({ ...linked, couples_credit: cr(0), partner: { couples_available: 0 } }));
    expect(o[1]!.block).toBe('no_couples_workouts');
  });
  it('null_credit_never_blocks', () => {
    for (const partner of [null, { couples_available: null }, {}]) {
      expect(memberTypeOptions([SESSION, COUPLES], m({ ...linked, partner })).every((x) => x.block === null)).toBe(true);
    }
  });
  it('consultant_meeting_passes_unblocked', () => {
    expect(blocks(memberTypeOptions([SESSION, MEETING], m({ credit: cr(0) })))).toEqual([['T1', 'no_workouts'], ['T2', null]]);
  });
});

describe('noCreditCode', () => {
  const c = (available: number, expired_unused: number) => ({ available, expired_unused, override_consumptions: 0, bought: available > 0 || expired_unused > 0 });
  it('noCreditCode_is_PACKAGE_EXPIRED_when_workouts_are_left_only_in_expired_packages', () => {
    expect(noCreditCode(c(0, 2))).toBe('PACKAGE_EXPIRED');
  });
  it('noCreditCode_is_NO_CREDIT_at_zero_and_for_null', () => {
    expect(noCreditCode(c(0, 0))).toBe('NO_CREDIT');
    expect(noCreditCode(c(1, 2))).toBe('NO_CREDIT');
    expect(noCreditCode(null)).toBe('NO_CREDIT');
    expect(noCreditCode(undefined)).toBe('NO_CREDIT');
  });
});
