import { CreateStaffBody, DeactivateStaffBody, PHONE_E164, StaffRolesBody } from '@omni/api-contract';
import { DomainError } from '@omni/booking-domain';
import { Hono } from 'hono';
import type { AppDeps, AppEnv } from '../app.js';
import { requirePermission } from '../auth/permissions.js';
import { withActor } from '../db/client.js';
import { idParam, jsonObject, parseBody, stringField } from '../http/body.js';
import { ok } from '../http/respond.js';
import { runIdempotent } from '../ops/idempotency.js';
import { assertMayGrantAll, changeStaffRoles, createStaff, deactivateStaff, listStaff } from '../staff/admin.js';

// Staff administration (plan 30, Task 7; D137, D297, D298): the list, invite, role changes and deactivation of the
// branch's staff. Whatever the body says, staff.admin comes first (the branch manager, vice manager, area manager and
// chain admin); D297 then decides which roles the caller may add.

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
    }));
  });

  routes.post('/branches/:branch_id/staff/:id/deactivate', async (c) => {
    const actor = c.get('actor');
    const id = idParam(c);
    requirePermission(actor.role, 'staff.admin');
    const body = parseBody(await jsonObject(c), DeactivateStaffBody);
    return runIdempotent(c, 'staff.deactivate', { staff_id: id, ...body }, async (tx, operationId) => ({
      status: 200,
      data: await deactivateStaff(tx, actor, id, body, operationId),
    }));
  });

  return routes;
}
