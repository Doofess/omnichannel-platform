import { createHash, randomUUID } from 'node:crypto';
import { DomainError } from '@omni/booking-domain';
import { mapPgError, RetryableError } from '../src/http/problem.js';
import { sql } from 'drizzle-orm';
import type { Context } from 'hono';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AppEnv } from '../src/app.js';
import { operationsRoutes } from '../src/ops/routes.js';
import { actingRoleMiddleware, authMiddleware } from '../src/auth/actor.js';
import { createDb, type Tx } from '../src/db/client.js';
import { runIdempotent } from '../src/ops/idempotency.js';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  seedBranch,
  seedBranchIn,
  seedStaffActor,
  type Actor,
  type Branch,
} from '../../../tests/integration/db/support/fixtures.js';
import { API_DATABASE_URL, newUser, testApp, tokenFor } from './support/harness.js';

// A test-only counter table: the route bumps a row so a double run is visible.
beforeAll(async () => {
  await owner`create table if not exists public.api_test_counters (k text primary key, n int not null default 0)`;
  await owner`grant select, insert, update on public.api_test_counters to app_api`;
});
afterAll(async () => {
  await owner`drop table if exists public.api_test_counters`;
});

interface Gate {
  entered: Promise<void>;
  markEntered: () => void;
  released: Promise<void>;
  release: () => void;
}
function gate(): Gate {
  let markEntered!: () => void;
  let release!: () => void;
  const entered = new Promise<void>((r) => (markEntered = r));
  const released = new Promise<void>((r) => (release = r));
  return { entered, markEntered, released, release };
}

const gates = new Map<string, Gate>();
const runs = new Map<string, number>();
const fnSawPrepared = new Map<string, unknown>();
const prepareCalls = new Map<string, number>();
const rejectSawPrepared = new Map<string, unknown>();
const SESSION_SECRET = 'sb-session-token-should-never-be-stored';

type Harness = ReturnType<typeof testApp>;
let h: Harness;

interface EchoBody {
  counter: string;
  mode?: 'ok' | 'gate' | 'reject' | 'boom' | 'transient' | 'unavailable' | 'ratelimited' | 'codedown' | 'deadlock';
  /** With mode 'deadlock': how many runs fail with 40P01 before one succeeds. */
  failures?: number;
  retry?: boolean;
  /** Throw the deadlock as the booking routes do, already mapped by mapPgError. */
  wrapped?: boolean;
  prepare?: 'ok' | 'reject' | 'ratelimited';
  gate?: string;
  code?: string;
}

function mountEcho(t: Harness): void {
  const { app, deps } = t;
  const handler = async (c: Context<AppEnv>) => {
    const body = (await c.req.json()) as EchoBody;
    const bump = (tx: Tx) =>
      tx.execute<{ n: number }>(sql`
        insert into public.api_test_counters (k, n) values (${body.counter}, 1)
        on conflict (k) do update set n = api_test_counters.n + 1 returning n`);
    return runIdempotent<unknown, { marker: string }>(
      c,
      'test.echo',
      body,
      async (tx, operationId, prepared) => {
        runs.set(body.counter, (runs.get(body.counter) ?? 0) + 1);
        fnSawPrepared.set(body.counter, prepared);
        if (body.mode === 'reject') throw new DomainError('CHALLENGE_INVALID');
        if (body.mode === 'ratelimited') throw new RetryableError('RATE_LIMITED', 7);
        if (body.mode === 'codedown') throw new DomainError('CODE_UNAVAILABLE');
        if (body.mode === 'unavailable') throw new DomainError('TEMPORARILY_UNAVAILABLE');
        const rows = await bump(tx);
        const value = rows[0]?.n ?? -1;
        if (body.mode === 'boom') throw new Error('boom');
        if (body.mode === 'deadlock' && (runs.get(body.counter) ?? 0) <= (body.failures ?? 1)) {
          const raw = Object.assign(new Error('deadlock detected'), { code: '40P01' });
          throw body.wrapped === true ? mapPgError(raw) : raw;
        }
        if (body.mode === 'gate' && body.gate !== undefined) {
          const g = gates.get(body.gate);
          g?.markEntered();
          await g?.released;
        }
        const out = { status: 200, data: { value, operation_id_seen: operationId } };
        return body.mode === 'transient' ? { ...out, transient: { session_token: SESSION_SECRET } } : out;
      },
      {
        secretFields: ['code'],
        recordCodes: ['CODE_UNAVAILABLE'],
        retryTransientDb: body.retry === true,
        prepare: async (tx) => {
          await tx.execute(sql`
            insert into public.api_test_counters (k, n) values (${'prep:' + body.counter}, 1)
            on conflict (k) do update set n = api_test_counters.n + 1`);
          const calls = (prepareCalls.get(body.counter) ?? 0) + 1;
          prepareCalls.set(body.counter, calls);
          if (body.prepare === 'reject') throw new DomainError('CHALLENGE_EXPIRED');
          // rate limited on the first call only, so the same key and body can be retried
          if (body.prepare === 'ratelimited' && calls === 1) throw new RetryableError('RATE_LIMITED', 9);
          return { marker: 'prepared-' + body.counter };
        },
        onReject: async (tx, _err, prepared) => {
          rejectSawPrepared.set(body.counter, prepared);
          await bump(tx);
        },
      },
    );
  };
  app.post('/api/v1/test/echo', authMiddleware(deps), actingRoleMiddleware(deps), handler);
  // Branch-scoped copies: the actor carries org, branch and the X-Acting-Role.
  app.post('/api/v1/branches/:branch_id/test/echo', authMiddleware(deps), actingRoleMiddleware(deps), handler);
  app.use('/api/v1/branches/:branch_id/operations/*', authMiddleware(deps), actingRoleMiddleware(deps));
  app.route('/api/v1/branches/:branch_id/operations', operationsRoutes(deps));
}

beforeEach(() => {
  // A dedicated pool per test, so concurrent requests really use separate connections.
  h = testApp({ db: createDb(API_DATABASE_URL, { max: 8 }) });
  mountEcho(h);
});
afterEach(async () => {
  for (const g of gates.values()) g.release();
  gates.clear();
  await h.db.$client.end({ timeout: 2 });
});

const ECHO = '/api/v1/test/echo';
const newKey = () => `key-${randomUUID()}`;

function post(token: string, key: string | undefined, body: unknown): Promise<Response> {
  const headers: Record<string, string> = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  if (key !== undefined) headers['idempotency-key'] = key;
  return Promise.resolve(h.app.request(ECHO, { method: 'POST', headers, body: JSON.stringify(body) }));
}

async function counter(k: string): Promise<number> {
  const rows = await owner<{ n: number }[]>`select n from public.api_test_counters where k = ${k}`;
  return rows[0]?.n ?? 0;
}

interface Envelope {
  data: { value: number; session_token?: string };
  operation_id: string;
  request_id: string;
}
interface Problem {
  code: string;
  status: number;
  operation_id?: string;
  request_id: string;
  retry_after_seconds?: number;
}

async function poll<T>(read: () => Promise<T | undefined>, ms = 5000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await read();
    if (v !== undefined) return v;
    if (Date.now() > end) throw new Error('poll timed out');
    await new Promise((r) => setTimeout(r, 25));
  }
}

async function opRow(userId: string, key: string) {
  const rows = await owner<
    { id: string; state: string; http_status: number | null; result_reference: unknown; safe_problem: unknown }[]
  >`select id, state, http_status, result_reference, safe_problem from app.api_operations
    where request_principal_id = ${userId} and idempotency_key = ${key}`;
  return rows[0];
}

const expireLease = (userId: string, key: string) =>
  owner`update app.api_operations set lease_until = now() - interval '1 second'
        where request_principal_id = ${userId} and idempotency_key = ${key}`;

describe('Idempotency-Key', () => {
  it('missing key → 400 IDEMPOTENCY_KEY_REQUIRED, and a 15-char key → 400', async () => {
    const u = await newUser();
    const counterKey = randomUUID();
    const missing = await post(u.token, undefined, { counter: counterKey });
    expect(missing.status).toBe(400);
    expect(((await missing.json()) as Problem).code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    const short = await post(u.token, 'a'.repeat(15), { counter: counterKey });
    expect(short.status).toBe(400);
    expect(((await short.json()) as Problem).code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    expect(await counter(counterKey)).toBe(0);
  });

  it.each(['a'.repeat(129), `has space ${'x'.repeat(20)}`, `non-ascii-${'é'.repeat(10)}`])(
    'malformed key %# → 400',
    async (key) => {
      const u = await newUser();
      const res = await post(u.token, key, { counter: randomUUID() });
      expect(res.status).toBe(400);
      expect(((await res.json()) as Problem).code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    },
  );

  it('16 and 128 character keys are accepted', async () => {
    const u = await newUser();
    expect((await post(u.token, 'a'.repeat(16), { counter: randomUUID() })).status).toBe(200);
    expect((await post(u.token, 'b'.repeat(128), { counter: randomUUID() })).status).toBe(200);
  });
});

describe('replay and conflict', () => {
  it('replay returns same operation_id and does not run twice', async () => {
    const u = await newUser();
    const counterKey = randomUUID();
    const key = newKey();
    const first = await post(u.token, key, { counter: counterKey });
    const second = await post(u.token, key, { counter: counterKey });
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    const a = (await first.json()) as Envelope;
    const b = (await second.json()) as Envelope;
    expect(b.operation_id).toBe(a.operation_id);
    expect(b.data).toEqual(a.data);
    expect(a.data.value).toBe(1);
    expect(b.request_id).not.toBe(a.request_id);
    expect(await counter(counterKey)).toBe(1);
    expect(runs.get(counterKey)).toBe(1);
    expect(a.operation_id).toBe((await opRow(u.userId, key))?.id);
  });

  it('body key order does not matter for the hash', async () => {
    const u = await newUser();
    const counterKey = randomUUID();
    const key = newKey();
    expect((await post(u.token, key, { counter: counterKey, mode: 'ok' })).status).toBe(200);
    expect((await post(u.token, key, { mode: 'ok', counter: counterKey })).status).toBe(200);
    expect(await counter(counterKey)).toBe(1);
  });

  it('changed body → 409 IDEMPOTENCY_CONFLICT', async () => {
    const u = await newUser();
    const key = newKey();
    expect((await post(u.token, key, { counter: randomUUID() })).status).toBe(200);
    const res = await post(u.token, key, { counter: randomUUID() });
    expect(res.status).toBe(409);
    expect(((await res.json()) as Problem).code).toBe('IDEMPOTENCY_CONFLICT');
  });

  it('keys are scoped to the account', async () => {
    const a = await newUser();
    const b = await newUser();
    const counterKey = randomUUID();
    const key = newKey();
    expect((await post(a.token, key, { counter: counterKey })).status).toBe(200);
    expect((await post(b.token, key, { counter: counterKey })).status).toBe(200);
    expect(await counter(counterKey)).toBe(2);
  });

  it('a replay is refused like any request once the session is revoked', async () => {
    const u = await newUser();
    const key = newKey();
    const body = { counter: randomUUID() };
    expect((await post(u.token, key, body)).status).toBe(200);
    await owner`update app.app_accounts set security_epoch = security_epoch + 1 where id = ${u.userId}`;
    const res = await post(u.token, key, body);
    expect(res.status).toBe(401);
    expect(((await res.json()) as Problem).code).toBe('SESSION_REVOKED');
  });
});

describe('concurrency', () => {
  it('concurrent duplicate key runs once', async () => {
    const u = await newUser();
    const counterKey = randomUUID();
    const key = newKey();
    const g = gate();
    gates.set('c1', g);
    const body = { counter: counterKey, mode: 'gate', gate: 'c1' };

    // The first request is held inside fn, so the duplicate really overlaps it.
    const first = post(u.token, key, body);
    await g.entered;
    const dup = await post(u.token, key, body);
    expect(dup.status).toBe(409);
    expect(dup.headers.get('retry-after')).toBe('2');
    const dupBody = (await dup.json()) as Problem;
    expect(dupBody.code).toBe('OPERATION_IN_PROGRESS');
    expect(dupBody.retry_after_seconds).toBe(2);

    g.release();
    const firstRes = await first;
    expect(firstRes.status).toBe(200);
    const firstBody = (await firstRes.json()) as Envelope;
    expect(dupBody.operation_id).toBe(firstBody.operation_id);
    expect(await counter(counterKey)).toBe(1);

    // After completion the same key replays.
    const replay = await post(u.token, key, body);
    expect(replay.status).toBe(200);
    expect(((await replay.json()) as Envelope).operation_id).toBe(firstBody.operation_id);
    expect(runs.get(counterKey)).toBe(1);
  });

  it.each([1, 2, 3])('Promise.all of identical requests runs once (round %i)', async () => {
    const u = await newUser();
    const counterKey = randomUUID();
    const key = newKey();
    const body = { counter: counterKey, mode: 'ok' };
    const results = await Promise.all([post(u.token, key, body), post(u.token, key, body), post(u.token, key, body)]);
    const parsed = await Promise.all(
      results.map(async (r) => ({ status: r.status, body: (await r.json()) as Envelope & Problem })),
    );
    for (const p of parsed) {
      if (p.status === 409) expect(p.body.code).toBe('OPERATION_IN_PROGRESS');
      else expect(p.status).toBe(200);
    }
    expect(new Set(parsed.map((p) => p.body.operation_id)).size).toBe(1);
    expect(parsed.some((p) => p.status === 200)).toBe(true);
    expect(await counter(counterKey)).toBe(1);
    expect(runs.get(counterKey)).toBe(1);
  });

  it('concurrent same key with a different body: one runs, the other conflicts', async () => {
    const u = await newUser();
    const key = newKey();
    const a = { counter: randomUUID() };
    const b = { counter: randomUUID() };
    const [ra, rb] = await Promise.all([post(u.token, key, a), post(u.token, key, b)]);
    const codes = await Promise.all(
      [ra, rb].map(async (r) => (r.status === 200 ? 'ok' : ((await r.json()) as Problem).code)),
    );
    expect(codes.filter((c) => c === 'ok')).toHaveLength(1);
    expect(codes.filter((c) => c === 'IDEMPOTENCY_CONFLICT')).toHaveLength(1);
    expect((await counter(a.counter)) + (await counter(b.counter))).toBe(1);
  });

  it('a failed run (other error) rolls back and leaves the row processing; a retry within the lease is in progress', async () => {
    const u = await newUser();
    const counterKey = randomUUID();
    const key = newKey();
    const body = { counter: counterKey, mode: 'boom' };
    const res = await post(u.token, key, body);
    expect(res.status).toBe(503);
    expect(((await res.json()) as Problem).code).toBe('TEMPORARILY_UNAVAILABLE');
    expect(await counter(counterKey)).toBe(0);
    expect((await opRow(u.userId, key))?.state).toBe('processing');

    const retry = await post(u.token, key, body);
    expect(retry.status).toBe(409);
    expect(((await retry.json()) as Problem).code).toBe('OPERATION_IN_PROGRESS');
    expect(runs.get(counterKey)).toBe(1);
  });

  it('a deadlock with retryTransientDb reruns the command; the failed run left nothing behind', async () => {
    const u = await newUser();
    const counterKey = randomUUID();
    const key = newKey();
    const res = await post(u.token, key, { counter: counterKey, mode: 'deadlock', failures: 1, retry: true });
    expect(res.status).toBe(200);
    expect(((await res.json()) as Envelope).data.value).toBe(1);
    expect(runs.get(counterKey)).toBe(2);
    expect(prepareCalls.get(counterKey)).toBe(1);
    expect((await opRow(u.userId, key))?.state).toBe('succeeded');
  });

  it('retryTransientDb also sees a deadlock that mapPgError already turned into a DomainError', async () => {
    const u = await newUser();
    const counterKey = randomUUID();
    const res = await post(u.token, newKey(), { counter: counterKey, mode: 'deadlock', failures: 1, retry: true, wrapped: true });
    expect(res.status).toBe(200);
    expect(runs.get(counterKey)).toBe(2);
  });

  it('retryTransientDb gives up after two reruns: 503 and the row stays processing', async () => {
    const u = await newUser();
    const counterKey = randomUUID();
    const key = newKey();
    const res = await post(u.token, key, { counter: counterKey, mode: 'deadlock', failures: 99, retry: true });
    expect(res.status).toBe(503);
    expect(runs.get(counterKey)).toBe(3);
    expect(await counter(counterKey)).toBe(0);
    expect((await opRow(u.userId, key))?.state).toBe('processing');
  });

  it('without retryTransientDb a deadlock is not rerun (commands with outside effects)', async () => {
    const u = await newUser();
    const counterKey = randomUUID();
    const res = await post(u.token, newKey(), { counter: counterKey, mode: 'deadlock', failures: 1 });
    expect(res.status).toBe(503);
    expect(runs.get(counterKey)).toBe(1);
  });

  it('an expired lease is re-claimed and the command runs again', async () => {
    const u = await newUser();
    const counterKey = randomUUID();
    const key = newKey();
    const body = { counter: counterKey, mode: 'boom' };
    expect((await post(u.token, key, body)).status).toBe(503);
    const before = await opRow(u.userId, key);
    await expireLease(u.userId, key);

    const res = await post(u.token, key, body);
    expect(res.status).toBe(503); // re-claimed, ran again, failed again
    expect(runs.get(counterKey)).toBe(2);
    expect((await opRow(u.userId, key))?.id).toBe(before?.id);
    const lease = await owner<{ live: boolean }[]>`
      select lease_until > now() as live from app.api_operations where id = ${before?.id ?? ''}`;
    expect(lease[0]?.live).toBe(true);
  });

  it('an expired lease then a good run: the reclaimed run succeeds and replays', async () => {
    const u = await newUser();
    const counterKey = randomUUID();
    const key = newKey();
    // First attempt dies mid-flight (mode boom). The retry carries the same payload, so use a
    // body whose behaviour flips on the server side through the counter table instead.
    const flaky = { counter: counterKey, mode: 'ok' };
    // Simulate a crashed worker: a processing row with the right hash and an expired lease.
    expect((await post(u.token, key, flaky)).status).toBe(200);
    await owner`update app.api_operations
                set state = 'processing', http_status = null, result_reference = null, finished_at = null,
                    lease_until = now() - interval '1 second'
                where request_principal_id = ${u.userId} and idempotency_key = ${key}`;
    await owner`delete from public.api_test_counters where k = ${counterKey}`;
    const res = await post(u.token, key, flaky);
    expect(res.status).toBe(200);
    expect(((await res.json()) as Envelope).data.value).toBe(1);
    expect(runs.get(counterKey)).toBe(2);
    expect((await opRow(u.userId, key))?.state).toBe('succeeded');
    expect((await post(u.token, key, flaky)).status).toBe(200);
    expect(runs.get(counterKey)).toBe(2);
  });

  it('two requests racing to re-claim an expired lease: exactly one runs', async () => {
    const u = await newUser();
    const counterKey = randomUUID();
    const key = newKey();
    const body = { counter: counterKey, mode: 'boom' };
    expect((await post(u.token, key, body)).status).toBe(503);
    await expireLease(u.userId, key);

    const [a, b] = await Promise.all([post(u.token, key, body), post(u.token, key, body)]);
    // one re-claimed and ran fn again (503), the other saw the fresh lease (409)
    expect([a.status, b.status].sort()).toEqual([409, 503]);
    expect(runs.get(counterKey)).toBe(2);
  });

  it('a running command holds its operation row locked, so its lease cannot be taken over', async () => {
    const u = await newUser();
    const counterKey = randomUUID();
    const key = newKey();
    const g = gate();
    gates.set('slow', g);
    const body = { counter: counterKey, mode: 'gate', gate: 'slow' };
    const first = post(u.token, key, body);
    await g.entered;

    // The re-claim path reads with FOR UPDATE SKIP LOCKED; here NOWAIT shows the same lock is held.
    await expect(
      owner`select id from app.api_operations
            where request_principal_id = ${u.userId} and idempotency_key = ${key} for update nowait`,
    ).rejects.toMatchObject({ code: '55P03' });
    const skipped = await owner`select id from app.api_operations
            where request_principal_id = ${u.userId} and idempotency_key = ${key} for update skip locked`;
    expect(skipped).toHaveLength(0);

    g.release();
    expect((await first).status).toBe(200);
    expect(await counter(counterKey)).toBe(1);
    expect(runs.get(counterKey)).toBe(1);
  });
});

describe('rejections', () => {
  it('rejected result replays the same problem', async () => {
    const u = await newUser();
    const counterKey = randomUUID();
    const key = newKey();
    const body = { counter: counterKey, mode: 'reject' };
    const first = await post(u.token, key, body);
    expect(first.status).toBe(401);
    expect(first.headers.get('content-type')).toMatch(/^application\/problem\+json/);
    const a = (await first.json()) as Problem;
    expect(a.code).toBe('CHALLENGE_INVALID');
    expect(a.operation_id).toBeTruthy();

    const second = await post(u.token, key, body);
    expect(second.status).toBe(401);
    expect(second.headers.get('content-type')).toMatch(/^application\/problem\+json/);
    const b = (await second.json()) as Problem;
    expect(b.code).toBe('CHALLENGE_INVALID');
    expect(b.operation_id).toBe(a.operation_id);
    expect(b.request_id).not.toBe(a.request_id);
    expect(b.request_id).toBe(second.headers.get('x-request-id'));
    expect(runs.get(counterKey)).toBe(1);
    const row = await opRow(u.userId, key);
    expect(row?.state).toBe('rejected');
    expect(row?.http_status).toBe(401);
    expect(JSON.stringify(row?.safe_problem)).not.toContain(a.request_id);
  });

  it('onReject side effect commits (once, not on replay)', async () => {
    const u = await newUser();
    const counterKey = randomUUID();
    const key = newKey();
    const body = { counter: counterKey, mode: 'reject' };
    expect((await post(u.token, key, body)).status).toBe(401);
    expect(await counter(counterKey)).toBe(1);
    expect((await post(u.token, key, body)).status).toBe(401);
    expect(await counter(counterKey)).toBe(1);
  });

  it('a rejected key with a different body still conflicts', async () => {
    const u = await newUser();
    const key = newKey();
    expect((await post(u.token, key, { counter: randomUUID(), mode: 'reject' })).status).toBe(401);
    const res = await post(u.token, key, { counter: randomUUID(), mode: 'reject' });
    expect(res.status).toBe(409);
    expect(((await res.json()) as Problem).code).toBe('IDEMPOTENCY_CONFLICT');
  });

  it('a 5xx DomainError is not pinned as a rejection', async () => {
    const u = await newUser();
    const key = newKey();
    const res = await post(u.token, key, { counter: randomUUID(), mode: 'unavailable' });
    expect(res.status).toBe(503);
    expect((await opRow(u.userId, key))?.state).toBe('processing');
  });

  it('concurrent duplicates of a rejecting command reject once', async () => {
    const u = await newUser();
    const counterKey = randomUUID();
    const key = newKey();
    const body = { counter: counterKey, mode: 'reject' };
    const rs = await Promise.all([post(u.token, key, body), post(u.token, key, body), post(u.token, key, body)]);
    const codes = await Promise.all(rs.map(async (r) => ((await r.json()) as Problem).code));
    for (const c of codes) expect(['CHALLENGE_INVALID', 'OPERATION_IN_PROGRESS']).toContain(c);
    expect(runs.get(counterKey)).toBe(1);
    expect(await counter(counterKey)).toBe(1);
  });
});

describe('secrets', () => {
  it('secret field is hashed, not stored', async () => {
    const u = await newUser();
    const counterKey = randomUUID();
    const key = newKey();
    const rawCode = `raw-code-${randomUUID()}`;
    expect((await post(u.token, key, { counter: counterKey, code: rawCode })).status).toBe(200);

    const res = await post(u.token, key, { counter: counterKey, code: `${rawCode}-other` });
    expect(res.status).toBe(409);
    expect(((await res.json()) as Problem).code).toBe('IDEMPOTENCY_CONFLICT');
    // the same code replays
    expect((await post(u.token, key, { counter: counterKey, code: rawCode })).status).toBe(200);
    expect(runs.get(counterKey)).toBe(1);

    const dump = await owner<{ t: string }[]>`
      select t::text as t from app.api_operations t where request_principal_id = ${u.userId}`;
    expect(dump).toHaveLength(1);
    expect(dump[0]?.t).not.toContain(rawCode);
  });

  it('the digest is keyed: the stored hash is not a plain SHA-256 of the body', async () => {
    const u = await newUser();
    const key = newKey();
    const counterKey = randomUUID();
    await post(u.token, key, { counter: counterKey, code: '123456' });
    const rows = await owner<{ h: string }[]>`
      select encode(request_hash, 'hex') as h from app.api_operations where request_principal_id = ${u.userId}`;
    expect(rows[0]?.h).toMatch(/^[0-9a-f]{64}$/);
    // A guesser who does not know REQUEST_DIGEST_KEY cannot reproduce it from a six-digit code.
    const plain = createHash('sha256').update(`test.echo{"code":"123456","counter":"${counterKey}"}`).digest('hex');
    expect(rows[0]?.h).not.toBe(plain);
  });

  it('transient parts are sent once and never stored or replayed', async () => {
    const u = await newUser();
    const counterKey = randomUUID();
    const key = newKey();
    const body = { counter: counterKey, mode: 'transient' };
    const first = (await (await post(u.token, key, body)).json()) as Envelope;
    expect(first.data.session_token).toBe(SESSION_SECRET);
    const replay = (await (await post(u.token, key, body)).json()) as Envelope;
    expect(replay.data.session_token).toBeUndefined();
    expect(replay.data.value).toBe(first.data.value);
    const dump = await owner<{ t: string }[]>`
      select t::text as t from app.api_operations t where request_principal_id = ${u.userId}`;
    expect(dump[0]?.t).not.toContain(SESSION_SECRET);
    const got = await h.app.request(`/api/v1/operations/${first.operation_id}`, {
      headers: { authorization: `Bearer ${u.token}` },
    });
    expect(JSON.stringify(await got.json())).not.toContain(SESSION_SECRET);
  });
});

describe('expiry', () => {
  it('after replay_until the key answers 410 OPERATION_EXPIRED and keeps a tombstone', async () => {
    const u = await newUser();
    const counterKey = randomUUID();
    const key = newKey();
    const body = { counter: counterKey };
    const first = (await (await post(u.token, key, body)).json()) as Envelope;
    await owner`update app.api_operations set replay_until = now() - interval '1 second'
                where request_principal_id = ${u.userId} and idempotency_key = ${key}`;

    const res = await post(u.token, key, body);
    expect(res.status).toBe(410);
    const problem = (await res.json()) as Problem;
    expect(problem.code).toBe('OPERATION_EXPIRED');
    expect(problem.operation_id).toBe(first.operation_id);
    expect(await counter(counterKey)).toBe(1);

    const row = await opRow(u.userId, key);
    expect(row?.state).toBe('expired');
    expect(row?.result_reference).toBeNull();
    // The tombstone keeps the digest: a different payload on the expired key still conflicts.
    const other = await post(u.token, key, { counter: randomUUID() });
    expect(other.status).toBe(409);
    expect(((await other.json()) as Problem).code).toBe('IDEMPOTENCY_CONFLICT');
    // And the same payload keeps answering expired, never re-running.
    expect((await post(u.token, key, body)).status).toBe(410);
    expect(runs.get(counterKey)).toBe(1);
  });

  it('a processing row past replay_until is expired, not re-claimed', async () => {
    const u = await newUser();
    const counterKey = randomUUID();
    const key = newKey();
    const body = { counter: counterKey, mode: 'boom' };
    expect((await post(u.token, key, body)).status).toBe(503);
    await owner`update app.api_operations set replay_until = now() - interval '1 second',
                lease_until = now() - interval '1 second'
                where request_principal_id = ${u.userId} and idempotency_key = ${key}`;
    expect((await post(u.token, key, body)).status).toBe(410);
    expect(runs.get(counterKey)).toBe(1);
  });

  it('the claim sets a 30 second lease and a 24 hour replay window', async () => {
    const u = await newUser();
    const key = newKey();
    expect((await post(u.token, key, { counter: randomUUID(), mode: 'boom' })).status).toBe(503);
    const rows = await owner<{ lease: number; replay: number }[]>`
      select extract(epoch from lease_until - created_at)::float as lease,
             extract(epoch from replay_until - created_at)::float as replay
      from app.api_operations where request_principal_id = ${u.userId} and idempotency_key = ${key}`;
    expect(rows[0]?.lease).toBeGreaterThan(29);
    expect(rows[0]?.lease).toBeLessThan(31);
    expect(rows[0]?.replay).toBeGreaterThan(24 * 3600 - 2);
    expect(rows[0]?.replay).toBeLessThan(24 * 3600 + 2);
  });
});

describe('GET /operations/:id', () => {
  const get = (token: string, id: string) =>
    h.app.request(`/api/v1/operations/${id}`, { headers: { authorization: `Bearer ${token}` } });

  it('returns the state and result of a succeeded operation', async () => {
    const u = await newUser();
    const first = (await (await post(u.token, newKey(), { counter: randomUUID() })).json()) as Envelope;
    const res = await get(u.token, first.operation_id);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const body = (await res.json()) as { data: { id: string; state: string; http_status: number; result: unknown } };
    expect(body.data.id).toBe(first.operation_id);
    expect(body.data.state).toBe('succeeded');
    expect(body.data.http_status).toBe(200);
    expect(body.data.result).toEqual(first.data);
  });

  it('shows processing without a result, and rejected with its status', async () => {
    const u = await newUser();
    const g = gate();
    gates.set('g-get', g);
    const key = newKey();
    const pending = post(u.token, key, { counter: randomUUID(), mode: 'gate', gate: 'g-get' });
    await g.entered;
    const row = await poll(() => opRow(u.userId, key));
    const body = (await (await get(u.token, row.id)).json()) as { data: Record<string, unknown> };
    expect(body.data).toMatchObject({ id: row.id, state: 'processing' });
    expect(body.data.result).toBeUndefined();
    g.release();
    await pending;

    const rejected = (await (
      await post(u.token, newKey(), { counter: randomUUID(), mode: 'reject' })
    ).json()) as Problem;
    const res2 = await get(u.token, rejected.operation_id ?? '');
    expect(((await res2.json()) as { data: Record<string, unknown> }).data).toMatchObject({
      state: 'rejected',
      http_status: 401,
    });
  });

  it('reports expired once replay_until has passed', async () => {
    const u = await newUser();
    const first = (await (await post(u.token, newKey(), { counter: randomUUID() })).json()) as Envelope;
    await owner`update app.api_operations set replay_until = now() - interval '1 second' where id = ${first.operation_id}`;
    const body = (await (await get(u.token, first.operation_id)).json()) as { data: Record<string, unknown> };
    expect(body.data.state).toBe('expired');
    expect(body.data.result).toBeUndefined();
  });

  it('other account GET /operations/:id → 404', async () => {
    const owner1 = await newUser();
    const other = await newUser();
    const first = (await (await post(owner1.token, newKey(), { counter: randomUUID() })).json()) as Envelope;
    const res = await get(other.token, first.operation_id);
    expect(res.status).toBe(404);
    expect(((await res.json()) as Problem).code).toBe('NOT_FOUND');
  });

  it.each([randomUUID(), 'not-a-uuid'])('unknown or malformed id %s → 404', async (id) => {
    const u = await newUser();
    const res = await get(u.token, id);
    expect(res.status).toBe(404);
    expect(((await res.json()) as Problem).code).toBe('NOT_FOUND');
  });

  it('requires authentication', async () => {
    const res = await h.app.request(`/api/v1/operations/${randomUUID()}`);
    expect(res.status).toBe(401);
  });
});

// Actor-bound idempotency: one account acting under a different branch or role is a different request.
describe('actor scope', () => {
  async function grant(a: Actor, b: Branch, role: string): Promise<void> {
    await owner`insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
                values (${b.orgId}, ${b.branchId}, ${a.staffId ?? ''}, ${role}, true, true)`;
  }
  async function staffIn(b: Branch, role: 'manager' | 'receptionist' = 'manager') {
    const a = await seedStaffActor(b, role, { write: true });
    return { a, token: await tokenFor(a) };
  }
  const branchPost = (token: string, b: Branch, role: string, key: string, body: unknown) =>
    Promise.resolve(
      h.app.request(`/api/v1/branches/${b.branchId}/test/echo`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          'x-acting-role': role,
          'idempotency-key': key,
        },
        body: JSON.stringify(body),
      }),
    );
  const branchGet = (token: string, b: Branch, role: string, id: string) =>
    h.app.request(`/api/v1/branches/${b.branchId}/operations/${id}`, {
      headers: { authorization: `Bearer ${token}`, 'x-acting-role': role },
    });
  const firstRun = async (token: string, b: Branch) =>
    (await (await branchPost(token, b, 'manager', newKey(), { counter: randomUUID() })).json()) as Envelope;

  it('replay under the same actor still works and does not run twice', async () => {
    const b = await seedBranch();
    const { token } = await staffIn(b);
    const key = newKey();
    const body = { counter: randomUUID() };
    const first = await branchPost(token, b, 'manager', key, body);
    expect(first.status).toBe(200);
    const second = await branchPost(token, b, 'manager', key, body);
    expect(second.status).toBe(200);
    expect(((await second.json()) as Envelope).operation_id).toBe(((await first.json()) as Envelope).operation_id);
    expect(await counter(body.counter)).toBe(1);
  });

  it('same key and body under a different branch → 409 IDEMPOTENCY_CONFLICT', async () => {
    const b1 = await seedBranch();
    const b2 = await seedBranchIn(b1.orgId);
    const { a, token } = await staffIn(b1);
    await grant(a, b2, 'manager');
    const key = newKey();
    const body = { counter: randomUUID() };
    expect((await branchPost(token, b1, 'manager', key, body)).status).toBe(200);
    const res = await branchPost(token, b2, 'manager', key, body);
    expect(res.status).toBe(409);
    expect(((await res.json()) as Problem).code).toBe('IDEMPOTENCY_CONFLICT');
    expect(await counter(body.counter)).toBe(1);
  });

  it('same key and body under a different acting role → 409 IDEMPOTENCY_CONFLICT', async () => {
    const b = await seedBranch();
    const { a, token } = await staffIn(b, 'manager');
    await grant(a, b, 'receptionist');
    const key = newKey();
    const body = { counter: randomUUID() };
    expect((await branchPost(token, b, 'manager', key, body)).status).toBe(200);
    const res = await branchPost(token, b, 'receptionist', key, body);
    expect(res.status).toBe(409);
    expect(((await res.json()) as Problem).code).toBe('IDEMPOTENCY_CONFLICT');
    expect(await counter(body.counter)).toBe(1);
  });

  it('a stored row whose branch or organization differs from the actor conflicts even if the hash matches', async () => {
    const b1 = await seedBranch();
    const b2 = await seedBranchIn(b1.orgId);
    const { token } = await staffIn(b1);
    const key = newKey();
    const body = { counter: randomUUID() };
    const first = (await (await branchPost(token, b1, 'manager', key, body)).json()) as Envelope;
    await owner`update app.api_operations set branch_id = ${b2.branchId} where id = ${first.operation_id}`;
    const res = await branchPost(token, b1, 'manager', key, body);
    expect(res.status).toBe(409);
    expect(((await res.json()) as Problem).code).toBe('IDEMPOTENCY_CONFLICT');
    await owner`update app.api_operations set organization_id = null, branch_id = null where id = ${first.operation_id}`;
    expect((await branchPost(token, b1, 'manager', key, body)).status).toBe(409);
    expect(await counter(body.counter)).toBe(1);
  });

  it('GET /operations/:id from the same branch actor returns the result', async () => {
    const b = await seedBranch();
    const { token } = await staffIn(b);
    const first = await firstRun(token, b);
    const res = await branchGet(token, b, 'manager', first.operation_id);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { data: { result: unknown } }).data.result).toEqual(first.data);
  });

  it('GET from an actor in a different branch → 404 NOT_FOUND without a result', async () => {
    const b1 = await seedBranch();
    const b2 = await seedBranchIn(b1.orgId);
    const { a, token } = await staffIn(b1);
    await grant(a, b2, 'manager');
    const first = await firstRun(token, b1);
    const res = await branchGet(token, b2, 'manager', first.operation_id);
    expect(res.status).toBe(404);
    const text = await res.text();
    expect((JSON.parse(text) as Problem).code).toBe('NOT_FOUND');
    expect(text).not.toContain('"result"');
  });

  it('GET of a branch operation from the account route (no branch context) → 404', async () => {
    const b = await seedBranch();
    const { a, token } = await staffIn(b);
    const first = await firstRun(token, b);
    const res = await h.app.request(`/api/v1/operations/${first.operation_id}`, {
      headers: { authorization: `Bearer ${await tokenFor(a)}` },
    });
    expect(res.status).toBe(404);
  });

  it('GET of an expired branch operation from a different branch is 404, not "expired"', async () => {
    const b1 = await seedBranch();
    const b2 = await seedBranchIn(b1.orgId);
    const { a, token } = await staffIn(b1);
    await grant(a, b2, 'manager');
    const first = await firstRun(token, b1);
    await owner`update app.api_operations set replay_until = now() - interval '1 second' where id = ${first.operation_id}`;
    expect((await branchGet(token, b2, 'manager', first.operation_id)).status).toBe(404);
  });
});

describe('prepare, recordCodes and RATE_LIMITED release', () => {
  it('prepare commits before fn: its write survives a rejecting fn and onReject sees the prepared value', async () => {
    const u = await newUser();
    const counterKey = randomUUID();
    const res = await post(u.token, newKey(), { counter: counterKey, mode: 'reject' });
    expect(res.status).toBe(401);
    expect(await counter('prep:' + counterKey)).toBe(1);
    expect(fnSawPrepared.get(counterKey)).toEqual({ marker: 'prepared-' + counterKey });
    expect(rejectSawPrepared.get(counterKey)).toEqual({ marker: 'prepared-' + counterKey });
  });

  it('prepare runs once on replay of a success', async () => {
    const u = await newUser();
    const counterKey = randomUUID();
    const key = newKey();
    expect((await post(u.token, key, { counter: counterKey })).status).toBe(200);
    expect((await post(u.token, key, { counter: counterKey })).status).toBe(200);
    expect(await counter('prep:' + counterKey)).toBe(1);
  });

  it('a known rejection from prepare is pinned, fn never runs and onReject runs without a prepared value', async () => {
    const u = await newUser();
    const counterKey = randomUUID();
    const key = newKey();
    const first = await post(u.token, key, { counter: counterKey, prepare: 'reject' });
    expect(first.status).toBe(401);
    expect(((await first.json()) as Problem).code).toBe('CHALLENGE_EXPIRED');
    expect(runs.get(counterKey)).toBeUndefined();
    expect(rejectSawPrepared.has(counterKey)).toBe(true);
    expect(rejectSawPrepared.get(counterKey)).toBeUndefined();
    expect((await opRow(u.userId, key))?.state).toBe('rejected');
    expect((await post(u.token, key, { counter: counterKey, prepare: 'reject' })).status).toBe(401);
    expect(prepareCalls.get(counterKey)).toBe(1);
    expect(await counter(counterKey)).toBe(1);
  });

  it('a 5xx code listed in recordCodes is pinned: replay does not run fn again, onReject ran once', async () => {
    const u = await newUser();
    const counterKey = randomUUID();
    const key = newKey();
    const body = { counter: counterKey, mode: 'codedown' };
    const first = await post(u.token, key, body);
    expect(first.status).toBe(503);
    expect(((await first.json()) as Problem).code).toBe('CODE_UNAVAILABLE');
    expect((await opRow(u.userId, key))?.state).toBe('rejected');
    const second = await post(u.token, key, body);
    expect(second.status).toBe(503);
    expect(((await second.json()) as Problem).code).toBe('CODE_UNAVAILABLE');
    expect(runs.get(counterKey)).toBe(1);
    expect(await counter(counterKey)).toBe(1);
  });

  it('RATE_LIMITED from fn answers 429 with Retry-After, runs onReject, and is not pinned', async () => {
    const u = await newUser();
    const counterKey = randomUUID();
    const key = newKey();
    const body = { counter: counterKey, mode: 'ratelimited' };
    const first = await post(u.token, key, body);
    expect(first.status).toBe(429);
    expect(first.headers.get('retry-after')).toBe('7');
    const p = (await first.json()) as Problem;
    expect(p.code).toBe('RATE_LIMITED');
    expect(p.retry_after_seconds).toBe(7);
    expect(await counter(counterKey)).toBe(1);
    expect((await opRow(u.userId, key))?.state).toBe('processing');
    // the same key can be retried at once: fn runs again
    const second = await post(u.token, key, body);
    expect(second.status).toBe(429);
    expect(runs.get(counterKey)).toBe(2);
    expect(await counter(counterKey)).toBe(2);
  });

  it('RATE_LIMITED from prepare answers 429 with Retry-After and frees the key', async () => {
    const u = await newUser();
    const counterKey = randomUUID();
    const key = newKey();
    const body = { counter: counterKey, prepare: 'ratelimited' };
    const first = await post(u.token, key, body);
    expect(first.status).toBe(429);
    expect(first.headers.get('retry-after')).toBe('9');
    expect(runs.get(counterKey)).toBeUndefined();
    // after the wait, the same key succeeds
    const second = await post(u.token, key, body);
    expect(second.status).toBe(200);
    expect(runs.get(counterKey)).toBe(1);
  });
});
