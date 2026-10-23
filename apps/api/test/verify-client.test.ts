import { DomainError } from '@omni/booking-domain';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RetryableError } from '../src/http/problem.js';
import {
  DevVerifyClient,
  DisabledVerifyClient,
  FakeVerifyClient,
  TwilioVerifyClient,
} from '../src/sms/verify-client.js';

const SERVICE = 'VAtestservice';
const SID = 'ACtestsid';
const TOKEN = 'test-auth-token';
const PHONE = '+972500001234';
const BASE = `https://verify.twilio.com/v2/Services/${SERVICE}`;

interface Seen {
  url: string;
  method: string;
  headers: Record<string, string>;
  form: Record<string, string>;
}
type Reply = { status?: number; json?: unknown; text?: string; headers?: Record<string, string> } | Error;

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
      form: Object.fromEntries(new URLSearchParams(typeof init?.body === 'string' ? init.body : '')),
    });
    const reply = queue.shift();
    if (reply === undefined) throw new Error('unexpected request');
    if (reply instanceof Error) throw reply;
    const body = reply.text ?? (reply.json === undefined ? null : JSON.stringify(reply.json));
    return new Response(body, {
      status: reply.status ?? 200,
      headers: { 'content-type': 'application/json', ...reply.headers },
    });
  }) as typeof fetch;
  const client = new TwilioVerifyClient({ accountSid: SID, authToken: TOKEN, serviceSid: SERVICE, fetch: fakeFetch });
  return { client, seen };
}

async function errorOf(p: Promise<unknown>): Promise<DomainError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(DomainError);
    return e as DomainError;
  }
  throw new Error('expected a DomainError');
}

const BASIC = `Basic ${Buffer.from(`${SID}:${TOKEN}`).toString('base64')}`;

describe('TwilioVerifyClient requests', () => {
  it("start sends To, Channel=sms and Locale form fields to the service's Verifications URL with Basic auth", async () => {
    const { client, seen } = stub({ status: 201, json: { sid: 'VE123', status: 'pending' } });
    expect(await client.start(PHONE, 'he')).toEqual({ providerChallengeId: 'VE123' });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      url: `${BASE}/Verifications`,
      method: 'POST',
      form: { To: PHONE, Channel: 'sms', Locale: 'he' },
    });
    expect(seen[0]?.headers['authorization']).toBe(BASIC);
    expect(seen[0]?.headers['content-type']).toMatch(/application\/x-www-form-urlencoded/);
  });

  it('start passes the english locale', async () => {
    const { client, seen } = stub({ status: 201, json: { sid: 'VE1' } });
    await client.start(PHONE, 'en');
    expect(seen[0]?.form['Locale']).toBe('en');
  });

  it('start without a string sid in a 2xx answer is SMS_UNAVAILABLE', async () => {
    const { client } = stub({ status: 201, json: { status: 'pending' } });
    expect((await errorOf(client.start(PHONE, 'he'))).code).toBe('SMS_UNAVAILABLE');
  });

  it('check sends To and Code to VerificationCheck and resolves only on status approved', async () => {
    const { client, seen } = stub({ json: { sid: 'VE1', status: 'approved' } });
    await expect(client.check(PHONE, '123456')).resolves.toBeUndefined();
    expect(seen[0]).toMatchObject({
      url: `${BASE}/VerificationCheck`,
      method: 'POST',
      form: { To: PHONE, Code: '123456' },
    });
    expect(seen[0]?.headers['authorization']).toBe(BASIC);
  });

  it('check maps status pending to CHALLENGE_INVALID', async () => {
    const { client } = stub({ json: { status: 'pending' } });
    expect((await errorOf(client.check(PHONE, '000000'))).code).toBe('CHALLENGE_INVALID');
  });

  it('check with a 200 that is not JSON is SMS_UNAVAILABLE', async () => {
    const { client } = stub({ text: 'not json' });
    expect((await errorOf(client.check(PHONE, '123456'))).code).toBe('SMS_UNAVAILABLE');
  });
});

describe('TwilioVerifyClient error mapping', () => {
  it('check 404 is CHALLENGE_EXPIRED', async () => {
    const { client } = stub({ status: 404, json: { code: 20404, message: 'secret-detail' } });
    expect((await errorOf(client.check(PHONE, '123456'))).code).toBe('CHALLENGE_EXPIRED');
  });

  it('check code 20404 is CHALLENGE_EXPIRED whatever the status', async () => {
    const { client } = stub({ status: 400, json: { code: 20404 } });
    expect((await errorOf(client.check(PHONE, '123456'))).code).toBe('CHALLENGE_EXPIRED');
  });

  it('check code 60202 (max check attempts, HTTP 429) is CHALLENGE_EXPIRED, not RATE_LIMITED', async () => {
    const { client } = stub({ status: 429, json: { code: 60202, message: 'secret-detail' } });
    expect((await errorOf(client.check(PHONE, '123456'))).code).toBe('CHALLENGE_EXPIRED');
  });

  it('check 429 without a code is RATE_LIMITED and carries Retry-After', async () => {
    const { client } = stub({ status: 429, headers: { 'retry-after': '42' }, json: {} });
    const err = await errorOf(client.check(PHONE, '123456'));
    expect(err.code).toBe('RATE_LIMITED');
    expect(err).toBeInstanceOf(RetryableError);
    expect((err as RetryableError).retryAfterSeconds).toBe(42);
  });

  it('check 429 without Retry-After waits 60 seconds', async () => {
    const { client } = stub({ status: 429, json: {} });
    expect(((await errorOf(client.check(PHONE, '123456'))) as RetryableError).retryAfterSeconds).toBe(60);
  });

  it('start code 60203 (max send attempts) is RATE_LIMITED', async () => {
    const { client } = stub({ status: 429, json: { code: 60203, message: 'secret-detail' } });
    const err = await errorOf(client.start(PHONE, 'he'));
    expect(err.code).toBe('RATE_LIMITED');
    expect(err).toBeInstanceOf(RetryableError);
    expect((err as RetryableError).retryAfterSeconds).toBe(600);
  });

  it('start 429 uses Retry-After', async () => {
    const { client } = stub({ status: 429, headers: { 'retry-after': '30' }, json: {} });
    expect(((await errorOf(client.start(PHONE, 'he'))) as RetryableError).retryAfterSeconds).toBe(30);
  });

  it.each([
    ['60200 invalid parameter', 400, { code: 60200 }],
    ['60410 fraud block', 403, { code: 60410 }],
    ['60605 geo block', 403, { code: 60605 }],
    ['401 bad credentials', 401, { code: 20003 }],
    ['500', 500, {}],
    ['503', 503, {}],
  ])('start %s is SMS_UNAVAILABLE', async (_name, status, json) => {
    const { client } = stub({ status, json });
    expect((await errorOf(client.start(PHONE, 'he'))).code).toBe('SMS_UNAVAILABLE');
  });

  it.each([
    ['401 bad credentials', 401, { code: 20003 }],
    ['400 invalid parameter', 400, { code: 60200 }],
    ['500', 500, {}],
  ])('check %s is SMS_UNAVAILABLE', async (_name, status, json) => {
    const { client } = stub({ status, json });
    expect((await errorOf(client.check(PHONE, '123456'))).code).toBe('SMS_UNAVAILABLE');
  });

  it('a non-JSON error body is still mapped by status', async () => {
    const { client } = stub({ status: 502, text: 'bad gateway' });
    expect((await errorOf(client.start(PHONE, 'he'))).code).toBe('SMS_UNAVAILABLE');
  });

  it('a network error or timeout is SMS_UNAVAILABLE (start and check)', async () => {
    const timeout = new DOMException('The operation timed out', 'TimeoutError');
    const { client } = stub(new TypeError('fetch failed'), timeout, new TypeError('fetch failed'), timeout);
    expect((await errorOf(client.start(PHONE, 'he'))).code).toBe('SMS_UNAVAILABLE');
    expect((await errorOf(client.start(PHONE, 'he'))).code).toBe('SMS_UNAVAILABLE');
    expect((await errorOf(client.check(PHONE, '123456'))).code).toBe('SMS_UNAVAILABLE');
    expect((await errorOf(client.check(PHONE, '123456'))).code).toBe('SMS_UNAVAILABLE');
  });

  it('provider text never appears in the thrown error message', async () => {
    const body = { code: 60410, message: 'secret-detail', more_info: 'secret-detail' };
    const { client } = stub({ status: 403, json: body }, { status: 404, json: body }, { status: 429, json: body });
    for (const p of [client.start(PHONE, 'he'), client.check(PHONE, '123456'), client.start(PHONE, 'he')]) {
      const err = await errorOf(p);
      expect(err.message).not.toContain('secret-detail');
    }
  });
});

describe('FakeVerifyClient', () => {
  it('approves 123456 after a start, rejects other codes with CHALLENGE_INVALID, and records calls', async () => {
    const fake = new FakeVerifyClient();
    const sent = await fake.start(PHONE, 'he');
    expect(sent.providerChallengeId).toMatch(/\S/);
    expect((await errorOf(fake.check(PHONE, '000000'))).code).toBe('CHALLENGE_INVALID');
    await expect(fake.check(PHONE, FakeVerifyClient.CODE)).resolves.toBeUndefined();
    expect(fake.calls.map((c) => c.method)).toEqual(['start', 'check', 'check']);
    expect(fake.calls[0]?.args).toEqual([PHONE, 'he']);
    expect(fake.calls[2]?.args).toEqual([PHONE, '123456']);
  });

  it('a check for a number with no pending start is CHALLENGE_EXPIRED, and the call is recorded', async () => {
    const fake = new FakeVerifyClient();
    expect((await errorOf(fake.check(PHONE, '123456'))).code).toBe('CHALLENGE_EXPIRED');
    expect((await errorOf(fake.check(PHONE, '000000'))).code).toBe('CHALLENGE_EXPIRED');
    expect(fake.calls).toHaveLength(2);
  });

  it('an approved check consumes the verification; a wrong code does not', async () => {
    const fake = new FakeVerifyClient();
    await fake.start(PHONE, 'he');
    await errorOf(fake.check(PHONE, '000000'));
    await fake.check(PHONE, '123456');
    expect((await errorOf(fake.check(PHONE, '123456'))).code).toBe('CHALLENGE_EXPIRED');
  });

  it('tracks numbers separately', async () => {
    const fake = new FakeVerifyClient();
    await fake.start(PHONE, 'he');
    expect((await errorOf(fake.check('+972500009999', '123456'))).code).toBe('CHALLENGE_EXPIRED');
    await expect(fake.check(PHONE, '123456')).resolves.toBeUndefined();
  });

  it('failNext fails exactly the next call, then works again', async () => {
    const fake = new FakeVerifyClient();
    fake.failNext('SMS_UNAVAILABLE');
    expect((await errorOf(fake.start(PHONE, 'he'))).code).toBe('SMS_UNAVAILABLE');
    await fake.start(PHONE, 'he');
    await expect(fake.check(PHONE, '123456')).resolves.toBeUndefined();
  });

  it('a failed start does not register the number', async () => {
    const fake = new FakeVerifyClient();
    fake.failNext('SMS_UNAVAILABLE');
    await errorOf(fake.start(PHONE, 'he'));
    expect((await errorOf(fake.check(PHONE, '123456'))).code).toBe('CHALLENGE_EXPIRED');
  });

  it('a failed check keeps the pending verification (the provider may or may not have approved)', async () => {
    const fake = new FakeVerifyClient();
    await fake.start(PHONE, 'he');
    fake.failNext('SMS_UNAVAILABLE');
    await errorOf(fake.check(PHONE, '123456'));
    await expect(fake.check(PHONE, '123456')).resolves.toBeUndefined();
  });

  it('reset forgets calls, pending verifications and a queued failure', async () => {
    const fake = new FakeVerifyClient();
    await fake.start(PHONE, 'he');
    fake.failNext('SMS_UNAVAILABLE');
    fake.reset();
    expect(fake.calls).toHaveLength(0);
    expect((await errorOf(fake.check(PHONE, '123456'))).code).toBe('CHALLENGE_EXPIRED'); // no pending, and no leftover failure
  });

  it('failNext with a retry delay throws a RetryableError', async () => {
    const fake = new FakeVerifyClient();
    fake.failNext('RATE_LIMITED', 30);
    const err = await errorOf(fake.start(PHONE, 'he'));
    expect(err).toBeInstanceOf(RetryableError);
    expect((err as RetryableError).retryAfterSeconds).toBe(30);
  });
});

describe('DevVerifyClient', () => {
  afterEach(() => vi.restoreAllMocks());

  it('approves 123456 for a number that had a start, rejects other codes, and refuses a check without a start', async () => {
    const dev = new DevVerifyClient();
    expect((await errorOf(dev.check(PHONE, '123456'))).code).toBe('CHALLENGE_EXPIRED');
    expect((await dev.start(PHONE, 'en')).providerChallengeId).toMatch(/\S/);
    expect((await errorOf(dev.check(PHONE, '000000'))).code).toBe('CHALLENGE_INVALID');
    await expect(dev.check(PHONE, '123456')).resolves.toBeUndefined();
  });

  it('never logs the phone number', async () => {
    const spies = [
      vi.spyOn(console, 'info').mockImplementation(() => {}),
      vi.spyOn(console, 'error').mockImplementation(() => {}),
      vi.spyOn(console, 'log').mockImplementation(() => {}),
      vi.spyOn(console, 'warn').mockImplementation(() => {}),
    ];
    const dev = new DevVerifyClient();
    await dev.start(PHONE, 'he');
    await errorOf(dev.check(PHONE, '000000'));
    await dev.check(PHONE, '123456');
    for (const spy of spies) {
      for (const call of spy.mock.calls) {
        expect(call.map(String).join(' ')).not.toContain(PHONE.slice(1));
      }
    }
  });
});

describe('DisabledVerifyClient', () => {
  it('start and check are SMS_UNAVAILABLE', async () => {
    const d = new DisabledVerifyClient();
    expect((await errorOf(d.start(PHONE, 'he'))).code).toBe('SMS_UNAVAILABLE');
    expect((await errorOf(d.check(PHONE, '123456'))).code).toBe('SMS_UNAVAILABLE');
  });
});
