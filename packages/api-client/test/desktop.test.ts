import { describe, expect, it } from 'vitest';
import { PinChangeBody } from '@omni/api-contract';
import { ApiProblem, createApiClient } from '../src/index.js';

interface Recorded {
  url: string;
  init: RequestInit;
}

const headers = (r: Recorded) => new Headers(r.init.headers);
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const ID = '11111111-1111-4111-8111-111111111111';

function setup(respond: () => Response | Promise<Response>) {
  const calls: Recorded[] = [];
  const fetchStub = (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), init });
    return respond();
  }) as unknown as typeof fetch;
  // getAccessToken always has a token: the public methods must still send none.
  const client = createApiClient({ baseUrl: 'http://x:1', getAccessToken: async () => 'session-token', fetch: fetchStub });
  return { client, calls };
}

describe('desktop sign-in client methods', () => {
  it('the public methods send no authorization header even when a session token exists', async () => {
    const quick = setup(() => json({ data: { challenge_id: ID, resend_after: '2026-10-28T10:00:00.000Z' }, request_id: 'r' }, 201));
    await quick.client.desktopQuickStart('dev-token', 'he');
    const session = setup(() =>
      json({
        data: { access_token: 'a', refresh_token: 'r', expires_at: 1, device_token: 'd', device_expires_at: '2026-11-27T10:00:00.000Z' },
        request_id: 'r',
      }),
    );
    await session.client.desktopQuickSession('dev-token', ID, '123456');
    const revoke = setup(() => json({ data: { revoked: true }, request_id: 'r' }));
    await revoke.client.desktopRevokeDevice('dev-token');
    for (const { calls } of [quick, session, revoke]) {
      expect(headers(calls[0]!).get('authorization')).toBeNull();
      expect(headers(calls[0]!).get('x-acting-role')).toBeNull();
      expect(headers(calls[0]!).get('idempotency-key')).toBeNull();
      expect(calls[0]!.init.method).toBe('POST');
    }
    expect(quick.calls[0]!.url).toBe('http://x:1/api/v1/auth/desktop/quick-challenges');
    expect(JSON.parse(String(quick.calls[0]!.init.body))).toEqual({ device_token: 'dev-token', locale: 'he' });
    expect(session.calls[0]!.url).toBe('http://x:1/api/v1/auth/desktop/quick-sessions');
    expect(JSON.parse(String(session.calls[0]!.init.body))).toEqual({ device_token: 'dev-token', challenge_id: ID, code: '123456' });
    expect(revoke.calls[0]!.url).toBe('http://x:1/api/v1/auth/desktop/devices/revoke');
  });

  it('the session methods send the bearer token; code start and verify carry an idempotency key, the device issue does not', async () => {
    const start = setup(() => json({ data: { challenge_id: ID, resend_after: '2026-10-28T10:00:00.000Z' }, request_id: 'r' }, 201));
    await start.client.desktopStartCode('en');
    const verify = setup(() => json({ data: { verified: true }, request_id: 'r' }));
    await verify.client.desktopVerifyCode(ID, '123456');
    const device = setup(() => json({ data: { device_token: 'd', expires_at: '2026-11-27T10:00:00.000Z' }, request_id: 'r' }, 201));
    await device.client.desktopIssueDevice(ID);
    for (const { calls } of [start, verify, device]) expect(headers(calls[0]!).get('authorization')).toBe('Bearer session-token');
    expect(headers(start.calls[0]!).get('idempotency-key')).toMatch(/^[\x21-\x7e]{16,128}$/);
    expect(headers(verify.calls[0]!).get('idempotency-key')).toMatch(/^[\x21-\x7e]{16,128}$/);
    expect(headers(device.calls[0]!).get('idempotency-key')).toBeNull();
    expect(JSON.parse(String(start.calls[0]!.init.body))).toEqual({ locale: 'en' });
    expect(verify.calls[0]!.url).toBe(`http://x:1/api/v1/auth/desktop/sign-in-challenges/${ID}/verify`);
    expect(JSON.parse(String(verify.calls[0]!.init.body))).toEqual({ code: '123456' });
    expect(JSON.parse(String(device.calls[0]!.init.body))).toEqual({ install_id: ID });
  });

  it('desktopPinSession posts to /api/v1/auth/desktop/pin-sessions without Authorization', async () => {
    const { client, calls } = setup(() =>
      json({
        data: { access_token: 'a', refresh_token: 'r', expires_at: 1, device_token: 'd2', device_expires_at: '2026-11-27T10:00:00.000Z' },
        request_id: 'r',
      }),
    );
    const out = await client.desktopPinSession('dev-token', '4821');
    expect(out.device_token).toBe('d2');
    expect(calls[0]!.url).toBe('http://x:1/api/v1/auth/desktop/pin-sessions');
    expect(calls[0]!.init.method).toBe('POST');
    expect(headers(calls[0]!).get('authorization')).toBeNull();
    expect(headers(calls[0]!).get('idempotency-key')).toBeNull();
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ device_token: 'dev-token', pin: '4821' });
  });

  it('desktopSetPin puts to /api/v1/auth/desktop/pin with the bearer token', async () => {
    const { client, calls } = setup(() => new Response(null, { status: 204 }));
    await client.desktopSetPin('4821');
    expect(calls[0]!.url).toBe('http://x:1/api/v1/auth/desktop/pin');
    expect(calls[0]!.init.method).toBe('PUT');
    expect(headers(calls[0]!).get('authorization')).toBe('Bearer session-token');
    expect(headers(calls[0]!).get('idempotency-key')).toMatch(/^[\x21-\x7e]{16,128}$/);
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ pin: '4821' });
  });

  it('desktop_change_pin_posts_both_pins_with_a_key_and_a_token', async () => {
    const { client, calls } = setup(() => new Response(null, { status: 204 }));
    await client.desktopChangePin('8642', '9731');
    expect(calls[0]!.init.method).toBe('POST');
    expect(calls[0]!.url).toBe('http://x:1/api/v1/auth/desktop/pin/change');
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ current_pin: '8642', pin: '9731' });
    expect(headers(calls[0]!).get('idempotency-key')).toMatch(/^[\x21-\x7e]{16,128}$/);
    expect(headers(calls[0]!).get('authorization')).toBe('Bearer session-token');
  });

  it('a_pin_problem_carries_the_tries_left', async () => {
    const { client } = setup(() =>
      json({ type: 'about:blank', title: 'x', status: 401, code: 'PIN_INVALID', detail: 'Wrong PIN.', request_id: 'r', attempts_left: 3 }, 401),
    );
    const err = await client.desktopPinSession('dev-token', '8642').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiProblem);
    expect((err as ApiProblem).code).toBe('PIN_INVALID');
    expect((err as ApiProblem).attemptsLeft).toBe(3);
  });

  it('a_problem_without_tries_left_has_none', async () => {
    for (const extra of [{}, { attempts_left: '3' }]) {
      const { client } = setup(() =>
        json({ type: 'about:blank', title: 'x', status: 401, code: 'PIN_INVALID', detail: 'Wrong PIN.', request_id: 'r', ...extra }, 401),
      );
      const err = await client.desktopPinSession('dev-token', '8642').catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ApiProblem);
      expect((err as ApiProblem).attemptsLeft).toBeUndefined();
    }
  });

  it('pin_change_body_is_strict_and_four_digits', () => {
    expect(PinChangeBody.safeParse({ current_pin: '8642', pin: '9731' }).success).toBe(true);
    expect(PinChangeBody.safeParse({ current_pin: '864', pin: '9731' }).success).toBe(false);
    expect(PinChangeBody.safeParse({ current_pin: '8642', pin: '97a1' }).success).toBe(false);
    expect(PinChangeBody.safeParse({ current_pin: '8642', pin: '9731', extra: 1 }).success).toBe(false);
  });

  it('a DESKTOP_DEVICE_UNKNOWN problem reaches the caller as an ApiProblem with that code', async () => {
    const { client } = setup(() =>
      json({ type: 'about:blank', title: 'x', status: 401, code: 'DESKTOP_DEVICE_UNKNOWN', detail: 'Request failed.', request_id: 'r' }, 401),
    );
    const err = await client.desktopQuickStart('dev-token', 'he').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiProblem);
    expect((err as ApiProblem).code).toBe('DESKTOP_DEVICE_UNKNOWN');
    expect((err as ApiProblem).status).toBe(401);
  });
});
