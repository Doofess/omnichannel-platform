import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import { DATABASE_URL, expectSqlState, owner } from './support/db.js';
import {
  managerActor,
  seedAccount,
  seedBranch,
  seedBranchIn,
  seedMemberActor,
  seedStaffActor,
  type Actor,
  type Branch,
  randomPhone,
} from './support/fixtures.js';

type Ctx = { b: Branch; actor: Actor; role?: string };

/** Runs `fn` as `app_api` with the actor GUCs set (role defaults to the actor's own). */
async function inCtx<T>(c: Ctx, fn: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
  return (await owner.begin(async (tx) => {
    await tx`SET LOCAL ROLE app_api`;
    await tx`select set_config('app.org_id', ${c.b.orgId}, true)`;
    await tx`select set_config('app.branch_id', ${c.b.branchId}, true)`;
    await tx`select set_config('app.account_id', ${c.actor.accountId}, true)`;
    await tx`select set_config('app.session_id', ${c.actor.sessionId}, true)`;
    await tx`select set_config('app.acting_role', ${c.role ?? c.actor.role}, true)`;
    return fn(tx);
  })) as T;
}

async function hasRole(c: Ctx, role: string, write = false): Promise<boolean> {
  return inCtx(c, async (tx) => {
    const [r] = await tx`select app.actor_has_role(${role}::text, ${write}::boolean) as v`;
    return r?.['v'] as boolean;
  });
}

async function memberIdOf(c: Ctx): Promise<string | null> {
  return inCtx(c, async (tx) => {
    const [r] = await tx`select app.actor_member_id() as v`;
    return r?.['v'] as string | null;
  });
}

/** Connection URL for a login role (local-only passwords are set by global-setup). */
function roleUrl(user: string, password: string): string {
  const u = new URL(DATABASE_URL);
  u.username = user;
  u.password = password;
  return u.toString();
}

describe('authenticator role and verified actor context', () => {
  it('postgres owner has BYPASSRLS', async () => {
    const [pg] = await owner`select rolbypassrls from pg_roles where rolname = 'postgres'`;
    expect({ ...pg }).toEqual({ rolbypassrls: true });
    // every SECURITY DEFINER function in app is owned by a BYPASSRLS role
    const weak = await owner`
      select p.proname from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      join pg_roles r on r.oid = p.proowner
      where n.nspname = 'app' and p.prosecdef and not r.rolbypassrls`;
    expect(weak.length).toBe(0);
  });

  it('login roles are non-owner, non-bypass and can only reach app_api', async () => {
    const rows = await owner`
      select rolname, rolcanlogin, rolinherit, rolbypassrls, rolsuper
      from pg_roles where rolname in ('app_api_authenticator', 'app_operator') order by rolname`;
    expect(rows.map((r) => ({ ...r }))).toEqual([
      { rolname: 'app_api_authenticator', rolcanlogin: true, rolinherit: false, rolbypassrls: false, rolsuper: false },
      { rolname: 'app_operator', rolcanlogin: true, rolinherit: false, rolbypassrls: false, rolsuper: false },
    ]);
    const grants = await owner`
      select m.rolname as member from pg_auth_members am
      join pg_roles r on r.oid = am.roleid and r.rolname = 'app_api'
      join pg_roles m on m.oid = am.member
      where m.rolname in ('app_api_authenticator', 'app_operator') order by 1`;
    expect(grants.map((g) => g['member'])).toEqual(['app_api_authenticator', 'app_operator']);
  });

  it('authenticator cannot read app tables without SET ROLE', async () => {
    const sql = postgres(roleUrl('app_api_authenticator', 'local-only-app-api'), {
      max: 1,
      onnotice: () => {},
    });
    try {
      await expectSqlState(sql`select count(*) from app.customers`, '42501');
      // positive control: after SET ROLE the same read is allowed by privilege (RLS returns no rows)
      const rows = await sql.begin(async (tx) => {
        await tx`SET LOCAL ROLE app_api`;
        return tx`select count(*)::int as n from app.customers`;
      });
      expect({ ...rows[0] }).toEqual({ n: 0 });
    } finally {
      await sql.end({ timeout: 1 });
    }
  });

  it('branch_org returns org for known branch and null otherwise', async () => {
    const b = await seedBranch();
    const [known] = await owner`select app.branch_org(${b.branchId}::uuid) as org`;
    expect(known?.['org']).toBe(b.orgId);
    const [unknown] = await owner`select app.branch_org(${randomUUID()}::uuid) as org`;
    expect(unknown?.['org']).toBeNull();
    const [nul] = await owner`select app.branch_org(null::uuid) as org`;
    expect(nul?.['org']).toBeNull();
  });

  it('actor_has_role true for live assured manager', async () => {
    const b = await seedBranch();
    const mgr = await managerActor(b);
    expect(await hasRole({ b, actor: mgr }, 'manager')).toBe(true);
    expect(await hasRole({ b, actor: mgr }, 'manager', true)).toBe(true);
    // the same actor is not a trainer, and is nobody in another branch
    expect(await hasRole({ b, actor: mgr }, 'trainer')).toBe(false);
    const other = await seedBranchIn(b.orgId);
    expect(await hasRole({ b: other, actor: mgr }, 'manager')).toBe(false);
    // a read-only grant does not satisfy a write check
    const reader = await seedStaffActor(b, 'receptionist');
    expect(await hasRole({ b, actor: reader }, 'receptionist')).toBe(true);
    expect(await hasRole({ b, actor: reader }, 'receptionist', true)).toBe(false);
  });

  it('actor_has_role false when ctx_role differs', async () => {
    const b = await seedBranch();
    const mgr = await managerActor(b);
    expect(await hasRole({ b, actor: mgr }, 'manager')).toBe(true);
    for (const claimed of ['trainer', 'member', 'account', 'operator', '']) {
      expect(await hasRole({ b, actor: mgr, role: claimed }, 'manager')).toBe(false);
    }
    // a member account cannot claim a staff role it has no grant for
    const member = await seedMemberActor(b);
    expect(await hasRole({ b, actor: member, role: 'manager' }, 'manager')).toBe(false);
  });

  it('actor_has_role false when grant revoked', async () => {
    const b = await seedBranch();
    const mgr = await managerActor(b);
    expect(await hasRole({ b, actor: mgr }, 'manager')).toBe(true);
    await owner`
      update app.staff_role_grants set revoked_at = now()
      where staff_id = ${mgr.staffId!} and role = 'manager'`;
    expect(await hasRole({ b, actor: mgr }, 'manager')).toBe(false);
  });

  it('actor_has_role false when the staff phone differs from the verified phone (D202)', async () => {
    const b = await seedBranch();
    const mismatched = await seedStaffActor(b, 'manager', { write: true, staffPhone: randomPhone() });
    expect(await hasRole({ b, actor: mismatched }, 'manager')).toBe(false);
    const ok = await managerActor(b);
    expect(await hasRole({ b, actor: ok }, 'manager')).toBe(true);
    // staff_assurance no longer matters
    await owner`update app.session_access set staff_assurance = 'none' where id = ${ok.sessionId}`;
    expect(await hasRole({ b, actor: ok }, 'manager')).toBe(true);
  });

  it('actor_has_role false when session revoked', async () => {
    const b = await seedBranch();
    const mgr = await managerActor(b);
    expect(await hasRole({ b, actor: mgr }, 'manager')).toBe(true);
    await owner`update app.session_access set state = 'revoked' where id = ${mgr.sessionId}`;
    expect(await hasRole({ b, actor: mgr }, 'manager')).toBe(false);
  });

  it('actor_has_role false when session expired or unknown', async () => {
    const b = await seedBranch();
    const mgr = await managerActor(b);
    await owner`
      update app.session_access set signed_in_at = now() - interval '2 days',
                                    expires_at = now() - interval '1 second'
      where id = ${mgr.sessionId}`;
    expect(await hasRole({ b, actor: mgr }, 'manager')).toBe(false);
    const other = await managerActor(b);
    expect(await hasRole({ b, actor: other }, 'manager')).toBe(true);
    expect(await hasRole({ b, actor: { ...other, sessionId: randomUUID() } }, 'manager')).toBe(false);
    // a live session of another account does not authenticate this account
    const third = await managerActor(b);
    expect(await hasRole({ b, actor: { ...other, sessionId: third.sessionId } }, 'manager')).toBe(false);
  });

  it('actor_has_role false when epoch bumped', async () => {
    const b = await seedBranch();
    const mgr = await managerActor(b);
    expect(await hasRole({ b, actor: mgr }, 'manager')).toBe(true);
    await owner`update app.app_accounts set security_epoch = security_epoch + 1 where id = ${mgr.accountId}`;
    expect(await hasRole({ b, actor: mgr }, 'manager')).toBe(false);
  });

  it("actor_has_role false when access_state='recovery_locked'", async () => {
    const b = await seedBranch();
    const mgr = await managerActor(b);
    expect(await hasRole({ b, actor: mgr }, 'manager')).toBe(true);
    await owner`update app.app_accounts set access_state = 'recovery_locked' where id = ${mgr.accountId}`;
    expect(await hasRole({ b, actor: mgr }, 'manager')).toBe(false);
  });

  it('actor_has_role false when the staff member is not active', async () => {
    const b = await seedBranch();
    const mgr = await managerActor(b);
    expect(await hasRole({ b, actor: mgr }, 'manager')).toBe(true);
    await owner`update app.staff_members set state = 'disabled' where id = ${mgr.staffId!}`;
    expect(await hasRole({ b, actor: mgr }, 'manager')).toBe(false);
  });

  it('actor_is_staff follows the claimed staff role and its write flag', async () => {
    const b = await seedBranch();
    const rec = await seedStaffActor(b, 'receptionist');
    const mgr = await managerActor(b);
    const isStaff = (c: Ctx, write: boolean) =>
      inCtx(c, async (tx) => {
        const [r] = await tx`select app.actor_is_staff(${write}::boolean) as v`;
        return r?.['v'] as boolean;
      });
    expect(await isStaff({ b, actor: rec }, false)).toBe(true);
    expect(await isStaff({ b, actor: rec }, true)).toBe(false);
    expect(await isStaff({ b, actor: mgr }, true)).toBe(true);
    // non-staff and operator roles are never staff
    const member = await seedMemberActor(b);
    expect(await isStaff({ b, actor: member }, false)).toBe(false);
    expect(await isStaff({ b, actor: mgr, role: 'operator' }, false)).toBe(false);
  });

  it('actor_member_id null after binding revoked', async () => {
    const b = await seedBranch();
    const member = await seedMemberActor(b);
    expect(await memberIdOf({ b, actor: member })).toBe(member.memberId);
    // only the member role in the bound branch resolves a member id
    expect(await memberIdOf({ b, actor: member, role: 'account' })).toBeNull();
    const other = await seedBranchIn(b.orgId);
    expect(await memberIdOf({ b: other, actor: member })).toBeNull();
    await owner`
      update app.member_auth_bindings set revoked_at = now(), revocation_reason = 'test'
      where account_id = ${member.accountId}`;
    expect(await memberIdOf({ b, actor: member })).toBeNull();
  });

  it('actor_member_id null when session is revoked', async () => {
    const b = await seedBranch();
    const member = await seedMemberActor(b);
    expect(await memberIdOf({ b, actor: member })).toBe(member.memberId);
    await owner`update app.session_access set state = 'revoked' where id = ${member.sessionId}`;
    expect(await memberIdOf({ b, actor: member })).toBeNull();
  });

  it('every helper returns false or null when the context is unset', async () => {
    const rows = await owner.begin(async (tx) => {
      await tx`SET LOCAL ROLE app_api`;
      return tx`
        select app.actor_session_ok() as session_ok, app.actor_staff_id() as staff_id,
               app.actor_has_role('manager', false) as has_role, app.actor_is_staff(false) as is_staff,
               app.actor_member_id() as member_id, app.ctx_session() as ctx_session,
               app.ctx_role() as ctx_role, app.ctx_operator() as ctx_operator`;
    });
    expect({ ...rows[0] }).toEqual({
      session_ok: false,
      staff_id: null,
      has_role: false,
      is_staff: false,
      member_id: null,
      ctx_session: null,
      ctx_role: null,
      ctx_operator: null,
    });
  });

  it('auth_session_is_live checks auth.sessions', async () => {
    const accountId = await seedAccount();
    const otherAccountId = await seedAccount();
    const sessionId = randomUUID();
    const live = (userId: string) =>
      owner.begin(async (tx) => {
        await tx`SET LOCAL ROLE app_api`;
        const [r] = await tx`select app.auth_session_is_live(${sessionId}::uuid, ${userId}::uuid) as v`;
        return r?.['v'] as boolean;
      });
    expect(await live(accountId)).toBe(false);
    await owner`insert into auth.sessions (id, user_id) values (${sessionId}, ${accountId})`;
    expect(await live(accountId)).toBe(true);
    expect(await live(otherAccountId)).toBe(false);
    await owner`update auth.sessions set not_after = now() - interval '1 second' where id = ${sessionId}`;
    expect(await live(accountId)).toBe(false);
    await owner`update auth.sessions set not_after = now() + interval '1 hour' where id = ${sessionId}`;
    expect(await live(accountId)).toBe(true);
    await owner`delete from auth.sessions where id = ${sessionId}`;
    expect(await live(accountId)).toBe(false);
  });
});
