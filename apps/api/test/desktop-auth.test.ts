import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { decodeJwt } from 'jose';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  seedBranch,
  seedStaffActor,
  type Actor,
} from '../../../tests/integration/db/support/fixtures.js';
import { resolveRequest } from '../src/auth/session.js';
import { deviceDigest, newDeviceToken } from '../src/desktop/devices.js';
import { supabaseSessionMinter } from '../src/auth/session-minter.js';
import { DomainError } from '@omni/booking-domain';
import { FakeMinter } from './support/fake-minter.js';
import { SUPABASE_URL, testApp, tokenFor } from './support/harness.js';

// Plan 23, Task 3 (plan R, Task 2): the Windows device routes. A remembered PC is seeded through the owner connection;
// the first device token comes from the phone and desk sign-ins (sign-in.test.ts, desk-sign-in.test.ts). VERIFY_MODE=fake: the fake sender records every send and the code is always 123456.

const minter = new FakeMinter();
const { app, db, fake } = testApp({ sessionMinter: minter });
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});
beforeEach(() => {
  fake.reset();
  minter.minted.length = 0;
  minter.failWith = undefined;
  minter.revoked.length = 0;
  minter.created.length = 0;
  minter.deleted.length = 0;
  minter.createUserBarrier(0);
  minter.revokeFails = false;
  minter.afterMint = undefined;
  minter.lastAccessToken = undefined;
});

const BASE = '/api/v1/auth/desktop';
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;

function post(path: string, body: unknown, opts: { token?: string; key?: string | null; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/json', ...opts.headers };
  if (opts.token !== undefined) headers['authorization'] = `Bearer ${opts.token}`;
  const key = opts.key === undefined ? null : opts.key;
  if (key !== null) headers['idempotency-key'] = key;
  return app.request(`${BASE}${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
}
const withKey = (token: string) => ({ token, key: randomUUID() });

interface Body {
  data?: Record<string, unknown>;
  code?: string;
  detail?: string;
}
const json = async (res: Response): Promise<Body> => (await res.json()) as Body;
async function expectProblem(res: Response, status: number, code: string): Promise<Body> {
  const body = await json(res);
  expect(res.status, JSON.stringify(body)).toBe(status);
  expect(res.headers.get('content-type')).toMatch(/^application\/problem\+json/);
  expect(body.code).toBe(code);
  return body;
}

const clearResend = (accountId: string) =>
  owner`update app.phone_challenges set resend_after = now() - interval '1 second' where account_id = ${accountId}`;

interface Staff {
  actor: Actor;
  token: string;
  phone: string;
}
async function staff(): Promise<Staff> {
  const b = await seedBranch();
  const actor = await seedStaffActor(b, 'trainer');
  return { actor, token: await tokenFor(actor), phone: actor.phone as string };
}

/**
 * A remembered PC for a staff member, seeded through the owner connection: the session is marked assured and the device
 * row is issued by the same SQL function the phone and desk sign-ins use (the old Windows code step is gone). Returns the
 * device token.
 */
async function rememberPc(s: Staff, install = randomUUID()): Promise<string> {
  const token = newDeviceToken();
  await owner`update app.session_access set assured_at = now() where id = ${s.actor.sessionId}`;
  await owner`
    select app.desktop_device_issue_for(${s.actor.accountId}::uuid, ${s.actor.sessionId}::uuid, ${install}::uuid,
                                        ${deviceDigest(token)}, ${'90 days'}::interval)`;
  return token;
}

async function quickStart(deviceToken: string, locale: 'he' | 'en' = 'he'): Promise<Response> {
  return post('/quick-challenges', { device_token: deviceToken, locale });
}
async function quickChallenge(deviceToken: string): Promise<string> {
  const res = await quickStart(deviceToken);
  expect(res.status, JSON.stringify(await res.clone().json())).toBe(201);
  return (await json(res)).data?.['challenge_id'] as string;
}
const quickSession = (deviceToken: string, challengeId: string, code = '123456') =>
  post('/quick-sessions', { device_token: deviceToken, challenge_id: challengeId, code });

describe('quick sign-in with a remembered device', () => {
  it('quick sign-in mints a working session', async () => {
    const s = await staff();
    const t1 = await rememberPc(s);
    fake.reset();
    await clearResend(s.actor.accountId);

    const started = await quickStart(t1, 'en');
    expect(started.status).toBe(201);
    const startedBody = await json(started);
    expect(Object.keys(startedBody.data ?? {}).sort()).toEqual(['challenge_id', 'resend_after']);
    expect(fake.sent).toEqual([{ phoneE164: s.phone, code: '123456', locale: 'en' }]);

    const res = await quickSession(t1, startedBody.data?.['challenge_id'] as string);
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(200);
    const data = (await json(res)).data as Record<string, string | number>;
    expect(Object.keys(data).sort()).toEqual(['access_token', 'device_expires_at', 'device_token', 'expires_at', 'refresh_token']);
    expect(data['device_token']).toMatch(TOKEN_SHAPE);
    expect(data['device_token']).not.toBe(t1);
    expect(minter.minted).toEqual([s.actor.accountId]);

    const me = await app.request('/api/v1/me', { headers: { authorization: `Bearer ${data['access_token']}` } });
    expect(me.status).toBe(200);

    // The new token is the live one.
    await clearResend(s.actor.accountId);
    expect((await quickStart(data['device_token'] as string)).status).toBe(201);
  });

  it('old token after rotation is unknown', async () => {
    const s = await staff();
    const t1 = await rememberPc(s);
    const id = await quickChallenge(t1);
    expect((await quickSession(t1, id)).status).toBe(200);
    fake.reset();
    await clearResend(s.actor.accountId);
    await expectProblem(await quickStart(t1), 401, 'DESKTOP_DEVICE_UNKNOWN');
    expect(fake.sent).toHaveLength(0);
    // The challenge cannot be completed again with the old token either.
    await expectProblem(await quickSession(t1, id), 401, 'DESKTOP_DEVICE_UNKNOWN');
  });

  it('a token that never existed and a token that is dead answer identically', async () => {
    const s = await staff();
    const t1 = await rememberPc(s);
    await post('/devices/revoke', { device_token: t1 });
    const dead = await quickStart(t1);
    const never = await quickStart('x'.repeat(43));
    const garbage = await quickStart('not a token \u0000 at all');
    const deadBody = await expectProblem(dead, 401, 'DESKTOP_DEVICE_UNKNOWN');
    const neverBody = await expectProblem(never, 401, 'DESKTOP_DEVICE_UNKNOWN');
    const garbageBody = await expectProblem(garbage, 401, 'DESKTOP_DEVICE_UNKNOWN');
    expect(neverBody.detail).toBe(deadBody.detail);
    expect(garbageBody.detail).toBe(deadBody.detail);
    expect(fake.sent.filter((m) => m.phoneE164 === s.phone)).toHaveLength(0); // no code for an unknown or dead token
  });

  it.each([
    ['the account epoch moves (recovery)', (a: Actor) => owner`update app.app_accounts set security_epoch = security_epoch + 1 where id = ${a.accountId}`],
    ['the account is disabled', (a: Actor) => owner`update app.app_accounts set access_state = 'disabled' where id = ${a.accountId}`],
    ['the staff grant is revoked', (a: Actor) => owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${a.staffId!}`],
  ])('revoked access: quick start is unknown and sends nothing when %s', async (_name, kill) => {
    const s = await staff();
    const t1 = await rememberPc(s);
    fake.reset();
    await clearResend(s.actor.accountId);
    await kill(s.actor);
    await expectProblem(await quickStart(t1), 401, 'DESKTOP_DEVICE_UNKNOWN');
    expect(fake.sent).toHaveLength(0);
  });

  it('access that dies between the code and the session stops the session', async () => {
    const s = await staff();
    const t1 = await rememberPc(s);
    const id = await quickChallenge(t1);
    await owner`update app.app_accounts set security_epoch = security_epoch + 1 where id = ${s.actor.accountId}`;
    await expectProblem(await quickSession(t1, id), 401, 'DESKTOP_DEVICE_UNKNOWN');
    expect(minter.minted).toHaveLength(0);
  });

  it('minting failure keeps the token', async () => {
    const s = await staff();
    const t1 = await rememberPc(s);
    const id = await quickChallenge(t1);
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    minter.failWith = new DomainError('TEMPORARILY_UNAVAILABLE');
    const failed = await quickSession(t1, id);
    const logged = JSON.stringify(spy.mock.calls);
    spy.mockRestore();
    await expectProblem(failed, 503, 'TEMPORARILY_UNAVAILABLE');
    expect(logged).not.toContain(t1);

    // The old token still starts a new challenge, and the first one is still open for the right code.
    minter.failWith = undefined;
    await clearResend(s.actor.accountId);
    expect((await quickStart(t1)).status).toBe(201);
    const retry = await quickSession(t1, id);
    expect(retry.status, JSON.stringify(await retry.clone().json())).toBe(200);
  });

  it('a completion that fails after minting revokes the minted session, and still answers the completion error', async () => {
    const s = await staff();
    const t1 = await rememberPc(s);
    const id = await quickChallenge(t1);
    // The device dies after the session was minted but before the device moves to its new token.
    minter.afterMint = async (accountId) => {
      await owner`update app.app_accounts set security_epoch = security_epoch + 1 where id = ${accountId}`;
    };
    await expectProblem(await quickSession(t1, id), 401, 'DESKTOP_DEVICE_UNKNOWN');
    expect(minter.minted).toEqual([s.actor.accountId]);
    expect(minter.revoked).toEqual([minter.lastAccessToken]);
  });

  it('a failing revoke does not change the answer and is logged without the token', async () => {
    const s = await staff();
    const t1 = await rememberPc(s);
    const id = await quickChallenge(t1);
    minter.revokeFails = true;
    minter.afterMint = async (accountId) => {
      await owner`update app.app_accounts set security_epoch = security_epoch + 1 where id = ${accountId}`;
    };
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failed = await quickSession(t1, id);
    const logged = JSON.stringify(spy.mock.calls);
    spy.mockRestore();
    await expectProblem(failed, 401, 'DESKTOP_DEVICE_UNKNOWN');
    expect(minter.revoked).toHaveLength(1);
    expect(logged).not.toContain(minter.lastAccessToken ?? 'unreachable-marker');
  });

  it('without a session minter the route answers TEMPORARILY_UNAVAILABLE and keeps the token', async () => {
    const bare = testApp();
    try {
      const s = await staff();
      const t1 = await rememberPc(s);
      const id = await quickChallenge(t1);
      const res = await bare.app.request(`${BASE}/quick-sessions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ device_token: t1, challenge_id: id, code: '123456' }),
      });
      await expectProblem(res, 503, 'TEMPORARILY_UNAVAILABLE');
      await clearResend(s.actor.accountId);
      expect((await quickStart(t1)).status).toBe(201);
    } finally {
      await bare.db.$client.end({ timeout: 1 });
    }
  });

  it('five wrong codes fail the challenge', async () => {
    const s = await staff();
    const t1 = await rememberPc(s);
    const id = await quickChallenge(t1);
    for (let i = 0; i < 5; i += 1) await expectProblem(await quickSession(t1, id, '000000'), 401, 'CHALLENGE_INVALID');
    // Even the right code is refused now, and nothing is minted.
    await expectProblem(await quickSession(t1, id, '123456'), 401, 'CHALLENGE_EXPIRED');
    expect(minter.minted).toHaveLength(0);
    // The token is untouched: a new challenge starts (after the resend wait).
    await clearResend(s.actor.accountId);
    expect((await quickStart(t1)).status).toBe(201);
  });

  it('ten wrong codes across challenges rate-limit the next quick start', async () => {
    const s = await staff();
    const t1 = await rememberPc(s);
    for (let round = 0; round < 2; round += 1) {
      await clearResend(s.actor.accountId);
      const id = await quickChallenge(t1);
      for (let i = 0; i < 5; i += 1) await expectProblem(await quickSession(t1, id, '000000'), 401, 'CHALLENGE_INVALID');
    }
    fake.reset();
    await clearResend(s.actor.accountId);
    const res = await quickStart(t1);
    const body = await expectProblem(res, 429, 'RATE_LIMITED');
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(body).toMatchObject({ retry_after_seconds: expect.any(Number) as number });
    expect(fake.sent).toHaveLength(0);
  });

  it('the failed-check cap also stops the code check itself with Retry-After', async () => {
    const s = await staff();
    const t1 = await rememberPc(s);
    const ids: string[] = [];
    for (let round = 0; round < 2; round += 1) {
      await clearResend(s.actor.accountId);
      ids.push(await quickChallenge(t1));
    }
    for (const id of ids) for (let i = 0; i < 5; i += 1) await quickSession(t1, id, '000000');
    const res = await quickSession(t1, ids[0] as string, '123456');
    await expectProblem(res, 429, 'RATE_LIMITED');
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0);
  });

  it('a challenge belongs to its device: another challenge id or another device is NOT_FOUND', async () => {
    const a = await staff();
    const b = await staff();
    const ta = await rememberPc(a);
    const tb = await rememberPc(b);
    const idA = await quickChallenge(ta);
    await expectProblem(await quickSession(tb, idA), 404, 'NOT_FOUND');
    await expectProblem(await quickSession(ta, randomUUID()), 404, 'NOT_FOUND');
    expect((await quickSession(ta, idA)).status).toBe(200);
  });

  it('public routes take no session: a stray bearer is not looked at', async () => {
    const s = await staff();
    const t1 = await rememberPc(s);
    await clearResend(s.actor.accountId);
    const res = await post('/quick-challenges', { device_token: t1, locale: 'he' }, { token: 'not-a-jwt' });
    expect(res.status).toBe(201);
  });

  it('bodies are strict', async () => {
    const s = await staff();
    const t1 = await rememberPc(s);
    await expectProblem(await post('/quick-challenges', { device_token: t1, locale: 'he', extra: 1 }), 400, 'INVALID_REQUEST');
    await expectProblem(await post('/quick-sessions', { device_token: t1, challenge_id: 'nope', code: '123456' }), 400, 'INVALID_REQUEST');
    await expectProblem(await post('/quick-sessions', { device_token: t1, challenge_id: randomUUID(), code: '12' }), 400, 'INVALID_REQUEST');
    await expectProblem(await post('/devices/revoke', {}), 400, 'INVALID_REQUEST');
  });
});

describe('secrets stay out of records', () => {
  it('no raw token in idempotency records', async () => {
    const s = await staff();
    const t1 = await rememberPc(s);
    await clearResend(s.actor.accountId);
    const id = await quickChallenge(t1);
    const res = await quickSession(t1, id);
    const data = (await json(res)).data as { device_token: string; access_token: string; refresh_token: string };
    const secrets = [t1, data.device_token, data.access_token, data.refresh_token];
    for (const secret of secrets) {
      const [row] = await owner<{ n: string }[]>`
        select count(*)::text as n from app.api_operations
         where result_reference::text like '%' || ${secret} || '%' or safe_problem::text like '%' || ${secret} || '%'`;
      expect(row?.n).toBe('0');
    }
    // The one-time code is not stored in clear either (the request hash covers it as a keyed digest).
    const [other] = await owner<{ m: string }[]>`
      select count(*)::text as m from app.api_operations
       where request_principal_id = ${s.actor.accountId}::uuid
         and (result_reference::text like '%123456%' or safe_problem::text like '%123456%')`;
    expect(other?.m).toBe('0');
    // The device table holds digests only: no column equals the token's text.
    const rows = await owner`select row_to_json(d)::text as row from app.desktop_devices d where account_id = ${s.actor.accountId}`;
    for (const r of rows) for (const secret of secrets) expect(r['row'] as string).not.toContain(secret);
  });

  it('revoke then quick start', async () => {
    const s = await staff();
    const t1 = await rememberPc(s);
    const revoked = await post('/devices/revoke', { device_token: t1 });
    expect(revoked.status).toBe(200);
    expect((await json(revoked)).data).toEqual({ revoked: true });
    fake.reset();
    await expectProblem(await quickStart(t1), 401, 'DESKTOP_DEVICE_UNKNOWN');
    expect(fake.sent).toHaveLength(0);
    // Forgetting twice, and a token the server never issued, are both answered { revoked: false } with 200.
    const again = await post('/devices/revoke', { device_token: t1 });
    expect(again.status).toBe(200);
    expect((await json(again)).data).toEqual({ revoked: false });
    const unknown = await post('/devices/revoke', { device_token: 'y'.repeat(43) });
    expect(unknown.status).toBe(200);
    expect((await json(unknown)).data).toEqual({ revoked: false });
  });

  it('a second device issue for the same PC replaces the first', async () => {
    const s = await staff();
    const install = randomUUID();
    const first = await rememberPc(s, install);
    await clearResend(s.actor.accountId);
    const second = await rememberPc(s, install);
    expect(second).not.toBe(first);
    await clearResend(s.actor.accountId);
    await expectProblem(await quickStart(first), 401, 'DESKTOP_DEVICE_UNKNOWN');
    expect((await quickStart(second)).status).toBe(201);
  });
});

// The real minter needs the local Auth server and the local stack's secret key (SUPABASE_SECRET_KEY from
// `npx supabase status -o env`, passed through the environment only). CI starts the database only (`supabase db start`),
// so there the suite is skipped; see the note in the Task 3 report.
const SECRET_KEY = process.env['SUPABASE_SECRET_KEY'];
if (SECRET_KEY === undefined) {
  console.warn('desktop-auth: SUPABASE_SECRET_KEY is unset; skipping the real session minter test');
}
describe.skipIf(SECRET_KEY === undefined)('the real session minter against local Supabase', () => {
  it('real minter against local Supabase', async () => {
    const admin = createClient(SUPABASE_URL, SECRET_KEY ?? '', { auth: { persistSession: false, autoRefreshToken: false } });
    const created = await admin.auth.admin.createUser({
      email: `minter+${randomUUID()}@example.invalid`,
      email_confirm: true,
    });
    expect(created.error).toBeNull();
    const userId = created.data.user?.id ?? '';
    try {
      const session = await supabaseSessionMinter({ url: SUPABASE_URL, secretKey: SECRET_KEY ?? '' }).mint(userId);
      expect(session.access_token.split('.')).toHaveLength(3);
      expect(session.refresh_token.length).toBeGreaterThan(5);
      expect(session.expires_at).toBeGreaterThan(Date.now() / 1000);
      const claims = decodeJwt(session.access_token);
      expect(claims.sub).toBe(userId);
      expect(typeof claims['session_id']).toBe('string');
      const { session: info, refused } = await resolveRequest(
        db,
        {
          sub: userId,
          sessionId: claims['session_id'] as string,
          aal: String(claims['aal'] ?? 'aal1'),
          iat: claims.iat ?? 0,
          exp: claims.exp ?? 0,
        },
        { kind: 'account' },
        'GET',
        '/api/v1/me',
      );
      expect(refused).toBeNull();
      expect(info).toMatchObject({ accountId: userId, accessState: 'enabled' });
    } finally {
      await owner`delete from app.session_access where account_id = ${userId}::uuid`;
      await admin.auth.admin.deleteUser(userId);
    }
  });

  it('revoke ends the minted session, and only that one', async () => {
    const admin = createClient(SUPABASE_URL, SECRET_KEY ?? '', { auth: { persistSession: false, autoRefreshToken: false } });
    const created = await admin.auth.admin.createUser({
      email: `revoke+${randomUUID()}@example.invalid`,
      email_confirm: true,
    });
    expect(created.error).toBeNull();
    const userId = created.data.user?.id ?? '';
    try {
      const real = supabaseSessionMinter({ url: SUPABASE_URL, secretKey: SECRET_KEY ?? '' });
      const first = await real.mint(userId);
      const second = await real.mint(userId);
      expect((await admin.auth.getUser(first.access_token)).error).toBeNull();
      await real.revoke(first.access_token);
      expect((await admin.auth.getUser(first.access_token)).error).not.toBeNull();
      // Local scope: the account's other session is still alive.
      expect((await admin.auth.getUser(second.access_token)).error).toBeNull();
    } finally {
      await owner`delete from app.session_access where account_id = ${userId}::uuid`;
      await admin.auth.admin.deleteUser(userId);
    }
  });

  it('a user the Auth server does not have is TEMPORARILY_UNAVAILABLE', async () => {
    const minterUnderTest = supabaseSessionMinter({ url: SUPABASE_URL, secretKey: SECRET_KEY ?? '' });
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await expect(minterUnderTest.mint(randomUUID())).rejects.toMatchObject({ code: 'TEMPORARILY_UNAVAILABLE' });
      expect(JSON.stringify(spy.mock.calls)).not.toContain(SECRET_KEY ?? 'unreachable-marker');
    } finally {
      spy.mockRestore();
    }
  });
});
