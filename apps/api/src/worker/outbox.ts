import { nextRetryAt } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import type { Tx } from '../db/client.js';
import { dbWorkerClock, withWorker, type WorkerClock, type WorkerDb } from './db.js';
import { HANDLERS, WorkerError, type Handlers, type OutboxEvent } from './handlers.js';

// The outbox worker (plan 4, Task 3; §2.5, X3, X5). Each event is processed in its own transaction: the row is claimed
// with FOR UPDATE SKIP LOCKED, the handler does its work, and the row is marked processed, all or nothing. A throw rolls
// all of it back; a second transaction then records the failure (attempts + 1, the backoff, or `failed`). There are no
// lease columns for the outbox: the row lock is the claim, and a crashed process releases it with its connection.

type EventRow = {
  id: string;
  organization_id: string;
  branch_id: string;
  aggregate_kind: string;
  aggregate_id: string;
  aggregate_version: number;
  event_kind: string;
  payload_version: number;
  payload: Record<string, unknown>;
  occurred_at: string;
  available_at: string;
};

const TS = sql.raw(`'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'`);

/** Claims one pending, due event, or nothing (another worker holds it, or it is no longer due). */
async function claim(tx: Tx, id: string, clock: WorkerClock): Promise<{ event: OutboxEvent; now: Temporal.Instant } | null> {
  const rows = await tx.execute<EventRow>(sql`
    select id::text as id, organization_id::text as organization_id, branch_id::text as branch_id, aggregate_kind,
           aggregate_id::text as aggregate_id, aggregate_version::int as aggregate_version, event_kind,
           payload_version::int as payload_version, payload, to_char(occurred_at at time zone 'UTC', ${TS}) as occurred_at,
           to_char(available_at at time zone 'UTC', ${TS}) as available_at
    from app.outbox_events where id = ${id}::uuid and state = 'pending'
    for update skip locked`);
  const row = rows[0];
  if (row === undefined) return null;
  const now = await clock(tx); // after the lock: time spent waiting for it counts (X5)
  if (Temporal.Instant.compare(Temporal.Instant.from(row.available_at), now) > 0) return null;
  const event: OutboxEvent = {
    id: row.id,
    organizationId: row.organization_id,
    branchId: row.branch_id,
    aggregateKind: row.aggregate_kind,
    aggregateId: row.aggregate_id,
    aggregateVersion: row.aggregate_version,
    eventKind: row.event_kind,
    payloadVersion: row.payload_version,
    payload: row.payload,
    occurredAt: Temporal.Instant.from(row.occurred_at),
  };
  return { event, now };
}

/** attempts+1 and the next retry, or `failed` once the tries run out; the caller holds the row lock. */
async function recordFailure(tx: Tx, id: string, code: string, clock: WorkerClock): Promise<void> {
  const rows = await tx.execute<{ attempts: number }>(sql`
    select attempts::int as attempts from app.outbox_events where id = ${id}::uuid`);
  const attempts = (rows[0]?.attempts ?? 0) + 1;
  const retryAt = nextRetryAt('outbox', attempts, await clock(tx));
  if (retryAt === null) {
    await tx.execute(sql`
      update app.outbox_events set attempts = ${attempts}::int, state = 'failed', last_error_code = ${code}
      where id = ${id}::uuid`);
  } else {
    await tx.execute(sql`
      update app.outbox_events set attempts = ${attempts}::int, available_at = ${retryAt.toString()}::timestamptz,
             last_error_code = ${code}
      where id = ${id}::uuid`);
  }
}

function errorCode(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^[A-Za-z0-9_.-]{1,64}$/.test(code) ? code : 'HANDLER_ERROR';
}

/**
 * One pass over due events. `clock` is read inside each transaction after the row lock (X5). `runId` names the pass for
 * logs and the reminder emitter; the outbox itself keeps no lease. `opts.branchId` scopes the pass (tests share a
 * database with other files); `opts.handlers` replaces the map (fault injection).
 */
export async function processOutbox(
  db: WorkerDb,
  clock: WorkerClock = dbWorkerClock,
  _runId = '',
  limit = 50,
  opts: { handlers?: Handlers | undefined; branchId?: string | undefined } = {},
): Promise<{ processed: number; failed: number }> {
  const handlers = opts.handlers ?? HANDLERS;
  const candidates = await withWorker(db, async (tx) => {
    const now = await clock(tx);
    const rows = await tx.execute<{ id: string }>(sql`
      select id::text as id from app.outbox_events
      where state = 'pending' and available_at <= ${now.toString()}::timestamptz
        and (${opts.branchId ?? null}::uuid is null or branch_id = ${opts.branchId ?? null}::uuid)
      order by available_at, id limit ${limit}`);
    return rows.map((r) => r.id);
  });

  let processed = 0;
  let failed = 0;
  for (const id of candidates) {
    // an error outside the handler's savepoint (the processed update, the commit) rolls everything back; it is then
    // recorded in a transaction of its own, so a poison event still goes through backoff and the try limit
    const outcome = await withWorker(db, async (tx) => {
      const claimed = await claim(tx, id, clock);
      if (claimed === null) return 'skipped' as const;
      const { event, now } = claimed;
      try {
        // the handler's writes live in a savepoint: a failure undoes them while this transaction keeps the row lock,
        // so the attempt is recorded before any other worker can claim the event (Codex T3 #1)
        await tx.transaction(async (sp) => {
          const handler = handlers[event.eventKind];
          if (handler === undefined) throw new WorkerError('UNKNOWN_EVENT_KIND');
          await handler({ tx: sp, event, now, clock });
        });
      } catch (err) {
        await recordFailure(tx, id, errorCode(err), clock);
        return 'failed' as const;
      }
      await tx.execute(sql`
        update app.outbox_events set state = 'processed', processed_at = ${now.toString()}::timestamptz
        where id = ${id}::uuid`);
      return 'processed' as const;
    }).catch(async (err: unknown) => {
      await withWorker(db, async (tx) => {
        const locked = await tx.execute(sql`
          select 1 from app.outbox_events where id = ${id}::uuid and state = 'pending' for update skip locked`);
        if (locked.length > 0) await recordFailure(tx, id, errorCode(err), clock);
      }).catch(() => undefined); // the next pass retries; nothing more to do here
      return 'failed' as const;
    });
    if (outcome === 'processed') processed += 1;
    if (outcome === 'failed') failed += 1;
  }
  return { processed, failed };
}
