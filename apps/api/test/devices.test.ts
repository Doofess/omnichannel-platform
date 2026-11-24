import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import { seedAuthSession } from '../../../tests/integration/db/support/fixtures.js';
import { newUser, signToken, testApp, testEnv } from './support/harness.js';

const { app, db } = testApp();
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});
afterEach(() => {
  vi.restoreAllMocks();
});

interface Problem {
  code?: string;
  detail?: string;
  current_version?: number;
}
interface Envelope<T = Record<string, unknown>> {
  data?: T;
}
type Registered = { device_id: string; state: string; version: number };

const tokenText = (): string => `ExponentPushToken[${randomUUID().replaceAll('-', '')}]`;

function call(method: string, path: string, token: string, body?: unknown, key: string | null = randomUUID()) {
  const headers: Record<string, string> = { 'content-type': 'application/json', authorization: `Bearer ${token}` };
  if (key !== null && method !== 'GET') headers['idempotency-key'] = key;
  return app.request(`/api/v1${path}`, {
    method,
    headers,
    ...(body === undefined || method === 'GET' ? {} : { body: JSON.stringify(body) }),
  });
}

const registerBody = (token: string, extra: Record<string, unknown> = {}) => ({
  platform: 'android',
  transport: 'expo',
  token,
  permission_state: 'granted',
  ...extra,
});

function register(
  auth: string,
  installation: string,
  token: string,
  extra: Record<string, unknown> = {},
  key?: string,
) {
  return call('PUT', `/me/devices/${installation}/push-token`, auth, registerBody(token, extra), key);
}

async function registered(res: Response): Promise<Registered> {
  expect(res.status).toBe(200);
  return ((await res.json()) as Envelope<Registered>).data!;
}
async function expectProblem(res: Response, status: number, code: string): Promise<Problem> {
  expect(res.status).toBe(status);
  expect(res.headers.get('content-type')).toMatch(/^application\/problem\+json/);
  const p = (await res.json()) as Problem;
  expect(p.code).toBe(code);
  return p;
}
async function row(id: string) {
  const [r] = await owner`
    select id, account_id, installation_id, state, version::int as version, token_ciphertext, token_fingerprint,
           revoked_at, permission_state
    from app.device_push_tokens where id = ${id}`;
  return r;
}

describe('PUT /me/devices/:installation_id/push-token', () => {
  it('registration records the session', async () => {
    const u = await newUser();
    const out = await registered(await register(u.token, randomUUID(), tokenText()));
    const [r] = await owner`select session_id::text as s from app.device_push_tokens where id = ${out.device_id}::uuid`;
    expect(r?.['s']).toBe(u.sessionId);
  });

  it('re-registration from a new session moves session_id', async () => {
    const u = await newUser();
    const installation = randomUUID();
    const first = await registered(await register(u.token, installation, tokenText()));
    const session2 = await seedAuthSession(u.userId);
    const token2 = await signToken({ sub: u.userId, session_id: session2 });
    const second = await registered(await register(token2, installation, tokenText()));
    expect(second.device_id).toBe(first.device_id);
    const [r] = await owner`select session_id::text as s from app.device_push_tokens where id = ${first.device_id}::uuid`;
    expect(r?.['s']).toBe(session2);
  });

  it('register -> 200 and the DB holds ciphertext, never the token text', async () => {
    const u = await newUser();
    const installation = randomUUID();
    const token = tokenText();
    const out = await registered(await register(u.token, installation, token));
    expect(out).toEqual({ device_id: expect.any(String), state: 'active', version: 1 });
    const r = await row(out.device_id);
    expect(r?.['account_id']).toBe(u.userId);
    expect(r?.['installation_id']).toBe(installation);
    const cipher = r?.['token_ciphertext'] as Buffer;
    expect(cipher.length).toBe(12 + 16 + Buffer.byteLength(token));
    expect(cipher.includes(Buffer.from(token))).toBe(false);
    expect((r?.['token_fingerprint'] as Buffer).length).toBe(32);
    const [any] = await owner`
      select count(*)::int as n from app.device_push_tokens
      where position(convert_to(${token}, 'UTF8') in token_ciphertext) > 0`;
    expect(any?.['n']).toBe(0);
  });

  it('re-register same installation -> same device id, version +1, new token replaces the old', async () => {
    const u = await newUser();
    const installation = randomUUID();
    const first = await registered(await register(u.token, installation, tokenText()));
    const before = await row(first.device_id);
    const second = await registered(await register(u.token, installation, tokenText(), { permission_state: 'denied' }));
    expect(second.device_id).toBe(first.device_id);
    expect(second.version).toBe(first.version + 1);
    const after = await row(first.device_id);
    expect((after?.['token_fingerprint'] as Buffer).equals(before?.['token_fingerprint'] as Buffer)).toBe(false);
    expect((after?.['token_ciphertext'] as Buffer).equals(before?.['token_ciphertext'] as Buffer)).toBe(false);
    expect(after?.['permission_state']).toBe('denied');
    const [n] = await owner`select count(*)::int as n from app.device_push_tokens where account_id = ${u.userId}`;
    expect(n?.['n']).toBe(1);
  });

  it('same token from another account, same installation -> old row revoked', async () => {
    const a = await newUser();
    const b = await newUser();
    const installation = randomUUID();
    const token = tokenText();
    const old = await registered(await register(a.token, installation, token));
    const mine = await registered(await register(b.token, installation, token));
    expect(mine.device_id).not.toBe(old.device_id);
    const oldRow = await row(old.device_id);
    expect(oldRow?.['state']).toBe('revoked');
    expect(oldRow?.['revoked_at']).not.toBeNull();
    expect((await row(mine.device_id))?.['state']).toBe('active');
  });

  it('same token, different installation, other account -> DEVICE_BINDING_CONFLICT and the other row is untouched', async () => {
    const a = await newUser();
    const b = await newUser();
    const token = tokenText();
    const old = await registered(await register(a.token, randomUUID(), token));
    const before = await row(old.device_id);
    await expectProblem(await register(b.token, randomUUID(), token), 409, 'DEVICE_BINDING_CONFLICT');
    const after = await row(old.device_id);
    expect(after?.['state']).toBe('active');
    expect(after?.['version']).toBe(before?.['version']);
    const [n] = await owner`select count(*)::int as n from app.device_push_tokens where account_id = ${b.userId}`;
    expect(n?.['n']).toBe(0);
  });

  it('two accounts racing for one token never produce a 500', async () => {
    const a = await newUser();
    const b = await newUser();
    const token = tokenText();
    const [ra, rb] = await Promise.all([
      register(a.token, randomUUID(), token),
      register(b.token, randomUUID(), token),
    ]);
    expect([ra.status, rb.status].sort()).toEqual([200, 409]);
    const loser = ra.status === 409 ? ra : rb;
    expect(((await loser.json()) as Problem).code).toBe('DEVICE_BINDING_CONFLICT');
  });

  it('bad token -> PUSH_TOKEN_INVALID', async () => {
    const u = await newUser();
    for (const bad of ['not-a-token', 'ExponentPushToken[]', 'ExponentPushToken[a b]', 'ExponentPushToken[abc]x']) {
      await expectProblem(await register(u.token, randomUUID(), bad), 400, 'PUSH_TOKEN_INVALID');
    }
    // An empty token fails the contract's min(1) before the shape check.
    await expectProblem(await register(u.token, randomUUID(), ''), 400, 'INVALID_REQUEST');
  });

  const fcmToken = (): string => `${'c'.repeat(40)}:APA91b${randomUUID().replaceAll('-', '')}`;

  it('registers an fcm token under transport fcm and lists it with transport fcm', async () => {
    const u = await newUser();
    const installation = randomUUID();
    const out = await registered(await register(u.token, installation, fcmToken(), { transport: 'fcm' }));
    expect(out).toEqual({ device_id: expect.any(String), state: 'active', version: 1 });
    const list = (await (await call('GET', '/me/devices', u.token)).json()) as Envelope<unknown[]>;
    expect(list.data).toHaveLength(1);
    expect(list.data![0]).toMatchObject({ id: out.device_id, installation_id: installation, platform: 'android', transport: 'fcm' });
  });

  it('rejects an expo-shaped token under transport fcm and an fcm-shaped token under transport expo with PUSH_TOKEN_INVALID', async () => {
    const u = await newUser();
    await expectProblem(await register(u.token, randomUUID(), tokenText(), { transport: 'fcm' }), 400, 'PUSH_TOKEN_INVALID');
    await expectProblem(await register(u.token, randomUUID(), fcmToken(), { transport: 'expo' }), 400, 'PUSH_TOKEN_INVALID');
  });

  it('rejects transport apns with INVALID_REQUEST', async () => {
    const u = await newUser();
    await expectProblem(await register(u.token, randomUUID(), fcmToken(), { transport: 'apns' }), 400, 'INVALID_REQUEST');
  });

  it('refuses unknown fields, a bad installation id, a bad platform and a missing Idempotency-Key', async () => {
    const u = await newUser();
    await expectProblem(await register(u.token, randomUUID(), tokenText(), { extra: 1 }), 400, 'INVALID_REQUEST');
    await expectProblem(await register(u.token, 'not-a-uuid', tokenText()), 400, 'INVALID_REQUEST');
    await expectProblem(await register(u.token, randomUUID(), tokenText(), { platform: 'web' }), 400, 'INVALID_REQUEST');
    await expectProblem(await register(u.token, randomUUID(), tokenText(), { transport: 'apns' }), 400, 'INVALID_REQUEST');
    const noKey = await call('PUT', `/me/devices/${randomUUID()}/push-token`, u.token, registerBody(tokenText()), null);
    await expectProblem(noKey, 400, 'IDEMPOTENCY_KEY_REQUIRED');
  });

  it('a stale expected_version -> VERSION_CONFLICT with the current version; the right one passes', async () => {
    const u = await newUser();
    const installation = randomUUID();
    const first = await registered(await register(u.token, installation, tokenText()));
    const p = await expectProblem(
      await register(u.token, installation, tokenText(), { expected_version: first.version + 5 }),
      409,
      'VERSION_CONFLICT',
    );
    expect(p.current_version).toBe(first.version);
    const ok = await registered(await register(u.token, installation, tokenText(), { expected_version: first.version }));
    expect(ok.version).toBe(first.version + 1);
  });

  it('replaying the same Idempotency-Key returns the same result without a second write', async () => {
    const u = await newUser();
    const installation = randomUUID();
    const token = tokenText();
    const key = randomUUID();
    const one = await registered(await register(u.token, installation, token, {}, key));
    const two = await registered(await register(u.token, installation, token, {}, key));
    expect(two).toEqual(one);
    expect((await row(one.device_id))?.['version']).toBe(1);
  });
});

describe('GET /me/devices', () => {
  it('list never contains token or ciphertext, and only the caller own devices', async () => {
    const u = await newUser();
    const other = await newUser();
    const token = tokenText();
    const mine = await registered(await register(u.token, randomUUID(), token));
    await registered(await register(other.token, randomUUID(), tokenText()));
    const res = await call('GET', '/me/devices', u.token);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain(token);
    expect(text).not.toMatch(/ciphertext|fingerprint|"token"/i);
    const body = JSON.parse(text) as { data: Record<string, unknown>[] };
    expect(body.data.map((d) => d['id'])).toEqual([mine.device_id]);
    expect(body.data[0]).toMatchObject({ state: 'active', platform: 'android', transport: 'expo', version: 1 });
  });

  it('GET /me/devices has no session_id', async () => {
    const u = await newUser();
    await registered(await register(u.token, randomUUID(), tokenText()));
    const text = await (await call('GET', '/me/devices', u.token)).text();
    expect(text).not.toMatch(/session/i);
    const body = JSON.parse(text) as { data: Record<string, unknown>[] };
    expect(body.data).toHaveLength(1);
    expect(Object.keys(body.data[0]!)).not.toContain('session_id');
  });
});

describe('POST /me/devices/:id/revoke', () => {
  it("revoke -> revoked; another account's device -> 404; stale version -> VERSION_CONFLICT", async () => {
    const u = await newUser();
    const other = await newUser();
    const dev = await registered(await register(u.token, randomUUID(), tokenText()));

    await expectProblem(
      await call('POST', `/me/devices/${dev.device_id}/revoke`, other.token, { expected_version: dev.version }),
      404,
      'NOT_FOUND',
    );
    expect((await row(dev.device_id))?.['state']).toBe('active');
    await expectProblem(
      await call('POST', `/me/devices/${dev.device_id}/revoke`, u.token, { expected_version: dev.version + 3 }),
      409,
      'VERSION_CONFLICT',
    );

    const res = await call('POST', `/me/devices/${dev.device_id}/revoke`, u.token, { expected_version: dev.version });
    expect(res.status).toBe(200);
    expect(((await res.json()) as Envelope).data).toEqual({
      id: dev.device_id,
      state: 'revoked',
      version: dev.version + 1,
    });
    const r = await row(dev.device_id);
    expect(r?.['state']).toBe('revoked');
    expect(r?.['revoked_at']).not.toBeNull();
  });

  it('an unknown or malformed id -> 404', async () => {
    const u = await newUser();
    await expectProblem(
      await call('POST', `/me/devices/${randomUUID()}/revoke`, u.token, { expected_version: 1 }),
      404,
      'NOT_FOUND',
    );
    await expectProblem(await call('POST', `/me/devices/nope/revoke`, u.token, { expected_version: 1 }), 404, 'NOT_FOUND');
  });

  it('a revoked token can be registered again (new row)', async () => {
    const u = await newUser();
    const installation = randomUUID();
    const token = tokenText();
    const dev = await registered(await register(u.token, installation, token));
    await call('POST', `/me/devices/${dev.device_id}/revoke`, u.token, { expected_version: dev.version });
    const again = await registered(await register(u.token, installation, token));
    expect(again.device_id).not.toBe(dev.device_id);
    expect(again.version).toBe(1);
  });
});

describe('content leaks (Review Focus 5)', () => {
  it('the token string appears in no response body and no captured log line', async () => {
    const lines: string[] = [];
    const capture = (...args: unknown[]) => {
      lines.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
    };
    for (const m of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, m).mockImplementation(capture);
    }

    const a = await newUser();
    const b = await newUser();
    const installation = randomUUID();
    const token = tokenText();
    const bodies: string[] = [];
    const take = async (res: Response): Promise<string> => {
      const text = await res.text();
      bodies.push(text);
      return text;
    };
    const first = JSON.parse(await take(await register(a.token, installation, token))) as { data: Registered };
    await take(await register(a.token, installation, token)); // update in place
    const key = randomUUID();
    await take(await register(a.token, installation, token, {}, key));
    await take(await register(a.token, installation, token, {}, key)); // replay
    await take(await register(b.token, randomUUID(), token)); // DEVICE_BINDING_CONFLICT
    await take(await register(a.token, installation, `${token}!`)); // PUSH_TOKEN_INVALID
    await take(await register(a.token, installation, token, { expected_version: 99 })); // VERSION_CONFLICT
    await take(await register(a.token, installation, token, { extra: token })); // unknown field
    await take(await call('GET', '/me/devices', a.token));
    await take(await call('POST', `/me/devices/${first.data.device_id}/revoke`, a.token, { expected_version: 99 }));

    const fingerprint = (await row(first.data.device_id))?.['token_fingerprint'] as Buffer;
    const everything = [...bodies, ...lines].join('\n');
    expect(everything).not.toContain(token);
    expect(everything).not.toContain(token.slice(18, -1));
    expect(everything).not.toContain(fingerprint.toString('hex'));
    expect(everything).not.toContain(fingerprint.toString('base64'));
    expect(everything).not.toContain(testEnv.PUSH_TOKEN_KEY);
  });
});
