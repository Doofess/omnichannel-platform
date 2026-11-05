import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { expectRule, expectSqlState, owner } from './support/db.js';
import {
  type Branch,
  bookTrainerSession,
  publishPeriod,
  randomPhone,
  seedAccount,
  seedBranch,
  seedBranchIn,
  seedImportBatch,
  seedImportRow,
  seedMember,
  seedOperation,
  seedOutboxEvent,
  seedPackage,
  seedPeriod,
  seedProvider,
  seedRegularHours,
  seedManager,
  seedStaff,
  seedType,
} from './support/fixtures.js';

// 2027-01-03 is a Sunday; January is standard time in Asia/Jerusalem (+02:00).
const SUN = '2027-01-03';
const at = (hhmm: string): string => `${SUN}T${hhmm}:00+02:00`;

type Dedup = { dedupKey: string };

function insertOutbox(b: Branch, v: Dedup) {
  return owner`
    insert into app.outbox_events
      (organization_id, branch_id, aggregate_kind, aggregate_id, aggregate_version, event_kind,
       payload_version, payload, dedup_key, occurred_at, available_at)
    values (${b.orgId}, ${b.branchId}, 'appointment', ${randomUUID()}, 1, 'appointment_created',
            1, '{}'::jsonb, ${v.dedupKey}, now(), now())`;
}

async function bookedAppointment() {
  const b = await seedBranch();
  await seedRegularHours(b);
  const { staffId, profileId } = await seedProvider(b, 'trainer');
  const periodId = await seedPeriod(b, profileId, SUN);
  const typeId = await seedType(b, 'trainer_session');
  const accountId = await seedAccount();
  const { memberId } = await seedMember(b);
  const packageId = await seedPackage(b, memberId, { count: 5 });
  const appointmentId = await bookTrainerSession(owner, b, {
    memberId,
    staffId,
    profileId,
    typeId,
    periodId,
    accountId,
    packageId,
    startsAt: at('10:00'),
    minutes: 60,
  });
  return { b, staffId, profileId, periodId, accountId, memberId, packageId, appointmentId };
}

const insertReminder = (
  b: Branch,
  v: { appointmentId?: string | null; periodId?: string | null; version?: number | null; kind: string },
) => owner`
  insert into app.reminder_jobs
    (organization_id, branch_id, appointment_id, period_id, appointment_version, kind,
     nominal_due_at, deliver_after, state, attempts)
  values (${b.orgId}, ${b.branchId}, ${v.appointmentId ?? null}, ${v.periodId ?? null},
          ${v.version ?? null}, ${v.kind}, now() + interval '1 day', now() + interval '1 day',
          'scheduled', 0)`;

describe('outbox_events', () => {
  it('outbox_dedup', async () => {
    const b = await seedBranch();
    await insertOutbox(b, { dedupKey: 'appt-1-created' });
    await expectSqlState(
      Promise.resolve(insertOutbox(b, { dedupKey: 'appt-1-created' })),
      '23505',
      'outbox_events_dedup_key',
    );
    // the same key in another branch is a different event
    const other = await seedBranchIn(b.orgId);
    await expect(Promise.resolve(insertOutbox(other, { dedupKey: 'appt-1-created' }))).resolves.toBeDefined();
  });

  it('outbox_state_and_payload_are_checked', async () => {
    const b = await seedBranch();
    await expectSqlState(
      Promise.resolve(owner`
        insert into app.outbox_events
          (organization_id, branch_id, aggregate_kind, aggregate_id, aggregate_version, event_kind,
           payload_version, payload, dedup_key, occurred_at, available_at, state)
        values (${b.orgId}, ${b.branchId}, 'x', ${randomUUID()}, 1, 'y', 1, '{}'::jsonb,
                ${randomUUID()}, now(), now(), 'done')`),
      '23514',
      'outbox_events_state_check',
    );
    await expectSqlState(
      Promise.resolve(owner`
        insert into app.outbox_events
          (organization_id, branch_id, aggregate_kind, aggregate_id, aggregate_version, event_kind,
           payload_version, payload, dedup_key, occurred_at, available_at)
        values (${b.orgId}, ${b.branchId}, 'x', ${randomUUID()}, 1, 'y', 1, '[]'::jsonb,
                ${randomUUID()}, now(), now())`),
      '23514',
      'outbox_events_payload_object',
    );
  });

  it('outbox_event_cannot_cross_tenants', async () => {
    const a = await seedBranch();
    const other = await seedBranch();
    await expectSqlState(
      Promise.resolve(owner`
        insert into app.outbox_events
          (organization_id, branch_id, aggregate_kind, aggregate_id, aggregate_version, event_kind,
           payload_version, payload, dedup_key, occurred_at, available_at)
        values (${a.orgId}, ${other.branchId}, 'x', ${randomUUID()}, 1, 'y', 1, '{}'::jsonb,
                ${randomUUID()}, now(), now())`),
      '23503',
      'outbox_events_branch_fk',
    );
  });
});

describe('reminder_jobs', () => {
  it('reminder_job_unique_per_version', async () => {
    const w = await bookedAppointment();
    await insertReminder(w.b, { appointmentId: w.appointmentId, version: 1, kind: 'member_24h' });
    await expectSqlState(
      Promise.resolve(insertReminder(w.b, { appointmentId: w.appointmentId, version: 1, kind: 'member_24h' })),
      '23505',
      'reminder_jobs_appointment_version_kind_key',
    );
    // a new version and another kind are distinct jobs
    await insertReminder(w.b, { appointmentId: w.appointmentId, version: 2, kind: 'member_24h' });
    await insertReminder(w.b, { appointmentId: w.appointmentId, version: 1, kind: 'member_2h' });
    // one lock reminder per period
    await insertReminder(w.b, { periodId: w.periodId, kind: 'provider_lock' });
    await expectSqlState(
      Promise.resolve(insertReminder(w.b, { periodId: w.periodId, kind: 'provider_lock' })),
      '23505',
      'reminder_jobs_period_kind_key',
    );
  });

  it('reminder_target_matches_kind', async () => {
    const w = await bookedAppointment();
    // provider_lock with an appointment and no period
    await expectSqlState(
      Promise.resolve(insertReminder(w.b, { appointmentId: w.appointmentId, version: 1, kind: 'provider_lock' })),
      '23514',
      'reminder_jobs_target_check',
    );
    // member reminder with a period and no appointment
    await expectSqlState(
      Promise.resolve(insertReminder(w.b, { periodId: w.periodId, kind: 'member_2h' })),
      '23514',
      'reminder_jobs_target_check',
    );
    // both targets
    await expectSqlState(
      Promise.resolve(
        insertReminder(w.b, { appointmentId: w.appointmentId, periodId: w.periodId, version: 1, kind: 'member_24h' }),
      ),
      '23514',
      'reminder_jobs_target_check',
    );
    // a member reminder needs the appointment version it was planned for
    await expectSqlState(
      Promise.resolve(insertReminder(w.b, { appointmentId: w.appointmentId, kind: 'member_24h' })),
      '23514',
      'reminder_jobs_target_check',
    );
  });

  it('reminder_emitted_event_is_same_branch', async () => {
    const w = await bookedAppointment();
    const own = await seedOutboxEvent(w.b);
    const other = await seedOutboxEvent(await seedBranch());
    const [job] = await insertReminder(w.b, { appointmentId: w.appointmentId, version: 1, kind: 'member_24h' }).then(
      () => owner`select id from app.reminder_jobs where appointment_id = ${w.appointmentId}`,
    );
    const id = job?.['id'] as string;
    await expectSqlState(
      Promise.resolve(owner`update app.reminder_jobs set state = 'emitted', emitted_event_id = ${other} where id = ${id}`),
      '23503',
      'reminder_jobs_emitted_event_fk',
    );
    await owner`update app.reminder_jobs set state = 'emitted', emitted_event_id = ${own} where id = ${id}`;
    const [row] = await owner`select version from app.reminder_jobs where id = ${id}`;
    expect(row?.['version']).toBe('2');
  });
});

describe('notification_inbox', () => {
  const insertInbox = (
    b: Branch,
    v: { eventId: string; memberId?: string | null; staffId?: string | null },
  ) => owner`
    insert into app.notification_inbox
      (organization_id, branch_id, recipient_member_id, recipient_staff_id, source_event_id, kind,
       template_key, template_args, target_kind, target_id, not_before)
    values (${b.orgId}, ${b.branchId}, ${v.memberId ?? null}, ${v.staffId ?? null}, ${v.eventId},
            'appointment_created', 'appointment.created', '{}'::jsonb, 'appointment', ${randomUUID()}, now())`;

  it('inbox_exactly_one_recipient', async () => {
    const b = await seedBranch();
    const { memberId } = await seedMember(b);
    const staffId = await seedStaff(b.orgId);
    const eventId = await seedOutboxEvent(b);
    await expectSqlState(
      Promise.resolve(insertInbox(b, { eventId, memberId, staffId })),
      '23514',
      'notification_inbox_one_recipient',
    );
    await expectSqlState(
      Promise.resolve(insertInbox(b, { eventId })),
      '23514',
      'notification_inbox_one_recipient',
    );
    await insertInbox(b, { eventId, memberId });
    await insertInbox(b, { eventId, staffId });
  });

  it('inbox_is_deduplicated_per_event_and_recipient', async () => {
    const b = await seedBranch();
    const { memberId } = await seedMember(b);
    const staffId = await seedStaff(b.orgId);
    const eventId = await seedOutboxEvent(b);
    await insertInbox(b, { eventId, memberId });
    await expectSqlState(
      Promise.resolve(insertInbox(b, { eventId, memberId })),
      '23505',
      'notification_inbox_event_member_key',
    );
    await insertInbox(b, { eventId, staffId });
    await expectSqlState(
      Promise.resolve(insertInbox(b, { eventId, staffId })),
      '23505',
      'notification_inbox_event_staff_key',
    );
  });

  it('inbox_recipient_must_be_in_the_branch', async () => {
    const b = await seedBranch();
    const other = await seedBranch();
    const { memberId } = await seedMember(other);
    const eventId = await seedOutboxEvent(b);
    await expectSqlState(
      Promise.resolve(insertInbox(b, { eventId, memberId })),
      '23503',
      'notification_inbox_member_fk',
    );
  });
});

describe('devices and push attempts', () => {
  const insertDevice = (v: {
    accountId: string;
    installationId?: string;
    transport?: string;
    fingerprint?: Buffer;
    state?: string;
  }) => owner`
    insert into app.device_push_tokens
      (account_id, installation_id, platform, transport, token_ciphertext, token_fingerprint,
       permission_state, state, last_seen_at)
    values (${v.accountId}, ${v.installationId ?? randomUUID()}, 'android', ${v.transport ?? 'expo'},
            ${randomBytes(48)}, ${v.fingerprint ?? randomBytes(32)}, 'granted', ${v.state ?? 'active'}, now())
    returning id`;

  it('one_active_device_per_installation_and_transport', async () => {
    const accountId = await seedAccount();
    const installationId = randomUUID();
    await insertDevice({ accountId, installationId });
    await expectSqlState(
      Promise.resolve(insertDevice({ accountId, installationId })),
      '23505',
      'device_push_tokens_active_installation_key',
    );
    // another transport, or a revoked record, does not conflict
    await insertDevice({ accountId, installationId, transport: 'fcm' });
    await insertDevice({ accountId, installationId, state: 'revoked' });
    await insertDevice({ accountId, installationId, state: 'revoked' });
  });

  it('one_active_owner_per_token_fingerprint', async () => {
    const fingerprint = randomBytes(32);
    await insertDevice({ accountId: await seedAccount(), fingerprint });
    await expectSqlState(
      Promise.resolve(insertDevice({ accountId: await seedAccount(), fingerprint })),
      '23505',
      'device_push_tokens_active_fingerprint_key',
    );
    await insertDevice({ accountId: await seedAccount(), fingerprint, state: 'invalid' });
  });

  it('push_attempt_unique_and_bound_to_the_device_account', async () => {
    const b = await seedBranch();
    const { memberId } = await seedMember(b);
    const eventId = await seedOutboxEvent(b);
    const [inbox] = await owner`
      insert into app.notification_inbox
        (organization_id, branch_id, recipient_member_id, source_event_id, kind, template_key,
         template_args, target_kind, target_id, not_before)
      values (${b.orgId}, ${b.branchId}, ${memberId}, ${eventId}, 'k', 't', '{}'::jsonb, 'appointment',
              ${randomUUID()}, now())
      returning id`;
    const notificationId = inbox?.['id'] as string;
    const accountId = await seedAccount();
    const [device] = await insertDevice({ accountId });
    const deviceId = device?.['id'] as string;
    const attempt = (recipient: string, no: number) => owner`
      insert into app.push_attempts (notification_id, device_id, recipient_account_id, state, attempt_no)
      values (${notificationId}, ${deviceId}, ${recipient}, 'pending', ${no})`;
    await attempt(accountId, 1);
    await expectSqlState(
      Promise.resolve(attempt(accountId, 1)),
      '23505',
      'push_attempts_notification_device_attempt_key',
    );
    await attempt(accountId, 2);
    await expectSqlState(
      Promise.resolve(attempt(await seedAccount(), 3)),
      '23503',
      'push_attempts_device_account_fk',
    );
    await expectSqlState(
      Promise.resolve(attempt(accountId, 0)),
      '23514',
      'push_attempts_attempt_no_check',
    );
  });
});

describe('api_operations', () => {
  const insertOperation = (v: {
    principal: string;
    kind?: string;
    key: string;
    b?: Branch | null;
    state?: string;
  }) => owner`
    insert into app.api_operations
      (organization_id, branch_id, request_principal_id, operation_kind, idempotency_key, request_hash,
       state, replay_until)
    values (${v.b?.orgId ?? null}, ${v.b?.branchId ?? null}, ${v.principal}, ${v.kind ?? 'appointment.create'},
            ${v.key}, ${randomBytes(32)}, ${v.state ?? 'processing'}, now() + interval '1 day')`;

  it('operation_key_unique', async () => {
    const principal = randomUUID();
    await insertOperation({ principal, key: 'key-1' });
    await expectSqlState(
      Promise.resolve(insertOperation({ principal, key: 'key-1' })),
      '23505',
      'api_operations_principal_kind_key',
    );
    // another kind, key or principal is a separate operation
    await insertOperation({ principal, key: 'key-1', kind: 'appointment.cancel' });
    await insertOperation({ principal, key: 'key-2' });
    await insertOperation({ principal: randomUUID(), key: 'key-1' });
  });

  it('operation_state_and_scope_are_checked', async () => {
    const b = await seedBranch();
    await insertOperation({ principal: randomUUID(), key: 'k', b });
    await insertOperation({ principal: randomUUID(), key: 'k', b: null }); // auth flow, no tenant
    await expectSqlState(
      Promise.resolve(insertOperation({ principal: randomUUID(), key: 'k', state: 'done' })),
      '23514',
      'api_operations_state_check',
    );
    // a branch without its organization is not a scope
    await expectSqlState(
      Promise.resolve(owner`
        insert into app.api_operations
          (branch_id, request_principal_id, operation_kind, idempotency_key, request_hash, state, replay_until)
        values (${b.branchId}, ${randomUUID()}, 'x', 'k', ${randomBytes(32)}, 'processing', now())`),
      '23514',
      'api_operations_scope_check',
    );
    // and the branch must belong to the organization
    const other = await seedBranch();
    await expectSqlState(
      Promise.resolve(
        insertOperation({ principal: randomUUID(), key: 'k', b: { orgId: b.orgId, branchId: other.branchId } }),
      ),
      '23503',
      'api_operations_branch_fk',
    );
  });
});

describe('audit_log', () => {
  const insertAudit = (b: Branch, operationId: string | null = null) => owner`
    insert into app.audit_log
      (organization_id, branch_id, subject_kind, subject_id, action, actor_role, operation_id, reason)
    values (${b.orgId}, ${b.branchId}, 'appointment', ${randomUUID()}, 'appointment.cancel', 'system',
            ${operationId}, 'test')
    returning id`;

  it('audit_append_only', async () => {
    const b = await seedBranch();
    const [row] = await insertAudit(b);
    const id = row?.['id'] as string;
    await expectRule(Promise.resolve(owner`update app.audit_log set action = 'x' where id = ${id}`), 'APPEND_ONLY');
    await expectRule(Promise.resolve(owner`delete from app.audit_log where id = ${id}`), 'APPEND_ONLY');
  });

  it('audit_operation_reference_is_same_branch', async () => {
    const b = await seedBranch();
    const other = await seedBranch();
    await insertAudit(b, await seedOperation(b));
    await expectSqlState(
      Promise.resolve(insertAudit(b, await seedOperation(other))),
      '23503',
      'audit_log_operation_fk',
    );
  });

  it('audit_actor_role_is_checked', async () => {
    const b = await seedBranch();
    await expectSqlState(
      Promise.resolve(owner`
        insert into app.audit_log
          (organization_id, branch_id, subject_kind, subject_id, action, actor_role)
        values (${b.orgId}, ${b.branchId}, 'appointment', ${randomUUID()}, 'a', 'janitor')`),
      '23514',
      'audit_log_actor_role_check',
    );
  });
});

describe('import tables', () => {
  it('import_batch_checksum_unique_per_source', async () => {
    const b = await seedBranch();
    const checksum = randomBytes(32);
    const insertBatch = (source: string, branch: Branch = b) => owner`
      insert into app.import_batches
        (organization_id, branch_id, source_system, source_checksum, source_cutover_at, template_version,
         trainer_mappings, state, row_count, valid_count, error_count, actor_role, actor_operator_id)
      values (${branch.orgId}, ${branch.branchId}, ${source}, ${checksum}, now(), 1, '{}'::jsonb,
              'uploaded', 0, 0, 0, 'operator', ${randomUUID()})`;
    await insertBatch('sheet-a');
    await expectSqlState(
      Promise.resolve(insertBatch('sheet-a')),
      '23505',
      'import_batches_source_checksum_key',
    );
    await insertBatch('sheet-b');
    await insertBatch('sheet-a', await seedBranch());
  });

  it('import_batch_counts_reconcile', async () => {
    const b = await seedBranch();
    const insertCounts = (state: string, rows: number, valid: number, errors: number) => owner`
      insert into app.import_batches
        (organization_id, branch_id, source_system, source_checksum, source_cutover_at, template_version,
         trainer_mappings, state, row_count, valid_count, error_count, actor_role, actor_operator_id)
      values (${b.orgId}, ${b.branchId}, 'sheet', ${randomBytes(32)}, now(), 1, '{}'::jsonb,
              ${state}, ${rows}, ${valid}, ${errors}, 'operator', ${randomUUID()})`;
    await expectSqlState(Promise.resolve(insertCounts('uploaded', -1, 0, 0)), '23514', 'import_batches_counts_check');
    await expectSqlState(Promise.resolve(insertCounts('uploaded', 3, 2, 2)), '23514', 'import_batches_counts_check');
    await expectSqlState(Promise.resolve(insertCounts('validated', 3, 2, 0)), '23514', 'import_batches_reconciled_check');
    await insertCounts('validated', 3, 2, 1);
    await insertCounts('rejected', 3, 0, 3);
  });

  it('applied_batch_needs_a_bound_manager_approval', async () => {
    const b = await seedBranch();
    const staffId = await seedManager(b);
    const digest = randomBytes(32);
    const insertApplied = (v: { approvedDigest: Buffer | null; errors?: number; approver?: string | null }) => owner`
      insert into app.import_batches
        (organization_id, branch_id, source_system, source_checksum, source_cutover_at, template_version,
         trainer_mappings, state, row_count, valid_count, error_count, validated_digest,
         approved_by_staff_id, approved_at, approved_digest, applied_at, actor_role, actor_operator_id)
      values (${b.orgId}, ${b.branchId}, 'sheet', ${randomBytes(32)}, now(), 1, '{}'::jsonb, 'applied',
              2, ${2 - (v.errors ?? 0)}, ${v.errors ?? 0}, ${digest}, ${v.approver === undefined ? staffId : v.approver},
              now(), ${v.approvedDigest}, now(), 'operator', ${randomUUID()})`;
    await expectSqlState(Promise.resolve(insertApplied({ approvedDigest: null })), '23514', 'import_batches_applied_check');
    await expectSqlState(
      Promise.resolve(insertApplied({ approvedDigest: randomBytes(32) })),
      '23514',
      'import_batches_applied_check',
    );
    await expectSqlState(Promise.resolve(insertApplied({ approvedDigest: digest, approver: null })), '23514', 'import_batches_applied_check');
    // excluded rows no longer block an apply (member importer, migration A)
    await insertApplied({ approvedDigest: digest, errors: 1 });
    await insertApplied({ approvedDigest: digest });
  });

  it('import_rows_are_unique_per_batch_and_nonnegative', async () => {
    const b = await seedBranch();
    const batchId = await seedImportBatch(b);
    const rowId = await seedImportRow(b, batchId, 1);
    const [row] = await owner`select external_member_key from app.import_rows where id = ${rowId}`;
    const raw = (v: { rowNumber: number; key: string; workouts?: number; phone?: string }) => owner`
      insert into app.import_rows
        (organization_id, branch_id, batch_id, row_number, external_member_key, display_name, phone_e164,
         remaining_workouts, state)
      values (${b.orgId}, ${b.branchId}, ${batchId}, ${v.rowNumber}, ${v.key}, 'n', ${v.phone ?? randomPhone()},
              ${v.workouts ?? 0}, 'pending')`;
    await expectSqlState(Promise.resolve(raw({ rowNumber: 1, key: 'other' })), '23505', 'import_rows_batch_row_number_key');
    await expectSqlState(
      Promise.resolve(raw({ rowNumber: 2, key: row?.['external_member_key'] as string })),
      '23505',
      'import_rows_batch_external_key_key',
    );
    await expectSqlState(Promise.resolve(raw({ rowNumber: 2, key: 'k2', workouts: -1 })), '23514', 'import_rows_workouts_check');
    await raw({ rowNumber: 2, key: 'k2' });
    // a row stays inside its batch's branch
    const other = await seedBranch();
    await expectSqlState(
      Promise.resolve(owner`
        insert into app.import_rows
          (organization_id, branch_id, batch_id, row_number, external_member_key, display_name, phone_e164,
           remaining_workouts, state)
        values (${other.orgId}, ${other.branchId}, ${batchId}, 9, 'k9', 'n', ${randomPhone()}, 0, 'pending')`),
      '23503',
      'import_rows_batch_fk',
    );
  });

  it('applied_row_needs_its_member', async () => {
    const b = await seedBranch();
    const batchId = await seedImportBatch(b);
    const rowId = await seedImportRow(b, batchId);
    await expectSqlState(
      Promise.resolve(owner`update app.import_rows set state = 'applied' where id = ${rowId}`),
      '23514',
      'import_rows_applied_check',
    );
    const { memberId } = await seedMember(b);
    await owner`update app.import_rows set state = 'applied', member_id = ${memberId} where id = ${rowId}`;
  });

  it('import_source_link_unique', async () => {
    const b = await seedBranch();
    const batchId = await seedImportBatch(b);
    const rowId = await seedImportRow(b, batchId, 1);
    const { memberId } = await seedMember(b);
    const link = (key: string, system = 'sheet', branch: Branch = b, row: string = rowId, member: string = memberId) =>
      owner`
        insert into app.import_source_links
          (organization_id, branch_id, source_system, external_member_key, member_id, import_row_id)
        values (${branch.orgId}, ${branch.branchId}, ${system}, ${key}, ${member}, ${row})`;
    await link('ext-1');
    await expectSqlState(
      Promise.resolve(link('ext-1')),
      '23505',
      'import_source_links_source_key',
    );
    await link('ext-1', 'other-sheet');
    await link('ext-2');
    // the member and row must be in the link's branch
    const other = await seedBranch();
    const { memberId: foreignMember } = await seedMember(other);
    await expectSqlState(
      Promise.resolve(link('ext-3', 'sheet', b, rowId, foreignMember)),
      '23503',
      'import_source_links_member_fk',
    );
  });
});

describe('deferred forward-reference foreign keys', () => {
  it('member_records_import_row_fk', async () => {
    const b = await seedBranch();
    const rowId = await seedImportRow(b, await seedImportBatch(b));
    const { memberId } = await seedMember(b);
    await expectSqlState(
      Promise.resolve(owner`update app.member_records set import_row_id = ${randomUUID()} where id = ${memberId}`),
      '23503',
      'member_records_import_row_fk',
    );
    const fb = await seedBranch();
    const foreign = await seedImportRow(fb, await seedImportBatch(fb));
    await expectSqlState(
      Promise.resolve(owner`update app.member_records set import_row_id = ${foreign} where id = ${memberId}`),
      '23503',
      'member_records_import_row_fk',
    );
    await owner`update app.member_records set import_row_id = ${rowId} where id = ${memberId}`;
  });

  it('phone_registry_import_row_fk', async () => {
    const b = await seedBranch();
    const rowId = await seedImportRow(b, await seedImportBatch(b));
    const { memberId } = await seedMember(b);
    const [m] = await owner`select phone_e164 from app.member_records where id = ${memberId}`;
    const register = (importRowId: string) =>
      owner.begin(async (tx) => {
        await tx`
          insert into app.phone_registry (organization_id, branch_id, member_id, phone_e164, import_row_id)
          values (${b.orgId}, ${b.branchId}, ${memberId}, ${m?.['phone_e164'] as string}, ${importRowId})`;
      });
    await expectSqlState(register(randomUUID()), '23503', 'phone_registry_import_row_fk');
    await register(rowId);
  });

  it('workout_packages_import_row_fk', async () => {
    const b = await seedBranch();
    const { memberId } = await seedMember(b);
    await expectSqlState(
      Promise.resolve(owner`
        insert into app.workout_packages (organization_id, branch_id, member_id, count, source, import_row_id)
        values (${b.orgId}, ${b.branchId}, ${memberId}, 3, 'import', ${randomUUID()})`),
      '23503',
      'workout_packages_import_row_fk',
    );
  });

  it('publication_event_fk', async () => {
    const b = await seedBranch();
    await seedRegularHours(b);
    const { profileId } = await seedProvider(b, 'trainer');
    const periodId = await seedPeriod(b, profileId, SUN);
    const foreignEvent = await seedOutboxEvent(await seedBranch());
    const publish = (eventId: string) => owner`
      update app.availability_periods
      set state = 'published_locked', published_at = now(), publication_event_id = ${eventId}
      where id = ${periodId}`;
    await expectSqlState(
      Promise.resolve(publish(randomUUID())),
      '23503',
      'availability_periods_publication_event_fk',
    );
    await expectSqlState(
      Promise.resolve(publish(foreignEvent)),
      '23503',
      'availability_periods_publication_event_fk',
    );
    await publishPeriod(b, periodId);
    const [p] = await owner`select state from app.availability_periods where id = ${periodId}`;
    expect(p?.['state']).toBe('published_locked');
  });

  it('operation_fk_on_ledger_and_events', async () => {
    const w = await bookedAppointment();
    const foreignOp = await seedOperation(await seedBranch());
    // a fresh package, so the opening entry cannot trip the one-opening-per-package index first
    const ledger = (operationId: string) =>
      owner.begin(async (tx) => {
        const packageId = randomUUID();
        await tx`
          insert into app.workout_packages
            (id, organization_id, branch_id, member_id, count, source, entered_by_staff_id)
          values (${packageId}, ${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, 1, 'consultant_entry',
                  ${w.staffId})`;
        await tx`
          insert into app.credit_ledger
            (organization_id, branch_id, member_id, package_id, entry_kind, delta, reason, actor_role,
             operation_id)
          values (${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, ${packageId}, 'opening', 1, 'x', 'system',
                  ${operationId})`;
      });
    await expectSqlState(ledger(randomUUID()), '23503', 'credit_ledger_operation_fk');
    await expectSqlState(ledger(foreignOp), '23503', 'credit_ledger_operation_fk');
    const event = (operationId: string) => owner`
      insert into app.appointment_events
        (organization_id, branch_id, appointment_id, appointment_version, event_kind, after_redacted,
         actor_role, operation_id)
      values (${w.b.orgId}, ${w.b.branchId}, ${w.appointmentId}, 99, 'created', '{}'::jsonb, 'trainer',
              ${operationId})`;
    await expectSqlState(Promise.resolve(event(randomUUID())), '23503', 'appointment_events_operation_fk');
    await expectSqlState(Promise.resolve(event(foreignOp)), '23503', 'appointment_events_operation_fk');
    await event(await seedOperation(w.b));
  });
});
