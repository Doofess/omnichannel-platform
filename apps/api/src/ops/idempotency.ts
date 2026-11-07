import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { DomainError, ERROR_HTTP_STATUS, type ErrorCode } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import type { Context } from 'hono';
import type { AppEnv } from '../app.js';
import { withActor, type ActorContext, type Tx } from '../db/client.js';
import { pgSqlState, replayProblem, toProblem } from '../http/problem.js';
import { ok } from '../http/respond.js';

export const KEY = /^[\x21-\x7e]{16,128}$/;
const LEASE_SECONDS = 30;
const RETRY_AFTER_SECONDS = 2;

export interface IdempotentResult<T> {
  status: number;
  data: T;
  /** Sent once with the first response, never stored and never replayed (e.g. Supabase session tokens). */
  transient?: Record<string, unknown>;
}

export interface IdempotentOptions<P = undefined, T = unknown> {
  /** Top-level body fields replaced by a keyed digest before hashing, so a code is never stored. */
  secretFields?: string[];
  /**
   * Runs in its own transaction after the claim and before `fn`; what it commits survives a failing `fn`.
   * Its result is handed to `fn` and to `onReject`. A DomainError it throws is handled like one from `fn`.
   */
  prepare?: (tx: Tx, operationId: string) => Promise<P>;
  /** 5xx codes that are still recorded as a rejection (the outcome is unknown and must not be retried by itself). */
  recordCodes?: readonly ErrorCode[];
  /**
   * Runs in the transaction that records a rejection (or releases a RATE_LIMITED key), so its writes survive the
   * rollback of `fn`. `prepared` is undefined when `prepare` itself failed.
   */
  onReject?: (tx: Tx, err: DomainError, prepared: P | undefined) => Promise<void>;
  /**
   * Runs in the transaction of `fn`, after the operation row is marked succeeded. For a command that ends the
   * session it runs as (sign-out): the row policies need a live session, so the revoke has to come last.
   */
  afterRecord?: (tx: Tx) => Promise<void>;
  /**
   * Reruns `fn`'s transaction (up to TRANSIENT_DB_RETRIES more times) when it fails with a deadlock (40P01) or a
   * serialization failure (40001). Only for commands whose every effect is in that transaction: a provider call
   * inside `fn` would be repeated. Two bookings that insert overlapping appointments at the same moment can
   * deadlock on the exclusion constraint (PostgreSQL checks it after the insert, so each waits for the other);
   * on the rerun the winner has committed and the loser gets SLOT_UNAVAILABLE.
   */
  retryTransientDb?: boolean;
  /**
   * Turns what `fn` stored into the response data. It runs after `fn`'s transaction has committed and again on every
   * replay, so nothing short-lived (signed links) is stored or held under a lock: the stored result is the unsigned
   * read model. A failure here leaves the operation succeeded, and a retry with the same key renders again.
   */
  render?: (stored: T) => Promise<unknown>;
}

const TRANSIENT_DB_RETRIES = 2;
const TRANSIENT_SQLSTATES = new Set(['40P01', '40001']);

/** JSON with sorted keys and without `undefined` members, so equal payloads hash equally. */
function canonical(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (Array.isArray(value)) return `[${value.map((v) => canonical(v) ?? 'null').join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const parts: string[] = [];
    for (const k of Object.keys(value).sort()) {
      const v = canonical((value as Record<string, unknown>)[k]);
      if (v !== undefined) parts.push(`${JSON.stringify(k)}:${v}`);
    }
    return `{${parts.join(',')}}`;
  }
  return JSON.stringify(value);
}

/** Who the request acts as. The same key under another org, branch or acting role is another request. */
function scopeOf(actor: ActorContext): string {
  return JSON.stringify([actor.role, actor.orgId ?? null, actor.branchId ?? null]);
}

function requestHash(
  digestKey: string,
  kind: string,
  actor: ActorContext,
  body: unknown,
  secretFields: readonly string[],
): Buffer {
  let material = body;
  if (typeof body === 'object' && body !== null && !Array.isArray(body)) {
    const copy: Record<string, unknown> = { ...(body as Record<string, unknown>) };
    for (const field of secretFields) {
      if (copy[field] === undefined) continue;
      copy[field] = `hmac:${createHmac('sha256', digestKey)
        .update(canonical(copy[field]) ?? '')
        .digest('hex')}`;
    }
    material = copy;
  }
  return createHash('sha256')
    .update(kind)
    .update('\n')
    .update(scopeOf(actor))
    .update('\n')
    .update(canonical(material) ?? 'null')
    .digest();
}

function sameHash(a: Buffer, hex: string): boolean {
  const b = Buffer.from(hex, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

type Claim =
  | { kind: 'run'; id: string; lease: string }
  | { kind: 'replay'; id: string; status: number; result: unknown }
  | { kind: 'rejected'; id: string; problem: Record<string, unknown> }
  | { kind: 'busy'; id: string }
  | { kind: 'expired'; id: string }
  | { kind: 'conflict' };

interface ExistingRow extends Record<string, unknown> {
  id: string;
  organization_id: string | null;
  branch_id: string | null;
  hash: string;
  state: string;
  http_status: number | null;
  result: string | null;
  problem: string | null;
  past_replay: boolean;
  lease_expired: boolean | null;
}

/** The lease changed hands while this worker ran; nothing it did may commit. */
class LeaseLost extends Error {}

/**
 * Runs `fn` at most once per (account, kind, Idempotency-Key). Transaction 1 claims the key, transaction 2
 * runs the command and records the result atomically, and a known rejection is recorded in a third.
 * Other failures leave the row `processing`, so the lease expires and the request can be retried.
 */
export async function runIdempotent<T, P = undefined>(
  c: Context<AppEnv>,
  kind: string,
  body: unknown,
  fn: (tx: Tx, operationId: string, prepared: P) => Promise<IdempotentResult<T>>,
  opts: IdempotentOptions<P, T> = {},
): Promise<Response> {
  const key = c.req.header('idempotency-key');
  if (key === undefined || !KEY.test(key)) throw new DomainError('IDEMPOTENCY_KEY_REQUIRED');

  const { db, env } = c.get('deps');
  const actor = c.get('actor');
  const requestId = c.get('requestId');
  const hash = requestHash(env.REQUEST_DIGEST_KEY, kind, actor, body, opts.secretFields ?? []);

  const claim = await withActor(db, actor, async (tx): Promise<Claim> => {
    const inserted = await tx.execute<{ id: string; lease: string }>(sql`
      insert into app.api_operations
        (organization_id, branch_id, request_principal_id, account_id, operation_kind, idempotency_key,
         request_hash, state, lease_until, replay_until)
      values (${actor.orgId ?? null}::uuid, ${actor.branchId ?? null}::uuid, ${actor.accountId}::uuid,
              ${actor.accountId}::uuid, ${kind}, ${key}, decode(${hash.toString('hex')}, 'hex'), 'processing',
              now() + make_interval(secs => ${LEASE_SECONDS}), now() + interval '24 hours')
      on conflict (request_principal_id, operation_kind, idempotency_key) do nothing
      returning id, lease_until::text as lease`);
    if (inserted[0] !== undefined) return { kind: 'run', id: inserted[0].id, lease: inserted[0].lease };

    const rows = await tx.execute<ExistingRow>(sql`
      select id, organization_id, branch_id, encode(request_hash, 'hex') as hash, state, http_status,
             result_reference::text as result, safe_problem::text as problem,
             replay_until < now() as past_replay, lease_until < now() as lease_expired
      from app.api_operations
      where request_principal_id = ${actor.accountId}::uuid and operation_kind = ${kind} and idempotency_key = ${key}`);
    const row = rows[0];
    if (row === undefined) throw new DomainError('TEMPORARILY_UNAVAILABLE');

    // The hash binds the actor scope; the stored scope is checked too, so a row is never served across it.
    if (row.organization_id !== (actor.orgId ?? null) || row.branch_id !== (actor.branchId ?? null)) {
      return { kind: 'conflict' };
    }
    if (!sameHash(hash, row.hash)) return { kind: 'conflict' };

    if (row.past_replay || row.state === 'expired') {
      // Keep the digest as a tombstone; drop what could be replayed.
      await tx.execute(sql`
        update app.api_operations
        set state = 'expired', result_reference = null, safe_problem = null, lease_until = null,
            finished_at = coalesce(finished_at, now())
        where id = ${row.id}::uuid and state <> 'expired'`);
      return { kind: 'expired', id: row.id };
    }
    if (row.state === 'succeeded') {
      return {
        kind: 'replay',
        id: row.id,
        status: row.http_status ?? 200,
        result: row.result === null ? null : (JSON.parse(row.result) as unknown),
      };
    }
    if (row.state === 'rejected') {
      return { kind: 'rejected', id: row.id, problem: JSON.parse(row.problem ?? '{}') as Record<string, unknown> };
    }
    if (row.lease_expired !== true) return { kind: 'busy', id: row.id };

    // The worker died or stalled: take the lease over. A live worker holds the row lock, so skip it.
    const locked = await tx.execute<{ id: string }>(sql`
      select id from app.api_operations
      where id = ${row.id}::uuid and state = 'processing' and lease_until < now()
      for update skip locked`);
    if (locked[0] === undefined) return { kind: 'busy', id: row.id };
    const taken = await tx.execute<{ lease: string }>(sql`
      update app.api_operations set lease_until = now() + make_interval(secs => ${LEASE_SECONDS})
      where id = ${row.id}::uuid returning lease_until::text as lease`);
    return { kind: 'run', id: row.id, lease: taken[0]?.lease ?? '' };
  });

  switch (claim.kind) {
    case 'conflict':
      throw new DomainError('IDEMPOTENCY_CONFLICT');
    case 'busy':
      return inProgress(requestId, claim.id);
    case 'expired':
      return toProblem(new DomainError('OPERATION_EXPIRED'), requestId, { operationId: claim.id });
    case 'replay':
      return ok(c, claim.result === null || opts.render === undefined ? claim.result : await opts.render(claim.result as T), {
        status: claim.status,
        operationId: claim.id,
      });
    case 'rejected':
      return replayProblem(claim.problem, requestId, claim.id);
    case 'run':
      break;
  }

  const { id, lease } = claim;
  let result: IdempotentResult<T>;
  let prepared: P | undefined;
  try {
    // Committed on its own, so what it writes (a challenge row, an attempt count) survives a failing `fn`.
    const prepare = opts.prepare;
    if (prepare !== undefined) prepared = await withActor(db, actor, (tx) => prepare(tx, id));
    const runOnce = () => withActor(db, actor, async (tx) => {
      // Holding the row lock for the whole run keeps a lease take-over away from a live worker.
      const mine = await tx.execute<{ id: string }>(sql`
        select id from app.api_operations
        where id = ${id}::uuid and state = 'processing' and lease_until = ${lease}::timestamptz
        for update`);
      if (mine[0] === undefined) throw new LeaseLost();
      const out = await fn(tx, id, prepared as P);
      await tx.execute(sql`
        update app.api_operations
        set state = 'succeeded', http_status = ${out.status},
            result_reference = (${JSON.stringify(out.data ?? null)})::text::jsonb, finished_at = now()
        where id = ${id}::uuid`);
      await opts.afterRecord?.(tx);
      return out;
    });
    for (let attempt = 0; ; attempt += 1) {
      try {
        result = await runOnce();
        break;
      } catch (err) {
        const transient = TRANSIENT_SQLSTATES.has(pgSqlState(err) ?? '');
        if (opts.retryTransientDb !== true || !transient || attempt >= TRANSIENT_DB_RETRIES) throw err;
        await new Promise((r) => setTimeout(r, 10 + Math.floor(Math.random() * 40)));
      }
    }
  } catch (err) {
    if (err instanceof LeaseLost) return inProgress(requestId, id);
    if (err instanceof DomainError) {
      // A rate limit is not a verdict on the request: pinning it would replay "too many" for a day.
      if (err.code === 'RATE_LIMITED') return reject(c, id, lease, err, opts, prepared, true);
      // Other 5xx codes are transient and also stay unpinned, unless the caller lists the code: a code send
      // with an unknown outcome must not be repeated under the same key.
      if (ERROR_HTTP_STATUS[err.code] < 500 || opts.recordCodes?.includes(err.code) === true) {
        return reject(c, id, lease, err, opts, prepared, false);
      }
    }
    throw err;
  }

  const rendered = opts.render === undefined ? result.data : await opts.render(result.data);
  const data =
    result.transient !== undefined && typeof rendered === 'object' && rendered !== null
      ? { ...rendered, ...result.transient }
      : rendered;
  return ok(c, data, { status: result.status, operationId: id });
}

function inProgress(requestId: string, operationId: string): Response {
  return toProblem(new DomainError('OPERATION_IN_PROGRESS'), requestId, {
    operationId,
    retryAfterSeconds: RETRY_AFTER_SECONDS,
  });
}

/**
 * Records a known rejection in a fresh transaction (fn's own writes are already rolled back). With `release`
 * the key is not pinned: its lease is ended instead, so the same key can run again after the wait.
 */
async function reject<P>(
  c: Context<AppEnv>,
  id: string,
  lease: string,
  err: DomainError,
  opts: IdempotentOptions<P, never>,
  prepared: P | undefined,
  release: boolean,
): Promise<Response> {
  const requestId = c.get('requestId');
  const response = toProblem(err, requestId, { operationId: id });
  const safe = (await response.clone().json()) as Record<string, unknown>;
  delete safe.request_id; // a replay is a new request
  delete safe.operation_id;
  const recorded = await withActor(c.get('deps').db, c.get('actor'), async (tx) => {
    const updated = release
      ? await tx.execute<{ id: string }>(sql`
          update app.api_operations set lease_until = now() - interval '1 second'
          where id = ${id}::uuid and state = 'processing' and lease_until = ${lease}::timestamptz
          returning id`)
      : await tx.execute<{ id: string }>(sql`
          update app.api_operations
          set state = 'rejected', http_status = ${response.status},
              safe_problem = (${JSON.stringify(safe)})::text::jsonb, finished_at = now()
          where id = ${id}::uuid and state = 'processing' and lease_until = ${lease}::timestamptz
          returning id`);
    if (updated[0] === undefined) return false;
    await opts.onReject?.(tx, err, prepared);
    return true;
  });
  return recorded ? response : inProgress(requestId, id);
}
