import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import { expectSqlState, owner } from './support/db.js';
import {
  randomPhone,
  registerPhone,
  seedAccount,
  seedBranch,
  seedMember,
  seedMemberActor,
  seedSession,
  seedStaff,
  seedStaffActor,
  type Actor,
  type Branch,
} from './support/fixtures.js';

type Ctx = { actor: Actor };

/** Runs `fn` as `app_api` with the account and session GUCs set (no branch: these are account routes). */
async function inCtx<T>(c: Ctx, fn: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
  return (await owner.begin(async (tx) => {
    await tx`SET LOCAL ROLE app_api`;
    await tx`select set_config('app.account_id', ${c.actor.accountId}, true)`;
    await tx`select set_config('app.session_id', ${c.actor.sessionId}, true)`;
    await tx`select set_config('app.acting_role', 'account', true)`;
    return fn(tx);
  })) as T;
}

async function plainActor(): Promise<Actor> {
  const accountId = await seedAccount();
  const sessionId = await seedSession(accountId);
  return { accountId, sessionId, role: 'account' };
}

async function insertChallenge(
  c: Ctx,
  over: { purpose?: string; phone?: string; branchId?: string | null; attempts?: number } = {},
): Promise<string> {
  return inCtx(c, async (tx) => {
    const [r] = await tx`
      insert into app.sms_challenges (account_id, session_id, purpose, branch_id, phone_e164, attempts, expires_at, resend_after)
      values (${c.actor.accountId}, ${c.actor.sessionId}, ${over.purpose ?? 'phone_attach'},
              ${over.branchId ?? null}, ${over.phone ?? randomPhone()}, ${over.attempts ?? 0},
              now() + interval '5 minutes', now() + interval '1 minute')
      returning id`;
    return r?.['id'] as string;
  });
}

/** Owner-side insert of an aged row, for the rate-limit window tests. */
async function ownerChallenge(accountId: string, sessionId: string, phone: string, ageMinutes: number, state = 'failed') {
  await owner`
    insert into app.sms_challenges (account_id, session_id, purpose, phone_e164, state, expires_at, resend_after, created_at)
    values (${accountId}, ${sessionId}, 'phone_attach', ${phone}, ${state},
            now() - make_interval(mins => ${ageMinutes}) + interval '5 minutes',
            now() - make_interval(mins => ${ageMinutes}) + interval '1 minute',
            now() - make_interval(mins => ${ageMinutes}))`;
}

describe('app.sms_challenges table', () => {
  it('has forced RLS, no code column, and no DELETE or TRUNCATE for app_api', async () => {
    const [t] = await owner`
      select c.relrowsecurity as rls, c.relforcerowsecurity as forced
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'app' and c.relname = 'sms_challenges'`;
    expect({ ...t }).toEqual({ rls: true, forced: true });
    const cols = await owner`
      select column_name from information_schema.columns
      where table_schema = 'app' and table_name = 'sms_challenges'`;
    const names = cols.map((r) => r['column_name'] as string);
    expect(names.filter((n) => /code|otp|token|secret/i.test(n))).toEqual([]);
    const [priv] = await owner`
      select has_table_privilege('app_api', 'app.sms_challenges', 'SELECT') as s,
             has_table_privilege('app_api', 'app.sms_challenges', 'INSERT') as i,
             has_table_privilege('app_api', 'app.sms_challenges', 'UPDATE') as u,
             has_table_privilege('app_api', 'app.sms_challenges', 'DELETE') as d,
             has_table_privilege('app_api', 'app.sms_challenges', 'TRUNCATE') as t`;
    expect({ ...priv }).toEqual({ s: true, i: true, u: true, d: false, t: false });
  });

  it('an account sees and writes only its own session rows', async () => {
    const a = { actor: await plainActor() };
    const other = { actor: await plainActor() };
    const id = await insertChallenge(a);
    const mine = await inCtx(a, (tx) => tx`select id from app.sms_challenges`);
    expect(mine.map((r) => r['id'])).toEqual([id]);
    expect(await inCtx(other, (tx) => tx`select id from app.sms_challenges`)).toHaveLength(0);
    // a second session of the same account cannot see it either
    const secondSession = await seedSession(a.actor.accountId);
    const sibling = { actor: { ...a.actor, sessionId: secondSession } };
    expect(await inCtx(sibling, (tx) => tx`select id from app.sms_challenges`)).toHaveLength(0);
    // nor insert a row for another account or another session
    await expect(
      inCtx(other, (tx) => tx`
        insert into app.sms_challenges (account_id, session_id, purpose, phone_e164, expires_at, resend_after)
        values (${a.actor.accountId}, ${a.actor.sessionId}, 'phone_attach', ${randomPhone()}, now() + interval '5 minutes', now())`),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      inCtx(a, (tx) => tx`
        insert into app.sms_challenges (account_id, session_id, purpose, phone_e164, expires_at, resend_after)
        values (${a.actor.accountId}, ${secondSession}, 'phone_attach', ${randomPhone()}, now() + interval '5 minutes', now())`),
    ).rejects.toMatchObject({ code: '42501' });
    // no rows at all without actor context
    const bare = await owner.begin(async (tx) => {
      await tx`SET LOCAL ROLE app_api`;
      return tx`select id from app.sms_challenges`;
    });
    expect(bare).toHaveLength(0);
  });

  it('a revoked session cannot read or write its challenges', async () => {
    const a = { actor: await plainActor() };
    const id = await insertChallenge(a);
    await owner`update app.session_access set state = 'revoked' where id = ${a.actor.sessionId}`;
    expect(await inCtx(a, (tx) => tx`select id from app.sms_challenges where id = ${id}`)).toHaveLength(0);
    await expect(insertChallenge(a)).rejects.toMatchObject({ code: '42501' });
  });

  it('checks: purpose, E.164, attempts bounds, branch required for staff step-up', async () => {
    const a = { actor: await plainActor() };
    await expectSqlState(insertChallenge(a, { purpose: 'login' }), '23514', 'sms_challenges_purpose_check');
    await expectSqlState(insertChallenge(a, { phone: '0501234567' }), '23514', 'sms_challenges_phone_e164');
    // the API can only insert attempts = 0 (policy); the bounds check still holds for any other writer
    await expectSqlState(insertChallenge(a, { attempts: 6 }), '42501');
    await expectSqlState(
      owner`
        insert into app.sms_challenges (account_id, session_id, purpose, phone_e164, attempts, expires_at, resend_after)
        values (${a.actor.accountId}, ${a.actor.sessionId}, 'phone_attach', ${randomPhone()}, 6,
                now() + interval '5 minutes', now() + interval '1 minute')`,
      '23514',
      'sms_challenges_attempts_check',
    );
    await expectSqlState(
      insertChallenge(a, { purpose: 'staff_step_up' }),
      '23514',
      'sms_challenges_branch_for_step_up',
    );
    const b = await seedBranch();
    await expect(insertChallenge(a, { purpose: 'staff_step_up', branchId: b.branchId })).resolves.toBeTruthy();
  });

  it('state moves only open to verified or failed; attempts never decrease; identity is immutable', async () => {
    const a = { actor: await plainActor() };
    const id = await insertChallenge(a);
    await inCtx(a, (tx) => tx`update app.sms_challenges set attempts = 2 where id = ${id}`);
    await expect(inCtx(a, (tx) => tx`update app.sms_challenges set attempts = 1 where id = ${id}`)).rejects.toThrow(
      /SMS_CHALLENGE_IMMUTABLE/,
    );
    await expect(
      inCtx(a, (tx) => tx`update app.sms_challenges set phone_e164 = ${randomPhone()} where id = ${id}`),
    ).rejects.toThrow(/SMS_CHALLENGE_IMMUTABLE/);
    await expect(
      inCtx(a, (tx) => tx`update app.sms_challenges set expires_at = expires_at + interval '1 hour' where id = ${id}`),
    ).rejects.toThrow(/SMS_CHALLENGE_IMMUTABLE/);
    await inCtx(a, (tx) => tx`update app.sms_challenges set attempts = 3, state = 'failed' where id = ${id}`);
    // terminal: it cannot be reopened or changed again
    await expect(inCtx(a, (tx) => tx`update app.sms_challenges set state = 'open' where id = ${id}`)).rejects.toThrow(
      /SMS_CHALLENGE_IMMUTABLE/,
    );
    await expect(inCtx(a, (tx) => tx`update app.sms_challenges set attempts = 4 where id = ${id}`)).rejects.toThrow(
      /SMS_CHALLENGE_IMMUTABLE/,
    );
  });

  it('the version counter moves on update', async () => {
    const a = { actor: await plainActor() };
    const id = await insertChallenge(a);
    await inCtx(a, (tx) => tx`update app.sms_challenges set attempts = 1 where id = ${id}`);
    const [r] = await owner`select version from app.sms_challenges where id = ${id}`;
    expect(Number(r?.['version'])).toBe(2);
  });
});

describe('app.sms_issue_wait', () => {
  const wait = (c: Ctx, purpose: string, phone: string, max = 5) =>
    inCtx(c, async (tx) => {
      const [r] = await tx`select app.sms_issue_wait(${purpose}::text, ${phone}::text, ${max}::int) as w`;
      return Number(r?.['w']);
    });

  it('is 0 for a fresh account and phone', async () => {
    const a = { actor: await plainActor() };
    expect(await wait(a, 'phone_attach', randomPhone())).toBe(0);
  });

  it('waits for the resend interval of the same account and purpose only', async () => {
    const a = { actor: await plainActor() };
    await insertChallenge(a);
    const w = await wait(a, 'phone_attach', randomPhone());
    expect(w).toBeGreaterThan(0);
    expect(w).toBeLessThanOrEqual(60);
    // another purpose is not held back by it (the staff branch is a separate flow)
    expect(await wait(a, 'staff_step_up', randomPhone())).toBe(0);
    // once resend_after has passed there is no wait
    await owner`update app.sms_challenges set resend_after = now() - interval '1 second' where account_id = ${a.actor.accountId}`;
    expect(await wait(a, 'phone_attach', randomPhone())).toBe(0);
  });

  it('caps sends per account per hour, and the oldest row ageing out frees a slot', async () => {
    const a = { actor: await plainActor() };
    for (let i = 0; i < 4; i += 1) await ownerChallenge(a.actor.accountId, a.actor.sessionId, randomPhone(), 10 + i);
    expect(await wait(a, 'phone_attach', randomPhone())).toBe(0); // 4 of 5 used
    await ownerChallenge(a.actor.accountId, a.actor.sessionId, randomPhone(), 20); // oldest, 20 minutes ago
    const w = await wait(a, 'phone_attach', randomPhone());
    expect(w).toBeGreaterThan(39 * 60);
    expect(w).toBeLessThanOrEqual(40 * 60);
  });

  it('rows older than an hour do not count', async () => {
    const a = { actor: await plainActor() };
    for (let i = 0; i < 6; i += 1) await ownerChallenge(a.actor.accountId, a.actor.sessionId, randomPhone(), 61 + i);
    expect(await wait(a, 'phone_attach', randomPhone())).toBe(0);
  });

  it('caps sends per phone per hour across accounts and sessions', async () => {
    const phone = randomPhone();
    const accounts = await Promise.all([plainActor(), plainActor(), plainActor()]);
    for (let i = 0; i < 5; i += 1) {
      const acc = accounts[i % 3]!;
      await ownerChallenge(acc.accountId, acc.sessionId, phone, 5 + i);
    }
    const fresh = { actor: await plainActor() };
    const w = await wait(fresh, 'phone_attach', phone);
    expect(w).toBeGreaterThan(0);
    expect(await wait(fresh, 'phone_attach', randomPhone())).toBe(0);
  });

  it('refuses a caller without a live session', async () => {
    const a = { actor: await plainActor() };
    await owner`update app.session_access set state = 'revoked' where id = ${a.actor.sessionId}`;
    await expect(wait(a, 'phone_attach', randomPhone())).rejects.toThrow(/UNAUTHENTICATED/);
  });
});

describe('app.phone_bound_elsewhere', () => {
  const bound = (c: Ctx, phone: string) =>
    inCtx(c, async (tx) => {
      const [r] = await tx`select app.phone_bound_elsewhere(${phone}::text) as v`;
      return r?.['v'] as boolean;
    });

  it('is true for another account verified phone or live binding, false for our own or a free number', async () => {
    const me = { actor: await plainActor() };
    const other = await seedMemberActor(await seedBranch());
    const [row] = await owner`select verified_phone_e164 as p from app.app_accounts where id = ${other.accountId}`;
    const taken = row?.['p'] as string;
    expect(await bound(me, taken)).toBe(true);
    expect(await bound(me, randomPhone())).toBe(false);
    // the owner of the number is not "elsewhere" for itself
    expect(await bound({ actor: other }, taken)).toBe(false);
  });

  it('ignores a revoked binding and a disabled holder', async () => {
    const me = { actor: await plainActor() };
    const other = await seedMemberActor(await seedBranch());
    const [row] = await owner`select verified_phone_e164 as p from app.app_accounts where id = ${other.accountId}`;
    const taken = row?.['p'] as string;
    await owner`update app.member_auth_bindings set revoked_at = now(), revocation_reason = 'test' where account_id = ${other.accountId}`;
    expect(await bound(me, taken)).toBe(true); // the account itself still holds the number
    await owner`update app.app_accounts set access_state = 'disabled' where id = ${other.accountId}`;
    expect(await bound(me, taken)).toBe(false);
  });
});

describe('app.phone_sms_eligible (D181)', () => {
  const eligible = (c: Ctx, phone: string) =>
    inCtx(c, async (tx) => {
      const [r] = await tx`select app.phone_sms_eligible(${phone}::text) as v`;
      return r?.['v'] as boolean;
    });

  it('is true for a registered member phone and a recorded staff phone, false for any other number', async () => {
    const me = { actor: await plainActor() };
    const b = await seedBranch();
    const memberPhone = randomPhone();
    await registerPhone(b, (await seedMember(b, { phone: memberPhone })).memberId);
    const staffPhone = randomPhone();
    await seedStaff(b.orgId, staffPhone);
    expect(await eligible(me, memberPhone)).toBe(true);
    expect(await eligible(me, staffPhone)).toBe(true);
    expect(await eligible(me, randomPhone())).toBe(false);
  });

  it('is false for a member record staff never registered in the phone registry', async () => {
    const me = { actor: await plainActor() };
    const phone = randomPhone();
    await seedMember(await seedBranch(), { phone });
    expect(await eligible(me, phone)).toBe(false);
  });

  it('ignores a revoked member, a staff member who is not active and one without a recorded phone', async () => {
    const me = { actor: await plainActor() };
    const b = await seedBranch();
    const phone = randomPhone();
    const { memberId } = await seedMember(b, { phone });
    await registerPhone(b, memberId);
    expect(await eligible(me, phone)).toBe(true);
    await owner`update app.member_records set admission_state = 'revoked' where id = ${memberId}`;
    expect(await eligible(me, phone)).toBe(false);

    const staffPhone = randomPhone();
    const staffId = await seedStaff(b.orgId, staffPhone);
    expect(await eligible(me, staffPhone)).toBe(true);
    await owner`update app.staff_members set state = 'disabled' where id = ${staffId}`;
    expect(await eligible(me, staffPhone)).toBe(false);
    await seedStaff(b.orgId, null);
    expect(await eligible(me, randomPhone())).toBe(false);
  });

  it('needs a live actor session and an account context', async () => {
    const me = { actor: await plainActor() };
    const phone = randomPhone();
    await seedStaff((await seedBranch()).orgId, phone);
    await owner`update app.session_access set state = 'revoked' where id = ${me.actor.sessionId}`;
    await expect(eligible(me, phone)).rejects.toThrow(/UNAUTHENTICATED/);
  });
});

const phoneDigits = (n: number) => '97255' + String(Math.floor(Math.random() * 1e5)).padStart(5, '0') + String(n);

describe('app.auth_user_phone', () => {
  const evidence = (c: Ctx, user: string) =>
    inCtx(c, (tx) => tx`select phone, phone_confirmed_at from app.auth_user_phone(${user}::uuid)`);

  it('returns the caller auth.users phone evidence and nothing for anyone else', async () => {
    const me = { actor: await plainActor() };
    const other = await plainActor();
    const p1 = phoneDigits(1);
    const p2 = phoneDigits(2);
    await owner`update auth.users set phone = ${p1}, phone_confirmed_at = now() where id = ${me.actor.accountId}`;
    await owner`update auth.users set phone = ${p2}, phone_confirmed_at = now() where id = ${other.accountId}`;
    const mine = await evidence(me, me.actor.accountId);
    expect(mine).toHaveLength(1);
    expect(mine[0]?.['phone']).toBe(p1);
    expect(mine[0]?.['phone_confirmed_at']).toBeTruthy();
    expect(await evidence(me, other.accountId)).toHaveLength(0);
  });

  it('is empty without a live session', async () => {
    const me = { actor: await plainActor() };
    const p1 = phoneDigits(1);
    await owner`update auth.users set phone = ${p1}, phone_confirmed_at = now() where id = ${me.actor.accountId}`;
    await owner`update app.session_access set state = 'revoked' where id = ${me.actor.sessionId}`;
    expect(await evidence(me, me.actor.accountId)).toHaveLength(0);
  });
});

describe('app.account_staff_grants', () => {
  const grants = (c: Ctx, branch: string) =>
    inCtx(c, async (tx) => (await tx`select * from app.account_staff_grants(${branch}::uuid)`).map((r) => Object.values(r)[0]));

  it('lists the live grant roles of the caller in that branch only', async () => {
    const b: Branch = await seedBranch();
    const staff = await seedStaffActor(b, 'manager', { assurance: 'none' });
    const c = { actor: { ...staff, role: 'account' as const } };
    expect(await grants(c, b.branchId)).toEqual(['manager']);
    const elsewhere = await seedBranch();
    expect(await grants(c, elsewhere.branchId)).toEqual([]);
    expect(await grants(c, randomUUID())).toEqual([]);
    // a plain member account holds none
    expect(await grants({ actor: await plainActor() }, b.branchId)).toEqual([]);
  });

  it('drops a revoked grant and an inactive staff member', async () => {
    const b = await seedBranch();
    const staff = await seedStaffActor(b, 'trainer', { assurance: 'none' });
    const c = { actor: { ...staff, role: 'account' as const } };
    await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${staff.staffId!}`;
    expect(await grants(c, b.branchId)).toEqual([]);
    await owner`update app.staff_role_grants set revoked_at = null where staff_id = ${staff.staffId!}`;
    expect(await grants(c, b.branchId)).toEqual(['trainer']);
    await owner`update app.staff_members set state = 'disabled' where id = ${staff.staffId!}`;
    expect(await grants(c, b.branchId)).toEqual([]);
  });
});

describe('function exposure', () => {
  it('the new functions are SECURITY DEFINER with an empty search_path and executable by app_api only', async () => {
    const rows = await owner`
      select p.proname, p.prosecdef, p.proconfig, has_function_privilege('app_api', p.oid, 'EXECUTE') as api,
             has_function_privilege('public', p.oid, 'EXECUTE') as pub
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'app' and p.proname in ('sms_issue_wait', 'phone_bound_elsewhere', 'phone_sms_eligible', 'auth_user_phone', 'account_staff_grants')`;
    expect(rows).toHaveLength(5);
    for (const r of rows) {
      expect(r['prosecdef']).toBe(true);
      expect(r['proconfig']).toContain('search_path=""');
      expect(r['api']).toBe(true);
      expect(r['pub']).toBe(false);
    }
  });
});
