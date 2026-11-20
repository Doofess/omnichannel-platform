import { SetColourBodySchema } from '@omni/api-contract';
import { Hono } from 'hono';
import type { AppDeps, AppEnv } from '../app.js';
import { loadMyColours, saveAppointmentColour, saveCoupleColour, saveMemberColour, saveTypeColour } from '../colours/colours.js';
import { idParam, jsonObject, parseBody } from '../http/body.js';
import { ok } from '../http/respond.js';

/**
 * Personal appointment colours (plan 22, rulings 3 and 6). Account-level routes: a colour belongs to the caller, so
 * there is no branch in the path. Writes take no Idempotency-Key and no expected version: they are last-write-wins on
 * a private row, and the same value twice is the same state. They touch no appointment, outbox event or notice.
 */
export function colourRoutes(deps: Pick<AppDeps, 'db'>): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.get('/me/colours', async (c) => ok(c, await loadMyColours(deps.db, c.get('actor'))));

  routes.put('/me/colours/types/:id', async (c) => {
    const typeId = idParam(c);
    const body = parseBody(await jsonObject(c), SetColourBodySchema);
    await saveTypeColour(deps.db, c.get('actor'), typeId, body.colour_key);
    return c.body(null, 204);
  });

  routes.put('/appointments/:id/my-colour', async (c) => {
    const id = idParam(c);
    const body = parseBody(await jsonObject(c), SetColourBodySchema);
    await saveAppointmentColour(deps.db, c.get('actor'), id, body.colour_key);
    return c.body(null, 204);
  });

  // D469: a trainer's private colour for a trainee and for a live couple of their trainees. Branch routes: the branch
  // actor from the global middleware carries the acting role, and anyone but a trainer of the member gets NOT_FOUND.
  routes.put('/branches/:branch_id/members/:id/my-colour', async (c) => {
    const id = idParam(c);
    const body = parseBody(await jsonObject(c), SetColourBodySchema);
    await saveMemberColour(deps.db, c.get('actor'), id, body.colour_key);
    return c.body(null, 204);
  });

  routes.put('/branches/:branch_id/couples/:id/my-colour', async (c) => {
    const id = idParam(c);
    const body = parseBody(await jsonObject(c), SetColourBodySchema);
    await saveCoupleColour(deps.db, c.get('actor'), id, body.colour_key);
    return c.body(null, 204);
  });

  return routes;
}
