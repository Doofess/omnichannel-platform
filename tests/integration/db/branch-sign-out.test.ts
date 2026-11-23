import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { asApi, asApiRaw, expectSqlState, owner, withWorker, type ApiContext } from './support/db.js';
import {
  deskDigest,
  deskReference,
  randomPhone,
  registerPhone,
  seedAccount,
  seedAuthSession,
  seedAuthUser,
  seedBranch,
  seedBranchIn,
  seedMember,
  seedMemberActor,
  seedStaff,
  seedStaffActor,
  type Actor,
  type Branch,
} from './support/fixtures.js';

// S03 part 1, Task 1: a manager's sign-out ends a person's login to one branch when the person has another usable
// branch. A marker row per (account, branch) records when; each session and Windows device carries the time its last
// WhatsApp code (or reception approval) was proved, and a branch is signed out for a session whose proof is not newer
// than the marker. The races (a sign-in against the revoke) are in desktop-pins.test.ts, beside the lock-order tests.

const sha = (s: string): Buffer => createHash('sha256').update(s).digest();
const token = (): Buffer => sha(randomBytes(32).toString('base64url'));

const ctxOf = (b: Branch, actor: Actor): ApiContext => ({ orgId: b.orgId, branchId: b.branchId, actor });

/** Does the session of `actor` hold `role` at branch `b` (app.actor_has_role, the check every branch request passes)? */
const hasRole = (b: Branch, actor: Actor, role: string = 'trainer'): Promise<boolean> =>
  asApi(ctxOf(b, actor), async (tx) => (await tx`select app.actor_has_role(${role}) as ok`)[0]!['ok'] as boolean);

const memberIdAt = (b: Branch, actor: Actor): Promise<string | null> =>
  asApi(ctxOf(b, actor), async (tx) => (await tx`select app.actor_member_id() as m`)[0]!['m'] as string | null);

const revokeStaff = (b: Branch, manager: Actor, staffId: string) =>
  asApi(
    ctxOf(b, manager),
    async (tx) => (await tx`select app.staff_sessions_revoke(${staffId}::uuid, 'test') as r`)[0]!['r'] as Record<string, number>,
  );

const revokeMember = (b: Branch, manager: Actor, memberId: string) =>
  asApi(
    ctxOf(b, manager),
    async (tx) => (await tx`select app.member_sessions_revoke(${memberId}::uuid, 'test') as r`)[0]!['r'] as Record<string, number>,
  );

/** A session registered through the function every sign-in calls, after the Auth session exists. */
async function register(accountId: string, proof: 'code' | 'desktop_code' | 'desk' | 'pin'): Promise<string> {
  const id = await seedAuthSession(accountId);
  await asApiRaw((tx) => tx`select app.session_register_for(${accountId}::uuid, ${id}::uuid, ${proof})`);
  return id;
}

const markers = (accountId: string) =>
  owner`select branch_id, organization_id, signed_out_at, signed_out_by_staff_id
          from app.account_branch_signouts where account_id = ${accountId} order by branch_id`;

const sessionRow = async (id: string) =>
  (await owner`select state, code_proved_at, desk_branch_id, proof from app.session_access where id = ${id}`)[0]!;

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

async function grantIn(b: Branch, staffId: string, role: string = 'trainer'): Promise<void> {
  await owner`
    insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
    values (${b.orgId}, ${b.branchId}, ${staffId}, ${role}, true, false)`;
}

/** Organization with branches A and B, a manager in each, and a trainer with a live grant in both. */
async function world() {
  const a = await seedBranch();
  const b = await seedBranchIn(a.orgId);
  const managerA = await seedStaffActor(a, 'manager', { write: true });
  const managerB = await seedStaffActor(b, 'manager', { write: true });
  const person = await seedStaffActor(a, 'trainer');
  await grantIn(b, person.staffId!);
  return { a, b, managerA, managerB, person };
}

const as = (actor: Actor, sessionId: string): Actor => ({ ...actor, sessionId });

// The PIN pieces (the same calls as desktop-pins.test.ts).
const pinSet = (a: Actor) =>
  owner.begin(async (tx) => {
    await tx`SET LOCAL ROLE app_api`;
    await tx`select set_config('app.account_id', ${a.accountId}, true)`;
    await tx`select set_config('app.session_id', ${a.sessionId}, true)`;
    await tx`select set_config('app.acting_role', 'account', true)`;
    await tx`select app.desktop_pin_set(${randomBytes(32)}, ${randomBytes(16)})`;
  });

const issueFor = (a: Actor, install: string, digest: Buffer) =>
  asApiRaw(
    (tx) => tx`select app.desktop_device_issue_for(${a.accountId}::uuid, ${a.sessionId}::uuid, ${install}::uuid, ${digest},
                                                   ${'90 days'}::interval)`,
  );

const pinComplete = (deviceDigest: Buffer, session: string) =>
  asApiRaw(
    (tx) => tx`select * from app.desktop_pin_complete(${deviceDigest}, ${token()}, ${session}::uuid, ${'90 days'}::interval)`,
  );

const deviceRow = async (accountId: string) =>
  (await owner`select code_proved_at, desk_branch_id, revoked_at from app.desktop_devices
                where account_id = ${accountId} and revoked_at is null order by created_at desc limit 1`)[0]!;

describe('the revoke: marker or account-wide', () => {
  it('a person with one branch: the revoke is account-wide as before', async () => {
    const a = await seedBranch();
    const manager = await seedStaffActor(a, 'manager', { write: true });
    const person = await seedStaffActor(a, 'trainer');
    const device = await addDevice(person.accountId);
    const pushToken = await addPushToken(person.accountId);
    const [before] = await owner`select security_epoch::int as e from app.app_accounts where id = ${person.accountId}`;

    const r = await revokeStaff(a, manager, person.staffId!);
    expect(r).toEqual({ revoked_sessions: 1, revoked_devices: 1 });

    const [after] = await owner`select security_epoch::int as e from app.app_accounts where id = ${person.accountId}`;
    expect(after!['e']).toBe((before!['e'] as number) + 1);
    expect((await sessionRow(person.sessionId))['state']).toBe('revoked');
    expect((await owner`select revoked_at is not null as at from app.desktop_devices where id = ${device}`)[0]!['at']).toBe(true);
    expect((await owner`select state from app.device_push_tokens where id = ${pushToken}`)[0]!['state']).toBe('revoked');
    expect(await markers(person.accountId)).toHaveLength(0);
    const audit = await owner`
      select after_redacted from app.audit_log where subject_id = ${person.staffId!} and action = 'account.sessions_revoked'`;
    expect(audit).toHaveLength(1);
    expect(audit[0]!['after_redacted']).toEqual({ revoked_sessions: 1, revoked_devices: 1, scope: 'account' });
  });

  it('a person with two branches: the revoke marks the branch and keeps the session', async () => {
    const { a, b, managerA, person } = await world();
    const device = await addDevice(person.accountId);
    const pushToken = await addPushToken(person.accountId);
    const [epoch] = await owner`select security_epoch::int as e from app.app_accounts where id = ${person.accountId}`;
    expect(await hasRole(a, person)).toBe(true);
    expect(await hasRole(b, person)).toBe(true);

    const r = await revokeStaff(a, managerA, person.staffId!);
    expect(r).toEqual({ revoked_sessions: 1, revoked_devices: 0 });

    const rows = await markers(person.accountId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ branch_id: a.branchId, organization_id: a.orgId, signed_out_by_staff_id: managerA.staffId });
    expect((await sessionRow(person.sessionId))['state']).toBe('valid');
    expect(await hasRole(a, person)).toBe(false);
    expect(await hasRole(b, person)).toBe(true);
    expect(
      (await owner`select revoked_at from app.desktop_devices where id = ${device}`)[0]!['revoked_at'],
    ).toBeNull();
    expect((await owner`select state from app.device_push_tokens where id = ${pushToken}`)[0]!['state']).toBe('active');
    expect((await owner`select security_epoch::int as e from app.app_accounts where id = ${person.accountId}`)[0]!['e']).toBe(
      epoch!['e'],
    );
    expect((await owner`select count(*)::int as n from auth.sessions where user_id = ${person.accountId}`)[0]!['n']).toBe(1);
    const audit = await owner`
      select after_redacted from app.audit_log where subject_id = ${person.staffId!} and action = 'account.sessions_revoked'`;
    expect(audit).toHaveLength(1);
    expect(audit[0]!['after_redacted']).toEqual({ revoked_sessions: 1, revoked_devices: 0, scope: 'branch' });
  });

  it('a second revoke moves the marker forward', async () => {
    const { a, managerA, person } = await world();
    await revokeStaff(a, managerA, person.staffId!);
    const [first] = await markers(person.accountId);
    await revokeStaff(a, managerA, person.staffId!);
    const rows = await markers(person.accountId);
    expect(rows).toHaveLength(1);
    expect((rows[0]!['signed_out_at'] as Date).getTime()).toBeGreaterThan((first!['signed_out_at'] as Date).getTime());
  });

  it('a sign-out at the other branch while the first is still closed is account-wide: no branch is left to use', async () => {
    const { a, b, managerA, managerB, person } = await world();
    const device = await addDevice(person.accountId);
    const pushToken = await addPushToken(person.accountId);
    expect(await revokeStaff(a, managerA, person.staffId!)).toEqual({ revoked_sessions: 1, revoked_devices: 0 });

    // No new code since: branch A is closed for every session, so B was the last usable branch.
    expect(await revokeStaff(b, managerB, person.staffId!)).toEqual({ revoked_sessions: 1, revoked_devices: 1 });
    expect((await sessionRow(person.sessionId))['state']).toBe('revoked');
    expect((await owner`select revoked_at is not null as at from app.desktop_devices where id = ${device}`)[0]!['at']).toBe(true);
    expect((await owner`select state from app.device_push_tokens where id = ${pushToken}`)[0]!['state']).toBe('revoked');
    // The account-wide revoke writes no marker; the first one stays.
    const rows = await markers(person.accountId);
    expect(rows.map((m) => m['branch_id'])).toEqual([a.branchId]);
    const audit = await owner`
      select after_redacted->>'scope' as scope from app.audit_log
       where subject_id = ${person.staffId!} and action = 'account.sessions_revoked' order by created_at`;
    expect(audit.map((r) => r['scope'])).toEqual(['branch', 'account']);
  });

  it('another branch that refuses the person for their staff phone does not count: the revoke is account-wide', async () => {
    const { a, b, managerA, person } = await world();
    // The staff number was changed and the account still carries the old verified one: every branch refuses the role.
    const moved = `+97250${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;
    await owner`update app.staff_members set phone_e164 = ${moved} where id = ${person.staffId!}`;
    expect(await hasRole(b, person)).toBe(false);

    expect(await revokeStaff(a, managerA, person.staffId!)).toEqual({ revoked_sessions: 1, revoked_devices: 0 });
    expect((await sessionRow(person.sessionId))['state']).toBe('revoked');
    expect(await markers(person.accountId)).toHaveLength(0);
  });

  it('after a new code the first branch is usable again, so a sign-out at the other branch is a marker', async () => {
    const { a, b, managerA, managerB, person } = await world();
    await revokeStaff(a, managerA, person.staffId!);
    const fresh = await register(person.accountId, 'code');
    expect(await revokeStaff(b, managerB, person.staffId!)).toEqual({ revoked_sessions: 2, revoked_devices: 0 });
    expect((await sessionRow(fresh))['state']).toBe('valid');
    expect(await markers(person.accountId)).toHaveLength(2);
    expect(await hasRole(a, as(person, fresh))).toBe(true);
    expect(await hasRole(b, as(person, fresh))).toBe(false);
  });

  it('a member who is staff elsewhere: member_sessions_revoke marks the branch', async () => {
    const a = await seedBranch();
    const b = await seedBranchIn(a.orgId);
    const managerA = await seedStaffActor(a, 'manager', { write: true });
    // A trainer of B whose account is also the bound account of a client card in A.
    const person = await seedStaffActor(b, 'trainer');
    const { memberId } = await seedMember(a, { phone: person.phone! });
    await registerPhone(a, memberId);
    await owner`
      insert into app.member_auth_bindings
        (organization_id, branch_id, member_id, account_id, verified_phone_e164, phone_proof_revision, registry_revision, bound_at)
      values (${a.orgId}, ${a.branchId}, ${memberId}, ${person.accountId}, ${person.phone!}, 1, 1, now())`;
    const asMember: Actor = { accountId: person.accountId, sessionId: person.sessionId, role: 'member', memberId };
    expect(await memberIdAt(a, asMember)).toBe(memberId);

    const r = await revokeMember(a, managerA, memberId);
    expect(r).toEqual({ revoked_sessions: 1, revoked_devices: 0 });
    expect(await markers(person.accountId)).toHaveLength(1);
    expect(await memberIdAt(a, asMember)).toBeNull();
    expect(await hasRole(b, person)).toBe(true);
    expect((await sessionRow(person.sessionId))['state']).toBe('valid');
  });

  it('a hidden card elsewhere does not count as another branch', async () => {
    const a = await seedBranch();
    const b = await seedBranchIn(a.orgId);
    const managerA = await seedStaffActor(a, 'manager', { write: true });
    const member = await seedMemberActor(a);
    const phone = randomPhone();
    const hidden = await seedMember(b, { phone });
    const staff = await seedStaff(b.orgId);
    await registerPhone(b, hidden.memberId, phone);
    await owner`
      insert into app.member_auth_bindings
        (organization_id, branch_id, member_id, account_id, verified_phone_e164, phone_proof_revision, registry_revision, bound_at)
      values (${b.orgId}, ${b.branchId}, ${hidden.memberId}, ${member.accountId}, ${phone}, 1, 1, now())`;
    await owner`
      update app.member_records set hidden_at = now(), hidden_staff_id = ${staff}, active = false, activity_changed_at = now()
       where id = ${hidden.memberId}`;

    const r = await revokeMember(a, managerA, member.memberId!);
    expect(r).toEqual({ revoked_sessions: 1, revoked_devices: 0 });
    expect(await markers(member.accountId)).toHaveLength(0);
    expect((await sessionRow(member.sessionId))['state']).toBe('revoked');
  });

  it('a branch whose access is off does not count as another branch', async () => {
    const { a, b, managerA, person } = await world();
    await owner`
      insert into app.staff_branch_access_off (organization_id, branch_id, staff_id)
      values (${b.orgId}, ${b.branchId}, ${person.staffId!})`;
    const r = await revokeStaff(a, managerA, person.staffId!);
    expect(r).toEqual({ revoked_sessions: 1, revoked_devices: 0 });
    expect(await markers(person.accountId)).toHaveLength(0);
    expect((await sessionRow(person.sessionId))['state']).toBe('revoked');
    const audit = await owner`
      select after_redacted from app.audit_log where subject_id = ${person.staffId!} and action = 'account.sessions_revoked'`;
    expect((audit[0]!['after_redacted'] as Record<string, unknown>)['scope']).toBe('account');
  });
});

describe('the check: which sessions are signed out of the marked branch', () => {
  it('a new code session after the sign-out gets in', async () => {
    const { a, b, managerA, person } = await world();
    await revokeStaff(a, managerA, person.staffId!);
    for (const proof of ['code', 'desktop_code'] as const) {
      const s = await register(person.accountId, proof);
      expect(await hasRole(a, as(person, s))).toBe(true);
      expect(await hasRole(b, as(person, s))).toBe(true);
    }
    // the old session is still signed out
    expect(await hasRole(a, person)).toBe(false);
  });

  it('a session registered with proof pin carries no code time and is signed out at the marked branch', async () => {
    const { a, b, managerA, person } = await world();
    await revokeStaff(a, managerA, person.staffId!);
    const s = await register(person.accountId, 'pin');
    expect((await sessionRow(s))['code_proved_at']).toBeNull();
    expect(await hasRole(a, as(person, s))).toBe(false);
    expect(await hasRole(b, as(person, s))).toBe(true);
  });

  it('session_register_for stamps code, desktop_code and desk with the clock, and pin with nothing', async () => {
    const { person } = await world();
    for (const proof of ['code', 'desktop_code', 'desk'] as const) {
      const s = await register(person.accountId, proof);
      const row = await sessionRow(s);
      expect(row['code_proved_at']).not.toBeNull();
      expect(row['desk_branch_id']).toBeNull();
    }
    expect((await sessionRow(await register(person.accountId, 'pin')))['code_proved_at']).toBeNull();
  });

  it('a PIN session after the sign-out is still signed out', async () => {
    const { a, b, managerA, person } = await world();
    const s1 = await register(person.accountId, 'code');
    const first = as(person, s1);
    await pinSet(first);
    const device = token();
    await issueFor(first, randomUUID(), device);
    expect((await deviceRow(person.accountId))['code_proved_at']).toEqual((await sessionRow(s1))['code_proved_at']);

    await revokeStaff(a, managerA, person.staffId!);
    const s2 = await seedAuthSession(person.accountId);
    await pinComplete(device, s2);
    expect((await sessionRow(s2))['proof']).toBe('pin');
    expect(await hasRole(a, as(person, s2))).toBe(false);
    expect(await hasRole(b, as(person, s2))).toBe(true);
  });

  it('a PIN session that was in before the sign-out is signed out by it', async () => {
    const { a, b, managerA, person } = await world();
    const s1 = await register(person.accountId, 'code');
    await pinSet(as(person, s1));
    const device = token();
    await issueFor(as(person, s1), randomUUID(), device);
    const s2 = await seedAuthSession(person.accountId);
    await pinComplete(device, s2);
    expect(await hasRole(a, as(person, s2))).toBe(true);
    await revokeStaff(a, managerA, person.staffId!);
    expect(await hasRole(a, as(person, s2))).toBe(false);
    expect(await hasRole(b, as(person, s2))).toBe(true);
  });

  it('a quick code on the PC reopens the branch for later PIN sessions', async () => {
    const { a, b, managerA, person } = await world();
    const s1 = await register(person.accountId, 'code');
    await pinSet(as(person, s1));
    const device = token();
    await issueFor(as(person, s1), randomUUID(), device);
    await revokeStaff(a, managerA, person.staffId!);

    const challenge = randomUUID();
    await asApiRaw(
      (tx) => tx`select * from app.desktop_quick_start(${device}, ${sha('c')}, ${'5 minutes'}::interval, ${'0 seconds'}::interval,
                                                       5, 10, ${challenge}::uuid)`,
    );
    await asApiRaw((tx) => tx`select * from app.desktop_quick_attempt(${challenge}::uuid, ${device}, 10)`);
    const next = token();
    await asApiRaw(
      (tx) => tx`select * from app.desktop_quick_complete(${challenge}::uuid, ${device}, ${next}, ${'90 days'}::interval)`,
    );
    const dev = await deviceRow(person.accountId);
    expect(dev['code_proved_at']).not.toBeNull();
    expect(dev['desk_branch_id']).toBeNull();

    const s2 = await seedAuthSession(person.accountId);
    await pinComplete(next, s2);
    expect(await hasRole(a, as(person, s2))).toBe(true);
    expect(await hasRole(b, as(person, s2))).toBe(true);
  });

  it('a new device copies its session\'s proof', async () => {
    const { a, managerA, person } = await world();
    const s1 = await register(person.accountId, 'code');
    await pinSet(as(person, s1));
    await revokeStaff(a, managerA, person.staffId!);

    const s3 = await register(person.accountId, 'code');
    const device = token();
    await issueFor(as(person, s3), randomUUID(), device);
    const dev = await deviceRow(person.accountId);
    expect(dev['code_proved_at']).toEqual((await sessionRow(s3))['code_proved_at']);

    const s4 = await seedAuthSession(person.accountId);
    await pinComplete(device, s4);
    expect(await hasRole(a, as(person, s4))).toBe(true);
  });

  it('a device issued from a desk session carries its branch', async () => {
    const { a, person } = await world();
    const s = await register(person.accountId, 'desk');
    await owner`update app.session_access set desk_branch_id = ${a.branchId} where id = ${s}`;
    const device = token();
    await issueFor(as(person, s), randomUUID(), device);
    expect(await deviceRow(person.accountId)).toMatchObject({ desk_branch_id: a.branchId });
  });

  it('a reception approval reopens only its own branch', async () => {
    const { a, b, person } = await world();
    // The person has a live grant in both branches and both are signed out (markers written by the owner).
    await owner`
      insert into app.account_branch_signouts (account_id, organization_id, branch_id, signed_out_at)
      values (${person.accountId}, ${a.orgId}, ${a.branchId}, clock_timestamp()),
             (${person.accountId}, ${b.orgId}, ${b.branchId}, clock_timestamp())`;
    const desk = await register(person.accountId, 'desk');
    await owner`update app.session_access set desk_branch_id = ${a.branchId} where id = ${desk}`;
    const code = await register(person.accountId, 'code');

    expect(await hasRole(a, as(person, desk))).toBe(true);
    expect(await hasRole(b, as(person, desk))).toBe(false);
    expect(await hasRole(a, as(person, code))).toBe(true);
    expect(await hasRole(b, as(person, code))).toBe(true);
  });

  it('an unstamped session is signed out only at the marked branch, also when app.register_session wrote it', async () => {
    const { a, b, managerA, person } = await world();
    await revokeStaff(a, managerA, person.staffId!);
    // person.sessionId was seeded with no proof time
    expect((await sessionRow(person.sessionId))['code_proved_at']).toBeNull();
    expect(await hasRole(a, person)).toBe(false);
    expect(await hasRole(b, person)).toBe(true);

    // the legacy registration (a session Auth holds that has no row yet) writes no proof time either
    const authOnly = await seedAuthSession(person.accountId);
    await asApi({ orgId: '', branchId: '', actor: { accountId: person.accountId, sessionId: authOnly, role: 'account' } }, (tx) =>
      tx`select app.register_session(${authOnly}::uuid)`,
    );
    expect((await sessionRow(authOnly))['code_proved_at']).toBeNull();
    expect(await hasRole(a, as(person, authOnly))).toBe(false);
    expect(await hasRole(b, as(person, authOnly))).toBe(true);
  });

  it('a session of any proof works at a branch with no marker', async () => {
    const { a, b, person } = await world();
    const s = await register(person.accountId, 'pin');
    expect(await hasRole(a, as(person, s))).toBe(true);
    expect(await hasRole(b, as(person, s))).toBe(true);
  });
});

describe('desk_sign_in_complete', () => {
  // A reception approval of a member's sign-in at branch b, bound to a new account and not yet claimed.
  const approvedDeskSignIn = async () => {
    const b = await seedBranch();
    const staff = await seedStaffActor(b, 'receptionist', { write: true });
    const phone = randomPhone();
    const { memberId } = await seedMember(b, { phone });
    await registerPhone(b, memberId);

    const digest = createHash('sha256').update(randomBytes(32)).digest();
    const { reference, digest: referenceDigest } = deskReference();
    await asApiRaw(
      (tx) => tx`select * from app.desk_sign_in_open(
        ${b.branchId}::uuid, ${phone}, ${randomUUID()}::uuid, 'android', ${digest}, ${referenceDigest})`,
    );
    const [req] = await owner`select id from app.desk_verification_requests where pickup_digest = ${digest}`;
    const operation = randomUUID();
    await asApi(ctxOf(b, staff), (tx) =>
      tx`select app.desk_sign_in_reference_check(${req!['id'] as string}::uuid, ${deskDigest(reference)}, ${operation}::uuid)`,
    ).catch(() => undefined);
    await asApi(ctxOf(b, staff), (tx) =>
      tx`select app.desk_sign_in_approve(${req!['id'] as string}::uuid, ${deskDigest(reference)}, ${memberId}::uuid,
                                         ${null}::uuid, ${operation}::uuid)`,
    );
    const account = await seedAuthUser();
    await asApiRaw((tx) => tx`select * from app.desk_sign_in_bind(${digest}, ${account}::uuid)`);
    return { b, digest, account, requestId: req!['id'] as string };
  };
  const claim = async (digest: Buffer, account: string) => {
    const session = await seedAuthSession(account);
    await asApiRaw((tx) => tx`select app.desk_sign_in_complete(${digest}, ${account}::uuid, ${session}::uuid)`);
    return session;
  };
  const signedOut = async (session: string, branchId: string) => {
    const [r] = await owner`select app.session_branch_signed_out(${session}::uuid, ${branchId}::uuid) as out`;
    return r!['out'] as boolean;
  };

  it('records the request\'s branch and the approval time on the session it registers', async () => {
    const { b, digest, account, requestId } = await approvedDeskSignIn();
    const session = await claim(digest, account);

    const row = await sessionRow(session);
    expect(row['proof']).toBe('desk');
    expect(row['desk_branch_id']).toBe(b.branchId);
    // The proof is the approval at the desk, not the later claim on the device.
    const [req] = await owner`select decided_at from app.desk_verification_requests where id = ${requestId}`;
    expect(row['code_proved_at']).toEqual(req!['decided_at']);
  });

  it('an approval given before the sign-out does not reopen the branch when it is claimed after it', async () => {
    const { b, digest, account } = await approvedDeskSignIn();
    await owner`insert into app.account_branch_signouts (account_id, organization_id, branch_id, signed_out_at)
                values (${account}, ${b.orgId}, ${b.branchId}, clock_timestamp())`;
    const session = await claim(digest, account);

    expect(await signedOut(session, b.branchId)).toBe(true);
  });

  it('an approval given after the sign-out reopens the branch', async () => {
    const { b, digest, account } = await approvedDeskSignIn();
    await owner`insert into app.account_branch_signouts (account_id, organization_id, branch_id, signed_out_at)
                values (${account}, ${b.orgId}, ${b.branchId}, clock_timestamp() - interval '1 hour')`;
    const session = await claim(digest, account);

    expect(await signedOut(session, b.branchId)).toBe(false);
  });
});

describe('me_branches, account_branch_signed_in and the marker table', () => {
  it('me_branches lists a signed-out branch with signed_out true and its names', async () => {
    const { a, b, managerA, person } = await world();
    await owner`update app.branches set name_en = 'Branch B' where id = ${b.branchId}`;
    await revokeStaff(a, managerA, person.staffId!);
    const entries = await asApi(
      { orgId: '', branchId: '', actor: { accountId: person.accountId, sessionId: person.sessionId, role: 'account' } },
      async (tx) => (await tx`select app.me_branches() as r`)[0]!['r'] as Array<Record<string, unknown>>,
    );
    expect(entries).toHaveLength(2);
    const at = (br: Branch) => entries.find((e) => e['branch_id'] === br.branchId)!;
    expect(at(a)).toMatchObject({ signed_out: true, branch_name_he: 'סניף בדיקה', staff_roles: ['trainer'] });
    expect(at(b)).toMatchObject({ signed_out: false, branch_name_he: 'סניף בדיקה שני', branch_name_en: 'Branch B' });
    // a null name is left out of the entry, as every null in this answer is
    expect(at(a)['branch_name_en']).toBeUndefined();
  });

  it('account_branch_signed_in follows the sessions', async () => {
    const { a, b, managerA, person } = await world();
    const signedIn = (br: Branch) =>
      withWorker(async (tx) => (await tx`select app.account_branch_signed_in(${person.accountId}::uuid, ${br.branchId}::uuid) as r`)[0]!['r'] as boolean);
    expect(await signedIn(a)).toBe(true);
    await revokeStaff(a, managerA, person.staffId!);
    expect(await signedIn(a)).toBe(false);
    expect(await signedIn(b)).toBe(true);
    const fresh = await register(person.accountId, 'code');
    expect(await signedIn(a)).toBe(true);
    // An expired session stays 'valid' until the sweep: it no longer counts, and the person's older session never proved a code.
    await owner`update app.session_access
                   set signed_in_at = pg_catalog.now() - interval '2 hours', expires_at = pg_catalog.now() - interval '1 minute'
                 where id = ${fresh}`;
    expect(await signedIn(a)).toBe(false);
    expect(await signedIn(b)).toBe(true);

    await expectSqlState(
      asApiRaw((tx) => tx`select app.account_branch_signed_in(${person.accountId}::uuid, ${a.branchId}::uuid)`),
      '42501',
    );
  });

  it('the marker table is closed to app_api', async () => {
    await expectSqlState(asApiRaw((tx) => tx`select * from app.account_branch_signouts`), '42501');
    await expectSqlState(
      asApiRaw((tx) => tx`delete from app.account_branch_signouts`),
      '42501',
    );
    // and the helpers behind it are not callable by app_api, except the actor check
    await expectSqlState(
      asApiRaw((tx) => tx`select app.session_branch_signed_out(${randomUUID()}::uuid, ${randomUUID()}::uuid)`),
      '42501',
    );
    await expectSqlState(
      asApiRaw((tx) => tx`select app.account_has_other_branch(${randomUUID()}::uuid, ${randomUUID()}::uuid)`),
      '42501',
    );
    const [r] = await asApiRaw((tx) => tx`select app.actor_branch_signed_out() as r`);
    expect(r!['r']).toBe(false);
  });

  it('the marker row needs a real account and a real branch of its organization', async () => {
    const { a, person } = await world();
    const other = await seedBranch();
    await expectSqlState(
      Promise.resolve(
        owner`insert into app.account_branch_signouts (account_id, organization_id, branch_id, signed_out_at)
              values (${person.accountId}, ${other.orgId}, ${a.branchId}, now())`,
      ),
      '23503',
    );
    await expectSqlState(
      Promise.resolve(
        owner`insert into app.account_branch_signouts (account_id, organization_id, branch_id, signed_out_at)
              values (${await seedAccount()}, ${a.orgId}, ${a.branchId}, now()), (${person.accountId}, ${a.orgId}, ${a.branchId}, now()),
                     (${person.accountId}, ${a.orgId}, ${a.branchId}, now())`,
      ),
      '23505',
    );
  });
});
