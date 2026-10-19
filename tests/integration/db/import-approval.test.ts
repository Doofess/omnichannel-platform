import { randomBytes } from 'node:crypto';
import type postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import { type ApiContext, asApi, expectRule, expectSqlState, owner } from './support/db.js';
import {
  managerActor,
  operatorActor,
  seedBranch,
  seedImportBatch,
  seedManager,
  seedStaff,
  seedStaffActor,
  type Actor,
  type Branch,
} from './support/fixtures.js';

// Task 10 (Q19): the staff member recorded as approving an import batch holds a live manager write grant in
// the batch's branch, a manager acting through the API can only approve as themselves, and every approval or
// withdrawal leaves an audit row.

const ctxOf = (b: Branch, actor: Actor): ApiContext => ({ orgId: b.orgId, branchId: b.branchId, actor });

type Validated = { b: Branch; batchId: string; digest: Buffer };

/** A validated, not yet approved batch (owner fixture). */
async function validatedBatch(b?: Branch): Promise<Validated> {
  const branch = b ?? (await seedBranch());
  const batchId = await seedImportBatch(branch);
  const digest = randomBytes(32);
  await owner`
    update app.import_batches
    set state = 'validated', row_count = 1, valid_count = 1, error_count = 0, validated_digest = ${digest}
    where id = ${batchId}`;
  return { b: branch, batchId, digest };
}

const approveAs = (staffId: string | null, v: Validated, digest: Buffer = v.digest) =>
  owner`
    update app.import_batches
    set approved_digest = ${digest}, approved_by_staff_id = ${staffId}, approved_at = now()
    where id = ${v.batchId}`;

const approveStmt = (v: Validated, staffId: string) => (tx: postgres.TransactionSql) => tx`
  update app.import_batches
  set approved_digest = ${v.digest}, approved_by_staff_id = ${staffId}, approved_at = now()
  where id = ${v.batchId}`;

const audit = (v: Validated) =>
  owner`
    select action, actor_role, actor_user_id, actor_staff_id, actor_session_id, actor_operator_id, operation_id,
           before_redacted, after_redacted, subject_kind
    from app.audit_log where subject_id = ${v.batchId} order by created_at, id`;

describe('app.check_import_approver: the approving staff member', () => {
  it('approval naming staff without manager grant → STAFF_GRANT_REQUIRED', async () => {
    const v = await validatedBatch();
    const noGrant = await seedStaff(v.b.orgId);
    await expectRule(approveAs(noGrant, v), 'STAFF_GRANT_REQUIRED');
    const trainer = await seedStaffActor(v.b, 'trainer', { write: true });
    await expectRule(approveAs(trainer.staffId!, v), 'STAFF_GRANT_REQUIRED');
    const [r] = await owner`select approved_by_staff_id from app.import_batches where id = ${v.batchId}`;
    expect(r?.['approved_by_staff_id']).toBeNull();
  });

  it('approval naming a read-only manager → STAFF_GRANT_REQUIRED', async () => {
    const v = await validatedBatch();
    const reader = await seedStaffActor(v.b, 'manager', { write: false });
    await expectRule(approveAs(reader.staffId!, v), 'STAFF_GRANT_REQUIRED');
  });

  it('approval naming a manager of another branch → STAFF_GRANT_REQUIRED', async () => {
    const v = await validatedBatch();
    const other = await seedBranch();
    const elsewhere = await seedManager(other);
    await expectRule(approveAs(elsewhere, v), 'STAFF_GRANT_REQUIRED');
  });

  it('approval by manager whose grant was revoked → STAFF_GRANT_REQUIRED', async () => {
    const v = await validatedBatch();
    const m = await managerActor(v.b);
    await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${m.staffId!}`;
    await expectRule(approveAs(m.staffId!, v), 'STAFF_GRANT_REQUIRED');
    // the same through the API role: an operator may never set approval, whatever the grant says
    await expectRule(asApi(ctxOf(v.b, operatorActor()), approveStmt(v, m.staffId!)), 'FORBIDDEN');
  });

  it('an operator forging approval in the name of a live manager → FORBIDDEN', async () => {
    const v = await validatedBatch();
    const staffId = await seedManager(v.b);
    await expectRule(asApi(ctxOf(v.b, operatorActor()), approveStmt(v, staffId)), 'FORBIDDEN');
    const [r] = await owner`select approved_by_staff_id from app.import_batches where id = ${v.batchId}`;
    expect(r?.['approved_by_staff_id']).toBeNull();
  });

  it('a manager with a read-only grant cannot approve as themselves (RLS hides the row)', async () => {
    const v = await validatedBatch();
    const reader = await seedStaffActor(v.b, 'manager', { write: false });
    await asApi(ctxOf(v.b, reader), approveStmt(v, reader.staffId!));
    const [r] = await owner`select approved_by_staff_id from app.import_batches where id = ${v.batchId}`;
    expect(r?.['approved_by_staff_id']).toBeNull();
  });

  it('a live manager write grant is accepted', async () => {
    const v = await validatedBatch();
    const staffId = await seedManager(v.b);
    await approveAs(staffId, v);
    const [r] = await owner`select approved_by_staff_id from app.import_batches where id = ${v.batchId}`;
    expect(r?.['approved_by_staff_id']).toBe(staffId);
  });

  it('a mismatching digest still hits the existing guard first → IMPORT_APPROVAL_REQUIRED', async () => {
    const v = await validatedBatch();
    const staffId = await seedManager(v.b);
    await expectRule(approveAs(staffId, v, randomBytes(32)), 'IMPORT_APPROVAL_REQUIRED');
    // the guard runs before the grant check, so a frozen batch answers with the guard's error
    await approveAs(staffId, v);
    const noGrant = await seedStaff(v.b.orgId);
    await expectRule(
      owner`update app.import_batches set approved_by_staff_id = ${noGrant} where id = ${v.batchId}`,
      'IMPORT_APPROVAL_REQUIRED',
    );
  });
});

describe('app.check_import_approver: a manager acting through the API', () => {
  it('manager actor cannot approve as another staff id → FORBIDDEN', async () => {
    const v = await validatedBatch();
    const me = await managerActor(v.b);
    const otherManager = await seedManager(v.b);
    await expectRule(asApi(ctxOf(v.b, me), approveStmt(v, otherManager)), 'FORBIDDEN');
    const [r] = await owner`select approved_by_staff_id from app.import_batches where id = ${v.batchId}`;
    expect(r?.['approved_by_staff_id']).toBeNull();
  });

  it('manager actor can approve as themselves', async () => {
    const v = await validatedBatch();
    const me = await managerActor(v.b);
    await asApi(ctxOf(v.b, me), approveStmt(v, me.staffId!));
    const [r] = await owner`select approved_by_staff_id from app.import_batches where id = ${v.batchId}`;
    expect(r?.['approved_by_staff_id']).toBe(me.staffId);
  });

  it('manager actor can change only the approval columns → FORBIDDEN', async () => {
    const v = await validatedBatch();
    const me = await managerActor(v.b);
    await expectRule(
      asApi(ctxOf(v.b, me), (tx) => tx`update app.import_batches set row_count = 5 where id = ${v.batchId}`),
      'FORBIDDEN',
    );
    await expectRule(
      asApi(ctxOf(v.b, me), (tx) => tx`update app.import_batches set trainer_mappings = '{"a":"b"}'::jsonb where id = ${v.batchId}`),
      'FORBIDDEN',
    );
    const swapped = randomBytes(32); // equal digests, so the freeze guard passes and this trigger is what refuses
    await expectRule(
      asApi(ctxOf(v.b, me), (tx) => tx`
        update app.import_batches
        set validated_digest = ${swapped}, approved_digest = ${swapped},
            approved_by_staff_id = ${me.staffId!}, approved_at = now()
        where id = ${v.batchId}`),
      'FORBIDDEN',
    );
  });
});

describe('import approval audit', () => {
  it('approval writes one import_approved audit row with actor session', async () => {
    const v = await validatedBatch();
    const me = await managerActor(v.b);
    await asApi(ctxOf(v.b, me), approveStmt(v, me.staffId!));
    const rows = await audit(v);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: 'import_approved',
      subject_kind: 'import_batch',
      actor_role: 'manager',
      actor_user_id: me.accountId,
      actor_staff_id: me.staffId,
      actor_session_id: me.sessionId,
      actor_operator_id: null,
      operation_id: null,
    });
    expect(rows[0]?.['after_redacted']).toMatchObject({ approved_digest: v.digest.toString('hex') });
    // a later change that is not an approval writes nothing
    await owner`update app.import_batches set source_object_path = 'tmp/x' where id = ${v.batchId}`;
    expect(await audit(v)).toHaveLength(1);
  });

  it('an approval made outside the API is attributed to the system with no session', async () => {
    const v = await validatedBatch();
    const staffId = await seedManager(v.b);
    await approveAs(staffId, v);
    const rows = await audit(v);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: 'import_approved',
      actor_role: 'system',
      actor_user_id: null,
      actor_staff_id: staffId,
      actor_session_id: null,
    });
  });

  it('withdrawal writes import_approval_withdrawn', async () => {
    const v = await validatedBatch();
    const staffId = await seedManager(v.b);
    await approveAs(staffId, v);
    const op = operatorActor();
    await asApi(ctxOf(v.b, op), (tx) => tx`
      update app.import_batches
      set approved_digest = null, approved_by_staff_id = null, approved_at = null, validated_digest = null,
          state = 'uploaded'
      where id = ${v.batchId}`);
    const rows = await audit(v);
    expect(rows.map((r) => r['action'])).toEqual(['import_approved', 'import_approval_withdrawn']);
    expect(rows[1]).toMatchObject({
      actor_role: 'operator',
      actor_user_id: null,
      actor_operator_id: op.operatorId,
      actor_staff_id: null,
      operation_id: null,
    });
    expect(rows[1]?.['before_redacted']).toMatchObject({ approved_digest: v.digest.toString('hex') });
  });
});

describe('import_batches actor columns', () => {
  const insert = (role: string, staffId: string | null, operatorId: string | null, b: Branch) => owner`
    insert into app.import_batches
      (organization_id, branch_id, source_system, source_checksum, source_cutover_at, template_version,
       trainer_mappings, state, row_count, valid_count, error_count, actor_role, actor_staff_id, actor_operator_id)
    values (${b.orgId}, ${b.branchId}, 'actor-check', ${randomBytes(32)}, now(), 1, '{}'::jsonb, 'uploaded', 0, 0, 0,
            ${role}, ${staffId}, ${operatorId})`;

  it('operator batch without operator id → 23514', async () => {
    const b = await seedBranch();
    await expectSqlState(Promise.resolve(insert('operator', null, null, b)), '23514', 'import_batches_operator_actor_check');
    await insert('operator', null, operatorActor().operatorId!, b);
  });

  it('staff batch without staff id → 23514', async () => {
    const b = await seedBranch();
    const staffId = await seedStaff(b.orgId);
    for (const role of ['trainer', 'consultant', 'receptionist', 'manager']) {
      await expectSqlState(Promise.resolve(insert(role, null, null, b)), '23514', 'import_batches_staff_actor_check');
    }
    await insert('manager', staffId, null, b);
  });
});
