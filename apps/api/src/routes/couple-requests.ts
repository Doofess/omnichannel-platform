import { CreateCoupleRequestBody, DeskAnswerCoupleRequestBody, WithdrawCoupleRequestBody } from '@omni/api-contract';
import { DomainError } from '@omni/booking-domain';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppDeps, AppEnv } from '../app.js';
import {
  answerAtDesk,
  answerOwnRequest,
  createCoupleRequest,
  listOwnRequests,
  withdrawCoupleRequest,
} from '../couples/requests.js';
import { withActor } from '../db/client.js';
import { idParam, jsonObject, optionalJsonObject, parseBody } from '../http/body.js';
import { ok } from '../http/respond.js';
import { runIdempotent } from '../ops/idempotency.js';

// Couple link requests (plan 21, Task 7; rulings 7-10, D201). Consultants and managers ask and withdraw; a member answers
// their own side; a receptionist or manager records a member's answer given at the desk. Every write is idempotent. The
// roles are checked here first; the database function behind the answers checks them again.

export function coupleRequestRoutes(deps: AppDeps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  const base = '/branches/:branch_id/couple-requests';
  const mine = '/branches/:branch_id/me/couple-requests';

  routes.post(base, async (c) => {
    const actor = c.get('actor');
    if (actor.role !== 'consultant' && actor.role !== 'manager') throw new DomainError('FORBIDDEN');
    const body = parseBody(await jsonObject(c), CreateCoupleRequestBody);
    return runIdempotent(c, 'couple_request.create', body, async (tx) => ({
      status: 201,
      data: await createCoupleRequest(tx, actor, body),
    }));
  });

  routes.post(`${base}/:id/withdraw`, async (c) => {
    const actor = c.get('actor');
    const id = idParam(c);
    if (actor.role !== 'consultant' && actor.role !== 'manager') throw new DomainError('FORBIDDEN');
    const body = parseBody(await jsonObject(c), WithdrawCoupleRequestBody);
    return runIdempotent(c, 'couple_request.withdraw', { id, ...body }, async (tx) => ({
      status: 200,
      data: await withdrawCoupleRequest(tx, actor, id, body),
    }));
  });

  routes.post(`${base}/:id/desk-answer`, async (c) => {
    const actor = c.get('actor');
    const id = idParam(c);
    if (actor.role !== 'receptionist' && actor.role !== 'manager') throw new DomainError('FORBIDDEN');
    const body = parseBody(await jsonObject(c), DeskAnswerCoupleRequestBody);
    return runIdempotent(c, 'couple_request.desk_answer', { id, ...body }, async (tx, operationId) => ({
      status: 200,
      data: await answerAtDesk(tx, actor, id, body, operationId),
    }));
  });

  routes.get(mine, async (c) => {
    const actor = c.get('actor');
    if (actor.role !== 'member') throw new DomainError('FORBIDDEN');
    return ok(c, await withActor(deps.db, actor, (tx) => listOwnRequests(tx, actor)));
  });

  for (const [verb, choice] of [['confirm', 'confirmed'], ['decline', 'declined']] as const) {
    routes.post(`${mine}/:id/${verb}`, async (c) => {
      const actor = c.get('actor');
      const id = idParam(c);
      if (actor.role !== 'member') throw new DomainError('FORBIDDEN');
      // the body is empty; anything else is refused like any strict body
      parseBody(await optionalJsonObject(c), z.strictObject({}));
      return runIdempotent(c, `couple_request.${verb}`, { id }, async (tx, operationId) => ({
        status: 200,
        data: await answerOwnRequest(tx, actor, id, choice, operationId),
      }));
    });
  }

  return routes;
}
