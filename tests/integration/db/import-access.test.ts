import { randomBytes, randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import { type ApiContext, asApi, expectRule, expectSqlState, owner } from './support/db.js';
import {
  type Actor,
  type Branch,
  assignTrainer,
  managerActor,
  nextClientNumber,
  operatorActor,
  randomPhone,
  registerPhone,
  seedBranch,
  seedBranchIn,
  seedImportBatch,
  seedImportRow,
  seedManager,
  seedMember,
  seedProvider,
  seedStaff,
} from './support/fixtures.js';

// Member importer, migration B: the operator's access arms, the definer reads, the stale-approval recheck.
// Every boolean helper must answer false, never NULL, for a missing setting, batch or key.

const ctxOf = (b: Branch, actor: Actor): ApiContext => ({ orgId: b.orgId, branchId: b.branchId, actor });

type Approved = {
  b: Branch;
  batchId: string;
  rowId: string;
  approver: string;
  trainerStaffId: string;
  trainerProfileId: string;
  trainerSerial: number;
  priceId: string;
  priceMinor: number;
  ctx: ApiContext;
};

/** An owner-built validated and approved batch: one valid row, one trainer mapping, one price in the snapshot. */
async function approvedImportBatch(b?: Branch): Promise<Approved> {
  const branch = b ?? (await seedBranch());
  const trainer = await seedProvider(branch, 'trainer');
  const [staff] = await owner`select staff_number from app.staff_members where id = ${trainer.staffId}`;
  const trainerSerial = Number(staff?.['staff_number']);
  const [price] = await owner`
    select id, kind, size, level, price_minor from app.package_prices
    where branch_id = ${branch.branchId} and retired_at is null order by id limit 1`;
  const priceMinor = Number(price?.['price_minor']);
  const batchId = await seedImportBatch(branch);
  const rowId = await seedImportRow(branch, batchId, 1);
  const approver = await seedManager(branch);
  const digest = randomBytes(32);
  const snapshot = [
    {
      id: price?.['id'],
      kind: price?.['kind'],
      size: price?.['size'],
      level: price?.['level'],
      price_minor: priceMinor,
    },
  ];
  const mappings = { trainer: { [String(trainerSerial)]: trainer.staffId }, consultant: {} };
  await owner`update app.import_rows set state = 'valid' where id = ${rowId}`;
  await owner`
    update app.import_batches
    set trainer_mappings = ${owner.json(mappings)}, price_snapshot = ${owner.json(snapshot)}
    where id = ${batchId}`;
  await owner`
    update app.import_batches
    set state = 'validated', row_count = 1, valid_count = 1, error_count = 0, validated_digest = ${digest},
        approved_by_staff_id = ${approver}, approved_at = now(), approved_digest = ${digest}
    where id = ${batchId}`;
  return {
    b: branch,
    batchId,
    rowId,
    approver,
    trainerStaffId: trainer.staffId,
    trainerProfileId: trainer.profileId,
    trainerSerial,
    priceId: String(price?.['id']),
    priceMinor,
    ctx: ctxOf(branch, operatorActor()),
  };
}

/** `asApi`, whose transaction first names the import batch the way the importer does. */
function inImport<T>(
  ctx: ApiContext,
  batchId: string | null,
  fn: (tx: postgres.TransactionSql) => Promise<T>,
): Promise<T> {
  return asApi(ctx, async (tx) => {
    if (batchId !== null) {
      await tx`select set_config('app.import_batch_id', ${batchId}, true)`;
    }
    return fn(tx);
  });
}

/** The operator id the context carries (the fixture always sets one). */
const operatorId = (a: Approved): string => a.ctx.actor.operatorId ?? '';

class Rollback extends Error {}

/** Runs `fn` inside the import context and rolls the transaction back; resolves when `fn` did not throw. */
async function rolledBack(
  ctx: ApiContext,
  batchId: string | null,
  fn: (tx: postgres.TransactionSql) => Promise<unknown>,
): Promise<void> {
  try {
    await inImport(ctx, batchId, async (tx) => {
      await fn(tx);
      throw new Rollback();
    });
  } catch (e) {
    if (!(e instanceof Rollback)) throw e;
  }
}

const applying = (ctx: ApiContext, batchId: string | null) =>
  inImport(ctx, batchId, async (tx) => {
    const [r] = await tx`select app.import_applying() as v`;
    return r?.['v'];
  });

const insertCustomer = (tx: postgres.TransactionSql, b: Branch, formOfAddress: string | null = null) =>
  tx`
    insert into app.customers (id, organization_id, display_name, form_of_address)
    values (${randomUUID()}, ${b.orgId}, ${'member-' + randomUUID()}, ${formOfAddress})`;

describe('three-valued logic: the boolean helpers answer false, never NULL', () => {
  it('import_applying_is_false_without_a_batch_setting', async () => {
    const a = await approvedImportBatch();
    await expect(applying(a.ctx, null)).resolves.toBe(false);
  });

  it('import_applying_is_false_for_an_unknown_batch_and_an_empty_setting', async () => {
    const a = await approvedImportBatch();
    await expect(applying(a.ctx, randomUUID())).resolves.toBe(false);
    await expect(
      inImport(a.ctx, null, async (tx) => {
        await tx`select set_config('app.import_batch_id', '', true)`;
        const [r] = await tx`select app.import_applying() as v, app.ctx_import_batch() as c`;
        return r;
      }),
    ).resolves.toEqual({ v: false, c: null });
  });

  it('import_row_in_batch_is_false_for_a_null_unknown_or_foreign_row', async () => {
    const a = await approvedImportBatch();
    const other = await approvedImportBatch(a.b);
    const rows = await inImport(a.ctx, a.batchId, async (tx) => {
      const [r] = await tx`
        select app.import_row_in_batch(null::uuid) as nul,
               app.import_row_in_batch(${randomUUID()}::uuid) as unknown_row,
               app.import_row_in_batch(${other.rowId}::uuid) as foreign_row,
               app.import_row_in_batch(${a.rowId}::uuid) as own_row`;
      return r;
    });
    expect(rows).toEqual({ nul: false, unknown_row: false, foreign_row: false, own_row: true });
    // without a batch setting even the row's own batch is not open
    const closed = await inImport(a.ctx, null, async (tx) => {
      const [r] = await tx`select app.import_row_in_batch(${a.rowId}::uuid) as v`;
      return r?.['v'];
    });
    expect(closed).toBe(false);
  });

  it('import_package_in_batch_is_false_for_a_null_or_unknown_package', async () => {
    const a = await approvedImportBatch();
    const r = await inImport(a.ctx, a.batchId, async (tx) => {
      const [x] = await tx`
        select app.import_package_in_batch(null::uuid) as nul,
               app.import_package_in_batch(${randomUUID()}::uuid) as unknown_package`;
      return x;
    });
    expect(r).toEqual({ nul: false, unknown_package: false });
  });
});

describe('import arms', () => {
  it('import_arms_open_only_for_an_approved_batch_in_the_context_branch', async () => {
    const b = await seedBranch();
    const ctx = ctxOf(b, operatorActor());

    // uploaded
    const uploaded = await seedImportBatch(b);
    await expect(applying(ctx, uploaded)).resolves.toBe(false);
    await expectSqlState(
      rolledBack(ctx, uploaded, (tx) => insertCustomer(tx, b)),
      '42501',
    );

    // validated, not approved
    const validated = await seedImportBatch(b);
    await owner`
      update app.import_batches
      set state = 'validated', row_count = 0, valid_count = 0, error_count = 0, validated_digest = ${randomBytes(32)}
      where id = ${validated}`;
    await expect(applying(ctx, validated)).resolves.toBe(false);
    await expectSqlState(
      rolledBack(ctx, validated, (tx) => insertCustomer(tx, b)),
      '42501',
    );

    // approved
    const a = await approvedImportBatch(b);
    await expect(applying(ctx, a.batchId)).resolves.toBe(true);
    await expect(rolledBack(ctx, a.batchId, (tx) => insertCustomer(tx, b))).resolves.toBeUndefined();
    // the customer arm leaves the form of address null
    await expectSqlState(
      rolledBack(ctx, a.batchId, (tx) => insertCustomer(tx, b, 'f')),
      '42501',
    );
  });

  it('an_applied_batch_opens_no_arm', async () => {
    const a = await approvedImportBatch();
    await owner`update app.import_batches set state = 'applied', applied_at = now() where id = ${a.batchId}`;
    await expect(applying(a.ctx, a.batchId)).resolves.toBe(false);
  });

  it('another_branchs_operator_gets_no_arm', async () => {
    const a = await approvedImportBatch();
    const other = await seedBranchIn(a.b.orgId);
    const ctx = ctxOf(other, operatorActor());
    await expect(applying(ctx, a.batchId)).resolves.toBe(false);
    await expectSqlState(
      rolledBack(ctx, a.batchId, async (tx) => {
        const customerId = randomUUID();
        await tx`insert into app.customers (id, organization_id, display_name)
                 values (${customerId}, ${a.b.orgId}, ${'member-' + customerId})`;
        await tx`
          insert into app.member_records
            (id, organization_id, branch_id, customer_id, phone_e164, active, workout_history_state, import_row_id)
          values (${randomUUID()}, ${a.b.orgId}, ${a.b.branchId}, ${customerId}, ${randomPhone()}, true,
                  'unknown', ${a.rowId})`;
      }),
      '42501',
    );
  });

  it('a_manager_as_app_api_gets_no_import_arm', async () => {
    const a = await approvedImportBatch();
    const manager = await managerActor(a.b);
    const ctx = ctxOf(a.b, manager);
    await expect(applying(ctx, a.batchId)).resolves.toBe(false);
    await expectSqlState(
      rolledBack(ctx, a.batchId, async (tx) => {
        const { memberId } = await seedMember(a.b);
        await tx`
          insert into app.phone_registry (id, organization_id, branch_id, member_id, phone_e164, import_row_id)
          values (${randomUUID()}, ${a.b.orgId}, ${a.b.branchId}, ${memberId}, ${randomPhone()}, ${a.rowId})`;
      }),
      '42501',
    );
  });

  it('member_records_and_phone_registry_arms_follow_the_rows_of_the_batch', async () => {
    const a = await approvedImportBatch();
    const otherBatch = await approvedImportBatch(a.b);
    const phone = randomPhone();
    const memberInsert = (tx: postgres.TransactionSql, customerId: string, rowId: string) => tx`
      insert into app.member_records
        (id, organization_id, branch_id, customer_id, phone_e164, active, workout_history_state, import_row_id)
      values (${randomUUID()}, ${a.b.orgId}, ${a.b.branchId}, ${customerId}, ${phone}, true, 'unknown', ${rowId})`;
    await rolledBack(a.ctx, a.batchId, async (tx) => {
      const customerId = randomUUID();
      await tx`insert into app.customers (id, organization_id, display_name)
               values (${customerId}, ${a.b.orgId}, ${'member-' + customerId})`;
      await memberInsert(tx, customerId, a.rowId);
      const [m] = await tx`select id from app.member_records where customer_id = ${customerId}`;
      // the SELECT arm shows the imported member to the operator, and the UPDATE arm lets it be changed
      expect(m).toBeDefined();
      await tx`update app.member_records set couple_id = null where id = ${m?.['id']}`;
      await tx`
        insert into app.phone_registry
          (id, organization_id, branch_id, member_id, phone_e164, registered_by_staff_id, import_row_id)
        values (${randomUUID()}, ${a.b.orgId}, ${a.b.branchId}, ${m?.['id']}, ${phone}, null, ${a.rowId})`;
    });
    // a row of another batch is not this batch's
    await expectSqlState(
      rolledBack(a.ctx, a.batchId, async (tx) => {
        const customerId = randomUUID();
        await tx`insert into app.customers (id, organization_id, display_name)
                 values (${customerId}, ${a.b.orgId}, ${'member-' + customerId})`;
        await memberInsert(tx, customerId, otherBatch.rowId);
      }),
      '42501',
    );
  });

  it('operator_arms_demand_operator_provenance', async () => {
    const a = await approvedImportBatch();
    const { memberId } = await seedMember(a.b);
    const staff = await seedStaff(a.b.orgId);
    // an assignment naming a staff actor, not the operator
    await expectSqlState(
      rolledBack(a.ctx, a.batchId, (tx) => tx`
        insert into app.trainer_assignments
          (organization_id, branch_id, member_id, trainer_staff_id, valid_from, reason, actor_staff_id, actor_role)
        values (${a.b.orgId}, ${a.b.branchId}, ${memberId}, ${a.trainerStaffId}, now(), 'import', ${staff},
                'operator')`),
      '42501',
    );
    // the ledger arm needs an import package of this batch
    await expectSqlState(
      rolledBack(a.ctx, a.batchId, (tx) => tx`
        insert into app.credit_ledger
          (organization_id, branch_id, member_id, package_id, entry_kind, delta, reason, actor_role,
           actor_operator_id)
        values (${a.b.orgId}, ${a.b.branchId}, ${memberId}, ${randomUUID()}, 'opening', 1, 'x', 'operator',
                ${operatorId(a)})`),
      '42501',
    );
    // the api_operations arm keys the row by the batch id
    await expectSqlState(
      rolledBack(a.ctx, a.batchId, (tx) => tx`
        insert into app.api_operations
          (id, organization_id, branch_id, request_principal_id, operation_kind, idempotency_key, request_hash,
           state, lease_until, replay_until)
        values (${randomUUID()}, ${a.b.orgId}, ${a.b.branchId}, ${operatorId(a)}, 'import.apply',
                ${randomUUID()}, ${randomBytes(32)}, 'processing', now() + interval '1 minute', now() + interval '1 day')`),
      '42501',
    );
    await expect(
      rolledBack(a.ctx, a.batchId, (tx) => tx`
        insert into app.api_operations
          (id, organization_id, branch_id, request_principal_id, operation_kind, idempotency_key, request_hash,
           state, lease_until, replay_until)
        values (${randomUUID()}, ${a.b.orgId}, ${a.b.branchId}, ${operatorId(a)}, 'import.apply',
                ${a.batchId}, ${randomBytes(32)}, 'processing', now() + interval '1 minute', now() + interval '1 day')`),
    ).resolves.toBeUndefined();
  });

  it('package_sales_import_arm_needs_an_approved_batch', async () => {
    const a = await approvedImportBatch();
    const uploaded = await seedImportBatch(a.b);
    const uploadedRow = await seedImportRow(a.b, uploaded, 1);
    const { memberId } = await seedMember(a.b);
    const insertSale = (tx: postgres.TransactionSql, rowId: string) => tx`
      insert into app.package_sales
        (organization_id, branch_id, source, kind, size, level, price_minor, sold_on, member_id, import_row_id)
      values (${a.b.orgId}, ${a.b.branchId}, 'import', 'personal', 12, 2, 100000, '2026-03-01', ${memberId},
              ${rowId})`;
    // no batch setting: closed, though the caller is the operator (the old arm was open)
    await expectSqlState(
      rolledBack(a.ctx, null, (tx) => insertSale(tx, a.rowId)),
      '42501',
    );
    // a row of a batch that is not approved
    await expectSqlState(
      rolledBack(a.ctx, uploaded, (tx) => insertSale(tx, uploadedRow)),
      '42501',
    );
    // the approved batch's own row
    await expect(rolledBack(a.ctx, a.batchId, (tx) => insertSale(tx, a.rowId))).resolves.toBeUndefined();
  });
});

describe('operator definer reads', () => {
  it('definer_reads_refuse_non_operators', async () => {
    const a = await approvedImportBatch();
    const manager = await managerActor(a.b);
    const ctx = ctxOf(a.b, manager);
    await expectRule(
      asApi(ctx, (tx) => tx`select * from app.import_branch(${a.b.branchId})`),
      'FORBIDDEN',
    );
    await expectRule(asApi(ctx, (tx) => tx`select * from app.import_staff_directory()`), 'FORBIDDEN');
    await expectRule(asApi(ctx, (tx) => tx`select * from app.import_price_list()`), 'FORBIDDEN');
    await expectRule(
      asApi(
        ctx,
        (tx) => tx`select * from app.import_collisions(${a.batchId}, ${tx.array([1])}::integer[],
                    ${tx.array(['01234'])}::text[], ${tx.array([randomPhone()])}::text[])`,
      ),
      'FORBIDDEN',
    );
    await expectRule(asApi(ctx, (tx) => tx`select app.import_recheck(${a.batchId})`), 'FORBIDDEN');
  });

  it('import_branch_returns_org_and_timezone', async () => {
    const a = await approvedImportBatch();
    const rows = await asApi(
      { orgId: '', branchId: '', actor: operatorActor() },
      (tx) => tx`select organization_id, timezone from app.import_branch(${a.b.branchId})`,
    );
    expect(rows).toEqual([{ organization_id: a.b.orgId, timezone: 'Asia/Jerusalem' }]);
    const none = await asApi(
      { orgId: '', branchId: '', actor: operatorActor() },
      (tx) => tx`select * from app.import_branch(${randomUUID()})`,
    );
    expect(none).toEqual([]);
  });

  it('staff_directory_lists_eligible_providers_with_their_serials', async () => {
    const b = await seedBranch();
    const trainer = await seedProvider(b, 'trainer');
    const consultant = await seedProvider(b, 'consultant');
    const disabledProfile = await seedProvider(b, 'trainer');
    const revoked = await seedProvider(b, 'trainer');
    const disabledStaff = await seedProvider(b, 'trainer');
    const elsewhere = await seedProvider(await seedBranchIn(b.orgId), 'trainer');
    const otherOrg = await seedProvider(await seedBranch(), 'trainer');
    await owner`update app.provider_profiles set enabled = false where id = ${disabledProfile.profileId}`;
    await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${revoked.staffId}`;
    await owner`update app.staff_members set state = 'disabled' where id = ${disabledStaff.staffId}`;

    const rows = await asApi(
      ctxOf(b, operatorActor()),
      (tx) => tx`select staff_number, staff_id, display_name, provider_kind from app.import_staff_directory()`,
    );
    const names = await owner`
      select id, staff_number, display_name from app.staff_members where id in ${owner([
        trainer.staffId,
        consultant.staffId,
      ])}`;
    const byId = new Map(names.map((n) => [n['id'] as string, n]));
    expect(rows).toHaveLength(2);
    expect(rows).toEqual(
      expect.arrayContaining([
        {
          staff_number: byId.get(trainer.staffId)?.['staff_number'],
          staff_id: trainer.staffId,
          display_name: byId.get(trainer.staffId)?.['display_name'],
          provider_kind: 'trainer',
        },
        {
          staff_number: byId.get(consultant.staffId)?.['staff_number'],
          staff_id: consultant.staffId,
          display_name: byId.get(consultant.staffId)?.['display_name'],
          provider_kind: 'consultant',
        },
      ]),
    );
    const listed = rows.map((r) => r['staff_id']);
    for (const absent of [disabledProfile, revoked, disabledStaff, elsewhere, otherOrg]) {
      expect(listed).not.toContain(absent.staffId);
    }
  });

  it('staff_directory_lists_a_two_kind_provider_once_per_kind', async () => {
    const b = await seedBranch();
    const both = await seedProvider(b, 'trainer');
    await owner.begin(async (tx) => {
      await tx`insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
               values (${b.orgId}, ${b.branchId}, ${both.staffId}, 'consultant', true, true)`;
      await tx`insert into app.provider_profiles
                 (organization_id, branch_id, staff_id, provider_kind, enabled, whatsapp_opt_in)
               values (${b.orgId}, ${b.branchId}, ${both.staffId}, 'consultant', true, false)`;
    });
    const rows = await asApi(
      ctxOf(b, operatorActor()),
      (tx) => tx`select provider_kind from app.import_staff_directory() order by provider_kind`,
    );
    expect(rows).toEqual([{ provider_kind: 'consultant' }, { provider_kind: 'trainer' }]);
  });

  it('price_list_returns_live_entries_only', async () => {
    const b = await seedBranch();
    const ctx = ctxOf(b, operatorActor());
    const before = await asApi(ctx, (tx) => tx`select id from app.import_price_list()`);
    expect(before).toHaveLength(15);
    const retired = String(before[0]?.['id']);
    await owner`update app.package_prices set retired_at = now() where id = ${retired}`;
    const after = await asApi(ctx, (tx) => tx`select id, kind, size, level, price_minor from app.import_price_list()`);
    expect(after).toHaveLength(14);
    expect(after.map((r) => r['id'])).not.toContain(retired);
  });

  it('collisions_name_rows_fields_and_codes_only', async () => {
    const b = await seedBranch();
    const otherBranch = await seedBranchIn(b.orgId);
    const otherOrg = await seedBranch();
    const p1 = randomPhone();
    const p2 = randomPhone();
    await seedMember(b, { clientNumber: '01234', phone: p1 });
    await seedMember(otherBranch, { clientNumber: '05555', phone: p2 });
    await seedMember(otherOrg, { clientNumber: '07777' });
    const batchId = await seedImportBatch(b);
    const linkRow = await seedImportRow(b, batchId, 1);
    const linked = await seedMember(b);
    await owner`
      insert into app.import_source_links
        (organization_id, branch_id, source_system, external_member_key, member_id, import_row_id)
      values (${b.orgId}, ${b.branchId}, 'test-sheet', '08888', ${linked.memberId}, ${linkRow})`;
    // a registered member: the registry's phone is the member record's phone (phone_registry_member_phone_fk)
    const registryPhone = randomPhone();
    const registryMember = await seedMember(b, { phone: registryPhone });
    await registerPhone(b, registryMember.memberId);

    const rows = await asApi(
      ctxOf(b, operatorActor()),
      (tx) => tx`
        select row_number, field, code from app.import_collisions(
          ${batchId},
          ${tx.array([3, 4, 5, 6, 7, 8])}::integer[],
          ${tx.array(['01234', '05555', '07777', '08888', '09999', '09998'])}::text[],
          ${tx.array([randomPhone(), p2, p1, randomPhone(), randomPhone(), registryPhone])}::text[])`,
    );
    expect(rows).toEqual([
      { row_number: 3, field: 'external_member_key', code: 'collision' },
      { row_number: 4, field: 'external_member_key', code: 'collision' },
      { row_number: 5, field: 'phone_e164', code: 'collision' },
      { row_number: 6, field: 'external_member_key', code: 'collision' },
      { row_number: 8, field: 'phone_e164', code: 'collision' },
    ]);
  });

  it('collisions_report_both_fields_of_one_row_in_field_order', async () => {
    const b = await seedBranch();
    const phone = randomPhone();
    await seedMember(b, { clientNumber: '01234', phone });
    const batchId = await seedImportBatch(b);
    const rows = await asApi(
      ctxOf(b, operatorActor()),
      (tx) => tx`
        select row_number, field, code from app.import_collisions(
          ${batchId}, ${tx.array([9])}::integer[], ${tx.array(['01234'])}::text[], ${tx.array([phone])}::text[])`,
    );
    expect(rows).toEqual([
      { row_number: 9, field: 'external_member_key', code: 'collision' },
      { row_number: 9, field: 'phone_e164', code: 'collision' },
    ]);
  });

  it('collisions_refuse_a_batch_outside_the_context_branch', async () => {
    const a = await approvedImportBatch();
    const other = await seedBranchIn(a.b.orgId);
    const call = (batch: string, ctx: ApiContext) =>
      asApi(
        ctx,
        (tx) => tx`select * from app.import_collisions(${batch}, ${tx.array([1])}::integer[],
                     ${tx.array(['01234'])}::text[], ${tx.array([randomPhone()])}::text[])`,
      );
    await expectRule(call(a.batchId, ctxOf(other, operatorActor())), 'NOT_FOUND');
    await expectRule(call(randomUUID(), a.ctx), 'NOT_FOUND');
  });
});

describe('app.import_recheck', () => {
  const recheck = (a: Approved) => asApi(a.ctx, (tx) => tx`select app.import_recheck(${a.batchId})`);

  it('recheck_passes_for_a_fresh_approval', async () => {
    const a = await approvedImportBatch();
    await expect(recheck(a)).resolves.toBeDefined();
  });

  it('recheck_refuses_a_batch_outside_the_context_branch', async () => {
    const a = await approvedImportBatch();
    const other = await seedBranchIn(a.b.orgId);
    await expectRule(
      asApi(ctxOf(other, operatorActor()), (tx) => tx`select app.import_recheck(${a.batchId})`),
      'NOT_FOUND',
    );
  });

  it('recheck_refuses_a_batch_that_was_never_approved', async () => {
    const b = await seedBranch();
    const batchId = await seedImportBatch(b);
    await expectRule(
      asApi(ctxOf(b, operatorActor()), (tx) => tx`select app.import_recheck(${batchId})`),
      'IMPORT_STALE',
    );
  });

  it('recheck_passes_exactly_at_the_edge_of_the_window_minus_a_minute', async () => {
    const a = await approvedImportBatch();
    await owner.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update app.import_batches set approved_at = now() - interval '6 days 23 hours'
               where id = ${a.batchId}`;
    });
    await expect(recheck(a)).resolves.toBeDefined();
  });

  it.each([
    [
      'approval_older_than_seven_days',
      async (a: Approved) => {
        await owner.begin(async (tx) => {
          await tx`set local session_replication_role = replica`;
          await tx`update app.import_batches set approved_at = now() - interval '8 days' where id = ${a.batchId}`;
        });
      },
    ],
    [
      'approver_grant_revoked',
      async (a: Approved) => {
        await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${a.approver}`;
      },
    ],
    [
      'mapped_trainer_disabled',
      async (a: Approved) => {
        await owner`update app.provider_profiles set enabled = false where id = ${a.trainerProfileId}`;
      },
    ],
    [
      'mapped_trainer_staff_disabled',
      async (a: Approved) => {
        await owner`update app.staff_members set state = 'disabled' where id = ${a.trainerStaffId}`;
      },
    ],
    [
      'mapped_trainer_grant_revoked',
      async (a: Approved) => {
        await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${a.trainerStaffId}`;
      },
    ],
    [
      'mapped_serial_no_longer_the_staff_number',
      async (a: Approved) => {
        // staff_number is fixed, so the batch names a serial the staff member never had
        const mappings = { trainer: { [String(a.trainerSerial + 100000)]: a.trainerStaffId }, consultant: {} };
        await owner.begin(async (tx) => {
          await tx`set local session_replication_role = replica`;
          await tx`update app.import_batches set trainer_mappings = ${tx.json(mappings)} where id = ${a.batchId}`;
        });
      },
    ],
    [
      'snapshot_price_edited',
      async (a: Approved) => {
        await owner`update app.package_prices set price_minor = price_minor + 100 where id = ${a.priceId}`;
      },
    ],
    [
      'snapshot_price_retired',
      async (a: Approved) => {
        await owner`update app.package_prices set retired_at = now() where id = ${a.priceId}`;
      },
    ],
  ])('recheck_refuses_%s', async (_name, change) => {
    const a = await approvedImportBatch();
    await change(a);
    await expectRule(recheck(a), 'IMPORT_STALE');
  });
});

describe('staff arms refuse import provenance', () => {
  it('a_staff_session_cannot_insert_a_package_that_claims_the_import_source', async () => {
    const a = await approvedImportBatch();
    const manager = await managerActor(a.b);
    const { memberId } = await seedMember(a.b);
    const insert = (tx: postgres.TransactionSql, source: string, rowId: string | null) => tx`
      insert into app.workout_packages
        (organization_id, branch_id, member_id, count, used, source, entered_by_staff_id, import_row_id)
      values (${a.b.orgId}, ${a.b.branchId}, ${memberId}, 5, 0, ${source},
              ${source === 'import' ? null : a.approver}, ${rowId})`;
    // control: the ordinary staff entry still works
    await rolledBack(ctxOf(a.b, manager), null, (tx) => insert(tx, 'consultant_entry', null));
    await expectSqlState(rolledBack(ctxOf(a.b, manager), null, (tx) => insert(tx, 'import', a.rowId)), '42501');
    // the import_row_id alone is refused too (the source CHECK would also reject this pairing)
    await expectSqlState(
      rolledBack(ctxOf(a.b, manager), null, (tx) => insert(tx, 'consultant_entry', a.rowId)),
      '42501',
    );
  });

  it('a_staff_session_cannot_insert_a_member_record_that_names_an_import_row', async () => {
    const a = await approvedImportBatch();
    const manager = await managerActor(a.b);
    const insert = (tx: postgres.TransactionSql, customerId: string, rowId: string | null) => tx`
      insert into app.member_records
        (id, organization_id, branch_id, customer_id, phone_e164, active, workout_history_state, import_row_id)
      values (${randomUUID()}, ${a.b.orgId}, ${a.b.branchId}, ${customerId}, ${randomPhone()}, false, 'unknown', ${rowId})`;
    const customer = async () => {
      const id = randomUUID();
      await owner.begin(async (tx) => {
        await tx`insert into app.customers (id, organization_id, display_name)
                 values (${id}, ${a.b.orgId}, ${'member-' + id})`;
        await tx`insert into app.customer_numbers (organization_id, customer_id, client_number)
                 values (${a.b.orgId}, ${id}, ${nextClientNumber()})`;
      });
      return id;
    };
    // control: an inactive staff-made record without provenance is allowed
    await rolledBack(ctxOf(a.b, manager), null, async (tx) => void (await insert(tx, await customer(), null)));
    await expectSqlState(
      rolledBack(ctxOf(a.b, manager), null, async (tx) => void (await insert(tx, await customer(), a.rowId))),
      '42501',
    );
  });

  it('a_staff_session_cannot_re_point_an_imported_couple_at_another_batch', async () => {
    const a = await approvedImportBatch();
    const otherBatch = await seedImportBatch(a.b);
    const x = await seedMember(a.b);
    const y = await seedMember(a.b);
    const trainer = await seedProvider(a.b, 'trainer');
    await assignTrainer(a.b, x.memberId, trainer.staffId);
    await assignTrainer(a.b, y.memberId, trainer.staffId);
    const [memberA, memberB] = x.memberId < y.memberId ? [x.memberId, y.memberId] : [y.memberId, x.memberId];
    const coupleId = randomUUID();
    await owner.begin(async (tx) => {
      await tx`
        insert into app.couples (id, organization_id, branch_id, member_a, member_b, import_batch_id)
        values (${coupleId}, ${a.b.orgId}, ${a.b.branchId}, ${memberA}, ${memberB}, ${a.batchId})`;
      await tx`
        update app.member_records set couple_id = ${coupleId}
        where organization_id = ${a.b.orgId} and branch_id = ${a.b.branchId} and id in (${memberA}, ${memberB})`;
    });
    const manager = await managerActor(a.b);
    await expectRule(
      rolledBack(ctxOf(a.b, manager), null, (tx) => tx`
        update app.couples set import_batch_id = ${otherBatch} where id = ${coupleId}`),
      'FORBIDDEN',
    );
    const [row] = await owner`select import_batch_id from app.couples where id = ${coupleId}`;
    expect(row?.['import_batch_id']).toBe(a.batchId);
  });
});
