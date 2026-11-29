import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { asApi, expectRule, expectSqlState, owner, type ApiContext } from './support/db.js';
import {
  type Actor,
  type Branch,
  assignTrainer,
  managerActor,
  operatorActor,
  seedBranch,
  seedImportBatch,
  seedImportRow,
  seedManager,
  seedMember,
  seedOperation,
  seedPackage,
  seedProvider,
  seedStaffActor,
} from './support/fixtures.js';
import { STANDARD_FILE, importEnv, seedImportWorld, stageValidateApprove, writeFile } from './support/imports.js';

// Member importer, migration A: staging rows that may be skeletons, package rows, imported couples, the
// import_used ledger entry and the applied audit row. 2026-03-01 is a plain date; nothing here depends on it.

const ctxOf = (b: Branch, actor: Actor): ApiContext => ({ orgId: b.orgId, branchId: b.branchId, actor });

/** A validated batch with one valid row and a manager approval bound to its digest (owner fixture). */
async function approvedBatch() {
  const b = await seedBranch();
  const batchId = await seedImportBatch(b);
  const rowId = await seedImportRow(b, batchId, 1);
  const approver = await seedManager(b);
  const digest = randomBytes(32);
  await owner`update app.import_rows set state = 'valid' where id = ${rowId}`;
  await owner`
    update app.import_batches
    set state = 'validated', row_count = 1, valid_count = 1, error_count = 0, validated_digest = ${digest},
        approved_by_staff_id = ${approver}, approved_at = now(), approved_digest = ${digest}
    where id = ${batchId}`;
  return { b, batchId, rowId, digest, approver };
}

const clearRow = (rowId: string) => owner`
  update app.import_rows
  set state = 'error', external_member_key = null, display_name = null, phone_e164 = null,
      remaining_workouts = null, expires_on = null, trainer_external_key = null,
      mapped_trainer_staff_id = null, active = null
  where id = ${rowId}`;

/** Inserts a package row (default: a correct personal 12 / level 2 with 5 left). */
function insertPackageRow(
  b: Branch,
  batchId: string,
  rowNumber: number,
  memberRowId: string,
  over: Record<string, unknown> = {},
) {
  const values = {
    organization_id: b.orgId,
    branch_id: b.branchId,
    batch_id: batchId,
    row_number: rowNumber,
    import_row_id: memberRowId,
    kind: 'personal',
    size: 12,
    level: 2,
    sold_on: '2026-03-01',
    remaining: 5,
    list_price_minor: 100000,
    state: 'valid',
    ...over,
  };
  return owner`insert into app.import_package_rows ${owner(values as never)}`;
}

describe('import_rows staging shape', () => {
  it('error_rows_hold_no_member_data', async () => {
    const b = await seedBranch();
    const batchId = await seedImportBatch(b);
    const rowId = await seedImportRow(b, batchId, 1);
    await expectSqlState(
      owner`update app.import_rows set state = 'error' where id = ${rowId}`,
      '23514',
      'import_rows_state_data_check',
    );
    await clearRow(rowId);
    const [row] = await owner`select state, display_name from app.import_rows where id = ${rowId}`;
    expect(row).toMatchObject({ state: 'error', display_name: null });
  });

  it('valid_rows_need_key_name_phone_and_activity', async () => {
    const b = await seedBranch();
    const batchId = await seedImportBatch(b);
    const rowId = await seedImportRow(b, batchId, 1);
    await expectSqlState(
      owner`update app.import_rows set state = 'valid', active = null where id = ${rowId}`,
      '23514',
      'import_rows_state_data_check',
    );
  });

  it('pending_skeleton_rows_hold_only_a_row_number', async () => {
    const b = await seedBranch();
    const batchId = await seedImportBatch(b);
    await expect(
      owner`insert into app.import_rows (organization_id, branch_id, batch_id, row_number)
            values (${b.orgId}, ${b.branchId}, ${batchId}, 3)`,
    ).resolves.toBeDefined();
  });

  it('the_state_data_check_is_validated', async () => {
    const [c] = await owner`
      select convalidated from pg_constraint
      where conname = 'import_rows_state_data_check' and conrelid = 'app.import_rows'::regclass`;
    expect(c?.['convalidated']).toBe(true);
  });
});

describe('import_rows name parts (template v4, D544)', () => {
  it('stages_name_parts', async () => {
    // The standard file with its names as the four v4 columns; row 6 (1237) is left out by its invalid phone.
    const w = await seedImportWorld();
    const std = STANDARD_FILE(w);
    const parts: Record<string, Record<string, string>> = {
      '01234': { first_name_he: 'אנה מריה', last_name_he: 'כהן', first_name_en: 'Anna Maria', last_name_en: 'Cohen' },
      '1235': { first_name_he: 'דנה', last_name_he: 'בן דוד' },
      '1236': { first_name_en: 'Maya', last_name_en: 'Katz' },
      '1237': { first_name_he: 'רון', last_name_he: 'לוי' },
      '1238': { first_name_he: 'נועה', last_name_he: 'בדיקה' },
    };
    const members = std.members.map(({ full_name: _drop, ...rest }) => ({ ...rest, ...parts[String(rest['client_id'])] }));
    const { id } = await stageValidateApprove(w, importEnv(w.dir), await writeFile(w, members, std.packages));

    const staged = await owner`
      select row_number, state, first_name_he, last_name_he, first_name_en, last_name_en, name_he, name_en, display_name
        from app.import_rows where batch_id = ${id} order by row_number`;
    expect(staged.map((r) => Object.values(r))).toEqual([
      [3, 'valid', 'אנה מריה', 'כהן', 'Anna Maria', 'Cohen', 'אנה מריה כהן', 'Anna Maria Cohen', 'אנה מריה כהן'],
      [4, 'valid', 'דנה', 'בן דוד', null, null, 'דנה בן דוד', null, 'דנה בן דוד'],
      [5, 'valid', null, null, 'Maya', 'Katz', null, 'Maya Katz', 'Maya Katz'],
      // an excluded row holds no name, parts included
      [6, 'error', null, null, null, null, null, null, null],
      [7, 'valid', 'נועה', 'בדיקה', null, null, 'נועה בדיקה', null, 'נועה בדיקה'],
    ]);
    const [batch] = await owner`select template_version from app.import_batches where id = ${id}`;
    expect(batch?.['template_version']).toBe(4);
  });

  it('a_one_part_language_leaves_the_row_out_with_a_display_name_issue', async () => {
    const w = await seedImportWorld();
    const std = STANDARD_FILE(w);
    const members = std.members.map((m, i) =>
      i === 0 ? { ...m, full_name: undefined, first_name_he: 'דנה' } : m,
    );
    const { id } = await stageValidateApprove(w, importEnv(w.dir), await writeFile(w, members, std.packages));
    const [row] = await owner`
      select state, issues, first_name_he, display_name from app.import_rows where batch_id = ${id} and row_number = 3`;
    expect(row).toEqual({ state: 'error', issues: [{ field: 'display_name', code: 'missing' }], first_name_he: null, display_name: null });
  });
});

describe('import_batches shape', () => {
  it('an_applied_batch_may_list_excluded_rows', async () => {
    const b = await seedBranch();
    const batchId = await seedImportBatch(b);
    const approver = await seedManager(b);
    const digest = randomBytes(32);
    await owner`
      update app.import_batches
      set state = 'validated', row_count = 2, valid_count = 0, error_count = 2, validated_digest = ${digest},
          approved_by_staff_id = ${approver}, approved_at = now(), approved_digest = ${digest}
      where id = ${batchId}`;
    await expect(
      owner`update app.import_batches set state = 'applied', applied_at = now() where id = ${batchId}`,
    ).resolves.toBeDefined();
  });

  it('mappings_are_empty_or_trainer_and_consultant_maps', async () => {
    const b = await seedBranch();
    const batchId = await seedImportBatch(b);
    await expectSqlState(
      owner`update app.import_batches set trainer_mappings = ${owner.json({ trainer: {} })} where id = ${batchId}`,
      '23514',
      'import_batches_mappings_shape',
    );
    const ok = { trainer: { '12': randomUUID() }, consultant: {} };
    await expect(
      owner`update app.import_batches set trainer_mappings = ${owner.json(ok)} where id = ${batchId}`,
    ).resolves.toBeDefined();
  });

  it('price_snapshot_is_an_array', async () => {
    const b = await seedBranch();
    const batchId = await seedImportBatch(b);
    await expectSqlState(
      owner`update app.import_batches set price_snapshot = '{}'::jsonb where id = ${batchId}`,
      '23514',
      'import_batches_price_snapshot_array',
    );
  });
});

describe('import_package_rows', () => {
  it('package_row_shape_per_kind', async () => {
    const b = await seedBranch();
    const batchId = await seedImportBatch(b);
    const r1 = await seedImportRow(b, batchId, 1);
    const r2 = await seedImportRow(b, batchId, 2);
    const bad: Record<string, unknown>[] = [
      { level: null },
      { kind: 'counselling', size: 10, level: 2, list_price_minor: null, remaining: 3 },
      { kind: 'couples', partner_import_row_id: r2, partner_remaining: null },
      { remaining: 13 },
      { expires_on: '2026-02-01', sold_on: '2026-03-01' },
    ];
    let n = 10;
    for (const over of bad) {
      await expectSqlState(
        insertPackageRow(b, batchId, n++, r1, over),
        '23514',
        'import_package_rows_shape_check',
      );
    }
    await expect(insertPackageRow(b, batchId, n++, r1)).resolves.toBeDefined();
  });

  it('error_package_rows_hold_no_data', async () => {
    const b = await seedBranch();
    const batchId = await seedImportBatch(b);
    const r1 = await seedImportRow(b, batchId, 1);
    await expectSqlState(
      insertPackageRow(b, batchId, 1, r1, { state: 'error' }),
      '23514',
      'import_package_rows_error_data_check',
    );
  });

  it('package_rows_point_at_their_own_batchs_member_rows', async () => {
    const b = await seedBranch();
    const batchId = await seedImportBatch(b);
    const otherBatch = await seedImportBatch(b);
    const foreignRow = await seedImportRow(b, otherBatch, 1);
    await expectSqlState(
      insertPackageRow(b, batchId, 1, foreignRow, { state: 'pending' }),
      '23503',
      'import_package_rows_member_row_fk',
    );
  });

  it('package_rows_freeze_with_the_batch_approval', async () => {
    const b = await seedBranch();
    const batchId = await seedImportBatch(b);
    const memberRow = await seedImportRow(b, batchId, 1);
    const { memberId } = await seedMember(b);
    const pkgRowCounselling = { kind: 'counselling', size: 10, level: null, list_price_minor: null, remaining: 3 };
    await insertPackageRow(b, batchId, 1, memberRow, pkgRowCounselling);
    const packageId = await seedPackage(b, memberId, { count: 3, kind: 'counselling' });
    const approver = await seedManager(b);
    const digest = randomBytes(32);
    await owner`update app.import_rows set state = 'valid' where id = ${memberRow}`;
    await owner`
      update app.import_batches
      set state = 'validated', row_count = 1, valid_count = 1, error_count = 0, validated_digest = ${digest},
          approved_by_staff_id = ${approver}, approved_at = now(), approved_digest = ${digest}
      where id = ${batchId}`;

    await expectRule(insertPackageRow(b, batchId, 2, memberRow, pkgRowCounselling), 'IMPORT_APPROVAL_REQUIRED');
    await expectRule(
      owner`update app.import_package_rows set remaining = 2 where batch_id = ${batchId}`,
      'IMPORT_APPROVAL_REQUIRED',
    );
    await expect(
      owner`update app.import_package_rows set state = 'applied', package_id = ${packageId}
            where batch_id = ${batchId}`,
    ).resolves.toBeDefined();
    await owner`update app.import_batches set state = 'applied', applied_at = now() where id = ${batchId}`;
    await expectRule(
      owner`update app.import_package_rows set remaining = 1 where batch_id = ${batchId}`,
      'IMPORT_ALREADY_EXISTS',
    );
  });

  it('package_rows_follow_import_rows_rls', async () => {
    const b = await seedBranch();
    const batchId = await seedImportBatch(b);
    const r1 = await seedImportRow(b, batchId, 1);
    await insertPackageRow(b, batchId, 1, r1, { state: 'pending' });
    const manager = await managerActor(b);
    const receptionist = await seedStaffActor(b, 'receptionist');
    const count = (a: Actor) =>
      asApi(ctxOf(b, a), (tx) => tx`select id from app.import_package_rows where batch_id = ${batchId}`);
    expect(await count(manager)).toHaveLength(1);
    expect(await count(receptionist)).toHaveLength(0);
    const insertAs = (a: Actor, rowNumber: number) =>
      asApi(
        ctxOf(b, a),
        (tx) => tx`insert into app.import_package_rows (organization_id, branch_id, batch_id, row_number)
                   values (${b.orgId}, ${b.branchId}, ${batchId}, ${rowNumber})`,
      );
    await expect(insertAs(operatorActor(), 2)).resolves.toBeDefined();
    await expectSqlState(insertAs(manager, 3), '42501');
  });
});

describe('imported couples', () => {
  it('an_imported_couple_names_its_batch_and_no_linker', async () => {
    const b = await seedBranch();
    const batchId = await seedImportBatch(b);
    const a = await seedMember(b);
    const c = await seedMember(b);
    const trainer = await seedProvider(b, 'trainer');
    await assignTrainer(b, a.memberId, trainer.staffId);
    await assignTrainer(b, c.memberId, trainer.staffId);
    const [memberA, memberB] = a.memberId < c.memberId ? [a.memberId, c.memberId] : [c.memberId, a.memberId];
    const staff = await seedManager(b);
    await expectSqlState(
      owner`insert into app.couples (organization_id, branch_id, member_a, member_b)
            values (${b.orgId}, ${b.branchId}, ${memberA}, ${memberB})`,
      '23514',
      'couples_linker_check',
    );
    await expectSqlState(
      owner`insert into app.couples (organization_id, branch_id, member_a, member_b, linked_by_staff_id, import_batch_id)
            values (${b.orgId}, ${b.branchId}, ${memberA}, ${memberB}, ${staff}, ${batchId})`,
      '23514',
      'couples_linker_check',
    );
    const coupleId = randomUUID();
    await owner.begin(async (tx) => {
      await tx`
        insert into app.couples (id, organization_id, branch_id, member_a, member_b, import_batch_id)
        values (${coupleId}, ${b.orgId}, ${b.branchId}, ${memberA}, ${memberB}, ${batchId})`;
      await tx`
        update app.member_records set couple_id = ${coupleId}
        where organization_id = ${b.orgId} and branch_id = ${b.branchId} and id in (${memberA}, ${memberB})`;
    });
    const [row] = await owner`select linked_by_staff_id from app.couples where id = ${coupleId}`;
    expect(row?.['linked_by_staff_id']).toBeNull();
  });
});

describe('import_used ledger entries', () => {
  /** An import-source package opened at `count`, with `used` already spent; `extra` adds ledger rows in the tx. */
  async function importPackage(
    count: number,
    used: number,
    extra: (tx: typeof owner, b: Branch, memberId: string, packageId: string, op: string) => Promise<void>,
    withUsedEntry = true,
  ) {
    const b = await seedBranch();
    const batchId = await seedImportBatch(b);
    const rowId = await seedImportRow(b, batchId, 1);
    const { memberId } = await seedMember(b);
    const operationId = await seedOperation(b);
    const packageId = randomUUID();
    const operatorId = randomUUID();
    const entry = (tx: typeof owner, kind: string, delta: number) => tx`
      insert into app.credit_ledger
        (organization_id, branch_id, member_id, package_id, entry_kind, delta, reason, actor_operator_id,
         actor_role, operation_id)
      values (${b.orgId}, ${b.branchId}, ${memberId}, ${packageId}, ${kind}, ${delta}, 'import', ${operatorId},
              'operator', ${operationId})`;
    await owner.begin(async (t) => {
      const tx = t as unknown as typeof owner;
      await tx`
        insert into app.workout_packages
          (id, organization_id, branch_id, member_id, count, used, source, import_row_id, kind)
        values (${packageId}, ${b.orgId}, ${b.branchId}, ${memberId}, ${count}, ${used}, 'import', ${rowId},
                'personal')`;
      await entry(tx, 'opening', count);
      if (withUsedEntry && used > 0) await entry(tx, 'import_used', -used);
      await extra(tx, b, memberId, packageId, operationId);
    });
    return { b, memberId, packageId, operationId };
  }

  it('an_import_package_opens_at_count_and_records_its_used_part', async () => {
    const w = await importPackage(12, 5, async () => {});
    const [row] = await owner`select sum(delta)::int as s from app.credit_ledger where package_id = ${w.packageId}`;
    expect(row?.['s']).toBe(7);
  });

  it('import_used_is_negative_and_bare', async () => {
    const ledgerRow = (tx: typeof owner, b: Branch, m: string, p: string, op: string, delta: number, appt: string | null) =>
      tx`insert into app.credit_ledger
           (organization_id, branch_id, member_id, package_id, appointment_id, entry_kind, delta, reason,
            actor_operator_id, actor_role, operation_id)
         values (${b.orgId}, ${b.branchId}, ${m}, ${p}, ${appt}, 'import_used', ${delta}, 'import',
                 ${randomUUID()}, 'operator', ${op})`;
    await expectSqlState(
      importPackage(12, 0, (tx, b, m, p, op) => ledgerRow(tx, b, m, p, op, 0, null) as never),
      '23514',
      'credit_ledger_kind_shape_check',
    );
    await expectSqlState(
      importPackage(12, 0, (tx, b, m, p, op) => ledgerRow(tx, b, m, p, op, -1, randomUUID()) as never),
      '23514',
      'credit_ledger_kind_shape_check',
    );
  });

  it('import_used_at_most_once_per_package', async () => {
    await expectSqlState(
      importPackage(12, 5, async (tx, b, m, p, op) => {
        await tx`insert into app.credit_ledger
                   (organization_id, branch_id, member_id, package_id, entry_kind, delta, reason,
                    actor_operator_id, actor_role, operation_id)
                 values (${b.orgId}, ${b.branchId}, ${m}, ${p}, 'import_used', -1, 'import', ${randomUUID()},
                         'operator', ${op})`;
      }),
      '23505',
      'credit_ledger_import_used_once',
    );
  });

  it('import_used_only_on_import_packages', async () => {
    const b = await seedBranch();
    const { memberId } = await seedMember(b);
    const packageId = await seedPackage(b, memberId, { count: 12 });
    const operationId = await seedOperation(b);
    await expectRule(
      owner`insert into app.credit_ledger
              (organization_id, branch_id, member_id, package_id, entry_kind, delta, reason, actor_operator_id,
               actor_role, operation_id)
            values (${b.orgId}, ${b.branchId}, ${memberId}, ${packageId}, 'import_used', -1, 'import',
                    ${randomUUID()}, 'operator', ${operationId})`,
      'LEDGER_MISMATCH',
    );
  });

  it('the_ledger_check_counts_import_used_by_its_size', async () => {
    const b = await seedBranch();
    const batchId = await seedImportBatch(b);
    const rowId = await seedImportRow(b, batchId, 1);
    const { memberId } = await seedMember(b);
    const operationId = await seedOperation(b);
    const packageId = randomUUID();
    await expectRule(
      owner.begin(async (tx) => {
        await tx`
          insert into app.workout_packages
            (id, organization_id, branch_id, member_id, count, used, source, import_row_id, kind)
          values (${packageId}, ${b.orgId}, ${b.branchId}, ${memberId}, 12, 5, 'import', ${rowId}, 'personal')`;
        for (const [kind, delta] of [['opening', 12], ['import_used', -4]] as const) {
          await tx`
            insert into app.credit_ledger
              (organization_id, branch_id, member_id, package_id, entry_kind, delta, reason, actor_operator_id,
               actor_role, operation_id)
            values (${b.orgId}, ${b.branchId}, ${memberId}, ${packageId}, ${kind}, ${delta}, 'import',
                    ${randomUUID()}, 'operator', ${operationId})`;
        }
      }),
      'LEDGER_MISMATCH',
    );
  });
});

describe('import applied audit', () => {
  it('applying_a_batch_writes_one_import_applied_audit_row', async () => {
    const b = await seedBranch();
    const batchId = await seedImportBatch(b);
    const r1 = await seedImportRow(b, batchId, 1);
    const r2 = await seedImportRow(b, batchId, 2);
    const r3 = await seedImportRow(b, batchId, 3);
    const approver = await seedManager(b);
    const digest = randomBytes(32);
    await owner`update app.import_rows set state = 'valid' where id in (${r1}, ${r2})`;
    await clearRow(r3);
    await owner`
      update app.import_batches
      set state = 'validated', row_count = 3, valid_count = 2, error_count = 1, validated_digest = ${digest},
          approved_by_staff_id = ${approver}, approved_at = now(), approved_digest = ${digest}
      where id = ${batchId}`;
    for (const r of [r1, r2]) {
      const { memberId } = await seedMember(b);
      await owner`update app.import_rows set state = 'applied', member_id = ${memberId} where id = ${r}`;
    }
    await owner`update app.import_batches set state = 'applied', applied_at = now() where id = ${batchId}`;
    const rows = await owner`
      select action, actor_role, after_redacted from app.audit_log
      where subject_kind = 'import_batch' and subject_id = ${batchId} and action = 'import_applied'`;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: 'import_applied',
      actor_role: 'operator',
      after_redacted: { members: 2, excluded: 1, packages: 0 },
    });
  });
});
