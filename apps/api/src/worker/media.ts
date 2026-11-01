import { sql } from 'drizzle-orm';
import type { ObjectStore } from '../media/store.js';
import { withWorker, type WorkerClock, type WorkerDb } from './db.js';

// The media cleanup step (plan 16, Task 3; D230): removes the stored files of retired rows and of uploads never attached
// within 24 hours, then marks the rows removed. The candidate rows stay locked (SKIP LOCKED) for the whole transaction,
// so two passes do not take the same ones and an attach in flight (it locks the row first) is skipped, not raced. If the
// store fails the transaction rolls back and the rows are found again on the next pass; the error is the step's error.

export async function cleanMedia(
  db: WorkerDb,
  store: ObjectStore,
  clock: WorkerClock,
  limit = 100,
): Promise<{ removed: number }> {
  return withWorker(db, async (tx) => {
    const rows = await tx.execute<{ id: string; object_path: string }>(
      sql`select id::text, object_path from app.media_cleanup_candidates(${limit})`,
    );
    if (rows.length === 0) return { removed: 0 };
    await store.remove(rows.map((r) => r.object_path));
    const now = await clock(tx);
    await tx.execute(sql`
      update app.media_objects set state = 'removed', removed_at = ${now.toString()}::timestamptz
      where id in (${sql.join(rows.map((r) => sql`${r.id}::uuid`), sql`, `)})`);
    return { removed: rows.length };
  });
}
