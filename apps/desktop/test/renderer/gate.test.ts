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
const base = { session: true, desktopCodeDone: true, pilotBranchId: BRANCH };

describe('desktopRoute', () => {
  it('no session goes to sign-in', () => {
    expect(desktopRoute({ ...base, session: false, me: me() })).toBe('sign-in');
  });
  it('no me yet is loading', () => {
    expect(desktopRoute({ ...base, me: undefined })).toBe('loading');
  });
  it('an unverified phone goes to the phone step', () => {
    expect(desktopRoute({ ...base, desktopCodeDone: false, me: me({ phone_verification_required: true }) })).toBe('phone');
  });
  it('an open desk request goes to desk pending', () => {
    const open = { state: 'open' } as Me['desk_verification'];
    expect(desktopRoute({ ...base, me: me({ phone_verification_required: true, desk_verification: open }) })).toBe('desk-pending');
  });
  it('a declined desk request goes back to the phone step', () => {
    const declined = { state: 'declined' } as Me['desk_verification'];
    expect(desktopRoute({ ...base, me: me({ phone_verification_required: true, desk_verification: declined }) })).toBe('phone');
  });
  it('a verified phone without the desktop code asks for the code', () => {
    expect(desktopRoute({ ...base, desktopCodeDone: false, me: me() })).toBe('code');
  });
  it('the code comes before the form of address', () => {
    expect(desktopRoute({ ...base, desktopCodeDone: false, me: me({ profile_completion_required: true }) })).toBe('code');
  });
  it('a missing form of address goes to that step', () => {
    expect(desktopRoute({ ...base, me: me({ profile_completion_required: true }) })).toBe('form-of-address');
  });
  it('no roles at the pilot branch is pending', () => {
    expect(desktopRoute({ ...base, me: me({}, [], 'pending') })).toBe('pending');
    expect(desktopRoute({ ...base, me: me({ branches: [] }) })).toBe('pending');
  });
  it('member-only account goes to staff-only', () => {
    expect(desktopRoute({ ...base, me: me({}, []) })).toBe('staff-only');
  });
  it('a member-only account never reaches the code screen (it would send a paid code)', () => {
    expect(desktopRoute({ ...base, desktopCodeDone: false, me: me({}, []) })).toBe('staff-only');
  });
  it('an unadmitted account never reaches the code screen', () => {
    expect(desktopRoute({ ...base, desktopCodeDone: false, me: me({}, [], 'pending') })).toBe('pending');
    expect(desktopRoute({ ...base, desktopCodeDone: false, me: me({ branches: [] }) })).toBe('pending');
  });
  it('a staff role opens the app', () => {
    expect(desktopRoute({ ...base, me: me({}, ['receptionist']) })).toBe('app');
    expect(desktopRoute({ ...base, me: me({}, ['manager'], 'pending') })).toBe('app');
  });
  it('quick sign-in skips the code screen', () => {
    // A quick sign-in already proved the phone, so the App marks the code done and the first route is the app.
    expect(desktopRoute({ ...base, desktopCodeDone: true, me: me() })).toBe('app');
  });
  it('no data screen shows before the code', () => {
    for (const desktopCodeDone of [false]) {
      expect(['code', 'phone', 'desk-pending', 'loading', 'sign-in']).toContain(desktopRoute({ ...base, desktopCodeDone, me: me() }));
    }
  });
});
