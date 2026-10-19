import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { expectRule, expectSqlState, owner } from './support/db.js';
import {
  randomPhone,
  registerPhone,
  seedAccount,
  seedBranch,
  seedBranchIn,
  seedMember,
  seedStaff,
} from './support/fixtures.js';

describe('identity and admission', () => {
  it('phone_unique_per_branch', async () => {
    const b = await seedBranch();
    const phone = randomPhone();
    await seedMember(b, { phone });
    await expectSqlState(seedMember(b, { phone }), '23505', 'member_records_org_branch_phone_key');
    const b2 = await seedBranchIn(b.orgId);
    await expect(seedMember(b2, { phone })).resolves.toBeDefined();
  });

  it('e164_enforced', async () => {
    const b = await seedBranch();
    await expectSqlState(seedMember(b, { phone: '0501234567' }), '23514', 'member_records_phone_e164');
  });

  it('one_live_binding_per_member_and_account', async () => {
    const b = await seedBranch();
    const m1 = await seedMember(b);
    const m2 = await seedMember(b);
    const a1 = await seedAccount();
    const a2 = await seedAccount();
    const bind = (memberId: string, accountId: string) => owner`
      insert into app.member_auth_bindings
        (organization_id, branch_id, member_id, account_id, verified_phone_e164,
         phone_proof_revision, registry_revision, bound_at)
      values (${b.orgId}, ${b.branchId}, ${memberId}, ${accountId}, ${randomPhone()}, 1, 1, now())`;
    await bind(m1.memberId, a1);
    await expectSqlState(bind(m1.memberId, a2), '23505', 'member_auth_bindings_live_member_key');
    await expectSqlState(bind(m2.memberId, a1), '23505', 'member_auth_bindings_live_account_key');
    await owner`
      update app.member_auth_bindings set revoked_at = now(), revocation_reason = 'test'
      where organization_id = ${b.orgId} and branch_id = ${b.branchId} and member_id = ${m1.memberId}`;
    await expect(bind(m1.memberId, a2)).resolves.toBeDefined();
  });

  it('registry_phone_must_match_member', async () => {
    const b = await seedBranch();
    const { memberId } = await seedMember(b);
    // Positive control: the member's own phone commits.
    await expect(registerPhone(b, memberId)).resolves.toBeDefined();

    const other = await seedMember(b);
    const staffId = await seedStaff(b.orgId);
    let insertedBeforeCommit = false;
    const attempt = owner.begin(async (tx) => {
      await tx`
        insert into app.phone_registry
          (organization_id, branch_id, member_id, phone_e164, registered_by_staff_id)
        values (${b.orgId}, ${b.branchId}, ${other.memberId}, ${randomPhone()}, ${staffId})`;
      insertedBeforeCommit = true; // the deferred FK did not fire at the statement
    });
    await expectSqlState(attempt, '23503', 'phone_registry_member_phone_fk');
    expect(insertedBeforeCommit).toBe(true);
  });

  it('registry_needs_exactly_one_source', async () => {
    const b = await seedBranch();
    const { memberId } = await seedMember(b);
    const [m] = await owner`select phone_e164 from app.member_records where id = ${memberId}`;
    await expectSqlState(
      owner`insert into app.phone_registry (organization_id, branch_id, member_id, phone_e164)
            values (${b.orgId}, ${b.branchId}, ${memberId}, ${m?.['phone_e164'] as string})`,
      '23514',
      'phone_registry_one_source',
    );
  });

  it('admission_events_append_only', async () => {
    const b = await seedBranch();
    const { memberId } = await seedMember(b);
    const id = randomUUID();
    await owner`
      insert into app.admission_events (id, organization_id, branch_id, member_id, event_kind, actor_role)
      values (${id}, ${b.orgId}, ${b.branchId}, ${memberId}, 'register', 'system')`;
    await expectRule(owner`update app.admission_events set reason = 'x' where id = ${id}`, 'APPEND_ONLY');
    await expectRule(owner`delete from app.admission_events where id = ${id}`, 'APPEND_ONLY');
  });

  it('verified_phone_columns_both_or_neither', async () => {
    const id = randomUUID();
    await owner`insert into auth.users (id, email) values (${id}, ${'test+' + id + '@example.invalid'})`;
    await expectSqlState(
      owner`insert into app.app_accounts (id, verified_phone_e164) values (${id}, ${randomPhone()})`,
      '23514',
      'app_accounts_verified_phone_both_or_neither',
    );
    await expectSqlState(
      owner`insert into app.app_accounts (id, phone_verified_at) values (${id}, now())`,
      '23514',
      'app_accounts_verified_phone_both_or_neither',
    );
    await expect(
      owner`insert into app.app_accounts (id, verified_phone_e164, phone_verified_at)
            values (${id}, ${randomPhone()}, now())`,
    ).resolves.toBeDefined();
  });

  it('one_unfinished_recovery_per_member', async () => {
    const b = await seedBranch();
    const { memberId } = await seedMember(b);
    const start = (state: string) => owner`
      insert into app.recovery_requests
        (organization_id, branch_id, member_id, state, id_check_attested, reason, actor_role)
      values (${b.orgId}, ${b.branchId}, ${memberId}, ${state}, true, 'lost phone', 'manager')`;
    await start('pending_revocation');
    await expectSqlState(start('awaiting_verification'), '23505', 'recovery_requests_one_unfinished_key');
    await expect(start('completed')).resolves.toBeDefined();
  });
});
