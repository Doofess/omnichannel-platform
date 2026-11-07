import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import { asApiRaw, expectRule, expectSqlState, owner } from './support/db.js';
import {
  randomPhone,
  seedAccount,
  seedBranch,
  seedMemberActor,
  seedSession,
  seedStaffActor,
  seedVerifiedActor,
  type Actor,
} from './support/fixtures.js';

// Desktop devices (plan 23, Task 2): a 30-day device token per (account, PC install), quick-sign-in code
// challenges bound to a device instead of a session, and the failed-check cap that now spans every purpose.

const sha = (s: string): Buffer => createHash('sha256').update(s).digest();
const token = (): Buffer => sha(randomBytes(32).toString('base64url'));

/** Runs `fn` as `app_api` with the account and session GUCs set (the routes that carry a session). */
async function inCtx<T>(actor: Actor, fn: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
  return (await owner.begin(async (tx) => {
    await tx`SET LOCAL ROLE app_api`;
    await tx`select set_config('app.account_id', ${actor.accountId}, true)`;
    await tx`select set_config('app.session_id', ${actor.sessionId}, true)`;
    await tx`select set_config('app.acting_role', 'account', true)`;
    return fn(tx);
  })) as T;
}

const assure = (a: Actor) => inCtx(a, (tx) => tx`select app.mark_session_assured()`);

async function issue(a: Actor, digest: Buffer, install: string = randomUUID()) {
  const rows = await inCtx(
    a,
    (tx) => tx`select * from app.desktop_device_issue(${install}::uuid, ${digest}, ${'30 days'}::interval)`,
  );
  return { deviceId: rows[0]?.['device_id'] as string, expiresAt: rows[0]?.['expires_at'] as Date };
}

const find = (digest: Buffer) =>
  asApiRaw((tx) => tx`select * from app.desktop_device_find(${digest})`);

type Started = { id: string | null; wait: number };
async function start(
  digest: Buffer,
  opts: { maxHour?: number; maxFailed?: number; resend?: string; codeDigest?: Buffer; id?: string } = {},
): Promise<Started> {
  const rows = await asApiRaw(
    (tx) => tx`
      select * from app.desktop_quick_start(${digest}, ${opts.codeDigest ?? sha('code')}, ${'5 minutes'}::interval,
                                            ${opts.resend ?? '0 seconds'}::interval, ${opts.maxHour ?? 5}, ${opts.maxFailed ?? 10},
                                            ${opts.id ?? null}::uuid)`,
  );
  return { id: (rows[0]?.['challenge_id'] as string | null) ?? null, wait: Number(rows[0]?.['wait_seconds']) };
}

async function attempt(challenge: string, digest: Buffer, maxFailed = 10) {
  const rows = await asApiRaw(
    (tx) => tx`select * from app.desktop_quick_attempt(${challenge}::uuid, ${digest}, ${maxFailed})`,
  );
  return { codeDigest: (rows[0]?.['code_digest'] as Buffer | null) ?? null, wait: Number(rows[0]?.['wait_seconds']) };
}

const complete = (challenge: string, digest: Buffer, next: Buffer) =>
  asApiRaw(
    (tx) => tx`select * from app.desktop_quick_complete(${challenge}::uuid, ${digest}, ${next}, ${'30 days'}::interval)`,
  );

/** A trainer account with a device already issued. */
async function staffWithDevice() {
  const b = await seedBranch();
  const actor = await seedStaffActor(b, 'trainer');
  await assure(actor);
  const digest = token();
  const device = await issue(actor, digest);
  return { b, actor, digest, device, phone: actor.phone as string };
}

describe('app.desktop_device_issue', () => {
  it('issue needs an assured session', async () => {
    const b = await seedBranch();
    const actor = await seedStaffActor(b, 'receptionist');
    await expectRule(issue(actor, token()), 'DESKTOP_CODE_REQUIRED');
    await assure(actor);
    const digest = token();
    const { expiresAt } = await issue(actor, digest);
    const rows = await owner`select * from app.desktop_devices where account_id = ${actor.accountId}`;
    expect(rows).toHaveLength(1);
    const days30 = 30 * 24 * 3600 * 1000;
    expect(Math.abs(expiresAt.getTime() - (Date.now() + days30))).toBeLessThan(60_000);
    const [acc] = await owner`select security_epoch::int as e from app.app_accounts where id = ${actor.accountId}`;
    expect(Number(rows[0]?.['security_epoch'])).toBe(acc?.['e']);
  });

  it('an assurance older than ten minutes is not enough', async () => {
    const b = await seedBranch();
    const actor = await seedStaffActor(b, 'manager');
    await owner`update app.session_access set assured_at = now() - interval '11 minutes' where id = ${actor.sessionId}`;
    await expectRule(issue(actor, token()), 'DESKTOP_CODE_REQUIRED');
    await owner`update app.session_access set assured_at = now() - interval '9 minutes' where id = ${actor.sessionId}`;
    await issue(actor, token());
  });

  it('assurance belongs to one session: a sibling session is not assured', async () => {
    const b = await seedBranch();
    const actor = await seedStaffActor(b, 'manager');
    await assure(actor);
    const sibling: Actor = { ...actor, sessionId: await seedSession(actor.accountId) };
    await expectRule(issue(sibling, token()), 'DESKTOP_CODE_REQUIRED');
  });

  it('issue refuses a member-only account', async () => {
    const b = await seedBranch();
    const member = await seedMemberActor(b);
    await assure(member);
    await expectRule(issue(member, token()), 'STAFF_GRANT_REQUIRED');
    const plain = await seedVerifiedActor();
    await assure(plain);
    await expectRule(issue(plain, token()), 'STAFF_GRANT_REQUIRED');
    expect(await owner`select 1 from app.desktop_devices where account_id in (${member.accountId}, ${plain.accountId})`).toHaveLength(0);
  });

  it('issue refuses an account whose staff grants are all revoked', async () => {
    const b = await seedBranch();
    const actor = await seedStaffActor(b, 'trainer');
    await assure(actor);
    await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${actor.staffId!}`;
    await expectRule(issue(actor, token()), 'STAFF_GRANT_REQUIRED');
  });

  it('issue without a live session is UNAUTHENTICATED', async () => {
    const b = await seedBranch();
    const actor = await seedStaffActor(b, 'trainer');
    await assure(actor);
    await owner`update app.session_access set state = 'revoked' where id = ${actor.sessionId}`;
    await expectRule(issue(actor, token()), 'UNAUTHENTICATED');
  });

  it('issuing again for the same install replaces the old row', async () => {
    const { actor, digest, device } = await staffWithDevice();
    const [first] = await owner`select install_id from app.desktop_devices where id = ${device.deviceId}`;
    const next = token();
    const again = await issue(actor, next, first?.['install_id'] as string);
    expect(again.deviceId).not.toBe(device.deviceId);
    expect(await find(digest)).toHaveLength(0);
    expect(await find(next)).toHaveLength(1);
    const [old] = await owner`select revoked_at, revoked_reason from app.desktop_devices where id = ${device.deviceId}`;
    expect(old?.['revoked_reason']).toBe('replaced');
    expect(old?.['revoked_at']).not.toBeNull();
    // another install of the same account keeps its own live row
    const other = token();
    await issue(actor, other);
    expect(await find(next)).toHaveLength(1);
    expect(await find(other)).toHaveLength(1);
    const live = await owner`select 1 from app.desktop_devices where account_id = ${actor.accountId} and revoked_at is null`;
    expect(live).toHaveLength(2);
  });
});

describe('app.desktop_device_find', () => {
  it('returns the account and verified phone of a live device', async () => {
    const { actor, digest, device, phone } = await staffWithDevice();
    const rows = await find(digest);
    expect(rows.map((r) => ({ ...r }))).toEqual([
      { device_id: device.deviceId, account_id: actor.accountId, phone_e164: phone },
    ]);
    expect(await find(token())).toHaveLength(0);
  });

  it('device dies with the account epoch', async () => {
    const { actor, digest } = await staffWithDevice();
    expect(await find(digest)).toHaveLength(1);
    await owner`update app.app_accounts set security_epoch = security_epoch + 1 where id = ${actor.accountId}`;
    expect(await find(digest)).toHaveLength(0);
  });

  it('device dies when access is locked, the grant is revoked, the device expires or is revoked', async () => {
    for (const kill of [
      (a: Actor) => owner`update app.app_accounts set access_state = 'recovery_locked' where id = ${a.accountId}`,
      (a: Actor) => owner`update app.app_accounts set access_state = 'disabled' where id = ${a.accountId}`,
      (a: Actor) => owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${a.staffId!}`,
      (a: Actor) => owner`update app.staff_members set state = 'disabled' where id = ${a.staffId!}`,
      (a: Actor) => owner`update app.desktop_devices set created_at = now() - interval '2 days', expires_at = now() - interval '1 second' where account_id = ${a.accountId}`,
      (a: Actor) => owner`update app.desktop_devices set revoked_at = now(), revoked_reason = 'forgotten' where account_id = ${a.accountId}`,
      (a: Actor) => owner`update app.app_accounts set verified_phone_e164 = null, phone_verified_at = null where id = ${a.accountId}`,
    ]) {
      const { actor, digest } = await staffWithDevice();
      expect(await find(digest)).toHaveLength(1);
      await kill(actor);
      expect(await find(digest)).toHaveLength(0);
    }
  });
});

describe('app.desktop_quick_start', () => {
  it('opens a device-bound challenge with no session', async () => {
    const { actor, digest, device, phone } = await staffWithDevice();
    const s = await start(digest);
    expect(s.wait).toBe(0);
    const [row] = await owner`select * from app.phone_challenges where id = ${s.id!}`;
    expect(row).toMatchObject({
      account_id: actor.accountId,
      session_id: null,
      device_id: device.deviceId,
      purpose: 'desktop_quick',
      phone_e164: phone,
      state: 'open',
      attempts: 0,
    });
    expect(row?.['code_digest']).toEqual(sha('code'));
  });

  it('uses the caller-chosen challenge id so the code digest can be bound to it', async () => {
    const { digest } = await staffWithDevice();
    const id = randomUUID();
    expect((await start(digest, { id })).id).toBe(id);
  });

  it('an unknown or dead device is DESKTOP_DEVICE_UNKNOWN and sends nothing', async () => {
    await expectRule(start(token()), 'DESKTOP_DEVICE_UNKNOWN');
    const { actor, digest } = await staffWithDevice();
    await owner`update app.app_accounts set security_epoch = security_epoch + 1 where id = ${actor.accountId}`;
    await expectRule(start(digest), 'DESKTOP_DEVICE_UNKNOWN');
    expect(await owner`select 1 from app.phone_challenges where account_id = ${actor.accountId}`).toHaveLength(0);
  });

  it('respects the resend interval', async () => {
    const { actor, digest } = await staffWithDevice();
    expect((await start(digest, { resend: '60 seconds' })).wait).toBe(0);
    const second = await start(digest, { resend: '60 seconds' });
    expect(second.id).toBeNull();
    expect(second.wait).toBeGreaterThan(0);
    expect(second.wait).toBeLessThanOrEqual(60);
    expect(await owner`select 1 from app.phone_challenges where account_id = ${actor.accountId}`).toHaveLength(1);
  });

  it('quick start respects the hourly cap', async () => {
    const { actor, digest } = await staffWithDevice();
    for (let i = 0; i < 5; i++) expect((await start(digest)).wait).toBe(0);
    const sixth = await start(digest);
    expect(sixth.id).toBeNull();
    expect(sixth.wait).toBeGreaterThan(0);
    expect(sixth.wait).toBeLessThanOrEqual(3600);
    expect(await owner`select 1 from app.phone_challenges where account_id = ${actor.accountId}`).toHaveLength(5);
  });

  it('the hourly cap counts other purposes of the account, but not other classes of sends to the same phone', async () => {
    const { actor, digest, phone } = await staffWithDevice();
    // five phone_attach rows of this account within the hour use the cap up
    for (let i = 0; i < 5; i++) {
      await owner`
        insert into app.phone_challenges (account_id, session_id, purpose, phone_e164, state, expires_at, resend_after)
        values (${actor.accountId}, ${actor.sessionId}, 'phone_attach', ${randomPhone()}, 'failed',
                now() + interval '5 minutes', now() - interval '1 minute')`;
    }
    expect((await start(digest)).wait).toBeGreaterThan(0);
    // another account's phone_attach sends to this phone are a different class and no longer use up the quick cap
    // (the Windows PIN-unlock code must still arrive when others send to the same number)
    const other = await staffWithDevice();
    const other2 = await seedAccount();
    const sess2 = await seedSession(other2);
    for (let i = 0; i < 5; i++) {
      await owner`
        insert into app.phone_challenges (account_id, session_id, purpose, phone_e164, state, expires_at, resend_after)
        values (${other2}, ${sess2}, 'phone_attach', ${other.phone}, 'failed', now() + interval '5 minutes', now() - interval '1 minute')`;
    }
    expect((await start(other.digest)).wait).toBe(0);
    void phone;
  });

  it('a phone paused by the failed-check cap gets no new code, but only its own class pauses it', async () => {
    const { actor, digest, phone, device } = await staffWithDevice();
    const other = await seedAccount();
    const sess = await seedSession(other);
    // ten failed phone_attach checks pause phone_attach and sign_in, not the Windows PIN-unlock code
    await owner`
      insert into app.phone_challenges (account_id, session_id, purpose, phone_e164, state, attempts, max_attempts, expires_at, resend_after)
      values (${other}, ${sess}, 'phone_attach', ${phone}, 'failed', 5, 5, now() + interval '5 minutes', now() - interval '1 minute'),
             (${other}, ${sess}, 'phone_attach', ${phone}, 'failed', 5, 5, now() + interval '5 minutes', now() - interval '1 minute')`;
    const unaffected = await start(digest);
    expect(unaffected.id).not.toBeNull();
    // ten failed desktop_quick checks pause it
    await owner`
      insert into app.phone_challenges (account_id, session_id, device_id, purpose, phone_e164, state, attempts, max_attempts, expires_at, resend_after)
      values (${actor.accountId}, null, ${device.deviceId}, 'desktop_quick', ${phone}, 'failed', 5, 5, now() + interval '5 minutes', now() - interval '1 minute'),
             (${actor.accountId}, null, ${device.deviceId}, 'desktop_quick', ${phone}, 'failed', 5, 5, now() + interval '5 minutes', now() - interval '1 minute')`;
    const s = await start(digest);
    expect(s.id).toBeNull();
    expect(s.wait).toBeGreaterThanOrEqual(3600);
  });
});

describe('app.desktop_quick_attempt', () => {
  it('counts an attempt and returns the stored code digest', async () => {
    const { digest } = await staffWithDevice();
    const s = await start(digest, { codeDigest: sha('abc') });
    const a = await attempt(s.id!, digest);
    expect(a.wait).toBe(0);
    expect(a.codeDigest).toEqual(sha('abc'));
    const [row] = await owner`select attempts from app.phone_challenges where id = ${s.id!}`;
    expect(row?.['attempts']).toBe(1);
  });

  it('refuses another device, an unknown challenge and a dead device', async () => {
    const one = await staffWithDevice();
    const two = await staffWithDevice();
    const s = await start(one.digest);
    await expectRule(attempt(s.id!, two.digest), 'NOT_FOUND');
    await expectRule(attempt(randomUUID(), one.digest), 'NOT_FOUND');
    await expectRule(attempt(s.id!, token()), 'DESKTOP_DEVICE_UNKNOWN');
    await owner`update app.app_accounts set security_epoch = security_epoch + 1 where id = ${one.actor.accountId}`;
    await expectRule(attempt(s.id!, one.digest), 'DESKTOP_DEVICE_UNKNOWN');
  });

  it('stops after max_attempts and after expiry', async () => {
    const { digest } = await staffWithDevice();
    const s = await start(digest);
    for (let i = 0; i < 5; i++) expect((await attempt(s.id!, digest)).wait).toBe(0);
    await expectRule(attempt(s.id!, digest), 'CHALLENGE_EXPIRED');
    const s2 = await start(digest);
    await owner`update app.phone_challenges set expires_at = now() - interval '1 second' where id = ${s2.id!}`;
    await expectRule(attempt(s2.id!, digest), 'CHALLENGE_EXPIRED');
  });

  it('quick attempts count toward the per-phone daily cap', async () => {
    const { digest, phone } = await staffWithDevice();
    const first = await start(digest);
    const second = await start(digest);
    for (let i = 0; i < 5; i++) await attempt(first.id!, digest);
    for (let i = 0; i < 5; i++) await attempt(second.id!, digest);
    // a phone_attach check on a session of another account is a different class and does not see the quick cap
    const asker = await seedVerifiedActor();
    const wait = await inCtx(asker, (tx) => tx`select app.code_phone_check_wait(${phone}, 10) as wait`);
    expect(Number(wait[0]?.['wait'])).toBe(0);
    // and the next quick attempt on a fresh challenge is held back before it is counted
    await owner`update app.phone_challenges set state = 'failed' where id in (${first.id!}, ${second.id!})`;
    const third = await start(digest, { maxFailed: 10 });
    expect(third.id).toBeNull();
    expect(third.wait).toBeGreaterThanOrEqual(3600);
  });

  it('a quick attempt over the cap returns a wait and counts nothing', async () => {
    const { digest } = await staffWithDevice();
    const s = await start(digest);
    expect((await attempt(s.id!, digest, 2)).wait).toBe(0);
    expect((await attempt(s.id!, digest, 2)).wait).toBe(0);
    const held = await attempt(s.id!, digest, 2);
    expect(held.wait).toBeGreaterThanOrEqual(3600);
    expect(held.codeDigest).toBeNull();
    const [row] = await owner`select attempts from app.phone_challenges where id = ${s.id!}`;
    expect(row?.['attempts']).toBe(2);
  });

  it('desktop_sign_in and phone_attach checks are another class and do not count toward the quick cap', async () => {
    const { digest, phone } = await staffWithDevice();
    const other = await seedAccount();
    const sess = await seedSession(other);
    await owner`
      insert into app.phone_challenges (account_id, session_id, purpose, phone_e164, state, attempts, max_attempts, expires_at, resend_after)
      values (${other}, ${sess}, 'desktop_sign_in', ${phone}, 'failed', 5, 5, now() + interval '5 minutes', now() - interval '1 minute')`;
    const s = await start(digest);
    // five failed desktop_sign_in checks are on record for this phone, but they are not counted here: the five
    // attempts of the challenge itself stay under the cap of nine, and only the quick checks reach it
    for (let i = 0; i < 5; i++) expect((await attempt(s.id!, digest, 9)).wait).toBe(0);
    const [row] = await owner`select attempts from app.phone_challenges where id = ${s.id!}`;
    expect(row?.['attempts']).toBe(5);
  });
});

describe('app.desktop_quick_complete', () => {
  it('complete rotates the token', async () => {
    const { actor, digest } = await staffWithDevice();
    const s = await start(digest);
    await attempt(s.id!, digest);
    const next = token();
    const rows = await complete(s.id!, digest, next);
    expect(rows[0]?.['account_id']).toBe(actor.accountId);
    const days30 = 30 * 24 * 3600 * 1000;
    expect(Math.abs((rows[0]?.['expires_at'] as Date).getTime() - (Date.now() + days30))).toBeLessThan(60_000);
    expect(await find(digest)).toHaveLength(0);
    expect(await find(next)).toHaveLength(1);
    const [c] = await owner`select state from app.phone_challenges where id = ${s.id!}`;
    expect(c?.['state']).toBe('verified');
    // the challenge is single use, with either token
    await expect(complete(s.id!, digest, token())).rejects.toMatchObject({ code: 'P0001' });
    await expectRule(complete(s.id!, next, token()), 'CHALLENGE_INVALID');
    expect(await find(next)).toHaveLength(1);
  });

  it('refuses a challenge that has no counted attempt, is expired, or belongs to another device', async () => {
    const one = await staffWithDevice();
    const two = await staffWithDevice();
    const s = await start(one.digest);
    await expectRule(complete(s.id!, one.digest, token()), 'CHALLENGE_INVALID');
    await attempt(s.id!, one.digest);
    await expectRule(complete(s.id!, two.digest, token()), 'CHALLENGE_INVALID');
    await owner`update app.phone_challenges set expires_at = now() - interval '1 second' where id = ${s.id!}`;
    await expectRule(complete(s.id!, one.digest, token()), 'CHALLENGE_INVALID');
    expect(await find(one.digest)).toHaveLength(1);
  });

  it('refuses a dead device and leaves the challenge open', async () => {
    const { actor, digest } = await staffWithDevice();
    const s = await start(digest);
    await attempt(s.id!, digest);
    await owner`update app.app_accounts set security_epoch = security_epoch + 1 where id = ${actor.accountId}`;
    await expectRule(complete(s.id!, digest, token()), 'DESKTOP_DEVICE_UNKNOWN');
    const [c] = await owner`select state from app.phone_challenges where id = ${s.id!}`;
    expect(c?.['state']).toBe('open');
  });
});

describe('app.desktop_device_revoke', () => {
  it('revokes a live device once', async () => {
    const { digest, device } = await staffWithDevice();
    const first = await asApiRaw((tx) => tx`select app.desktop_device_revoke(${digest}) as r`);
    expect(first[0]?.['r']).toBe(true);
    expect(await find(digest)).toHaveLength(0);
    const [row] = await owner`select revoked_reason from app.desktop_devices where id = ${device.deviceId}`;
    expect(row?.['revoked_reason']).toBe('forgotten');
    const again = await asApiRaw((tx) => tx`select app.desktop_device_revoke(${digest}) as r`);
    expect(again[0]?.['r']).toBe(false);
    const unknown = await asApiRaw((tx) => tx`select app.desktop_device_revoke(${token()}) as r`);
    expect(unknown[0]?.['r']).toBe(false);
  });
});

describe('app.mark_session_assured', () => {
  it('sets assured_at on the calling session only', async () => {
    const actor = await seedVerifiedActor();
    const sibling = await seedSession(actor.accountId);
    await assure(actor);
    const rows = await owner`select id, assured_at from app.session_access where account_id = ${actor.accountId}`;
    const mine = rows.find((r) => r['id'] === actor.sessionId);
    const theirs = rows.find((r) => r['id'] === sibling);
    expect(mine?.['assured_at']).not.toBeNull();
    expect(theirs?.['assured_at']).toBeNull();
  });

  it('needs a live session', async () => {
    const actor = await seedVerifiedActor();
    await owner`update app.session_access set state = 'revoked' where id = ${actor.sessionId}`;
    await expectRule(assure(actor), 'UNAUTHENTICATED');
  });

  it('completing the phone step counts as the session code', async () => {
    const accountId = await seedAccount();
    const sessionId = await seedSession(accountId);
    const actor: Actor = { accountId, sessionId, role: 'account' };
    const phone = randomPhone();
    const [c] = await owner`
      insert into app.phone_challenges (account_id, session_id, purpose, phone_e164, state, attempts, expires_at, resend_after)
      values (${accountId}, ${sessionId}, 'phone_attach', ${phone}, 'verified', 1, now() + interval '5 minutes', now())
      returning id`;
    await inCtx(actor, (tx) => tx`select app.complete_phone_attach(${c?.['id'] as string}::uuid)`);
    const [s] = await owner`select assured_at from app.session_access where id = ${sessionId}`;
    expect(s?.['assured_at']).not.toBeNull();
  });
});

describe('table and constraints', () => {
  it('app_api cannot read desktop_devices directly', async () => {
    await staffWithDevice();
    await expectSqlState(asApiRaw((tx) => tx`select * from app.desktop_devices`), '42501');
    await expectSqlState(
      asApiRaw((tx) => tx`update app.desktop_devices set revoked_at = null`),
      '42501',
    );
    const [t] = await owner`
      select c.relrowsecurity as rls, c.relforcerowsecurity as forced,
             (select count(*) from pg_policy p where p.polrelid = c.oid)::int as policies
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'app' and c.relname = 'desktop_devices'`;
    expect({ ...t }).toEqual({ rls: true, forced: true, policies: 0 });
  });

  it('only app_api may execute the desktop functions and their helpers', async () => {
    const fns = [
      'app.desktop_device_issue(uuid, bytea, interval)',
      'app.desktop_device_find(bytea)',
      'app.desktop_quick_start(bytea, bytea, interval, interval, integer, integer, uuid)',
      'app.desktop_quick_attempt(uuid, bytea, integer)',
      'app.desktop_quick_complete(uuid, bytea, bytea, interval)',
      'app.desktop_device_revoke(bytea)',
      'app.mark_session_assured()',
      'app.account_has_staff_grant(uuid)',
      'app.code_send_wait(uuid, text, text, integer)',
      'app.phone_failed_check_wait(text, integer, boolean)',
    ];
    for (const f of fns) {
      const [r] = await owner`
        select has_function_privilege('app_api', ${f}, 'EXECUTE') as api,
               has_function_privilege('anon', ${f}, 'EXECUTE') as anon,
               has_function_privilege('authenticated', ${f}, 'EXECUTE') as auth,
               has_function_privilege('service_role', ${f}, 'EXECUTE') as service`;
      expect({ f, ...r }).toEqual({ f, api: true, anon: false, auth: false, service: false });
    }
  });

  it('session_id null only for desktop_quick', async () => {
    const actor = await seedVerifiedActor();
    await expectSqlState(
      owner`insert into app.phone_challenges (account_id, session_id, purpose, phone_e164, expires_at, resend_after)
            values (${actor.accountId}, null, 'phone_attach', ${randomPhone()}, now() + interval '5 minutes', now())`,
      '23514',
      'phone_challenges_session_purpose',
    );
    // a desktop_quick row needs a device and must not carry a session
    await expectSqlState(
      owner`insert into app.phone_challenges (account_id, session_id, purpose, phone_e164, expires_at, resend_after)
            values (${actor.accountId}, ${actor.sessionId}, 'desktop_quick', ${randomPhone()}, now() + interval '5 minutes', now())`,
      '23514',
    );
    await expectSqlState(
      owner`insert into app.phone_challenges (account_id, session_id, purpose, phone_e164, expires_at, resend_after)
            values (${actor.accountId}, null, 'desktop_quick', ${randomPhone()}, now() + interval '5 minutes', now())`,
      '23514',
      'phone_challenges_device_purpose',
    );
    // a session-bound purpose cannot carry a device
    const { device } = await staffWithDevice();
    await expectSqlState(
      owner`insert into app.phone_challenges (account_id, session_id, purpose, phone_e164, device_id, expires_at, resend_after)
            values (${actor.accountId}, ${actor.sessionId}, 'desktop_sign_in', ${randomPhone()}, ${device.deviceId}, now() + interval '5 minutes', now())`,
      '23514',
      'phone_challenges_device_purpose',
    );
    // desktop_sign_in itself is a valid session-bound purpose
    await owner`insert into app.phone_challenges (account_id, session_id, purpose, phone_e164, expires_at, resend_after)
                values (${actor.accountId}, ${actor.sessionId}, 'desktop_sign_in', ${randomPhone()}, now() + interval '5 minutes', now())`;
  });

  it('app_api cannot see or write device-bound challenges through the table', async () => {
    const { actor, digest, device } = await staffWithDevice();
    const s = await start(digest);
    // no policy matches a row without a session, whoever the caller is
    expect(await inCtx(actor, (tx) => tx`select id from app.phone_challenges where id = ${s.id!}`)).toHaveLength(0);
    const upd = await inCtx(actor, (tx) => tx`update app.phone_challenges set state = 'verified' where id = ${s.id!} returning id`);
    expect(upd).toHaveLength(0);
    await expect(
      inCtx(actor, (tx) => tx`
        insert into app.phone_challenges (account_id, session_id, purpose, phone_e164, device_id, expires_at, resend_after)
        values (${actor.accountId}, ${actor.sessionId}, 'desktop_quick', ${randomPhone()}, ${device.deviceId}, now() + interval '5 minutes', now())`),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('the guard freezes device_id and the session', async () => {
    const { device } = await staffWithDevice();
    const actor = await seedVerifiedActor();
    const [c] = await owner`
      insert into app.phone_challenges (account_id, session_id, purpose, phone_e164, expires_at, resend_after)
      values (${actor.accountId}, ${actor.sessionId}, 'desktop_sign_in', ${randomPhone()}, now() + interval '5 minutes', now())
      returning id`;
    const id = c?.['id'] as string;
    await expectRule(
      inCtx(actor, (tx) => tx`update app.phone_challenges set device_id = ${device.deviceId} where id = ${id}`),
      'CHALLENGE_IMMUTABLE',
    );
    await expectRule(
      inCtx(actor, (tx) => tx`update app.phone_challenges set session_id = null where id = ${id}`),
      'CHALLENGE_IMMUTABLE',
    );
  });

  it('new purposes only: an unknown purpose still fails the purpose check', async () => {
    const actor = await seedVerifiedActor();
    await expectSqlState(
      owner`insert into app.phone_challenges (account_id, session_id, purpose, phone_e164, expires_at, resend_after)
            values (${actor.accountId}, ${actor.sessionId}, 'login', ${randomPhone()}, now() + interval '5 minutes', now())`,
      '23514',
      'phone_challenges_purpose_check',
    );
  });
});
