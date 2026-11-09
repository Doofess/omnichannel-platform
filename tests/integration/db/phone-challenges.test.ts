import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { asApiRaw, expectSqlState, owner } from './support/db.js';
import { randomPhone, seedAccount } from './support/fixtures.js';

// app.phone_challenges after plan R: only the 'sign_in' and 'desktop_quick' purposes remain, both session-less, and no
// API statement touches the table (the sign-in and PIN-unlock functions reach it as its owner). The session-bound
// challenge helpers (code_issue_wait, code_check_wait, code_phone_check_wait), phone_bound_elsewhere and
// phone_code_eligible went with the phone route (sign-in-removal.test.ts); sign-in-challenges.test.ts and
// desktop-devices.test.ts cover the functions that count and cap the remaining purposes.

/** A `sign_in` row, inserted through the owner connection: it has no account and no session, only an install and a key. */
async function signInRow(
  over: { purpose?: string; phone?: string; attempts?: number; maxAttempts?: number; account?: string } = {},
): Promise<string> {
  const [r] = await owner`
    insert into app.phone_challenges
      (account_id, session_id, purpose, install_id, client, client_key, phone_e164, attempts, max_attempts, expires_at, resend_after)
    values (${over.account ?? null}, null, ${over.purpose ?? 'sign_in'}, ${randomUUID()}::uuid, 'android', ${randomUUID()}, ${over.phone ?? randomPhone()},
            ${over.attempts ?? 0}, ${over.maxAttempts ?? 5}, now() + interval '5 minutes', now() + interval '1 minute')
    returning id`;
  return r?.['id'] as string;
}

describe('app.phone_challenges table', () => {
  it('has forced RLS, no plaintext code column, and no privilege at all for app_api', async () => {
    const [t] = await owner`
      select c.relrowsecurity as rls, c.relforcerowsecurity as forced
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'app' and c.relname = 'phone_challenges'`;
    expect({ ...t }).toEqual({ rls: true, forced: true });
    const cols = await owner`
      select column_name from information_schema.columns
      where table_schema = 'app' and table_name = 'phone_challenges'`;
    const names = cols.map((r) => r['column_name'] as string);
    // the only code-like columns are the keyed digest (D200) and the timestamp a correct code was seen: never the code itself
    expect(names.filter((n) => /code|otp|token|secret/i.test(n))).toEqual(['code_digest', 'code_matched_at']);
    const [priv] = await owner`
      select has_table_privilege('app_api', 'app.phone_challenges', 'SELECT') as s,
             has_table_privilege('app_api', 'app.phone_challenges', 'INSERT') as i,
             has_table_privilege('app_api', 'app.phone_challenges', 'UPDATE') as u,
             has_table_privilege('app_api', 'app.phone_challenges', 'DELETE') as d,
             has_table_privilege('app_api', 'app.phone_challenges', 'TRUNCATE') as t`;
    expect({ ...priv }).toEqual({ s: false, i: false, u: false, d: false, t: false });
    const policies = await owner`select 1 from pg_policies where schemaname = 'app' and tablename = 'phone_challenges'`;
    expect(policies).toHaveLength(0);
  });

  it('has no guard trigger or function and no provider factor or challenge columns (unreachable since app_api lost every grant)', async () => {
    const trg = await owner`
      select tgname from pg_trigger where tgrelid = 'app.phone_challenges'::regclass and not tgisinternal order by tgname`;
    expect(trg.map((r) => r['tgname'])).toEqual(['phone_challenges_touch_version']);
    const fn = await owner`
      select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'app' and p.proname = 'phone_challenges_guard'`;
    expect(fn).toHaveLength(0);
    const cols = await owner`
      select column_name from information_schema.columns
       where table_schema = 'app' and table_name = 'phone_challenges'
         and column_name in ('provider_factor_id', 'provider_challenge_id')`;
    expect(cols).toHaveLength(0);
  });

  it('app_api can neither read nor write it', async () => {
    const id = await signInRow();
    await expectSqlState(asApiRaw((tx) => tx`select id from app.phone_challenges where id = ${id}`), '42501');
    await expectSqlState(asApiRaw((tx) => tx`update app.phone_challenges set attempts = 1 where id = ${id}`), '42501');
    await expectSqlState(
      asApiRaw(
        (tx) => tx`
          insert into app.phone_challenges (purpose, install_id, client, client_key, phone_e164, expires_at, resend_after)
          values ('sign_in', ${randomUUID()}::uuid, 'android', ${randomUUID()}, ${randomPhone()},
                  now() + interval '5 minutes', now() + interval '1 minute')`,
      ),
      '42501',
    );
  });

  it('checks: purpose, E.164, attempts bounds', async () => {
    // the account pairing is checked first (it sorts before the purpose check), so the unknown purposes carry an account
    const account = await seedAccount();
    await expectSqlState(signInRow({ purpose: 'login', account }), '23514', 'phone_challenges_purpose_check');
    await expectSqlState(signInRow({ phone: '0501234567' }), '23514', 'phone_challenges_phone_e164');
    await expectSqlState(signInRow({ attempts: 6 }), '23514', 'phone_challenges_attempts_check');
    // the staff step-up purpose is gone (D202), and so are the purposes of the removed session-bound flows
    await expectSqlState(signInRow({ purpose: 'staff_step_up', account }), '23514', 'phone_challenges_purpose_check');
  });

  it('the version counter moves on update', async () => {
    const id = await signInRow();
    await owner`update app.phone_challenges set attempts = 1 where id = ${id}`;
    const [r] = await owner`select version from app.phone_challenges where id = ${id}`;
    expect(Number(r?.['version'])).toBe(2);
  });
});

describe('staff-phone helpers are retired (D202)', () => {
  it('app.account_staff_phone and app.account_staff_grants no longer exist', async () => {
    const [r] = await owner`
      select to_regprocedure('app.account_staff_phone(uuid)') as p, to_regprocedure('app.account_staff_grants(uuid)') as g`;
    expect(r).toEqual({ p: null, g: null });
  });
});

describe('function exposure', () => {
  it('the shared cap helpers are SECURITY DEFINER with an empty search_path and executable by app_api only', async () => {
    const rows = await owner`
      select p.proname, p.prosecdef, p.proconfig, has_function_privilege('app_api', p.oid, 'EXECUTE') as api,
             has_function_privilege('public', p.oid, 'EXECUTE') as pub
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'app' and p.proname in ('code_send_wait', 'phone_failed_check_wait')`;
    expect(rows).toHaveLength(2);
    for (const r of rows) {
      expect(r['prosecdef']).toBe(true);
      expect(r['proconfig']).toContain('search_path=""');
      expect(r['pub']).toBe(false);
    }
  });
});

/** A `sign_in` row of the phone created `minutesAgo` minutes ago, as the cap helpers read it. */
async function agedRow(phone: string, minutesAgo: number, state = 'failed', attempts = 0): Promise<void> {
  await owner`
    insert into app.phone_challenges
      (account_id, session_id, purpose, install_id, client, client_key, phone_e164, state, attempts, max_attempts,
       expires_at, resend_after, created_at)
    values (null, null, 'sign_in', ${randomUUID()}::uuid, 'android', ${randomUUID()}, ${phone}, ${state}, ${attempts}, 10,
            now() + interval '5 minutes', now() - make_interval(mins => ${minutesAgo}), now() - make_interval(mins => ${minutesAgo}))`;
}

describe('app.phone_failed_check_wait (D198): the failed-check cap per number', () => {
  const wait = async (phone: string, max = 10): Promise<number> => {
    const [r] = await owner`select app.phone_failed_check_wait(${phone}, ${max}::int, false) as w`;
    return Number(r?.['w']);
  };

  it('is 0 below the cap and counts the attempts of every challenge of the number', async () => {
    const phone = randomPhone();
    expect(await wait(phone)).toBe(0);
    await agedRow(phone, 120, 'failed', 4);
    await agedRow(phone, 90, 'failed', 4);
    expect(await wait(phone)).toBe(0); // 8 of 10
    await agedRow(phone, 80, 'failed', 2);
    expect(await wait(phone)).toBeGreaterThan(0); // 10 of 10
  });

  it('the wait runs until enough old checks age out', async () => {
    const phone = randomPhone();
    await agedRow(phone, 20 * 60, 'failed', 6);
    await agedRow(phone, 60, 'failed', 4);
    // the 20 h row carries 6 checks: once it ages out (in 4 h) the sum drops to 4
    expect(await wait(phone)).toBe(4 * 3600);
  });

  it('the wait is rounded up to a whole hour, at least one hour', async () => {
    const phone = randomPhone();
    await agedRow(phone, 23 * 60 + 40, 'failed', 10); // ages out in 20 minutes
    expect(await wait(phone)).toBe(3600);
    const phone2 = randomPhone();
    await agedRow(phone2, 21 * 60 + 30, 'failed', 10); // 2 h 30 min left
    expect(await wait(phone2)).toBe(3 * 3600);
  });

  it('a later row with no attempts cannot win the pick', async () => {
    const phone = randomPhone();
    await agedRow(phone, 120, 'failed', 10);
    await agedRow(phone, 60, 'failed', 0);
    expect(await wait(phone)).toBe(22 * 3600); // the 2 h old row, not the 1 h old one
  });

  it('verified challenges and rows older than 24 h do not count', async () => {
    const phone = randomPhone();
    await agedRow(phone, 120, 'verified', 6);
    await agedRow(phone, 23 * 60, 'failed', 4);
    expect(await wait(phone)).toBe(0); // 4 of 10: the verified row's 6 do not count
    await agedRow(phone, 25 * 60, 'failed', 10);
    expect(await wait(phone)).toBe(0);
  });
});

describe('app.code_send_wait: the hourly send cap per number', () => {
  const wait = async (phone: string, max = 5): Promise<number> => {
    const [r] = await owner`select app.code_send_wait(null::uuid, 'sign_in', ${phone}, ${max}::int) as w`;
    return Number(r?.['w']);
  };

  it('caps sends per number per hour, and the oldest row ageing out frees a slot', async () => {
    const phone = randomPhone();
    for (let i = 0; i < 4; i += 1) await agedRow(phone, 10 + i);
    expect(await wait(phone)).toBe(0); // 4 of 5 used
    await agedRow(phone, 20); // the oldest, 20 minutes ago
    const w = await wait(phone);
    expect(w).toBeGreaterThan(39 * 60);
    expect(w).toBeLessThanOrEqual(40 * 60);
  });

  it('rows older than an hour do not count', async () => {
    const phone = randomPhone();
    for (let i = 0; i < 6; i += 1) await agedRow(phone, 61 + i);
    expect(await wait(phone)).toBe(0);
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
