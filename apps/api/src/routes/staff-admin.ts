import {
  CreateStaffBody,
  DeactivateStaffBody,
  PHONE_E164,
  RevokeSessionsBody,
  StaffRolesBody,
  UpdateStaffDetailsBody,
  UpdateStaffNamesBody,
  type SessionsRevoked,
} from '@omni/api-contract';
import { DomainError, PILOT_TIME_ZONE, localDateOf } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { Hono } from 'hono';
import type { AppDeps, AppEnv } from '../app.js';
import { requirePermission } from '../auth/permissions.js';
import { withActor } from '../db/client.js';
import { idParam, jsonObject, parseBody, stringField } from '../http/body.js';
import { ok } from '../http/respond.js';
import { runIdempotent } from '../ops/idempotency.js';
import { checkRawNames } from '../members/names.js';
import {
  assertMayGrantAll,
  changeStaffRoles,
  createStaff,
  deactivateStaff,
  listStaff,
  updateStaffDetails,
  updateStaffNames,
} from '../staff/admin.js';
import { nowOf } from './booking-read.js';

// Staff administration (plan 30, Task 7; D137, D297, D298): the list, invite, role changes and deactivation of the
// branch's staff. Whatever the body says, staff.admin comes first (the branch manager, vice manager, area manager and
// chain admin); D297 then decides which roles the caller may add.

// Role changes, details and deactivation take their locks through app.lock_staff_in_order, which raises SQLSTATE 40001
// when the person's phone or account moved while it waited. Every effect of these commands is in the database
// transaction, so it is run again and answers from the row as it is now.
const DB_ONLY = { retryTransientDb: true } as const;

export function staffAdminRoutes(deps: AppDeps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.get('/branches/:branch_id/staff', async (c) => {
    const actor = c.get('actor');
    requirePermission(actor.role, 'staff.admin');
    const staff = await withActor(deps.db, actor, (tx) => listStaff(tx, actor));
    return ok(c, { staff });
  });

  routes.post('/branches/:branch_id/staff', async (c) => {
    const actor = c.get('actor');
    requirePermission(actor.role, 'staff.admin');
    const raw = await jsonObject(c);
    // By hand first, as at member registration: a malformed phone is PHONE_INVALID, not a field error.
    if (!PHONE_E164.test(stringField(raw, 'phone_e164'))) throw new DomainError('PHONE_INVALID');
    checkRawNames(raw, { allowNone: true }); // NAME_INVALID: a name in the wrong script; no name at all is allowed (D466, L16)
    const body = parseBody(raw, CreateStaffBody);
    assertMayGrantAll(actor, body.roles);
    return runIdempotent(c, 'staff.create', body, async (tx, operationId) => createStaff(tx, actor, body, operationId));
  });

  routes.post('/branches/:branch_id/staff/:id/roles', async (c) => {
    const actor = c.get('actor');
    const id = idParam(c);
    requirePermission(actor.role, 'staff.admin');
    const body = parseBody(await jsonObject(c), StaffRolesBody);
    assertMayGrantAll(actor, body.add);
    return runIdempotent(c, 'staff.roles', { staff_id: id, ...body }, async (tx, operationId) => ({
      status: 200,
      data: await changeStaffRoles(tx, actor, id, body, operationId),
    }), DB_ONLY);
  });

  routes.patch('/branches/:branch_id/staff/:id/names', async (c) => {
    const actor = c.get('actor');
    const id = idParam(c);
    requirePermission(actor.role, 'staff.admin');
    const body = parseBody(await jsonObject(c), UpdateStaffNamesBody);
    return runIdempotent(c, 'staff.names', { staff_id: id, ...body }, async (tx, operationId) => ({
      status: 200,
      data: await updateStaffNames(tx, actor, id, body, operationId),
    }));
  });

  // D467: gender and birth date only; the email and home address are the staff member's own (the strict body refuses them).
  routes.patch('/branches/:branch_id/staff/:id/details', async (c) => {
    const actor = c.get('actor');
    const id = idParam(c);
    requirePermission(actor.role, 'staff.admin');
    const body = parseBody(await jsonObject(c), UpdateStaffDetailsBody);
    return runIdempotent(c, 'staff.details', { staff_id: id, ...body }, async (tx, operationId) => {
      const today = localDateOf(nowOf(deps), PILOT_TIME_ZONE);
      return { status: 200, data: await updateStaffDetails(tx, actor, id, body, operationId, today) };
    }, DB_ONLY);
  });

  routes.post('/branches/:branch_id/staff/:id/deactivate', async (c) => {
    const actor = c.get('actor');
    const id = idParam(c);
    requirePermission(actor.role, 'staff.admin');
    const body = parseBody(await jsonObject(c), DeactivateStaffBody);
    return runIdempotent(c, 'staff.deactivate', { staff_id: id, ...body }, async (tx, operationId) => ({
      status: 200,
      data: await deactivateStaff(tx, actor, id, body, operationId),
    }), DB_ONLY);
  });

  // A manager ends every session of a staff member (lost phone, left the job). D384: the fitness manager has no part in it.
  routes.post('/branches/:branch_id/staff/:id/sessions/revoke', async (c) => {
    const actor = c.get('actor');
    const id = idParam(c);
    requirePermission(actor.role, 'staff.sessions_revoke', 'STAFF_GRANT_REQUIRED');
    const body = parseBody(await jsonObject(c), RevokeSessionsBody);
    return runIdempotent(c, 'staff.sessions_revoke', { staff_id: id, ...body }, async (tx) => {
      const rows = await tx.execute<{ r: SessionsRevoked }>(
        sql`select app.staff_sessions_revoke(${id}::uuid, ${body.reason}) as r`,
      );
      return { status: 200, data: rows[0]!.r };
    });
  });

  return routes;
}
