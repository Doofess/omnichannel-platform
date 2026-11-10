import { DomainError, assertTourCan } from '@omni/booking-domain';
import type { EditTourGuestBody } from '@omni/api-contract';
import { sql } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import type { ActorContext, Tx } from '../db/client.js';
import { VersionConflictError } from '../http/problem.js';
import { loadViewer } from '../booking/load.js';
import { domainActor, factsOf, getTour, insertTourAudit, lockTour, requireScope } from './load.js';

// POST /tours/{id}/guest: the giver and tours.manage holders correct the guest's name and phone at any time until the erase.
// Audited, with no notice and no outbox row (D400). The audit row records that a correction happened, never the values.

export async function editTourGuest(
  tx: Tx,
  actor: ActorContext,
  id: string,
  body: EditTourGuestBody,
  now: Temporal.Instant,
  clock: () => Promise<Temporal.Instant>,
  operationId: string,
): Promise<void> {
  requireScope(actor);
  const viewer = await loadViewer(tx, actor);
  const who = domainActor(viewer);

  const first = await getTour(tx, id, now);
  if (first === undefined) throw new DomainError('NOT_FOUND');
  assertTourCan('edit_guest', who, factsOf(first), now);

  if (!(await lockTour(tx, id))) throw new DomainError('NOT_FOUND');
  const row = await getTour(tx, id, now);
  if (row === undefined) throw new DomainError('NOT_FOUND');
  assertTourCan('edit_guest', who, factsOf(row), await clock());
  if (body.expected_version !== row.version) throw new VersionConflictError(row.version);

  const updated = await tx.execute<{ version: number }>(sql`
    update app.tours set guest_name = ${body.guest_name}, guest_phone_e164 = ${body.guest_phone_e164}
    where id = ${id}::uuid and version = ${row.version}::int and status = 'confirmed' and guest_erased_at is null
    returning version::int as version`);
  const newVersion = updated[0]?.version;
  if (newVersion === undefined) throw new VersionConflictError(row.version);

  await insertTourAudit(tx, actor, {
    action: 'tour_guest_corrected',
    tourId: id,
    before: { version: row.version },
    after: { version: newVersion },
    operationId,
  });
}
