import { LinkCoupleBody, UnlinkCoupleBody } from '@omni/api-contract';
import { DomainError, PILOT_TIME_ZONE, localDateOf } from '@omni/booking-domain';
import { Hono } from 'hono';
import type { Context } from 'hono';
import type { AppDeps, AppEnv } from '../app.js';
import { linkCouple, loadCouple, unlinkCouple } from '../couples/link.js';
import { withActor } from '../db/client.js';
import { UUID, jsonObject, parseBody } from '../http/body.js';
import { ok } from '../http/respond.js';
import { runIdempotent } from '../ops/idempotency.js';
import { nowOf } from './booking-read.js';
import { requirePermission } from '../auth/permissions.js';

// Couple link, unlink and the couple read (plan 15, Task 3; plan 33, Task 2; D224-D227, D315, D323). Linking and unlinking
// are consultant and manager-family commands (members.couples), whatever the body says; branch staff and either partner
// may read a couple (row policies decide).

function coupleIdParam(c: Context<AppEnv>): string {
  const id = c.req.param('couple_id') ?? '';
  if (!UUID.test(id)) throw new DomainError('NOT_FOUND');
  return id.toLowerCase();
}

export function coupleRoutes(deps: AppDeps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.post('/branches/:branch_id/couples', async (c) => {
    const actor = c.get('actor');
    requirePermission(actor.role, 'members.couples');
    const body = parseBody(await jsonObject(c), LinkCoupleBody);
    return runIdempotent(c, 'couple.link', body, async (tx, operationId) => {
      const today = localDateOf(nowOf(deps), PILOT_TIME_ZONE);
      return { status: 201, data: await linkCouple(tx, actor, body, operationId, today) };
    });
  });

  routes.post('/branches/:branch_id/couples/:couple_id/unlink', async (c) => {
    const actor = c.get('actor');
    const id = coupleIdParam(c);
    requirePermission(actor.role, 'members.couples');
    const body = parseBody(await jsonObject(c), UnlinkCoupleBody);
    return runIdempotent(c, 'couple.unlink', { couple_id: id, ...body }, async (tx, operationId) => {
      const today = localDateOf(nowOf(deps), PILOT_TIME_ZONE);
      return { status: 200, data: await unlinkCouple(tx, actor, id, body, operationId, today) };
    });
  });

  routes.get('/branches/:branch_id/couples/:couple_id', async (c) => {
    const actor = c.get('actor');
    const id = coupleIdParam(c);
    return ok(c, await withActor(deps.db, actor, (tx) => loadCouple(tx, actor, id)));
  });

  return routes;
}
