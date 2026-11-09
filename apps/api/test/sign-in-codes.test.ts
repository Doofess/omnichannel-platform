import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import { randomPhone, registerPhone, seedBranch, seedMember, seedStaff } from '../../../tests/integration/db/support/fixtures.js';
import { testApp, testEnv } from './support/harness.js';

// Phone sign-in server plan, Task 1: POST /api/v1/auth/sign-in/codes. Public (no session); every well-formed number
// gets the same status and body keys (D181); the per-IP, global and per-phone limits come before eligibility.

const URL = '/api/v1/auth/sign-in/codes';
type Client = 'android' | 'windows';

const body = (phone: string, client: Client = 'android') => ({
  phone_e164: phone,
  install_id: randomUUID(),
  locale: 'he',
  client,
});

function poster(t: ReturnType<typeof testApp>) {
  return (b: unknown, headers: Record<string, string | null> = {}) => {
    const h: Record<string, string> = { 'content-type': 'application/json', 'idempotency-key': randomBytes(16).toString('hex') };
    for (const [k, v] of Object.entries(headers)) {
      if (v === null) delete h[k];
      else h[k] = v;
    }
    return t.app.request(URL, { method: 'POST', headers: h, body: JSON.stringify(b) });
  };
}

async function registered(): Promise<string> {
  const b = await seedBranch();
  const phone = randomPhone();
  const { memberId } = await seedMember(b, { phone });
  await registerPhone(b, memberId, phone);
  return phone;
}

type Json = { data: Record<string, unknown>; code?: string };

describe('POST /auth/sign-in/codes', () => {
  it('a registered and an unlisted number get the same 201 keys, and only the registered one is sent a code', async () => {
    const t = testApp();
    const post = poster(t);
    const reg = await registered();
    const a = await post(body(reg));
    const b = await post(body(randomPhone()));
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(Object.keys(((await a.json()) as Json).data).sort()).toEqual(['challenge_id', 'expires_at', 'resend_after']);
    expect(Object.keys(((await b.json()) as Json).data).sort()).toEqual(['challenge_id', 'expires_at', 'resend_after']);
    expect(t.fake.sent.map((s) => s.phoneE164)).toEqual([reg]);
    expect(t.fake.sent[0]).toMatchObject({ code: '123456', locale: 'he' });
  });

  it('a number held only by a disabled staff row or a revoked member answers 201 and is sent nothing; the active staff row is', async () => {
    const t = testApp();
    const post = poster(t);
    const b = await seedBranch();
    const disabledPhone = randomPhone();
    const disabledStaff = await seedStaff(b.orgId, disabledPhone);
    await owner`update app.staff_members set state = 'disabled' where id = ${disabledStaff}`;
    const revokedPhone = randomPhone();
    const { memberId } = await seedMember(b, { phone: revokedPhone });
    await registerPhone(b, memberId, revokedPhone);
    await owner`update app.member_records set admission_state = 'revoked' where id = ${memberId}`;
    for (const phone of [disabledPhone, revokedPhone]) {
      const res = await post(body(phone));
      expect(res.status).toBe(201);
      expect(Object.keys(((await res.json()) as Json).data).sort()).toEqual(['challenge_id', 'expires_at', 'resend_after']);
    }
    expect(t.fake.sent).toEqual([]);
    // the same staff row, active again, is sent a code: the state was what held it back
    await owner`update app.staff_members set state = 'active' where id = ${disabledStaff}`;
    expect((await post(body(disabledPhone))).status).toBe(201);
    expect(t.fake.sent.map((x) => x.phoneE164)).toEqual([disabledPhone]);
  });

  it('stores the digest of the IP and not the address', async () => {
    const t = testApp();
    const post = poster(t);
    const res = await post(body(randomPhone()));
    const id = ((await res.json()) as Json).data['challenge_id'] as string;
    const [row] = await owner`select ip_digest, purpose, client from app.phone_challenges where id = ${id}`;
    expect(Buffer.from(row!['ip_digest']).length).toBe(32);
    expect([row!['purpose'], row!['client']]).toEqual(['sign_in', 'android']);
  });

  it('a malformed number is PHONE_INVALID before the floor', async () => {
    const t = testApp({ codeIssueFloorMs: 400 });
    const post = poster(t);
    const start = performance.now();
    const res = await post({ ...body('not-a-number') });
    expect(res.status).toBe(400);
    expect(((await res.json()) as Json).code).toBe('PHONE_INVALID');
    expect(performance.now() - start).toBeLessThan(400);
  });

  it('every outcome after the number check takes at least the floor', async () => {
    const reg = await registered();
    const t = testApp({ codeIssueFloorMs: 300 });
    const post = poster(t);
    const timed = async (b: unknown): Promise<[number, number]> => {
      const s = performance.now();
      const res = await post(b);
      return [res.status, performance.now() - s];
    };
    const [, registeredMs] = await timed(body(reg));
    const [, unlistedMs] = await timed(body(randomPhone()));
    expect(registeredMs).toBeGreaterThanOrEqual(295);
    expect(unlistedMs).toBeGreaterThanOrEqual(295);

    const limited = poster(
      testApp({ codeIssueFloorMs: 300, publicLimits: { codeIpHour: { bucket: `ip:${randomUUID()}`, max: 0, windowSeconds: 3600 } } }),
    );
    const s = performance.now();
    const res = await limited(body(randomPhone()));
    expect(res.status).toBe(429);
    expect(performance.now() - s).toBeGreaterThanOrEqual(295);
  });

  it('a retry with the same install and Idempotency-Key returns the same challenge and sends once', async () => {
    const t = testApp();
    const post = poster(t);
    const reg = await registered();
    const b = body(reg);
    const key = randomBytes(16).toString('hex');
    const first = (await (await post(b, { 'idempotency-key': key })).json()) as Json;
    const again = await post(b, { 'idempotency-key': key });
    expect(again.status).toBe(201);
    expect(((await again.json()) as Json).data['challenge_id']).toBe(first.data['challenge_id']);
    expect(t.fake.sent).toHaveLength(1);
  });

  it('a request without an Idempotency-Key is IDEMPOTENCY_KEY_REQUIRED', async () => {
    const t = testApp();
    const post = poster(t);
    const res = await post(body(randomPhone()), { 'idempotency-key': null });
    expect(res.status).toBe(400);
    expect(((await res.json()) as Json).code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    const short = await post(body(randomPhone()), { 'idempotency-key': 'short' });
    expect(((await short.json()) as Json).code).toBe('IDEMPOTENCY_KEY_REQUIRED');
  });

  it('an unknown field or client is INVALID_REQUEST', async () => {
    const t = testApp();
    const post = poster(t);
    const res = await post({ ...body(randomPhone()), client: 'ios' });
    expect(res.status).toBe(400);
    expect(((await res.json()) as Json).code).toBe('INVALID_REQUEST');
  });

  it('on Vercel the per-IP limit answers RATE_LIMITED with Retry-After; another IP is not limited', async () => {
    const t = testApp({
      env: { ...testEnv, VERCEL_ENV: 'preview' },
      publicLimits: { codeIpHour: { bucket: `ip:${randomUUID()}`, max: 2, windowSeconds: 3600 } },
    });
    const post = poster(t);
    const postFrom = (ip: string) => post(body(randomPhone()), { 'x-real-ip': ip });
    expect((await postFrom('203.0.113.7')).status).toBe(201);
    expect((await postFrom('203.0.113.7')).status).toBe(201);
    const third = await postFrom('203.0.113.7');
    expect(third.status).toBe(429);
    expect(((await third.json()) as Json).code).toBe('RATE_LIMITED');
    expect(Number(third.headers.get('retry-after'))).toBeGreaterThan(0);
    expect((await postFrom('203.0.113.8')).status).toBe(201);
  });

  it('the global cap counts unlisted numbers too, then refuses a registered one without sending', async () => {
    const reg = await registered();
    const t = testApp({ publicLimits: { codeGlobalHour: { bucket: `g:${randomUUID()}`, max: 2, windowSeconds: 3600 } } });
    const post = poster(t);
    expect((await post(body(randomPhone()))).status).toBe(201);
    expect((await post(body(randomPhone()))).status).toBe(201);
    const refused = await post(body(reg));
    expect(refused.status).toBe(429);
    expect(((await refused.json()) as Json).code).toBe('RATE_LIMITED');
    expect(t.fake.sent).toHaveLength(0);
  });

  it('past the daily send budget a registered number gets the same 201 and is sent nothing', async () => {
    const first = await registered();
    const second = await registered();
    const t = testApp({ publicLimits: { sendGlobalDay: { bucket: `s:${randomUUID()}`, max: 1, windowSeconds: 86400 } } });
    const post = poster(t);
    const a = await post(body(first));
    const b = await post(body(second));
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(t.fake.sent.map((s) => s.phoneE164)).toEqual([first]);
  });

  it('windows: a member-only number gets the same 201 and is sent nothing', async () => {
    const member = await registered();
    const branch = await seedBranch();
    const staffPhone = randomPhone();
    await seedStaff(branch.orgId, staffPhone);
    const t = testApp();
    const post = poster(t);
    const m = await post(body(member, 'windows'));
    const s = await post(body(staffPhone, 'windows'));
    expect([m.status, s.status]).toEqual([201, 201]);
    expect(Object.keys(((await m.json()) as Json).data).sort()).toEqual(['challenge_id', 'expires_at', 'resend_after']);
    expect(t.fake.sent.map((x) => x.phoneE164)).toEqual([staffPhone]);
  });

  it('a send that fails is not answered', async () => {
    const reg = await registered();
    const t = testApp();
    t.fake.failNext();
    const res = await poster(t)(body(reg));
    expect(res.status).toBe(201);
    expect(t.fake.sent).toHaveLength(0);
  });
});
