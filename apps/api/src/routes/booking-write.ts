import { DomainError } from '@omni/booking-domain';
import { Hono } from 'hono';
import { Temporal } from 'temporal-polyfill';
import { z } from 'zod';
import type { AppDeps, AppEnv } from '../app.js';
import { INSTANT } from '../booking/assemble.js';
import { bookAppointment } from '../booking/book.js';
import { cancelAppointment } from '../booking/cancel.js';
import { dbClock, loadViewer } from '../booking/load.js';
import { changeDuration, moveAppointment } from '../booking/move.js';
import { withPackageDetails } from '../booking/credit-package.js';
import { toAppointment } from '../booking/project.js';
import { UUID, jsonObject, parseBody, uuidField } from '../http/body.js';
import { mapPgError } from '../http/problem.js';
import { runIdempotent } from '../ops/idempotency.js';

// Every effect of these commands is in their transaction, so a deadlock between two overlapping inserts is rerun.
const DB_ONLY = { retryTransientDb: true } as const;

// Booking write endpoints (plan 3, Task 5 onward). Every command runs through runIdempotent: the claim, the command
// and its outcome (or its pinned rejection) belong to one Idempotency-Key.

/** The pattern admits dates like 2027-02-30; Temporal is the arbiter of what is a real instant. */
function isRealInstant(v: string): boolean {
  try {
    Temporal.Instant.from(v);
    return true;
  } catch {
    return false;
  }
}

const uuid = uuidField;

const instant = z
  .string()
  .regex(INSTANT, 'Must be an RFC 3339 instant with an offset.')
  .refine(isRealInstant, 'Must be a real RFC 3339 instant.');
const durationMinutes = z.number().int().min(15).max(240).multipleOf(15);

const CreateAppointment = z.strictObject({
  member_id: uuid.optional(),
  provider_staff_id: uuid,
  appointment_type_id: uuid,
  starts_at: instant,
  duration_minutes: durationMinutes.optional(),
  overlap_confirmation: z.string().min(1).max(256).optional(),
  other_consultant_confirmed: z.literal(true).optional(),
});

const CancelAppointment = z.strictObject({
  expected_version: z.number().int().min(1),
  confirmed: z.literal(true),
  reason: z.string().trim().min(1).max(500),
  return_credit: z.boolean().optional(),
  no_charge_request: z.strictObject({ reason: z.string().trim().min(1).max(500) }).optional(),
});

const MoveAppointment = z.strictObject({
  starts_at: instant,
  duration_minutes: durationMinutes.optional(),
  provider_staff_id: uuid.optional(),
  expected_version: z.number().int().min(1),
  confirmed: z.boolean(),
  reason: z.string().trim().min(1).max(500),
  overlap_confirmation: z.string().min(1).max(256).optional(),
});

const ChangeDuration = z.strictObject({
  duration_minutes: durationMinutes,
  expected_version: z.number().int().min(1),
  confirmed: z.literal(true),
  reason: z.string().trim().min(1).max(500),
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
        // An injected clock (tests) is read again after the locks; in production that reading is the database clock.
        const clock = async (): Promise<Temporal.Instant> =>
          deps.now !== undefined ? Temporal.Instant.fromEpochMilliseconds(deps.now().getTime()) : dbClock(tx);
        const row = await bookAppointment(tx, actor, body, now, clock, operationId, deps.env.REQUEST_DIGEST_KEY);
        const viewer = await loadViewer(tx, actor);
        return { status: 201, data: await withPackageDetails(tx, row, viewer, toAppointment(row, viewer, now)) };
      } catch (err) {
        throw err instanceof DomainError ? err : mapPgError(err);
      }
    }, DB_ONLY);
  });

  const lockedClock = (tx: Parameters<typeof dbClock>[0]) => async (): Promise<Temporal.Instant> =>
    deps.now !== undefined ? Temporal.Instant.fromEpochMilliseconds(deps.now().getTime()) : dbClock(tx);

  routes.post('/branches/:branch_id/appointments/:id/cancel', async (c) => {
    const id = c.req.param('id').toLowerCase();
    if (!UUID.test(id)) throw new DomainError('NOT_FOUND');
    const body = parseBody(await jsonObject(c), CancelAppointment);
    const actor = c.get('actor');
    // The id is part of the idempotent request: the same key on another appointment is a different request.
    return runIdempotent(c, 'appointment.cancel', { id, ...body }, async (tx, operationId) => {
      const now = Temporal.Instant.fromEpochMilliseconds((deps.now?.() ?? new Date()).getTime());
      try {
        const row = await cancelAppointment(tx, actor, id, body, now, lockedClock(tx), operationId);
        const viewer = await loadViewer(tx, actor);
        return { status: 200, data: await withPackageDetails(tx, row, viewer, toAppointment(row, viewer, now)) };
      } catch (err) {
        throw err instanceof DomainError ? err : mapPgError(err);
      }
    }, DB_ONLY);
  });

  // An injected clock (tests) is read again after the locks; in production that reading is the database clock.
  routes.post('/branches/:branch_id/appointments/:id/move', async (c) => {
    const id = c.req.param('id').toLowerCase();
    if (!UUID.test(id)) throw new DomainError('NOT_FOUND');
    const body = parseBody(await jsonObject(c), MoveAppointment);
    const actor = c.get('actor');
    return runIdempotent(c, 'appointment.move', { id, ...body }, async (tx, operationId) => {
      const now = Temporal.Instant.fromEpochMilliseconds((deps.now?.() ?? new Date()).getTime());
      try {
        const row = await moveAppointment(tx, actor, id, body, now, lockedClock(tx), operationId, deps.env.REQUEST_DIGEST_KEY);
        const viewer = await loadViewer(tx, actor);
        return { status: 200, data: await withPackageDetails(tx, row, viewer, toAppointment(row, viewer, now)) };
      } catch (err) {
        throw err instanceof DomainError ? err : mapPgError(err);
      }
    }, DB_ONLY);
  });

  routes.patch('/branches/:branch_id/appointments/:id/duration', async (c) => {
    const id = c.req.param('id').toLowerCase();
    if (!UUID.test(id)) throw new DomainError('NOT_FOUND');
    const body = parseBody(await jsonObject(c), ChangeDuration);
    const actor = c.get('actor');
    return runIdempotent(c, 'appointment.duration', { id, ...body }, async (tx, operationId) => {
      const now = Temporal.Instant.fromEpochMilliseconds((deps.now?.() ?? new Date()).getTime());
      try {
        const row = await changeDuration(tx, actor, id, body, now, lockedClock(tx), operationId, deps.env.REQUEST_DIGEST_KEY);
        const viewer = await loadViewer(tx, actor);
        return { status: 200, data: await withPackageDetails(tx, row, viewer, toAppointment(row, viewer, now)) };
      } catch (err) {
        throw err instanceof DomainError ? err : mapPgError(err);
      }
    }, DB_ONLY);
  });

  return routes;
}
