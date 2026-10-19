import { DomainError } from '@omni/booking-domain';
import { Hono } from 'hono';
import { Temporal } from 'temporal-polyfill';
import { z } from 'zod';
import type { AppDeps, AppEnv } from '../app.js';
import { INSTANT } from '../booking/assemble.js';
import { bookAppointment } from '../booking/book.js';
import { loadViewer } from '../booking/load.js';
import { toAppointment } from '../booking/project.js';
import { UUID, jsonObject, parseBody } from '../http/body.js';
import { mapPgError } from '../http/problem.js';
import { runIdempotent } from '../ops/idempotency.js';

// Booking write endpoints (plan 3, Task 5 onward). Every command runs through runIdempotent: the claim, the command
// and its outcome (or its pinned rejection) belong to one Idempotency-Key.

const uuid = z.string().regex(UUID, 'Must be a UUID.');

const CreateAppointment = z.strictObject({
  member_id: uuid.optional(),
  provider_staff_id: uuid,
  appointment_type_id: uuid,
  starts_at: z.string().regex(INSTANT, 'Must be an RFC 3339 instant with an offset.'),
  duration_minutes: z.number().int().min(15).max(240).multipleOf(15).optional(),
  credit_override: z.strictObject({ reason: z.string().trim().min(1).max(500) }).optional(),
  overlap_confirmation: z.string().min(1).max(256).optional(),
});

export function bookingWriteRoutes(deps: AppDeps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.post('/branches/:branch_id/appointments', async (c) => {
    const body = parseBody(await jsonObject(c), CreateAppointment);
    const actor = c.get('actor');
    return runIdempotent(c, 'appointment.create', body, async (tx, operationId) => {
      const now = Temporal.Instant.fromEpochMilliseconds((deps.now?.() ?? new Date()).getTime());
      try {
        const row = await bookAppointment(tx, actor, body, now, operationId, deps.env.REQUEST_DIGEST_KEY);
        const viewer = await loadViewer(tx, actor);
        return { status: 201, data: toAppointment(row, viewer, now) };
      } catch (err) {
        throw err instanceof DomainError ? err : mapPgError(err);
      }
    });
  });

  return routes;
}
