import { randomBytes, randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import { type ApiContext, asApi, expectRule, owner } from './support/db.js';
import {
  type Branch,
  managerActor,
  seedManager,
  operatorActor,
  randomPhone,
  seedBranch,
  seedImportBatch,
  seedImportRow,
  seedMember,
} from './support/fixtures.js';

// Member importer follow-up (#83): the import UPDATE arm of app.member_records can change couple_id and nothing else.
// A row policy cannot limit columns, and app_api also serves staff writes (so column grants cannot either), hence a
// BEFORE UPDATE trigger that looks at the operator's session only.

type Approved = { b: Branch; batchId: string; rowIds: string[]; ctx: ApiContext };

/** An owner-built validated and approved batch with four rows. */
async function approvedBatch(): Promise<Approved> {
  const b = await seedBranch();
  const batchId = await seedImportBatch(b);
  const rowIds = await Promise.all([1, 2, 3, 4].map((n) => seedImportRow(b, batchId, n)));
  const digest = randomBytes(32);
  const approver = await seedManager(b);
  await owner`update app.import_rows set state = 'valid' where batch_id = ${batchId}`;
  await owner`
    update app.import_batches
    set state = 'validated', row_count = 4, valid_count = 4, error_count = 0, validated_digest = ${digest},
        approved_by_staff_id = ${approver}, approved_at = now(), approved_digest = ${digest}
    where id = ${batchId}`;
  return { b, batchId, rowIds, ctx: { orgId: b.orgId, branchId: b.branchId, actor: operatorActor() } };
}

class Rollback extends Error {}

/** The operator's apply context (batch named), rolled back at the end. */
async function inApply(a: Approved, fn: (tx: postgres.TransactionSql) => Promise<unknown>): Promise<void> {
  try {
    await asApi(a.ctx, async (tx) => {
      await tx`select set_config('app.import_batch_id', ${a.batchId}, true)`;
      await fn(tx);
      throw new Rollback();
    });
  } catch (e) {
    if (!(e instanceof Rollback)) throw e;
  }
}

/** Two imported members of the batch and the couple that links them, as the operator does it. */
async function importedCouple(a: Approved, tx: postgres.TransactionSql, rowIds: string[]) {
  const ids: string[] = [];
  for (const rowId of rowIds) {
    const customerId = randomUUID();
    const memberId = randomUUID();
    await tx`insert into app.customers (id, organization_id, display_name)
             values (${customerId}, ${a.b.orgId}, ${'member-' + customerId})`;
    await tx`
      insert into app.member_records
        (id, organization_id, branch_id, customer_id, phone_e164, active, workout_history_state, import_row_id)
      values (${memberId}, ${a.b.orgId}, ${a.b.branchId}, ${customerId}, ${randomPhone()}, true, 'unknown', ${rowId})`;
    ids.push(memberId);
  }
  const [memberA, memberB] = ids[0]! < ids[1]! ? [ids[0]!, ids[1]!] : [ids[1]!, ids[0]!];
  const coupleId = randomUUID();
  await tx`
    insert into app.couples (id, organization_id, branch_id, member_a, member_b, import_batch_id)
    values (${coupleId}, ${a.b.orgId}, ${a.b.branchId}, ${memberA}, ${memberB}, ${a.batchId})`;
  return { memberA, memberB, coupleId };
}

describe('member_records: the import UPDATE arm changes couple_id only', () => {
  it('couple_id_alone_is_allowed_and_everything_else_is_forbidden', async () => {
    const a = await approvedBatch();
    await inApply(a, async (tx) => {
      const { memberA, memberB, coupleId } = await importedCouple(a, tx, a.rowIds.slice(0, 2));
      // control: the one column the apply sets
      await tx`update app.member_records set couple_id = ${coupleId} where id = ${memberA}`;
      const [linked] = await tx`select couple_id, version::int as version from app.member_records where id = ${memberA}`;
      expect(linked?.['couple_id']).toBe(coupleId);
      expect(linked?.['version']).toBe(2); // the version trigger still runs
      // unlinking is also only couple_id
      await tx`update app.member_records set couple_id = null where id = ${memberA}`;

      const refused: [string, () => Promise<unknown>][] = [
        ['active', () => tx`update app.member_records set active = false where id = ${memberB}`],
        ['phone_e164', () => tx`update app.member_records set phone_e164 = ${randomPhone()} where id = ${memberB}`],
        ['admission_state', () => tx`update app.member_records set admission_state = 'revoked' where id = ${memberB}`],
        [
          'workout_history_state',
          () => tx`update app.member_records set workout_history_state = 'none' where id = ${memberB}`,
        ],
        [
          'membership_expires_on',
          () => tx`update app.member_records set membership_expires_on = '2030-01-01' where id = ${memberB}`,
        ],
        [
          'import_row_id',
          () => tx`update app.member_records set import_row_id = ${a.rowIds[2]!} where id = ${memberB}`,
        ],
        [
          'customer_id',
          async () => {
            const other = randomUUID();
            await tx`insert into app.customers (id, organization_id, display_name)
                     values (${other}, ${a.b.orgId}, ${'member-' + other})`;
            await tx`update app.member_records set customer_id = ${other} where id = ${memberB}`;
          },
        ],
        [
          'couple_id together with active',
          () => tx`update app.member_records set couple_id = ${coupleId}, active = false where id = ${memberB}`,
        ],
      ];
      for (const [name, run] of refused) {
        await tx`savepoint s`;
        await expectRule(run(), 'FORBIDDEN').catch((e: unknown) => {
          throw new Error(`${name} was not refused: ${String(e)}`);
        });
        await tx`rollback to savepoint s`;
      }
      // a no-op update of another column to its own value is not a change
      await tx`update app.member_records set active = active, couple_id = ${coupleId} where id = ${memberB}`;
    });
  });

  it('staff_updates_are_unaffected', async () => {
    const a = await approvedBatch();
    const { memberId } = await seedMember(a.b);
    const manager = await managerActor(a.b);
    const staffCtx: ApiContext = { orgId: a.b.orgId, branchId: a.b.branchId, actor: manager };
    // a manager flips activity and the expiry through app_api, as the member admin screens do
    await asApi(staffCtx, async (tx) => {
      await tx`update app.member_records set active = false, membership_expires_on = '2030-01-01' where id = ${memberId}`;
    });
    const [row] = await owner`select active, membership_expires_on::text as exp from app.member_records where id = ${memberId}`;
    expect(row).toEqual({ active: false, exp: '2030-01-01' });
    // the owner (operator SQL, migrations) is not checked either
    await owner`update app.member_records set active = true where id = ${memberId}`;
  });

  it('an_operator_outside_an_apply_cannot_reach_a_member_row_at_all', async () => {
    const a = await approvedBatch();
    const { memberId } = await seedMember(a.b);
    // no batch named: no arm matches, so the update sees no row (the trigger is never reached)
    const changed = await asApi(a.ctx, (tx) => tx`update app.member_records set active = false where id = ${memberId} returning id`);
    expect(changed).toHaveLength(0);
  });
});

describe('the guard follows the session, not the provenance of the row', () => {
  it('a_manager_edits_an_imported_member_while_an_operator_apply_is_open_and_after_it_commits', async () => {
    const a = await approvedBatch();
    // an imported member that already exists (committed by an earlier apply)
    const { memberId } = await seedMember(a.b);
    await owner`update app.member_records set import_row_id = ${a.rowIds[0]!} where id = ${memberId}`;
    const manager = await managerActor(a.b);
    const staffCtx: ApiContext = { orgId: a.b.orgId, branchId: a.b.branchId, actor: manager };

    let release!: () => void;
    const hold = new Promise<void>((resolve) => (release = resolve));
    let opened!: () => void;
    const open = new Promise<void>((resolve) => (opened = resolve));
    // the operator's apply: a transaction that stays open and sets couple_id on its own imported members
    const apply = asApi(a.ctx, async (tx) => {
      await tx`select set_config('app.import_batch_id', ${a.batchId}, true)`;
      const { memberA, coupleId } = await importedCouple(a, tx, a.rowIds.slice(2));
      await tx`update app.member_records set couple_id = ${coupleId} where id = ${memberA}`;
      opened();
      await hold;
      throw new Rollback();
    }).catch((e: unknown) => {
      if (!(e instanceof Rollback)) throw e;
    });
    await open;
    // from a second connection, the manager's activity edit of the imported member is not touched by the guard
    await asApi(staffCtx, async (tx) => {
      await tx`update app.member_records set active = false where id = ${memberId}`;
    });
    release();
    await apply;
    const [row] = await owner`select active, import_row_id from app.member_records where id = ${memberId}`;
    expect(row).toEqual({ active: false, import_row_id: a.rowIds[0] });
    // and the same edit after the apply is over
    await asApi(staffCtx, async (tx) => {
      await tx`update app.member_records set active = true where id = ${memberId}`;
    });
    const [after] = await owner`select active from app.member_records where id = ${memberId}`;
    expect(after?.['active']).toBe(true);
  });
});
