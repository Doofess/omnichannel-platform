import { describe, expect, it } from 'vitest';
import { ApiNetworkError, ApiProblem, createApiClient, newIdempotencyKey } from '../src/index.js';

interface Recorded {
  url: string;
  init: RequestInit;
}

const headers = (r: Recorded) => new Headers(r.init.headers);
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function setup(respond: () => Response | Promise<Response>, token: string | null = 'tok') {
  const calls: Recorded[] = [];
  const fetchStub = (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), init });
    return respond();
  }) as unknown as typeof fetch;
  const client = createApiClient({ baseUrl: 'http://x:1', getAccessToken: async () => token, fetch: fetchStub });
  return { client, calls };
}

const prefs = { language: 'he', version: 1, updated_at: '2026-10-22T00:00:00Z' };
const okPrefs = { data: prefs, request_id: 'r1' };

describe('api client', () => {
  it('targets /api/v1 with a bearer token', async () => {
    const { client, calls } = setup(() => json(okPrefs));
    await client.patchPreferences({ language: 'he', expected_version: 1 });
    expect(calls[0]!.url).toBe('http://x:1/api/v1/me/preferences');
    expect(headers(calls[0]!).get('authorization')).toBe('Bearer tok');
  });

  it('sends no Authorization header for a null token', async () => {
    const { client, calls } = setup(() => json({ data: {}, request_id: 'r' }), null);
    await client.authConfiguration().catch(() => undefined);
    expect(headers(calls[0]!).get('authorization')).toBeNull();
  });

  it('sends a generated or the given idempotency key', async () => {
    const { client, calls } = setup(() => json(okPrefs));
    await client.patchPreferences({ language: 'he', expected_version: 1 });
    expect(headers(calls[0]!).get('idempotency-key')).toMatch(/^[\x21-\x7e]{16,128}$/);
    await client.patchPreferences({ language: 'he', expected_version: 1 }, { idempotencyKey: 'k'.repeat(20) });
    expect(headers(calls[1]!).get('idempotency-key')).toBe('k'.repeat(20));
  });

  it('newIdempotencyKey is 32 lowercase hex chars', () => {
    expect(newIdempotencyKey()).toMatch(/^[0-9a-f]{32}$/);
  });

  it('sends X-Acting-Role on branch routes', async () => {
    const { client, calls } = setup(() =>
      json({ data: [], page: { next_cursor: null, has_more: false, as_of: 'a' }, request_id: 'r' }),
    );
    await client.notifications('b1', 'member');
    expect(calls[0]!.url).toBe('http://x:1/api/v1/branches/b1/me/notifications');
    expect(headers(calls[0]!).get('x-acting-role')).toBe('member');
  });

  it('maps a 429 problem to ApiProblem', async () => {
    const { client } = setup(() =>
      json(
        { type: 't', title: 'T', status: 429, code: 'RATE_LIMITED', detail: 'd', request_id: 'r', retry_after_seconds: 30 },
        429,
      ),
    );
    const e = await client.me().catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ApiProblem);
    expect((e as ApiProblem).code).toBe('RATE_LIMITED');
    expect((e as ApiProblem).retryAfterSeconds).toBe(30);
  });

  it('rejects a 200 body that fails its schema, naming the route but not the body', async () => {
    const { client } = setup(() => json({ data: { secret_value: 'SECRET' }, request_id: 'r' }));
    const e = (await client.me().catch((x: unknown) => x)) as Error;
    expect(e).toBeInstanceOf(Error);
    expect(e.message).toContain('/api/v1/me');
    expect(e.message).not.toContain('SECRET');
  });

  it('maps a thrown TypeError to ApiNetworkError', async () => {
    const { client } = setup(() => {
      throw new TypeError('Network request failed');
    });
    await expect(client.me()).rejects.toBeInstanceOf(ApiNetworkError);
  });

  it('maps a non-JSON 502 to TEMPORARILY_UNAVAILABLE', async () => {
    const { client } = setup(() => new Response('<html>bad gateway</html>', { status: 502 }));
    const e = (await client.me().catch((x: unknown) => x)) as ApiProblem;
    expect(e).toBeInstanceOf(ApiProblem);
    expect(e.status).toBe(502);
    expect(e.code).toBe('TEMPORARILY_UNAVAILABLE');
  });

  it('keeps sms codes out of error messages', async () => {
    const { client } = setup(() => new Response('nope', { status: 500 }));
    const e = (await client.verifyPhoneChallenge('c1', { code: '123456' }).catch((x: unknown) => x)) as Error;
    expect(e.message).not.toContain('123456');
  });
});
