import { DomainError } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { Hono } from 'hono';
import type { AppDeps, AppEnv } from '../app.js';
import { withActor } from '../db/client.js';
import { ok } from '../http/respond.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface OperationRow extends Record<string, unknown> {
  id: string;
  state: string;
  http_status: number | null;
  result: string | null;
  past_replay: boolean;
}

/** `GET /operations/:id`. RLS limits the lookup to the caller's own operations; anything else is a 404. */
export function operationsRoutes(deps: Pick<AppDeps, 'db'>): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  routes.get('/:id', async (c) => {
    const id = c.req.param('id');
    if (!UUID.test(id)) throw new DomainError('NOT_FOUND');
    const rows = await withActor(deps.db, c.get('actor'), (tx) =>
      tx.execute<OperationRow>(sql`
        select id, state, http_status, result_reference::text as result, replay_until < now() as past_replay
        from app.api_operations where id = ${id}::uuid`),
    );
    const row = rows[0];
    if (row === undefined) throw new DomainError('NOT_FOUND');
    if (row.past_replay || row.state === 'expired') return ok(c, { id: row.id, state: 'expired' });
    const data: Record<string, unknown> = { id: row.id, state: row.state };
    if (row.http_status !== null) data.http_status = row.http_status;
    if (row.state === 'succeeded' && row.result !== null) data.result = JSON.parse(row.result) as unknown;
    return ok(c, data);
  });
  return routes;
}
