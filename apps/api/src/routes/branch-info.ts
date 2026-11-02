import { BranchGalleryBody, BranchInfoBody, BranchLocationBody } from '@omni/api-contract';
import { DomainError } from '@omni/booking-domain';
import { Hono } from 'hono';
import type { AppDeps, AppEnv } from '../app.js';
import {
  readBranchInfo,
  readBranchList,
  renderBranchInfo,
  thawBranchInfo,
  type StoredBranchInfo,
} from '../branch-info/load.js';
import { prepareGallery, prepareInfo, saveGallery, saveInfo, saveLocation } from '../branch-info/save.js';
import type { Prepared } from '../cards/save.js';
import { withPublic } from '../db/client.js';
import { UUID, jsonObject, parseBody } from '../http/body.js';
import { InvalidRequestError } from '../http/problem.js';
import { ok, okList } from '../http/respond.js';
import { runIdempotent } from '../ops/idempotency.js';
import { nowOf, ts } from './booking-read.js';
import { requirePermission } from '../auth/permissions.js';
import type { ActingRole } from '../db/client.js';

// The branch information page (plan 16, Task 5; D208, D231, rulings 6-9). The two reads under /public/ are open to
// everyone and are on the allowlist in app.ts; the three writes are for managers and audited.

const now = (deps: AppDeps): Date => deps.now?.() ?? new Date();

/** Public responses may be cached for a minute; the signed links inside outlive that (ruling 9). */
const CACHE = 'public, max-age=60';

export function branchInfoRoutes(deps: AppDeps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.get('/public/branches', async (c) => {
    const items = await withPublic(deps.db, (tx) => readBranchList(tx));
    c.header('Cache-Control', CACHE);
    return okList(c, items, { next_cursor: null, has_more: false, as_of: ts(nowOf(deps)) });
  });

  routes.get('/public/branches/:branch_id', async (c) => {
    const id = c.req.param('branch_id');
    if (!UUID.test(id)) throw new InvalidRequestError([{ field: 'branch_id', message: 'Must be a UUID.' }]);
    const at = now(deps);
    const data = await withPublic(deps.db, (tx) => readBranchInfo(tx, id.toLowerCase(), at));
    if (data === null) throw new DomainError('NOT_FOUND');
    const branch = await renderBranchInfo(deps.store, data, at);
    c.header('Cache-Control', CACHE);
    return ok(c, { branch });
  });

  // Writes store the unsigned page; links are signed after the commit and again on every replay.
  const renderStored = async (stored: { branch: StoredBranchInfo }): Promise<unknown> => ({
    branch: await renderBranchInfo(deps.store, thawBranchInfo(stored.branch), now(deps)),
  });

  const base = '/branches/:branch_id/branch-info';
  const managerOnly = (role: ActingRole): void => requirePermission(role, 'branch.hours_and_info');

  routes.put(base, async (c) => {
    const actor = c.get('actor');
    managerOnly(actor.role);
    const body = parseBody(await jsonObject(c), BranchInfoBody);
    // the branch always has a WhatsApp number (the admission pending screen links to it), so it can be changed, not cleared
    if (body.whatsapp_phone_e164 === null) {
      throw new InvalidRequestError([{ field: 'whatsapp_phone_e164', message: 'The branch WhatsApp number cannot be cleared.' }]);
    }
    return runIdempotent<{ branch: StoredBranchInfo }, Prepared>(
      c,
      'branch_info.update',
      { ...body },
      async (tx, operationId, prepared) => ({
        status: 200,
        data: { branch: await saveInfo(tx, actor, body, prepared, operationId, now(deps)) },
      }),
      { prepare: (tx) => prepareInfo(tx, actor, deps.store, body), render: renderStored },
    );
  });

  routes.put(`${base}/location`, async (c) => {
    const actor = c.get('actor');
    managerOnly(actor.role);
    const body = parseBody(await jsonObject(c), BranchLocationBody);
    return runIdempotent<{ branch: StoredBranchInfo }>(
      c,
      'branch_info.location',
      { ...body },
      async (tx, operationId) => ({
        status: 200,
        data: { branch: await saveLocation(tx, actor, body, operationId, now(deps)) },
      }),
      { render: renderStored },
    );
  });

  routes.put(`${base}/gallery`, async (c) => {
    const actor = c.get('actor');
    managerOnly(actor.role);
    const body = parseBody(await jsonObject(c), BranchGalleryBody);
    return runIdempotent<{ branch: StoredBranchInfo }, Prepared>(
      c,
      'branch_info.gallery',
      { ...body },
      async (tx, operationId, prepared) => ({
        status: 200,
        data: { branch: await saveGallery(tx, actor, body, prepared, operationId, now(deps)) },
      }),
      { prepare: (tx) => prepareGallery(tx, actor, deps.store, body), render: renderStored },
    );
  });

  return routes;
}
