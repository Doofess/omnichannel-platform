import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import { connect, expectSqlState, owner } from './support/db.js';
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

/**
 * Owner-side insert of an aged row, for the rate-limit window tests. `attempts` above the default cap of 5
 * raises max_attempts with it (the table requires attempts <= max_attempts).
 */
async function ownerChallenge(
  accountId: string,
  sessionId: string,
  phone: string,
  ageMinutes: number,
  state = 'failed',
  attempts = 0,
  over: { purpose?: string; branchId?: string | null } = {},
) {
  await owner`
    insert into app.sms_challenges (account_id, session_id, purpose, branch_id, phone_e164, state, attempts, max_attempts,
                                    expires_at, resend_after, created_at)
    values (${accountId}, ${sessionId}, ${over.purpose ?? 'phone_attach'}, ${over.branchId ?? null}, ${phone}, ${state},
            ${attempts}, ${Math.max(5, attempts)},
            now() - make_interval(mins => ${ageMinutes}) + interval '5 minutes',
            now() - make_interval(mins => ${ageMinutes}) + interval '1 minute',
            now() - make_interval(mins => ${ageMinutes}))`;
}

describe('app.sms_challenges table', () => {
  it('has forced RLS, no plaintext code column, and no DELETE or TRUNCATE for app_api', async () => {
    const [t] = await owner`
      select c.relrowsecurity as rls, c.relforcerowsecurity as forced
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'app' and c.relname = 'sms_challenges'`;
    expect({ ...t }).toEqual({ rls: true, forced: true });
    const cols = await owner`
      select column_name from information_schema.columns
      where table_schema = 'app' and table_name = 'sms_challenges'`;
    const names = cols.map((r) => r['column_name'] as string);
    // the only code-like column is the keyed digest (D200): never the code itself
    expect(names.filter((n) => /code|otp|token|secret/i.test(n))).toEqual(['code_digest']);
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

  it('the code digest is set at insert and never changes afterwards (D200)', async () => {
    const a = { actor: await plainActor() };
    const digest = Buffer.alloc(32, 1);
    const id = await inCtx(a, async (tx) => {
      const [r] = await tx`
        insert into app.sms_challenges (account_id, session_id, purpose, phone_e164, code_digest, expires_at, resend_after)
        values (${a.actor.accountId}, ${a.actor.sessionId}, 'phone_attach', ${randomPhone()}, ${digest},
                now() + interval '5 minutes', now() + interval '1 minute')
        returning id`;
      return r?.['id'] as string;
    });
    await expect(
      inCtx(a, (tx) => tx`update app.sms_challenges set code_digest = ${Buffer.alloc(32, 2)} where id = ${id}`),
    ).rejects.toThrow(/SMS_CHALLENGE_IMMUTABLE/);
    await expect(
      inCtx(a, (tx) => tx`update app.sms_challenges set code_digest = null where id = ${id}`),
    ).rejects.toThrow(/SMS_CHALLENGE_IMMUTABLE/);
    // an unrelated update leaves it alone
    await inCtx(a, (tx) => tx`update app.sms_challenges set attempts = 1 where id = ${id}`);
    const [r] = await owner`select code_digest from app.sms_challenges where id = ${id}`;
    expect(Buffer.from(r?.['code_digest'] as Uint8Array).equals(digest)).toBe(true);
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

describe('app.sms_check_wait', () => {
  const wait = (c: Ctx, challenge: string, max = 10) =>
    inCtx(c, async (tx) => {
      const [r] = await tx`select app.sms_check_wait(${challenge}::uuid, ${max}::int) as w`;
      return Number(r?.['w']);
    });

  it('is 0 below the cap and counts attempts across accounts', async () => {
    const phone = randomPhone();
    const a = { actor: await plainActor() };
    const b = { actor: await plainActor() };
    await ownerChallenge(a.actor.accountId, a.actor.sessionId, phone, 120, 'failed', 4);
    await ownerChallenge(b.actor.accountId, b.actor.sessionId, phone, 90, 'failed', 4);
    const own = await insertChallenge(a, { phone });
    expect(await wait(a, own)).toBe(0); // 8 of 10
    await ownerChallenge(b.actor.accountId, b.actor.sessionId, phone, 80, 'failed', 2);
    expect(await wait(a, own)).toBeGreaterThan(0); // 10 of 10
  });

  it('the wait runs until enough old checks age out', async () => {
    const phone = randomPhone();
    const a = { actor: await plainActor() };
    await ownerChallenge(a.actor.accountId, a.actor.sessionId, phone, 20 * 60, 'failed', 6);
    await ownerChallenge(a.actor.accountId, a.actor.sessionId, phone, 60, 'failed', 4);
    const own = await insertChallenge(a, { phone });
    // the 20 h row carries 6 checks: once it ages out (in 4 h) the sum drops to 4
    expect(await wait(a, own)).toBe(4 * 3600);
  });

  it('the wait is rounded up to a whole hour, at least one hour', async () => {
    const phone = randomPhone();
    const a = { actor: await plainActor() };
    await ownerChallenge(a.actor.accountId, a.actor.sessionId, phone, 23 * 60 + 40, 'failed', 10); // ages out in 20 minutes
    const own = await insertChallenge(a, { phone });
    expect(await wait(a, own)).toBe(3600);
    const b = { actor: await plainActor() };
    const phone2 = randomPhone();
    await ownerChallenge(b.actor.accountId, b.actor.sessionId, phone2, 21 * 60 + 30, 'failed', 10); // 2 h 30 min left
    expect(await wait(b, await insertChallenge(b, { phone: phone2 }))).toBe(3 * 3600);
  });

  it('a later row with no attempts cannot win the pick', async () => {
    const phone = randomPhone();
    const a = { actor: await plainActor() };
    await ownerChallenge(a.actor.accountId, a.actor.sessionId, phone, 120, 'failed', 10);
    await ownerChallenge(a.actor.accountId, a.actor.sessionId, phone, 60, 'failed', 0);
    const own = await insertChallenge(a, { phone });
    expect(await wait(a, own)).toBe(22 * 3600); // the 2 h old row, not the 1 h old one
  });

  it('verified challenges do not count', async () => {
    const phone = randomPhone();
    const a = { actor: await plainActor() };
    const verified = await owner`
      insert into app.sms_challenges (account_id, session_id, purpose, phone_e164, state, attempts, max_attempts,
                                      expires_at, resend_after, created_at)
      values (${a.actor.accountId}, ${a.actor.sessionId}, 'phone_attach', ${phone}, 'verified', 6, 6,
              now() - interval '2 hours' + interval '5 minutes', now() - interval '2 hours' + interval '1 minute',
              now() - interval '2 hours')
      returning id`;
    await ownerChallenge(a.actor.accountId, a.actor.sessionId, phone, 23 * 60, 'failed', 4);
    const own = await insertChallenge(a, { phone });
    expect(await wait(a, own)).toBe(0); // 4 of 10: the verified row's 6 do not count
    // the same row failed instead would bring the number to the cap
    await owner`update app.sms_challenges set state = 'failed' where id = ${verified[0]?.['id'] as string}`;
    expect(await wait(a, own)).toBeGreaterThan(0);
  });

  it('rows older than 24 h do not count', async () => {
    const phone = randomPhone();
    const a = { actor: await plainActor() };
    await ownerChallenge(a.actor.accountId, a.actor.sessionId, phone, 25 * 60, 'failed', 10);
    const own = await insertChallenge(a, { phone });
    expect(await wait(a, own)).toBe(0);
  });

  it('staff_step_up challenges are not capped', async () => {
    const b: Branch = await seedBranch();
    const staff = await seedStaffActor(b, 'trainer', { assurance: 'none' });
    const c = { actor: { ...staff, role: 'account' as const } };
    const phone = randomPhone();
    const other = { actor: await plainActor() };
    for (let i = 0; i < 2; i += 1) {
      await ownerChallenge(other.actor.accountId, other.actor.sessionId, phone, 60 + i, 'failed', 5, {
        purpose: 'staff_step_up',
        branchId: b.branchId,
      });
    }
    const own = await insertChallenge(c, { purpose: 'staff_step_up', branchId: b.branchId, phone });
    expect(await wait(c, own)).toBe(0);
  });

  it('step-up rows for the number are not counted in a phone_attach count', async () => {
    const b: Branch = await seedBranch();
    const phone = randomPhone();
    const a = { actor: await plainActor() };
    const other = { actor: await plainActor() };
    await ownerChallenge(a.actor.accountId, a.actor.sessionId, phone, 60, 'failed', 5);
    await ownerChallenge(a.actor.accountId, a.actor.sessionId, phone, 70, 'failed', 4); // 9 of 10
    for (let i = 0; i < 2; i += 1) {
      await ownerChallenge(other.actor.accountId, other.actor.sessionId, phone, 80 + i, 'failed', 5, {
        purpose: 'staff_step_up',
        branchId: b.branchId,
      });
    }
    expect(await wait(a, await insertChallenge(a, { phone }))).toBe(0);
  });

  it('another session of the same account reads nothing', async () => {
    const phone = randomPhone();
    const a = { actor: await plainActor() };
    await ownerChallenge(a.actor.accountId, a.actor.sessionId, phone, 60, 'failed', 5);
    await ownerChallenge(a.actor.accountId, a.actor.sessionId, phone, 70, 'failed', 5);
    const own = await insertChallenge(a, { phone });
    expect(await wait(a, own)).toBeGreaterThan(0);
    const second = await seedSession(a.actor.accountId);
    expect(await wait({ actor: { ...a.actor, sessionId: second } }, own)).toBe(0);
  });

  it('concurrent checks queue on the per-number lock: the second sees the first attempt', async () => {
    const phone = randomPhone();
    const a = { actor: await plainActor() };
    const b = { actor: await plainActor() };
    await ownerChallenge(a.actor.accountId, a.actor.sessionId, phone, 120, 'failed', 5);
    await ownerChallenge(a.actor.accountId, a.actor.sessionId, phone, 130, 'failed', 4); // 9 of 10
    const idA = await insertChallenge(a, { phone });
    const idB = await insertChallenge(b, { phone });
    const conn1 = connect();
    const conn2 = connect();
    try {
      const asCaller = async (tx: postgres.TransactionSql, c: Ctx) => {
        await tx`SET LOCAL ROLE app_api`;
        await tx`select set_config('app.account_id', ${c.actor.accountId}, true)`;
        await tx`select set_config('app.session_id', ${c.actor.sessionId}, true)`;
        await tx`select set_config('app.acting_role', 'account', true)`;
      };
      let release!: () => void;
      const hold = new Promise<void>((r) => {
        release = r;
      });
      let firstWait!: (w: number) => void;
      const first = new Promise<number>((r) => {
        firstWait = r;
      });
      // Connection 1: passes the gate, counts its attempt, and keeps the transaction open.
      const t1 = conn1.begin(async (tx) => {
        await asCaller(tx, a);
        const [r] = await tx`select app.sms_check_wait(${idA}::uuid, 10::int) as w`;
        await tx`update app.sms_challenges set attempts = attempts + 1 where id = ${idA}`;
        firstWait(Number(r?.['w']));
        await hold;
      });
      expect(await first).toBe(0);
      // Connection 2: the same number; it must wait for connection 1's lock.
      const t2 = conn2.begin(async (tx) => {
        await asCaller(tx, b);
        const [r] = await tx`select app.sms_check_wait(${idB}::uuid, 10::int) as w`;
        return Number(r?.['w']);
      });
      const early = await Promise.race([t2.then(() => 'done'), new Promise((r) => setTimeout(() => r('pending'), 300))]);
      expect(early).toBe('pending');
      release();
      await t1;
      expect(await t2).toBeGreaterThan(0);
    } finally {
      await conn1.end({ timeout: 1 });
      await conn2.end({ timeout: 1 });
    }
  });

  it("another account's challenge id reads nothing", async () => {
    const phone = randomPhone();
    const a = { actor: await plainActor() };
    const b = { actor: await plainActor() };
    await ownerChallenge(a.actor.accountId, a.actor.sessionId, phone, 60, 'failed', 5);
    await ownerChallenge(a.actor.accountId, a.actor.sessionId, phone, 70, 'failed', 5);
    const aOwn = await insertChallenge(a, { phone });
    expect(await wait(a, aOwn)).toBeGreaterThan(0); // at the cap for A itself
    expect(await wait(b, aOwn)).toBe(0);
    expect(await wait(b, randomUUID())).toBe(0);
  });

  it('a dead challenge reads nothing', async () => {
    const phone = randomPhone();
    const a = { actor: await plainActor() };
    await ownerChallenge(a.actor.accountId, a.actor.sessionId, phone, 60, 'failed', 5);
    await ownerChallenge(a.actor.accountId, a.actor.sessionId, phone, 70, 'failed', 5);
    const own = await insertChallenge(a, { phone });
    expect(await wait(a, own)).toBeGreaterThan(0);
    await owner`update app.sms_challenges set state = 'failed' where id = ${own}`;
    expect(await wait(a, own)).toBe(0);
    const expired = await insertChallenge(a, { phone });
    await owner`update app.sms_challenges set expires_at = now() - interval '1 second' where id = ${expired}`;
    expect(await wait(a, expired)).toBe(0);
  });

  it('refuses a caller without a live session', async () => {
    const a = { actor: await plainActor() };
    const own = await insertChallenge(a);
    await owner`update app.session_access set state = 'revoked' where id = ${a.actor.sessionId}`;
    await expect(wait(a, own)).rejects.toThrow(/UNAUTHENTICATED/);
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
      where n.nspname = 'app' and p.proname in ('sms_issue_wait', 'phone_bound_elsewhere', 'phone_sms_eligible', 'account_staff_grants', 'sms_check_wait', 'sms_phone_check_wait')`;
    expect(rows).toHaveLength(6);
    for (const r of rows) {
      expect(r['prosecdef']).toBe(true);
      expect(r['proconfig']).toContain('search_path=""');
      expect(r['api']).toBe(true);
      expect(r['pub']).toBe(false);
    }
  });
});

describe('app.auth_user_phone is retired (D197)', () => {
  it('no longer exists: the API does not read auth.users phone evidence', async () => {
    const rows = await owner`
      select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'app' and p.proname = 'auth_user_phone'`;
    expect(rows).toHaveLength(0);
  });
});
