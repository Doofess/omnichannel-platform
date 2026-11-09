import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { asApi, asApiRaw, expectRule, owner, type ApiContext } from './support/db.js';
import {
  deskReference,
  randomPhone,
  registerPhone,
  seedAccount,
  seedBranch,
  seedBranchIn,
  seedMember,
  seedMemberActor,
  seedStaff,
  seedStaffActor,
  type Actor,
  type Branch,
} from './support/fixtures.js';

// Phone sign-in server plan, Task 6 (D097 as revised): a manager moves a member or staff member to a new number. The
// phone rows move at once, the account loses its verified phone and every session, and the person is bound again only
// by the next code or desk sign-in for the new number (the recovery then completes). The number of a live account
// changes only through this recovery (guard_held_phone).

const ctxOf = (b: Branch, actor: Actor): ApiContext => ({ orgId: b.orgId, branchId: b.branchId, actor });

const recover = (b: Branch, actor: Actor, who: { member?: string; staff?: string }, phone: string, reason = 'lost phone') =>
  asApi(ctxOf(b, actor), async (tx) => {
    const [r] = await tx`
      select app.account_recover(${who.member ?? null}::uuid, ${who.staff ?? null}::uuid, ${phone}, ${reason}) as r`;
    return r!['r'] as { recovery_id: string; state: string; revoked_sessions: number; revoked_devices: number };
  });

const lookup = (phone: string) =>
  asApiRaw((tx) => tx`select * from app.sign_in_lookup(${phone})`).then((rows) => rows.map((r) => ({ ...r })));
const signInBind = (phone: string, newAccount: string | null = null) =>
  asApiRaw(async (tx) => (await tx`select app.sign_in_bind(${phone}, ${newAccount}::uuid) as a`)[0]!['a'] as string);

async function addPin(accountId: string): Promise<void> {
  await owner`
    insert into app.desktop_pins (account_id, pin_digest, salt) values (${accountId}, ${randomBytes(32)}, ${randomBytes(16)})`;
}
async function addPushToken(accountId: string): Promise<string> {
  const [r] = await owner`
    insert into app.device_push_tokens
      (account_id, installation_id, platform, transport, token_ciphertext, token_fingerprint, permission_state, state)
    values (${accountId}, ${randomUUID()}, 'android', 'expo', ${randomBytes(48)}, ${randomBytes(32)}, 'granted', 'active')
    returning id`;
  return r!['id'] as string;
}

async function world() {
  const b = await seedBranch();
  const manager = await seedStaffActor(b, 'manager', { write: true });
  return { b, manager };
}

/** A member bound to an account, with a PIN and a push token. */
async function boundMember(b: Branch) {
  const member = await seedMemberActor(b);
  await addPin(member.accountId);
  const token = await addPushToken(member.accountId);
  const [m] = await owner`select phone_e164 from app.member_records where id = ${member.memberId}`;
  return { ...member, oldPhone: m!['phone_e164'] as string, token };
}

const accountRow = async (id: string) =>
  (
    await owner`
      select verified_phone_e164, phone_verified_at is not null as verified, phone_proof_revision::int as rev,
             security_epoch::int as epoch, access_state
        from app.app_accounts where id = ${id}`
  )[0]!;
const recoveryRows = (id: string) => owner`select * from app.recovery_requests where id = ${id}`;

describe('account_recover', () => {
  it('a manager recovers a member: the phone rows move, the account loses its verified phone, every session ends, the PIN goes, the recovery awaits verification', async () => {
    const { b, manager } = await world();
    const member = await boundMember(b);
    const newPhone = randomPhone();
    const before = await accountRow(member.accountId);

    const r = await recover(b, manager, { member: member.memberId }, newPhone);
    expect(r.state).toBe('awaiting_verification');
    expect(r.revoked_sessions).toBe(1);
    expect(r.revoked_devices).toBe(0);

    expect((await owner`select phone_e164 from app.member_records where id = ${member.memberId}`)[0]!['phone_e164']).toBe(newPhone);
    expect((await owner`select phone_e164, revision::int as rev from app.phone_registry where member_id = ${member.memberId}`)[0]).toMatchObject({
      phone_e164: newPhone,
      rev: 2,
    });
    expect(await accountRow(member.accountId)).toMatchObject({
      verified_phone_e164: null,
      verified: false,
      rev: before.rev + 1,
      epoch: before.epoch + 1,
      access_state: 'enabled',
    });
    expect((await owner`select state from app.session_access where id = ${member.sessionId}`)[0]!['state']).toBe('revoked');
    expect((await owner`select count(*)::int as n from auth.sessions where user_id = ${member.accountId}`)[0]!['n']).toBe(0);
    expect((await owner`select state from app.device_push_tokens where id = ${member.token}`)[0]!['state']).toBe('revoked');
    expect((await owner`select count(*)::int as n from app.desktop_pins where account_id = ${member.accountId}`)[0]!['n']).toBe(0);
    expect(
      (await owner`select revoked_at is not null as gone, revocation_reason from app.member_auth_bindings where member_id = ${member.memberId}`)[0],
    ).toMatchObject({ gone: true, revocation_reason: 'recovery' });

    const [req] = await recoveryRows(r.recovery_id);
    expect(req).toMatchObject({
      member_id: member.memberId,
      staff_id: null,
      old_account_id: member.accountId,
      new_account_id: null,
      new_phone_e164: newPhone,
      state: 'awaiting_verification',
      id_check_attested: true,
      reason: 'lost phone',
      actor_staff_id: manager.staffId,
      actor_role: 'manager',
    });
    const audit = await owner`
      select subject_kind, reason, after_redacted from app.audit_log
       where subject_id = ${member.memberId} and action = 'account_recovery_started'`;
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ subject_kind: 'member', reason: 'lost phone' });
    expect(JSON.stringify(audit[0]!['after_redacted'])).not.toContain(newPhone);
    expect(
      await owner`select 1 from app.admission_events where member_id = ${member.memberId} and event_kind = 'recovery_started'`,
    ).toHaveLength(1);
  });

  it('a manager recovers a staff member: the staff phone moves and the account loses its phone and sessions', async () => {
    const { b, manager } = await world();
    const trainer = await seedStaffActor(b, 'trainer');
    await addPin(trainer.accountId);
    const newPhone = randomPhone();
    const r = await recover(b, manager, { staff: trainer.staffId! }, newPhone);
    expect(r.state).toBe('awaiting_verification');
    expect(r.revoked_sessions).toBe(1);
    expect((await owner`select phone_e164 from app.staff_members where id = ${trainer.staffId!}`)[0]!['phone_e164']).toBe(newPhone);
    expect(await accountRow(trainer.accountId)).toMatchObject({ verified_phone_e164: null, verified: false });
    expect((await owner`select count(*)::int as n from app.desktop_pins where account_id = ${trainer.accountId}`)[0]!['n']).toBe(0);
    expect((await recoveryRows(r.recovery_id))[0]).toMatchObject({
      staff_id: trainer.staffId,
      member_id: null,
      old_account_id: trainer.accountId,
    });
    expect(
      await owner`select 1 from app.audit_log where subject_id = ${trainer.staffId!} and action = 'account_recovery_started' and subject_kind = 'staff'`,
    ).toHaveLength(1);
  });

  it('the next code sign-in for the new number binds the old account and completes the recovery', async () => {
    const { b, manager } = await world();
    const member = await boundMember(b);
    const newPhone = randomPhone();
    const r = await recover(b, manager, { member: member.memberId }, newPhone);
    const before = await accountRow(member.accountId);

    const found = await lookup(newPhone);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ account_id: member.accountId, access_state: 'enabled', dormant: false });
    expect(await signInBind(newPhone, null)).toBe(member.accountId);

    expect(await accountRow(member.accountId)).toMatchObject({
      verified_phone_e164: newPhone,
      verified: true,
      rev: before.rev + 1,
    });
    expect((await recoveryRows(r.recovery_id))[0]).toMatchObject({
      state: 'completed',
      new_account_id: member.accountId,
      old_account_id: member.accountId,
    });
    expect(
      await owner`select 1 from app.audit_log where subject_id = ${member.memberId} and action = 'account_recovery_completed'`,
    ).toHaveLength(1);
    expect(
      await owner`select 1 from app.admission_events where member_id = ${member.memberId} and event_kind = 'recovery_completed'`,
    ).toHaveLength(1);
    // The member is bound again, to the same account, with the new number's proof.
    const live = await owner`
      select account_id, verified_phone_e164 from app.member_auth_bindings
       where member_id = ${member.memberId} and revoked_at is null`;
    expect(live).toMatchObject([{ account_id: member.accountId, verified_phone_e164: newPhone }]);

    // A second sign-in is an ordinary one; the recovery stays completed.
    expect(await signInBind(newPhone, null)).toBe(member.accountId);
    expect((await recoveryRows(r.recovery_id))[0]!['state']).toBe('completed');
    expect(await owner`select 1 from app.audit_log where subject_id = ${member.memberId} and action = 'account_recovery_completed'`).toHaveLength(1);
  });

  it('the next code sign-in of a recovered staff member completes the recovery', async () => {
    const { b, manager } = await world();
    const trainer = await seedStaffActor(b, 'trainer');
    const newPhone = randomPhone();
    const r = await recover(b, manager, { staff: trainer.staffId! }, newPhone);
    expect(await signInBind(newPhone, null)).toBe(trainer.accountId);
    expect((await recoveryRows(r.recovery_id))[0]).toMatchObject({ state: 'completed', new_account_id: trainer.accountId });
    expect((await owner`select account_id from app.staff_members where id = ${trainer.staffId!}`)[0]!['account_id']).toBe(trainer.accountId);
  });

  it('a desk sign-in for the new number also completes it', async () => {
    const { b, manager } = await world();
    const receptionist = await seedStaffActor(b, 'receptionist', { write: true });
    const member = await boundMember(b);
    const newPhone = randomPhone();
    const r = await recover(b, manager, { member: member.memberId }, newPhone);

    const digest = createHash('sha256').update(randomBytes(32)).digest();
    const { digest: referenceDigest } = deskReference();
    await asApiRaw(
      (tx) => tx`select * from app.desk_sign_in_open(${b.branchId}::uuid, ${newPhone}, ${randomUUID()}::uuid, 'android', ${digest}, ${referenceDigest})`,
    );
    const [row] = await owner`select id from app.desk_verification_requests where pickup_digest = ${digest}`;
    const requestId = row!['id'] as string;
    const operation = randomUUID();
    await asApi(ctxOf(b, receptionist), async (tx) => {
      await tx`select app.desk_sign_in_reference_check(${requestId}::uuid, ${referenceDigest}, ${operation}::uuid)`;
      await tx`select app.desk_sign_in_approve(${requestId}::uuid, ${referenceDigest}, ${member.memberId}::uuid, null::uuid, ${operation}::uuid)`;
    });
    const bound = await asApiRaw((tx) => tx`select * from app.desk_sign_in_bind(${digest}, null::uuid)`);
    expect(bound[0]!['account_id']).toBe(member.accountId);

    expect(await accountRow(member.accountId)).toMatchObject({ verified_phone_e164: newPhone, verified: true });
    expect((await recoveryRows(r.recovery_id))[0]).toMatchObject({ state: 'completed', new_account_id: member.accountId });
    expect(
      await owner`select 1 from app.member_auth_bindings where member_id = ${member.memberId} and revoked_at is null and account_id = ${member.accountId}`,
    ).toHaveLength(1);
    expect(
      await owner`select 1 from app.admission_events where member_id = ${member.memberId} and event_kind = 'desk_bind'`,
    ).toHaveLength(1);
  });

  it('the old number then finds no account', async () => {
    const { b, manager } = await world();
    const member = await boundMember(b);
    expect(await lookup(member.oldPhone)).toHaveLength(1);
    await recover(b, manager, { member: member.memberId }, randomPhone());
    expect(await lookup(member.oldPhone)).toHaveLength(0);
  });

  it('refuses the caller’s own account: FORBIDDEN', async () => {
    const { b, manager } = await world();
    await expectRule(recover(b, manager, { staff: manager.staffId! }, randomPhone()), 'FORBIDDEN');
    expect((await owner`select count(*)::int as n from app.session_access where id = ${manager.sessionId} and state = 'valid'`)[0]!['n']).toBe(1);
  });

  it('refuses a person whose account has grants or a member binding in another organization: FORBIDDEN', async () => {
    const { b, manager } = await world();
    const trainer = await seedStaffActor(b, 'trainer');
    const elsewhere = await seedStaffActor(await seedBranch(), 'trainer');
    await owner`update app.staff_members set account_id = ${trainer.accountId} where id = ${elsewhere.staffId!}`;
    await expectRule(recover(b, manager, { staff: trainer.staffId! }, randomPhone()), 'FORBIDDEN');

    const twoOrgs = await seedMemberActor(b);
    const otherBranch = await seedBranch();
    const phone = randomPhone();
    const second = await seedMember(otherBranch, { phone });
    await registerPhone(otherBranch, second.memberId);
    await owner`
      insert into app.member_auth_bindings
        (organization_id, branch_id, member_id, account_id, verified_phone_e164, phone_proof_revision, registry_revision, bound_at)
      values (${otherBranch.orgId}, ${otherBranch.branchId}, ${second.memberId}, ${twoOrgs.accountId}, ${phone}, 1, 1, now())`;
    await expectRule(recover(b, manager, { member: twoOrgs.memberId }, randomPhone()), 'FORBIDDEN');
  });

  it('refuses a staff subject who outranks the caller: ROLE_GRANT_FORBIDDEN', async () => {
    const { b, manager } = await world();
    const vice = await seedStaffActor(b, 'vice_manager', { write: true });
    await expectRule(recover(b, vice, { staff: manager.staffId! }, randomPhone()), 'ROLE_GRANT_FORBIDDEN');
    expect((await owner`select state from app.session_access where id = ${manager.sessionId}`)[0]!['state']).toBe('valid');
  });

  it('refuses a new number that an account holds (PHONE_ALREADY_BOUND) or that is registered in the organization (PHONE_ALREADY_REGISTERED)', async () => {
    const { b, manager } = await world();
    const member = await boundMember(b);

    const held = randomPhone();
    const holder = await seedAccount();
    await owner`
      update app.app_accounts set verified_phone_e164 = ${held}, phone_verified_at = now(), phone_proof_revision = 1 where id = ${holder}`;
    await expectRule(recover(b, manager, { member: member.memberId }, held), 'PHONE_ALREADY_BOUND');

    const other = await seedMember(b);
    await registerPhone(b, other.memberId);
    const [o] = await owner`select phone_e164 from app.member_records where id = ${other.memberId}`;
    await expectRule(recover(b, manager, { member: member.memberId }, o!['phone_e164'] as string), 'PHONE_ALREADY_REGISTERED');

    const trainer = await seedStaffActor(b, 'trainer');
    const takenStaff = await seedStaff(b.orgId);
    const [t] = await owner`select phone_e164 from app.staff_members where id = ${takenStaff}`;
    await expectRule(recover(b, manager, { staff: trainer.staffId! }, t!['phone_e164'] as string), 'PHONE_ALREADY_REGISTERED');

    // Nothing moved.
    expect((await owner`select phone_e164 from app.member_records where id = ${member.memberId}`)[0]!['phone_e164']).toBe(member.oldPhone);
    expect((await accountRow(member.accountId)).verified_phone_e164).toBe(member.oldPhone);
  });

  it('a second unfinished recovery of the same person is RECOVERY_IN_PROGRESS', async () => {
    const { b, manager } = await world();
    const member = await boundMember(b);
    await recover(b, manager, { member: member.memberId }, randomPhone());
    await expectRule(recover(b, manager, { member: member.memberId }, randomPhone()), 'RECOVERY_IN_PROGRESS');

    const trainer = await seedStaffActor(b, 'trainer');
    await recover(b, manager, { staff: trainer.staffId! }, randomPhone());
    await expectRule(recover(b, manager, { staff: trainer.staffId! }, randomPhone()), 'RECOVERY_IN_PROGRESS');
  });

  it('a receptionist, a fitness manager and a read-only manager are STAFF_GRANT_REQUIRED', async () => {
    const { b } = await world();
    const member = await boundMember(b);
    for (const [role, write] of [
      ['receptionist', true],
      ['fitness_manager', true],
      ['manager', false],
    ] as const) {
      const actor = await seedStaffActor(b, role, { write });
      await expectRule(recover(b, actor, { member: member.memberId }, randomPhone()), 'STAFF_GRANT_REQUIRED');
    }
    expect((await accountRow(member.accountId)).verified_phone_e164).toBe(member.oldPhone);
  });

  it('a member or staff member of another branch or organization, or an unknown id, is NOT_FOUND', async () => {
    const { b, manager } = await world();
    const foreign = await seedBranch();
    const stranger = await seedMemberActor(foreign);
    await expectRule(recover(b, manager, { member: stranger.memberId }, randomPhone()), 'NOT_FOUND');
    const foreignTrainer = await seedStaffActor(foreign, 'trainer');
    await expectRule(recover(b, manager, { staff: foreignTrainer.staffId! }, randomPhone()), 'NOT_FOUND');
    await expectRule(recover(b, manager, { member: randomUUID() }, randomPhone()), 'NOT_FOUND');
  });

  it('a subject with no account gets the new phone and a completed recovery row', async () => {
    const { b, manager } = await world();
    const { memberId } = await seedMember(b);
    await registerPhone(b, memberId);
    const newPhone = randomPhone();
    const r = await recover(b, manager, { member: memberId }, newPhone);
    expect(r).toMatchObject({ state: 'completed', revoked_sessions: 0, revoked_devices: 0 });
    expect((await owner`select phone_e164 from app.member_records where id = ${memberId}`)[0]!['phone_e164']).toBe(newPhone);
    expect((await owner`select phone_e164 from app.phone_registry where member_id = ${memberId}`)[0]!['phone_e164']).toBe(newPhone);
    expect((await recoveryRows(r.recovery_id))[0]).toMatchObject({ state: 'completed', old_account_id: null, new_account_id: null });
    // Nobody waits for the number: a lookup finds nothing.
    expect(await lookup(newPhone)).toHaveLength(0);
  });
});

/** Everything the number change may touch in an organization, as one comparable value. */
async function snapshot(orgId: string) {
  return {
    members: await owner`select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) as j from app.member_records t where t.organization_id = ${orgId}`,
    staff: await owner`select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) as j from app.staff_members t where t.organization_id = ${orgId}`,
    registry: await owner`select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) as j from app.phone_registry t where t.organization_id = ${orgId}`,
    requests: await owner`select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) as j from app.recovery_requests t where t.organization_id = ${orgId}`,
  };
}

/** A staff row with a live grant, the given phone, and optionally linked to an account (no session). */
async function staffRow(
  b: Branch,
  phone: string,
  opts: { accountId?: string; role?: string; grantBranch?: string } = {},
): Promise<string> {
  const staffId = await seedStaff(b.orgId, phone);
  if (opts.accountId) await owner`update app.staff_members set account_id = ${opts.accountId} where id = ${staffId}`;
  await owner`
    insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
    values (${b.orgId}, ${opts.grantBranch ?? b.branchId}, ${staffId}, ${opts.role ?? 'trainer'}, true, false)`;
  return staffId;
}

/** A member record of the branch with a registry row and the given phone, bound live to an account when one is given. */
async function memberRow(b: Branch, phone: string, accountId: string | null = null): Promise<string> {
  const { memberId } = await seedMember(b, { phone });
  await registerPhone(b, memberId);
  if (accountId) {
    await owner`
      insert into app.member_auth_bindings
        (organization_id, branch_id, member_id, account_id, verified_phone_e164, phone_proof_revision, registry_revision, bound_at)
      values (${b.orgId}, ${b.branchId}, ${memberId}, ${accountId}, ${phone}, 1, 1, now())`;
  }
  return memberId;
}

const memberPhone = async (id: string) => (await owner`select phone_e164 from app.member_records where id = ${id}`)[0]!['phone_e164'] as string;
const staffPhone = async (id: string) => (await owner`select phone_e164 from app.staff_members where id = ${id}`)[0]!['phone_e164'] as string;
const registryPhone = async (memberId: string) =>
  (await owner`select phone_e164 from app.phone_registry where member_id = ${memberId}`)[0]!['phone_e164'] as string;

// D389: a person who is both a member and a staff member of the organization moves with both records.
describe('account_recover moves both records of a person (D389)', () => {
  it('member_change_also_moves_the_staff_record', async () => {
    const { b, manager } = await world();
    const person = await boundMember(b);
    const staffId = await staffRow(b, person.oldPhone, { accountId: person.accountId });
    const newPhone = randomPhone();

    const r = await recover(b, manager, { member: person.memberId }, newPhone);
    expect(r.state).toBe('awaiting_verification');
    expect(await memberPhone(person.memberId)).toBe(newPhone);
    expect(await registryPhone(person.memberId)).toBe(newPhone);
    expect(await staffPhone(staffId)).toBe(newPhone);
    expect((await recoveryRows(r.recovery_id))[0]).toMatchObject({
      member_id: person.memberId,
      staff_id: staffId,
      old_account_id: person.accountId,
      state: 'awaiting_verification',
    });
    expect(
      await owner`select 1 from app.admission_events where member_id = ${person.memberId} and event_kind = 'recovery_started'`,
    ).toHaveLength(1);
    // The audit subject stays the opened record.
    expect(
      await owner`select 1 from app.audit_log where subject_id = ${person.memberId} and subject_kind = 'member' and action = 'account_recovery_started'`,
    ).toHaveLength(1);

    expect(await signInBind(newPhone, null)).toBe(person.accountId);
    expect((await recoveryRows(r.recovery_id))[0]).toMatchObject({ state: 'completed', new_account_id: person.accountId });
    expect(
      await owner`select 1 from app.member_auth_bindings where member_id = ${person.memberId} and account_id = ${person.accountId} and revoked_at is null`,
    ).toHaveLength(1);
    expect((await owner`select account_id from app.staff_members where id = ${staffId}`)[0]!['account_id']).toBe(person.accountId);
    expect((await accountRow(person.accountId)).verified_phone_e164).toBe(newPhone);
  });

  it('staff_change_also_moves_the_member_record', async () => {
    const { b, manager } = await world();
    const trainer = await seedStaffActor(b, 'trainer');
    const memberId = await memberRow(b, trainer.phone!, trainer.accountId);
    const newPhone = randomPhone();

    const r = await recover(b, manager, { staff: trainer.staffId! }, newPhone);
    expect(r.state).toBe('awaiting_verification');
    expect(await staffPhone(trainer.staffId!)).toBe(newPhone);
    expect(await memberPhone(memberId)).toBe(newPhone);
    expect(await registryPhone(memberId)).toBe(newPhone);
    expect((await recoveryRows(r.recovery_id))[0]).toMatchObject({
      member_id: memberId,
      staff_id: trainer.staffId,
      old_account_id: trainer.accountId,
    });
    expect(
      await owner`select 1 from app.admission_events where member_id = ${memberId} and event_kind = 'recovery_started'`,
    ).toHaveLength(1);
    expect(
      await owner`select 1 from app.audit_log where subject_id = ${trainer.staffId!} and subject_kind = 'staff' and action = 'account_recovery_started'`,
    ).toHaveLength(1);
    // The member's live binding ended with the move.
    expect(
      await owner`select 1 from app.member_auth_bindings where member_id = ${memberId} and revoked_at is null`,
    ).toHaveLength(0);

    expect(await signInBind(newPhone, null)).toBe(trainer.accountId);
    expect(
      await owner`select 1 from app.member_auth_bindings where member_id = ${memberId} and account_id = ${trainer.accountId} and revoked_at is null`,
    ).toHaveLength(1);
    expect((await owner`select account_id from app.staff_members where id = ${trainer.staffId!}`)[0]!['account_id']).toBe(trainer.accountId);
  });

  it('other_record_with_no_account_moves_too', async () => {
    const { b, manager } = await world();
    const phone = randomPhone();
    const memberId = await memberRow(b, phone);
    const staffId = await staffRow(b, phone);
    const newPhone = randomPhone();

    const r = await recover(b, manager, { member: memberId }, newPhone);
    expect(r).toMatchObject({ state: 'completed', revoked_sessions: 0, revoked_devices: 0 });
    expect(await memberPhone(memberId)).toBe(newPhone);
    expect(await registryPhone(memberId)).toBe(newPhone);
    expect(await staffPhone(staffId)).toBe(newPhone);
    expect((await recoveryRows(r.recovery_id))[0]).toMatchObject({
      member_id: memberId,
      staff_id: staffId,
      old_account_id: null,
      state: 'completed',
    });
  });

  it('unbound_member_with_linked_staff_waits_for_the_account', async () => {
    const { b, manager } = await world();
    const trainer = await seedStaffActor(b, 'trainer');
    await addPin(trainer.accountId);
    const memberId = await memberRow(b, trainer.phone!);
    const newPhone = randomPhone();

    const r = await recover(b, manager, { member: memberId }, newPhone);
    expect(r).toMatchObject({ state: 'awaiting_verification', revoked_sessions: 1 });
    expect((await recoveryRows(r.recovery_id))[0]).toMatchObject({
      member_id: memberId,
      staff_id: trainer.staffId,
      old_account_id: trainer.accountId,
    });
    expect(await accountRow(trainer.accountId)).toMatchObject({ verified_phone_e164: null, verified: false });
    expect((await owner`select state from app.session_access where id = ${trainer.sessionId}`)[0]!['state']).toBe('revoked');
    expect((await owner`select count(*)::int as n from app.desktop_pins where account_id = ${trainer.accountId}`)[0]!['n']).toBe(0);

    expect(await signInBind(newPhone, null)).toBe(trainer.accountId);
    expect((await accountRow(trainer.accountId)).verified_phone_e164).toBe(newPhone);
    expect((await owner`select account_id, phone_e164 from app.staff_members where id = ${trainer.staffId!}`)[0]).toMatchObject({
      account_id: trainer.accountId,
      phone_e164: newPhone,
    });
    expect((await recoveryRows(r.recovery_id))[0]).toMatchObject({ state: 'completed', new_account_id: trainer.accountId });
  });

  it('manager_cannot_change_their_own_member_number', async () => {
    const { b, manager } = await world();
    const memberId = await memberRow(b, manager.phone!);
    const before = await snapshot(b.orgId);
    await expectRule(recover(b, manager, { member: memberId }, randomPhone()), 'FORBIDDEN');
    expect(await snapshot(b.orgId)).toEqual(before);
    expect((await owner`select state from app.session_access where id = ${manager.sessionId}`)[0]!['state']).toBe('valid');
  });

  it('records_on_two_accounts_are_refused', async () => {
    const { b, manager } = await world();
    const person = await boundMember(b);
    const other = await seedStaffActor(b, 'trainer', { phone: null, staffPhone: person.oldPhone });
    const before = await snapshot(b.orgId);
    await expectRule(recover(b, manager, { member: person.memberId }, randomPhone()), 'FORBIDDEN');
    await expectRule(recover(b, manager, { staff: other.staffId! }, randomPhone()), 'FORBIDDEN');
    expect(await snapshot(b.orgId)).toEqual(before);
    expect((await accountRow(person.accountId)).verified_phone_e164).toBe(person.oldPhone);
  });

  it('disabled_staff_row_with_the_old_number_neither_moves_nor_blocks', async () => {
    const { b, manager } = await world();
    const disable = async (staffId: string) => {
      await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${staffId} and revoked_at is null`;
      await owner`update app.staff_members set state = 'disabled' where id = ${staffId}`;
    };

    // a former staff row on another account would refuse the change (two accounts) if it counted
    const person = await boundMember(b);
    const former = await seedStaffActor(b, 'trainer', { phone: null, staffPhone: person.oldPhone });
    await disable(former.staffId!);
    const newPhone = randomPhone();
    const r = await recover(b, manager, { member: person.memberId }, newPhone);
    expect((await recoveryRows(r.recovery_id))[0]).toMatchObject({ member_id: person.memberId, staff_id: null });
    expect(await memberPhone(person.memberId)).toBe(newPhone);
    expect(await staffPhone(former.staffId!)).toBe(person.oldPhone);

    // a former staff row with no account would otherwise move with the member
    const phone = randomPhone();
    const memberId = await memberRow(b, phone);
    const staffId = await staffRow(b, phone);
    await disable(staffId);
    const newer = randomPhone();
    const r2 = await recover(b, manager, { member: memberId }, newer);
    expect((await recoveryRows(r2.recovery_id))[0]).toMatchObject({ member_id: memberId, staff_id: null, state: 'completed' });
    expect(await memberPhone(memberId)).toBe(newer);
    expect(await staffPhone(staffId)).toBe(phone);
  });

  it('revoked_member_record_with_the_old_number_neither_moves_nor_blocks', async () => {
    const { b, manager } = await world();
    const phone = randomPhone();
    // a former member here, which would move with the staff record if it counted
    const here = await memberRow(b, phone);
    // and one in another branch, which would refuse the change (outside the manager's branch) if it counted
    const there = await memberRow(await seedBranchIn(b.orgId), phone);
    await owner`update app.member_records set admission_state = 'revoked' where id in (${here}, ${there})`;
    const staffId = await staffRow(b, phone);
    const newPhone = randomPhone();
    const r = await recover(b, manager, { staff: staffId }, newPhone);
    expect((await recoveryRows(r.recovery_id))[0]).toMatchObject({ member_id: null, staff_id: staffId, state: 'completed' });
    expect(await staffPhone(staffId)).toBe(newPhone);
    expect(await memberPhone(here)).toBe(phone);
    expect(await memberPhone(there)).toBe(phone);
  });

  it('both_records_refused_when_staff_outranks', async () => {
    const { b, manager } = await world();
    const person = await boundMember(b);
    await staffRow(b, person.oldPhone, { role: 'area_manager' });
    const before = await snapshot(b.orgId);
    await expectRule(recover(b, manager, { member: person.memberId }, randomPhone()), 'ROLE_GRANT_FORBIDDEN');
    expect(await snapshot(b.orgId)).toEqual(before);
    expect((await accountRow(person.accountId)).verified_phone_e164).toBe(person.oldPhone);
  });

  it('both_records_refused_when_the_other_record_is_in_another_branch', async () => {
    const { b, manager } = await world();
    const elsewhere = await seedBranchIn(b.orgId);

    // A staff row that works only in another branch of the organization.
    const person = await boundMember(b);
    await staffRow(b, person.oldPhone, { grantBranch: elsewhere.branchId });
    // A member of another branch, for a staff member of this one.
    const trainer = await seedStaffActor(b, 'trainer');
    await memberRow(elsewhere, trainer.phone!);

    const before = await snapshot(b.orgId);
    await expectRule(recover(b, manager, { member: person.memberId }, randomPhone()), 'FORBIDDEN');
    await expectRule(recover(b, manager, { staff: trainer.staffId! }, randomPhone()), 'FORBIDDEN');
    expect(await snapshot(b.orgId)).toEqual(before);
    expect((await accountRow(person.accountId)).verified_phone_e164).toBe(person.oldPhone);
  });

  it('staff_change_refused_when_the_person_is_a_member_in_two_branches', async () => {
    const { b, manager } = await world();
    const elsewhere = await seedBranchIn(b.orgId);
    const trainer = await seedStaffActor(b, 'trainer');
    await memberRow(b, trainer.phone!, trainer.accountId);
    await memberRow(elsewhere, trainer.phone!);

    const before = await snapshot(b.orgId);
    await expectRule(recover(b, manager, { staff: trainer.staffId! }, randomPhone()), 'FORBIDDEN');
    expect(await snapshot(b.orgId)).toEqual(before);
    expect((await accountRow(trainer.accountId)).verified_phone_e164).toBe(trainer.phone);
  });

  it('two_record_move_refused_when_either_kind_holds_the_new_number', async () => {
    const { b, manager } = await world();
    const phone = randomPhone();
    const memberId = await memberRow(b, phone);
    const staffId = await staffRow(b, phone);

    const heldByMember = randomPhone();
    await memberRow(b, heldByMember);
    const heldByStaff = randomPhone();
    await seedStaff(b.orgId, heldByStaff);

    const before = await snapshot(b.orgId);
    for (const held of [heldByMember, heldByStaff]) {
      await expectRule(recover(b, manager, { member: memberId }, held), 'PHONE_ALREADY_REGISTERED');
      await expectRule(recover(b, manager, { staff: staffId }, held), 'PHONE_ALREADY_REGISTERED');
    }
    expect(await snapshot(b.orgId)).toEqual(before);
  });
});

describe('guard_held_phone', () => {
  it("app_api cannot change a phone a live account holds (PHONE_CHANGE_NEEDS_RECOVERY), and can still change one no account holds", async () => {
    const { b, manager } = await world();
    const trainer = await seedStaffActor(b, 'trainer');
    await expectRule(
      asApi(ctxOf(b, manager), (tx) => tx`update app.staff_members set phone_e164 = ${randomPhone()} where id = ${trainer.staffId!}`),
      'PHONE_CHANGE_NEEDS_RECOVERY',
    );
    const unheld = await seedStaff(b.orgId);
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${b.orgId}, ${b.branchId}, ${unheld}, 'trainer', true, false)`;
    const next = randomPhone();
    await asApi(ctxOf(b, manager), (tx) => tx`update app.staff_members set phone_e164 = ${next} where id = ${unheld}`);
    expect((await owner`select phone_e164 from app.staff_members where id = ${unheld}`)[0]!['phone_e164']).toBe(next);
  });

  it('a disabled account no longer holds its phone', async () => {
    const { b, manager } = await world();
    const trainer = await seedStaffActor(b, 'trainer');
    await owner`update app.app_accounts set access_state = 'disabled' where id = ${trainer.accountId}`;
    const next = randomPhone();
    await asApi(ctxOf(b, manager), (tx) => tx`update app.staff_members set phone_e164 = ${next} where id = ${trainer.staffId!}`);
    expect((await owner`select phone_e164 from app.staff_members where id = ${trainer.staffId!}`)[0]!['phone_e164']).toBe(next);
  });

  it('is installed on the phone registry and on the staff members', async () => {
    const [r] = await owner`
      select count(*)::int as n from pg_trigger t
       where t.tgname = 'phone_registry_phone_held_guard' and not t.tgisinternal`;
    const [s] = await owner`
      select count(*)::int as n from pg_trigger t
       where t.tgname = 'staff_members_phone_held_guard' and not t.tgisinternal`;
    expect(r!['n']).toBe(1);
    expect(s!['n']).toBe(1);
  });
});
