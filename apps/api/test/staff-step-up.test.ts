import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  randomPhone,
  seedAccount,
  seedBranch,
  seedBranchIn,
  seedMemberActor,
  seedSession,
  seedStaffActor,
  type Actor,
  type Branch,
} from '../../../tests/integration/db/support/fixtures.js';
import { DisabledVerifyClient } from '../src/sms/verify-client.js';
import { signToken, testApp, tokenFor } from './support/harness.js';

const { app, db, fake } = testApp();
const disabled = testApp({ verify: new DisabledVerifyClient() });
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
  await disabled.db.$client.end({ timeout: 1 });
});
beforeEach(() => {
  fake.reset();
});

const ISSUE = '/api/v1/auth/staff-challenges';
const count = (method: string) => fake.calls.filter((c) => c.method === method).length;

interface Body {
  data?: Record<string, unknown>;
  code?: string;
}
async function json(res: Response): Promise<Body> {
  return (await res.json()) as Body;
}
async function expectProblem(res: Response, status: number, code: string) {
  expect(res.status).toBe(status);
  expect(res.headers.get('content-type')).toMatch(/^application\/problem\+json/);
  expect((await json(res)).code).toBe(code);
}

/**
 * A manager (live grant, write) whose session has NOT done a step-up yet, with a verified phone that equals
 * the staff phone the manager recorded (D167) unless `staffPhone` says otherwise (null: none recorded).
 */
async function staff(
  b: Branch,
  opts: { phone?: boolean; staffPhone?: string | null } = {},
): Promise<Actor & { phone: string }> {
  const phone = randomPhone();
  const actor = await seedStaffActor(b, 'manager', {
    write: true,
    assurance: 'none',
    phone: opts.phone === false ? null : phone,
    ...(opts.staffPhone !== undefined ? { staffPhone: opts.staffPhone } : {}),
  });
  return { ...actor, phone };
}

function post(a: typeof app, path: string, token: string | undefined, body: unknown, key: string | null = randomUUID()) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token !== undefined) headers['authorization'] = `Bearer ${token}`;
  if (key !== null) headers['idempotency-key'] = key;
  return a.request(path, { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) });
}
async function issue(
  actor: Actor,
  branchId: string,
  over: { method?: unknown; key?: string | null; a?: typeof app; body?: unknown } = {},
) {
  const body = over.body ?? { branch_id: branchId, method: over.method ?? 'sms' };
  return post(over.a ?? app, ISSUE, await tokenFor(actor), body, over.key);
}
async function verifyWith(actor: Actor, id: string, code: string, key?: string | null) {
  return post(app, `${ISSUE}/${id}/verify`, await tokenFor(actor), { sms_code: code }, key);
}
async function issued(actor: Actor, branchId: string): Promise<string> {
  const res = await issue(actor, branchId);
  expect(res.status).toBe(201);
  return (await json(res)).data?.['challenge_id'] as string;
}
async function whoami(actor: Actor, branchId: string, token?: string) {
  return app.request(`/api/v1/branches/${branchId}/whoami`, {
    headers: { authorization: `Bearer ${token ?? (await tokenFor(actor))}`, 'x-acting-role': 'manager' },
  });
}
const clearResend = (accountId: string) =>
  owner`update app.sms_challenges set resend_after = now() - interval '1 second' where account_id = ${accountId}`;
async function challenge(id: string) {
  const [r] = await owner`select state, attempts, purpose, branch_id, provider_factor_id, provider_challenge_id
    from app.sms_challenges where id = ${id}`;
  return r as {
    state: string;
    attempts: number;
    purpose: string;
    branch_id: string;
    provider_factor_id: string | null;
    provider_challenge_id: string | null;
  };
}
async function assurance(sessionId: string) {
  const [r] = await owner`select staff_assurance, assured_at from app.session_access where id = ${sessionId}`;
  return r as { staff_assurance: string; assured_at: Date | null };
}

describe('POST /auth/staff-challenges', () => {
  it('without a live grant in that branch: STAFF_GRANT_REQUIRED, and the provider is never called', async () => {
    const b = await seedBranch();
    const member = await seedMemberActor(b);
    await expectProblem(await issue(member, b.branchId), 403, 'STAFF_GRANT_REQUIRED');
    // a grant in another branch does not help
    const s = await staff(b);
    const elsewhere = await seedBranch();
    await expectProblem(await issue(s, elsewhere.branchId), 403, 'STAFF_GRANT_REQUIRED');
    // an unknown branch answers the same way
    await expectProblem(await issue(s, randomUUID()), 403, 'STAFF_GRANT_REQUIRED');
    expect(fake.calls).toHaveLength(0);
    expect(await owner`select 1 from app.sms_challenges where account_id in (${member.accountId}, ${s.accountId})`).toHaveLength(0);
  });

  it('a revoked grant is no grant', async () => {
    const b = await seedBranch();
    const s = await staff(b);
    await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${s.staffId!}`;
    await expectProblem(await issue(s, b.branchId), 403, 'STAFF_GRANT_REQUIRED');
  });

  it('without a verified phone: PHONE_NOT_VERIFIED', async () => {
    const b = await seedBranch();
    const s = await staff(b, { phone: false });
    await expectProblem(await issue(s, b.branchId), 403, 'PHONE_NOT_VERIFIED');
    expect(fake.calls).toHaveLength(0);
  });

  it('step-up with no recorded staff phone → 403 STAFF_PHONE_MISMATCH, no SMS sent', async () => {
    const b = await seedBranch();
    const s = await staff(b, { staffPhone: null });
    await expectProblem(await issue(s, b.branchId), 403, 'STAFF_PHONE_MISMATCH');
    expect(fake.calls).toHaveLength(0);
    expect(await owner`select 1 from app.sms_challenges where account_id = ${s.accountId}`).toHaveLength(0);
  });

  it('verified phone differs from staff phone → 403, no SMS', async () => {
    const b = await seedBranch();
    const s = await staff(b, { staffPhone: randomPhone() });
    await expectProblem(await issue(s, b.branchId), 403, 'STAFF_PHONE_MISMATCH');
    expect(fake.calls).toHaveLength(0);
    expect(await owner`select 1 from app.sms_challenges where account_id = ${s.accountId}`).toHaveLength(0);
  });

  it('matching phone → 201 and verify → 200, and the SMS goes to the recorded staff phone', async () => {
    const b = await seedBranch();
    const s = await staff(b);
    const [rec] = await owner`select phone_e164 from app.staff_members where id = ${s.staffId!}`;
    expect(rec?.['phone_e164']).toBe(s.phone);
    const id = await issued(s, b.branchId);
    expect(fake.calls[0]?.args[0]).toBe(s.phone);
    const res = await verifyWith(s, id, '123456');
    expect(res.status).toBe(200);
    expect((await json(res)).data?.['staff_assured']).toBe(true);
    expect((await assurance(s.sessionId)).staff_assurance).toBe('sms');
  });

  it('passkey is AUTH_METHOD_UNAVAILABLE before anything else happens', async () => {
    const b = await seedBranch();
    const s = await staff(b);
    await expectProblem(await issue(s, b.branchId, { method: 'passkey' }), 422, 'AUTH_METHOD_UNAVAILABLE');
    expect(fake.calls).toHaveLength(0);
    expect(await owner`select 1 from app.sms_challenges where account_id = ${s.accountId}`).toHaveLength(0);
  });

  it.each([
    { branch_id: 'nope', method: 'sms' },
    { method: 'sms' },
    { branch_id: randomUUID() },
    { branch_id: randomUUID(), method: 'carrier-pigeon' },
    'not json',
  ])('a malformed body %j is INVALID_REQUEST', async (body) => {
    const b = await seedBranch();
    const s = await staff(b);
    await expectProblem(await issue(s, b.branchId, { body }), 400, 'INVALID_REQUEST');
  });

  it('starts one provider verification on the recorded staff phone, records its id, and returns no code', async () => {
    const b = await seedBranch();
    const s = await staff(b);
    const res = await issue(s, b.branchId);
    expect(res.status).toBe(201);
    expect(await res.clone().text()).not.toContain('123456');
    const { data } = await json(res);
    expect(Object.keys(data ?? {}).sort()).toEqual(['challenge_id', 'expires_at', 'method']);
    expect(data?.['method']).toBe('sms');
    expect(fake.calls).toEqual([{ method: 'start', args: [s.phone, 'he'] }]);
    const row = await challenge(data?.['challenge_id'] as string);
    expect(row).toMatchObject({ state: 'open', purpose: 'staff_step_up', branch_id: b.branchId, attempts: 0 });
    expect(row.provider_challenge_id).toMatch(/^fake-verification-/);
    expect(row.provider_factor_id).toBeNull();
    // the provider is never given the caller's bearer token
    for (const arg of fake.calls.flatMap((c) => c.args)) expect(String(arg)).not.toMatch(/^eyJ/);
  });

  it('replaying the key sends nothing new', async () => {
    const b = await seedBranch();
    const s = await staff(b);
    const key = randomUUID();
    const first = await json(await issue(s, b.branchId, { key }));
    const second = await json(await issue(s, b.branchId, { key }));
    expect(second.data?.['challenge_id']).toBe(first.data?.['challenge_id']);
    expect(count('start')).toBe(1);
  });

  it('a second issue before resend_after is RATE_LIMITED with Retry-After', async () => {
    const b = await seedBranch();
    const s = await staff(b);
    await issued(s, b.branchId);
    const res = await issue(s, b.branchId);
    await expectProblem(res.clone(), 429, 'RATE_LIMITED');
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(count('start')).toBe(1);
    await clearResend(s.accountId);
    expect((await issue(s, b.branchId)).status).toBe(201);
  });

  it('a provider failure while sending is pinned (never re-sent by itself) and fails the challenge', async () => {
    const b = await seedBranch();
    const s = await staff(b);
    const key = randomUUID();
    fake.failNext('SMS_UNAVAILABLE');
    // start consumes the failure
    await expectProblem(await issue(s, b.branchId, { key }), 503, 'SMS_UNAVAILABLE');
    const rows = await owner`select state from app.sms_challenges where account_id = ${s.accountId}`;
    expect(rows.map((r) => r['state'])).toEqual(['failed']);
    fake.calls.length = 0;
    await expectProblem(await issue(s, b.branchId, { key }), 503, 'SMS_UNAVAILABLE');
    expect(fake.calls).toHaveLength(0);
  });

  it('DisabledVerifyClient: 503 SMS_UNAVAILABLE and the challenge is failed', async () => {
    const b = await seedBranch();
    const s = await staff(b);
    await expectProblem(await issue(s, b.branchId, { a: disabled.app }), 503, 'SMS_UNAVAILABLE');
    const rows = await owner`select state from app.sms_challenges where account_id = ${s.accountId}`;
    expect(rows.map((r) => r['state'])).toEqual(['failed']);
  });

  it('requires authentication', async () => {
    await expectProblem(
      await post(app, ISSUE, undefined, { branch_id: randomUUID(), method: 'sms' }),
      401,
      'UNAUTHENTICATED',
    );
    await expectProblem(await post(app, `${ISSUE}/${randomUUID()}/verify`, undefined, { sms_code: '123456' }), 401, 'UNAUTHENTICATED');
  });
});

describe('POST /auth/staff-challenges/:id/verify', () => {
  it('step-up unlocks the branch routes: 403 STAFF_STEP_UP_REQUIRED before, 200 after, assurance sms', async () => {
    const b = await seedBranch();
    const s = await staff(b);
    await expectProblem(await whoami(s, b.branchId), 403, 'STAFF_STEP_UP_REQUIRED');
    const id = await issued(s, b.branchId);
    expect((await assurance(s.sessionId)).staff_assurance).toBe('none');
    const res = await verifyWith(s, id, '123456');
    expect(res.status).toBe(200);
    const { data } = await json(res);
    expect(data).toMatchObject({ staff_assured: true });
    expect(data).not.toHaveProperty('session'); // the API no longer mints or relays the provider sessions
    const row = await challenge(id);
    expect(row.state).toBe('verified');
    expect(fake.calls.at(-1)).toEqual({ method: 'check', args: [s.phone, '123456'] });
    const a = await assurance(s.sessionId);
    expect(a.staff_assurance).toBe('sms');
    expect(a.assured_at).not.toBeNull();
    expect((await whoami(s, b.branchId)).status).toBe(200);
  });

  it('one step-up covers a second branch where the account holds a live grant', async () => {
    const b = await seedBranch();
    const second = await seedBranchIn(b.orgId);
    const s = await staff(b);
    await owner`insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${second.orgId}, ${second.branchId}, ${s.staffId!}, 'manager', true, true)`;
    await expectProblem(await whoami(s, second.branchId), 403, 'STAFF_STEP_UP_REQUIRED');
    const id = await issued(s, b.branchId);
    expect((await verifyWith(s, id, '123456')).status).toBe(200);
    expect((await whoami(s, second.branchId)).status).toBe(200);
    // a branch with no grant is still refused
    const other = await seedBranchIn(b.orgId);
    await expectProblem(await whoami(s, other.branchId), 403, 'STAFF_GRANT_REQUIRED');
  });

  it('a new session needs its own step-up (D160)', async () => {
    const b = await seedBranch();
    const s = await staff(b);
    const id = await issued(s, b.branchId);
    expect((await verifyWith(s, id, '123456')).status).toBe(200);
    const newSession = await seedSession(s.accountId);
    const token = await signToken({ sub: s.accountId, session_id: newSession });
    await expectProblem(await whoami(s, b.branchId, token), 403, 'STAFF_STEP_UP_REQUIRED');
  });

  it('a replay of the key returns the result without session tokens and without a second provider call', async () => {
    const b = await seedBranch();
    const s = await staff(b);
    const id = await issued(s, b.branchId);
    const key = randomUUID();
    expect((await verifyWith(s, id, '123456', key)).status).toBe(200);
    const again = await verifyWith(s, id, '123456', key);
    expect(again.status).toBe(200);
    expect((await json(again)).data).toEqual({ staff_assured: true });
    expect(count('check')).toBe(1);
  });

  it('single use: a verified challenge is CHALLENGE_EXPIRED on the next attempt', async () => {
    const b = await seedBranch();
    const s = await staff(b);
    const id = await issued(s, b.branchId);
    expect((await verifyWith(s, id, '123456')).status).toBe(200);
    await expectProblem(await verifyWith(s, id, '123456'), 401, 'CHALLENGE_EXPIRED');
    expect(count('check')).toBe(1);
  });

  it('two concurrent right codes succeed once: the challenge is used by exactly one of them', async () => {
    const b = await seedBranch();
    const s = await staff(b);
    const id = await issued(s, b.branchId);
    const res = await Promise.all([verifyWith(s, id, '123456'), verifyWith(s, id, '123456')]);
    expect(res.map((r) => r.status).sort()).toEqual([200, 401]);
    expect((await challenge(id)).state).toBe('verified');
  });

  it('five wrong codes are CHALLENGE_INVALID, the sixth CHALLENGE_EXPIRED, and the session stays unassured', async () => {
    const b = await seedBranch();
    const s = await staff(b);
    const id = await issued(s, b.branchId);
    for (let i = 1; i <= 5; i += 1) {
      await expectProblem(await verifyWith(s, id, '000000'), 401, 'CHALLENGE_INVALID');
      expect((await challenge(id)).attempts).toBe(i);
    }
    await expectProblem(await verifyWith(s, id, '123456'), 401, 'CHALLENGE_EXPIRED');
    expect(count('check')).toBe(5);
    expect((await challenge(id)).state).toBe('failed');
    expect((await assurance(s.sessionId)).staff_assurance).toBe('none');
  });

  it('eight concurrent wrong codes reach the provider at most five times', async () => {
    const b = await seedBranch();
    const s = await staff(b);
    const id = await issued(s, b.branchId);
    const results = await Promise.all(Array.from({ length: 8 }, () => verifyWith(s, id, '000000')));
    const codes = await Promise.all(results.map(async (r) => (await json(r)).code));
    expect(codes.filter((c) => c === 'CHALLENGE_INVALID')).toHaveLength(5);
    expect(count('check')).toBe(5);
  });

  it('an expired challenge is CHALLENGE_EXPIRED without calling the provider', async () => {
    const b = await seedBranch();
    const s = await staff(b);
    const id = await issued(s, b.branchId);
    await owner`update app.sms_challenges set expires_at = now() - interval '1 second' where id = ${id}`;
    await expectProblem(await verifyWith(s, id, '123456'), 401, 'CHALLENGE_EXPIRED');
    expect(count('check')).toBe(0);
    expect((await assurance(s.sessionId)).staff_assurance).toBe('none');
  });

  it('a grant revoked between issue and verify: STAFF_GRANT_REQUIRED, no assurance', async () => {
    const b = await seedBranch();
    const s = await staff(b);
    const id = await issued(s, b.branchId);
    await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${s.staffId!}`;
    await expectProblem(await verifyWith(s, id, '123456'), 403, 'STAFF_GRANT_REQUIRED');
    expect((await assurance(s.sessionId)).staff_assurance).toBe('none');
    expect((await challenge(id)).state).toBe('failed');
  });

  it('the provider reporting nothing pending ends the challenge as CHALLENGE_EXPIRED (no D181 remap for staff)', async () => {
    const b = await seedBranch();
    const s = await staff(b);
    const id = await issued(s, b.branchId);
    fake.failNext('CHALLENGE_EXPIRED');
    await expectProblem(await verifyWith(s, id, '123456'), 401, 'CHALLENGE_EXPIRED');
    expect((await challenge(id)).state).toBe('failed');
  });

  it('the phone-attach failed-check cap does not pause a staff step-up send (D198)', async () => {
    const b = await seedBranch();
    const s = await staff(b);
    const other = await seedAccount();
    const otherSession = await seedSession(other);
    for (let i = 0; i < 2; i += 1) {
      await owner`
        insert into app.sms_challenges (account_id, session_id, purpose, phone_e164, state, attempts, max_attempts, expires_at, resend_after, created_at)
        values (${other}, ${otherSession}, 'phone_attach', ${s.phone}, 'failed', 5, 5,
                now() - interval '2 hours' + interval '5 minutes', now() - interval '2 hours' + interval '1 minute',
                now() - interval '2 hours')`;
    }
    const res = await issue(s, b.branchId);
    expect(res.status).toBe(201);
    expect(count('start')).toBe(1);
  });

  it('a check that times out ends the step-up challenge (D198)', async () => {
    const b = await seedBranch();
    const s = await staff(b);
    const id = await issued(s, b.branchId);
    const key = randomUUID();
    fake.failNext('SMS_UNAVAILABLE');
    await expectProblem(await verifyWith(s, id, '123456', key), 503, 'SMS_UNAVAILABLE');
    expect((await challenge(id)).state).toBe('failed');
    fake.calls.length = 0;
    // the same key replays; a new key finds the challenge ended; neither reaches the provider
    await expectProblem(await verifyWith(s, id, '123456', key), 503, 'SMS_UNAVAILABLE');
    await expectProblem(await verifyWith(s, id, '123456'), 401, 'CHALLENGE_EXPIRED');
    expect(count('check')).toBe(0);
  });

  it('a challenge whose send never recorded a provider id is CHALLENGE_EXPIRED on verify, without calling check', async () => {
    const b = await seedBranch();
    const s = await staff(b);
    const [row] = await owner`
      insert into app.sms_challenges (account_id, session_id, purpose, branch_id, phone_e164, expires_at, resend_after)
      values (${s.accountId}, ${s.sessionId}, 'staff_step_up', ${b.branchId}, ${s.phone},
              now() + interval '5 minutes', now() + interval '1 minute')
      returning id`;
    await expectProblem(await verifyWith(s, row?.['id'] as string, '123456'), 401, 'CHALLENGE_EXPIRED');
    expect(count('check')).toBe(0);
    expect((await assurance(s.sessionId)).staff_assurance).toBe('none');
  });

  it('a wrong code is CHALLENGE_INVALID and a code after the provider consumed the verification is CHALLENGE_EXPIRED', async () => {
    const b = await seedBranch();
    const s = await staff(b);
    const id = await issued(s, b.branchId);
    await expectProblem(await verifyWith(s, id, '000000'), 401, 'CHALLENGE_INVALID');
    await fake.check(s.phone, '123456'); // the provider approved this number for someone else / earlier
    await expectProblem(await verifyWith(s, id, '123456'), 401, 'CHALLENGE_EXPIRED');
    expect((await challenge(id)).state).toBe('failed');
    expect((await assurance(s.sessionId)).staff_assurance).toBe('none');
  });

  it('wrong purpose: a phone-attach challenge id is NOT_FOUND here', async () => {
    const b = await seedBranch();
    const s = await staff(b);
    const [row] = await owner`
      insert into app.sms_challenges (account_id, session_id, purpose, phone_e164, expires_at, resend_after)
      values (${s.accountId}, ${s.sessionId}, 'phone_attach', ${randomPhone()},
              now() + interval '5 minutes', now() + interval '1 minute')
      returning id`;
    await expectProblem(await verifyWith(s, row?.['id'] as string, '123456'), 404, 'NOT_FOUND');
    expect(count('check')).toBe(0);
    expect((await challenge(row?.['id'] as string)).attempts).toBe(0);
  });

  it("another account's challenge and another session's challenge are NOT_FOUND", async () => {
    const b = await seedBranch();
    const s = await staff(b);
    const id = await issued(s, b.branchId);
    const thief = await staff(b);
    await expectProblem(await verifyWith(thief, id, '123456'), 404, 'NOT_FOUND');
    const sibling = { ...s, sessionId: await seedSession(s.accountId, { staffAssurance: 'none' }) };
    await expectProblem(await verifyWith(sibling, id, '123456'), 404, 'NOT_FOUND');
    expect(count('check')).toBe(0);
    expect((await challenge(id)).attempts).toBe(0);
    expect((await assurance(s.sessionId)).staff_assurance).toBe('none');
  });

  it('a malformed id or code is rejected without touching the challenge', async () => {
    const b = await seedBranch();
    const s = await staff(b);
    const id = await issued(s, b.branchId);
    await expectProblem(await verifyWith(s, 'nope', '123456'), 404, 'NOT_FOUND');
    for (const code of ['12345', 'abcdef', '1234567']) {
      await expectProblem(await verifyWith(s, id, code), 400, 'INVALID_REQUEST');
    }
    const wrongField = await post(app, `${ISSUE}/${id}/verify`, await tokenFor(s), { code: '123456' });
    await expectProblem(wrongField, 400, 'INVALID_REQUEST');
    expect((await challenge(id)).attempts).toBe(0);
    expect(count('check')).toBe(0);
  });
});
