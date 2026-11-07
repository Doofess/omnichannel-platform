import { DeskApproveBody, DeskRequestBody, PHONE_E164 } from '@omni/api-contract';
import { DomainError } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppDeps, AppEnv } from '../app.js';
import { withActor, type Tx } from '../db/client.js';
import { idParam, jsonObject, optionalJsonObject, parseBody, stringField } from '../http/body.js';
import { mapPgError, RetryableError } from '../http/problem.js';
import { ok } from '../http/respond.js';
import { runIdempotent } from '../ops/idempotency.js';
import { requirePermission } from '../auth/permissions.js';
import type { ActingRole } from '../db/client.js';

// D201: a member whose WhatsApp code never arrives asks the branch desk; a receptionist or manager confirms the
// person in person and approves. The decisions are made by the app.desk_request_* functions (final authority on the
// role, the registry and the races); the routes only carry the calls, the idempotency and the rate limit.

const NO_BODY = z.strictObject({});
const OPENS_PER_10_MIN = 5;
const RETRY_AFTER_SECONDS = 60;

/** Runs one SQL function and answers its jsonb; a business rule raised in SQL becomes its section 6 code. */
async function callJson(tx: Tx, query: ReturnType<typeof sql>): Promise<Record<string, unknown>> {
  try {
    const rows = await tx.execute<{ r: Record<string, unknown> | null }>(query);
    const r = rows[0]?.r;
    if (r === null || r === undefined) throw new DomainError('TEMPORARILY_UNAVAILABLE');
    return r;
  } catch (err) {
    throw err instanceof DomainError ? err : mapPgError(err);
  }
}

interface ListedRow extends Record<string, unknown> {
  id: string;
  phone_e164: string;
  requested_at: Date | string;
  reference: string;
  member_id: string | null;
  member_name: string | null;
  staff_id: string | null;
  staff_name: string | null;
  version: number;
  kind: string;
  client: string | null;
}

const iso = (v: Date | string): string => (v instanceof Date ? v.toISOString() : new Date(v).toISOString());

/**
 * The member's side, mounted at /auth/desk-verification behind the auth middleware (an account route): open a
 * request for the caller's own account and withdraw it. Every outcome of `open` is the same for a registered and an
 * unregistered number (D181): the route never reads the registry.
 */
export function deskRequestRoutes(_deps: Pick<AppDeps, 'db'>): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.post('/', async (c) => {
    const raw = await jsonObject(c);
    // By hand first: a malformed number is PHONE_INVALID, before the rest of the body is looked at.
    if (!PHONE_E164.test(stringField(raw, 'phone_e164'))) throw new DomainError('PHONE_INVALID');
    const body = parseBody(raw, DeskRequestBody);
    return runIdempotent(c, 'desk_request.open', body, async (tx) => {
      // Counted before the call; this request's own operation row is already recorded and counts itself.
      const recent = await tx.execute<{ n: number }>(sql`
        select count(*)::int as n from app.api_operations
        where request_principal_id = app.ctx_account() and operation_kind = 'desk_request.open'
          and created_at > now() - interval '10 minutes'`);
      if ((recent[0]?.n ?? 0) > OPENS_PER_10_MIN) throw new RetryableError('RATE_LIMITED', RETRY_AFTER_SECONDS);

      const data = await callJson(
        tx,
        sql`select app.desk_request_open(${body.branch_id}::uuid, ${body.phone_e164}) as r`,
      );
      return { status: 201, data };
    });
  });

  routes.post('/withdraw', async (c) => {
    parseBody(await optionalJsonObject(c), NO_BODY);
    return runIdempotent(c, 'desk_request.withdraw', {}, async (tx) => {
      try {
        await tx.execute(sql`select app.desk_request_withdraw()`);
      } catch (err) {
        throw err instanceof DomainError ? err : mapPgError(err);
      }
      return { status: 200, data: { state: 'withdrawn' } };
    });
  });

  return routes;
}

/**
 * The staff side, mounted at /branches/:branch_id/desk-verifications. The acting-role middleware has already shown a
 * live grant for the claimed role in this branch; only a receptionist or a manager may go on (anything else is
 * STAFF_GRANT_REQUIRED), and the functions check the role and the write grant again.
 */
export function deskStaffRoutes(deps: Pick<AppDeps, 'db'>): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  const PATH = '/branches/:branch_id/desk-verifications';

  const requireDeskRole = (c: { get: (k: 'actor') => { role: ActingRole } }): void =>
    requirePermission(c.get('actor').role, 'members.desk_verify', 'STAFF_GRANT_REQUIRED');

  routes.get(PATH, async (c) => {
    requireDeskRole(c);
    const actor = c.get('actor');
    const rows = await withActor(deps.db, actor, async (tx) => {
      try {
        return await tx.execute<ListedRow>(sql`
          select id, phone_e164, requested_at, reference, member_id, member_name, staff_id, staff_name,
                 version::int as version, kind, client
          from app.desk_requests_open()`);
      } catch (err) {
        throw err instanceof DomainError ? err : mapPgError(err);
      }
    });
    return ok(c, {
      items: rows.map((r) => ({
        id: r.id,
        phone_e164: r.phone_e164,
        requested_at: iso(r.requested_at),
        reference: r.reference,
        member: r.member_id === null ? null : { id: r.member_id, display_name: r.member_name ?? '' },
        staff: r.staff_id === null ? null : { id: r.staff_id, display_name: r.staff_name ?? '' },
        version: r.version,
        kind: r.kind,
        client: r.client,
      })),
    });
  });

  routes.post(`${PATH}/:id/approve`, async (c) => {
    requireDeskRole(c);
    const id = idParam(c);
    const body = parseBody(await jsonObject(c), DeskApproveBody);
    return runIdempotent(c, 'desk_request.approve', { id, ...body }, async (tx) => {
      // A sign-in request is approved with the typed reference, by its own function. The kind is read from the staff
      // list (the table itself is closed to the API); a request that is not listed goes to the attach function, which
      // answers DESK_REQUEST_CLOSED.
      const kinds = await tx.execute<{ kind: string }>(sql`select kind from app.desk_requests_open() where id = ${id}::uuid`);
      if (kinds[0]?.kind === 'sign_in') {
        const data = await callJson(
          tx,
          sql`select app.desk_sign_in_approve(${id}::uuid, ${body.reference ?? null}, ${body.member_id}::uuid, ${body.staff_id}::uuid) as r`,
        );
        return { status: 200, data };
      }
      const data = await callJson(
        tx,
        sql`select app.desk_request_approve(${id}::uuid, ${body.member_id}::uuid, ${body.staff_id}::uuid) as r`,
      );
      return { status: 200, data };
    });
  });

  routes.post(`${PATH}/:id/decline`, async (c) => {
    requireDeskRole(c);
    const id = idParam(c);
    parseBody(await optionalJsonObject(c), NO_BODY);
    return runIdempotent(c, 'desk_request.decline', { id }, async (tx) => {
      const data = await callJson(tx, sql`select app.desk_request_decline(${id}::uuid) as r`);
      return { status: 200, data };
    });
  });

  return routes;
}
