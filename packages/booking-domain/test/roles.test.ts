import { describe, it, expect } from 'vitest';
import {
  MANAGER_FAMILY,
  PERMISSIONS,
  ROLE,
  ROLE_PERMISSIONS,
  ROLE_RANK,
  STAFF_ROLES,
  can,
  isManagerFamily,
  mayGrant,
  type Permission,
  type StaffRole,
} from '../src/index.js';

const MGR: StaffRole[] = ['manager', 'vice_manager', 'fitness_manager', 'area_manager', 'chain_admin'];
const MGR_NO_FITNESS: StaffRole[] = ['manager', 'vice_manager', 'area_manager', 'chain_admin'];

// Spec section 3, one row per permission: the exact set of roles for which can() is true.
const MATRIX: [Permission, StaffRole[]][] = [
  ['appointments.manage_workouts', MGR],
  ['appointments.manage_consultant_meetings', ['receptionist', ...MGR]],
  ['appointments.correct_after_start', MGR],
  ['credits.cancel_no_charge', ['manager', 'area_manager', 'chain_admin']],
  ['credits.request_no_charge', ['trainer', 'consultant', 'vice_manager', 'fitness_manager']],
  ['credits.grant_free_workout', MGR],
  ['credits.request_free_workout', ['trainer', 'consultant', 'receptionist']],
  ['requests.decide_free_workout', MGR],
  ['requests.decide_no_charge', ['manager', 'area_manager', 'chain_admin']],
  ['packages.sell', ['consultant', ...MGR]],
  ['packages.sell_counselling', ['consultant', 'receptionist', ...MGR]],
  ['packages.extend_expiry', MGR],
  ['price_list.read', ['consultant', 'receptionist', ...MGR]],
  ['price_list.edit', ['chain_admin']],
  ['history.read_amounts', ['consultant', 'receptionist', ...MGR]],
  ['history.read_counts', ['trainer', 'consultant', 'receptionist', ...MGR]],
  ['reports.branch_totals', MGR],
  ['members.register', ['receptionist', ...MGR_NO_FITNESS]],
  ['members.edit_names', [...STAFF_ROLES]],
  ['members.edit_client_number', MGR_NO_FITNESS],
  ['members.reassign_trainer', ['consultant', ...MGR]],
  ['members.couples', ['consultant', ...MGR]],
  ['members.activity', MGR_NO_FITNESS],
  ['members.admission', MGR_NO_FITNESS],
  ['members.desk_verify', ['receptionist', ...MGR_NO_FITNESS]],
  ['members.sessions_revoke', MGR_NO_FITNESS],
  ['availability.manage_any', MGR],
  ['standing.manage_any', MGR],
  ['branch.hours_and_info', MGR_NO_FITNESS],
  ['cards.manage', MGR],
  ['catalog.manage', MGR_NO_FITNESS],
  ['import.approve', MGR_NO_FITNESS],
  ['staff.admin', MGR_NO_FITNESS],
  ['staff.access', ['manager', 'area_manager', 'chain_admin']], // D499: not the vice manager or the fitness manager
  ['staff.grant_branch_manager', ['area_manager', 'chain_admin']],
  ['staff.sessions_revoke', MGR_NO_FITNESS],
  ['accounts.recover', MGR_NO_FITNESS],
  ['tours.read', ['receptionist', ...MGR]],
  ['tours.manage_own', ['receptionist']],
  ['tours.manage', MGR_NO_FITNESS],
];

describe('roles', () => {
  it('lists the eight staff roles and the manager family', () => {
    expect([...STAFF_ROLES]).toEqual([
      'trainer', 'consultant', 'receptionist', 'manager', 'vice_manager', 'fitness_manager', 'area_manager', 'chain_admin',
    ]);
    expect([...MANAGER_FAMILY]).toEqual(MGR);
    expect(isManagerFamily('vice_manager')).toBe(true);
    expect(isManagerFamily('trainer')).toBe(false);
    expect(isManagerFamily('member')).toBe(false);
  });

  it('ROLE maps each role name to itself', () => {
    for (const r of STAFF_ROLES) expect(ROLE[r]).toBe(r);
    expect(ROLE.member).toBe('member');
    expect(Object.keys(ROLE).sort()).toEqual([...STAFF_ROLES, 'member'].sort());
  });

  it('every permission has a matrix row and every row names a known permission', () => {
    expect(MATRIX.map(([p]) => p).sort()).toEqual([...PERMISSIONS].sort());
  });

  it.each(MATRIX)('matrix row %s', (perm, roles) => {
    const granted = STAFF_ROLES.filter((r) => can(r, perm));
    expect([...granted].sort()).toEqual([...roles].sort());
    for (const r of STAFF_ROLES) expect(ROLE_PERMISSIONS[r].includes(perm)).toBe(can(r, perm));
  });

  it('relational rows are not map entries', () => {
    expect(can('trainer', 'appointments.manage_workouts')).toBe(false);
    expect(can('consultant', 'appointments.manage_workouts')).toBe(false);
    expect(can('consultant', 'appointments.manage_consultant_meetings')).toBe(false);
  });

  it('every role with packages.sell also has packages.sell_counselling', () => {
    for (const r of STAFF_ROLES) if (can(r, 'packages.sell')) expect(can(r, 'packages.sell_counselling')).toBe(true);
  });

  it('member has no permission', () => {
    expect(PERMISSIONS.every((p) => !can('member', p))).toBe(true);
  });

  it('ROLE_RANK orders the roles', () => {
    expect(ROLE_RANK).toEqual({
      chain_admin: 5, area_manager: 4, manager: 3, vice_manager: 2, fitness_manager: 1, trainer: 1, consultant: 1, receptionist: 1,
    });
  });
});

describe('mayGrant (D297)', () => {
  it('vice manager may grant vice manager but not manager', () => {
    expect(mayGrant('vice_manager', 'vice_manager')).toBe(true);
    expect(mayGrant('vice_manager', 'manager')).toBe(false);
  });
  it('branch manager may not grant manager (no staff.grant_branch_manager)', () => {
    expect(mayGrant('manager', 'manager')).toBe(false);
  });
  it('area manager may grant manager', () => {
    expect(mayGrant('area_manager', 'manager')).toBe(true);
  });
  it('a role without staff.admin grants nothing', () => {
    expect(mayGrant('fitness_manager', 'trainer')).toBe(false);
    expect(mayGrant('trainer', 'trainer')).toBe(false);
  });
  it('area_manager and chain_admin are never grantable', () => {
    for (const x of STAFF_ROLES) {
      expect(mayGrant(x, 'chain_admin')).toBe(false);
      expect(mayGrant(x, 'area_manager')).toBe(false);
    }
  });
  it('lower roles are grantable by staff.admin holders', () => {
    expect(mayGrant('manager', 'trainer')).toBe(true);
    expect(mayGrant('manager', 'vice_manager')).toBe(true);
    expect(mayGrant('vice_manager', 'fitness_manager')).toBe(true);
  });
});
