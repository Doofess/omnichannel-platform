import { randomBytes, randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import { type ApiContext, asApi, expectRule, owner } from './support/db.js';
import {
  type Actor,
  type Branch,
  bookConsultantMeeting,
  bookTrainerSession,
  insertAppointment,
  managerActor,
  seedAccount,
  seedBranch,
  seedImportBatch,
  seedImportRow,
  seedManager,
  seedMember,
  seedOperation,
  seedPackage,
  seedPeriod,
  seedProvider,
  seedRegularHours,
  seedStaff,
  seedType,
  operatorActor,
  setAnchor,
} from './support/fixtures.js';

// Hardening pass 3 (Codex rls/credit review and the hardening2 security review): credit entries versus the
// appointment kind, override_consume versus its override, and the import batch freeze after approval (D140).
// 2027-01-03 is a Sunday; January is standard time in Asia/Jerusalem (+02:00).
const SUN = '2027-01-03';
const at = (day: string, hhmm: string): string => `${day}T${hhmm}:00+02:00`;

type Tx = postgres.TransactionSql;
type Runner = postgres.Sql | Tx;
type Edit = (r: Runner) => PromiseLike<unknown>;
const ctxOf = (b: Branch, actor: Actor): ApiContext => ({ orgId: b.orgId, branchId: b.branchId, actor });

// ---------------------------------------------------------------------------------------------
// Credit ledger versus appointment kind and override

type World = {
  b: Branch;
  accountId: string;
  memberId: string;
  managerId: string;
  actor: Actor;
  packageId: string;
  trainer: { staffId: string; profileId: string };
  consultant: { staffId: string; profileId: string };
  trainerPeriod: string;
  consultantPeriod: string;
  sessionType: string;
  meetingType: string;
};

async function world(): Promise<World> {
  const b = await seedBranch();
  await seedRegularHours(b);
  const trainer = await seedProvider(b, 'trainer');
  const consultant = await seedProvider(b, 'consultant');
  await setAnchor(b, SUN); // D106: consultant periods are two-weekly and need the anchor
  const accountId = await seedAccount();
  const { memberId } = await seedMember(b);
  return {
    b,
    accountId,
    memberId,
    managerId: await seedManager(b),
    actor: await managerActor(b),
    packageId: await seedPackage(b, memberId, { count: 5 }),
    trainer,
    consultant,
    trainerPeriod: await seedPeriod(b, trainer.profileId, SUN),
    consultantPeriod: await seedPeriod(b, consultant.profileId, SUN),
    sessionType: await seedType(b, 'trainer_session'),
    meetingType: await seedType(b, 'consultant_meeting', 30),
  };
}

const sessionArgs = (w: World, time: string) => ({
  memberId: w.memberId,
  staffId: w.trainer.staffId,
  profileId: w.trainer.profileId,
  typeId: w.sessionType,
  periodId: w.trainerPeriod,
  startsAt: at(SUN, time),
  minutes: 60,
  accountId: w.accountId,
});
const meetingArgs = (w: World, time: string) => ({
  memberId: w.memberId,
  staffId: w.consultant.staffId,
  profileId: w.consultant.profileId,
  typeId: w.meetingType,
  periodId: w.consultantPeriod,
  startsAt: at(SUN, time),
  minutes: 30,
  accountId: w.accountId,
});

/** Inserts an unfunded trainer session / consultant meeting inside `tx`. */
const insertSession = (tx: Tx, w: World, time: string) =>
  insertAppointment(tx, w.b, { ...sessionArgs(w, time), role: 'trainer' });
const insertMeeting = (tx: Tx, w: World, time: string) =>
  insertAppointment(tx, w.b, { ...meetingArgs(w, time), role: 'consultant' });

async function insertOverride(tx: Tx, w: World, appointmentId: string): Promise<string> {
  const id = randomUUID();
  await tx`
    insert into app.credit_overrides
      (id, organization_id, branch_id, member_id, appointment_id, manager_staff_id, reason)
    values (${id}, ${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, ${appointmentId}, ${w.managerId},
            'goodwill exception')`;
  return id;
}

const consumeEntry = (tx: Tx, w: World, appointmentId: string, opId: string) => tx`
  insert into app.credit_ledger
    (organization_id, branch_id, member_id, package_id, appointment_id, entry_kind, delta, reason,
     actor_user_id, actor_staff_id, actor_role, operation_id)
  values (${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, ${w.packageId}, ${appointmentId}, 'consume', -1,
          'booking', app.ctx_account(), app.actor_staff_id(), coalesce(app.ctx_role(), 'trainer'), ${opId})`;

const returnEntry = (tx: Tx, w: World, appointmentId: string, reversesId: string, opId: string) => tx`
  insert into app.credit_ledger
    (organization_id, branch_id, member_id, package_id, appointment_id, entry_kind, delta,
     reverses_entry_id, reason, actor_user_id, actor_staff_id, actor_role, operation_id)
  values (${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, ${w.packageId}, ${appointmentId}, 'return', 1,
          ${reversesId}, 'cancelled', app.ctx_account(), app.actor_staff_id(), coalesce(app.ctx_role(), 'trainer'), ${opId})`;

const overrideConsumeEntry = (tx: Tx, w: World, overrideId: string, appointmentId: string, opId: string) => tx`
  insert into app.credit_ledger
    (organization_id, branch_id, member_id, override_id, appointment_id, entry_kind, delta, reason,
     actor_user_id, actor_staff_id, actor_role, operation_id)
  values (${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, ${overrideId}, ${appointmentId}, 'override_consume',
          -1, 'manager exception', app.ctx_account(), coalesce(app.actor_staff_id(), ${w.managerId}),
          coalesce(app.ctx_role(), 'manager'), ${opId})`;

const bumpUsed = (tx: Tx, w: World, by: 1 | -1) =>
  tx`update app.workout_packages set used = used + ${by} where id = ${w.packageId}`;

describe('credit entries never reference a consultant meeting', () => {
  it('a_consume_debit_for_a_committed_meeting_is_rejected_on_ledger_insert', async () => {
    const w = await world();
    const meetingId = await bookConsultantMeeting(owner, w.b, meetingArgs(w, '10:00')); // committed, unfunded
    const opId = await seedOperation(w.b);
    const debit = async (tx: Tx) => {
      await bumpUsed(tx, w, 1);
      await consumeEntry(tx, w, meetingId, opId);
    };
    await expectRule(owner.begin(debit), 'FUNDING_MISMATCH');
    await expectRule(asApi(ctxOf(w.b, w.actor), debit), 'FUNDING_MISMATCH');
    const [r] = await owner`select used from app.workout_packages where id = ${w.packageId}`;
    expect(r?.['used']).toBe(0);
    const [n] = await owner`select count(*)::int as n from app.credit_ledger where appointment_id = ${meetingId}`;
    expect(n?.['n']).toBe(0);
  });

  it('a_return_for_a_meeting_is_rejected', async () => {
    const w = await world();
    const meetingId = await bookConsultantMeeting(owner, w.b, meetingArgs(w, '10:00'));
    const sessionId = await bookTrainerSession(owner, w.b, { ...sessionArgs(w, '12:00'), packageId: w.packageId });
    const [debit] = await owner`
      select id from app.credit_ledger where appointment_id = ${sessionId} and entry_kind = 'consume'`;
    const opId = await seedOperation(w.b);
    await expectRule(
      asApi(ctxOf(w.b, w.actor), async (tx) => {
        await bumpUsed(tx, w, -1);
        await returnEntry(tx, w, meetingId, debit?.['id'] as string, opId);
      }),
      'FUNDING_MISMATCH',
    );
  });

  it('an_override_consume_for_a_meeting_is_rejected', async () => {
    const w = await world();
    const meetingId = await bookConsultantMeeting(owner, w.b, meetingArgs(w, '10:00'));
    const opId = await seedOperation(w.b);
    await expectRule(
      asApi(ctxOf(w.b, w.actor), async (tx) => {
        const overrideId = await insertOverride(tx, w, meetingId);
        await overrideConsumeEntry(tx, w, overrideId, meetingId, opId);
      }),
      'FUNDING_MISMATCH',
    );
  });

  it('an_override_return_for_a_meeting_is_rejected', async () => {
    const w = await world();
    const meetingId = await bookConsultantMeeting(owner, w.b, meetingArgs(w, '10:00'));
    // a session funded by an override; the return tries to reverse that debit against the meeting
    const opId = await seedOperation(w.b);
    const overrideId = await owner.begin(async (tx) => {
      const id = await insertSession(tx, w, '12:00');
      const oid = await insertOverride(tx, w, id);
      await overrideConsumeEntry(tx, w, oid, id, opId);
      return oid;
    });
    const [debit] = await owner`
      select id from app.credit_ledger where override_id = ${overrideId as string} and entry_kind = 'override_consume'`;
    const opId2 = await seedOperation(w.b);
    await expectRule(
      asApi(ctxOf(w.b, w.actor), (tx) => tx`
        insert into app.credit_ledger
          (organization_id, branch_id, member_id, override_id, appointment_id, entry_kind, delta,
           reverses_entry_id, reason, actor_role, operation_id)
        values (${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, ${overrideId as string}, ${meetingId},
                'override_return', 1, ${debit?.['id'] as string}, 'cancelled', 'manager', ${opId2})`),
      'FUNDING_MISMATCH',
    );
  });

  it('a_trainer_session_is_still_funded_and_reversed_normally', async () => {
    const w = await world();
    const sessionId = await bookTrainerSession(owner, w.b, { ...sessionArgs(w, '10:00'), packageId: w.packageId });
    const [debit] = await owner`
      select id from app.credit_ledger where appointment_id = ${sessionId} and entry_kind = 'consume'`;
    const opId = await seedOperation(w.b);
    await expect(
      asApi(ctxOf(w.b, w.actor), async (tx) => {
        // a return needs a cancellation that gives the credit back (booking_rls)
        await tx`
          update app.appointments set status = 'cancelled', cancelled_at = now(), cancel_reason = 'sick',
            cancel_return_credit = true where id = ${sessionId}`;
        await bumpUsed(tx, w, -1);
        await returnEntry(tx, w, sessionId, debit?.['id'] as string, opId);
      }),
    ).resolves.toBeUndefined();
    const [r] = await owner`select used from app.workout_packages where id = ${w.packageId}`;
    expect(r?.['used']).toBe(0);
  });
});

describe('override_consume names the appointment of its override', () => {
  it('override_for_a_session_cannot_fund_another_session', async () => {
    const w = await world();
    const opA = await seedOperation(w.b);
    const opB = await seedOperation(w.b);
    const run = async (tx: Tx) => {
      const a = await insertSession(tx, w, '10:00');
      await bumpUsed(tx, w, 1);
      await consumeEntry(tx, w, a, opA); // A is funded by the package
      const b = await insertSession(tx, w, '12:00');
      const overrideId = await insertOverride(tx, w, a); // the override belongs to A ...
      await overrideConsumeEntry(tx, w, overrideId, b, opB); // ... but its debit funds B
    };
    await expectRule(owner.begin(run), 'LEDGER_MISMATCH');
    await expectRule(asApi(ctxOf(w.b, w.actor), run), 'LEDGER_MISMATCH');
  });

  it('override_for_a_meeting_cannot_fund_a_session', async () => {
    const w = await world();
    const opId = await seedOperation(w.b);
    const run = async (tx: Tx) => {
      const c = await insertMeeting(tx, w, '10:00');
      const b = await insertSession(tx, w, '12:00');
      const overrideId = await insertOverride(tx, w, c);
      await overrideConsumeEntry(tx, w, overrideId, b, opId);
    };
    await expectRule(owner.begin(run), 'LEDGER_MISMATCH');
    await expectRule(asApi(ctxOf(w.b, w.actor), run), 'LEDGER_MISMATCH');
  });

  it('an_override_funds_its_own_appointment', async () => {
    const w = await world();
    const opId = await seedOperation(w.b);
    await expect(
      asApi(ctxOf(w.b, w.actor), async (tx) => {
        const a = await insertSession(tx, w, '10:00');
        const overrideId = await insertOverride(tx, w, a);
        await overrideConsumeEntry(tx, w, overrideId, a, opId);
      }),
    ).resolves.toBeUndefined();
  });
});

// ---------------------------------------------------------------------------------------------
// Import batch freeze after approval (D140)

type Approved = { b: Branch; batchId: string; rowId: string; digest: Buffer; approver: string };

/** A validated batch with one valid row and a manager approval bound to its digest (owner fixture). */
async function approvedBatch(): Promise<Approved> {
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

/** The same edit runs as the owner and as app_api, so the trigger (not a privilege) is what rejects it. */
async function expectRejected(b: Branch, edit: Edit): Promise<void> {
  await expectRule(Promise.resolve(edit(owner)), 'IMPORT_APPROVAL_REQUIRED');
  await expectRule(asApi(ctxOf(b, operatorActor()), (tx) => Promise.resolve(edit(tx))), 'IMPORT_APPROVAL_REQUIRED');
}

describe('an approved import batch is frozen', () => {
  it('every_content_column_is_frozen', async () => {
    const w = await approvedBatch();
    const other = await seedStaff(w.b.orgId);
    const id = w.batchId;
    const edits: Edit[] = [
      (r) => r`update app.import_batches set trainer_mappings = '{"a":"b"}'::jsonb where id = ${id}`,
      (r) => r`update app.import_batches set row_count = 2 where id = ${id}`,
      (r) => r`update app.import_batches set source_checksum = ${randomBytes(32)} where id = ${id}`,
      (r) => r`update app.import_batches set source_system = 'other-sheet' where id = ${id}`,
      (r) => r`update app.import_batches set source_cutover_at = now() + interval '1 day' where id = ${id}`,
      (r) => r`update app.import_batches set template_version = 2 where id = ${id}`,
      (r) => r`update app.import_batches set valid_count = 0, error_count = 1 where id = ${id}`,
      (r) => r`update app.import_batches set state = 'rejected' where id = ${id}`,
      (r) => r`update app.import_batches set applied_at = now() where id = ${id}`,
      (r) => r`update app.import_batches set actor_role = 'manager' where id = ${id}`,
      (r) => r`update app.import_batches set approved_by_staff_id = ${other} where id = ${id}`,
      (r) => r`update app.import_batches set approved_at = now() + interval '1 hour' where id = ${id}`,
      (r) => r`update app.import_batches set approved_digest = ${randomBytes(32)} where id = ${id}`,
      (r) => r`update app.import_batches set validated_digest = ${randomBytes(32)} where id = ${id}`,
    ];
    for (const edit of edits) await expectRejected(w.b, edit);
    const [r] = await owner`
      select trainer_mappings, row_count, state, approved_by_staff_id from app.import_batches where id = ${id}`;
    expect(r).toMatchObject({ trainer_mappings: {}, row_count: 1, state: 'validated', approved_by_staff_id: w.approver });
  });

  it('trainer_mappings_cannot_change_while_both_digests_stay_unchanged', async () => {
    const w = await approvedBatch();
    // the digest covers the mapping; changing only the mapping must not slip through with the digests untouched
    await expectRejected(
      w.b,
      (r) => r`
        update app.import_batches
        set trainer_mappings = '{"old-trainer":"11111111-1111-1111-1111-111111111111"}'::jsonb,
            validated_digest = ${w.digest}, approved_digest = ${w.digest}
        where id = ${w.batchId}`,
    );
  });

  it('the_apply_transition_is_allowed_only_on_its_own', async () => {
    const w = await approvedBatch();
    const id = w.batchId;
    // apply together with any other change is not the apply transition
    await expectRejected(
      w.b,
      (r) => r`
        update app.import_batches
        set state = 'applied', applied_at = now(), trainer_mappings = '{"x":"y"}'::jsonb
        where id = ${id}`,
    );
    await expectRejected(
      w.b,
      (r) => r`
        update app.import_batches set state = 'applied', applied_at = now(), row_count = 2, valid_count = 2
        where id = ${id}`,
    );
    // an applied_at without the state change is not the apply transition either
    await expectRejected(w.b, (r) => r`update app.import_batches set applied_at = now() where id = ${id}`);
    const { memberId } = await seedMember(w.b);
    await owner`update app.import_rows set state = 'applied', member_id = ${memberId} where id = ${w.rowId}`;
    await expect(
      asApi(
        ctxOf(w.b, operatorActor()),
        (tx) => tx`update app.import_batches set state = 'applied', applied_at = now() where id = ${id}`,
      ),
    ).resolves.toBeDefined();
    const [r] = await owner`select state from app.import_batches where id = ${id}`;
    expect(r?.['state']).toBe('applied');
  });

  it('source_object_path_stays_writable_for_retention', async () => {
    const w = await approvedBatch();
    await expect(
      asApi(ctxOf(w.b, operatorActor()), (tx) => tx`update app.import_batches set source_object_path = 'tmp/x' where id = ${w.batchId}`),
    ).resolves.toBeDefined();
  });
});

describe('un-approving an import batch', () => {
  const unapprove = (r: Runner, id: string) => r`
    update app.import_batches
    set approved_digest = null, approved_by_staff_id = null, approved_at = null, validated_digest = null,
        state = 'uploaded'
    where id = ${id}`;

  it('clearing_the_approval_and_validation_together_is_allowed_and_validation_reruns', async () => {
    const w = await approvedBatch();
    await expect(asApi(ctxOf(w.b, operatorActor()), (tx) => unapprove(tx, w.batchId))).resolves.toBeDefined();
    const [r] = await owner`
      select state, validated_digest, approved_digest, approved_by_staff_id, approved_at
      from app.import_batches where id = ${w.batchId}`;
    expect(r).toMatchObject({
      state: 'uploaded',
      validated_digest: null,
      approved_digest: null,
      approved_by_staff_id: null,
      approved_at: null,
    });
    // rows are editable again, and the batch can be validated and approved afresh
    await expect(
      owner`update app.import_rows set display_name = 'edited' where id = ${w.rowId}`,
    ).resolves.toBeDefined();
    const fresh = randomBytes(32);
    await expect(
      // owner write: an operator may no longer set the approver (FORBIDDEN), the column-set guard is the point here
      owner`
          update app.import_batches
          set state = 'validated', validated_digest = ${fresh}, approved_by_staff_id = ${w.approver},
              approved_at = now(), approved_digest = ${fresh}
          where id = ${w.batchId}`,
    ).resolves.toBeDefined();
  });

  it('every_partial_clear_is_rejected', async () => {
    const w = await approvedBatch();
    const id = w.batchId;
    const partial: Edit[] = [
      // digest only (the attribution would stay behind)
      (r) => r`update app.import_batches set approved_digest = null where id = ${id}`,
      (r) => r`update app.import_batches set approved_digest = null, state = 'uploaded' where id = ${id}`,
      // approval cleared but the validation kept
      (r) => r`
        update app.import_batches
        set approved_digest = null, approved_by_staff_id = null, approved_at = null, state = 'uploaded'
        where id = ${id}`,
      // approval and validation cleared but the state not reset
      (r) => r`
        update app.import_batches
        set approved_digest = null, approved_by_staff_id = null, approved_at = null, validated_digest = null
        where id = ${id}`,
      // approval cleared but validated_digest swapped instead of cleared
      (r) => r`
        update app.import_batches
        set approved_digest = null, approved_by_staff_id = null, approved_at = null,
            validated_digest = ${randomBytes(32)}, state = 'uploaded'
        where id = ${id}`,
      // un-approve plus a content change
      (r) => r`
        update app.import_batches
        set approved_digest = null, approved_by_staff_id = null, approved_at = null, validated_digest = null,
            state = 'uploaded', trainer_mappings = '{"a":"b"}'::jsonb
        where id = ${id}`,
      // attribution cleared, digest kept
      (r) => r`update app.import_batches set approved_by_staff_id = null, approved_at = null where id = ${id}`,
    ];
    for (const edit of partial) await expectRejected(w.b, edit);
    const [r] = await owner`select state, approved_digest from app.import_batches where id = ${id}`;
    expect(r?.['state']).toBe('validated');
    expect(r?.['approved_digest']).not.toBeNull();
  });
});

describe('approving an import batch needs all three approval columns', () => {
  async function validated(): Promise<{ b: Branch; batchId: string; digest: Buffer; staffId: string }> {
    const b = await seedBranch();
    const batchId = await seedImportBatch(b);
    const digest = randomBytes(32);
    await owner`
      update app.import_batches
      set state = 'validated', validated_digest = ${digest} where id = ${batchId}`;
    return { b, batchId, digest, staffId: await seedManager(b) };
  }

  it('digest_without_staff_or_time_is_rejected', async () => {
    const v = await validated();
    const id = v.batchId;
    const attempts: Edit[] = [
      (r) => r`update app.import_batches set approved_digest = ${v.digest} where id = ${id}`,
      (r) => r`
        update app.import_batches set approved_digest = ${v.digest}, approved_by_staff_id = ${v.staffId}
        where id = ${id}`,
      (r) => r`update app.import_batches set approved_digest = ${v.digest}, approved_at = now() where id = ${id}`,
    ];
    for (const attempt of attempts) await expectRejected(v.b, attempt);
  });

  it('staff_or_time_without_a_digest_is_rejected', async () => {
    const v = await validated();
    const id = v.batchId;
    const attempts: Edit[] = [
      (r) => r`update app.import_batches set approved_by_staff_id = ${v.staffId} where id = ${id}`,
      (r) => r`update app.import_batches set approved_at = now() where id = ${id}`,
      (r) => r`
        update app.import_batches set approved_by_staff_id = ${v.staffId}, approved_at = now() where id = ${id}`,
    ];
    for (const attempt of attempts) await expectRejected(v.b, attempt);
  });

  it('the_approved_digest_must_equal_the_validated_digest', async () => {
    const v = await validated();
    const wrong = randomBytes(32);
    await expectRejected(
      v.b,
      (r) => r`
        update app.import_batches
        set approved_digest = ${wrong}, approved_by_staff_id = ${v.staffId}, approved_at = now()
        where id = ${v.batchId}`,
    );
    // no validation digest at all
    const bare = await seedBranch();
    const bareId = await seedImportBatch(bare);
    const bareStaff = await seedStaff(bare.orgId);
    await expectRejected(
      bare,
      (r) => r`
        update app.import_batches
        set approved_digest = ${wrong}, approved_by_staff_id = ${bareStaff}, approved_at = now()
        where id = ${bareId}`,
    );
  });

  it('all_three_set_with_a_matching_digest_is_accepted', async () => {
    const v = await validated();
    await expect(
      // owner write: an operator may no longer set the approver (FORBIDDEN), the column-set guard is the point here
      owner`
          update app.import_batches
          set approved_digest = ${v.digest}, approved_by_staff_id = ${v.staffId}, approved_at = now()
          where id = ${v.batchId}`,
    ).resolves.toBeDefined();
    const [r] = await owner`select approved_by_staff_id from app.import_batches where id = ${v.batchId}`;
    expect(r?.['approved_by_staff_id']).toBe(v.staffId);
  });
});
