import { sql } from 'drizzle-orm';
import { withWorker, type WorkerDb } from './db.js';

// The sweeps step (phone sign-in server plan, Task 1): housekeeping for tables the routes only append to. Later tasks
// add their own counts here. A failing sweep is the step's error and is retried on the next pass.

export type SweepCounts = { limitEvents: number };

/** Removes public limit events older than the longest window (24 hours), at most `limit` per pass. */
export async function runSweeps(db: WorkerDb, limit = 500): Promise<SweepCounts> {
  return withWorker(db, async (tx) => {
    const rows = await tx.execute<{ removed: number }>(sql`select app.public_limit_sweep(${limit}::int) as removed`);
    return { limitEvents: Number(rows[0]?.removed ?? 0) };
  });
}
