import { sql } from 'drizzle-orm';
import { withWorker, type WorkerDb } from './db.js';

// The sweeps step (phone sign-in server plan): housekeeping for tables the routes only append to, and for rows a
// crashed request left behind. Later tasks add their own counts here. A failing sweep is the step's error and is
// retried on the next pass.

export type SweepCounts = { limitEvents: number; orphanUsers: number; expiredSessions: number; tourGuestsErased: number };

/**
 * Removes public limit events older than the longest window (24 hours), Auth users made for a sign-in that never got
 * an account (an hour old, synthetic email, no app account), and the Auth sessions of expired or revoked session rows
 * (their push tokens go too once the account has no live session), and clears the guest name, phone and cancel note of
 * tours that ended 90 days ago (D398), at most `limit` of each per pass.
 */
export async function runSweeps(db: WorkerDb, limit = 500): Promise<SweepCounts> {
  return withWorker(db, async (tx) => {
    const events = await tx.execute<{ removed: number }>(sql`select app.public_limit_sweep(${limit}::int) as removed`);
    const users = await tx.execute<{ removed: number }>(sql`select app.orphan_auth_users_sweep(${limit}::int) as removed`);
    const sessions = await tx.execute<{ removed: number }>(sql`select app.sessions_expire_sweep(${limit}::int) as removed`);
    const tours = await tx.execute<{ erased: number }>(sql`select app.tour_guest_erase_sweep(${limit}::int) as erased`);
    return {
      limitEvents: Number(events[0]?.removed ?? 0),
      orphanUsers: Number(users[0]?.removed ?? 0),
      expiredSessions: Number(sessions[0]?.removed ?? 0),
      tourGuestsErased: Number(tours[0]?.erased ?? 0),
    };
  });
}
