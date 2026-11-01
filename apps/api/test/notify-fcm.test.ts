import { createVerify, generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { FcmPushTransport, parseFcmEnv } from '../src/notify/fcm.js';
import type { PushMessage, PushReceipt, PushTicket, PushTransport } from '../src/notify/expo.js';
import { RoutingPushTransport } from '../src/notify/router.js';

// FCM HTTP v1 transport against a fake fetch. The RSA key is generated here and never leaves the test.
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const PRIVATE_PEM = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const SECRET_TOKEN = 'fcm-device-token-SECRET-1234567890';
const msg = (over: Partial<PushMessage> = {}): PushMessage => ({
  to: SECRET_TOKEN,
  transport: 'fcm',
  title: 'Title',
  body: 'Body',
  data: { notification_id: 'n1', target_kind: 'appointment', target_id: 't1', branch_id: 'b1' },
  ...over,
});

type Call = { url: string; init: RequestInit };
type Reply = { status: number; json: unknown } | Error;
function fakeFetch(reply: (call: Call) => Reply): { fetchFn: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
    const call = { url: String(url), init: init ?? {} };
    calls.push(call);
    const r = reply(call);
    if (r instanceof Error) throw r;
    return new Response(JSON.stringify(r.json), { status: r.status, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  return { fetchFn, calls };
}
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const sendUrl = 'https://fcm.googleapis.com/v1/projects/proj-1/messages:send';
const oauthOk = { status: 200, json: { access_token: 'ya29.test-access', expires_in: 3600, token_type: 'Bearer' } };
function standard(send: (c: Call) => Reply = () => ({ status: 200, json: { name: 'projects/proj-1/messages/abc' } })) {
  return fakeFetch((c) => (c.url === TOKEN_URL ? oauthOk : send(c)));
}
const opts = (over: Record<string, unknown> = {}) => ({
  projectId: 'proj-1',
  serviceAccount: { client_email: 'svc@proj-1.iam.gserviceaccount.com', private_key: PRIVATE_PEM },
  ...over,
});
const b64u = (s: string): Buffer => Buffer.from(s, 'base64url');

describe('FcmPushTransport', () => {
  it('exchanges a signed service-account JWT for an access token once and reuses it until it nears expiry', async () => {
    let now = 1_800_000_000_000;
    const f = standard();
    const t = new FcmPushTransport(f.fetchFn, opts({ now: () => now }));
    await t.send([msg()]);
    const tokenCalls = () => f.calls.filter((c) => c.url === TOKEN_URL);
    expect(tokenCalls()).toHaveLength(1);
    const form = new URLSearchParams(String(tokenCalls()[0]!.init.body));
    expect(form.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
    const [h, p, s] = form.get('assertion')!.split('.');
    expect(JSON.parse(b64u(h!).toString())).toEqual({ alg: 'RS256', typ: 'JWT' });
    expect(JSON.parse(b64u(p!).toString())).toEqual({
      iss: 'svc@proj-1.iam.gserviceaccount.com',
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: TOKEN_URL,
      iat: 1_800_000_000,
      exp: 1_800_003_600,
    });
    const ok = createVerify('RSA-SHA256').update(`${h}.${p}`).verify(publicKey, b64u(s!));
    expect(ok).toBe(true);
    expect((f.calls.at(-1)!.init.headers as Record<string, string>)['Authorization']).toBe('Bearer ya29.test-access');

    now += 30 * 60_000;
    await t.send([msg()]);
    expect(tokenCalls()).toHaveLength(1);
    now += 29 * 60_000; // 59 minutes after the first exchange: inside the 60 s refresh margin
    await t.send([msg()]);
    expect(tokenCalls()).toHaveLength(2);
  });

  it('posts one data-only message per token with HIGH priority and a one-day ttl', async () => {
    const f = standard();
    const t = new FcmPushTransport(f.fetchFn, opts());
    const tickets = await t.send([msg(), msg({ to: 'second-token' })]);
    expect(tickets).toEqual([
      { status: 'ok', id: 'projects/proj-1/messages/abc' },
      { status: 'ok', id: 'projects/proj-1/messages/abc' },
    ]);
    const sends = f.calls.filter((c) => c.url === sendUrl);
    expect(sends).toHaveLength(2);
    const body = JSON.parse(String(sends[0]!.init.body)) as { message: Record<string, unknown> };
    expect(body.message['token']).toBe(SECRET_TOKEN);
    expect(body.message['data']).toEqual({
      notification_id: 'n1', target_kind: 'appointment', target_id: 't1', branch_id: 'b1', title: 'Title', body: 'Body',
    });
    expect(body.message).not.toHaveProperty('notification');
    expect(body.message['android']).toEqual({ priority: 'HIGH', ttl: '86400s' });
    expect((JSON.parse(String(sends[1]!.init.body)) as { message: { token: string } }).message.token).toBe('second-token');
  });

  it('maps a 404 UNREGISTERED to DeviceNotRegistered and a 403 SENDER_ID_MISMATCH too', async () => {
    const err = (status: number, code: string, st: string) => ({
      status,
      json: { error: { code: status, message: 'x', status: st, details: [{ '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError', errorCode: code }] } },
    });
    const a = standard(() => err(404, 'UNREGISTERED', 'NOT_FOUND'));
    expect(await new FcmPushTransport(a.fetchFn, opts()).send([msg()])).toEqual([{ status: 'error', code: 'DeviceNotRegistered' }]);
    const b = standard(() => err(403, 'SENDER_ID_MISMATCH', 'PERMISSION_DENIED'));
    expect(await new FcmPushTransport(b.fetchFn, opts()).send([msg()])).toEqual([{ status: 'error', code: 'DeviceNotRegistered' }]);
    // a 404 without the UNREGISTERED detail is not a dead token
    const c = standard(() => ({ status: 404, json: { error: { code: 404, status: 'NOT_FOUND' } } }));
    expect(await new FcmPushTransport(c.fetchFn, opts()).send([msg()])).toEqual([{ status: 'error', code: 'NOT_FOUND' }]);
  });

  it('maps a 429 QUOTA_EXCEEDED to a retryable code and keeps the token out of the error', async () => {
    const f = standard(() => ({
      status: 429,
      json: { error: { code: 429, message: `quota for ${SECRET_TOKEN}`, status: 'RESOURCE_EXHAUSTED' } },
    }));
    const [ticket] = await new FcmPushTransport(f.fetchFn, opts()).send([msg()]);
    expect(ticket).toEqual({ status: 'error', code: 'RESOURCE_EXHAUSTED' });
    expect(JSON.stringify(ticket)).not.toContain(SECRET_TOKEN);
    const g = standard(() => ({ status: 503, json: 'not an error object' }));
    expect(await new FcmPushTransport(g.fetchFn, opts()).send([msg()])).toEqual([{ status: 'error', code: 'fcm_503' }]);
  });

  it('aborts a request that does not answer within the timeout', async () => {
    const hang = (async (_u: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_res, rej) => init?.signal?.addEventListener('abort', () => rej(init.signal!.reason)))) as typeof fetch;
    const t = new FcmPushTransport(hang, opts({ timeoutMs: 20 }));
    await expect(t.send([msg()])).rejects.toBeDefined();
  });

  it('receipts returns an empty map', async () => {
    const f = standard();
    expect(await new FcmPushTransport(f.fetchFn, opts()).receipts(['a', 'b'])).toEqual({});
    expect(f.calls).toHaveLength(0);
  });
});

describe('parseFcmEnv', () => {
  const json = JSON.stringify({ client_email: 'a@b', private_key: 'k' });
  it('returns null when both are empty, throws when only one is set, parses when both are', () => {
    expect(parseFcmEnv({})).toBeNull();
    expect(parseFcmEnv({ FCM_PROJECT_ID: '', FCM_SERVICE_ACCOUNT_JSON_B64: '' })).toBeNull();
    expect(() => parseFcmEnv({ FCM_PROJECT_ID: 'p' })).toThrow();
    expect(() => parseFcmEnv({ FCM_SERVICE_ACCOUNT_JSON_B64: Buffer.from(json).toString('base64') })).toThrow();
    expect(parseFcmEnv({ FCM_PROJECT_ID: 'p', FCM_SERVICE_ACCOUNT_JSON_B64: Buffer.from(json).toString('base64') })).toEqual({
      projectId: 'p',
      serviceAccount: { client_email: 'a@b', private_key: 'k' },
    });
    expect(() => parseFcmEnv({ FCM_PROJECT_ID: 'p', FCM_SERVICE_ACCOUNT_JSON_B64: 'bm90IGpzb24=' })).toThrow();
  });
});

class Recording implements PushTransport {
  sent: PushMessage[][] = [];
  receiptCalls: string[][] = [];
  constructor(private readonly prefix: string) {}
  async send(msgs: PushMessage[]): Promise<PushTicket[]> {
    this.sent.push(msgs);
    return msgs.map((m) => ({ status: 'ok', id: `${this.prefix}:${m.to}` }));
  }
  async receipts(ids: string[]): Promise<Record<string, PushReceipt>> {
    this.receiptCalls.push(ids);
    return { [ids[0] ?? 'none']: { status: 'ok' } };
  }
}

describe('RoutingPushTransport', () => {
  it('routes expo and fcm messages to their transports and returns tickets in input order', async () => {
    const expo = new Recording('expo');
    const fcm = new Recording('fcm');
    const r = new RoutingPushTransport({ expo, fcm });
    const tickets = await r.send([
      msg({ to: 'a', transport: 'expo' }), msg({ to: 'b', transport: 'fcm' }), msg({ to: 'c', transport: 'expo' }), msg({ to: 'd', transport: 'fcm' }),
    ]);
    expect(tickets).toEqual([
      { status: 'ok', id: 'expo:a' }, { status: 'ok', id: 'fcm:b' }, { status: 'ok', id: 'expo:c' }, { status: 'ok', id: 'fcm:d' },
    ]);
    expect(expo.sent.map((m) => m.map((x) => x.to))).toEqual([['a', 'c']]);
    expect(fcm.sent.map((m) => m.map((x) => x.to))).toEqual([['b', 'd']]);
  });

  it('an fcm message with no fcm transport gets transport_unconfigured', async () => {
    const expo = new Recording('expo');
    const r = new RoutingPushTransport({ expo });
    expect(await r.send([msg({ to: 'a', transport: 'expo' }), msg({ to: 'b', transport: 'fcm' })])).toEqual([
      { status: 'ok', id: 'expo:a' }, { status: 'error', code: 'transport_unconfigured' },
    ]);
  });

  it('receipts go to expo only', async () => {
    const expo = new Recording('expo');
    const fcm = new Recording('fcm');
    const r = new RoutingPushTransport({ expo, fcm });
    expect(await r.receipts(['x'])).toEqual({ x: { status: 'ok' } });
    expect(expo.receiptCalls).toEqual([['x']]);
    expect(fcm.receiptCalls).toEqual([]);
  });
});
