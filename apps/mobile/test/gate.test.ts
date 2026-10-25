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
    desk_verification: null,
    branches: branch === null ? [] : [{ branch_id: BRANCH, staff_roles: [], ...branch }],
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
  it('D201: an open desk request goes to the desk-pending screen instead of the phone screen', () => {
    const desk = { state: 'open' as const, branch_id: BRANCH, phone_e164: '+972500009999', requested_at: '2026-10-23T08:00:00Z', reference: 'A1B2C3' };
    expect(nextRoute({ ...base, me: me({ phone_verification_required: true, desk_verification: desk }) })).toBe(
      '/desk-pending',
    );
    expect(nextRoute({ ...base, me: me({ phone_verification_required: true }) })).toBe('/phone');
    expect(shouldRedirect('/phone', '/desk-pending')).toBe(true);
    expect(shouldRedirect('/desk-pending', '/home')).toBe(true);
  });
  it('a declined desk request keeps the phone screen until the declined notice exists', () => {
    const declined = { state: 'declined' as const, decided_at: '2026-10-23T09:00:00Z' };
    expect(
      nextRoute({ ...base, me: me({ phone_verification_required: true, desk_verification: declined }) }),
    ).toBe('/phone');
  });
  it('an expired desk request sends the member to the phone screen', () => {
    const expired = { state: 'expired' as const, requested_at: '2026-10-22T09:00:00Z' };
    expect(
      nextRoute({ ...base, me: me({ phone_verification_required: true, desk_verification: expired }) }),
    ).toBe('/phone');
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
  it('D202: a manager whose phone is verified goes home straight away', () => {
    const m = me({ phone_verification_required: false }, { staff_roles: ['manager'] });
    expect(nextRoute({ ...base, me: m })).toBe('/home');
  });
  it('D202: staff without a verified phone go to the phone screen', () => {
    const m = me({ phone_verification_required: true }, { staff_roles: ['manager'] });
    expect(nextRoute({ ...base, me: m })).toBe('/phone');
  });
  it('a staff role goes home', () => {
    expect(nextRoute({ ...base, me: me({}, { staff_roles: ['receptionist'] }) })).toBe('/home');
  });
  it('member who is also a trainer goes home under either acting role', () => {
    const m = me({}, { admission: 'admitted', staff_roles: ['trainer'] });
    expect(nextRoute({ ...base, me: m, actingRole: 'trainer' })).toBe('/home');
    expect(nextRoute({ ...base, me: m, actingRole: 'member' })).toBe('/home');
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
  it('/branch-public is never redirected', () => {
    for (const target of ['/sign-in', '/phone', '/pending', '/home'] as const) {
      expect(shouldRedirect('/branch-public', target)).toBe(false);
    }
  });
  it('pulls a user out of the app when the gate says otherwise', () => {
    expect(shouldRedirect('/inbox/3', '/sign-in')).toBe(true);
    expect(shouldRedirect('/home', '/phone')).toBe(true);
  });
});
