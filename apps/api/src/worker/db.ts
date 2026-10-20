import { sql } from 'drizzle-orm';
import type { Temporal } from 'temporal-polyfill';
import { dbClock } from '../booking/load.js';
import { createDb, type Db, type Tx } from '../db/client.js';

export type WorkerDb = Db;
/** The worker's clock: read after the row locks it protects, never a pass-level snapshot (X5). */
export type WorkerClock = (tx: Tx) => Promise<Temporal.Instant>;

export function workerDatabaseUrl(source: Record<string, string | undefined> = process.env): string {
  const url = source['WORKER_DATABASE_URL'];
  if (url === undefined || url === '') throw new Error('WORKER_DATABASE_URL is required');
  return url;
}

/** A connection as `app_worker_authenticator`; `withWorker` switches to `app_worker` inside each transaction. */
export function createWorkerDb(url: string, opts: { max?: number } = {}): WorkerDb {
  return createDb(url, opts);
}

/** One transaction as `app_worker` (transaction-local role, like `withActor` for the API). */
export async function withWorker<T>(db: WorkerDb, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role app_worker`);
    return fn(tx);
  });
}

/** The database clock (`clock_timestamp()`). */
export const dbWorkerClock: WorkerClock = (tx) => dbClock(tx);
