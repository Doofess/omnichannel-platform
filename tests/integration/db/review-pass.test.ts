import { randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import { type ApiContext, applyApiContext, asApi, expectRule, expectSqlState, owner } from './support/db.js';
import {
  randomPhone,
  seedAccount,
  seedBranch,
  seedMemberActor,
  seedPeriod,
  seedSession,
  seedStaffActor,
  type Actor,
  type Branch,
} from './support/fixtures.js';

// Review fix pass: session/account security state is written only by DEFINER functions, the five config
// DELETE policies are role-scoped, and audit rows are bound to the acting identity.

const account = (a: Actor): ApiContext => ({ orgId: '', branchId: '', actor: { ...a, role: 'account' } });
const ctxOf = (b: Branch, actor: Actor): ApiContext => ({ orgId: b.orgId, branchId: b.branchId, actor });

async function expire(sessionId: string): Promise<void> {
  await owner`
    update app.session_access
    set signed_in_at = now() - interval '2 days', expires_at = now() - interval '1 day'
    where id = ${sessionId}`;
}

describe('session_access and app_accounts: no direct writes of security state', () => {
  it('app_api may update only the preference columns of app_accounts and nothing of session_access', async () => {
    const [r] = await owner`
      select
        (select coalesce(array_agg(a.attname::text order by a.attname), '{}')
           from pg_attribute a
          where a.attrelid = 'app.app_accounts'::regclass and a.attnum > 0 and not a.attisdropped
            and has_column_privilege('app_api', 'app.app_accounts', a.attname, 'UPDATE')) as account_cols,
        (select coalesce(array_agg(a.attname::text), '{}')
           from pg_attribute a
          where a.attrelid = 'app.session_access'::regclass and a.attnum > 0 and not a.attisdropped
            and has_column_privilege('app_api', 'app.session_access', a.attname, 'UPDATE')) as session_cols`;
    expect(r?.['account_cols']).toEqual(['form_of_address', 'preferred_language']);
    expect(r?.['session_cols']).toEqual([]);
  });

  it('a live session cannot raise its own assurance or move the account epoch, phone or state', async () => {
    const b = await seedBranch();
    const s = await seedStaffActor(b, 'manager', { write: true, assurance: 'none' });
    const ctx = account(s);
    const run = (stmt: (tx: postgres.TransactionSql) => Promise<unknown>) => expectSqlState(asApi(ctx, stmt), '42501');
    await run((tx) => tx`update app.session_access set staff_assurance = 'sms' where id = app.ctx_session()`);
    await run((tx) => tx`update app.session_access set expires_at = now() + interval '90 days' where id = app.ctx_session()`);
    await run((tx) => tx`update app.session_access set state = 'valid' where id = app.ctx_session()`);
    await run((tx) => tx`update app.app_accounts set security_epoch = security_epoch + 1 where id = app.ctx_account()`);
    await run((tx) => tx`update app.app_accounts set access_state = 'enabled' where id = app.ctx_account()`);
    await run((tx) => tx`update app.app_accounts set phone_proof_revision = 9 where id = app.ctx_account()`);
    await run((tx) => tx`update app.app_accounts set verified_phone_e164 = '+972500000001', phone_verified_at = now() where id = app.ctx_account()`);
    const [row] = await owner`select staff_assurance from app.session_access where id = ${s.sessionId}`;
    expect(row?.['staff_assurance']).toBe('none');
  });

  it('a live session still edits its own preferences', async () => {
    const id = await seedAccount();
    const sessionId = await seedSession(id);
    const rows = await asApi(
      account({ accountId: id, sessionId, role: 'account' }),
      (tx) => tx`update app.app_accounts set preferred_language = 'en', form_of_address = 'feminine'
                 where id = app.ctx_account() returning version::int as v`,
    );
    expect(rows).toHaveLength(1);
  });

  it('an expired session cannot edit preferences (app_accounts update policy)', async () => {
    const id = await seedAccount();
    const sessionId = await seedSession(id);
    await expire(sessionId);
    const rows = await asApi(
      account({ accountId: id, sessionId, role: 'account' }),
      (tx) => tx`update app.app_accounts set preferred_language = 'en' where id = app.ctx_account() returning id`,
    );
    expect(rows).toHaveLength(0);
  });

  // The session_access UPDATE policy is the second fence behind the column grant. Grant a column inside a
  // rolled-back transaction to prove the policy itself refuses a dead session and allows a live one.
  async function updateWithGrant(a: Actor): Promise<number> {
    class Rollback extends Error {}
    let n = -1;
    try {
      await owner.begin(async (tx) => {
        await tx`grant update (phone_proof_revision) on app.session_access to app_api`;
        await tx`set local role app_api`;
        await applyApiContext(tx, account(a));
        const rows = await tx`update app.session_access set phone_proof_revision = phone_proof_revision
                              where id = app.ctx_session() returning id`;
        n = rows.length;
        throw new Rollback();
      });
    } catch (e) {
      if (!(e instanceof Rollback)) throw e;
    }
    return n;
  }

  it('the session_access update policy needs a live session', async () => {
    const id = await seedAccount();
    const live = await seedSession(id);
    expect(await updateWithGrant({ accountId: id, sessionId: live, role: 'account' })).toBe(1);
    const dead = await seedSession(id);
    await expire(dead);
    expect(await updateWithGrant({ accountId: id, sessionId: dead, role: 'account' })).toBe(0);
  });
});

/** A challenge row as the API leaves it after a successful code check. */
async function challenge(
  a: Actor,
  o: {
    purpose: 'phone_attach' | 'staff_step_up';
    state?: 'open' | 'verified';
    phone?: string;
    branchId?: string | null;
    ageMinutes?: number;
    sessionId?: string;
  },
): Promise<string> {
  const id = randomUUID();
  await owner`
    insert into app.sms_challenges
      (id, account_id, session_id, purpose, branch_id, phone_e164, state, expires_at, resend_after, updated_at)
    values (${id}, ${a.accountId}, ${o.sessionId ?? a.sessionId}, ${o.purpose}, ${o.branchId ?? null},
            ${o.phone ?? randomPhone()}, ${o.state ?? 'verified'}, now() + interval '5 minutes', now(),
            now() - make_interval(mins => ${o.ageMinutes ?? 0}))`;
  return id;
}

const privileges = (fn: string) => owner`
  select has_function_privilege('public', ${fn}, 'execute') as pub,
         has_function_privilege('anon', ${fn}, 'execute') as anon,
         has_function_privilege('app_api', ${fn}, 'execute') as api,
         (select prosecdef from pg_proc where oid = ${fn}::regprocedure) as def,
         (select proconfig from pg_proc where oid = ${fn}::regprocedure) as cfg`;

describe('app.complete_staff_step_up(challenge)', () => {
  const call = (a: Actor, id: string) =>
    asApi(account(a), async (tx) => {
      await tx`select app.complete_staff_step_up(${id}::uuid)`;
    });
  const assurance = async (sessionId: string) => {
    const [r] = await owner`select staff_assurance as a, assured_at from app.session_access where id = ${sessionId}`;
    return r;
  };

  it('raises the session assurance for a verified challenge and a live grant', async () => {
    const b = await seedBranch();
    const s = await seedStaffActor(b, 'trainer', { assurance: 'none' });
    await call(s, await challenge(s, { purpose: 'staff_step_up', branchId: b.branchId }));
    const r = await assurance(s.sessionId);
    expect(r?.['a']).toBe('sms');
    expect(r?.['assured_at']).not.toBeNull();
  });

  it('refuses an open, foreign-session, wrong-purpose, stale or unknown challenge', async () => {
    const b = await seedBranch();
    const s = await seedStaffActor(b, 'trainer', { assurance: 'none' });
    const other = await seedSession(s.accountId);
    const bad = [
      await challenge(s, { purpose: 'staff_step_up', branchId: b.branchId, state: 'open' }),
      await challenge(s, { purpose: 'staff_step_up', branchId: b.branchId, sessionId: other }),
      await challenge(s, { purpose: 'phone_attach' }),
      await challenge(s, { purpose: 'staff_step_up', branchId: b.branchId, ageMinutes: 30 }),
      randomUUID(),
    ];
    for (const id of bad) await expectRule(call(s, id), 'CHALLENGE_INVALID');
    expect((await assurance(s.sessionId))?.['a']).toBe('none');
  });

  it('refuses a challenge of another account', async () => {
    const b = await seedBranch();
    const s = await seedStaffActor(b, 'trainer', { assurance: 'none' });
    const t = await seedStaffActor(b, 'trainer', { assurance: 'none' });
    const id = await challenge(t, { purpose: 'staff_step_up', branchId: b.branchId });
    await expectRule(call(s, id), 'CHALLENGE_INVALID');
  });

  it('judges the grant now: a revoked grant is STAFF_GRANT_REQUIRED', async () => {
    const b = await seedBranch();
    const s = await seedStaffActor(b, 'trainer', { assurance: 'none' });
    const id = await challenge(s, { purpose: 'staff_step_up', branchId: b.branchId });
    await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${s.staffId!}`;
    await expectRule(call(s, id), 'STAFF_GRANT_REQUIRED');
    expect((await assurance(s.sessionId))?.['a']).toBe('none');
  });

  it('needs a live session', async () => {
    const b = await seedBranch();
    const s = await seedStaffActor(b, 'trainer', { assurance: 'none' });
    const id = await challenge(s, { purpose: 'staff_step_up', branchId: b.branchId });
    await expire(s.sessionId);
    await expectRule(call(s, id), 'UNAUTHENTICATED');
    expect((await assurance(s.sessionId))?.['a']).toBe('none');
  });

  it('is executable by app_api only, SECURITY DEFINER with an empty search_path', async () => {
    const [r] = await privileges('app.complete_staff_step_up(uuid)');
    expect(r).toMatchObject({ pub: false, anon: false, api: true, def: true });
    expect(r?.['cfg']).toContain('search_path=""');
  });
});

describe('app.complete_phone_attach(challenge)', () => {
  const call = (a: Actor, id: string) =>
    asApi(account(a), async (tx) => {
      const [r] = await tx`select app.complete_phone_attach(${id}::uuid) as rev`;
      return Number(r?.['rev']);
    });
  const state = async (a: Actor) => {
    const [r] = await owner`
      select ac.verified_phone_e164 as phone, ac.phone_proof_revision::int as account_rev,
             s.phone_proof_revision::int as session_rev
      from app.app_accounts ac join app.session_access s on s.account_id = ac.id
      where ac.id = ${a.accountId} and s.id = ${a.sessionId}`;
    return r;
  };
  const fresh = async (): Promise<Actor> => {
    const id = await seedAccount();
    return { accountId: id, sessionId: await seedSession(id), role: 'account' };
  };

  it('binds the challenge phone and moves the account and session proof revision', async () => {
    const a = await fresh();
    const phone = randomPhone();
    expect(await call(a, await challenge(a, { purpose: 'phone_attach', phone }))).toBe(1);
    expect(await state(a)).toMatchObject({ phone, account_rev: 1, session_rev: 1 });
  });

  it('a held phone can be re-proved but not swapped (PHONE_CHANGE_NOT_ALLOWED)', async () => {
    const a = await fresh();
    const phone = randomPhone();
    await call(a, await challenge(a, { purpose: 'phone_attach', phone }));
    expect(await call(a, await challenge(a, { purpose: 'phone_attach', phone }))).toBe(2);
    await expectRule(
      call(a, await challenge(a, { purpose: 'phone_attach', phone: randomPhone() })),
      'PHONE_CHANGE_NOT_ALLOWED',
    );
    expect(await state(a)).toMatchObject({ phone, account_rev: 2 });
  });

  it('refuses an open, foreign-session, wrong-purpose, stale or unknown challenge', async () => {
    const a = await fresh();
    const b = await seedBranch();
    const otherSession = await seedSession(a.accountId);
    const bad = [
      await challenge(a, { purpose: 'phone_attach', state: 'open' }),
      await challenge(a, { purpose: 'phone_attach', sessionId: otherSession }),
      await challenge(a, { purpose: 'staff_step_up', branchId: b.branchId }),
      await challenge(a, { purpose: 'phone_attach', ageMinutes: 30 }),
      randomUUID(),
    ];
    for (const id of bad) await expectRule(call(a, id), 'CHALLENGE_INVALID');
    expect(await state(a)).toMatchObject({ phone: null, account_rev: 0 });
  });

  it('needs a live session', async () => {
    const a = await fresh();
    const id = await challenge(a, { purpose: 'phone_attach' });
    await expire(a.sessionId);
    await expectRule(call(a, id), 'UNAUTHENTICATED');
    expect(await state(a)).toMatchObject({ phone: null, account_rev: 0 });
  });

  it('is executable by app_api only, SECURITY DEFINER with an empty search_path', async () => {
    const [r] = await privileges('app.complete_phone_attach(uuid)');
    expect(r).toMatchObject({ pub: false, anon: false, api: true, def: true });
    expect(r?.['cfg']).toContain('search_path=""');
  });
});

describe('config DELETE policies are role-scoped', () => {
  const del = (ctx: ApiContext, table: string, id: string) =>
    asApi(ctx, async (tx) => {
      const rows = await tx.unsafe(`delete from app.${table} where id = '${id}' returning id`);
      return rows.length;
    });

  it('opening hours and special hours deletes are manager-only', async () => {
    const b = await seedBranch();
    const receptionist = await seedStaffActor(b, 'receptionist', { write: true });
    const manager = await seedStaffActor(b, 'manager', { write: true });
    const [oh] = await owner`
      insert into app.branch_opening_hours (organization_id, branch_id, weekday, local_start, local_end)
      values (${b.orgId}, ${b.branchId}, 2, '08:00', '12:00') returning id`;
    const [sh] = await owner`
      insert into app.branch_special_hours (organization_id, branch_id, local_date, closed)
      values (${b.orgId}, ${b.branchId}, '2027-03-01', true) returning id`;
    const opening = oh?.['id'] as string;
    const special = sh?.['id'] as string;
    expect(await del(ctxOf(b, receptionist), 'branch_opening_hours', opening)).toBe(0);
    expect(await del(ctxOf(b, receptionist), 'branch_special_hours', special)).toBe(0);
    expect(await del(ctxOf(b, manager), 'branch_opening_hours', opening)).toBe(1);
    expect(await del(ctxOf(b, manager), 'branch_special_hours', special)).toBe(1);
  });

  it('special-hour window deletes are manager-only', async () => {
    const b = await seedBranch();
    const receptionist = await seedStaffActor(b, 'receptionist', { write: true });
    const manager = await seedStaffActor(b, 'manager', { write: true });
    // an open special date with a window, built in one transaction so the deferred check passes
    const sid = randomUUID();
    const wid = randomUUID();
    await owner.begin(async (tx) => {
      await tx`insert into app.branch_special_hours (id, organization_id, branch_id, local_date, closed)
               values (${sid}, ${b.orgId}, ${b.branchId}, '2027-05-02', false)`;
      await tx`insert into app.branch_special_hour_windows
                 (id, organization_id, branch_id, special_hours_id, local_start, local_end)
               values (${wid}, ${b.orgId}, ${b.branchId}, ${sid}, '10:00', '14:00')`;
    });
    expect(await del(ctxOf(b, receptionist), 'branch_special_hour_windows', wid)).toBe(0);
    // the deferred parent/window check passes once the parent row goes in the same transaction
    const n = await asApi(ctxOf(b, manager), async (tx) => {
      const rows = await tx`delete from app.branch_special_hour_windows where id = ${wid} returning id`;
      await tx`delete from app.branch_special_hours where id = ${sid}`;
      return rows.length;
    });
    expect(n).toBe(1);
  });

  /** A provider staff member (with account and session), their profile, a template and a period. */
  async function providerWorld(b: Branch) {
    const provider = await seedStaffActor(b, 'trainer', { write: true });
    const profileId = randomUUID();
    await owner`
      insert into app.provider_profiles (id, organization_id, branch_id, staff_id, provider_kind, enabled, whatsapp_opt_in)
      values (${profileId}, ${b.orgId}, ${b.branchId}, ${provider.staffId!}, 'trainer', true, false)`;
    const templateId = randomUUID();
    await owner`
      insert into app.availability_templates (id, organization_id, branch_id, provider_profile_id, period_kind)
      values (${templateId}, ${b.orgId}, ${b.branchId}, ${profileId}, 'weekly')`;
    const periodId = await seedPeriod(b, profileId, '2027-06-06');
    const mk = async (table: 'availability_template_windows' | 'availability_override_windows') => {
      const parent = table === 'availability_template_windows' ? 'template_id' : 'period_id';
      const parentId = table === 'availability_template_windows' ? templateId : periodId;
      const [r] = await owner.unsafe(
        `insert into app.${table} (organization_id, branch_id, ${parent}, day_offset, local_start, local_end)
         values ('${b.orgId}', '${b.branchId}', '${parentId}', 1, '09:00', '12:00') returning id`,
      );
      return r?.['id'] as string;
    };
    return { provider, mk };
  }

  for (const table of ['availability_template_windows', 'availability_override_windows'] as const) {
    it(`${table}: only the owning provider or a manager can delete`, async () => {
      const b = await seedBranch();
      const w = await providerWorld(b);
      const otherProvider = await seedStaffActor(b, 'trainer', { write: true });
      const receptionist = await seedStaffActor(b, 'receptionist', { write: true });
      const manager = await seedStaffActor(b, 'manager', { write: true });
      const id = await w.mk(table);
      expect(await del(ctxOf(b, otherProvider), table, id)).toBe(0);
      expect(await del(ctxOf(b, receptionist), table, id)).toBe(0);
      expect(await del(ctxOf(b, w.provider), table, id)).toBe(1);
      const id2 = await w.mk(table);
      expect(await del(ctxOf(b, manager), table, id2)).toBe(1);
    });
  }
});

describe('audit_log insert is bound to the acting identity', () => {
  type Fields = {
    user?: string | null;
    staff?: string | null;
    role?: string;
    session?: string | null;
    operator?: string | null;
  };
  const insert = (ctx: ApiContext, o: Fields) =>
    asApi(ctx, async (tx) => {
      await tx`
        insert into app.audit_log
          (organization_id, branch_id, subject_kind, subject_id, action, actor_user_id, actor_staff_id, actor_role,
           actor_session_id, actor_operator_id)
        values (${ctx.orgId}, ${ctx.branchId}, 'appointment', ${randomUUID()}, 'appointment.cancel',
                ${o.user === undefined ? ctx.actor.accountId : o.user},
                ${o.staff === undefined ? (ctx.actor.staffId ?? null) : o.staff},
                ${o.role ?? ctx.actor.role},
                ${o.session === undefined ? ctx.actor.sessionId : o.session},
                ${o.operator ?? null})`;
    });

  it('accepts a row naming the real staff actor, and a member row with no staff id', async () => {
    const b = await seedBranch();
    const m = await seedStaffActor(b, 'manager', { write: true });
    await insert(ctxOf(b, m), {});
    const member = await seedMemberActor(b);
    await insert(ctxOf(b, member), {});
  });

  it('refuses a forged account, role, staff, session or operator', async () => {
    const b = await seedBranch();
    const m = await seedStaffActor(b, 'manager', { write: true });
    const other = await seedStaffActor(b, 'manager', { write: true });
    const ctx = ctxOf(b, m);
    const refused = (o: Fields) => expectSqlState(insert(ctx, o), '42501');
    await refused({ user: other.accountId });
    await refused({ user: null });
    await refused({ role: 'system' });
    await refused({ role: 'trainer' });
    await refused({ staff: other.staffId! });
    await refused({ staff: null });
    await refused({ session: other.sessionId });
    await refused({ session: null });
    await refused({ operator: randomUUID() });
  });
});

// ---------------------------------------------------------------------------------------------------------
// Second review pass.

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

describe('session_access and app_accounts: no direct INSERT of security state (A)', () => {
  it('app_api holds no INSERT privilege on either table, on any column', async () => {
    const [r] = await owner`
      select has_any_column_privilege('app_api', 'app.session_access', 'INSERT') as session_insert,
             has_any_column_privilege('app_api', 'app.app_accounts', 'INSERT') as account_insert`;
    expect(r).toMatchObject({ session_insert: false, account_insert: false });
  });

  it('a pre-assured session cannot be inserted', async () => {
    const id = await seedAccount();
    const a: Actor = { accountId: id, sessionId: randomUUID(), role: 'account' };
    await expectSqlState(
      asApi(account(a), (tx) => tx`
        insert into app.session_access
          (id, account_id, security_epoch, signed_in_at, phone_proof_revision, staff_assurance, assured_at, expires_at)
        values (${a.sessionId}, ${id}, 0, now(), 0, 'sms', now(), now() + interval '90 days')`),
      '42501',
    );
    expect(await owner`select 1 from app.session_access where id = ${a.sessionId}`).toHaveLength(0);
  });

  it('an account with a pre-verified phone or a forged security state cannot be inserted', async () => {
    const cases: [string, string][] = [
      ['verified_phone_e164, phone_verified_at', `'${randomPhone()}', now()`],
      ['security_epoch', '7'],
      ['access_state', "'enabled'"],
      ['phone_proof_revision', '9'],
    ];
    for (const [cols, values] of cases) {
      const id = randomUUID();
      await owner`insert into auth.users (id, email) values (${id}, ${'test+' + id + '@example.invalid'})`;
      await expectSqlState(
        asApi({ orgId: '', branchId: '', actor: { accountId: id, sessionId: randomUUID(), role: 'account' } }, (tx) =>
          tx.unsafe(`insert into app.app_accounts (id, ${cols}) values ('${id}', ${values})`)),
        '42501',
      );
      expect(await owner`select 1 from app.app_accounts where id = ${id}`).toHaveLength(0);
    }
  });
});

describe('app.register_session(session)', () => {
  const register = (accountId: string, sessionId: string) =>
    asApi({ orgId: '', branchId: '', actor: { accountId, sessionId, role: 'account' } }, async (tx) => {
      await tx`select app.register_session(${sessionId}::uuid)`;
    });
  const authUser = async () => {
    const id = randomUUID();
    await owner`insert into auth.users (id, email) values (${id}, ${'test+' + id + '@example.invalid'})`;
    return id;
  };
  const authSession = async (userId: string) => {
    const id = randomUUID();
    await owner`insert into auth.sessions (id, user_id, created_at) values (${id}, ${userId}, now())`;
    return id;
  };

  it('creates the account and a session with canonical security defaults', async () => {
    const userId = await authUser();
    const sessionId = await authSession(userId);
    await register(userId, sessionId);
    await register(userId, sessionId); // idempotent
    const [r] = await owner`
      select s.staff_assurance, s.assured_at, s.state, s.security_epoch::int as se, s.phone_proof_revision::int as pr,
             s.expires_at > now() + interval '29 days' as long_enough, s.expires_at < now() + interval '31 days' as capped,
             a.verified_phone_e164, a.access_state
      from app.session_access s join app.app_accounts a on a.id = s.account_id where s.id = ${sessionId}`;
    expect(r).toMatchObject({
      staff_assurance: 'none', assured_at: null, state: 'valid', se: 0, pr: 0,
      long_enough: true, capped: true, verified_phone_e164: null, access_state: 'enabled',
    });
  });

  it('registers nothing for a session that is not a live Auth session of the caller', async () => {
    const userId = await authUser();
    const other = await authUser();
    const foreign = await authSession(other);
    await register(userId, foreign);
    await register(userId, randomUUID());
    expect(await owner`select 1 from app.session_access where id = ${foreign}`).toHaveLength(0);
    expect(await owner`select 1 from app.app_accounts where id = ${userId}`).toHaveLength(0);
  });

  it('registers no session on a recovery-locked account', async () => {
    const userId = await authUser();
    await owner`insert into app.app_accounts (id, access_state) values (${userId}, 'recovery_locked')`;
    const sessionId = await authSession(userId);
    await register(userId, sessionId);
    expect(await owner`select 1 from app.session_access where id = ${sessionId}`).toHaveLength(0);
  });

  it('is executable by app_api only, SECURITY DEFINER with an empty search_path', async () => {
    const [r] = await privileges('app.register_session(uuid)');
    expect(r).toMatchObject({ pub: false, anon: false, api: true, def: true });
    expect(r?.['cfg']).toContain('search_path=""');
  });
});

describe('sms_challenges insert starts open (B)', () => {
  const insert = (a: Actor, o: { state?: string; attempts?: number }) =>
    asApi(account(a), async (tx) => {
      await tx`
        insert into app.sms_challenges
          (account_id, session_id, purpose, phone_e164, state, attempts, expires_at, resend_after)
        values (${a.accountId}, ${a.sessionId}, 'phone_attach', ${randomPhone()}, ${o.state ?? 'open'},
                ${o.attempts ?? 0}, now() + interval '5 minutes', now())`;
    });
  const fresh = async (): Promise<Actor> => {
    const id = await seedAccount();
    return { accountId: id, sessionId: await seedSession(id), role: 'account' };
  };

  it('an open challenge with no attempts is accepted', async () => {
    await insert(await fresh(), {});
  });

  it('an already verified or failed challenge, or one with attempts used, is refused', async () => {
    const a = await fresh();
    await expectSqlState(insert(a, { state: 'verified' }), '42501');
    await expectSqlState(insert(a, { state: 'failed' }), '42501');
    await expectSqlState(insert(a, { attempts: 1 }), '42501');
    expect(await owner`select 1 from app.sms_challenges where account_id = ${a.accountId}`).toHaveLength(0);
  });
});

describe('branch hours are written by a manager only (C)', () => {
  it('opening, special and special-window INSERT and UPDATE refuse every other write role and a read-only manager', async () => {
    const b = await seedBranch();
    const manager = await seedStaffActor(b, 'manager', { write: true });
    const others = [
      await seedStaffActor(b, 'receptionist', { write: true }),
      await seedStaffActor(b, 'trainer', { write: true }),
      await seedStaffActor(b, 'consultant', { write: true }),
      await seedStaffActor(b, 'manager', { write: false }),
    ];
    const sid = randomUUID();
    const wid = randomUUID();
    const [oh] = await owner`
      insert into app.branch_opening_hours (organization_id, branch_id, weekday, local_start, local_end)
      values (${b.orgId}, ${b.branchId}, 3, '08:00', '12:00') returning id`;
    await owner.begin(async (tx) => {
      await tx`insert into app.branch_special_hours (id, organization_id, branch_id, local_date, closed)
               values (${sid}, ${b.orgId}, ${b.branchId}, '2027-07-01', false)`;
      await tx`insert into app.branch_special_hour_windows
                 (id, organization_id, branch_id, special_hours_id, local_start, local_end)
               values (${wid}, ${b.orgId}, ${b.branchId}, ${sid}, '10:00', '14:00')`;
    });
    const upd = (ctx: ApiContext, q: string) => asApi(ctx, async (tx) => (await tx.unsafe(q)).length);
    const run = (ctx: ApiContext, q: string) =>
      asApi(ctx, async (tx) => {
        await tx.unsafe(q);
      });
    const [uOpening, uSpecial, uWindow] = [
      `update app.branch_opening_hours set local_end = '13:00' where id = '${oh?.['id'] as string}' returning id`,
      `update app.branch_special_hours set reason = 'edited' where id = '${sid}' returning id`,
      `update app.branch_special_hour_windows set local_end = '15:00' where id = '${wid}' returning id`,
    ] as [string, string, string];
    const [iOpening, iSpecial, iWindow] = [
      `insert into app.branch_opening_hours (organization_id, branch_id, weekday, local_start, local_end)
       values ('${b.orgId}', '${b.branchId}', 4, '08:00', '12:00')`,
      `insert into app.branch_special_hours (organization_id, branch_id, local_date, closed)
       values ('${b.orgId}', '${b.branchId}', '2027-07-02', true)`,
      `insert into app.branch_special_hour_windows (organization_id, branch_id, special_hours_id, local_start, local_end)
       values ('${b.orgId}', '${b.branchId}', '${sid}', '16:00', '18:00')`,
    ] as [string, string, string];
    for (const o of others) {
      for (const q of [uOpening, uSpecial, uWindow]) expect(await upd(ctxOf(b, o), q), q).toBe(0);
      for (const q of [iOpening, iSpecial, iWindow]) await expectSqlState(run(ctxOf(b, o), q), '42501');
    }
    // the manager still can
    expect(await upd(ctxOf(b, manager), uOpening)).toBe(1);
    expect(await upd(ctxOf(b, manager), uWindow)).toBe(1);
    await run(ctxOf(b, manager), iOpening);
    await run(ctxOf(b, manager), iSpecial);
    await run(ctxOf(b, manager), iWindow);
    expect(await upd(ctxOf(b, manager), uSpecial)).toBe(1);
  });
});

describe('complete_phone_attach re-checks the session after taking the account lock (G)', () => {
  it('a revoke that lands while the call waits for the account lock wins', async () => {
    const id = await seedAccount();
    const a: Actor = { accountId: id, sessionId: await seedSession(id), role: 'account' };
    const challengeId = await challenge(a, { purpose: 'phone_attach' });
    let locked!: () => void;
    const lockTaken = new Promise<void>((resolve) => (locked = resolve));
    let release!: () => void;
    const hold = new Promise<void>((resolve) => (release = resolve));
    const revoker = owner.begin(async (tx) => {
      await tx`select 1 from app.app_accounts where id = ${id} for update`;
      await tx`update app.session_access set state = 'revoked' where id = ${a.sessionId}`;
      locked();
      await hold;
    });
    await lockTaken;
    const call = asApi(account(a), async (tx) => {
      await tx`select app.complete_phone_attach(${challengeId}::uuid)`;
    });
    const outcome = expectRule(call, 'UNAUTHENTICATED');
    // wait until the call is parked on the lock, then let the revoke commit
    for (let i = 0; i < 50; i += 1) {
      const [w] = await owner`
        select count(*)::int as n from pg_stat_activity
        where wait_event_type = 'Lock' and query like '%complete_phone_attach%'`;
      if ((w?.['n'] as number) > 0) break;
      await sleep(100);
    }
    release();
    await revoker;
    await outcome;
    const [r] = await owner`select verified_phone_e164 as p, phone_proof_revision::int as rev from app.app_accounts where id = ${id}`;
    expect(r).toMatchObject({ p: null, rev: 0 });
  });
});
