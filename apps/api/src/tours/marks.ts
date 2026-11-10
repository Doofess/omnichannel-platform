import { DomainError, assertTourCan } from '@omni/booking-domain';
import type { MarkTourBody } from '@omni/api-contract';
import { sql, type SQL } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import type { ActorContext, Tx } from '../db/client.js';
import { VersionConflictError } from '../http/problem.js';
import { loadViewer } from '../booking/load.js';
import { auditState, domainActor, factsOf, getTour, insertTourAudit, lockTour, requireScope } from './load.js';

// POST /tours/{id}/marks (D401): whether the guest came (`attended`: true, false, or null to clear) and whether they joined.
// Allowed once the tour has started, by its giver or a tours.manage holder, also after the guest's details were erased.
// Setting `joined` records the staff source; the backend sets the auto source itself when the guest's phone becomes an
// active member. A guest already marked joined stays as marked (the source and the time are kept).

export async function markTour(
  tx: Tx,
  actor: ActorContext,
  id: string,
  body: MarkTourBody,
  now: Temporal.Instant,
  clock: () => Promise<Temporal.Instant>,
  operationId: string,
): Promise<void> {
  requireScope(actor);
  const viewer = await loadViewer(tx, actor);
  const who = domainActor(viewer);

  const first = await getTour(tx, id, now);
  if (first === undefined) throw new DomainError('NOT_FOUND');
  assertTourCan('mark', who, factsOf(first), now);

  if (!(await lockTour(tx, id))) throw new DomainError('NOT_FOUND');
  const row = await getTour(tx, id, now);
  if (row === undefined) throw new DomainError('NOT_FOUND');
  const lockedNow = await clock();
  assertTourCan('mark', who, factsOf(row), lockedNow);
  if (body.expected_version !== row.version) throw new VersionConflictError(row.version);

  const sets: SQL[] = [];
  if (body.attended !== undefined) sets.push(sql`attended = ${body.attended}::boolean`);
  if (body.joined === true && !row.joined) {
    sets.push(sql`joined = true, joined_source = 'staff', joined_at = ${lockedNow.toString()}::timestamptz`);
  } else if (body.joined === false && row.joined) {
    sets.push(sql`joined = false, joined_source = null, joined_at = null`);
  }
  // Nothing to change still counts as a mark: the version moves and the audit row says who looked.
  if (sets.length === 0) sets.push(sql`attended = attended`);

  const updated = await tx.execute<{ version: number; attended: boolean | null; joined: boolean; joined_source: string | null }>(sql`
    update app.tours set ${sql.join(sets, sql`, `)}
    where id = ${id}::uuid and version = ${row.version}::int and status = 'confirmed'
    returning version::int as version, attended, joined, joined_source`);
  const after = updated[0];
  if (after === undefined) throw new VersionConflictError(row.version);

  await insertTourAudit(tx, actor, {
    action: 'tour_marked',
    tourId: id,
    before: auditState(row),
    after: { version: after.version, attended: after.attended, joined: after.joined, joined_source: after.joined_source },
    operationId,
  });
}
