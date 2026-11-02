import { randomUUID } from 'node:crypto';
import type { CreatePriceBody, PriceEntry, RetirePriceBody, UpdatePriceBody } from '@omni/api-contract';
import { DomainError } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import type { ActorContext, Tx } from '../db/client.js';
import { pgConstraint, pgSqlState } from '../http/problem.js';

// The branch price list (plan 31, Task 4; D294, D310). Everything here runs in the caller's transaction as app_api:
// the route checks price_list.edit first, and the row policies on package_prices are the backstop. A change or a
// retirement takes the entry FOR UPDATE; a sale reads it FOR SHARE (lockEntryForSale), so the two queue behind each other.

/** The unique index that keeps one live entry per branch, kind, size and level. */
export const PRICE_LIVE_KEY = 'package_prices_live_key';

type PriceRow = {
  price_id: string;
  kind: string;
  size: number;
  level: number;
  price_minor: number;
  version: number;
  retired: boolean;
};

const COLUMNS = sql`p.id::text as price_id, p.kind, p.size::int as size, p.level::int as level,
  p.price_minor::int as price_minor, p.version::int as version, p.retired_at is not null as retired`;

const toEntry = (row: PriceRow): PriceEntry => ({
  price_id: row.price_id,
  kind: row.kind,
  size: row.size,
  level: row.level,
  price_minor: row.price_minor,
  version: row.version,
});

async function audit(
  tx: Tx,
  actor: ActorContext,
  a: { id: string; action: 'price.create' | 'price.update' | 'price.retire'; before: unknown; after: unknown; reason: string; operationId: string },
): Promise<void> {
  const before = a.before === null ? null : JSON.stringify(a.before);
  await tx.execute(sql`
    insert into app.audit_log
      (organization_id, branch_id, subject_kind, subject_id, action, actor_user_id, actor_staff_id, actor_role,
       actor_session_id, operation_id, before_redacted, after_redacted, reason)
    values (${actor.orgId}::uuid, ${actor.branchId}::uuid, 'price', ${a.id}::uuid, ${a.action},
            app.ctx_account(), app.actor_staff_id(), app.ctx_role(), app.ctx_session(), ${a.operationId}::uuid,
            ${before}::text::jsonb, ${JSON.stringify(a.after)}::text::jsonb, ${a.reason})`);
}

async function selectPrice(tx: Tx, actor: ActorContext, id: string, lock = false): Promise<PriceRow | undefined> {
  const rows = await tx.execute<PriceRow>(sql`
    select ${COLUMNS} from app.package_prices p
    where p.id = ${id}::uuid and p.organization_id = ${actor.orgId}::uuid and p.branch_id = ${actor.branchId}::uuid
    ${lock ? sql`for update` : sql``}`);
  return rows[0];
}

async function reread(tx: Tx, actor: ActorContext, id: string): Promise<PriceEntry> {
  const row = await selectPrice(tx, actor, id);
  if (row === undefined) throw new DomainError('INTERNAL_ERROR');
  return toEntry(row);
}

/** `GET /price-list`: the live entries of the branch by kind, size, level. */
export async function listPrices(tx: Tx, actor: ActorContext): Promise<PriceEntry[]> {
  const rows = await tx.execute<PriceRow>(sql`
    select ${COLUMNS} from app.package_prices p
    where p.organization_id = ${actor.orgId}::uuid and p.branch_id = ${actor.branchId}::uuid and p.retired_at is null
    order by p.kind, p.size, p.level`);
  return rows.map(toEntry);
}

/** Adds an entry. A live entry with the same kind, size and level is PRICE_TAKEN. */
export async function createPrice(tx: Tx, actor: ActorContext, body: CreatePriceBody, operationId: string): Promise<PriceEntry> {
  const id = randomUUID();
  // A savepoint turns the unique violation (also of a concurrent create) into the business answer.
  try {
    await tx.transaction(async (sp) => {
      await sp.execute(sql`
        insert into app.package_prices (id, organization_id, branch_id, kind, size, level, price_minor)
        values (${id}::uuid, ${actor.orgId}::uuid, ${actor.branchId}::uuid, ${body.kind}, ${body.size}, ${body.level},
                ${body.price_minor})`);
    });
  } catch (err) {
    if (pgSqlState(err) === '23505' && pgConstraint(err) === PRICE_LIVE_KEY) throw new DomainError('PRICE_TAKEN');
    throw err;
  }
  await audit(tx, actor, {
    id,
    action: 'price.create',
    before: null,
    after: { kind: body.kind, size: body.size, level: body.level, price_minor: body.price_minor },
    reason: body.reason,
    operationId,
  });
  return reread(tx, actor, id);
}

/** Locks the entry and runs the checks a change and a retirement share: NOT_FOUND, PRICE_RETIRED, VERSION_CONFLICT. */
async function lockForChange(tx: Tx, actor: ActorContext, id: string, expectedVersion: number): Promise<PriceRow> {
  const row = await selectPrice(tx, actor, id, true);
  if (row === undefined) throw new DomainError('NOT_FOUND');
  if (row.retired) throw new DomainError('PRICE_RETIRED');
  if (row.version !== expectedVersion) throw new DomainError('VERSION_CONFLICT');
  return row;
}

/** Changes an entry's price. The same price answers the entry as it is: no version bump, no audit row. */
export async function updatePrice(
  tx: Tx,
  actor: ActorContext,
  id: string,
  body: UpdatePriceBody,
  operationId: string,
): Promise<PriceEntry> {
  const current = await lockForChange(tx, actor, id, body.expected_version);
  if (current.price_minor === body.price_minor) return toEntry(current);
  await tx.execute(sql`update app.package_prices set price_minor = ${body.price_minor} where id = ${id}::uuid`);
  await audit(tx, actor, {
    id,
    action: 'price.update',
    before: { price_minor: current.price_minor },
    after: { price_minor: body.price_minor },
    reason: body.reason,
    operationId,
  });
  return reread(tx, actor, id);
}

/** Takes an entry off the list for good. Sales already made keep their own copy of the price. */
export async function retirePrice(
  tx: Tx,
  actor: ActorContext,
  id: string,
  body: RetirePriceBody,
  operationId: string,
): Promise<PriceEntry> {
  const current = await lockForChange(tx, actor, id, body.expected_version);
  await tx.execute(sql`update app.package_prices set retired_at = now() where id = ${id}::uuid`);
  await audit(tx, actor, {
    id,
    action: 'price.retire',
    before: { price_minor: current.price_minor, retired: false },
    after: { price_minor: current.price_minor, retired: true },
    reason: body.reason,
    operationId,
  });
  return reread(tx, actor, id);
}

export type SaleEntry = { id: string; kind: 'personal' | 'couples'; size: number; level: number; priceMinor: number };

/**
 * The entry a sale names, read FOR SHARE so a concurrent change or retirement waits for the sale (and a sale that
 * starts after it sees the committed price). Row locking needs the UPDATE policy (chain admin), so the lock is taken by
 * app.lock_price_for_sale, which returns the row to an actor who may sell in this branch. Unknown or another branch's
 * id: PACKAGE_INVALID; retired: PRICE_RETIRED.
 */
export async function lockEntryForSale(tx: Tx, actor: ActorContext, priceId: string): Promise<SaleEntry> {
  const rows = await tx.execute<PriceRow>(sql`
    select ${COLUMNS} from app.lock_price_for_sale(${priceId}::uuid) p`);
  const row = rows[0];
  if (row === undefined) throw new DomainError('PACKAGE_INVALID');
  if (row.retired) throw new DomainError('PRICE_RETIRED');
  return { id: row.price_id, kind: row.kind as SaleEntry['kind'], size: row.size, level: row.level, priceMinor: row.price_minor };
}
