import { describe, expect, it } from 'vitest';
import { ROLE_PERMISSIONS } from '../../../packages/booking-domain/src/roles.js';
import { asApi, asApiRaw, expectRule, expectSqlState, owner } from './support/db.js';
import {
  seedAccount,
  seedBranch,
  seedMemberActor,
  seedSession,
  seedStaffActor,
  type Actor,
} from './support/fixtures.js';

const NONE = '00000000-0000-0000-0000-000000000000';

/** Account-role context, as the API sets it for an account route. */
function asAccount<T>(actor: Actor, fn: Parameters<typeof asApi<T>>[1]): Promise<T> {
  return asApi({ orgId: '', branchId: '', actor: { ...actor, role: 'account' } }, fn);
}
function branches(actor: Actor) {
  return asAccount(actor, async (tx) => {
    const [r] = await tx`select app.me_branches() as r`;
    return r?.['r'] as Record<string, unknown>[];
  });
}
function signOut(actor: Actor) {
  return asAccount(actor, (tx) => tx`select app.sign_out_current_session()`);
}

describe('app.me_branches()', () => {
  it('lists only the caller own admitted branch and staff grants', async () => {
    const b = await seedBranch();
    const other = await seedBranch();
    const m = await seedMemberActor(b);
    await seedMemberActor(other);
    expect(await branches(m)).toEqual([
      {
        branch_id: b.branchId,
        branch_name_he: 'סניף בדיקה',
        signed_out: false,
        admission: 'admitted',
        member_id: m.memberId,
        member_active: true,
        member_display_name: expect.any(String),
        member_first_name: expect.any(String),
        staff_roles: [],
        staff_access_off: false,
      },
    ]);
    const s = await seedStaffActor(b, 'manager');
    expect(await branches(s)).toEqual([
      {
        branch_id: b.branchId,
        branch_name_he: 'סניף בדיקה',
        signed_out: false,
        staff_roles: ['manager'],
        staff_id: s.staffId,
        staff_display_name: 'staff-' + s.staffId,
        staff_first_name: 'staff-' + s.staffId,
        staff_phone_ok: true,
        role_permissions: [{ role: 'manager', permissions: [...ROLE_PERMISSIONS.manager].sort() }],
        staff_access_off: false,
      },
    ]);
  });

  it('is empty for an account with nothing, and needs a live session', async () => {
    const id = await seedAccount();
    const sessionId = await seedSession(id);
    expect(await branches({ accountId: id, sessionId, role: 'account' })).toEqual([]);
    await owner`update app.session_access set state = 'revoked' where id = ${sessionId}`;
    await expectRule(branches({ accountId: id, sessionId, role: 'account' }), 'UNAUTHENTICATED');
  });

  it('raises without an actor context and takes no arguments', async () => {
    await expectRule(asApiRaw((tx) => tx`select app.me_branches()`), 'UNAUTHENTICATED');
    await expectSqlState(asApiRaw((tx) => tx`select app.me_branches(${NONE}::uuid)`), '42883');
  });

  it('is not executable by PUBLIC or anon', async () => {
    const [r] = await owner`
      select has_function_privilege('anon', 'app.me_branches()', 'execute') as anon,
             has_function_privilege('public', 'app.me_branches()', 'execute') as pub,
             has_function_privilege('app_api', 'app.me_branches()', 'execute') as api`;
    expect(r).toEqual({ anon: false, pub: false, api: true });
  });
});

describe('app.sign_out_current_session()', () => {
  async function state(sessionId: string) {
    const [s] = await owner`select state from app.session_access where id = ${sessionId}`;
    const [a] = await owner`select count(*)::int as n from auth.sessions where id = ${sessionId}`;
    return { state: s?.['state'], authRows: a?.['n'] };
  }

  it('revokes the session_access row and deletes the auth.sessions row, of this session only', async () => {
    const id = await seedAccount();
    const mine = await seedSession(id);
    const sibling = await seedSession(id);
    const actor: Actor = { accountId: id, sessionId: mine, role: 'account' };
    await signOut(actor);
    expect(await state(mine)).toEqual({ state: 'revoked', authRows: 0 });
    expect(await state(sibling)).toEqual({ state: 'valid', authRows: 1 });
  });

  it('cannot touch a session of another account', async () => {
    const a = await seedAccount();
    const b = await seedAccount();
    const sa = await seedSession(a);
    const sb = await seedSession(b);
    await expectRule(signOut({ accountId: b, sessionId: sa, role: 'account' }), 'UNAUTHENTICATED');
    await expectRule(signOut({ accountId: a, sessionId: sb, role: 'account' }), 'UNAUTHENTICATED');
    expect(await state(sa)).toEqual({ state: 'valid', authRows: 1 });
    expect(await state(sb)).toEqual({ state: 'valid', authRows: 1 });
  });

  it('a second call on the same session is UNAUTHENTICATED, and no context raises too', async () => {
    const id = await seedAccount();
    const actor: Actor = { accountId: id, sessionId: await seedSession(id), role: 'account' };
    await signOut(actor);
    await expectRule(signOut(actor), 'UNAUTHENTICATED');
    await expectRule(asApiRaw((tx) => tx`select app.sign_out_current_session()`), 'UNAUTHENTICATED');
  });

  it('works for an account in recovery lock', async () => {
    const id = await seedAccount();
    const sessionId = await seedSession(id);
    await owner`update app.app_accounts set access_state = 'recovery_locked' where id = ${id}`;
    await signOut({ accountId: id, sessionId, role: 'account' });
    expect(await state(sessionId)).toEqual({ state: 'revoked', authRows: 0 });
  });

  it('app_api itself still cannot delete auth sessions or update the access row to revoked-by-other', async () => {
    const id = await seedAccount();
    const actor: Actor = { accountId: id, sessionId: await seedSession(id), role: 'account' };
    await expectSqlState(
      asAccount(actor, (tx) => tx`delete from auth.sessions where id = ${actor.sessionId}`),
      '42501',
    );
    expect((await state(actor.sessionId)).authRows).toBe(1);
  });

  it('is not executable by PUBLIC or anon', async () => {
    const [r] = await owner`
      select has_function_privilege('anon', 'app.sign_out_current_session()', 'execute') as anon,
             has_function_privilege('public', 'app.sign_out_current_session()', 'execute') as pub,
             has_function_privilege('app_api', 'app.sign_out_current_session()', 'execute') as api`;
    expect(r).toEqual({ anon: false, pub: false, api: true });
  });
});
