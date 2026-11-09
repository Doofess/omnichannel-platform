import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { asApi, expectRule, owner, type ApiContext } from './support/db.js';
import {
  randomPhone,
  registerPhone,
  seedAccount,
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

// The staff side of the desk list and decline (D201), and admit_account. The member's own request (open, withdraw, read,
// approve, and the phone attach that withdrew it) was removed with plan R, Task 2: its open `attach` rows are now seeded
// through the owner connection, as the rows an old install left behind. Since plan R, Task 4 the list offers only
// sign_in requests (seeded here through the owner connection too, with a reference digest), and an attach row is never
// listed; the P1 sign-in requests are covered by desk-sign-in.test.ts and desk-reference.test.ts.

/** An account with a session and no verified phone: the state of a person waiting at the desk. */
async function waitingActor(): Promise<Actor> {
  const accountId = await seedAccount();
  const sessionId = await seedSession(accountId);
  return { accountId, sessionId, role: 'account' };
}

const ctxOf = (b: Branch, actor: Actor, branchId = b.branchId): ApiContext => ({
  orgId: b.orgId,
  branchId,
  actor,
});

/** An open `attach` request of the account, inserted through the owner connection (no function creates one any more). */
async function open(b: Branch, actor: Actor, phone: string, branchId = b.branchId): Promise<string> {
  const [row] = await owner`
    insert into app.desk_verification_requests (organization_id, branch_id, account_id, phone_e164, kind, state)
    values (${b.orgId}, ${branchId}, ${actor.accountId}, ${phone}, 'attach', 'open')
    returning id`;
  return row?.['id'] as string;
}

/** An open `sign_in` request for a phone, inserted through the owner connection (the P1 route opens it with random tokens). */
async function openSignIn(b: Branch, phone: string, branchId = b.branchId): Promise<string> {
  const [row] = await owner`
    insert into app.desk_verification_requests
      (organization_id, branch_id, phone_e164, kind, install_id, client, pickup_digest, reference_digest)
    values (${b.orgId}, ${branchId}, ${phone}, 'sign_in', ${randomUUID()}, 'android', ${randomBytes(32)}, ${randomBytes(32)})
    returning id`;
  return row?.['id'] as string;
}

type Listed = {
  id: string;
  phone_e164: string;
  requested_at: Date;
  member_id: string | null;
  member_name: string | null;
  staff_id: string | null;
  staff_name: string | null;
  version: string;
};

function list(b: Branch, staff: Actor, branchId = b.branchId): Promise<Listed[]> {
  return asApi(ctxOf(b, staff, branchId), async (tx) => {
    const rows = await tx`select * from app.desk_requests_open()`;
    return rows.map((r) => ({ ...r })) as unknown as Listed[];
  });
}

function decline(b: Branch, staff: Actor, requestId: string) {
  return asApi(ctxOf(b, staff), async (tx) => {
    const [r] = await tx`select app.desk_request_decline(${requestId}::uuid) as r`;
    return r?.['r'] as { state: string };
  });
}

function admit(b: Branch, actor: Actor) {
  return asApi(ctxOf(b, actor), async (tx) => {
    const [r] = await tx`select app.admit_account(${b.branchId}::uuid) as r`;
    return r?.['r'] as { state: string; member_id?: string };
  });
}

async function registered(b: Branch, phone = randomPhone()) {
  const { memberId, customerId } = await seedMember(b, { phone });
  const registryId = await registerPhone(b, memberId);
  return { memberId, customerId, registryId, phone };
}

/**
 * A waiting account with an open `attach` request (`requestId`, never listed) and a `sign_in` request (`signId`, the one
 * the list offers) for a registered phone, plus a receptionist of the branch.
 */
async function world() {
  const b = await seedBranch();
  const m = await registered(b);
  const waiting = await waitingActor();
  const requestId = await open(b, waiting, m.phone);
  const signId = await openSignIn(b, m.phone);
  const staff = await seedStaffActor(b, 'receptionist', { write: true });
  return { b, m, waiting, staff, requestId, signId };
}

/** An active staff member of the branch's organization, not linked to any account, with a live grant here. */
async function unlinkedStaff(b: Branch, phone: string, role: 'trainer' | 'receptionist' = 'trainer'): Promise<string> {
  const id = await seedStaff(b.orgId, phone);
  await owner`
    insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
    values (${b.orgId}, ${b.branchId}, ${id}, ${role}, true, false)`;
  return id;
}

const stateOf = async (id: string) =>
  (
    await owner`select state, member_id, decided_by_staff_id, decided_role, decided_at
                  from app.desk_verification_requests where id = ${id}`
  )[0];
const deskEvents = (accountId: string) =>
  owner`select event_kind, actor_role, actor_user_id, actor_staff_id, actor_session_id, member_id, registry_id,
               branch_id, organization_id
          from app.admission_events
         where account_id = ${accountId} and event_kind in ('desk_request', 'desk_bind', 'desk_decline')
         order by created_at, id`;

const backdate = (requestId: string, hours = 25) =>
  owner`update app.desk_verification_requests set created_at = now() - make_interval(hours => ${hours})
         where id = ${requestId}`;

describe('app.desk_requests_open', () => {
  it('lists the branch requests, oldest first, with the registered member name and null otherwise', async () => {
    const b = await seedBranch();
    const m = await registered(b);
    await openSignIn(b, m.phone);
    await openSignIn(b, randomPhone());
    const receptionist = await seedStaffActor(b, 'receptionist');
    const manager = await seedStaffActor(b, 'manager');
    for (const staff of [receptionist, manager]) {
      const rows = await list(b, staff);
      expect(rows).toHaveLength(2);
      expect(rows[0]).toMatchObject({
        phone_e164: m.phone,
        member_id: m.memberId,
        member_name: 'member-' + m.customerId,
      });
      expect(rows[1]).toMatchObject({ member_id: null, member_name: null });
      expect(rows[0]!.requested_at.getTime()).toBeLessThanOrEqual(rows[1]!.requested_at.getTime());
    }
  });

  it('lists no reference for a request, however many are open for one phone (staff tell them apart by the typed reference)', async () => {
    const b = await seedBranch();
    const m = await registered(b);
    await openSignIn(b, m.phone);
    await openSignIn(b, m.phone);
    const rows = await list(b, await seedStaffActor(b, 'receptionist'));
    expect(rows).toHaveLength(2);
    for (const r of rows) expect(Object.keys(r)).not.toContain('reference');
    expect(rows[0]!.id).not.toBe(rows[1]!.id);
  });

  it('a revoked member is not named', async () => {
    const b = await seedBranch();
    const m = await registered(b);
    await openSignIn(b, m.phone);
    await owner`update app.member_records set admission_state = 'revoked' where id = ${m.memberId}`;
    const rows = await list(b, await seedStaffActor(b, 'receptionist'));
    expect(rows).toEqual([expect.objectContaining({ member_id: null, member_name: null })]);
  });

  it('a trainer, a consultant and a member are refused: STAFF_GRANT_REQUIRED', async () => {
    const b = await seedBranch();
    await openSignIn(b, randomPhone());
    await expectRule(list(b, await seedStaffActor(b, 'trainer')), 'STAFF_GRANT_REQUIRED');
    await expectRule(list(b, await seedStaffActor(b, 'consultant')), 'STAFF_GRANT_REQUIRED');
    await expectRule(list(b, await seedMemberActor(b)), 'STAFF_GRANT_REQUIRED');
  });

  it("another branch's requests are not listed", async () => {
    const b = await seedBranch();
    const other = await seedBranchIn(b.orgId);
    await openSignIn(other, randomPhone());
    await openSignIn(b, randomPhone());
    expect(await list(b, await seedStaffActor(b, 'receptionist'))).toHaveLength(1);
    // a receptionist of the other branch cannot list this one: the grant is per branch
    const otherStaff = await seedStaffActor(other, 'receptionist');
    await expectRule(list(b, otherStaff, b.branchId), 'STAFF_GRANT_REQUIRED');
  });

  it('an open attach request left by an old install is never listed, whatever its account', async () => {
    const b = await seedBranch();
    const m = await registered(b);
    const waiting = await waitingActor();
    const staff = await seedStaffActor(b, 'receptionist');
    await open(b, waiting, m.phone);
    expect(await list(b, staff)).toHaveLength(0);
    // not even while the account has no verified phone and is enabled (the old listing condition)
    await open(b, await waitingActor(), randomPhone());
    expect(await list(b, staff)).toHaveLength(0);
    const sign = await openSignIn(b, m.phone);
    expect((await list(b, staff)).map((r) => r.id)).toEqual([sign]);
  });
});

describe('app.desk_requests_open, staff subjects (D203)', () => {
  it('lists staff_id and staff_name for a phone recorded for an active, granted, unlinked staff member', async () => {
    const b = await seedBranch();
    const phone = randomPhone();
    const staffId = await unlinkedStaff(b, phone);
    await openSignIn(b, phone);
    await openSignIn(b, randomPhone());
    const rows = await list(b, await seedStaffActor(b, 'receptionist'));
    expect(rows[0]).toMatchObject({ member_id: null, staff_id: staffId, staff_name: 'staff-' + staffId });
    expect(rows[1]).toMatchObject({ member_id: null, staff_id: null, staff_name: null });
  });

  it('lists no staff subject for a disabled staff member, one without a live grant, or one in another organization', async () => {
    const b = await seedBranch();
    const phones = [randomPhone(), randomPhone(), randomPhone()];
    const disabled = await unlinkedStaff(b, phones[0]!);
    await owner`update app.staff_members set state = 'disabled' where id = ${disabled}`;
    const revoked = await unlinkedStaff(b, phones[1]!);
    await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${revoked}`;
    await seedStaff((await seedBranch()).orgId, phones[2]!);
    for (const p of phones) await openSignIn(b, p);
    const rows = await list(b, await seedStaffActor(b, 'receptionist'));
    expect(rows).toHaveLength(3);
    for (const r of rows) expect(r).toMatchObject({ staff_id: null, staff_name: null });
  });

  it('a sign_in request lists the staff member of its phone whichever account that row is linked to (there is no requesting account)', async () => {
    const b = await seedBranch();
    const own = await waitingActor();
    const phone = randomPhone();
    const staffId = await unlinkedStaff(b, phone);
    await owner`update app.staff_members set account_id = ${own.accountId} where id = ${staffId}`;
    await openSignIn(b, phone);
    // a staff member already linked to their own, other account is listed for their phone too
    const other = await seedStaffActor(b, 'trainer');
    await openSignIn(b, other.phone!);
    const rows = await list(b, await seedStaffActor(b, 'receptionist'));
    expect(rows[0]).toMatchObject({ staff_id: staffId });
    expect(rows[1]).toMatchObject({ staff_id: other.staffId });
  });
});

describe('app.admit_account after a desk-proven phone', () => {
  it('a phone proven for a staff-only number is admitted to pending, not PHONE_NOT_VERIFIED', async () => {
    const b = await seedBranch();
    const phone = randomPhone();
    await unlinkedStaff(b, phone);
    const waiting = await waitingActor();
    // the account holds the verified phone the old desk approval used to set, with an approved request as its proof
    const requestId = await open(b, waiting, phone);
    await owner`update app.app_accounts set verified_phone_e164 = ${phone}, phone_verified_at = now(),
                  phone_proof_revision = phone_proof_revision + 1 where id = ${waiting.accountId}`;
    const desk = await seedStaffActor(b, 'receptionist', { write: true });
    await owner`update app.desk_verification_requests r set state = 'approved', decided_at = now(),
                  decided_by_staff_id = ${desk.staffId!}, decided_role = 'receptionist', decided_session_id = ${desk.sessionId},
                  phone_proof_revision = a.phone_proof_revision
                  from app.app_accounts a where r.id = ${requestId} and a.id = r.account_id`;

    expect(await admit(b, waiting)).toMatchObject({ state: 'pending' });
    expect(await owner`select 1 from app.member_auth_bindings where account_id = ${waiting.accountId}`).toHaveLength(0);
    // the proof is the account's, so another session of it is admitted to pending too
    const other = await seedSession(waiting.accountId);
    expect(await admit(b, { ...waiting, sessionId: other })).toMatchObject({ state: 'pending' });
  });
});

describe('app.desk_request_decline', () => {
  it('declines, logs desk_decline, and the request is then closed', async () => {
    const w = await world();
    expect(await decline(w.b, w.staff, w.requestId)).toEqual({ state: 'declined' });
    expect(await stateOf(w.requestId)).toMatchObject({
      state: 'declined',
      decided_by_staff_id: w.staff.staffId,
      decided_role: 'receptionist',
    });
    expect((await deskEvents(w.waiting.accountId)).filter((e) => e['event_kind'] === 'desk_decline')).toEqual([
      expect.objectContaining({ actor_role: 'receptionist', actor_staff_id: w.staff.staffId }),
    ]);
    await expectRule(decline(w.b, w.staff, w.requestId), 'DESK_REQUEST_CLOSED');
    // the attach request was never listed; the sign_in request of the world still is, until it is declined too
    expect((await list(w.b, w.staff)).map((r) => r.id)).toEqual([w.signId]);
    expect(await decline(w.b, w.staff, w.signId)).toEqual({ state: 'declined' });
    expect(await list(w.b, w.staff)).toHaveLength(0);
    // a later attach request of the same account is still not listed
    await open(w.b, w.waiting, w.m.phone);
    expect(await list(w.b, w.staff)).toHaveLength(0);
  });

  it('is refused for a trainer', async () => {
    const w = await world();
    const trainer = await seedStaffActor(w.b, 'trainer', { write: true });
    await expectRule(decline(w.b, trainer, w.requestId), 'STAFF_GRANT_REQUIRED');
  });
});

describe('exposure', () => {
  const sigs = [
    'app.desk_requests_open()',
    'app.desk_request_decline(uuid)',
    'app.desk_sign_in_open(uuid, text, uuid, text, bytea, bytea)',
    'app.desk_sign_in_reference_check(uuid, bytea, uuid)',
    'app.desk_sign_in_approve(uuid, bytea, uuid, uuid, uuid)',
  ];

  it('the functions are security definer with an empty search_path, executable by app_api and not by PUBLIC', async () => {
    for (const sig of sigs) {
      const [r] = await owner`
        select has_function_privilege('app_api', p.oid, 'EXECUTE') as api,
               has_function_privilege('anon', p.oid, 'EXECUTE') as anon,
               has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated,
               has_function_privilege('service_role', p.oid, 'EXECUTE') as service_role,
               coalesce(p.proacl::text ~ '(^\\{|,)=X', false) as pub,
               p.prosecdef as definer, p.proconfig as config
          from pg_proc p where p.oid = ${sig}::regprocedure`;
      expect({ ...r }, sig).toMatchObject({
        api: true,
        anon: false,
        authenticated: false,
        service_role: false,
        pub: false,
        definer: true,
      });
      expect(r?.['config'], sig).toContain('search_path=""');
    }
  });

  it('the table has forced row level security, no policy and no privilege for app_api', async () => {
    const [t] = await owner`
      select c.relrowsecurity as rls, c.relforcerowsecurity as forced,
             has_table_privilege('app_api', c.oid, 'SELECT') as sel,
             has_table_privilege('app_api', c.oid, 'INSERT') as ins,
             has_table_privilege('app_api', c.oid, 'UPDATE') as upd,
             has_table_privilege('app_api', c.oid, 'DELETE') as del
        from pg_class c where c.oid = 'app.desk_verification_requests'::regclass`;
    expect({ ...t }).toEqual({ rls: true, forced: true, sel: false, ins: false, upd: false, del: false });
    expect(await owner`select 1 from pg_policies where tablename = 'desk_verification_requests'`).toHaveLength(0);
  });
});

describe('request expiry: 24 hours (minor 4)', () => {
  it('the staff list hides an expired request', async () => {
    const w = await world();
    expect(await list(w.b, w.staff)).toHaveLength(1);
    await backdate(w.signId);
    expect(await list(w.b, w.staff)).toHaveLength(0);
  });

  it('a request just inside the window is still listed', async () => {
    const w = await world();
    await backdate(w.signId, 23);
    expect(await list(w.b, w.staff)).toHaveLength(1);
  });

  it('decline of an expired request answers DESK_REQUEST_CLOSED and changes nothing', async () => {
    const w = await world();
    await backdate(w.requestId);
    await expectRule(decline(w.b, w.staff, w.requestId), 'DESK_REQUEST_CLOSED');
    expect((await stateOf(w.requestId))?.['state']).toBe('open');
  });
});
