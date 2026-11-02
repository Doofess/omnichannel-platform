import { CreatePriceBody, RetirePriceBody, UpdatePriceBody } from '@omni/api-contract';
import { Hono } from 'hono';
import type { AppDeps, AppEnv } from '../app.js';
import { requirePermission } from '../auth/permissions.js';
import { withActor } from '../db/client.js';
import { idParam, jsonObject, parseBody } from '../http/body.js';
import { ok } from '../http/respond.js';
import { runIdempotent } from '../ops/idempotency.js';
import { createPrice, listPrices, retirePrice, updatePrice } from '../sales/prices.js';

// The branch package price list (plan 31, Task 4; D294, D310). Staff who sell or read the list see the live entries;
// only the chain admin (price_list.edit) adds, changes or retires them. The permission comes first, then the body.

export function priceListRoutes(deps: AppDeps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.get('/branches/:branch_id/price-list', async (c) => {
    const actor = c.get('actor');
    requirePermission(actor.role, 'price_list.read');
    const prices = await withActor(deps.db, actor, (tx) => listPrices(tx, actor));
    return ok(c, { prices });
  });

  routes.post('/branches/:branch_id/price-list', async (c) => {
    const actor = c.get('actor');
    requirePermission(actor.role, 'price_list.edit');
    const body = parseBody(await jsonObject(c), CreatePriceBody);
    return runIdempotent(c, 'price.create', body, async (tx, operationId) => ({
      status: 201,
      data: await createPrice(tx, actor, body, operationId),
    }));
  });

  routes.patch('/branches/:branch_id/price-list/:id', async (c) => {
    const actor = c.get('actor');
    const id = idParam(c);
    requirePermission(actor.role, 'price_list.edit');
    const body = parseBody(await jsonObject(c), UpdatePriceBody);
    return runIdempotent(c, 'price.update', { price_id: id, ...body }, async (tx, operationId) => ({
      status: 200,
      data: await updatePrice(tx, actor, id, body, operationId),
    }));
  });

  routes.post('/branches/:branch_id/price-list/:id/retire', async (c) => {
    const actor = c.get('actor');
    const id = idParam(c);
    requirePermission(actor.role, 'price_list.edit');
    const body = parseBody(await jsonObject(c), RetirePriceBody);
    return runIdempotent(c, 'price.retire', { price_id: id, ...body }, async (tx, operationId) => ({
      status: 200,
      data: await retirePrice(tx, actor, id, body, operationId),
    }));
  });

  return routes;
}
