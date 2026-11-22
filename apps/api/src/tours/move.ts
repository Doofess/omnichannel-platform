import { DomainError, TOUR_MINUTES, assertTourCan, can, checkTourStart } from '@omni/booking-domain';
import type { MoveTourBody } from '@omni/api-contract';
import { sql } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import type { ActorContext, Tx } from '../db/client.js';
import { InvalidRequestError, VersionConflictError } from '../http/problem.js';
import { loadViewer, staffAccessOn } from '../booking/load.js';
import {
  auditState,
  domainActor,
  factsOf,
  getTour,
  guardedWrite,
  hoursAround,
  insertTourAudit,
  insertTourOutbox,
  lockTour,
  requireScope,
} from './load.js';

// POST /tours/{id}/move. The giver (tours.manage_own) moves only their own tour and never changes the giver; a tours.manage
// holder moves any tour and may hand it to another receptionist. After the start only a tours.manage holder moves
// (APPOINTMENT_IN_PAST for the giver, as D141), and every move is audited. A move that keeps the start (a hand-off alone)
// is not held to the current mark: the tour was valid when it was booked and PostgreSQL re-checks the branch hours.

/** Moves the tour; the caller reads the result back. Throws DomainError or the raw database error. */
export async function moveTour(
  tx: Tx,
  actor: ActorContext,
  id: string,
  body: MoveTourBody,
  now: Temporal.Instant,
  clock: () => Promise<Temporal.Instant>,
  operationId: string,
): Promise<void> {
  const { branchId } = requireScope(actor);
  const viewer = await loadViewer(tx, actor);
  const who = domainActor(viewer);
  if (viewer.staffId === null) throw new DomainError('FORBIDDEN');

  const first = await getTour(tx, id, now);
  if (first === undefined) throw new DomainError('NOT_FOUND');
  assertTourCan('move', who, factsOf(first), now);
  const newGiver = body.giver_staff_id?.toLowerCase() ?? first.giver_staff_id;
  if (newGiver !== first.giver_staff_id && !can(who.role, 'tours.manage')) throw new DomainError('FORBIDDEN');

  if (!(await lockTour(tx, id))) throw new DomainError('NOT_FOUND');
  const row = await getTour(tx, id, now);
  if (row === undefined) throw new DomainError('NOT_FOUND');
  const lockedNow = await clock(); // after the lock: time that passed while waiting counts (D141)
  assertTourCan('move', who, factsOf(row), lockedNow);
  if (body.expected_version !== row.version) throw new VersionConflictError(row.version);

  const newStart = Temporal.Instant.from(body.starts_at);
  const newEnd = newStart.add({ minutes: TOUR_MINUTES });
  const oldStart = Temporal.Instant.from(row.starts_at);
  const sameStart = Temporal.Instant.compare(newStart, oldStart) === 0;
  if (sameStart && newGiver === row.giver_staff_id) {
    throw new InvalidRequestError([{ field: 'starts_at', message: 'Nothing changes: give another start or giver.' }]);
  }
  // D499: a tour whose giver's access is off can only be cancelled or handed to a giver whose access is on; a time change that
  // keeps the giver, and a hand-off to an off giver, are refused here (the database trigger is the final guard)
  if ((!sameStart || newGiver !== row.giver_staff_id) && !(await staffAccessOn(tx, newGiver, branchId))) {
    throw new DomainError('PROVIDER_ACCESS_OFF');
  }
  if (!sameStart) {
    const hours = await hoursAround(tx, branchId, [newStart, newEnd]);
    checkTourStart(newStart, lockedNow, hours.regular, hours.specials);
  }

  const updated = await guardedWrite(
    tx,
    {
      branchId,
      giverStaffId: newGiver,
      startsAt: newStart,
      now: lockedNow,
      ...(newGiver === row.giver_staff_id ? { own: { startsAt: oldStart, endsAt: Temporal.Instant.from(row.ends_at) } } : {}),
    },
    (sp) =>
    sp.execute<{ version: number }>(sql`
      update app.tours
      set starts_at = ${newStart.toString()}::timestamptz, ends_at = ${newEnd.toString()}::timestamptz,
          giver_staff_id = ${newGiver}::uuid
      where id = ${id}::uuid and version = ${row.version}::int and status = 'confirmed'
      returning version::int as version`),
  );
  const newVersion = updated[0]?.version;
  if (newVersion === undefined) throw new VersionConflictError(row.version);

  const handOff = newGiver !== row.giver_staff_id;
  await insertTourOutbox(tx, actor, {
    kind: 'tour.moved',
    tourId: id,
    version: newVersion,
    giverStaffId: newGiver,
    ...(handOff ? { previousGiverStaffId: row.giver_staff_id } : {}),
    actorStaffId: viewer.staffId,
    startsAt: newStart,
    from: oldStart,
    to: newStart,
    at: lockedNow,
  });
  await insertTourAudit(tx, actor, {
    action: 'tour_moved',
    tourId: id,
    before: auditState(row),
    after: { status: 'confirmed', version: newVersion, giver_staff_id: newGiver, starts_at: newStart.toString() },
    operationId,
  });
}
