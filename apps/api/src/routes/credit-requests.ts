import {
  ApproveCreditRequestBody,
  CreditRequestListQuery,
  FreeWorkoutRequestBody,
  RejectCreditRequestBody,
  WithdrawCreditRequestBody,
} from '@omni/api-contract';
import { DomainError, PILOT_TIME_ZONE, STAFF_ROLES, localDateOf } from '@omni/booking-domain';
import { Hono } from 'hono';
import type { AppDeps, AppEnv } from '../app.js';
import { hasPermission, requirePermission } from '../auth/permissions.js';
import { approveCreditRequest, rejectCreditRequest, withdrawCreditRequest } from '../credit-requests/decide.js';
import { requestFreeWorkout } from '../credit-requests/create.js';
import { listCreditRequests, loadCreditRequest } from '../credit-requests/list.js';
import { withActor } from '../db/client.js';
import { idParam, jsonObject, parseBody, parseQuery } from '../http/body.js';
import { ok } from '../http/respond.js';
import { runIdempotent } from '../ops/idempotency.js';
import { nowOf } from './booking-read.js';

// Credit requests (plan 32, Task 4; D291, D303, D311-D314). A trainer, consultant or receptionist asks for a free workout;
// the manager family decides free workouts and the branch manager (and area manager and chain admin) decides no-charge
// cancels, which are filed with the cancel itself (booking/cancel.ts). Every write is idempotent. The role is checked
// here first, before any lookup; the service checks the permission for the request's own kind, and the database checks
// it again. `GET {id}` reads one request through the row policy (a hidden or malformed id is NOT_FOUND; a non-staff
// acting role is STAFF_GRANT_REQUIRED before the lookup).

const STAFF: ReadonlySet<string> = new Set(STAFF_ROLES);

export function creditRequestRoutes(deps: AppDeps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  const base = '/branches/:branch_id/credit-requests';

  routes.post('/branches/:branch_id/members/:id/free-workout-requests', async (c) => {
    const actor = c.get('actor');
    const memberId = idParam(c);
    if (!STAFF.has(actor.role)) throw new DomainError('STAFF_GRANT_REQUIRED');
    const body = parseBody(await jsonObject(c), FreeWorkoutRequestBody);
    requirePermission(actor.role, 'credits.request_free_workout');
    return runIdempotent(c, 'credit_request.free_workout', { member_id: memberId, ...body }, async (tx, operationId) => {
      const id = await requestFreeWorkout(tx, actor, memberId, body, operationId);
      return { status: 201, data: await loadCreditRequest(tx, id) };
    });
  });

  routes.get(base, async (c) => {
    const actor = c.get('actor');
    if (!STAFF.has(actor.role)) throw new DomainError('STAFF_GRANT_REQUIRED');
    const query = parseQuery(c.req.query(), CreditRequestListQuery);
    const requests = await withActor(deps.db, actor, (tx) => listCreditRequests(tx, actor, query));
    return ok(c, { requests });
  });

  routes.get(`${base}/:id`, async (c) => {
    const actor = c.get('actor');
    if (!STAFF.has(actor.role)) throw new DomainError('STAFF_GRANT_REQUIRED');
    const id = idParam(c);
    const request = await withActor(deps.db, actor, (tx) => loadCreditRequest(tx, id));
    return ok(c, request);
  });

  routes.post(`${base}/:id/approve`, async (c) => {
    const actor = c.get('actor');
    const id = idParam(c);
    if (!STAFF.has(actor.role)) throw new DomainError('STAFF_GRANT_REQUIRED');
    const body = parseBody(await jsonObject(c), ApproveCreditRequestBody);
    mayDecideSomething(actor.role);
    return runIdempotent(c, 'credit_request.approve', { id, ...body }, async (tx, operationId) => {
      const today = localDateOf(nowOf(deps), PILOT_TIME_ZONE);
      return { status: 200, data: await approveCreditRequest(tx, actor, id, body, operationId, today) };
    });
  });

  routes.post(`${base}/:id/reject`, async (c) => {
    const actor = c.get('actor');
    const id = idParam(c);
    if (!STAFF.has(actor.role)) throw new DomainError('STAFF_GRANT_REQUIRED');
    const body = parseBody(await jsonObject(c), RejectCreditRequestBody);
    mayDecideSomething(actor.role);
    return runIdempotent(c, 'credit_request.reject', { id, ...body }, async (tx, operationId) => ({
      status: 200,
      data: await rejectCreditRequest(tx, actor, id, body, operationId),
    }));
  });

  routes.post(`${base}/:id/withdraw`, async (c) => {
    const actor = c.get('actor');
    const id = idParam(c);
    if (!STAFF.has(actor.role)) throw new DomainError('STAFF_GRANT_REQUIRED');
    const body = parseBody(await jsonObject(c), WithdrawCreditRequestBody);
    // a role that asks for nothing has nothing to withdraw
    if (!hasPermission(actor.role, 'credits.request_free_workout') && !hasPermission(actor.role, 'credits.request_no_charge')) {
      throw new DomainError('FORBIDDEN');
    }
    return runIdempotent(c, 'credit_request.withdraw', { id, ...body }, async (tx, operationId) => ({
      status: 200,
      data: await withdrawCreditRequest(tx, actor, id, body, operationId),
    }));
  });

  return routes;
}

/** A role that decides neither kind is refused before any lookup; the service checks the request's own kind. */
function mayDecideSomething(role: Parameters<typeof hasPermission>[0]): void {
  if (!hasPermission(role, 'requests.decide_free_workout') && !hasPermission(role, 'requests.decide_no_charge')) {
    throw new DomainError('FORBIDDEN');
  }
}
