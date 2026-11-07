import { randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import { afterEach, describe, expect, it } from 'vitest';
import { asApiRaw, connect, expectRule, expectSqlState, owner, withWorker } from './support/db.js';
import {
  randomPhone,
  seedAccount,
  seedAuthSession,
  seedAuthUser,
  seedOrg,
  seedSession,
  seedStaff,
} from './support/fixtures.js';

// Phone sign-in server plan, Task 2: finding or creating the account of a verified phone (sign_in_bind), registering
// the minted session (session_register_for), consuming the challenge (sign_in_complete / sign_in_consume) and removing
// Auth users that never got an account (orphan_auth_users_sweep).

const MONTHS = (n: number) => `${n} months`;

/** An enabled account (or another state) that holds the phone, as a signed-in person would. */
async function accountWith(phone: string, state: 'enabled' | 'recovery_locked' | 'disabled' = 'enabled'): Promise<string> {
  const id = await seedAccount();
  await owner`
    update app.app_accounts
       set verified_phone_e164 = ${phone}, phone_verified_at = now(), phone_proof_revision = 1, access_state = ${state}
     where id = ${id}`;
  return id;
}

/** Moves the account's whole history back: created_at, and every session's signed_in_at and last_seen_at, to `months` ago. */
async function lastUsed(id: string, months: number): Promise<void> {
  await owner`update app.app_accounts set created_at = now() - ${MONTHS(months + 1)}::interval where id = ${id}`;
  await seedSession(id);
  await owner`
    update app.session_access
       set signed_in_at = now() - ${MONTHS(months)}::interval, created_at = now() - ${MONTHS(months)}::interval,
           last_seen_at = now() - ${MONTHS(months)}::interval
     where account_id = ${id}`;
}

const bind = (phone: string, newAccount: string | null) =>
  asApiRaw((tx) => tx`select app.sign_in_bind(${phone}, ${newAccount}::uuid) as a`);
const accountCount = async (phone: string) =>
  (await owner`select count(*)::int as n from app.app_accounts where verified_phone_e164 = ${phone}`)[0]!['n'] as number;

/** Connections opened by a test, ended after it even when an assertion throws. */
const open: postgres.Sql[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.end({ timeout: 5 })));
});

async function waitParked(like: string, count: number): Promise<void> {
  const deadline = Date.now() + 10_000;
  for (;;) {
    const rows = await owner`
      select 1 from pg_stat_activity
       where wait_event_type = 'Lock' and wait_event = 'advisory' and query like ${like}`;
    if (rows.length >= count) return;
    if (Date.now() > deadline) throw new Error(`fewer than ${count} backends parked on an advisory lock for ${like}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

describe('sign_in_bind', () => {
  it("creates the account at proof revision 1 and links the phone's staff rows in every organization", async () => {
    const phone = randomPhone();
    const s1 = await seedStaff(await seedOrg(), phone);
    const s2 = await seedStaff(await seedOrg(), phone);
    await owner`update app.staff_members set state = 'invited' where id in (${s1}, ${s2})`; // link_staff_rows links only invited rows
    const id = await seedAuthUser();
    const [r] = await bind(phone, id);
    expect(r!['a']).toBe(id);
    const [acc] = await owner`select verified_phone_e164, phone_proof_revision::int as rev from app.app_accounts where id = ${id}`;
    expect([acc!['verified_phone_e164'], acc!['rev']]).toEqual([phone, 1]);
    expect(
      (await owner`select count(*)::int as n from app.staff_members where id in (${s1}, ${s2}) and account_id = ${id} and state = 'active'`)[0]!['n'],
    ).toBe(2);
  });

  it('sign_in_lookup returns enabled, recovery_locked and disabled accounts by phone, and nothing for an unknown phone', async () => {
    const lookup = (phone: string) =>
      asApiRaw((tx) => tx`select account_id, access_state, dormant from app.sign_in_lookup(${phone})`);
    const enabledPhone = randomPhone();
    const enabled = await accountWith(enabledPhone);
    const lockedPhone = randomPhone();
    const locked = await accountWith(lockedPhone, 'recovery_locked');
    const disabledPhone = randomPhone();
    const disabled = await accountWith(disabledPhone, 'disabled');
    expect(await lookup(enabledPhone)).toMatchObject([{ account_id: enabled, access_state: 'enabled', dormant: false }]);
    expect(await lookup(lockedPhone)).toMatchObject([{ account_id: locked, access_state: 'recovery_locked' }]);
    expect(await lookup(disabledPhone)).toMatchObject([{ account_id: disabled, access_state: 'disabled' }]);
    expect(await lookup(randomPhone())).toEqual([]);
  });

  it('prefers the enabled account over a disabled one that held the phone before', async () => {
    const phone = randomPhone();
    const old = await accountWith(phone, 'disabled');
    const current = await accountWith(phone);
    const rows = await asApiRaw((tx) => tx`select account_id from app.sign_in_lookup(${phone})`);
    expect(rows).toMatchObject([{ account_id: current }]);
    expect(current).not.toBe(old);
  });

  it('an account last used 13 months ago is dormant; one used 11 months ago is not', async () => {
    const oldPhone = randomPhone();
    const old = await accountWith(oldPhone);
    await lastUsed(old, 13);
    const freshPhone = randomPhone();
    const fresh = await accountWith(freshPhone);
    await lastUsed(fresh, 11);
    const dormant = (phone: string) => asApiRaw((tx) => tx`select dormant from app.sign_in_lookup(${phone})`);
    expect(await dormant(oldPhone)).toMatchObject([{ dormant: true }]);
    expect(await dormant(freshPhone)).toMatchObject([{ dormant: false }]);
    const [last] = await owner`select app.account_last_used(${old}::uuid) as t, now() - interval '12 months' as limit`;
    expect(new Date(last!['t']).getTime()).toBeLessThan(new Date(last!['limit']).getTime());
  });

  it('an account with no session is judged by its creation time', async () => {
    const phone = randomPhone();
    const id = await accountWith(phone);
    expect((await asApiRaw((tx) => tx`select dormant from app.sign_in_lookup(${phone})`))[0]!['dormant']).toBe(false);
    await owner`update app.app_accounts set created_at = now() - interval '13 months' where id = ${id}`;
    expect((await asApiRaw((tx) => tx`select dormant from app.sign_in_lookup(${phone})`))[0]!['dormant']).toBe(true);
  });

  it('refuses a disabled account (ACCOUNT_DISABLED), a recovery-locked one (RECOVERY_IN_PROGRESS) and a dormant one (DESK_SIGN_IN_REQUIRED), and creates no account', async () => {
    const disabledPhone = randomPhone();
    await accountWith(disabledPhone, 'disabled');
    const lockedPhone = randomPhone();
    await accountWith(lockedPhone, 'recovery_locked');
    const dormantPhone = randomPhone();
    await lastUsed(await accountWith(dormantPhone), 13);
    const fresh = await seedAuthUser();
    await expectRule(bind(disabledPhone, fresh), 'ACCOUNT_DISABLED');
    await expectRule(bind(lockedPhone, fresh), 'RECOVERY_IN_PROGRESS');
    await expectRule(bind(dormantPhone, fresh), 'DESK_SIGN_IN_REQUIRED');
    expect((await owner`select count(*)::int as n from app.app_accounts where id = ${fresh}`)[0]!['n']).toBe(0);
    for (const p of [disabledPhone, lockedPhone, dormantPhone]) expect(await accountCount(p)).toBe(1);
  });

  it('for an existing enabled account returns it and ignores the new id', async () => {
    const phone = randomPhone();
    const existing = await accountWith(phone);
    const ignored = await seedAuthUser();
    const [r] = await bind(phone, ignored);
    expect(r!['a']).toBe(existing);
    expect((await owner`select count(*)::int as n from app.app_accounts where id = ${ignored}`)[0]!['n']).toBe(0);
    const [again] = await bind(phone, null);
    expect(again!['a']).toBe(existing);
  });

  it('with no account and no new id is NOT_FOUND', async () => {
    await expectRule(bind(randomPhone(), null), 'NOT_FOUND');
  });

  it('two concurrent binds for one new phone end in one account', async () => {
    const phone = randomPhone();
    const [u1, u2] = [await seedAuthUser(), await seedAuthUser()];
    // Park both binds on the phone lock, held by a dedicated connection.
    const holder = connect();
    open.push(holder);
    await holder`begin`;
    await holder`select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(${'phone:' + phone}, 0))`;
    const binds = [u1, u2].map((u) => {
      const p = bind(phone, u);
      p.catch(() => {});
      return p;
    });
    await waitParked('%sign_in_bind%', 2);
    await holder`commit`;
    const [a, b] = await Promise.all(binds);
    expect(a![0]!['a']).toBe(b![0]!['a']);
    expect(await accountCount(phone)).toBe(1);
  });
});

describe('the live-phone unique index', () => {
  it('a second enabled account cannot take the same verified phone, but a disabled one can hold it', async () => {
    const phone = randomPhone();
    await accountWith(phone);
    const second = await seedAccount();
    await expectSqlState(
      Promise.resolve(
        owner`update app.app_accounts set verified_phone_e164 = ${phone}, phone_verified_at = now() where id = ${second}`,
      ),
      '23505',
      'app_accounts_verified_phone_live_key',
    );
    await owner`update app.app_accounts set access_state = 'disabled' where id = ${second}`;
    await owner`update app.app_accounts set verified_phone_e164 = ${phone}, phone_verified_at = now() where id = ${second}`;
    expect(await accountCount(phone)).toBe(2);
  });
});

describe('session_register_for', () => {
  const register = (account: string, session: string, proof: string) =>
    asApiRaw((tx) => tx`select app.session_register_for(${account}::uuid, ${session}::uuid, ${proof})`);

  it('registers a live session for 90 days with its proof and assured_at; a dead session is SESSION_REVOKED', async () => {
    const account = await accountWith(randomPhone());
    const session = await seedAuthSession(account);
    await register(account, session, 'code');
    const [row] = await owner`
      select proof, assured_at is not null as assured, state, security_epoch::int as epoch,
             phone_proof_revision::int as rev,
             extract(epoch from expires_at - now()) / 86400 as days,
             signed_in_at = (select created_at from auth.sessions where id = ${session}) as same_time
        from app.session_access where id = ${session}`;
    expect(row).toMatchObject({ proof: 'code', assured: true, state: 'valid', epoch: 0, rev: 1, same_time: true });
    expect(Number(row!['days'])).toBeGreaterThan(89.9);
    expect(Number(row!['days'])).toBeLessThanOrEqual(90);
    // Registering the same session again changes nothing and does not fail.
    await register(account, session, 'code');

    await expectRule(register(account, randomUUID(), 'code'), 'SESSION_REVOKED');
    // Another account's session is dead for this one.
    const other = await seedAccount();
    await expectRule(register(account, await seedAuthSession(other), 'code'), 'SESSION_REVOKED');
  });

  it('a pin or other proof without a code leaves assured_at empty; desk and desktop_code are assured; an unknown proof is refused', async () => {
    const account = await accountWith(randomPhone());
    const proofs = new Map<string, boolean>([['pin', false], ['desk', true], ['desktop_code', true]]);
    for (const [proof, assured] of proofs) {
      const s = await seedAuthSession(account);
      await register(account, s, proof);
      const [row] = await owner`select proof, assured_at is not null as assured from app.session_access where id = ${s}`;
      expect(row).toMatchObject({ proof, assured });
    }
    await expectSqlState(Promise.resolve(register(account, await seedAuthSession(account), 'bogus')), '23514', 'session_access_proof_check');
  });

  it('refuses a disabled account and a session created before the last epoch bump', async () => {
    const disabled = await accountWith(randomPhone(), 'disabled');
    await expectRule(register(disabled, await seedAuthSession(disabled), 'code'), 'SESSION_REVOKED');

    const bumped = await accountWith(randomPhone());
    const early = await seedAuthSession(bumped);
    await owner`update app.app_accounts set security_epoch = security_epoch + 1 where id = ${bumped}`;
    await expectRule(register(bumped, early, 'code'), 'SESSION_REVOKED');
    await register(bumped, await seedAuthSession(bumped), 'code'); // a session made after the bump is fine
  });
});

describe('sign_in_complete and sign_in_consume', () => {
  async function challenge(opts: { attempts?: number; expired?: boolean; phone?: string } = {}): Promise<string> {
    const id = randomUUID();
    await owner`
      insert into app.phone_challenges
        (id, account_id, session_id, purpose, phone_e164, install_id, client, client_key, code_digest, attempts,
         expires_at, resend_after)
      values (${id}, null, null, 'sign_in', ${opts.phone ?? randomPhone()}, ${randomUUID()}, 'android', ${randomUUID()},
              ${Buffer.alloc(32, 1)}, ${opts.attempts ?? 1},
              now() + ${opts.expired === true ? '-1 minutes' : '5 minutes'}::interval, now())`;
    return id;
  }
  const complete = (c: string, account: string, session: string) =>
    asApiRaw((tx) => tx`select app.sign_in_complete(${c}::uuid, ${account}::uuid, ${session}::uuid)`);
  const consume = (c: string) => asApiRaw((tx) => tx`select app.sign_in_consume(${c}::uuid)`);

  it('sign_in_complete consumes the challenge once and registers the session; the second call is CHALLENGE_INVALID', async () => {
    const phone = randomPhone();
    const account = await accountWith(phone);
    const session = await seedAuthSession(account);
    const c = await challenge({ phone });
    await complete(c, account, session);
    const [row] = await owner`select state, consumed_at is not null as consumed from app.phone_challenges where id = ${c}`;
    expect(row).toMatchObject({ state: 'verified', consumed: true });
    expect((await owner`select proof from app.session_access where id = ${session}`)[0]!['proof']).toBe('code');
    await expectRule(complete(c, account, await seedAuthSession(account)), 'CHALLENGE_INVALID');
  });

  it('refuses a challenge with no counted attempt, an expired one and an unknown one', async () => {
    const phone = randomPhone();
    const account = await accountWith(phone);
    await expectRule(complete(await challenge({ attempts: 0, phone }), account, await seedAuthSession(account)), 'CHALLENGE_INVALID');
    await expectRule(complete(await challenge({ expired: true, phone }), account, await seedAuthSession(account)), 'CHALLENGE_INVALID');
    await expectRule(complete(randomUUID(), account, await seedAuthSession(account)), 'CHALLENGE_INVALID');
  });

  it('a session that cannot be registered leaves the challenge open', async () => {
    const phone = randomPhone();
    const account = await accountWith(phone);
    const c = await challenge({ phone });
    await expectRule(complete(c, account, randomUUID()), 'SESSION_REVOKED');
    expect((await owner`select state from app.phone_challenges where id = ${c}`)[0]!['state']).toBe('open');
  });

  it("sign_in_complete refuses an account that no longer holds the challenge's phone, and leaves the challenge open", async () => {
    const phone = randomPhone();
    const account = await accountWith(phone);
    const c = await challenge({ phone });
    // What account_recover does to the account between sign_in_bind and the mint.
    await owner`
      update app.app_accounts
         set verified_phone_e164 = null, phone_verified_at = null, security_epoch = security_epoch + 1
       where id = ${account}`;
    const session = await seedAuthSession(account); // minted after the bump, so session_register_for accepts it
    await expectRule(complete(c, account, session), 'CHALLENGE_INVALID');
    expect(await owner`select 1 from app.session_access where id = ${session}`).toHaveLength(0);
    expect((await owner`select state, consumed_at is not null as consumed from app.phone_challenges where id = ${c}`)[0]).toMatchObject({
      state: 'open',
      consumed: false,
    });
  });

  it('sign_in_complete refuses a disabled account', async () => {
    const phone = randomPhone();
    const account = await accountWith(phone, 'disabled');
    const c = await challenge({ phone });
    const session = await seedAuthSession(account);
    await expectRule(complete(c, account, session), 'CHALLENGE_INVALID');
    expect(await owner`select 1 from app.session_access where id = ${session}`).toHaveLength(0);
    expect((await owner`select state from app.phone_challenges where id = ${c}`)[0]!['state']).toBe('open');
  });

  it('sign_in_consume consumes without a session, once', async () => {
    const c = await challenge();
    await consume(c);
    expect((await owner`select state, consumed_at is not null as consumed from app.phone_challenges where id = ${c}`)[0]).toMatchObject({
      state: 'verified',
      consumed: true,
    });
    await expectRule(consume(c), 'CHALLENGE_INVALID');
  });
});

describe('orphan_auth_users_sweep', () => {
  it('deletes an hour-old @accounts.invalid user with no account, keeps a younger one and one with an account, and is worker-only', async () => {
    const old = await seedAuthUser();
    const young = await seedAuthUser();
    const withAccount = await seedAuthUser();
    await owner`insert into app.app_accounts (id) values (${withAccount})`;
    const foreign = randomUUID();
    await owner`insert into auth.users (id, email) values (${foreign}, ${'x+' + foreign + '@example.invalid'})`;
    await owner`update auth.users set created_at = now() - interval '2 hours' where id in (${old}, ${withAccount}, ${foreign})`;

    await expectRule(asApiRaw((tx) => tx`select app.orphan_auth_users_sweep(100)`), 'FORBIDDEN');
    const n = await withWorker(async (tx) => (await tx`select app.orphan_auth_users_sweep(1000) as n`)[0]!['n'] as number);
    expect(n).toBeGreaterThanOrEqual(1);
    const left = await owner`select id from auth.users where id in (${old}, ${young}, ${withAccount}, ${foreign})`;
    expect(left.map((r) => r['id']).sort()).toEqual([young, withAccount, foreign].sort());
  });

  it('removes at most the limit it is given', async () => {
    const ids = [await seedAuthUser(), await seedAuthUser(), await seedAuthUser()];
    await owner`update auth.users set created_at = now() - interval '3 hours' where id in ${owner(ids)}`;
    const n = await withWorker(async (tx) => (await tx`select app.orphan_auth_users_sweep(1) as n`)[0]!['n'] as number);
    expect(n).toBe(1);
    await withWorker((tx) => tx`select app.orphan_auth_users_sweep(1000)`);
  });
});
