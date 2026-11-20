import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import { asApi, asApiRaw, expectRule, expectSqlState, owner, type ApiContext } from './support/db.js';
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
  seedSession,
  seedStaff,
  seedStaffActor,
  type Actor,
  type Branch,
} from './support/fixtures.js';

// Phone sign-in server plan, Task 4: desk sign-in. A person with no session asks a branch desk for a session; a
// receptionist or manager types the reference shown on the person's screen and approves; the person's next poll binds
// the account (existing or new), mints a session and claims the request once.

const digestOf = () => createHash('sha256').update(randomBytes(32)).digest();

const ctxOf = (b: Branch, actor: Actor): ApiContext => ({ orgId: b.orgId, branchId: b.branchId, actor });

type Opened = { expires_at: Date };

async function openRequest(
  b: Branch,
  phone: string,
  opts: { client?: 'android' | 'windows'; install?: string; digest?: Buffer } = {},
) {
  const digest = opts.digest ?? digestOf();
  const install = opts.install ?? randomUUID();
  const { reference, digest: referenceDigest } = deskReference();
  const [r] = await asApiRaw(
    (tx) => tx`select * from app.desk_sign_in_open(
      ${b.branchId}::uuid, ${phone}, ${install}::uuid, ${opts.client ?? 'android'}, ${digest}, ${referenceDigest})`,
  );
  const [row] = await owner`select id from app.desk_verification_requests where pickup_digest = ${digest}`;
  return { ...(r as unknown as Opened), reference, referenceDigest, digest, install, id: row?.['id'] as string };
}

/** An open `attach` request of the removed member flow, seeded through the owner connection (no function opens one now). */
async function seedAttachRequest(b: Branch, phone: string = randomPhone()): Promise<{ id: string; accountId: string }> {
  const accountId = await seedAccount();
  await seedSession(accountId);
  const [row] = await owner`
    insert into app.desk_verification_requests (organization_id, branch_id, account_id, phone_e164, kind, state)
    values (${b.orgId}, ${b.branchId}, ${accountId}, ${phone}, 'attach', 'open')
    returning id`;
  return { id: row?.['id'] as string, accountId };
}

const approve = (
  b: Branch,
  staff: Actor,
  requestId: string,
  reference: string,
  memberId: string | null,
  staffId: string | null = null,
) =>
  (async () => {
    // As the API route does: a counted reference check under one operation id, then the approval under the same id. The
    // check's own answer is not asserted here (a wrong reference is a miss, a closed request raises); the approval's
    // rules are, and desk-reference.test.ts holds the check's.
    const operation = randomUUID();
    await asApi(ctxOf(b, staff), (tx) =>
      tx`select app.desk_sign_in_reference_check(${requestId}::uuid, ${deskDigest(reference)}, ${operation}::uuid)`,
    ).catch(() => undefined);
    return asApi(ctxOf(b, staff), async (tx) => {
      const [r] = await tx`
        select app.desk_sign_in_approve(
          ${requestId}::uuid, ${deskDigest(reference)}, ${memberId}::uuid, ${staffId}::uuid, ${operation}::uuid) as r`;
      return r?.['r'] as { state: string; member_id: string | null; staff_id: string | null };
    });
  })();

const status = (digest: Buffer) =>
  asApiRaw((tx) => tx`select * from app.desk_sign_in_status(${digest})`).then((rows) => rows[0]!);
const bind = (digest: Buffer, newAccount: string | null) =>
  asApiRaw((tx) => tx`select * from app.desk_sign_in_bind(${digest}, ${newAccount}::uuid)`);
const complete = (digest: Buffer, account: string, session: string) =>
  asApiRaw((tx) => tx`select app.desk_sign_in_complete(${digest}, ${account}::uuid, ${session}::uuid)`);

const list = (b: Branch, staff: Actor) =>
  asApi(ctxOf(b, staff), async (tx) => (await tx`select * from app.desk_requests_open()`).map((r) => ({ ...r })));

async function registered(b: Branch, phone = randomPhone()) {
  const { memberId } = await seedMember(b, { phone });
  await registerPhone(b, memberId);
  return { memberId, phone };
}

/** A branch, a registered member and a receptionist with a write grant. */
async function world() {
  const b = await seedBranch();
  const m = await registered(b);
  const staff = await seedStaffActor(b, 'receptionist', { write: true });
  return { b, m, staff };
}

async function grant(b: Branch, staffId: string, role: string) {
  await owner`
    insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
    values (${b.orgId}, ${b.branchId}, ${staffId}, ${role}, true, true)`;
}

/** An account that holds the phone, as a signed-in person would. */
async function accountWith(phone: string): Promise<string> {
  const id = await seedAccount();
  await owner`
    update app.app_accounts
       set verified_phone_e164 = ${phone}, phone_verified_at = now(), phone_proof_revision = 1
     where id = ${id}`;
  return id;
}

const REAL = Buffer.alloc(32, 1);
const DECOY = Buffer.alloc(32, 2);
const IP = Buffer.alloc(32, 3);
function startCode(tx: postgres.TransactionSql, phone: string) {
  return tx`
    select * from app.sign_in_code_start(
      ${randomUUID()}::uuid, ${phone}, 'android', ${randomUUID()}::uuid, ${randomUUID()}, ${REAL}, ${DECOY}, ${IP},
      ${'5 minutes'}::interval, ${'60 seconds'}::interval, 5, 10)`;
}

describe('desk_sign_in_open and desk_sign_in_status', () => {
  it('open answers only an expiry for any number and stores only the pickup digest and the reference digest (the reference is no longer derived from the id)', async () => {
    const { b, m } = await world();
    const digest = digestOf();
    const known = await openRequest(b, m.phone, { digest });
    const unlisted = await openRequest(b, randomPhone());
    expect(Object.keys(known).sort()).toEqual(Object.keys(unlisted).sort());
    const [row] = await owner`
      select kind, account_id, install_id, client, state, pickup_digest, reference_digest, created_at,
             upper(substr(replace(id::text, '-', ''), 1, 6)) as id_prefix
        from app.desk_verification_requests where pickup_digest = ${digest}`;
    expect(row).toMatchObject({ kind: 'sign_in', account_id: null, client: 'android', state: 'open' });
    expect(Buffer.from(row!['pickup_digest']).equals(digest)).toBe(true);
    expect(Buffer.from(row!['reference_digest']).equals(known.referenceDigest)).toBe(true);
    // the typed reference is the one the person was shown, not a piece of the request id
    expect(deskDigest(row!['id_prefix'] as string).equals(known.referenceDigest)).toBe(false);
    expect(new Date(known.expires_at).getTime() - (row!['created_at'] as Date).getTime()).toBe(24 * 3600 * 1000);
  });

  const stateOf = async (id: string) =>
    (await owner`select state from app.desk_verification_requests where id = ${id}`)[0]!['state'];

  it('a second open from the same install withdraws the first', async () => {
    const { b } = await world();
    const install = randomUUID();
    const first = await openRequest(b, randomPhone(), { install });
    const second = await openRequest(b, randomPhone(), { install });
    expect(await stateOf(first.id)).toBe('withdrawn');
    expect(await stateOf(second.id)).toBe('open');
    // the same install asking again for the same phone also leaves one open request
    const third = await openRequest(b, randomPhone(), { install });
    expect(await stateOf(second.id)).toBe('withdrawn');
    expect(await stateOf(third.id)).toBe('open');
  });

  it("an open from another install for the same phone leaves the first open, and staff approve each by its own reference", async () => {
    const { b, m, staff } = await world();
    const a = await openRequest(b, m.phone);
    const c = await openRequest(b, m.phone);
    expect(a.id).not.toBe(c.id);
    expect(await stateOf(a.id)).toBe('open');
    expect(await stateOf(c.id)).toBe('open');
    expect(a.reference).not.toBe(c.reference);
    await expectRule(approve(b, staff, a.id, c.reference, m.memberId), 'DESK_REFERENCE_MISMATCH');
    expect(await approve(b, staff, a.id, a.reference, m.memberId)).toMatchObject({ state: 'approved' });
    expect(await stateOf(a.id)).toBe('approved');
    expect(await stateOf(c.id)).toBe('open');
    // the other request is still its own: it cannot be claimed through A's digest, and A signs in without touching it
    expect((await status(c.digest)).state).toBe('open');
    const [bound] = await bind(a.digest, await seedAuthUser());
    await complete(a.digest, bound!['account_id'], await seedAuthSession(bound!['account_id']));
    expect((await status(a.digest)).state).toBe('claimed');
    expect(await stateOf(c.id)).toBe('open');
  });

  it('status goes open → approved → claimed; an unknown digest is expired; approved for more than 30 minutes is expired', async () => {
    const { b, m, staff } = await world();
    const o = await openRequest(b, m.phone);
    expect(await status(o.digest)).toMatchObject({ request_id: o.id, state: 'open', phone_e164: m.phone, client: 'android' });
    await approve(b, staff, o.id, o.reference, m.memberId);
    expect(await status(o.digest)).toMatchObject({ state: 'approved' });
    const [acc] = await bind(o.digest, await seedAuthUser());
    await complete(o.digest, acc!['account_id'], await seedAuthSession(acc!['account_id']));
    expect(await status(o.digest)).toMatchObject({ state: 'claimed' });

    expect(await status(digestOf())).toMatchObject({ request_id: null, state: 'expired', phone_e164: null, client: null });

    const late = await openRequest(b, m.phone);
    await approve(b, staff, late.id, late.reference, m.memberId);
    await owner`update app.desk_verification_requests set decided_at = now() - interval '31 minutes' where id = ${late.id}`;
    expect((await status(late.digest)).state).toBe('expired');

    const old = await openRequest(b, randomPhone());
    await owner`update app.desk_verification_requests set created_at = now() - interval '25 hours' where id = ${old.id}`;
    expect((await status(old.digest)).state).toBe('expired');
  });
});

describe('desk_sign_in_approve', () => {
  it('needs the typed reference: a wrong one is DESK_REFERENCE_MISMATCH, lower case is accepted', async () => {
    const { b, m, staff } = await world();
    const o = await openRequest(b, m.phone);
    await expectRule(approve(b, staff, o.id, '000000', m.memberId), 'DESK_REFERENCE_MISMATCH');
    await expectRule(approve(b, staff, o.id, '', m.memberId), 'DESK_REFERENCE_MISMATCH');
    expect((await owner`select state from app.desk_verification_requests where id = ${o.id}`)[0]!['state']).toBe('open');
    const r = await approve(b, staff, o.id, o.reference.toLowerCase(), m.memberId);
    expect(r).toMatchObject({ state: 'approved', member_id: m.memberId, staff_id: null });
  });

  it("refuses the approver's own phone (FORBIDDEN) and an unlisted phone (PHONE_NOT_REGISTERED)", async () => {
    const { b, staff } = await world();
    const own = await openRequest(b, staff.phone as string);
    await expectRule(approve(b, staff, own.id, own.reference, null, staff.staffId as string), 'FORBIDDEN');
    const other = await openRequest(b, randomPhone());
    await expectRule(approve(b, staff, other.id, other.reference, null, null), 'PHONE_NOT_REGISTERED');
    await expectRule(approve(b, staff, other.id, other.reference, randomUUID(), randomUUID()), 'PHONE_NOT_REGISTERED');
  });

  it('a Windows request needs a staff subject', async () => {
    const { b, m, staff } = await world();
    const o = await openRequest(b, m.phone, { client: 'windows' });
    await expectRule(approve(b, staff, o.id, o.reference, m.memberId, null), 'STAFF_GRANT_REQUIRED');
    // a registered staff phone is accepted, whether the row is active or invited
    const phone = randomPhone();
    const staffId = await seedStaff(b.orgId, phone);
    const w = await openRequest(b, phone, { client: 'windows' });
    expect(await approve(b, staff, w.id, w.reference, null, staffId)).toMatchObject({ state: 'approved', staff_id: staffId });
  });

  it('refuses a person whose grant outranks the approver or sits in another organization (ROLE_GRANT_FORBIDDEN)', async () => {
    const { b, staff } = await world();
    const phone = randomPhone();
    const managerRow = await seedStaff(b.orgId, phone);
    await grant(b, managerRow, 'manager');
    const o = await openRequest(b, phone);
    await expectRule(approve(b, staff, o.id, o.reference, null, managerRow), 'ROLE_GRANT_FORBIDDEN');

    // a member of this branch whose phone is also a staff phone with a live grant in another organization
    const m = await registered(b);
    const elsewhere = await seedBranch();
    const otherStaff = await seedStaff(elsewhere.orgId, m.phone);
    await grant(elsewhere, otherStaff, 'trainer');
    const o2 = await openRequest(b, m.phone);
    await expectRule(approve(b, staff, o2.id, o2.reference, m.memberId), 'ROLE_GRANT_FORBIDDEN');
    expect((await owner`select state from app.desk_verification_requests where id = ${o2.id}`)[0]!['state']).toBe('open');
  });

  it('staff_subject_outside_the_approvers_branch_is_refused: live grants only in another branch of the organization (PHONE_NOT_REGISTERED); invited staff with no live grant pass', async () => {
    const { b, staff } = await world();
    const elsewhere = await seedBranchIn(b.orgId);
    const phone = randomPhone();
    const other = await seedStaff(b.orgId, phone);
    await grant(elsewhere, other, 'trainer');
    const o = await openRequest(b, phone);
    await expectRule(approve(b, staff, o.id, o.reference, null, other), 'PHONE_NOT_REGISTERED');
    expect((await owner`select state from app.desk_verification_requests where id = ${o.id}`)[0]!['state']).toBe('open');

    // a live grant in this branch as well makes the person one of this branch's staff
    await grant(b, other, 'trainer');
    expect(await approve(b, staff, o.id, o.reference, null, other)).toMatchObject({ state: 'approved', staff_id: other });

    // staff with no live grant anywhere (invited, or fully deactivated) still pass
    const invitedPhone = randomPhone();
    const invited = await seedStaff(b.orgId, invitedPhone);
    const o2 = await openRequest(b, invitedPhone);
    expect(await approve(b, staff, o2.id, o2.reference, null, invited)).toMatchObject({ state: 'approved', staff_id: invited });
  });

  it('decline works for both kinds', async () => {
    const { b, m, staff } = await world();
    const o = await openRequest(b, m.phone);
    const [d] = await asApi(ctxOf(b, staff), (tx) => tx`select app.desk_request_decline(${o.id}::uuid) as r`);
    expect(d!['r']).toEqual({ state: 'declined' });
    expect((await status(o.digest)).state).toBe('declined');

    const attach = await seedAttachRequest(b);
    const [d2] = await asApi(ctxOf(b, staff), (tx) => tx`select app.desk_request_decline(${attach.id}::uuid) as r`);
    expect(d2!['r']).toEqual({ state: 'declined' });
  });
});

describe('desk_requests_open', () => {
  it('lists sign_in requests with kind and client and no reference, and no longer lists attach requests', async () => {
    const { b, m, staff } = await world();
    const o = await openRequest(b, m.phone, { client: 'windows' });
    await seedAttachRequest(b, m.phone);
    const rows = await list(b, staff);
    const signIn = rows.find((r) => r['id'] === o.id);
    expect(signIn).toMatchObject({ kind: 'sign_in', client: 'windows', phone_e164: m.phone, member_id: m.memberId });
    expect(Object.keys(signIn!)).not.toContain('reference');
    expect(rows).toHaveLength(1);
  });

  it('a sign_in request for an already-linked staff member lists that staff member', async () => {
    const { b, staff } = await world();
    const phone = randomPhone();
    const staffId = await seedStaff(b.orgId, phone);
    await grant(b, staffId, 'trainer');
    const linked = await accountWith(phone);
    await owner`update app.staff_members set account_id = ${linked} where id = ${staffId}`;
    const o = await openRequest(b, phone, { client: 'windows' });
    const item = (await list(b, staff)).find((r) => r['id'] === o.id);
    expect(item).toMatchObject({ kind: 'sign_in', staff_id: staffId });
  });
});

describe('desk_sign_in_bind and desk_sign_in_complete', () => {
  it("bind for a new phone creates the account and links only the approving organization's staff rows", async () => {
    const { b, staff } = await world();
    const phone = randomPhone();
    const here = await seedStaff(b.orgId, phone);
    const there = await seedStaff((await seedBranch()).orgId, phone);
    await owner`update app.staff_members set state = 'invited' where id in (${here}, ${there})`;
    const o = await openRequest(b, phone);
    await approve(b, staff, o.id, o.reference, null, here);
    const newId = await seedAuthUser();
    const [r] = await bind(o.digest, newId);
    expect(r).toMatchObject({ request_id: o.id, account_id: newId });
    const [acc] = await owner`select verified_phone_e164, phone_proof_revision::int as rev from app.app_accounts where id = ${newId}`;
    expect([acc!['verified_phone_e164'], acc!['rev']]).toEqual([phone, 1]);
    const rows = await owner`select id, state, account_id from app.staff_members where id in (${here}, ${there})`;
    const byId = new Map(rows.map((x) => [x['id'] as string, x]));
    expect(byId.get(here)).toMatchObject({ state: 'active', account_id: newId });
    expect(byId.get(there)).toMatchObject({ state: 'invited', account_id: null });
  });

  it('desk sign-in for a member already bound to the account signs into the same account and adds no binding', async () => {
    const b = await seedBranch();
    const staff = await seedStaffActor(b, 'receptionist', { write: true });
    const member = await seedMemberActor(b);
    const [acc] = await owner`select verified_phone_e164 as phone from app.app_accounts where id = ${member.accountId}`;
    const phone = acc!['phone'] as string;
    const o = await openRequest(b, phone);
    await approve(b, staff, o.id, o.reference, member.memberId);
    const count = async () =>
      (await owner`select count(*)::int as n from app.member_auth_bindings where member_id = ${member.memberId}`)[0]!['n'];
    const before = await count();
    const [r] = await bind(o.digest, null);
    expect(r!['account_id']).toBe(member.accountId);
    expect(await count()).toBe(before);
  });

  it('bind adds the binding for a member of an existing account that has none yet, and refuses a member bound to another account', async () => {
    const { b, m, staff } = await world();
    const holder = await accountWith(m.phone);
    const o = await openRequest(b, m.phone);
    await approve(b, staff, o.id, o.reference, m.memberId);
    const [r] = await bind(o.digest, null);
    expect(r!['account_id']).toBe(holder);
    expect(
      (await owner`select count(*)::int as n from app.member_auth_bindings where member_id = ${m.memberId} and account_id = ${holder} and revoked_at is null`)[0]!['n'],
    ).toBe(1);

    // another enabled account holds the member's live binding
    const w2 = await world();
    const other = await accountWith(randomPhone());
    await owner`
      insert into app.member_auth_bindings
        (organization_id, branch_id, member_id, account_id, verified_phone_e164, phone_proof_revision, registry_revision, bound_at)
      select ${w2.b.orgId}, ${w2.b.branchId}, ${w2.m.memberId}, ${other}, verified_phone_e164, 1, 1, now()
        from app.app_accounts where id = ${other}`;
    const o2 = await openRequest(w2.b, w2.m.phone);
    await approve(w2.b, w2.staff, o2.id, o2.reference, w2.m.memberId);
    await expectRule(bind(o2.digest, await seedAuthUser()), 'IDENTITY_BINDING_CONFLICT');
  });

  it('a desk sign-in that binds a member writes one desk_bind admission event naming the approver', async () => {
    const { b, m, staff } = await world();
    const o = await openRequest(b, m.phone);
    await approve(b, staff, o.id, o.reference, m.memberId);
    const newId = await seedAuthUser();
    await bind(o.digest, newId);
    await complete(o.digest, newId, await seedAuthSession(newId));
    const [reg] = await owner`
      select id from app.phone_registry where organization_id = ${b.orgId} and branch_id = ${b.branchId} and phone_e164 = ${m.phone}`;
    const events = () => owner`
      select event_kind, account_id, actor_staff_id, actor_role, actor_user_id, actor_session_id, registry_id,
             organization_id, branch_id
        from app.admission_events where member_id = ${m.memberId} and event_kind = 'desk_bind'`;
    expect(await events()).toEqual([
      expect.objectContaining({
        event_kind: 'desk_bind',
        account_id: newId,
        actor_staff_id: staff.staffId,
        actor_role: 'receptionist',
        actor_user_id: staff.accountId,
        actor_session_id: staff.sessionId,
        registry_id: reg!['id'],
        organization_id: b.orgId,
        branch_id: b.branchId,
      }),
    ]);

    // a binding that already existed adds no second event
    const o2 = await openRequest(b, m.phone);
    await approve(b, staff, o2.id, o2.reference, m.memberId);
    await bind(o2.digest, null);
    expect(await events()).toHaveLength(1);
  });

  it('a desk sign-in for a staff subject only writes no admission event', async () => {
    const { b, staff } = await world();
    const phone = randomPhone();
    const staffId = await seedStaff(b.orgId, phone);
    await owner`update app.staff_members set state = 'invited' where id = ${staffId}`;
    const o = await openRequest(b, phone);
    await approve(b, staff, o.id, o.reference, null, staffId);
    const newId = await seedAuthUser();
    await bind(o.digest, newId);
    expect(
      (await owner`select count(*)::int as n from app.admission_events where account_id = ${newId}`)[0]!['n'],
    ).toBe(0);
  });

  it('bind re-checks the ceiling: a manager grant added after approval makes it ROLE_GRANT_FORBIDDEN', async () => {
    const { b, m, staff } = await world();
    const o = await openRequest(b, m.phone);
    await approve(b, staff, o.id, o.reference, m.memberId);
    // D473: the phone cannot also be a staff phone of this organization, so the grant is added to a staff row of another
    // organization (allowed: the rule is per organization); the ceiling counts a grant there for any role
    const elsewhere = await seedBranch();
    const staffId = await seedStaff(elsewhere.orgId, m.phone);
    await grant(elsewhere, staffId, 'manager');
    await expectRule(bind(o.digest, await seedAuthUser()), 'ROLE_GRANT_FORBIDDEN');
  });

  it("windows_claim_whose_only_live_grant_is_in_another_organization_is_refused: the ceiling refuses it before the Windows grant check", async () => {
    const { b, staff } = await world();
    const phone = randomPhone();
    const here = await seedStaff(b.orgId, phone);
    await owner`update app.staff_members set state = 'invited' where id = ${here}`;
    const o = await openRequest(b, phone, { client: 'windows' });
    await approve(b, staff, o.id, o.reference, null, here);
    // after the approval the number gains a live grant in another organization, and none in this one
    const elsewhere = await seedBranch();
    const there = await seedStaff(elsewhere.orgId, phone);
    await grant(elsewhere, there, 'trainer');
    await expectRule(bind(o.digest, await seedAuthUser()), 'ROLE_GRANT_FORBIDDEN');
    expect((await owner`select account_id from app.staff_members where id = ${here}`)[0]!['account_id']).toBeNull();
  });

  it('bind refuses a request that is not approved, or approved more than 30 minutes ago (DESK_REQUEST_CLOSED)', async () => {
    const { b, m, staff } = await world();
    const o = await openRequest(b, m.phone);
    await expectRule(bind(o.digest, await seedAuthUser()), 'DESK_REQUEST_CLOSED');
    await approve(b, staff, o.id, o.reference, m.memberId);
    await owner`update app.desk_verification_requests set decided_at = now() - interval '31 minutes' where id = ${o.id}`;
    await expectRule(bind(o.digest, await seedAuthUser()), 'DESK_REQUEST_CLOSED');
  });

  it('bind refuses a disabled and a recovery-locked holder', async () => {
    const { b, m, staff } = await world();
    const holder = await accountWith(m.phone);
    const o = await openRequest(b, m.phone);
    await approve(b, staff, o.id, o.reference, m.memberId);
    await owner`update app.app_accounts set access_state = 'recovery_locked' where id = ${holder}`;
    await expectRule(bind(o.digest, null), 'RECOVERY_IN_PROGRESS');
    await owner`update app.app_accounts set access_state = 'disabled' where id = ${holder}`;
    await expectRule(bind(o.digest, null), 'ACCOUNT_DISABLED');
  });

  it('bind ignores dormancy; complete claims once (the second is DESK_REQUEST_CLOSED) and audits the approver', async () => {
    const { b, m, staff } = await world();
    const holder = await accountWith(m.phone);
    await owner`update app.app_accounts set created_at = now() - interval '14 months' where id = ${holder}`;
    expect((await asApiRaw((tx) => tx`select dormant from app.sign_in_lookup(${m.phone})`))[0]!['dormant']).toBe(true);

    const o = await openRequest(b, m.phone);
    await approve(b, staff, o.id, o.reference, m.memberId);
    const [r] = await bind(o.digest, null);
    expect(r!['account_id']).toBe(holder);
    const session = await seedAuthSession(holder);
    await complete(o.digest, holder, session);
    const [req] = await owner`
      select state, claimed_at, claimed_account_id from app.desk_verification_requests where id = ${o.id}`;
    expect(req).toMatchObject({ state: 'claimed', claimed_account_id: holder });
    expect(req!['claimed_at']).not.toBeNull();
    const [reg] = await owner`select proof, account_id from app.session_access where id = ${session}`;
    expect(reg).toMatchObject({ proof: 'desk', account_id: holder });
    expect((await asApiRaw((tx) => tx`select dormant from app.sign_in_lookup(${m.phone})`))[0]!['dormant']).toBe(false);

    const audit = await owner`
      select subject_kind, subject_id, actor_staff_id, actor_role, organization_id, branch_id
        from app.audit_log where action = 'desk_sign_in_claimed' and subject_id = ${holder}`;
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      subject_kind: 'account',
      actor_staff_id: staff.staffId,
      actor_role: 'receptionist',
      organization_id: b.orgId,
      branch_id: b.branchId,
    });

    await expectRule(complete(o.digest, holder, await seedAuthSession(holder)), 'DESK_REQUEST_CLOSED');
    await expectRule(bind(o.digest, null), 'DESK_REQUEST_CLOSED');
  });

  it('complete needs a live Auth session of the account', async () => {
    const { b, m, staff } = await world();
    const holder = await accountWith(m.phone);
    const o = await openRequest(b, m.phone);
    await approve(b, staff, o.id, o.reference, m.memberId);
    await bind(o.digest, null);
    await expectRule(complete(o.digest, holder, randomUUID()), 'SESSION_REVOKED');
    // the failed registration rolled the claim back, so the request can still be claimed
    expect((await status(o.digest)).state).toBe('approved');
  });

  it('a number paused by ten failed sign_in checks can still use desk sign-in', async () => {
    const { b, m, staff } = await world();
    const [a] = await asApiRaw((tx) => startCode(tx, m.phone));
    const [c] = await asApiRaw((tx) => startCode(tx, m.phone));
    await owner`update app.phone_challenges set attempts = 5 where id in (${a!['challenge_id']}, ${c!['challenge_id']})`;
    expect((await owner`select app.phone_failed_check_wait(${m.phone}, 10, false) as w`)[0]!['w']).toBeGreaterThanOrEqual(3600);
    const o = await openRequest(b, m.phone);
    await approve(b, staff, o.id, o.reference, m.memberId);
    const newId = await seedAuthUser();
    const [r] = await bind(o.digest, newId);
    expect(r!['account_id']).toBe(newId);
    await complete(o.digest, newId, await seedAuthSession(newId));
    expect((await status(o.digest)).state).toBe('claimed');
  });
});

describe('desk_verification_requests shape', () => {
  it('an attach request keeps its shape and a sign_in row must have no account, an install, a client and a digest', async () => {
    const { b } = await world();
    await expectSqlState(
      owner`insert into app.desk_verification_requests (organization_id, branch_id, phone_e164, kind)
            values (${b.orgId}, ${b.branchId}, ${randomPhone()}, 'sign_in')`,
      '23514',
      'desk_verification_requests_shape_check',
    );
    await expectSqlState(
      owner`insert into app.desk_verification_requests (organization_id, branch_id, phone_e164)
            values (${b.orgId}, ${b.branchId}, ${randomPhone()})`,
      '23514',
      'desk_verification_requests_attach_account_check',
    );
  });
});
