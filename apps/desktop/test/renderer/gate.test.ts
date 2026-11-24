import { describe, expect, it } from 'vitest';
import type { Me } from '@omni/api-contract';
import { desktopRoute } from '../../src/renderer/auth/gate';

const BRANCH = 'b1';
function me(over: Partial<Me> = {}, staff: string[] = ['trainer'], admission = 'admitted'): Me {
  return {
    account_id: 'a1',
    account_version: 1,
    language: 'he',
    profile_completion_required: false,
    verified_phone_e164: '+972500000000',
    branches: [{ branch_id: BRANCH, admission, staff_roles: staff }],
    capabilities: [],
    passkey_enrollment_available: false,
    ...over,
  } as unknown as Me;
}
const base = { session: true, pinReset: false, pilotBranchId: BRANCH, branchId: BRANCH as string | null, lastBranchId: null as string | null, asked: false };
const withPin = (over: Partial<Me> = {}, staff: string[] = ['trainer'], admission = 'admitted') => me({ pin_set: true, ...over }, staff, admission);

describe('desktopRoute', () => {
  it('no_session_is_sign_in', () => {
    expect(desktopRoute({ ...base, session: false, me: withPin() })).toBe('sign-in');
  });
  it('no_me_is_loading', () => {
    expect(desktopRoute({ ...base, me: undefined })).toBe('loading');
  });
  it('no_roles_is_pending', () => {
    expect(desktopRoute({ ...base, me: withPin({}, [], 'pending') })).toBe('pending');
    expect(desktopRoute({ ...base, me: withPin({ branches: [] }) })).toBe('pending');
  });
  it('no_staff_role_is_staff_only', () => {
    expect(desktopRoute({ ...base, me: withPin({}, []) })).toBe('staff-only');
  });
  it('pin_not_set_is_set_pin', () => {
    expect(desktopRoute({ ...base, me: me({ pin_set: false }) })).toBe('set-pin');
  });
  it('pin_set_absent_is_set_pin', () => {
    expect(desktopRoute({ ...base, me: me() })).toBe('set-pin');
  });
  it('pin_reset_is_set_pin_even_when_set', () => {
    expect(desktopRoute({ ...base, pinReset: true, me: withPin() })).toBe('set-pin');
  });
  it('set_pin_comes_before_the_details_form', () => {
    expect(desktopRoute({ ...base, me: me({ profile_completion_required: true }) })).toBe('set-pin');
  });
  it('gate routes profile_completion_required to details', () => {
    expect(desktopRoute({ ...base, me: withPin({ profile_completion_required: true }) })).toBe('details');
  });
  it('ready_is_app', () => {
    expect(desktopRoute({ ...base, me: withPin({}, ['receptionist']) })).toBe('app');
    expect(desktopRoute({ ...base, me: withPin({}, ['manager'], 'pending') })).toBe('app');
  });
  it('no_verified_phone_does_not_route', () => {
    expect(desktopRoute({ ...base, me: withPin({ verified_phone_e164: null }) })).toBe('app');
  });

  describe('the branch chooser', () => {
    const entry = (id: string, over: Record<string, unknown> = {}) => ({ branch_id: id, admission: 'admitted', staff_roles: ['trainer'], ...over });
    const multi = (branches: unknown[], over: Partial<Me> = {}) => me({ pin_set: true, branches, ...over } as Partial<Me>);

    it('two usable staff branches and none chosen: choose-branch', () => {
      expect(desktopRoute({ ...base, branchId: null, me: multi([entry('b1'), entry('b2')]) })).toBe('choose-branch');
    });
    it('one usable and one greyed: loading until the automatic choice', () => {
      const m = multi([entry('b1'), entry('b2', { signed_out: true })]);
      expect(desktopRoute({ ...base, branchId: null, me: m })).toBe('loading');
      expect(desktopRoute({ ...base, branchId: 'b1', me: m })).toBe('app');
    });
    it('asked from Settings with one usable and one greyed: choose-branch', () => {
      const m = multi([entry('b1'), entry('b2', { staff_access_off: true, staff_roles: [] })]);
      expect(desktopRoute({ ...base, branchId: 'b1', asked: true, me: m })).toBe('choose-branch');
    });
    it('a chosen branch that is no longer usable routes as none chosen', () => {
      const two = multi([entry('b1'), entry('b2', { signed_out: true }), entry('b3')]);
      expect(desktopRoute({ ...base, branchId: 'b2', me: two })).toBe('choose-branch');
      const one = multi([entry('b1'), entry('b2', { signed_out: true })]);
      expect(desktopRoute({ ...base, branchId: 'b2', me: one })).toBe('loading');
      expect(desktopRoute({ ...base, branchId: 'gone', me: one })).toBe('loading');
    });
    it('no usable staff branch: staff-only with a role at the build branch, else pending', () => {
      expect(desktopRoute({ ...base, branchId: null, me: multi([entry('b1', { staff_roles: [] })]) })).toBe('staff-only');
      expect(desktopRoute({ ...base, branchId: null, me: multi([entry('b1', { signed_out: true })]) })).toBe('staff-only');
      expect(desktopRoute({ ...base, branchId: null, me: multi([entry('b1', { staff_roles: [], admission: 'pending' })]) })).toBe('pending');
      expect(desktopRoute({ ...base, branchId: null, me: multi([]) })).toBe('pending');
    });
    it('set-pin comes before choose-branch and details after it', () => {
      const two = [entry('b1'), entry('b2')];
      expect(desktopRoute({ ...base, branchId: null, me: me({ pin_set: false, branches: two } as Partial<Me>) })).toBe('set-pin');
      expect(desktopRoute({ ...base, branchId: null, pinReset: true, me: multi(two) })).toBe('set-pin');
      const needsDetails = multi(two, { profile_completion_required: true });
      expect(desktopRoute({ ...base, branchId: null, me: needsDetails })).toBe('choose-branch');
      expect(desktopRoute({ ...base, branchId: 'b2', me: needsDetails })).toBe('details');
    });
  });
});
