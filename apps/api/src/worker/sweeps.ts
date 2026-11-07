import { sql } from 'drizzle-orm';
import { withWorker, type WorkerDb } from './db.js';

// The sweeps step (phone sign-in server plan): housekeeping for tables the routes only append to, and for rows a
// crashed request left behind. Later tasks add their own counts here. A failing sweep is the step's error and is
// retried on the next pass.

export type SweepCounts = { limitEvents: number; orphanUsers: number };

/**
 * Removes public limit events older than the longest window (24 hours) and Auth users made for a sign-in that never got
 * an account (an hour old, synthetic email, no app account), at most `limit` of each per pass.
 */
export async function runSweeps(db: WorkerDb, limit = 500): Promise<SweepCounts> {
  return withWorker(db, async (tx) => {
    const events = await tx.execute<{ removed: number }>(sql`select app.public_limit_sweep(${limit}::int) as removed`);
    const users = await tx.execute<{ removed: number }>(sql`select app.orphan_auth_users_sweep(${limit}::int) as removed`);
    return { limitEvents: Number(events[0]?.removed ?? 0), orphanUsers: Number(users[0]?.removed ?? 0) };
  });
}
