import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { asApi, expectRule, expectSqlState, owner, withWorker } from './support/db.js';
import {
  type Branch,
  managerActor,
  seedAccount,
  seedBranch,
  seedMember,
  seedOutboxEvent,
  seedPeriod,
  seedProvider,
  seedStaff,
} from './support/fixtures.js';

const insertInbox = (b: Branch, eventId: string, memberId: string) => owner`
  insert into app.notification_inbox
    (organization_id, branch_id, recipient_member_id, source_event_id, kind, template_key, template_args,
     target_kind, target_id, not_before)
  values (${b.orgId}, ${b.branchId}, ${memberId}, ${eventId}, 'appointment_created', 'appointment.created',
          '{}'::jsonb, 'appointment', ${randomUUID()}, now())
  returning id`;

const insertDevice = (accountId: string) => owner`
  insert into app.device_push_tokens
    (account_id, installation_id, platform, transport, token_ciphertext, token_fingerprint, permission_state)
  values (${accountId}, ${randomUUID()}, 'android', 'expo', ${randomBytes(48)}, ${randomBytes(32)}, 'granted')
  returning id`;

describe('worker role', () => {
  it('worker reads and leases outbox events of every branch', async () => {
    const a = await seedBranch();
    const b = await seedBranch();
    const ea = await seedOutboxEvent(a);
    const eb = await seedOutboxEvent(b);
    const owner1 = randomUUID();
    const leased = await withWorker(async (tx) => {
      const rows = await tx`
        select id from app.outbox_events where id in (${ea}, ${eb}) and state = 'pending'
        order by available_at, id for update skip locked`;
      expect(rows.map((r) => r['id']).sort()).toEqual([ea, eb].sort());
      return tx`
        update app.outbox_events
        set state = 'leased', lease_until = now() + interval '60 seconds', lease_owner = ${owner1},
            attempts = attempts + 1
        where id in (${ea}, ${eb}) returning id`;
    });
    expect(leased.length).toBe(2);
    const [row] = await owner`select state, lease_owner, attempts from app.outbox_events where id = ${ea}`;
    expect({ ...row }).toEqual({ state: 'leased', lease_owner: owner1, attempts: 1 });
  });

  it('worker inserts an inbox row and a push attempt', async () => {
    const b = await seedBranch();
    const { memberId } = await seedMember(b);
    const accountId = await seedAccount();
    const [dev] = await insertDevice(accountId);
    const eventId = await seedOutboxEvent(b);
    await withWorker(async (tx) => {
      const [inbox] = await tx`
        insert into app.notification_inbox
          (organization_id, branch_id, recipient_member_id, source_event_id, kind, template_key, target_kind,
           target_id, not_before)
        values (${b.orgId}, ${b.branchId}, ${memberId}, ${eventId}, 'appointment_created',
                'appointment.created', 'appointment', ${randomUUID()}, now())
        returning id`;
      const attempt = await tx`
        insert into app.push_attempts (notification_id, device_id, recipient_account_id, attempt_no)
        values (${inbox!['id']}, ${dev!['id']}, ${accountId}, 1) returning id`;
      expect(attempt.length).toBe(1);
      // and reads both back, plus the token it must decrypt
      const tok = await tx`select token_ciphertext from app.device_push_tokens where id = ${dev!['id']}`;
      expect(tok.length).toBe(1);
    });
  });

  it('worker cannot read phone_challenges, audit_log or import_rows (42501)', async () => {
    for (const t of ['app.phone_challenges', 'app.audit_log', 'app.import_rows', 'app.import_batches',
      'app.import_source_links', 'app.phone_registry', 'app.session_access', 'app.account_auth_methods',
      'app.api_operations', 'app.recovery_requests', 'app.admission_events',
      'app.credit_ledger', 'auth.users']) {
      await expectSqlState(withWorker((tx) => tx.unsafe(`select 1 from ${t} limit 1`)), '42501');
    }
  });

  it('worker reads only non-sensitive columns of member, account and staff tables', async () => {
    await withWorker(async (tx) => {
      await tx`select id, preferred_language, form_of_address, access_state from app.app_accounts limit 1`;
      await tx`select id, display_name, form_of_address from app.customers limit 1`;
      await tx`select id, display_name, form_of_address, state, account_id from app.staff_members limit 1`;
    });
    for (const q of [
      'select verified_phone_e164 from app.app_accounts',
      'select phone_e164 from app.member_records',
      'select verified_phone_e164 from app.member_auth_bindings',
      'select phone_e164 from app.staff_members',
      'select * from app.app_accounts',
    ]) {
      await expectSqlState(withWorker((tx) => tx.unsafe(q)), '42501');
    }
  });

  it('worker reads the identity columns of app.couples and nothing else (plan 33, D320)', async () => {
    await withWorker(async (tx) => {
      await tx`select id, organization_id, branch_id, member_a, member_b, unlinked_at from app.couples limit 1`;
    });
    for (const q of ['select linked_by_staff_id from app.couples', 'select unlink_reason from app.couples', 'select * from app.couples']) {
      await expectSqlState(withWorker((tx) => tx.unsafe(q)), '42501');
    }
    await expectSqlState(withWorker((tx) => tx`update app.couples set unlinked_at = now()`), '42501');
  });

  it('worker cannot delete outbox rows', async () => {
    const b = await seedBranch();
    const id = await seedOutboxEvent(b);
    await expectSqlState(withWorker((tx) => tx`delete from app.outbox_events where id = ${id}`), '42501');
    const [row] = await owner`select count(*)::int as n from app.outbox_events where id = ${id}`;
    expect(row!['n']).toBe(1);
  });

  it('worker cannot write the tables it only reads', async () => {
    const b = await seedBranch();
    await expectSqlState(
      withWorker((tx) => tx`update app.branches set name_he = 'x' where id = ${b.branchId}`),
      '42501',
    );
    await expectSqlState(withWorker((tx) => tx`update app.app_accounts set access_state = 'enabled'`), '42501');
    await expectSqlState(withWorker((tx) => tx`delete from app.appointments`), '42501');
  });

  it("worker cannot change an inbox row's recipient or a token's ciphertext", async () => {
    const b = await seedBranch();
    const { memberId } = await seedMember(b);
    const other = await seedMember(b);
    const [inbox] = await insertInbox(b, await seedOutboxEvent(b), memberId);
    const accountId = await seedAccount();
    const [dev] = await insertDevice(accountId);
    const id = inbox!['id'] as string;
    const devId = dev!['id'] as string;

    await expectRule(
      withWorker((tx) => tx`update app.notification_inbox set recipient_member_id = ${other.memberId} where id = ${id}`),
      'WORKER_UPDATE_FORBIDDEN',
    );
    await expectRule(
      withWorker((tx) => tx`update app.notification_inbox set read_at = now() where id = ${id}`),
      'WORKER_UPDATE_FORBIDDEN',
    );
    // a mixed update is refused as a whole
    await expectRule(
      withWorker((tx) => tx`update app.notification_inbox set visibility_state = 'withdrawn', template_key = 'x' where id = ${id}`),
      'WORKER_UPDATE_FORBIDDEN',
    );
    await expectRule(
      withWorker((tx) => tx`update app.device_push_tokens set token_ciphertext = ${randomBytes(48)} where id = ${devId}`),
      'WORKER_UPDATE_FORBIDDEN',
    );
    await expectRule(
      withWorker((tx) => tx`update app.device_push_tokens set state = 'invalid', token_ciphertext = ${randomBytes(48)} where id = ${devId}`),
      'WORKER_UPDATE_FORBIDDEN',
    );
    await expectRule(
      withWorker((tx) => tx`update app.device_push_tokens set state = 'revoked' where id = ${devId}`),
      'WORKER_UPDATE_FORBIDDEN',
    );
    const [before] = await owner`select visibility_state from app.notification_inbox where id = ${id}`;
    expect(before!['visibility_state']).toBe('visible');
  });

  it('worker withdraws an inbox row and invalidates a token', async () => {
    const b = await seedBranch();
    const { memberId } = await seedMember(b);
    const [inbox] = await insertInbox(b, await seedOutboxEvent(b), memberId);
    const [dev] = await insertDevice(await seedAccount());
    await withWorker(async (tx) => {
      await tx`update app.notification_inbox set visibility_state = 'withdrawn' where id = ${inbox!['id']}`;
      await tx`update app.device_push_tokens set state = 'invalid' where id = ${dev!['id']}`;
    });
    const [i] = await owner`select visibility_state from app.notification_inbox where id = ${inbox!['id']}`;
    const [d] = await owner`select state, version from app.device_push_tokens where id = ${dev!['id']}`;
    expect(i!['visibility_state']).toBe('withdrawn');
    expect({ ...d }).toEqual({ state: 'invalid', version: '2' });
  });

  it('worker reads the aggregate state it needs for recipients', async () => {
    const b = await seedBranch();
    await seedStaff(b.orgId);
    await withWorker(async (tx) => {
      for (const t of ['appointments', 'appointment_events', 'member_auth_bindings', 'staff_role_grants',
        'trainer_assignments', 'workout_packages', 'appointment_types', 'availability_periods',
        'staff_branch_access_off']) {
        await tx.unsafe(`select count(*) from app.${t}`);
      }
      await tx`select id, organization_id, branch_id, customer_id, active from app.member_records limit 1`;
    });
  });

  it('worker reads packages, provider profiles, assignment validity and event outcomes', async () => {
    await withWorker(async (tx) => {
      await tx`select id, member_id, count, used, expires_on from app.workout_packages limit 1`;
      await tx`select id, staff_id, provider_kind, enabled from app.provider_profiles limit 1`;
      await tx`select id, member_id, trainer_staff_id, valid_from, valid_until from app.trainer_assignments limit 1`;
      await tx`select id, appointment_id, event_kind, after_redacted from app.appointment_events limit 1`;
    });
    await expectSqlState(withWorker((tx) => tx`select whatsapp_phone_e164 from app.provider_profiles`), '42501');
    await expectSqlState(withWorker((tx) => tx`select reason from app.trainer_assignments`), '42501');
  });

  it('worker leases push attempts through lease_until and lease_owner', async () => {
    const b = await seedBranch();
    const { memberId } = await seedMember(b);
    const accountId = await seedAccount();
    const [dev] = await insertDevice(accountId);
    const [inbox] = await insertInbox(b, await seedOutboxEvent(b), memberId);
    const [att] = await owner`
      insert into app.push_attempts (notification_id, device_id, recipient_account_id, attempt_no)
      values (${inbox!['id']}, ${dev!['id']}, ${accountId}, 1) returning id`;
    const run = randomUUID();
    const rows = await withWorker((tx) => tx`
      update app.push_attempts
      set state = 'leased', lease_until = now() + interval '60 seconds', lease_owner = ${run}
      where id = ${att!['id']} and state = 'pending' returning lease_owner`);
    expect(rows.map((r) => r['lease_owner'])).toEqual([run]);
    // the device/account pairing is still enforced
    await expectSqlState(
      withWorker((tx) => tx`
        insert into app.push_attempts (notification_id, device_id, recipient_account_id, attempt_no)
        values (${inbox!['id']}, ${dev!['id']}, ${randomUUID()}, 2)`),
      '23503',
      'push_attempts_device_account_fk',
    );
  });

  it('worker sessions cannot hold a transaction open longer than 60 s (inbox since overlap, Codex T7)', async () => {
    const [r] = await withWorker((tx) => tx`select current_setting('transaction_timeout') as t`);
    expect(r!['t']).toBe('1min');
  });

  it('worker reads appointment columns but never the free-text cancel_reason (Codex T1 review)', async () => {
    await withWorker(async (tx) => {
      await tx`select id, member_id, provider_staff_id, kind, starts_at, status, version, cancel_return_credit
               from app.appointments limit 1`;
    });
    await expectSqlState(withWorker((tx) => tx`select cancel_reason from app.appointments limit 1`), '42501');
  });

  it('worker takes a share lock on an appointment through app.worker_lock_appointment; app_api cannot', async () => {
    await withWorker(async (tx) => {
      await tx`select app.worker_lock_appointment(${randomUUID()}::uuid)`;
    });
    const b = await seedBranch();
    const actor = await managerActor(b);
    await expectRule(
      asApi({ orgId: b.orgId, branchId: b.branchId, actor }, (tx) => tx`select app.worker_lock_appointment(${randomUUID()}::uuid)`),
      'FORBIDDEN',
    );
  });

  it('app_api still cannot read reminder_jobs', async () => {
    const b = await seedBranch();
    const { profileId } = await seedProvider(b, 'trainer');
    const periodId = await seedPeriod(b, profileId, '2027-01-03');
    await owner`
      insert into app.reminder_jobs
        (organization_id, branch_id, period_id, kind, nominal_due_at, deliver_after)
      values (${b.orgId}, ${b.branchId}, ${periodId}, 'provider_lock', now(), now())`;
    const eventId = await seedOutboxEvent(b);
    const actor = await managerActor(b);
    await asApi({ orgId: b.orgId, branchId: b.branchId, actor }, async (tx) => {
      const [r] = await tx`select count(*)::int as n from app.reminder_jobs`;
      expect(r!['n']).toBe(0);
      const [o] = await tx`select count(*)::int as n from app.outbox_events where id = ${eventId}`;
      expect(o!['n']).toBe(0);
    });
  });

  it('period_publish_failures: the worker reads, creates and updates it, never deletes; app_api reads nothing but operator rows', async () => {
    const b = await seedBranch();
    const { profileId } = await seedProvider(b, 'trainer');
    const periodId = await seedPeriod(b, profileId, '2027-01-03');
    await withWorker(async (tx) => {
      await tx`
        insert into app.period_publish_failures
          (organization_id, branch_id, period_id, attempts, last_error_code, last_failed_at, retry_after)
        values (${b.orgId}, ${b.branchId}, ${periodId}, 1, 'SOME_CODE', now(), now() + interval '2 minutes')`;
      await tx`update app.period_publish_failures set attempts = 2 where period_id = ${periodId}`;
      const [r] = await tx`select attempts::int as n from app.period_publish_failures where period_id = ${periodId}`;
      expect(r!['n']).toBe(2);
    });
    await expectSqlState(
      withWorker((tx) => tx`delete from app.period_publish_failures where period_id = ${periodId}`),
      '42501',
    );
    // one row per period, and the period must be of the same branch
    await expectSqlState(
      owner`insert into app.period_publish_failures
              (organization_id, branch_id, period_id, attempts, last_error_code, last_failed_at, retry_after)
            values (${b.orgId}, ${b.branchId}, ${periodId}, 1, 'X', now(), now())`,
      '23505',
    );
    const other = await seedBranch();
    const secondPeriod = await seedPeriod(b, profileId, '2027-02-07');
    await expectSqlState(
      owner`insert into app.period_publish_failures
              (organization_id, branch_id, period_id, attempts, last_error_code, last_failed_at, retry_after)
            values (${other.orgId}, ${other.branchId}, ${secondPeriod}, 1, 'X', now(), now())`,
      '23503',
    );
    const actor = await managerActor(b);
    await asApi({ orgId: b.orgId, branchId: b.branchId, actor }, async (tx) => {
      const [r] = await tx`select count(*)::int as n from app.period_publish_failures`;
      expect(r!['n']).toBe(0);
    });
    await expectSqlState(
      asApi({ orgId: b.orgId, branchId: b.branchId, actor }, (tx) => tx`delete from app.period_publish_failures`),
      '42501',
    );
  });
});
