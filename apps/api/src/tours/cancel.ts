import { DomainError, assertTourCan } from '@omni/booking-domain';
import type { CancelTourBody } from '@omni/api-contract';
import { sql } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import type { ActorContext, Tx } from '../db/client.js';
import { VersionConflictError } from '../http/problem.js';
import { loadViewer } from '../booking/load.js';
import { auditState, domainActor, factsOf, getTour, insertTourAudit, insertTourOutbox, lockTour, requireScope } from './load.js';

// POST /tours/{id}/cancel with a reason (D402). The giver cancels their own tour before it starts; a tours.manage holder
// cancels any, also after the start (audited like every tour change). The note belongs to "other" only and stays out of
// the audit row and the outbox payload: it can name the guest, and the 90-day erase clears it from the tour alone.

export async function cancelTour(
  tx: Tx,
  actor: ActorContext,
  id: string,
  body: CancelTourBody,
  now: Temporal.Instant,
  clock: () => Promise<Temporal.Instant>,
  operationId: string,
): Promise<void> {
  requireScope(actor);
  const viewer = await loadViewer(tx, actor);
  const who = domainActor(viewer);
  if (viewer.staffId === null) throw new DomainError('FORBIDDEN');

  const first = await getTour(tx, id, now);
  if (first === undefined) throw new DomainError('NOT_FOUND');
  assertTourCan('cancel', who, factsOf(first), now);

  if (!(await lockTour(tx, id))) throw new DomainError('NOT_FOUND');
  const row = await getTour(tx, id, now);
  if (row === undefined) throw new DomainError('NOT_FOUND');
  const lockedNow = await clock();
  assertTourCan('cancel', who, factsOf(row), lockedNow);
  if (body.expected_version !== row.version) throw new VersionConflictError(row.version);

  const updated = await tx.execute<{ version: number }>(sql`
    update app.tours
    set status = 'cancelled', cancelled_at = ${lockedNow.toString()}::timestamptz,
        cancelled_by_staff_id = app.actor_staff_id(), cancel_reason = ${body.reason}, cancel_note = ${body.note ?? null}
    where id = ${id}::uuid and version = ${row.version}::int and status = 'confirmed'
    returning version::int as version`);
  const newVersion = updated[0]?.version;
  if (newVersion === undefined) throw new VersionConflictError(row.version);

  await insertTourOutbox(tx, actor, {
    kind: 'tour.cancelled',
    tourId: id,
    version: newVersion,
    giverStaffId: row.giver_staff_id,
    actorStaffId: viewer.staffId,
    startsAt: Temporal.Instant.from(row.starts_at),
    at: lockedNow,
  });
  await insertTourAudit(tx, actor, {
    action: 'tour_cancelled',
    tourId: id,
    before: auditState(row),
    after: { status: 'cancelled', version: newVersion, cancel_reason: body.reason },
    operationId,
  });
}
