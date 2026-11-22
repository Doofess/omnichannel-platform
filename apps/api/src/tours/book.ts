import { DomainError, TOUR_MINUTES, checkTourStart, mayBookTourFor } from '@omni/booking-domain';
import type { CreateTourBody } from '@omni/api-contract';
import { sql } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import type { ActorContext, Tx } from '../db/client.js';
import { loadViewer, staffAccessOn } from '../booking/load.js';
import { domainActor, guardedWrite, hoursAround, insertTourAudit, insertTourOutbox, requireScope } from './load.js';

// POST /tours: a receptionist books for themselves, a tours.manage holder for any receptionist of the branch (D397). A tour
// needs no availability, package or credit; its start is on a 5-minute mark, not before the current mark (the previous
// mark still passes for a minute after a mark) and inside the branch's effective hours (checkTourStart). One transaction: the insert (in a savepoint, so an overlap can still read the
// giver's busy times), the outbox row and the audit row. PostgreSQL is the final guard: the giver's grant, the branch hours
// (the D153 lock), the creator columns and the two exclusions.

/** Creates the tour and returns its id. Throws DomainError or the raw database error (the caller maps it). */
export async function bookTour(
  tx: Tx,
  actor: ActorContext,
  body: CreateTourBody,
  clock: () => Promise<Temporal.Instant>,
  operationId: string,
): Promise<string> {
  const { branchId } = requireScope(actor);
  const viewer = await loadViewer(tx, actor);
  if (viewer.staffId === null) throw new DomainError('FORBIDDEN');
  const giver = body.giver_staff_id?.toLowerCase() ?? viewer.staffId;
  if (!mayBookTourFor(domainActor(viewer), giver)) throw new DomainError('FORBIDDEN');
  // D499: nothing new is booked for a receptionist whose access to the branch is off (the database trigger is the final guard)
  if (!(await staffAccessOn(tx, giver, branchId))) throw new DomainError('PROVIDER_ACCESS_OFF');

  const startsAt = Temporal.Instant.from(body.starts_at);
  const endsAt = startsAt.add({ minutes: TOUR_MINUTES });
  const now = await clock();
  const hours = await hoursAround(tx, branchId, [startsAt, endsAt]);
  checkTourStart(startsAt, now, hours.regular, hours.specials);

  const inserted = await guardedWrite(tx, { branchId, giverStaffId: giver, startsAt, now }, (sp) =>
    sp.execute<{ id: string }>(sql`
      insert into app.tours
        (organization_id, branch_id, giver_staff_id, starts_at, ends_at, guest_name, guest_phone_e164,
         created_by_account_id, created_by_role, created_by_staff_id)
      values (app.ctx_org(), ${branchId}::uuid, ${giver}::uuid, ${startsAt.toString()}::timestamptz,
              ${endsAt.toString()}::timestamptz, ${body.guest_name}, ${body.guest_phone_e164},
              app.ctx_account(), app.ctx_role(), app.actor_staff_id())
      returning id::text as id`),
  );
  const id = inserted[0]?.id;
  if (id === undefined) throw new DomainError('INTERNAL_ERROR');

  await insertTourOutbox(tx, actor, {
    kind: 'tour.created',
    tourId: id,
    version: 1,
    giverStaffId: giver,
    actorStaffId: viewer.staffId,
    startsAt,
    at: now,
  });
  await insertTourAudit(tx, actor, {
    action: 'tour_created',
    tourId: id,
    after: { status: 'confirmed', version: 1, giver_staff_id: giver, starts_at: startsAt.toString() },
    operationId,
  });
  return id;
}
