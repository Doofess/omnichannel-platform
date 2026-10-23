import { DomainError } from '@omni/booking-domain';
import { Hono } from 'hono';
import { Temporal } from 'temporal-polyfill';
import type { AppDeps, AppEnv } from '../app.js';
import { dbClock } from '../booking/load.js';
import { withActor, type Tx } from '../db/client.js';
import { jsonObject, parseBody } from '../http/body.js';
import { mapPgError } from '../http/problem.js';
import { ok } from '../http/respond.js';
import { runIdempotent } from '../ops/idempotency.js';
import {
  ChangeSeriesBody,
  CreateSeriesBody,
  StopSeriesBody,
  assertMayUse,
  assertRoleMayUse,
  changeSeries,
  createSeries,
  listSeries,
  stopSeries,
} from '../standing/series.js';
import { profileOr404 } from './provider-availability.js';

// Every effect of these commands is in their transaction, so a deadlock between two overlapping inserts is rerun.
const DB_ONLY = { retryTransientDb: true } as const;

// Standing weekly appointments (plan 8, Task 6; D188, D191): a trainer's recurring slots for one trainee. The writes
// live in standing/series.ts; each runs through runIdempotent, so a replayed key returns the first answer.

export function standingSeriesRoutes(deps: AppDeps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  const base = '/branches/:branch_id/providers/:profile_id/standing-series';

  // An injected clock (tests) stands in for the database clock, as in the booking routes.
  const clockOf = (tx: Tx) => async (): Promise<Temporal.Instant> =>
    deps.now !== undefined ? Temporal.Instant.fromEpochMilliseconds(deps.now().getTime()) : dbClock(tx);

  routes.get(base, async (c) => {
    const actor = c.get('actor');
    assertRoleMayUse(actor);
    const data = await withActor(deps.db, actor, async (tx) => {
      const profile = await profileOr404(tx, actor.branchId!, c.req.param('profile_id'));
      await assertMayUse(tx, actor, profile);
      return listSeries(tx, profile, clockOf(tx));
    });
    return ok(c, data);
  });

  routes.post(base, async (c) => {
    const body = parseBody(await jsonObject(c), CreateSeriesBody);
    const actor = c.get('actor');
    const profileId = c.req.param('profile_id');
    return runIdempotent(c, 'standing_series.create', { profile_id: profileId, ...body }, async (tx, operationId) => {
      try {
        assertRoleMayUse(actor);
        const profile = await profileOr404(tx, actor.branchId!, profileId);
        return { status: 201, data: await createSeries({ tx, actor, profile, operationId, clock: clockOf(tx) }, body) };
      } catch (err) {
        throw err instanceof DomainError ? err : mapPgError(err);
      }
    }, DB_ONLY);
  });

  routes.put(`${base}/:series_id`, async (c) => {
    const body = parseBody(await jsonObject(c), ChangeSeriesBody);
    const actor = c.get('actor');
    const profileId = c.req.param('profile_id');
    const seriesId = c.req.param('series_id');
    return runIdempotent(
      c,
      'standing_series.change',
      { profile_id: profileId, series_id: seriesId, ...body },
      async (tx, operationId) => {
        try {
          assertRoleMayUse(actor);
          const profile = await profileOr404(tx, actor.branchId!, profileId);
          return { status: 200, data: await changeSeries({ tx, actor, profile, operationId, clock: clockOf(tx) }, seriesId, body) };
        } catch (err) {
          throw err instanceof DomainError ? err : mapPgError(err);
        }
      },
      DB_ONLY,
    );
  });

  routes.post(`${base}/:series_id/stop`, async (c) => {
    const body = parseBody(await jsonObject(c), StopSeriesBody);
    const actor = c.get('actor');
    const profileId = c.req.param('profile_id');
    const seriesId = c.req.param('series_id');
    return runIdempotent(
      c,
      'standing_series.stop',
      { profile_id: profileId, series_id: seriesId, ...body },
      async (tx, operationId) => {
        try {
          assertRoleMayUse(actor);
          const profile = await profileOr404(tx, actor.branchId!, profileId);
          return { status: 200, data: await stopSeries({ tx, actor, profile, operationId, clock: clockOf(tx) }, seriesId, body) };
        } catch (err) {
          throw err instanceof DomainError ? err : mapPgError(err);
        }
      },
      DB_ONLY,
    );
  });

  return routes;
}
