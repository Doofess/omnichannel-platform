import type { Localities } from '@omni/api-contract';
import { sql } from 'drizzle-orm';
import { Hono } from 'hono';
import type { AppDeps, AppEnv } from '../app.js';
import { withActor } from '../db/client.js';
import { ok } from '../http/respond.js';

/**
 * The government's list of Israeli localities the staff home address is picked from (D507). Global reference data like
 * the observances: no branch in the path, every signed-in account may read it (a member, staff with no acting role, a
 * pending account), and it does not depend on who asks. Ordered by the Hebrew name in code-point order, then the code.
 */
export function localityRoutes(deps: Pick<AppDeps, 'db'>): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.get('/localities', async (c) => {
    const rows = await withActor(deps.db, c.get('actor'), (tx) =>
      tx.execute<{ code: number; name_he: string; name_en: string | null }>(sql`
        select code::int as code, name_he, name_en
        from app.localities
        order by name_he collate "C", code`),
    );
    const data: Localities = { localities: rows.map((r) => ({ code: r.code, name_he: r.name_he, name_en: r.name_en })) };
    return ok(c, data);
  });

  return routes;
}
