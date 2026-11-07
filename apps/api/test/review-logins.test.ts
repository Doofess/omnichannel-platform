import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import { randomPhone, registerPhone, seedBranch, seedMember, seedStaff } from '../../../tests/integration/db/support/fixtures.js';
import { FakeMinter } from './support/fake-minter.js';
import { testApp, testEnv } from './support/harness.js';

// Phone sign-in server plan, Task 7: store-review logins. A number listed in REVIEW_LOGINS signs in with its fixed code,
// and is sent nothing, but only while the operator also lists it in app.review_phones and every row that holds the number
// is in an organization the operator marked is_demo.
// Everything else about the code request (the limits, the floor, the status and body keys) is unchanged.

const CODES = '/api/v1/auth/sign-in/codes';
const REVIEW_CODE = '246810';
type Json = { data: Record<string, unknown>; code?: string };

/**
 * A registered member's number in a fresh organization, marked is_demo unless `demo: false`, and listed in the operator's
 * app.review_phones unless `operatorListed: false`.
 */
async function memberNumber(opts: { demo?: boolean; operatorListed?: boolean } = {}): Promise<string> {
  const b = await seedBranch();
  const phone = randomPhone();
  const { memberId } = await seedMember(b, { phone });
  await registerPhone(b, memberId, phone);
  if (opts.demo !== false) await owner`update app.organizations set is_demo = true where id = ${b.orgId}`;
  if (opts.operatorListed !== false) await owner`insert into app.review_phones (phone_e164) values (${phone})`;
  return phone;
}

const minter = new FakeMinter();
const apps: ReturnType<typeof testApp>[] = [];
/** An app that lists `listed` as review logins (the parsed value: testApp does not run parseEnv). */
function appListing(listed: { phone_e164: string; code: string }[], overrides: Parameters<typeof testApp>[0] = {}) {
  const t = testApp({ env: { ...testEnv, REVIEW_LOGINS: listed }, sessionMinter: minter, ...overrides });
  apps.push(t);
  return t;
}
afterAll(async () => {
  await Promise.all(apps.map((t) => t.db.$client.end({ timeout: 1 })));
});
beforeEach(() => {
  minter.minted.length = 0;
  minter.created.length = 0;
});
afterEach(() => {
  vi.restoreAllMocks();
});

async function requestCode(t: ReturnType<typeof testApp>, phone: string, install = randomUUID()) {
  const res = await t.app.request(CODES, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': randomBytes(16).toString('hex') },
    body: JSON.stringify({ phone_e164: phone, install_id: install, locale: 'he', client: 'android' }),
  });
  return { res, install };
}

async function codeFor(t: ReturnType<typeof testApp>, phone: string) {
  const { res, install } = await requestCode(t, phone);
  expect(res.status).toBe(201);
  return { id: ((await res.json()) as Json).data['challenge_id'] as string, install };
}

function verify(t: ReturnType<typeof testApp>, id: string, code: string, install: string) {
  return t.app.request(`${CODES}/${id}/verify`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code, install_id: install }),
  });
}

describe('review logins on POST /auth/sign-in/codes', () => {
  it('a listed number whose rows are all in demo organizations signs in with the fixed code and is sent nothing', async () => {
    const demoMember = await memberNumber();
    const t = appListing([{ phone_e164: demoMember, code: REVIEW_CODE }]);
    const { id, install } = await codeFor(t, demoMember);
    expect(t.fake.sent).toEqual([]);
    const res = await verify(t, id, REVIEW_CODE, install);
    expect(res.status).toBe(200);
    const { data } = (await res.json()) as Json;
    expect(Object.keys(data).sort()).toEqual(['account_id', 'session']);
    const [acc] = await owner`select verified_phone_e164 from app.app_accounts where id = ${data['account_id'] as string}`;
    expect(acc!['verified_phone_e164']).toBe(demoMember);
  });

  it('the generated code does not work for a review number, and a wrong code is CHALLENGE_INVALID', async () => {
    const demoMember = await memberNumber();
    const t = appListing([{ phone_e164: demoMember, code: REVIEW_CODE }]);
    const { id, install } = await codeFor(t, demoMember);
    for (const wrong of ['123456', '246811']) {
      const res = await verify(t, id, wrong, install);
      expect(res.status).toBe(401);
      expect(((await res.json()) as Json).code).toBe('CHALLENGE_INVALID');
    }
    expect((await verify(t, id, REVIEW_CODE, install)).status).toBe(200);
  });

  it('a listed number that is also in a normal organization gets a real code; the fixed code is CHALLENGE_INVALID', async () => {
    const demoMember = await memberNumber();
    const normal = await seedBranch();
    await seedStaff(normal.orgId, demoMember); // the same number is also staff of a real gym
    const t = appListing([{ phone_e164: demoMember, code: REVIEW_CODE }]);
    const { id, install } = await codeFor(t, demoMember);
    expect(t.fake.sent.map((s) => s.phoneE164)).toEqual([demoMember]);
    expect(t.fake.sent[0]).toMatchObject({ code: '123456' });
    const fixed = await verify(t, id, REVIEW_CODE, install);
    expect(fixed.status).toBe(401);
    expect(((await fixed.json()) as Json).code).toBe('CHALLENGE_INVALID');
    expect((await verify(t, id, '123456', install)).status).toBe(200);
  });

  it('a listed number in a normal organization only gets a real code', async () => {
    const normalMember = await memberNumber({ demo: false });
    const t = appListing([{ phone_e164: normalMember, code: REVIEW_CODE }]);
    const { id, install } = await codeFor(t, normalMember);
    expect(t.fake.sent.map((s) => s.phoneE164)).toEqual([normalMember]);
    expect(((await (await verify(t, id, REVIEW_CODE, install)).json()) as Json).code).toBe('CHALLENGE_INVALID');
  });

  it('a number the demo organization registered but the operator did not list is sent nothing and gets the same 201', async () => {
    const demoMember = await memberNumber({ operatorListed: false });
    const t = appListing([]);
    const { res, install } = await requestCode(t, demoMember);
    expect(res.status).toBe(201);
    const body = (await res.json()) as Json;
    expect(Object.keys(body.data).sort()).toEqual(['challenge_id', 'expires_at', 'resend_after']);
    expect(t.fake.sent).toEqual([]);
    const id = body.data['challenge_id'] as string;
    for (const code of [REVIEW_CODE, '123456']) {
      expect(((await (await verify(t, id, code, install)).json()) as Json).code).toBe('CHALLENGE_INVALID');
    }
  });

  it('a number in REVIEW_LOGINS and a demo organization that the operator has not listed in app.review_phones is sent nothing', async () => {
    const demoMember = await memberNumber({ operatorListed: false });
    const t = appListing([{ phone_e164: demoMember, code: REVIEW_CODE }]);
    const { id, install } = await codeFor(t, demoMember);
    expect(t.fake.sent).toEqual([]);
    for (const code of [REVIEW_CODE, '123456']) {
      expect(((await (await verify(t, id, code, install)).json()) as Json).code).toBe('CHALLENGE_INVALID');
    }
  });

  it('an unlisted number in a demo organization is treated like any other number', async () => {
    const listed = await memberNumber();
    const unlisted = await memberNumber(); // also in a demo organization, but not in REVIEW_LOGINS
    const t = appListing([{ phone_e164: listed, code: REVIEW_CODE }]);
    const { id, install } = await codeFor(t, unlisted);
    expect(t.fake.sent.map((s) => s.phoneE164)).toEqual([unlisted]);
    const res = await verify(t, id, REVIEW_CODE, install);
    expect(((await res.json()) as Json).code).toBe('CHALLENGE_INVALID');
  });

  it('answers a review number like any other: the same status and body keys (D181)', async () => {
    const demoMember = await memberNumber();
    const t = appListing([{ phone_e164: demoMember, code: REVIEW_CODE }]);
    const review = await requestCode(t, demoMember);
    const other = await requestCode(t, randomPhone());
    expect([review.res.status, other.res.status]).toEqual([201, 201]);
    expect(Object.keys(((await review.res.json()) as Json).data).sort()).toEqual(['challenge_id', 'expires_at', 'resend_after']);
    expect(Object.keys(((await other.res.json()) as Json).data).sort()).toEqual(['challenge_id', 'expires_at', 'resend_after']);
  });

  it('a review number is still limited by codeIpHour', async () => {
    const demoMember = await memberNumber();
    const t = appListing([{ phone_e164: demoMember, code: REVIEW_CODE }], {
      publicLimits: { codeIpHour: { bucket: `ip:${randomUUID()}`, max: 1, windowSeconds: 3600 } },
    });
    expect((await requestCode(t, demoMember)).res.status).toBe(201);
    const second = await requestCode(t, demoMember);
    expect(second.res.status).toBe(429);
    expect(((await second.res.json()) as Json).code).toBe('RATE_LIMITED');
  });

  it('a review number is still held to the response floor', async () => {
    const demoMember = await memberNumber();
    const t = appListing([{ phone_e164: demoMember, code: REVIEW_CODE }], { codeIssueFloorMs: 300 });
    const start = performance.now();
    expect((await requestCode(t, demoMember)).res.status).toBe(201);
    expect(performance.now() - start).toBeGreaterThanOrEqual(295);
  });

  it('is still limited by the five attempts of a challenge', async () => {
    const demoMember = await memberNumber();
    const t = appListing([{ phone_e164: demoMember, code: REVIEW_CODE }]);
    const { id, install } = await codeFor(t, demoMember);
    for (let i = 0; i < 5; i++) await verify(t, id, '000000', install);
    const res = await verify(t, id, REVIEW_CODE, install);
    expect(res.status).not.toBe(200);
  });

  it('never writes the code or the list to the log', async () => {
    const spies = (['log', 'info', 'warn', 'error'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    const demoMember = await memberNumber();
    const t = appListing([{ phone_e164: demoMember, code: REVIEW_CODE }]);
    const { id, install } = await codeFor(t, demoMember);
    await verify(t, id, '000000', install);
    await verify(t, id, REVIEW_CODE, install);
    const logged = JSON.stringify(spies.flatMap((s) => s.mock.calls));
    expect(logged).not.toContain(REVIEW_CODE);
  });
});
