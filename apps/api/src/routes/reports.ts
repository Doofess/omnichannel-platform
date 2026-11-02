import { MonthlyQuery } from '@omni/api-contract';
import { Hono } from 'hono';
import type { AppDeps, AppEnv } from '../app.js';
import { requirePermission } from '../auth/permissions.js';
import { withActor } from '../db/client.js';
import { parseQuery } from '../http/body.js';
import { ok } from '../http/respond.js';
import { monthlyTotals } from '../sales/history.js';

// Branch reports (plan 31, Task 6; D295). The manager family reads the sales of its branch per month
// (reports.branch_totals); the permission comes first, then the query.

export function reportRoutes(deps: AppDeps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.get('/branches/:branch_id/reports/monthly', async (c) => {
    const actor = c.get('actor');
    requirePermission(actor.role, 'reports.branch_totals');
    const query = parseQuery(c.req.query(), MonthlyQuery);
    return ok(c, await withActor(deps.db, actor, (tx) => monthlyTotals(tx, actor, query)));
  });

  return routes;
}
