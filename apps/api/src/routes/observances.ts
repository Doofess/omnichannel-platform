import type { ObservancesResponse } from '@omni/api-contract';
import { DomainError } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { Hono } from 'hono';
import type { AppDeps, AppEnv } from '../app.js';
import { withActor } from '../db/client.js';
import { ok } from '../http/respond.js';

/**
 * Israeli holidays and memorial days (plan 22, ruling 13, D212). Global reference data: no branch in the path, every
 * signed-in role may read it, only scope `israel` is returned, and the range is at most 400 days. Display only: nothing
 * here is read by hours, availability or booking.
 */
const MAX_DAYS = 400;

/** A real calendar date as YYYY-MM-DD, or undefined. */
function civilDay(raw: string | undefined): number | undefined {
  if (raw === undefined || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return undefined;
  const ms = Date.parse(`${raw}T00:00:00Z`);
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== raw) return undefined;
  return ms / 86_400_000;
}

export function observanceRoutes(deps: Pick<AppDeps, 'db'>): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.get('/observances', async (c) => {
    const from = c.req.query('from');
    const to = c.req.query('to');
    const a = civilDay(from);
    const b = civilDay(to);
    if (a === undefined || b === undefined || b < a || b - a + 1 > MAX_DAYS) throw new DomainError('INVALID_REQUEST');
    const rows = await withActor(deps.db, c.get('actor'), (tx) =>
      tx.execute<{ key: string; starts_on: string; ends_on: string; shift: string; show_hebrew_date: boolean }>(sql`
        select key, starts_on::text as starts_on, ends_on::text as ends_on, shift, show_hebrew_date
        from app.observances
        where scope = 'israel' and starts_on <= ${to}::date and ends_on >= ${from}::date
        order by starts_on, key`),
    );
    const data: ObservancesResponse = {
      observances: rows.map((r) => ({
        key: r.key,
        starts_on: r.starts_on,
        ends_on: r.ends_on,
        shift: r.shift as ObservancesResponse['observances'][number]['shift'],
        show_hebrew_date: r.show_hebrew_date,
      })),
    };
    return ok(c, data);
  });

  return routes;
}
