import type { Me } from '@omni/api-contract';
import { can, mayGrant, PERMISSIONS, ROLE_PERMISSIONS, STAFF_ROLES } from '@omni/booking-domain';
import { describe, expect, it } from 'vitest';
import { STAFF_ORDER } from '../src/roles.js';
import {
  grantableRoles, holdsManagerFamily, isStaff, mayHandoff, mayRemove, mayStandSeries, outranks, roleDiff, sortRoles, staffPowers,
} from '../src/staff.js';

const perms = (role: (typeof STAFF_ROLES)[number]): readonly string[] => ROLE_PERMISSIONS[role];

describe('staffPowers', () => {
  const table = [
    ['vice_manager', { setsActivity: true, editsClientNumber: true, deskVerify: true, editBranchInfo: true, manageWorkouts: true, correctAfterStart: true, meetingsOnly: false, handlesConsultants: true, staffAdmin: true }],
    ['fitness_manager', { setsActivity: false, editsClientNumber: false, deskVerify: false, editBranchInfo: false, manageWorkouts: true, correctAfterStart: true, meetingsOnly: false, handlesConsultants: true, staffAdmin: false }],
    ['receptionist', { setsActivity: false, editsClientNumber: false, deskVerify: true, editBranchInfo: false, manageWorkouts: false, correctAfterStart: false, meetingsOnly: true, handlesConsultants: true, staffAdmin: false }],
    ['consultant', { setsActivity: false, editsClientNumber: false, deskVerify: false, editBranchInfo: false, manageWorkouts: false, correctAfterStart: false, meetingsOnly: false, handlesConsultants: true, staffAdmin: false }],
    ['trainer', { setsActivity: false, editsClientNumber: false, deskVerify: false, editBranchInfo: false, manageWorkouts: false, correctAfterStart: false, meetingsOnly: false, handlesConsultants: false, staffAdmin: false }],
  ] as const;

  it('approvesImport: manager, vice and area manager yes; fitness manager and receptionist no', () => {
    for (const role of ['manager', 'vice_manager', 'area_manager'] as const) expect(staffPowers(perms(role), role).approvesImport, role).toBe(true);
    for (const role of ['fitness_manager', 'receptionist'] as const) expect(staffPowers(perms(role), role).approvesImport, role).toBe(false);
  });

  it('manager, area_manager and chain_admin hold both member administration powers', () => {
    for (const role of ['manager', 'area_manager', 'chain_admin'] as const) {
      expect(staffPowers(perms(role), role)).toMatchObject({ setsActivity: true, editsClientNumber: true });
    }
  });

  for (const [role, expected] of table) {
    it(`${role} literal answers`, () => {
      expect(staffPowers(perms(role), role)).toMatchObject(expected);
    });
  }

  it('every other boolean equals can() for all eight roles', () => {
    const plain: Record<string, string> = {
      manageConsultantMeetings: 'appointments.manage_consultant_meetings',
      correctAfterStart: 'appointments.correct_after_start',
      editBranchInfo: 'branch.hours_and_info',
      deskVerify: 'members.desk_verify',
      reassignsTrainer: 'members.reassign_trainer',
      sellsPersonal: 'packages.sell',
      sellsCounselling: 'packages.sell_counselling',
      extendsExpiry: 'packages.extend_expiry',
      setsActivity: 'members.activity',
      editsClientNumber: 'members.edit_client_number',
      editsNames: 'members.edit_names',
      registersMembers: 'members.register',
      managesStanding: 'standing.manage_any',
      managesAvailability: 'availability.manage_any',
      staffAdmin: 'staff.admin',
      grantBranchManager: 'staff.grant_branch_manager',
      approvesImport: 'import.approve',
      manageWorkouts: 'appointments.manage_workouts',
      revokesStaffSessions: 'staff.sessions_revoke',
    };
    for (const role of STAFF_ROLES) {
      const p = staffPowers(perms(role), role) as Record<string, boolean>;
      for (const [k, perm] of Object.entries(plain)) {
        expect(p[k], `${role} ${k}`).toBe(can(role, perm as (typeof PERMISSIONS)[number]));
      }
      expect(p.seesAllProviders).toBe(p.manageWorkouts || p.manageConsultantMeetings);
      expect(p.handlesConsultants).toBe(role === 'consultant' || can(role, 'appointments.manage_consultant_meetings'));
      expect(p.meetingsOnly).toBe(role === 'receptionist');
    }
  });

  it('editsNames: every staff role, nobody without the permission', () => {
    for (const role of STAFF_ROLES) expect(staffPowers(perms(role), role).editsNames, role).toBe(true);
    expect(staffPowers([], 'trainer').editsNames).toBe(false);
    expect(staffPowers(undefined, 'member').editsNames).toBe(false);
  });

  it('registersMembers: the D466 roles only (a trainer, a consultant and the fitness manager do not)', () => {
    for (const role of STAFF_ROLES) expect(staffPowers(perms(role), role).registersMembers, role).toBe(can(role, 'members.register'));
    expect(staffPowers(perms('trainer'), 'trainer').registersMembers).toBe(false);
    expect(staffPowers(perms('receptionist'), 'receptionist').registersMembers).toBe(true);
    expect(staffPowers([], 'manager').registersMembers).toBe(false);
  });

  it('gives all false for undefined permissions', () => {
    expect(Object.values(staffPowers(undefined, 'trainer')).every((v) => v === false)).toBe(true);
    expect(Object.values(staffPowers(undefined, 'consultant')).every((v) => v === false)).toBe(true);
  });
});

describe('staffPowers tours', () => {
  const want = { receptionist: [true, true, false], fitness_manager: [true, false, false], manager: [true, false, true], consultant: [false, false, false] } as const;
  for (const [role, [sees, own, any]] of Object.entries(want)) {
    it(role, () => {
      const p = staffPowers(perms(role as (typeof STAFF_ROLES)[number]), role);
      expect([p.seesTours, p.booksOwnTours, p.booksAnyTour]).toEqual([sees, own, any]);
    });
  }
  it('an unknown permission list has none', () => {
    expect(staffPowers(undefined, null)).toMatchObject({ seesTours: false, booksOwnTours: false, booksAnyTour: false });
  });
});

describe('isStaff', () => {
  it('is false for member and nothing', () => {
    expect([isStaff('member'), isStaff(null), isStaff(undefined), isStaff('trainer')]).toEqual([false, false, false, true]);
  });
});

describe('grantableRoles', () => {
  it('equals mayGrant over STAFF_ROLES in STAFF_ORDER for each role', () => {
    for (const role of STAFF_ROLES) {
      const expected = STAFF_ORDER.filter((r) => mayGrant(role, r));
      expect(grantableRoles(role)).toEqual(expected);
      expect(grantableRoles(role)).not.toContain('area_manager');
      expect(grantableRoles(role)).not.toContain('chain_admin');
      expect(grantableRoles(role).includes('manager')).toBe(role === 'area_manager' || role === 'chain_admin');
    }
  });
});

describe('outranks', () => {
  it('compares the highest known role', () => {
    expect(outranks(['manager'], 'vice_manager')).toBe(true);
    expect(outranks(['trainer', 'vice_manager'], 'vice_manager')).toBe(false);
    expect(outranks(['coach'], 'trainer')).toBe(false);
  });
});

describe('mayRemove', () => {
  it('needs every role of the row to be grantable by the acting role', () => {
    expect(mayRemove(['manager'], 'manager')).toBe(false);
    expect(mayRemove(['trainer', 'consultant'], 'manager')).toBe(true);
    expect(mayRemove(['manager', 'trainer'], 'area_manager')).toBe(true);
    expect(mayRemove(['area_manager'], 'area_manager')).toBe(false);
    expect(mayRemove(['coach'], 'manager')).toBe(false);
  });
});

describe('roleDiff and sortRoles', () => {
  it('lists added and removed roles', () => {
    expect(roleDiff(['trainer'], ['trainer', 'consultant'])).toEqual({ add: ['consultant'], remove: [] });
    expect(roleDiff(['trainer', 'receptionist'], ['receptionist'])).toEqual({ add: [], remove: ['trainer'] });
  });
  it('sorts by STAFF_ORDER with unknown names last', () => {
    expect(sortRoles(['trainer', 'coach', 'manager', 'consultant'])).toEqual(['manager', 'consultant', 'trainer', 'coach']);
  });
});

describe('holdsManagerFamily', () => {
  const meWith = (...roles: string[][]): Me =>
    ({ branches: roles.map((staff_roles, i) => ({ branch_id: `b${i}`, staff_roles })) }) as unknown as Me;
  it('is true when any branch has a family role', () => {
    expect(holdsManagerFamily(meWith(['trainer'], ['fitness_manager']))).toBe(true);
  });
  it('is false for trainer and receptionist only', () => {
    expect(holdsManagerFamily(meWith(['trainer'], ['receptionist']))).toBe(false);
  });
  it('holdsManagerFamily ignores a branch whose staff phone does not match', () => {
    const me = { branches: [{ branch_id: 'b0', staff_roles: ['manager'], staff_phone_ok: false }] } as unknown as Me;
    expect(holdsManagerFamily(me)).toBe(false);
  });
});

describe('mayHandoff and mayStandSeries', () => {
  const trainerP = staffPowers(perms('trainer'), 'trainer');
  const viceP = staffPowers(perms('vice_manager'), 'vice_manager');
  it('hand-off', () => {
    expect(mayHandoff('trainer', trainerP)).toBe(true);
    expect(mayHandoff('vice_manager', viceP)).toBe(true);
    expect(mayHandoff('receptionist', staffPowers(perms('receptionist'), 'receptionist'))).toBe(false);
  });
  it('standing series', () => {
    expect(mayStandSeries(trainerP, 'trainer', 's1', 's1')).toBe(true);
    expect(mayStandSeries(trainerP, 'trainer', 's1', 's2')).toBe(false);
    expect(mayStandSeries(viceP, 'vice_manager', 's1', 's2')).toBe(true);
    expect(mayStandSeries(viceP, 'vice_manager', 's1', null)).toBe(false);
  });
});
