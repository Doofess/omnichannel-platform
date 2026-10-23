import type { Me } from '@omni/api-contract';
import { nextRoute, rolesAt, shouldRedirect } from '../src/gate';

const BRANCH = 'branch-1';

function me(over: Partial<Me> = {}, branch: Partial<Me['branches'][number]> | null = {}): Me {
  return {
    account_id: 'a1',
    account_version: 1,
    language: 'he',
    profile_completion_required: false,
    phone_verification_required: false,
    verified_phone_e164: null,
    branches: branch === null ? [] : [{ branch_id: BRANCH, staff_roles: [], staff_step_up_required: false, ...branch }],
    capabilities: [],
    passkey_enrollment_available: false,
    ...over,
  };
}

const base = { session: true, pilotBranchId: BRANCH, actingRole: null } as const;

describe('nextRoute', () => {
  it('no session goes to sign-in, even with a cached me', () => {
    expect(nextRoute({ ...base, session: false, me: me() })).toBe('/sign-in');
  });
  it('me undefined is loading', () => {
    expect(nextRoute({ ...base, me: undefined })).toBe('loading');
  });
  it('phone verification comes first', () => {
    const m = me({ phone_verification_required: true, profile_completion_required: true }, { admission: 'admitted' });
    expect(nextRoute({ ...base, me: m })).toBe('/phone');
  });
  it('profile completion comes after the phone and before admission', () => {
    expect(nextRoute({ ...base, me: me({ profile_completion_required: true }, { admission: 'admitted' }) })).toBe(
      '/form-of-address',
    );
    expect(nextRoute({ ...base, me: me({ profile_completion_required: true }) })).toBe('/form-of-address');
  });
  it('no roles at the pilot branch goes to pending', () => {
    expect(nextRoute({ ...base, me: me() })).toBe('/pending');
    expect(nextRoute({ ...base, me: me({}, null) })).toBe('/pending');
    expect(nextRoute({ ...base, me: me({}, { branch_id: 'other', admission: 'admitted' }) })).toBe('/pending');
  });
  it('pending admission and no staff roles goes to pending', () => {
    expect(nextRoute({ ...base, me: me({}, { admission: 'pending' }) })).toBe('/pending');
  });
  it('revoked admission goes to pending', () => {
    expect(nextRoute({ ...base, me: me({}, { admission: 'revoked' }) })).toBe('/pending');
  });
  it('an unknown future admission value is not admitted', () => {
    expect(nextRoute({ ...base, me: me({}, { admission: 'suspended' }) })).toBe('/pending');
  });
  it('an admitted member goes home', () => {
    expect(nextRoute({ ...base, me: me({}, { admission: 'admitted' }) })).toBe('/home');
  });
  it('a staff role with step-up required goes to staff step-up', () => {
    const m = me({}, { staff_roles: ['receptionist'], staff_step_up_required: true });
    expect(nextRoute({ ...base, me: m })).toBe('/staff-step-up');
  });
  it('a staff role without step-up goes home', () => {
    expect(nextRoute({ ...base, me: me({}, { staff_roles: ['receptionist'] }) })).toBe('/home');
  });
  it('member who is also a trainer: the acting role decides', () => {
    const m = me({}, { admission: 'admitted', staff_roles: ['trainer'], staff_step_up_required: true });
    expect(nextRoute({ ...base, me: m, actingRole: 'trainer' })).toBe('/staff-step-up');
    expect(nextRoute({ ...base, me: m, actingRole: 'member' })).toBe('/home');
  });
  it('without a stored acting role the default staff role is used', () => {
    const m = me({}, { admission: 'admitted', staff_roles: ['trainer'], staff_step_up_required: true });
    expect(nextRoute({ ...base, me: m })).toBe('/staff-step-up');
  });
  it('a stored acting role that is no longer held falls back to the default', () => {
    const m = me({}, { admission: 'admitted', staff_roles: ['trainer'], staff_step_up_required: true });
    expect(nextRoute({ ...base, me: m, actingRole: 'manager' })).toBe('/staff-step-up');
  });
});

describe('rolesAt', () => {
  it('lists member for an admitted account, then the staff roles', () => {
    expect(rolesAt(me({}, { admission: 'admitted', staff_roles: ['trainer'] }), BRANCH)).toEqual(['member', 'trainer']);
  });
  it('is empty for a missing branch entry', () => {
    expect(rolesAt(me({}, null), BRANCH)).toEqual([]);
  });
  it('ignores unknown future staff roles', () => {
    expect(rolesAt(me({}, { staff_roles: ['trainer', 'janitor'] }), BRANCH)).toEqual(['trainer']);
  });
});

describe('shouldRedirect', () => {
  it('moves between gate screens and off the entry route', () => {
    expect(shouldRedirect('/sign-in', '/phone')).toBe(true);
    expect(shouldRedirect('/', '/home')).toBe(true);
    expect(shouldRedirect('/phone', '/home')).toBe(true);
    expect(shouldRedirect('/phone', '/phone')).toBe(false);
  });
  it('leaves a signed-in user alone inside the app', () => {
    expect(shouldRedirect('/home', '/home')).toBe(false);
    expect(shouldRedirect('/inbox/3', '/home')).toBe(false);
  });
  it('pulls a user out of the app when the gate says otherwise', () => {
    expect(shouldRedirect('/inbox/3', '/sign-in')).toBe(true);
    expect(shouldRedirect('/home', '/staff-step-up')).toBe(true);
  });
});
