import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  randomPhone as rawPhone,
  seedAccount,
  seedAuthSession,
  seedBranch,
  seedMember,
  registerPhone,
  seedOrg,
  seedStaff,
  seedMemberActor,
} from '../../../tests/integration/db/support/fixtures.js';
import { DisabledVerifyClient, FakeVerifyClient, type SmsLocale } from '../src/sms/verify-client.js';
import { newUser as rawUser, signToken, testApp } from './support/harness.js';

const { app, db, fake } = testApp();
const disabled = testApp({ verify: new DisabledVerifyClient() });
const padded = testApp({ smsIssueFloorMs: 400 });
/** A provider that never answers: the send outlives its deadline. */
class HangingVerifyClient extends FakeVerifyClient {
  override async start(phoneE164: string, locale: SmsLocale): Promise<{ providerChallengeId: string }> {
    await super.start(phoneE164, locale);
    return new Promise<never>(() => {});
  }
}
const hanging = testApp({ verify: new HangingVerifyClient(), smsIssueFloorMs: 400, smsSendDeadlineMs: 150 });
// The fixed send deadline is far above the floor: the floor's remaining time must bound the wait instead.
const hangingLong = testApp({ verify: new HangingVerifyClient(), smsIssueFloorMs: 400, smsSendDeadlineMs: 5000 });
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
  await padded.db.$client.end({ timeout: 1 });
  await hanging.db.$client.end({ timeout: 1 });
  await hangingLong.db.$client.end({ timeout: 1 });
  await disabled.db.$client.end({ timeout: 1 });
});
beforeEach(() => {
  fake.reset();
});

type User = Awaited<ReturnType<typeof rawUser>>;

/** A user whose session_access row exists (the API registers a session the first time it sees it). */
async function newUser(): Promise<User> {
  const u = await rawUser();
  const res = await app.request('/api/v1/me/_whoami', { headers: { authorization: `Bearer ${u.token}` } });
  expect(res.status).toBe(200);
  return u;
}
const ISSUE = '/api/v1/auth/phone-challenges';

function post(a: typeof app, path: string, token: string | undefined, body: unknown, key: string | null = randomUUID()) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token !== undefined) headers['authorization'] = `Bearer ${token}`;
  if (key !== null) headers['idempotency-key'] = key;
  return a.request(path, { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) });
}
// D181: the code goes only to a registered number. Most tests need one that is sent to, so `randomPhone()` hands
// out numbers that `issue` records as a staff phone first; `unregisteredPhone()` is never recorded.
const toRegister = new Set<string>();
const randomPhone = (): string => {
  const p = rawPhone();
  toRegister.add(p);
  return p;
};
const unregisteredPhone = rawPhone;
let orgId: Promise<string> | undefined;
async function recordStaffPhone(phone: string) {
  orgId ??= seedOrg();
  await seedStaff(await orgId, phone);
}
async function issue(u: User, phone: string, key?: string | null, a = app) {
  if (toRegister.delete(phone)) await recordStaffPhone(phone);
  return post(a, ISSUE, u.token, { phone_e164: phone }, key);
}
const verify = (u: User, id: string, code: string, key?: string | null, a = app) =>
  post(a, `${ISSUE}/${id}/verify`, u.token, { code }, key);

interface Body {
  data?: Record<string, unknown>;
  code?: string;
}
async function json(res: Response): Promise<Body> {
  return (await res.json()) as Body;
}
async function issued(u: User, phone = randomPhone()): Promise<{ id: string; phone: string }> {
  const res = await issue(u, phone);
  expect(res.status).toBe(201);
  return { id: (await json(res)).data?.['challenge_id'] as string, phone };
}
async function expectProblem(res: Response, status: number, code: string) {
  expect(res.status).toBe(status);
  expect(res.headers.get('content-type')).toMatch(/^application\/problem\+json/);
  expect((await json(res)).code).toBe(code);
}
const clearResend = (accountId: string) =>
  owner`update app.sms_challenges set resend_after = now() - interval '1 second' where account_id = ${accountId}`;
async function challenge(id: string) {
  const [r] = await owner`select state, attempts, phone_e164, provider_challenge_id from app.sms_challenges where id = ${id}`;
  return r as { state: string; attempts: number; phone_e164: string; provider_challenge_id: string | null };
}
async function account(id: string) {
  const [r] = await owner`select phone_verified_at, verified_phone_e164, phone_proof_revision from app.app_accounts where id = ${id}`;
  return r as { phone_verified_at: Date | null; verified_phone_e164: string | null; phone_proof_revision: string };
}
const count = (method: string) => fake.calls.filter((c) => c.method === method).length;
async function aged(accountId: string, sessionId: string, phone: string, minutes: number, attempts = 0) {
  await owner`
    insert into app.sms_challenges (account_id, session_id, purpose, phone_e164, state, attempts, max_attempts, expires_at, resend_after, created_at)
    values (${accountId}, ${sessionId}, 'phone_attach', ${phone}, 'failed', ${attempts}, ${Math.max(5, attempts)},
            now() - make_interval(mins => ${minutes}) + interval '5 minutes',
            now() - make_interval(mins => ${minutes}) + interval '1 minute',
            now() - make_interval(mins => ${minutes}))`;
}

describe('POST /auth/phone-challenges', () => {
  it('asks the provider once for the account language and returns no code', async () => {
    const u = await newUser();
    const phone = randomPhone();
    const res = await issue(u, phone);
    expect(res.status).toBe(201);
    const text = await res.clone().text();
    expect(text).not.toContain('123456');
    const { data } = await json(res);
    expect(Object.keys(data ?? {}).sort()).toEqual(['challenge_id', 'expires_at', 'resend_after']);
    expect(new Date(data?.['expires_at'] as string).getTime()).toBeGreaterThan(Date.now());
    expect(new Date(data?.['resend_after'] as string).getTime()).toBeGreaterThan(Date.now());
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]).toEqual({ method: 'start', args: [phone, 'he'] });
    const row = await challenge(data?.['challenge_id'] as string);
    expect(row).toMatchObject({ state: 'open', attempts: 0, phone_e164: phone });
  });

  it('replaying the same key returns the same challenge and does not send again', async () => {
    const u = await newUser();
    const phone = randomPhone();
    const key = randomUUID();
    const first = await json(await issue(u, phone, key));
    const second = await issue(u, phone, key);
    expect(second.status).toBe(201);
    expect((await json(second)).data?.['challenge_id']).toBe(first.data?.['challenge_id']);
    expect(count('start')).toBe(1);
  });

  it.each(['0501234567', '+0501234567', '+97250', '+9725000012345678', '972500001234', '+97250abc1234', ''])(
    'rejects %j as PHONE_INVALID before calling the provider',
    async (phone) => {
      const u = await newUser();
      await expectProblem(await issue(u, phone), 400, 'PHONE_INVALID');
      expect(fake.calls).toHaveLength(0);
    },
  );

  it.each([{}, { phone_e164: 5 }, [], 'not json'])('a malformed body %j is INVALID_REQUEST', async (body) => {
    const u = await newUser();
    await expectProblem(await post(app, ISSUE, u.token, body), 400, 'INVALID_REQUEST');
  });

  it('needs an Idempotency-Key', async () => {
    const u = await newUser();
    const res = await issue(u, randomPhone(), null);
    expect((await json(res)).code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    expect(fake.calls).toHaveLength(0);
  });

  it('requires authentication', async () => {
    await expectProblem(await post(app, ISSUE, undefined, { phone_e164: randomPhone() }), 401, 'UNAUTHENTICATED');
    await expectProblem(await post(app, `${ISSUE}/${randomUUID()}/verify`, undefined, { code: '123456' }), 401, 'UNAUTHENTICATED');
    expect(fake.calls).toHaveLength(0);
  });

  it('sending to a number another account holds is not distinguishable at send time', async () => {
    const holder = await seedMemberActor(await seedBranch());
    const [row] = await owner`select verified_phone_e164 as p from app.app_accounts where id = ${holder.accountId}`;
    const u = await newUser();
    const res = await issue(u, row?.['p'] as string);
    expect(res.status).toBe(201);
  });

  it('an account with a verified number cannot start a change to a different one', async () => {
    const u = await newUser();
    const first = await issued(u);
    expect((await verify(u, first.id, '123456')).status).toBe(200);
    await clearResend(u.userId);
    const calls = fake.calls.length;
    await expectProblem(await issue(u, randomPhone()), 409, 'PHONE_CHANGE_NOT_ALLOWED');
    expect(fake.calls).toHaveLength(calls);
    expect((await issue(u, first.phone)).status).toBe(201);
  });

  it('verify refuses a change when the account gained a different verified number meanwhile', async () => {
    const u = await newUser();
    const { id, phone } = await issued(u);
    const other = randomPhone();
    await owner`update app.app_accounts set verified_phone_e164 = ${other}, phone_verified_at = now() where id = ${u.userId}`;
    await expectProblem(await verify(u, id, '123456'), 409, 'PHONE_CHANGE_NOT_ALLOWED');
    expect((await account(u.userId)).verified_phone_e164).toBe(other);
  });

  it('a start that fails with a binding-style code still answers 201 like any number (D181): only a proven code learns the binding', async () => {
    const u = await newUser();
    fake.failNext('PHONE_ALREADY_BOUND');
    const phone = randomPhone();
    expect((await issue(u, phone)).status).toBe(201);
    const [r] = await owner`select state from app.sms_challenges where account_id = ${u.userId}`;
    expect(r?.['state']).toBe('open');
  });
});

describe('POST /auth/phone-challenges: only registered numbers get a code (D181)', () => {
  const unsent = (res: Response) => res.clone().text();

  it('an unregistered number gets the same 201 shape, no send, a challenge row, and counts toward the limits', async () => {
    const u = await newUser();
    const phone = unregisteredPhone();
    const res = await issue(u, phone);
    expect(res.status).toBe(201);
    const { data } = await json(res);
    expect(Object.keys(data ?? {}).sort()).toEqual(['challenge_id', 'expires_at', 'resend_after']);
    expect(fake.calls).toHaveLength(0);
    expect(await challenge(data?.['challenge_id'] as string)).toMatchObject({ state: 'open', attempts: 0, phone_e164: phone });
    // the resend wait applies to it like any other
    await expectProblem(await issue(u, unregisteredPhone()), 429, 'RATE_LIMITED');
  });

  it('every issue takes at least the response floor, sent or not, so timing does not reveal registration', async () => {
    const elapsed = async (phone: string) => {
      const u = await newUser();
      const t0 = performance.now();
      const res = await issue(u, phone, undefined, padded.app);
      expect(res.status).toBe(201);
      return performance.now() - t0;
    };
    expect(await elapsed(unregisteredPhone())).toBeGreaterThanOrEqual(400);
    expect(await elapsed(randomPhone())).toBeGreaterThanOrEqual(400);
    expect(padded.fake.calls).toHaveLength(1);
  });

  it('a provider failure on a registered number answers like an unregistered one (no error code oracle)', async () => {
    for (const code of ['SMS_UNAVAILABLE', 'RATE_LIMITED'] as const) {
      const u = await newUser();
      fake.failNext(code, code === 'RATE_LIMITED' ? 30 : undefined);
      const res = await issue(u, randomPhone());
      expect(res.status).toBe(201);
      const { data } = await json(res);
      expect((await challenge(data?.['challenge_id'] as string)).state).toBe('open');
    }
  });

  it('a send that outlives its deadline still answers 201 within the floor', async () => {
    const u = await newUser();
    const t0 = performance.now();
    const phone = randomPhone();
    if (toRegister.delete(phone)) await recordStaffPhone(phone);
    const res = await post(hanging.app, ISSUE, u.token, { phone_e164: phone });
    const took = performance.now() - t0;
    expect(res.status).toBe(201);
    expect(took).toBeGreaterThanOrEqual(400);
    expect(took).toBeLessThan(1500);
  });

  it('the send wait is bounded by the time left in the floor, not only by the fixed deadline', async () => {
    const u = await newUser();
    const phone = randomPhone();
    if (toRegister.delete(phone)) await recordStaffPhone(phone);
    const t0 = performance.now();
    const res = await post(hangingLong.app, ISSUE, u.token, { phone_e164: phone });
    const took = performance.now() - t0;
    expect(res.status).toBe(201);
    expect(took).toBeGreaterThanOrEqual(400);
    expect(took).toBeLessThan(1500);
  });

  it('the hourly limits still count unregistered numbers', async () => {
    const u = await newUser();
    const phone = unregisteredPhone();
    for (let i = 0; i < 5; i += 1) await aged(u.userId, u.sessionId, phone, 10 + i);
    await expectProblem(await issue(u, phone), 429, 'RATE_LIMITED');
    expect(fake.calls).toHaveLength(0);
    const other = await newUser();
    for (let i = 0; i < 5; i += 1) await aged(other.userId, other.sessionId, unregisteredPhone(), 10 + i);
    await expectProblem(await issue(other, unregisteredPhone()), 429, 'RATE_LIMITED');
  });

  it('a registered member phone is sent to once', async () => {
    const b = await seedBranch();
    const phone = rawPhone();
    await registerPhone(b, (await seedMember(b, { phone })).memberId);
    const u = await newUser();
    expect((await issue(u, phone)).status).toBe(201);
    expect(fake.calls).toEqual([{ method: 'start', args: [phone, 'he'] }]);
  });

  it('a recorded staff phone is sent to', async () => {
    const phone = rawPhone();
    await seedStaff(await seedOrg(), phone);
    const u = await newUser();
    expect((await issue(u, phone)).status).toBe(201);
    expect(count('start')).toBe(1);
  });

  it('a member record that staff never registered, or a revoked one, is not sent to', async () => {
    const b = await seedBranch();
    const unlisted = rawPhone();
    await seedMember(b, { phone: unlisted });
    const revoked = rawPhone();
    const { memberId } = await seedMember(b, { phone: revoked });
    await registerPhone(b, memberId);
    await owner`update app.member_records set admission_state = 'revoked' where id = ${memberId}`;
    const u = await newUser();
    expect((await issue(u, unlisted)).status).toBe(201);
    await clearResend(u.userId);
    expect((await issue(u, revoked)).status).toBe(201);
    expect(fake.calls).toHaveLength(0);
  });

  it('the answer is byte-identical in shape for registered and unregistered numbers, and no code is returned', async () => {
    const u = await newUser();
    const a = await unsent(await issue(u, randomPhone()));
    await clearResend(u.userId);
    const b = await unsent(await issue(u, unregisteredPhone()));
    const shape = (t: string) => t.replace(/[0-9a-f-]{36}/g, 'ID').replace(/"\d{4}-[^"]+"/g, 'TS');
    expect(shape(a)).toBe(shape(b));
  });

  it('a replay of an unregistered issue returns the same challenge and still sends nothing', async () => {
    const u = await newUser();
    const phone = unregisteredPhone();
    const key = randomUUID();
    const first = await json(await issue(u, phone, key));
    const second = await issue(u, phone, key);
    expect(second.status).toBe(201);
    expect((await json(second)).data?.['challenge_id']).toBe(first.data?.['challenge_id']);
    expect(fake.calls).toHaveLength(0);
    expect(await owner`select 1 from app.sms_challenges where account_id = ${u.userId}`).toHaveLength(1);
  });

  it('a number staff register after the first issue is sent to on a new issue once the wait is over', async () => {
    const u = await newUser();
    const phone = unregisteredPhone();
    expect((await issue(u, phone)).status).toBe(201);
    expect(fake.calls).toHaveLength(0);
    await seedStaff(await seedOrg(), phone);
    await clearResend(u.userId);
    expect((await issue(u, phone)).status).toBe(201);
    expect(count('start')).toBe(1);
  });

  it('verifying an unregistered challenge fails like a wrong code, with no code that names registration', async () => {
    const u = await newUser();
    const { id } = await issued(u, unregisteredPhone());
    expect(fake.calls).toHaveLength(0); // never started: Twilio has nothing pending for this number
    await expectProblem(await verify(u, id, '000000'), 401, 'CHALLENGE_INVALID');
    // the provider is still asked (so the timing matches a registered number); its "nothing pending" answer
    // (CHALLENGE_EXPIRED) is remapped to a wrong code, so the attempt counts and the challenge stays open
    expect(fake.calls).toEqual([{ method: 'check', args: [(await challenge(id)).phone_e164, '000000'] }]);
    expect((await challenge(id)).attempts).toBe(1);
    expect((await challenge(id)).state).toBe('open');
  });

  it('even the right code on an unregistered challenge is CHALLENGE_INVALID, never a bind', async () => {
    const u = await newUser();
    const { id } = await issued(u, unregisteredPhone());
    await expectProblem(await verify(u, id, '123456'), 401, 'CHALLENGE_INVALID');
    expect(count('check')).toBe(1);
    expect((await account(u.userId)).verified_phone_e164).toBeNull();
  });

  it('an unregistered number runs out of attempts like a registered one: five INVALID, then EXPIRED without the provider', async () => {
    const u = await newUser();
    const { id } = await issued(u, unregisteredPhone());
    for (let i = 1; i <= 5; i += 1) await expectProblem(await verify(u, id, '000000'), 401, 'CHALLENGE_INVALID');
    expect((await challenge(id)).state).toBe('failed');
    await expectProblem(await verify(u, id, '000000'), 401, 'CHALLENGE_EXPIRED');
    expect(count('check')).toBe(5);
  });
});

describe('POST /auth/phone-challenges/:id/verify', () => {
  it("right code: binds the challenge's number to the caller's account without reading auth.users, bumps the proof revision", async () => {
    const u = await newUser();
    const { id, phone } = await issued(u);
    const res = await verify(u, id, '123456');
    expect(res.status).toBe(200);
    const { data } = await json(res);
    expect(data).toMatchObject({ verified: true, next: 'admission' });
    expect(data).not.toHaveProperty('session'); // the API no longer mints or relays Supabase sessions
    expect(fake.calls.at(-1)).toEqual({ method: 'check', args: [phone, '123456'] });
    const [au] = await owner`select phone, phone_confirmed_at, phone_change from auth.users where id = ${u.userId}`;
    expect(au?.['phone'] ?? null).toBeNull();
    expect(au?.['phone_confirmed_at'] ?? null).toBeNull();
    const acc = await account(u.userId);
    expect(acc.verified_phone_e164).toBe(phone);
    expect(acc.phone_verified_at).not.toBeNull();
    expect(Number(acc.phone_proof_revision)).toBe(1);
    const [s] = await owner`select phone_proof_revision from app.session_access where id = ${u.sessionId}`;
    expect(Number(s?.['phone_proof_revision'])).toBe(1);
    expect((await challenge(id)).state).toBe('verified');
  });

  it('a replay of the same key returns the result without session tokens and does not call the provider again', async () => {
    const u = await newUser();
    const { id, phone } = await issued(u);
    const key = randomUUID();
    expect((await verify(u, id, '123456', key)).status).toBe(200);
    const again = await verify(u, id, '123456', key);
    expect(again.status).toBe(200);
    const { data } = await json(again);
    expect(data).toEqual({ verified: true, next: 'admission' });
    expect(count('check')).toBe(1);
    expect(Number((await account(u.userId)).phone_proof_revision)).toBe(1);
  });

  it('the code is single use: a second verify of a verified challenge is CHALLENGE_EXPIRED and never reaches the provider', async () => {
    const u = await newUser();
    const { id, phone } = await issued(u);
    expect((await verify(u, id, '123456')).status).toBe(200);
    await expectProblem(await verify(u, id, '123456'), 401, 'CHALLENGE_EXPIRED');
    expect(count('check')).toBe(1);
    expect(Number((await account(u.userId)).phone_proof_revision)).toBe(1);
  });

  it('a wrong code on a number another account holds does not reveal that it is held', async () => {
    const u = await newUser();
    const { id, phone } = await issued(u);
    const holder = await seedMemberActor(await seedBranch());
    await owner`update app.app_accounts set verified_phone_e164 = ${phone} where id = ${holder.accountId}`;
    await expectProblem(await verify(u, id, '000000'), 401, 'CHALLENGE_INVALID');
    await expectProblem(await verify(u, id, '123456'), 409, 'PHONE_ALREADY_BOUND');
  });

  it('five wrong codes are CHALLENGE_INVALID, the sixth is CHALLENGE_EXPIRED and never reaches the provider', async () => {
    const u = await newUser();
    const { id, phone } = await issued(u);
    for (let i = 1; i <= 5; i += 1) {
      await expectProblem(await verify(u, id, '000000'), 401, 'CHALLENGE_INVALID');
      expect((await challenge(id)).attempts).toBe(i);
    }
    expect((await challenge(id)).state).toBe('failed');
    // even the right code no longer works
    await expectProblem(await verify(u, id, '123456'), 401, 'CHALLENGE_EXPIRED');
    expect(count('check')).toBe(5);
    expect((await account(u.userId)).verified_phone_e164).toBeNull();
  });

  it('the fifth attempt may still succeed', async () => {
    const u = await newUser();
    const { id, phone } = await issued(u);
    for (let i = 0; i < 4; i += 1) await verify(u, id, '000000');
    expect((await verify(u, id, '123456')).status).toBe(200);
    expect((await challenge(id)).attempts).toBe(5);
  });

  it('an expired challenge is CHALLENGE_EXPIRED without calling the provider', async () => {
    const u = await newUser();
    const { id, phone } = await issued(u);
    await owner`update app.sms_challenges set expires_at = now() - interval '1 second' where id = ${id}`;
    await expectProblem(await verify(u, id, '123456'), 401, 'CHALLENGE_EXPIRED');
    expect(count('check')).toBe(0);
    expect((await account(u.userId)).verified_phone_e164).toBeNull();
  });

  it('the provider reporting nothing pending (CHALLENGE_EXPIRED) answers CHALLENGE_INVALID (D181): the attempt counts and the challenge stays open', async () => {
    const u = await newUser();
    const { id } = await issued(u);
    fake.failNext('CHALLENGE_EXPIRED');
    await expectProblem(await verify(u, id, '123456'), 401, 'CHALLENGE_INVALID');
    expect(count('check')).toBe(1);
    expect(await challenge(id)).toMatchObject({ state: 'open', attempts: 1 });
    // the real approval is still pending at the provider, so the right code works on the next try
    expect((await verify(u, id, '123456')).status).toBe(200);
  });

  it('a wrong code for a pending verification is CHALLENGE_INVALID and counts as an attempt', async () => {
    const u = await newUser();
    const { id } = await issued(u);
    await expectProblem(await verify(u, id, '000000'), 401, 'CHALLENGE_INVALID');
    expect(await challenge(id)).toMatchObject({ state: 'open', attempts: 1 });
  });

  it('a check that times out answers SMS_UNAVAILABLE, is pinned to its key and ends the challenge; a resend then binds (D198)', async () => {
    const u = await newUser();
    const { id, phone } = await issued(u);
    const key = randomUUID();
    fake.failNext('SMS_UNAVAILABLE'); // our request timed out ...
    await expectProblem(await verify(u, id, '123456', key), 503, 'SMS_UNAVAILABLE');
    expect(await challenge(id)).toMatchObject({ state: 'failed', attempts: 1 });
    await fake.check(phone, '123456'); // ... although the provider had in fact approved (consumes the verification)
    fake.calls.length = 0;
    // the same key replays the answer without asking the provider again
    await expectProblem(await verify(u, id, '123456', key), 503, 'SMS_UNAVAILABLE');
    expect(count('check')).toBe(0);
    // a new key finds the challenge ended: nothing is bound even though the provider had approved
    await expectProblem(await verify(u, id, '123456'), 401, 'CHALLENGE_EXPIRED');
    expect(count('check')).toBe(0);
    expect((await account(u.userId)).verified_phone_e164).toBeNull();
    // the user asks for a new code: a fresh start and a fresh challenge bind
    await clearResend(u.userId);
    const again = await issue(u, phone);
    expect(again.status).toBe(201);
    const id2 = (await json(again)).data?.['challenge_id'] as string;
    expect((await verify(u, id2, '123456')).status).toBe(200);
    expect((await account(u.userId)).verified_phone_e164).toBe(phone);
  });

  it('a provider outage on check is pinned to its key and ends the challenge', async () => {
    const u = await newUser();
    const { id } = await issued(u);
    fake.failNext('SMS_UNAVAILABLE');
    await expectProblem(await verify(u, id, '123456'), 503, 'SMS_UNAVAILABLE');
    expect((await challenge(id)).state).toBe('failed');
    await expectProblem(await verify(u, id, '123456'), 401, 'CHALLENGE_EXPIRED');
    expect(count('check')).toBe(1);
  });

  describe('failed-check cap per number (D198)', () => {
    /** Five wrong codes from a fresh account on `phone`: its challenge fails at the attempt cap. */
    async function burn(phone: string): Promise<User> {
      const u = await newUser();
      const { id } = await issued(u, phone);
      for (let i = 0; i < 5; i += 1) await expectProblem(await verify(u, id, '000000'), 401, 'CHALLENGE_INVALID');
      expect((await challenge(id)).state).toBe('failed');
      return u;
    }

    async function capSequence(phone: string) {
      const c = await newUser();
      const { id } = await issued(c, phone); // C asks while the number is still open
      const a = await burn(phone);
      const b = await burn(phone);
      expect(count('check')).toBe(10);
      const key = randomUUID();
      const res = await verify(c, id, '123456', key);
      await expectProblem(res, 429, 'RATE_LIMITED');
      expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0);
      expect(Number(res.headers.get('retry-after')) % 3600).toBe(0);
      expect(count('check')).toBe(10);
      expect(await challenge(id)).toMatchObject({ state: 'open', attempts: 0 });
      return { a, b, c, id, key };
    }

    /** A paused number gets no new sends either (no useless paid SMS), and the answer is the same for any number (D181). */
    async function expectNoSend(phone: string) {
      const d = await newUser();
      fake.calls.length = 0;
      const res = await issue(d, phone);
      await expectProblem(res, 429, 'RATE_LIMITED');
      expect(Number(res.headers.get('retry-after')) % 3600).toBe(0);
      expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0);
      expect(count('start')).toBe(0);
      const [row] = await owner`select count(*)::int as n from app.sms_challenges where account_id = ${d.userId}`;
      expect(row?.['n']).toBe(0);
    }

    it('wrong codes for one number are capped across accounts; the same key runs after the wait', async () => {
      const phone = randomPhone();
      const { a, b, c, id, key } = await capSequence(phone);
      await expectNoSend(phone);
      // the pause is a rate limit, not a verdict: age the failed checks out and the same key goes through
      await owner`update app.sms_challenges set created_at = created_at - interval '25 hours'
                  where account_id in (${a.userId}, ${b.userId})`;
      const res = await verify(c, id, '123456', key);
      expect(res.status).toBe(200);
      expect((await account(c.userId)).verified_phone_e164).toBe(phone);
    });

    it('counts unregistered numbers the same way (D181)', async () => {
      const phone = unregisteredPhone();
      await capSequence(phone);
      await expectNoSend(phone);
    });

    it('a user who mistypes and then enters the right code is not charged', async () => {
      const phone = randomPhone();
      const u = await newUser();
      const { id } = await issued(u, phone);
      for (let i = 0; i < 4; i += 1) await verify(u, id, '000000');
      expect((await verify(u, id, '123456')).status).toBe(200);
      expect(await challenge(id)).toMatchObject({ state: 'verified', attempts: 5 });
    });

    it('concurrent checks across accounts never pass the cap', async () => {
      const phone = randomPhone();
      const seed = await newUser();
      await aged(seed.userId, seed.sessionId, phone, 120, 5);
      await aged(seed.userId, seed.sessionId, phone, 130, 4); // 9 of 10 used
      const users = await Promise.all([newUser(), newUser(), newUser()]);
      const ids: string[] = [];
      for (const u of users) ids.push((await issued(u, phone)).id);
      const results = await Promise.all(users.map((u, i) => verify(u, ids[i]!, '000000')));
      expect(count('check')).toBe(1);
      expect(results.map((r) => r.status).sort()).toEqual([401, 429, 429]);
    });
  });

  it('a staff step-up challenge id is NOT_FOUND on the phone route', async () => {
    const u = await newUser();
    const b = await seedBranch();
    const [row] = await owner`
      insert into app.sms_challenges (account_id, session_id, purpose, branch_id, phone_e164, expires_at, resend_after)
      values (${u.userId}, ${u.sessionId}, 'staff_step_up', ${b.branchId}, ${randomPhone()},
              now() + interval '5 minutes', now() + interval '1 minute')
      returning id`;
    await expectProblem(await verify(u, row?.['id'] as string, '123456'), 404, 'NOT_FOUND');
    expect(count('check')).toBe(0);
  });

  it("another account's challenge is NOT_FOUND", async () => {
    const owner1 = await newUser();
    const thief = await newUser();
    const { id, phone } = await issued(owner1);
    await expectProblem(await verify(thief, id, '123456'), 404, 'NOT_FOUND');
    expect(count('check')).toBe(0);
    expect((await challenge(id)).attempts).toBe(0);
  });

  it("another session of the same account cannot use the challenge", async () => {
    const u = await newUser();
    const { id, phone } = await issued(u);
    const otherSession = await seedAuthSession(u.userId);
    const other = { ...u, sessionId: otherSession, token: await signToken({ sub: u.userId, session_id: otherSession }) };
    await expectProblem(await verify(other, id, '123456'), 404, 'NOT_FOUND');
    expect(count('check')).toBe(0);
    expect((await challenge(id)).attempts).toBe(0);
  });

  it('a malformed id is NOT_FOUND and a malformed code is INVALID_REQUEST', async () => {
    const u = await newUser();
    await expectProblem(await verify(u, 'not-a-uuid', '123456'), 404, 'NOT_FOUND');
    const { id } = await issued(u);
    for (const code of ['12345', '1234567', 'abcdef', '12 456']) {
      await expectProblem(await verify(u, id, code), 400, 'INVALID_REQUEST');
    }
    expect((await challenge(id)).attempts).toBe(0);
    expect(count('check')).toBe(0);
  });

  it('a random unknown id is NOT_FOUND', async () => {
    const u = await newUser();
    await expectProblem(await verify(u, randomUUID(), '123456'), 404, 'NOT_FOUND');
  });

  it('a pinned rejection replays without calling the provider again', async () => {
    const u = await newUser();
    const { id } = await issued(u);
    const key = randomUUID();
    await expectProblem(await verify(u, id, '000000', key), 401, 'CHALLENGE_INVALID');
    await expectProblem(await verify(u, id, '000000', key), 401, 'CHALLENGE_INVALID');
    expect(count('check')).toBe(1);
    expect((await challenge(id)).attempts).toBe(1);
  });
});

describe('the provider approves a code for the number, not for the account', () => {
  it('two accounts, one registered number: the first binds; the second, even with a fresh code, gets PHONE_ALREADY_BOUND and is not bound (Review Focus 1)', async () => {
    const phone = randomPhone();
    const first = await newUser();
    const second = await newUser();
    const a = await issued(first, phone);
    const b = await issued(second, phone);
    expect((await verify(first, a.id, '123456')).status).toBe(200);
    expect((await account(first.userId)).verified_phone_e164).toBe(phone);
    // the provider's approval was consumed by the first account: the second sees nothing pending
    await expectProblem(await verify(second, b.id, '123456'), 401, 'CHALLENGE_INVALID');
    expect((await account(second.userId)).verified_phone_e164).toBeNull();
    // a second account that is sent a new code and proves it still cannot take a number another account holds
    await clearResend(second.userId);
    const c = await issued(second, phone);
    await expectProblem(await verify(second, c.id, '123456'), 409, 'PHONE_ALREADY_BOUND');
    expect(await account(second.userId)).toMatchObject({ verified_phone_e164: null, phone_verified_at: null });
    expect((await account(first.userId)).verified_phone_e164).toBe(phone);
  });

  it('an approval followed by PHONE_ALREADY_BOUND ends the challenge; a replay does not call check again; a resend works (Review Focus 2)', async () => {
    const phone = randomPhone();
    const holder = await newUser();
    const h = await issued(holder, phone);
    expect((await verify(holder, h.id, '123456')).status).toBe(200);

    const u = await newUser();
    const { id } = await issued(u, phone);
    const key = randomUUID();
    await expectProblem(await verify(u, id, '123456', key), 409, 'PHONE_ALREADY_BOUND');
    expect((await challenge(id)).state).toBe('failed');
    const checks = count('check');
    await expectProblem(await verify(u, id, '123456', key), 409, 'PHONE_ALREADY_BOUND');
    expect(count('check')).toBe(checks);
    // a different key on the ended challenge never reaches the provider either
    await expectProblem(await verify(u, id, '123456'), 401, 'CHALLENGE_EXPIRED');
    expect(count('check')).toBe(checks);

    await clearResend(u.userId);
    const starts = count('start');
    const again = await issue(u, phone);
    expect(again.status).toBe(201);
    expect(count('start')).toBe(starts + 1);
    const id2 = (await json(again)).data?.['challenge_id'] as string;
    expect((await challenge(id2)).state).toBe('open');
  });

  it("the provider is told the account's language and is never given a bearer token", async () => {
    const u = await newUser();
    const phone = randomPhone();
    await owner`update app.app_accounts set preferred_language = 'en' where id = ${u.userId}`;
    const { id } = await issued(u, phone);
    expect((await verify(u, id, '123456')).status).toBe(200);
    expect(fake.calls[0]).toEqual({ method: 'start', args: [phone, 'en'] });
    for (const call of fake.calls) {
      for (const arg of call.args) {
        expect(String(arg)).not.toMatch(/^eyJ/);
        expect(arg).not.toBe(u.token);
      }
    }
  });

  it('a default account is sent a Hebrew SMS', async () => {
    const u = await newUser();
    const phone = randomPhone();
    await issued(u, phone);
    expect(fake.calls[0]).toEqual({ method: 'start', args: [phone, 'he'] });
  });
});

describe('send limits', () => {
  it('a second issue before resend_after is RATE_LIMITED with Retry-After; after it, allowed', async () => {
    const u = await newUser();
    await issued(u);
    const res = await issue(u, randomPhone());
    await expectProblem(res.clone(), 429, 'RATE_LIMITED');
    const wait = Number(res.headers.get('retry-after'));
    expect(wait).toBeGreaterThan(0);
    expect(wait).toBeLessThanOrEqual(60);
    expect(((await json(res)) as { retry_after_seconds?: number }).retry_after_seconds).toBe(wait);
    expect(count('start')).toBe(1);
    await clearResend(u.userId);
    expect((await issue(u, randomPhone())).status).toBe(201);
    expect(count('start')).toBe(2);
  });

  it('a rate-limited key is not pinned: the same key works once the wait is over', async () => {
    const u = await newUser();
    await issued(u);
    const key = randomUUID();
    const phone = randomPhone();
    await expectProblem(await issue(u, phone, key), 429, 'RATE_LIMITED');
    await clearResend(u.userId);
    expect((await issue(u, phone, key)).status).toBe(201);
  });

  it('Supabase rate limiting is not passed on (D181): 201, the challenge stays open, the user resends later', async () => {
    const u = await newUser();
    const key = randomUUID();
    const phone = randomPhone();
    fake.failNext('RATE_LIMITED', 30);
    const res = await issue(u, phone, key);
    expect(res.status).toBe(201);
    expect(res.headers.get('retry-after')).toBeNull();
    const [r] = await owner`select state from app.sms_challenges where account_id = ${u.userId}`;
    expect(r?.['state']).toBe('open');
  });

  it('the sixth send to one number within an hour is RATE_LIMITED across accounts', async () => {
    const phone = randomPhone();
    for (let i = 0; i < 5; i += 1) {
      const a = await newUser();
      await aged(a.userId, a.sessionId, phone, 5 + i);
    }
    const u = await newUser();
    await expectProblem(await issue(u, phone), 429, 'RATE_LIMITED');
    expect(fake.calls).toHaveLength(0);
    // the fifth was still allowed: four earlier sends
    const phone2 = randomPhone();
    for (let i = 0; i < 4; i += 1) {
      const a = await newUser();
      await aged(a.userId, a.sessionId, phone2, 5 + i);
    }
    expect((await issue(u, phone2)).status).toBe(201);
  });

  it('the sixth send by one account within an hour is RATE_LIMITED; older sends do not count', async () => {
    const u = await newUser();
    const other = await newUser();
    for (let i = 0; i < 5; i += 1) await aged(u.userId, u.sessionId, randomPhone(), 10 + i);
    await expectProblem(await issue(u, randomPhone()), 429, 'RATE_LIMITED');
    // sends older than an hour are forgotten
    for (let i = 0; i < 6; i += 1) await aged(other.userId, other.sessionId, randomPhone(), 61 + i);
    expect((await issue(other, randomPhone())).status).toBe(201);
  });

  it('eight concurrent issues for one account send exactly one SMS', async () => {
    const u = await newUser();
    const results = await Promise.all(Array.from({ length: 8 }, () => issue(u, randomPhone())));
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([201, 429, 429, 429, 429, 429, 429, 429]);
    expect(count('start')).toBe(1);
    const [n] = await owner`select count(*)::int as n from app.sms_challenges where account_id = ${u.userId}`;
    expect(n?.['n']).toBe(1);
  });

  it('two concurrent right codes succeed once: the challenge is used by exactly one of them', async () => {
    const u = await newUser();
    const { id, phone } = await issued(u);
    const res = await Promise.all([verify(u, id, '123456'), verify(u, id, '123456')]);
    expect(res.map((r) => r.status).sort()).toEqual([200, 401]);
    expect((await account(u.userId)).phone_proof_revision).toBe('1');
  });

  it('eight concurrent wrong codes reach the provider at most five times', async () => {
    const u = await newUser();
    const { id } = await issued(u);
    const results = await Promise.all(Array.from({ length: 8 }, () => verify(u, id, '000000')));
    const codes = await Promise.all(results.map(async (r) => (await json(r)).code));
    expect(codes.filter((c) => c === 'CHALLENGE_INVALID')).toHaveLength(5);
    expect(codes.filter((c) => c === 'CHALLENGE_EXPIRED')).toHaveLength(3);
    expect(count('check')).toBe(5);
    expect((await challenge(id)).attempts).toBe(5);
  });
});

describe('without a provider', () => {
  it('DisabledVerifyClient: the issue still answers 201 (D181: no error oracle) and the replay creates no new row', async () => {
    const u = await newUser();
    const key = randomUUID();
    const phone = randomPhone();
    expect((await issue(u, phone, key, disabled.app)).status).toBe(201);
    const rows = await owner`select state from app.sms_challenges where account_id = ${u.userId}`;
    expect(rows.map((r) => r['state'])).toEqual(['open']);
    expect((await issue(u, phone, key, disabled.app)).status).toBe(201);
    expect(await owner`select 1 from app.sms_challenges where account_id = ${u.userId}`).toHaveLength(1);
  });

  it('a brand-new account can issue (the session is registered on first sight)', async () => {
    const accountId = await seedAccount();
    const sessionId = await seedAuthSession(accountId);
    const token = await signToken({ sub: accountId, session_id: sessionId });
    const res = await issue({ userId: accountId, sessionId, token }, randomPhone());
    expect(res.status).toBe(201);
  });
});
