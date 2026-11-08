import { DeskApproveBody } from '@omni/api-contract';
import { DomainError } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppDeps, AppEnv } from '../app.js';
import { withActor, type Tx } from '../db/client.js';
import { idParam, jsonObject, optionalJsonObject, parseBody } from '../http/body.js';
import { mapPgError } from '../http/problem.js';
import { ok } from '../http/respond.js';
import { runIdempotent } from '../ops/idempotency.js';
import { requirePermission } from '../auth/permissions.js';
import type { ActingRole } from '../db/client.js';

// D201, D378: a person who cannot receive a WhatsApp code is signed in at the branch desk; a receptionist or manager
// checks their ID in person, lists the open requests and approves one with the reference the person reads out. The
// person's own side is the desk-sign-in routes (desk-sign-in.ts). The decisions are made by the app.desk_* functions
// (final authority on the role, the registry and the races); the routes only carry the calls and the idempotency.

const NO_BODY = z.strictObject({});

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
      // Only an open sign_in request can be approved, with the typed reference. The kind is read from the staff list (the
      // table itself is closed to the API); a request that is not listed, or is not a sign_in request, is closed.
      const kinds = await tx.execute<{ kind: string }>(sql`select kind from app.desk_requests_open() where id = ${id}::uuid`);
      if (kinds[0]?.kind !== 'sign_in') throw new DomainError('DESK_REQUEST_CLOSED');
      const data = await callJson(
        tx,
        sql`select app.desk_sign_in_approve(${id}::uuid, ${body.reference ?? null}, ${body.member_id}::uuid, ${body.staff_id}::uuid) as r`,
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
