import { randomBytes, randomUUID } from 'node:crypto';
import { DomainError } from '@omni/booking-domain';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  randomPhone,
  registerPhone,
  seedAccount,
  seedBranch,
  seedMember,
} from '../../../tests/integration/db/support/fixtures.js';
import { FakeMinter } from './support/fake-minter.js';
import { testApp, testEnv } from './support/harness.js';

// Phone sign-in server plan, Task 2: POST /api/v1/auth/sign-in/codes/:id/verify. Public (no session): a correct code
// finds or creates the account of the phone, mints a session and answers with its tokens.

const minter = new FakeMinter();
const t = testApp({ sessionMinter: minter });
const { app } = t;
afterAll(async () => {
  await t.db.$client.end({ timeout: 1 });
});
beforeEach(() => {
  t.fake.reset();
  minter.minted.length = 0;
  minter.revoked.length = 0;
  minter.created.length = 0;
  minter.deleted.length = 0;
  minter.createUserBarrier(0);
  minter.failWith = undefined;
  minter.revokeFails = false;
  minter.afterMint = undefined;
  minter.lastAccessToken = undefined;
});

const CODES = '/api/v1/auth/sign-in/codes';
type Json = { data: Record<string, unknown> & { session?: Record<string, unknown> }; code?: string };

/** A registered member's phone: the code is really sent (and, in tests, always 123456). */
async function memberPhoneNumber(): Promise<string> {
  const b = await seedBranch();
  const phone = randomPhone();
  const { memberId } = await seedMember(b, { phone });
  await registerPhone(b, memberId, phone);
  return phone;
}

/** Requests a sign-in code and returns the challenge and the install that asked for it. */
async function codeFor(phone: string, server = app, install = randomUUID()): Promise<{ id: string; install: string }> {
  const res = await server.request(CODES, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': randomBytes(16).toString('hex') },
    body: JSON.stringify({ phone_e164: phone, install_id: install, locale: 'he', client: 'android' }),
  });
  expect(res.status).toBe(201);
  return { id: ((await res.json()) as Json).data['challenge_id'] as string, install };
}

function verify(id: string, code: string, install: string, server = app, headers: Record<string, string> = {}) {
  return server.request(`${CODES}/${id}/verify`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ code, install_id: install }),
  });
}

async function accountWith(phone: string, state: 'enabled' | 'recovery_locked' | 'disabled' = 'enabled'): Promise<string> {
  const id = await seedAccount();
  await owner`
    update app.app_accounts
       set verified_phone_e164 = ${phone}, phone_verified_at = now(), phone_proof_revision = 1, access_state = ${state}
     where id = ${id}`;
  return id;
}

const problem = async (res: Response) => ((await res.json()) as Json).code;

describe('POST /auth/sign-in/codes/:id/verify', () => {
  it('a registered member number signs in: 200 with session tokens and a new account holding the phone', async () => {
    const memberPhone = await memberPhoneNumber();
    const { id, install } = await codeFor(memberPhone);
    const res = await verify(id, '123456', install);
    expect(res.status).toBe(200);
    const { data } = (await res.json()) as Json;
    expect(Object.keys(data).sort()).toEqual(['account_id', 'session']);
    expect(Object.keys(data.session!).sort()).toEqual(['access_token', 'expires_in', 'refresh_token']);
    expect(minter.created).toEqual([data['account_id']]);
    const [acc] = await owner`select verified_phone_e164 from app.app_accounts where id = ${data['account_id'] as string}`;
    expect(acc!['verified_phone_e164']).toBe(memberPhone);
    const me = await app.request('/api/v1/me', { headers: { authorization: `Bearer ${data.session!['access_token']}` } });
    expect(me.status).toBe(200);
    expect(((await me.json()) as Json).data).not.toHaveProperty('phone_verification_required');
    expect(Number(data.session!['expires_in'])).toBeGreaterThan(3500);
  });

  it('signing in again finds the same account and creates no auth user', async () => {
    const phone = await memberPhoneNumber();
    const first = await codeFor(phone);
    const a = ((await (await verify(first.id, '123456', first.install)).json()) as Json).data;
    const second = await codeFor(phone);
    const res = await verify(second.id, '123456', second.install);
    expect(res.status).toBe(200);
    expect(((await res.json()) as Json).data['account_id']).toBe(a['account_id']);
    expect(minter.created).toHaveLength(1);
    expect(minter.minted).toEqual([a['account_id'], a['account_id']]);
  });

  it('a wrong code is CHALLENGE_INVALID and mints nothing; any code for an unlisted number is CHALLENGE_INVALID', async () => {
    const phone = await memberPhoneNumber();
    const wrong = await codeFor(phone);
    const res = await verify(wrong.id, '000000', wrong.install);
    expect([res.status, await problem(res)]).toEqual([401, 'CHALLENGE_INVALID']);
    const unlisted = await codeFor(randomPhone());
    const res2 = await verify(unlisted.id, '123456', unlisted.install);
    expect([res2.status, await problem(res2)]).toEqual([401, 'CHALLENGE_INVALID']);
    expect(minter.minted).toEqual([]);
    expect(minter.created).toEqual([]);
    // The wrong code did not spend the challenge: the right one still works.
    expect((await verify(wrong.id, '123456', wrong.install)).status).toBe(200);
  });

  it('another install cannot verify the challenge (CHALLENGE_INVALID)', async () => {
    const { id } = await codeFor(await memberPhoneNumber());
    const res = await verify(id, '123456', randomUUID());
    expect([res.status, await problem(res)]).toEqual([401, 'CHALLENGE_INVALID']);
    expect(minter.minted).toEqual([]);
  });

  it('a challenge id that is not a UUID, and a body that is not a code, are refused', async () => {
    const res = await verify('not-a-uuid', '123456', randomUUID());
    expect([res.status, await problem(res)]).toEqual([401, 'CHALLENGE_INVALID']);
    const { id, install } = await codeFor(await memberPhoneNumber());
    const bad = await verify(id, '12345', install);
    expect([bad.status, await problem(bad)]).toEqual([400, 'INVALID_REQUEST']);
  });

  it('a disabled account is ACCOUNT_DISABLED after a correct code, and no auth user is created', async () => {
    const phone = await memberPhoneNumber();
    await accountWith(phone, 'disabled');
    const { id, install } = await codeFor(phone);
    const res = await verify(id, '123456', install);
    expect([res.status, await problem(res)]).toEqual([403, 'ACCOUNT_DISABLED']);
    expect(minter.created).toEqual([]);
    expect(minter.minted).toEqual([]);
  });

  it('a recovery-locked account is RECOVERY_IN_PROGRESS', async () => {
    const phone = await memberPhoneNumber();
    await accountWith(phone, 'recovery_locked');
    const { id, install } = await codeFor(phone);
    const res = await verify(id, '123456', install);
    expect([res.status, await problem(res)]).toEqual([409, 'RECOVERY_IN_PROGRESS']);
    expect(minter.minted).toEqual([]);
  });

  it('an account unused for 12 months is DESK_SIGN_IN_REQUIRED; nothing is minted and the same code then fails', async () => {
    const phone = await memberPhoneNumber();
    const account = await accountWith(phone);
    await owner`update app.app_accounts set created_at = now() - interval '13 months' where id = ${account}`;
    const { id, install } = await codeFor(phone);
    const res = await verify(id, '123456', install);
    expect([res.status, await problem(res)]).toEqual([403, 'DESK_SIGN_IN_REQUIRED']);
    expect(minter.minted).toEqual([]);
    const again = await verify(id, '123456', install);
    expect([again.status, await problem(again)]).toEqual([401, 'CHALLENGE_INVALID']);
  });

  it('a mint failure leaves the challenge open: the retry with the same code signs in', async () => {
    const { id, install } = await codeFor(await memberPhoneNumber());
    minter.failWith = new DomainError('TEMPORARILY_UNAVAILABLE');
    expect((await verify(id, '123456', install)).status).toBe(503);
    minter.failWith = undefined;
    expect((await verify(id, '123456', install)).status).toBe(200);
    expect(minter.created).toHaveLength(1); // the account made by the first try is the one the retry found
  });

  it('a correct code costs no attempt: four wrong codes, then the right code failing to mint twice, then the right code signs in', async () => {
    const { id, install } = await codeFor(await memberPhoneNumber());
    for (let i = 0; i < 4; i += 1) expect((await verify(id, '000000', install)).status).toBe(401);
    minter.failWith = new DomainError('TEMPORARILY_UNAVAILABLE');
    expect((await verify(id, '123456', install)).status).toBe(503);
    expect((await verify(id, '123456', install)).status).toBe(503);
    minter.failWith = undefined;
    const res = await verify(id, '123456', install);
    expect([res.status, res.status === 200 ? undefined : await problem(res)]).toEqual([200, undefined]);
  });

  it('retries of a correct code during an Auth outage do not pause the number', async () => {
    const roomy = testApp({
      sessionMinter: minter,
      publicLimits: { checkIpHour: { bucket: `check:${randomUUID()}`, max: 1000, windowSeconds: 3600 } },
    });
    const { id, install } = await codeFor(await memberPhoneNumber(), roomy.app);
    minter.failWith = new DomainError('TEMPORARILY_UNAVAILABLE');
    for (let i = 0; i < 11; i += 1) expect((await verify(id, '123456', install, roomy.app)).status).toBe(503);
    minter.failWith = undefined;
    const res = await verify(id, '123456', install, roomy.app);
    expect([res.status, res.status === 200 ? undefined : await problem(res)]).toEqual([200, undefined]);
    await roomy.db.$client.end({ timeout: 1 });
  });

  it('a failure after the mint revokes the minted session', async () => {
    const { id, install } = await codeFor(await memberPhoneNumber());
    // The Auth session vanishes between the mint and the registration.
    minter.afterMint = async (_account, session) => {
      await owner`delete from auth.sessions where id = ${session}::uuid`;
    };
    const res = await verify(id, '123456', install);
    expect([res.status, await problem(res)]).toEqual([401, 'SESSION_REVOKED']);
    expect(minter.revoked).toEqual([minter.lastAccessToken]);
    // The challenge stays open (the failed registration rolled the consume back): a retry signs in.
    minter.afterMint = undefined;
    expect((await verify(id, '123456', install)).status).toBe(200);
  });

  it("two verifies racing for one new number end in one account and delete the loser's auth user", async () => {
    const phone = await memberPhoneNumber();
    const [a, b] = [await codeFor(phone), await codeFor(phone)];
    minter.createUserBarrier(2); // both verifies miss the lookup before either binds
    const [ra, rb] = await Promise.all([verify(a.id, '123456', a.install), verify(b.id, '123456', b.install)]);
    expect([ra.status, rb.status]).toEqual([200, 200]);
    const [da, db] = [((await ra.json()) as Json).data, ((await rb.json()) as Json).data];
    expect(da['account_id']).toBe(db['account_id']);
    expect(minter.created.length).toBe(2);
    expect(minter.deleted.length).toBe(1);
    expect(minter.deleted[0]).not.toBe(da['account_id']);
    expect((await owner`select count(*)::int as n from auth.users where id = any(${minter.created}::uuid[])`)[0]!['n']).toBe(1);
    expect((await owner`select count(*)::int as n from app.app_accounts where verified_phone_e164 = ${phone}`)[0]!['n']).toBe(1);
  });

  it('without a session minter the verify is TEMPORARILY_UNAVAILABLE', async () => {
    const bare = testApp();
    const { id, install } = await codeFor(await memberPhoneNumber(), bare.app);
    const res = await verify(id, '123456', install, bare.app);
    expect([res.status, await problem(res)]).toEqual([503, 'TEMPORARILY_UNAVAILABLE']);
    // Nothing was counted against the challenge.
    expect((await owner`select attempts from app.phone_challenges where id = ${id}`)[0]!['attempts']).toBe(0);
  });

  it('on Vercel the per-IP check limit answers RATE_LIMITED', async () => {
    const limited = testApp({
      sessionMinter: minter,
      env: { ...testEnv, VERCEL_ENV: 'preview' },
      publicLimits: { checkIpHour: { bucket: `check:${randomUUID()}`, max: 1, windowSeconds: 3600 } },
    });
    const { id, install } = await codeFor(await memberPhoneNumber(), limited.app);
    const from = { 'x-real-ip': '203.0.113.9' };
    expect((await verify(id, '000000', install, limited.app, from)).status).toBe(401);
    const res = await verify(id, '123456', install, limited.app, from);
    expect([res.status, await problem(res)]).toEqual([429, 'RATE_LIMITED']);
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(minter.minted).toEqual([]);
  });
});
