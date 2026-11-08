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
    phone_verification_required: false,
    verified_phone_e164: '+972500000000',
    desk_verification: null,
    branches: [{ branch_id: BRANCH, admission, staff_roles: staff }],
    capabilities: [],
    passkey_enrollment_available: false,
    ...over,
  } as unknown as Me;
}
const base = { session: true, pinReset: false, pilotBranchId: BRANCH };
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
  it('set_pin_comes_before_the_form_of_address', () => {
    expect(desktopRoute({ ...base, me: me({ profile_completion_required: true }) })).toBe('set-pin');
    expect(desktopRoute({ ...base, me: withPin({ profile_completion_required: true }) })).toBe('form-of-address');
  });
  it('ready_is_app', () => {
    expect(desktopRoute({ ...base, me: withPin({}, ['receptionist']) })).toBe('app');
    expect(desktopRoute({ ...base, me: withPin({}, ['manager'], 'pending') })).toBe('app');
  });
  it('phone_verification_required_no_longer_routes', () => {
    const open = { state: 'open' } as Me['desk_verification'];
    expect(desktopRoute({ ...base, me: withPin({ phone_verification_required: true }) })).toBe('app');
    expect(desktopRoute({ ...base, me: withPin({ phone_verification_required: true, desk_verification: open }) })).toBe('app');
  });
});
