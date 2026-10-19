import { DomainError } from '@omni/booking-domain';
import { describe, expect, it } from 'vitest';
import { RetryableError } from '../src/http/problem.js';
import {
  DisabledVerifyClient,
  FakeVerifyClient,
  GoTrueVerifyClient,
  type SupabaseVerifyClient,
} from '../src/sms/verify-client.js';

const URL_BASE = 'http://127.0.0.1:54321';
const KEY = 'publishable-key';
const JWT = 'user.jwt.token';
const PHONE = '+972500001234';

interface Seen {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}
type Reply = { status?: number; json?: unknown; headers?: Record<string, string> } | Error;

/** A fetch stub that answers the queued replies in order and records every request. */
function stub(...replies: Reply[]) {
  const seen: Seen[] = [];
  const queue = [...replies];
  const fakeFetch = (async (input: unknown, init?: RequestInit) => {
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => (headers[k] = v));
    seen.push({
      url: String(input),
      method: init?.method ?? 'GET',
      headers,
      body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined,
    });
    const reply = queue.shift();
    if (reply === undefined) throw new Error('unexpected request');
    if (reply instanceof Error) throw reply;
    return new Response(reply.json === undefined ? null : JSON.stringify(reply.json), {
      status: reply.status ?? 200,
      headers: { 'content-type': 'application/json', ...reply.headers },
    });
  }) as typeof fetch;
  const client = new GoTrueVerifyClient({ supabaseUrl: `${URL_BASE}/`, publishableKey: KEY, fetch: fakeFetch });
  return { client, seen };
}

const TOKENS = { access_token: 'a.b.c', refresh_token: 'r', expires_in: 3600, token_type: 'bearer', user: { id: 'x' } };

async function codeOf(p: Promise<unknown>): Promise<DomainError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(DomainError);
    return e as DomainError;
  }
  throw new Error('expected a DomainError');
}

describe('GoTrueVerifyClient requests', () => {
  it('requestPhoneChange sends PUT /auth/v1/user with apikey and bearer', async () => {
    const { client, seen } = stub({ json: { id: 'u' } });
    await client.requestPhoneChange(JWT, PHONE);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ url: `${URL_BASE}/auth/v1/user`, method: 'PUT', body: { phone: PHONE } });
    expect(seen[0]?.headers['apikey']).toBe(KEY);
    expect(seen[0]?.headers['authorization']).toBe(`Bearer ${JWT}`);
    expect(seen[0]?.headers['content-type']).toMatch(/application\/json/);
  });

  it('verifyPhoneChange posts type phone_change and returns only the session tokens', async () => {
    const { client, seen } = stub({ json: TOKENS });
    const out = await client.verifyPhoneChange(JWT, PHONE, '123456');
    expect(seen[0]).toMatchObject({
      url: `${URL_BASE}/auth/v1/verify`,
      method: 'POST',
      body: { type: 'phone_change', phone: PHONE, token: '123456' },
    });
    expect(seen[0]?.headers['authorization']).toBe(`Bearer ${JWT}`);
    expect(seen[0]?.headers['apikey']).toBe(KEY);
    expect(out).toEqual({ access_token: 'a.b.c', refresh_token: 'r', expires_in: 3600 });
  });

  it('verifyPhoneChange with a body that carries no session is SMS_UNAVAILABLE', async () => {
    const { client } = stub({ json: { user: { id: 'x' } } });
    expect((await codeOf(client.verifyPhoneChange(JWT, PHONE, '123456'))).code).toBe('SMS_UNAVAILABLE');
  });

  it('ensurePhoneFactor reuses an existing phone factor for that number (stored with or without +)', async () => {
    const { client, seen } = stub({
      json: {
        factors: [
          { id: 'totp-1', factor_type: 'totp' },
          { id: 'phone-other', factor_type: 'phone', phone: '+972500009999' },
          { id: 'phone-mine', factor_type: 'phone', phone: '972500001234' },
        ],
      },
    });
    expect(await client.ensurePhoneFactor(JWT, PHONE)).toEqual({ factorId: 'phone-mine' });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ url: `${URL_BASE}/auth/v1/user`, method: 'GET' });
    expect(seen[0]?.headers['authorization']).toBe(`Bearer ${JWT}`);
  });

  it('ensurePhoneFactor enrolls a phone factor when none matches', async () => {
    const { client, seen } = stub(
      { json: { factors: [{ id: 'totp-1', factor_type: 'totp' }] } },
      { json: { id: 'new-factor' } },
    );
    expect(await client.ensurePhoneFactor(JWT, PHONE)).toEqual({ factorId: 'new-factor' });
    expect(seen[1]).toMatchObject({
      url: `${URL_BASE}/auth/v1/factors`,
      method: 'POST',
      body: { factor_type: 'phone', phone: PHONE },
    });
  });

  it('challengePhoneFactor posts the sms channel and converts expires_at (unix seconds) to ISO', async () => {
    const { client, seen } = stub({ json: { id: 'chal-1', type: 'phone', expires_at: 1_790_000_000 } });
    const out = await client.challengePhoneFactor(JWT, 'fac-1');
    expect(seen[0]).toMatchObject({
      url: `${URL_BASE}/auth/v1/factors/fac-1/challenge`,
      method: 'POST',
      body: { channel: 'sms' },
    });
    expect(out).toEqual({ providerChallengeId: 'chal-1', expiresAt: new Date(1_790_000_000 * 1000).toISOString() });
  });

  it('verifyPhoneFactor posts challenge_id and code and returns the aal2 tokens', async () => {
    const { client, seen } = stub({ json: TOKENS });
    const out = await client.verifyPhoneFactor(JWT, 'fac-1', 'chal-1', '654321');
    expect(seen[0]).toMatchObject({
      url: `${URL_BASE}/auth/v1/factors/fac-1/verify`,
      method: 'POST',
      body: { challenge_id: 'chal-1', code: '654321' },
    });
    expect(out.access_token).toBe('a.b.c');
  });
});

describe('GoTrueVerifyClient error mapping', () => {
  const cases: [string, number, string][] = [
    ['otp_expired', 403, 'CHALLENGE_EXPIRED'],
    ['mfa_challenge_expired', 422, 'CHALLENGE_EXPIRED'],
    ['mfa_verification_rejected', 422, 'CHALLENGE_EXPIRED'],
    ['otp_invalid', 403, 'CHALLENGE_INVALID'],
    ['mfa_verification_failed', 400, 'CHALLENGE_INVALID'],
    ['phone_exists', 422, 'PHONE_ALREADY_BOUND'],
    ['over_sms_send_rate_limit', 429, 'RATE_LIMITED'],
    ['sms_send_failed', 500, 'SMS_UNAVAILABLE'],
    ['validation_failed', 422, 'SMS_UNAVAILABLE'],
    ['some_future_code', 400, 'SMS_UNAVAILABLE'],
  ];
  it.each(cases)('error_code %s (HTTP %i) maps to %s', async (errorCode, status, expected) => {
    const { client } = stub({ status, json: { error_code: errorCode, msg: 'secret detail 123456' } });
    const err = await codeOf(client.verifyPhoneChange(JWT, PHONE, '123456'));
    expect(err.code).toBe(expected);
    expect(err.message).not.toContain('secret detail');
  });

  it('reads the code from the x-sb-error-code header when the body has none', async () => {
    const { client } = stub({ status: 403, headers: { 'x-sb-error-code': 'otp_invalid' }, json: {} });
    expect((await codeOf(client.verifyPhoneChange(JWT, PHONE, '123456'))).code).toBe('CHALLENGE_INVALID');
  });

  it('HTTP 429 without an error code is RATE_LIMITED and carries Retry-After', async () => {
    const { client } = stub({ status: 429, headers: { 'retry-after': '42' }, json: {} });
    const err = await codeOf(client.requestPhoneChange(JWT, PHONE));
    expect(err.code).toBe('RATE_LIMITED');
    expect(err).toBeInstanceOf(RetryableError);
    expect((err as RetryableError).retryAfterSeconds).toBe(42);
  });

  it('over_sms_send_rate_limit without Retry-After still gives a positive wait', async () => {
    const { client } = stub({ status: 429, json: { error_code: 'over_sms_send_rate_limit' } });
    const err = (await codeOf(client.requestPhoneChange(JWT, PHONE))) as RetryableError;
    expect(err.retryAfterSeconds).toBeGreaterThan(0);
  });

  it.each([500, 502, 503])('HTTP %i without a code is SMS_UNAVAILABLE', async (status) => {
    const { client } = stub({ status, json: {} });
    expect((await codeOf(client.challengePhoneFactor(JWT, 'f'))).code).toBe('SMS_UNAVAILABLE');
  });

  it('a network failure is SMS_UNAVAILABLE', async () => {
    const { client } = stub(new TypeError('fetch failed'));
    expect((await codeOf(client.requestPhoneChange(JWT, PHONE))).code).toBe('SMS_UNAVAILABLE');
  });

  it('a non-JSON error body is still mapped by status', async () => {
    const fakeFetch = (async () => new Response('not json at all', { status: 502 })) as typeof fetch;
    const client = new GoTrueVerifyClient({ supabaseUrl: URL_BASE, publishableKey: KEY, fetch: fakeFetch });
    expect((await codeOf(client.requestPhoneChange(JWT, PHONE))).code).toBe('SMS_UNAVAILABLE');
  });
});

describe('FakeVerifyClient', () => {
  it('accepts 123456, rejects other codes, and records its calls', async () => {
    const fake = new FakeVerifyClient();
    await fake.requestPhoneChange(JWT, PHONE);
    const tokens = await fake.verifyPhoneChange(JWT, PHONE, '123456');
    expect(tokens.access_token).toBeTruthy();
    expect((await codeOf(fake.verifyPhoneChange(JWT, PHONE, '000000'))).code).toBe('CHALLENGE_INVALID');
    expect(fake.calls.map((c) => c.method)).toEqual(['requestPhoneChange', 'verifyPhoneChange', 'verifyPhoneChange']);
  });

  it('failNext fails exactly one following call with the given code', async () => {
    const fake = new FakeVerifyClient();
    fake.failNext('SMS_UNAVAILABLE');
    expect((await codeOf(fake.requestPhoneChange(JWT, PHONE))).code).toBe('SMS_UNAVAILABLE');
    await expect(fake.requestPhoneChange(JWT, PHONE)).resolves.toBeUndefined();
  });

  it('failNext with a wait gives a RetryableError', async () => {
    const fake = new FakeVerifyClient();
    fake.failNext('RATE_LIMITED', 30);
    const err = await codeOf(fake.requestPhoneChange(JWT, PHONE));
    expect((err as RetryableError).retryAfterSeconds).toBe(30);
  });

  it('the factor flow checks the same code and hands back a factor and a challenge', async () => {
    const fake = new FakeVerifyClient();
    const { factorId } = await fake.ensurePhoneFactor(JWT, PHONE);
    const { providerChallengeId, expiresAt } = await fake.challengePhoneFactor(JWT, factorId);
    expect(new Date(expiresAt).getTime()).toBeGreaterThan(Date.now());
    expect((await codeOf(fake.verifyPhoneFactor(JWT, factorId, providerChallengeId, '111111'))).code).toBe(
      'CHALLENGE_INVALID',
    );
    expect((await fake.verifyPhoneFactor(JWT, factorId, providerChallengeId, '123456')).refresh_token).toBeTruthy();
  });
});

describe('DisabledVerifyClient', () => {
  it('every method throws SMS_UNAVAILABLE', async () => {
    const c: SupabaseVerifyClient = new DisabledVerifyClient();
    for (const call of [
      () => c.requestPhoneChange(JWT, PHONE),
      () => c.verifyPhoneChange(JWT, PHONE, '123456'),
      () => c.ensurePhoneFactor(JWT, PHONE),
      () => c.challengePhoneFactor(JWT, 'f'),
      () => c.verifyPhoneFactor(JWT, 'f', 'c', '123456'),
    ]) {
      expect((await codeOf(call())).code).toBe('SMS_UNAVAILABLE');
    }
  });
});
