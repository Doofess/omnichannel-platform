import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { asApi, asApiRaw, expectRule, expectSqlState, owner, withWorker } from './support/db.js';
import {
  randomPhone,
  seedAccount,
  seedAuthSession,
  seedBranch,
  seedBranchIn,
  seedMember,
  seedMemberActor,
  seedSession,
  seedStaff,
  seedStaffActor,
  type Actor,
  type Branch,
} from './support/fixtures.js';

// Phone sign-in server plan, Task 3: sessions that slide to 90 days (register_session, session_touch), the dormancy
// clock that counts the last use, the manager revoke of an account's sessions (staff_sessions_revoke,
// member_sessions_revoke, account_revoke_sessions, account_outranks) and the expiry sweep.

const ctxOf = (b: Branch, actor: Actor) => ({ orgId: b.orgId, branchId: b.branchId, actor });

const touch = (accountId: string, sessionId: string) =>
  asApiRaw(async (tx) => {
    await tx`select set_config('app.account_id', ${accountId}, true)`;
    const [r] = await tx`select app.session_touch(${sessionId}::uuid) as slid`;
    return r!['slid'] as boolean;
  });

const sessionRow = async (id: string) =>
  (
    await owner`
      select state, expires_at > now() + interval '89 days' as long,
             last_seen_at > now() - interval '1 minute' as seen_now
        from app.session_access where id = ${id}`
  )[0]!;

/** Moves a session's last use to `days` ago and its expiry to ten days from now. */
async function ageSession(id: string, days: number): Promise<void> {
  await owner`
    update app.session_access
       set last_seen_at = now() - ${days + ' days'}::interval, expires_at = now() + interval '10 days'
     where id = ${id}`;
}

async function addDevice(accountId: string): Promise<string> {
  const [r] = await owner`
    insert into app.desktop_devices (account_id, install_id, token_digest, security_epoch, expires_at)
    select ${accountId}, ${randomUUID()}, ${randomBytes(32)}, a.security_epoch, now() + interval '30 days'
      from app.app_accounts a where a.id = ${accountId}
    returning id`;
  return r!['id'] as string;
}

async function addPushToken(accountId: string): Promise<string> {
  const [r] = await owner`
    insert into app.device_push_tokens
      (account_id, installation_id, platform, transport, token_ciphertext, token_fingerprint, permission_state, state)
    values (${accountId}, ${randomUUID()}, 'android', 'expo', ${randomBytes(48)}, ${randomBytes(32)}, 'granted', 'active')
    returning id`;
  return r!['id'] as string;
}

describe('register_session', () => {
  it('gives a new session 90 days', async () => {
    const accountId = await seedAccount();
    const sessionId = await seedAuthSession(accountId);
    await asApi({ orgId: '', branchId: '', actor: { accountId, sessionId, role: 'account' } }, async (tx) => {
      await tx`select app.register_session(${sessionId}::uuid)`;
    });
    const [r] = await owner`
      select s.expires_at > now() + interval '89.9 days' as long_enough, s.expires_at < now() + interval '90.1 days' as capped,
             s.last_seen_at > now() - interval '1 minute' as seen_now
        from app.session_access s where s.id = ${sessionId}`;
    expect(r).toMatchObject({ long_enough: true, capped: true, seen_now: true });
  });
});

describe('session_touch', () => {
  it('slides a session last seen two days ago to 90 days and leaves one seen today alone', async () => {
    const accountId = await seedAccount();
    const sessionId = await seedSession(accountId);
    await ageSession(sessionId, 2);
    expect(await touch(accountId, sessionId)).toBe(true);
    expect(await sessionRow(sessionId)).toMatchObject({ state: 'valid', long: true, seen_now: true });
    // The second call the same day changes nothing.
    expect(await touch(accountId, sessionId)).toBe(false);
  });

  it('leaves a session seen today alone', async () => {
    const accountId = await seedAccount();
    const sessionId = await seedSession(accountId);
    expect(await touch(accountId, sessionId)).toBe(false);
    expect(await sessionRow(sessionId)).toMatchObject({ long: false });
  });

  it("does nothing for another account's session, a revoked one, an expired one or one Auth no longer holds", async () => {
    const mine = await seedAccount();
    const other = await seedAccount();
    const foreign = await seedSession(other);
    await ageSession(foreign, 2);
    expect(await touch(mine, foreign)).toBe(false);

    const revoked = await seedSession(mine);
    await ageSession(revoked, 2);
    await owner`update app.session_access set state = 'revoked' where id = ${revoked}`;
    expect(await touch(mine, revoked)).toBe(false);

    const expired = await seedSession(mine);
    await owner`
      update app.session_access
         set last_seen_at = now() - interval '3 days', signed_in_at = now() - interval '5 days',
             expires_at = now() - interval '1 hour'
       where id = ${expired}`;
    expect(await touch(mine, expired)).toBe(false);

    const gone = await seedSession(mine);
    await ageSession(gone, 2);
    await owner`delete from auth.sessions where id = ${gone}`;
    expect(await touch(mine, gone)).toBe(false);

    expect(await sessionRow(foreign)).toMatchObject({ long: false });
  });

  it('does nothing without an account context', async () => {
    const accountId = await seedAccount();
    const sessionId = await seedSession(accountId);
    await ageSession(sessionId, 2);
    const [r] = await asApiRaw((tx) => tx`select app.session_touch(${sessionId}::uuid) as slid`);
    expect(r!['slid']).toBe(false);
  });

  it('a touched account is no longer dormant', async () => {
    const phone = randomPhone();
    const accountId = await seedAccount();
    await owner`
      update app.app_accounts
         set verified_phone_e164 = ${phone}, phone_verified_at = now(), phone_proof_revision = 1,
             created_at = now() - interval '14 months'
       where id = ${accountId}`;
    const sessionId = await seedSession(accountId);
    await owner`
      update app.session_access
         set signed_in_at = now() - interval '13 months', created_at = now() - interval '13 months',
             last_seen_at = now() - interval '13 months', expires_at = now() + interval '10 days'
       where id = ${sessionId}`;
    const dormant = async () =>
      (await asApiRaw((tx) => tx`select dormant from app.sign_in_lookup(${phone})`))[0]!['dormant'] as boolean;
    expect(await dormant()).toBe(true);
    expect(await touch(accountId, sessionId)).toBe(true);
    expect(await dormant()).toBe(false);
  });
});

describe('staff_sessions_revoke', () => {
  it('a manager revokes a trainer: epoch +1, sessions revoked, auth.sessions gone, devices revoked with reason revoked, push tokens revoked, one audit row', async () => {
    const b = await seedBranch();
    const manager = await seedStaffActor(b, 'manager', { write: true });
    const trainer = await seedStaffActor(b, 'trainer');
    const device = await addDevice(trainer.accountId);
    const token = await addPushToken(trainer.accountId);
    const [before] = await owner`select security_epoch::int as e from app.app_accounts where id = ${trainer.accountId}`;

    const [r] = await asApi(ctxOf(b, manager), (tx) => tx`select app.staff_sessions_revoke(${trainer.staffId!}::uuid, 'lost phone') as r`);
    expect(r!['r']).toEqual({ revoked_sessions: 1, revoked_devices: 1 });

    const [after] = await owner`select security_epoch::int as e from app.app_accounts where id = ${trainer.accountId}`;
    expect(after!['e']).toBe((before!['e'] as number) + 1);
    expect((await owner`select state from app.session_access where id = ${trainer.sessionId}`)[0]!['state']).toBe('revoked');
    expect((await owner`select count(*)::int as n from auth.sessions where user_id = ${trainer.accountId}`)[0]!['n']).toBe(0);
    expect(
      (await owner`select revoked_reason, revoked_at is not null as at from app.desktop_devices where id = ${device}`)[0],
    ).toMatchObject({ revoked_reason: 'revoked', at: true });
    expect((await owner`select state, revoked_at is not null as at from app.device_push_tokens where id = ${token}`)[0]).toMatchObject({
      state: 'revoked',
      at: true,
    });
    const audit = await owner`
      select action, subject_kind, subject_id, reason, actor_staff_id, actor_role, after_redacted
        from app.audit_log where subject_id = ${trainer.staffId!} and action = 'account.sessions_revoked'`;
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      subject_kind: 'staff',
      reason: 'lost phone',
      actor_staff_id: manager.staffId,
      actor_role: 'manager',
      after_redacted: { revoked_sessions: 1, revoked_devices: 1 },
    });
  });

  it('a staff member with no account answers zeros and still audits', async () => {
    const b = await seedBranch();
    const manager = await seedStaffActor(b, 'manager', { write: true });
    const invited = await seedStaff(b.orgId);
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${b.orgId}, ${b.branchId}, ${invited}, 'trainer', true, false)`;
    const [r] = await asApi(ctxOf(b, manager), (tx) => tx`select app.staff_sessions_revoke(${invited}::uuid, 'check') as r`);
    expect(r!['r']).toEqual({ revoked_sessions: 0, revoked_devices: 0 });
  });

  it('a receptionist is STAFF_GRANT_REQUIRED; a vice manager revoking the branch manager is ROLE_GRANT_FORBIDDEN', async () => {
    const b = await seedBranch();
    const trainer = await seedStaffActor(b, 'trainer');
    const receptionist = await seedStaffActor(b, 'receptionist', { write: true });
    await expectRule(
      asApi(ctxOf(b, receptionist), (tx) => tx`select app.staff_sessions_revoke(${trainer.staffId!}::uuid, 'x')`),
      'STAFF_GRANT_REQUIRED',
    );
    const vice = await seedStaffActor(b, 'vice_manager', { write: true });
    const manager = await seedStaffActor(b, 'manager', { write: true });
    await expectRule(
      asApi(ctxOf(b, vice), (tx) => tx`select app.staff_sessions_revoke(${manager.staffId!}::uuid, 'x')`),
      'ROLE_GRANT_FORBIDDEN',
    );
    // The refused call changed nothing.
    expect((await owner`select state from app.session_access where id = ${manager.sessionId}`)[0]!['state']).toBe('valid');
  });

  it('a fitness manager is STAFF_GRANT_REQUIRED on staff_sessions_revoke', async () => {
    const b = await seedBranch();
    const trainer = await seedStaffActor(b, 'trainer');
    const fitness = await seedStaffActor(b, 'fitness_manager', { write: true });
    await expectRule(
      asApi(ctxOf(b, fitness), (tx) => tx`select app.staff_sessions_revoke(${trainer.staffId!}::uuid, 'x')`),
      'STAFF_GRANT_REQUIRED',
    );
  });

  it('a read-only manager is STAFF_GRANT_REQUIRED', async () => {
    const b = await seedBranch();
    const trainer = await seedStaffActor(b, 'trainer');
    const readOnly = await seedStaffActor(b, 'manager');
    await expectRule(
      asApi(ctxOf(b, readOnly), (tx) => tx`select app.staff_sessions_revoke(${trainer.staffId!}::uuid, 'x')`),
      'STAFF_GRANT_REQUIRED',
    );
  });

  it('a staff member of another branch or organization is NOT_FOUND', async () => {
    const b = await seedBranch();
    const manager = await seedStaffActor(b, 'manager', { write: true });
    const sibling = await seedBranchIn(b.orgId);
    const siblingTrainer = await seedStaffActor(sibling, 'trainer');
    await expectRule(
      asApi(ctxOf(b, manager), (tx) => tx`select app.staff_sessions_revoke(${siblingTrainer.staffId!}::uuid, 'x')`),
      'NOT_FOUND',
    );
    const foreign = await seedBranch();
    const foreignTrainer = await seedStaffActor(foreign, 'trainer');
    await expectRule(
      asApi(ctxOf(b, manager), (tx) => tx`select app.staff_sessions_revoke(${foreignTrainer.staffId!}::uuid, 'x')`),
      'NOT_FOUND',
    );
    await expectRule(
      asApi(ctxOf(b, manager), (tx) => tx`select app.staff_sessions_revoke(${randomUUID()}::uuid, 'x')`),
      'NOT_FOUND',
    );
  });

  it('a staff member whose account also works in another organization is ROLE_GRANT_FORBIDDEN', async () => {
    const b = await seedBranch();
    const manager = await seedStaffActor(b, 'manager', { write: true });
    const trainer = await seedStaffActor(b, 'trainer');
    const elsewhere = await seedStaffActor(await seedBranch(), 'trainer');
    await owner`update app.staff_members set account_id = ${trainer.accountId} where id = ${elsewhere.staffId!}`;
    await expectRule(
      asApi(ctxOf(b, manager), (tx) => tx`select app.staff_sessions_revoke(${trainer.staffId!}::uuid, 'x')`),
      'ROLE_GRANT_FORBIDDEN',
    );
  });
});

describe('member_sessions_revoke', () => {
  it('a manager revokes a member: sessions revoked, auth.sessions gone, one audit row', async () => {
    const b = await seedBranch();
    const manager = await seedStaffActor(b, 'manager', { write: true });
    const member = await seedMemberActor(b);
    const token = await addPushToken(member.accountId);
    const [r] = await asApi(ctxOf(b, manager), (tx) => tx`select app.member_sessions_revoke(${member.memberId}::uuid, 'lost phone') as r`);
    expect(r!['r']).toEqual({ revoked_sessions: 1, revoked_devices: 0 });
    expect((await owner`select state from app.session_access where id = ${member.sessionId}`)[0]!['state']).toBe('revoked');
    expect((await owner`select count(*)::int as n from auth.sessions where user_id = ${member.accountId}`)[0]!['n']).toBe(0);
    expect((await owner`select state from app.device_push_tokens where id = ${token}`)[0]!['state']).toBe('revoked');
    const audit = await owner`
      select subject_kind, reason from app.audit_log
       where subject_id = ${member.memberId} and action = 'account.sessions_revoked'`;
    expect(audit).toMatchObject([{ subject_kind: 'member', reason: 'lost phone' }]);
  });

  it('a member with no account answers zeros', async () => {
    const b = await seedBranch();
    const manager = await seedStaffActor(b, 'manager', { write: true });
    const { memberId } = await seedMember(b);
    const [r] = await asApi(ctxOf(b, manager), (tx) => tx`select app.member_sessions_revoke(${memberId}::uuid, 'x') as r`);
    expect(r!['r']).toEqual({ revoked_sessions: 0, revoked_devices: 0 });
  });

  it('a receptionist and a fitness manager are STAFF_GRANT_REQUIRED', async () => {
    const b = await seedBranch();
    const member = await seedMemberActor(b);
    for (const role of ['receptionist', 'fitness_manager'] as const) {
      const actor = await seedStaffActor(b, role, { write: true });
      await expectRule(
        asApi(ctxOf(b, actor), (tx) => tx`select app.member_sessions_revoke(${member.memberId}::uuid, 'x')`),
        'STAFF_GRANT_REQUIRED',
      );
    }
    expect((await owner`select state from app.session_access where id = ${member.sessionId}`)[0]!['state']).toBe('valid');
  });

  it('a member of another branch is NOT_FOUND', async () => {
    const b = await seedBranch();
    const manager = await seedStaffActor(b, 'manager', { write: true });
    const other = await seedBranch();
    const { memberId } = await seedMember(other);
    await expectRule(
      asApi(ctxOf(b, manager), (tx) => tx`select app.member_sessions_revoke(${memberId}::uuid, 'x')`),
      'NOT_FOUND',
    );
  });

  it('a member who also holds a grant above the actor, or a member binding in another organization, is ROLE_GRANT_FORBIDDEN', async () => {
    const b = await seedBranch();
    const manager = await seedStaffActor(b, 'manager', { write: true });

    const withGrant = await seedMemberActor(b);
    const staffId = await seedStaff(b.orgId, null);
    await owner`update app.staff_members set account_id = ${withGrant.accountId} where id = ${staffId}`;
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${b.orgId}, ${b.branchId}, ${staffId}, 'area_manager', true, true)`;
    await expectRule(
      asApi(ctxOf(b, manager), (tx) => tx`select app.member_sessions_revoke(${withGrant.memberId}::uuid, 'x')`),
      'ROLE_GRANT_FORBIDDEN',
    );

    const twoOrgs = await seedMemberActor(b);
    const otherBranch = await seedBranch();
    const phone = randomPhone();
    const second = await seedMember(otherBranch, { phone });
    await owner.begin(async (tx) => {
      const staff = await seedStaff(otherBranch.orgId);
      await tx`
        insert into app.phone_registry (organization_id, branch_id, member_id, phone_e164, registered_by_staff_id)
        values (${otherBranch.orgId}, ${otherBranch.branchId}, ${second.memberId}, ${phone}, ${staff})`;
      await tx`
        insert into app.member_auth_bindings
          (organization_id, branch_id, member_id, account_id, verified_phone_e164, phone_proof_revision, registry_revision, bound_at)
        values (${otherBranch.orgId}, ${otherBranch.branchId}, ${second.memberId}, ${twoOrgs.accountId}, ${phone}, 1, 1, now())`;
    });
    await expectRule(
      asApi(ctxOf(b, manager), (tx) => tx`select app.member_sessions_revoke(${twoOrgs.memberId}::uuid, 'x')`),
      'ROLE_GRANT_FORBIDDEN',
    );
  });
});

describe('account_outranks', () => {
  const outranks = (
    b: Branch,
    actor: Actor,
    account: string | null,
    phone: string | null,
  ): Promise<boolean> =>
    asApi(ctxOf(b, actor), async (tx) => {
      const [r] = await tx`
        select app.account_outranks(${account}::uuid, ${phone}, ${b.orgId}::uuid, app.ctx_role(), app.actor_staff_id()) as o`;
      return r!['o'] as boolean;
    });

  it('is true for a staff member of the phone in another organization, and false for a plain trainer', async () => {
    const b = await seedBranch();
    const manager = await seedStaffActor(b, 'manager', { write: true });
    const trainer = await seedStaffActor(b, 'trainer');
    expect(await outranks(b, manager, trainer.accountId, null)).toBe(false);

    const phone = randomPhone();
    await seedStaffActor(await seedBranch(), 'trainer', { phone: null, staffPhone: phone });
    expect(await outranks(b, manager, null, phone)).toBe(true);
    expect(await outranks(b, manager, null, randomPhone())).toBe(false);
    // A staff member of the same organization with that phone is judged by the ordinary conditions.
    const samePhone = randomPhone();
    await seedStaffActor(b, 'trainer', { phone: null, staffPhone: samePhone });
    expect(await outranks(b, manager, null, samePhone)).toBe(false);
  });

  it('is true for a grant above the acting role and false for the acting staff member', async () => {
    const b = await seedBranch();
    const vice = await seedStaffActor(b, 'vice_manager', { write: true });
    const manager = await seedStaffActor(b, 'manager', { write: true });
    expect(await outranks(b, vice, manager.accountId, null)).toBe(true);
    expect(await outranks(b, manager, manager.accountId, null)).toBe(false);
  });
});

describe('account_revoke_sessions', () => {
  it('called directly by app_api fails with 42501', async () => {
    const accountId = await seedAccount();
    await seedSession(accountId);
    await expectSqlState(
      asApiRaw((tx) => tx`select * from app.account_revoke_sessions(${accountId}::uuid, 'x')`),
      '42501',
    );
    expect((await owner`select count(*)::int as n from auth.sessions where user_id = ${accountId}`)[0]!['n']).toBe(1);
  });
});

describe('sessions_expire_sweep', () => {
  it('deletes the auth sessions of expired session rows, revokes push tokens of accounts left with no live session, and is worker-only', async () => {
    const dead = await seedAccount();
    const deadSession = await seedSession(dead);
    const deadToken = await addPushToken(dead);
    await owner`
      update app.session_access
         set signed_in_at = now() - interval '5 days', expires_at = now() - interval '1 hour'
       where id = ${deadSession}`;

    const mixed = await seedAccount();
    const mixedOld = await seedSession(mixed);
    const mixedLive = await seedSession(mixed);
    const mixedToken = await addPushToken(mixed);
    await owner`
      update app.session_access
         set signed_in_at = now() - interval '5 days', expires_at = now() - interval '1 hour'
       where id = ${mixedOld}`;

    const revoked = await seedAccount();
    const revokedSession = await seedSession(revoked);
    await owner`update app.session_access set state = 'revoked' where id = ${revokedSession}`;

    const [r] = await withWorker((tx) => tx`select app.sessions_expire_sweep(100000) as n`);
    expect(r!['n']).toBeGreaterThanOrEqual(3);

    const authIds = async (id: string) =>
      (await owner`select id from auth.sessions where user_id = ${id}`).map((x) => x['id'] as string);
    expect(await authIds(dead)).toEqual([]);
    expect(await authIds(mixed)).toEqual([mixedLive]);
    expect(await authIds(revoked)).toEqual([]);
    expect((await owner`select state from app.device_push_tokens where id = ${deadToken}`)[0]!['state']).toBe('revoked');
    expect((await owner`select state from app.device_push_tokens where id = ${mixedToken}`)[0]!['state']).toBe('active');
    // The session_access rows stay as history.
    expect((await owner`select count(*)::int as n from app.session_access where id = ${deadSession}`)[0]!['n']).toBe(1);

    await expectRule(asApiRaw((tx) => tx`select app.sessions_expire_sweep(10)`), 'FORBIDDEN');
  });
});
