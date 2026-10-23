import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { applyApiContext, asApi, connect, expectRule, owner, type ApiContext } from './support/db.js';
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
  seedVerifiedActor,
  type Actor,
  type Branch,
} from './support/fixtures.js';

// D201: a member whose WhatsApp code never arrives opens a desk request; a receptionist or manager approves it.

type Opened = { state: string; requested_at: string; reference: string };

/** An account with a session and no verified phone: the state of a member waiting for a code. */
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

async function open(b: Branch, actor: Actor, phone: string, branchId = b.branchId): Promise<Opened> {
  return asApi(ctxOf(b, actor), async (tx) => {
    const [r] = await tx`select app.desk_request_open(${branchId}::uuid, ${phone}) as r`;
    return r?.['r'] as Opened;
  });
}

function withdraw(b: Branch, actor: Actor): Promise<void> {
  return asApi(ctxOf(b, actor), async (tx) => {
    await tx`select app.desk_request_withdraw()`;
  });
}

function mine(b: Branch, actor: Actor) {
  return asApi(ctxOf(b, actor), async (tx) => {
    const [r] = await tx`select app.desk_request_mine() as r`;
    return r?.['r'] as { branch_id: string; phone_e164: string; requested_at: string; reference: string } | null;
  });
}

type Listed = {
  id: string;
  phone_e164: string;
  requested_at: Date;
  reference: string;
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

function approve(b: Branch, staff: Actor, requestId: string, memberId: string | null, staffId: string | null = null) {
  return asApi(ctxOf(b, staff), async (tx) => {
    const [r] = await tx`
      select app.desk_request_approve(${requestId}::uuid, ${memberId}::uuid, ${staffId}::uuid) as r`;
    return r?.['r'] as { state: string; member_id: string | null; staff_id: string | null };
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

/** A waiting member with an open request for a registered phone, plus a receptionist of the branch. */
async function world() {
  const b = await seedBranch();
  const m = await registered(b);
  const waiting = await waitingActor();
  await open(b, waiting, m.phone);
  const [row] = await owner`
    select id from app.desk_verification_requests where account_id = ${waiting.accountId} and state = 'open'`;
  const staff = await seedStaffActor(b, 'receptionist', { write: true });
  return { b, m, waiting, staff, requestId: row?.['id'] as string };
}

/** An active staff member of the branch's organization, not linked to any account, with a live grant here. */
async function unlinkedStaff(b: Branch, phone: string, role: 'trainer' | 'receptionist' = 'trainer'): Promise<string> {
  const id = await seedStaff(b.orgId, phone);
  await owner`
    insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
    values (${b.orgId}, ${b.branchId}, ${id}, ${role}, true, false)`;
  return id;
}

const proofOf = async (accountId: string) =>
  (
    await owner`select verified_phone_e164, phone_proof_revision::int as proof from app.app_accounts
                 where id = ${accountId}`
  )[0];
const staffAudit = (staffId: string) =>
  owner`select subject_kind, action, actor_role, actor_staff_id, actor_user_id, actor_session_id, organization_id,
               branch_id from app.audit_log where subject_kind = 'staff_member' and subject_id = ${staffId}`;

const stateOf = async (id: string) =>
  (
    await owner`select state, member_id, decided_by_staff_id, decided_role, decided_at
                  from app.desk_verification_requests where id = ${id}`
  )[0];
const bindings = (b: Branch, accountId: string) =>
  owner`select member_id, verified_phone_e164, phone_proof_revision::int as proof, registry_revision::int as registry
          from app.member_auth_bindings where organization_id = ${b.orgId} and branch_id = ${b.branchId}
           and account_id = ${accountId} and revoked_at is null`;
const deskEvents = (accountId: string) =>
  owner`select event_kind, actor_role, actor_user_id, actor_staff_id, actor_session_id, member_id, registry_id,
               branch_id, organization_id
          from app.admission_events
         where account_id = ${accountId} and event_kind in ('desk_request', 'desk_bind', 'desk_decline')
         order by created_at, id`;

describe('app.desk_request_open', () => {
  it('answers a registered and an unregistered phone alike (D181) and takes requested_at from the new row', async () => {
    const b = await seedBranch();
    const m = await registered(b);
    const a1 = await waitingActor();
    const a2 = await waitingActor();
    const r1 = await open(b, a1, m.phone);
    const r2 = await open(b, a2, randomPhone());
    expect(Object.keys(r1).sort()).toEqual(['reference', 'requested_at', 'state']);
    expect(Object.keys(r2).sort()).toEqual(['reference', 'requested_at', 'state']);
    expect({ ...r1, requested_at: 'x', reference: 'x' }).toEqual({ ...r2, requested_at: 'x', reference: 'x' });
    expect(r1.state).toBe('open');
    const [row] = await owner`select created_at from app.desk_verification_requests where account_id = ${a1.accountId}`;
    expect(new Date(r1.requested_at).getTime()).toBe((row?.['created_at'] as Date).getTime());
    // the registry is not read: the open event carries no member or registry id for either phone
    for (const a of [a1, a2]) {
      expect(await deskEvents(a.accountId)).toEqual([
        expect.objectContaining({
          event_kind: 'desk_request',
          actor_role: 'member',
          actor_user_id: a.accountId,
          actor_session_id: a.sessionId,
          member_id: null,
          registry_id: null,
          branch_id: b.branchId,
          organization_id: b.orgId,
        }),
      ]);
    }
  });

  it('opening again withdraws the first request', async () => {
    const b = await seedBranch();
    const a = await waitingActor();
    const p1 = randomPhone();
    const p2 = randomPhone();
    await open(b, a, p1);
    await open(b, a, p2);
    const rows = await owner`select phone_e164, state from app.desk_verification_requests
                              where account_id = ${a.accountId} order by created_at, id`;
    expect(rows.map((r) => [r['phone_e164'], r['state']])).toEqual([
      [p1, 'withdrawn'],
      [p2, 'open'],
    ]);
    expect(await mine(b, a)).toMatchObject({ branch_id: b.branchId, phone_e164: p2 });
    await withdraw(b, a);
    expect(await mine(b, a)).toBeNull();
  });

  it('an account with a verified phone cannot open one', async () => {
    const b = await seedBranch();
    const v = await seedVerifiedActor();
    await expectRule(open(b, v, randomPhone()), 'PHONE_CHANGE_NOT_ALLOWED');
    await expectRule(open(b, v, v.phone), 'DESK_REQUEST_CLOSED');
    expect(await owner`select 1 from app.desk_verification_requests where account_id = ${v.accountId}`).toHaveLength(0);
    expect(await mine(b, v)).toBeNull();
  });

  it('an unknown branch is NOT_FOUND, a malformed phone is PHONE_INVALID, a revoked session is UNAUTHENTICATED', async () => {
    const b = await seedBranch();
    const a = await waitingActor();
    await expectRule(open(b, a, randomPhone(), randomUUID()), 'NOT_FOUND');
    await expectRule(open(b, a, '0501234567'), 'PHONE_INVALID');
    const revoked = await waitingActor();
    await owner`update app.session_access set state = 'revoked' where id = ${revoked.sessionId}`;
    await expectRule(open(b, revoked, randomPhone()), 'UNAUTHENTICATED');
  });
});

describe('app.desk_requests_open', () => {
  it('lists the branch requests, oldest first, with the registered member name and null otherwise', async () => {
    const b = await seedBranch();
    const m = await registered(b);
    const a1 = await waitingActor();
    const a2 = await waitingActor();
    await open(b, a1, m.phone);
    await open(b, a2, randomPhone());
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

  it('gives each request its own reference that matches what its account was shown', async () => {
    const b = await seedBranch();
    const m = await registered(b);
    const a1 = await waitingActor();
    const a2 = await waitingActor();
    const o1 = await open(b, a1, m.phone);
    const o2 = await open(b, a2, m.phone);
    const rows = await list(b, await seedStaffActor(b, 'receptionist'));
    expect(rows).toHaveLength(2);
    const [r1, r2] = rows as [Listed, Listed];
    expect(r1.reference).toMatch(/^[0-9A-F]{6}$/);
    expect(r2.reference).toMatch(/^[0-9A-F]{6}$/);
    expect(r1.reference).not.toBe(r2.reference);
    expect([r1.reference, r2.reference]).toEqual([o1.reference, o2.reference]);
    expect((await mine(b, a1))?.reference).toBe(o1.reference);
    expect((await mine(b, a2))?.reference).toBe(o2.reference);
  });

  it('a revoked member is not named', async () => {
    const b = await seedBranch();
    const m = await registered(b);
    await open(b, await waitingActor(), m.phone);
    await owner`update app.member_records set admission_state = 'revoked' where id = ${m.memberId}`;
    const rows = await list(b, await seedStaffActor(b, 'receptionist'));
    expect(rows).toEqual([expect.objectContaining({ member_id: null, member_name: null })]);
  });

  it('a trainer, a consultant and a member are refused: STAFF_GRANT_REQUIRED', async () => {
    const b = await seedBranch();
    await open(b, await waitingActor(), randomPhone());
    await expectRule(list(b, await seedStaffActor(b, 'trainer')), 'STAFF_GRANT_REQUIRED');
    await expectRule(list(b, await seedStaffActor(b, 'consultant')), 'STAFF_GRANT_REQUIRED');
    await expectRule(list(b, await seedMemberActor(b)), 'STAFF_GRANT_REQUIRED');
  });

  it("another branch's requests are not listed", async () => {
    const b = await seedBranch();
    const other = await seedBranchIn(b.orgId);
    await open(other, await waitingActor(), randomPhone());
    await open(b, await waitingActor(), randomPhone());
    expect(await list(b, await seedStaffActor(b, 'receptionist'))).toHaveLength(1);
    // a receptionist of the other branch cannot list this one: the grant is per branch
    const otherStaff = await seedStaffActor(other, 'receptionist');
    await expectRule(list(b, otherStaff, b.branchId), 'STAFF_GRANT_REQUIRED');
  });

  it('a request disappears from the list once the account verifies its phone by code', async () => {
    const w = await world();
    expect(await list(w.b, w.staff)).toHaveLength(1);
    await owner`update app.app_accounts set verified_phone_e164 = ${w.m.phone}, phone_verified_at = now(),
                  phone_proof_revision = phone_proof_revision + 1 where id = ${w.waiting.accountId}`;
    expect(await list(w.b, w.staff)).toHaveLength(0);
    await expectRule(approve(w.b, w.staff, w.requestId, w.m.memberId), 'DESK_REQUEST_CLOSED');
    expect(await bindings(w.b, w.waiting.accountId)).toHaveLength(0);
  });
});

describe('app.desk_request_approve', () => {
  it('binds the account phone and the member in one audited step, and the old session is then admitted', async () => {
    const w = await world();
    await expectRule(admit(w.b, w.waiting), 'PHONE_NOT_VERIFIED');
    const r = await approve(w.b, w.staff, w.requestId, w.m.memberId);
    expect(r).toEqual({ state: 'approved', member_id: w.m.memberId, staff_id: null });

    const [acc] = await owner`select verified_phone_e164, phone_verified_at, phone_proof_revision::int as proof
                                from app.app_accounts where id = ${w.waiting.accountId}`;
    expect(acc).toMatchObject({ verified_phone_e164: w.m.phone, proof: 1 });
    expect(acc?.['phone_verified_at']).toBeInstanceOf(Date);
    expect(await bindings(w.b, w.waiting.accountId)).toEqual([
      expect.objectContaining({ member_id: w.m.memberId, verified_phone_e164: w.m.phone, proof: 1 }),
    ]);
    expect(await stateOf(w.requestId)).toMatchObject({
      state: 'approved',
      member_id: w.m.memberId,
      decided_by_staff_id: w.staff.staffId,
      decided_role: 'receptionist',
    });
    const events = await deskEvents(w.waiting.accountId);
    expect(events.filter((e) => e['event_kind'] === 'desk_bind')).toEqual([
      expect.objectContaining({
        actor_role: 'receptionist',
        actor_staff_id: w.staff.staffId,
        actor_user_id: w.staff.accountId,
        actor_session_id: w.staff.sessionId,
        member_id: w.m.memberId,
        registry_id: w.m.registryId,
      }),
    ]);
    // the member's session predates the new proof revision, yet it is admitted by the live binding
    expect(await admit(w.b, w.waiting)).toMatchObject({ state: 'admitted', member_id: w.m.memberId });
    expect(await list(w.b, w.staff)).toHaveLength(0);
  });

  it('needs a receptionist or manager with write access', async () => {
    const w = await world();
    const readOnly = await seedStaffActor(w.b, 'receptionist', { write: false });
    const trainer = await seedStaffActor(w.b, 'trainer', { write: true });
    await expectRule(approve(w.b, readOnly, w.requestId, w.m.memberId), 'STAFF_GRANT_REQUIRED');
    await expectRule(approve(w.b, trainer, w.requestId, w.m.memberId), 'STAFF_GRANT_REQUIRED');
    await expectRule(approve(w.b, await seedMemberActor(w.b), w.requestId, w.m.memberId), 'STAFF_GRANT_REQUIRED');
    expect((await stateOf(w.requestId))?.['state']).toBe('open');
    const manager = await seedStaffActor(w.b, 'manager', { write: true });
    expect((await approve(w.b, manager, w.requestId, w.m.memberId)).state).toBe('approved');
    expect((await deskEvents(w.waiting.accountId)).find((e) => e['event_kind'] === 'desk_bind')).toMatchObject({
      actor_role: 'manager',
      actor_staff_id: manager.staffId,
    });
  });

  it("another branch's request, an unknown request and a decided request are DESK_REQUEST_CLOSED", async () => {
    const w = await world();
    const other = await seedBranchIn(w.b.orgId);
    const otherStaff = await seedStaffActor(other, 'receptionist', { write: true });
    await expectRule(approve(other, otherStaff, w.requestId, w.m.memberId), 'DESK_REQUEST_CLOSED');
    await expectRule(approve(w.b, w.staff, randomUUID(), w.m.memberId), 'DESK_REQUEST_CLOSED');
    await approve(w.b, w.staff, w.requestId, w.m.memberId);
    await expectRule(approve(w.b, w.staff, w.requestId, w.m.memberId), 'DESK_REQUEST_CLOSED');
  });

  it('two concurrent approvals: exactly one succeeds and the other is DESK_REQUEST_CLOSED', async () => {
    const w = await world();
    const second = await seedStaffActor(w.b, 'manager', { write: true });
    const first = connect();
    const late = connect();
    try {
      const [lateBackend] = await late`select pg_backend_pid() as pid`;
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      let firstApproved!: () => void;
      const locked = new Promise<void>((resolve) => (firstApproved = resolve));
      const run = (sql: ReturnType<typeof connect>, staff: Actor, hold: boolean) =>
        sql.begin(async (tx) => {
          await tx`SET LOCAL ROLE app_api`;
          await applyApiContext(tx, ctxOf(w.b, staff));
          const [r] = await tx`select app.desk_request_approve(${w.requestId}::uuid, ${w.m.memberId}::uuid, null::uuid) as r`;
          if (hold) {
            // the approval has run and holds its locks; the second approver starts before this commits
            firstApproved();
            await gate;
          }
          return r?.['r'];
        });
      const p1 = run(first, w.staff, true);
      await locked;
      const p2 = run(late, second, false);
      // wait until the second approval is really blocked on the first one's row lock
      const deadline = Date.now() + 10_000;
      for (;;) {
        const [act] = await owner`select wait_event_type from pg_stat_activity where pid = ${lateBackend!['pid'] as number}`;
        if (act?.['wait_event_type'] === 'Lock') break;
        if (Date.now() > deadline) throw new Error('second approval never blocked on the first');
        await new Promise((r) => setTimeout(r, 25));
      }
      release();
      const settled = await Promise.allSettled([p1, p2]);
      expect(settled.filter((s) => s.status === 'fulfilled')).toHaveLength(1);
      const failed = settled.filter((s): s is PromiseRejectedResult => s.status === 'rejected');
      expect(failed).toHaveLength(1);
      expect(failed[0]!.reason).toMatchObject({ code: 'P0001', message: 'DESK_REQUEST_CLOSED' });
    } finally {
      await first.end({ timeout: 1 });
      await late.end({ timeout: 1 });
    }
    expect(await bindings(w.b, w.waiting.accountId)).toHaveLength(1);
    expect((await deskEvents(w.waiting.accountId)).filter((e) => e['event_kind'] === 'desk_bind')).toHaveLength(1);
  });

  it('a request the member withdrew is DESK_REQUEST_CLOSED', async () => {
    const w = await world();
    await withdraw(w.b, w.waiting);
    await expectRule(approve(w.b, w.staff, w.requestId, w.m.memberId), 'DESK_REQUEST_CLOSED');
    expect((await stateOf(w.requestId))?.['state']).toBe('withdrawn');
    expect(await bindings(w.b, w.waiting.accountId)).toHaveLength(0);
  });

  it('a disabled account is DESK_REQUEST_CLOSED', async () => {
    const w = await world();
    await owner`update app.app_accounts set access_state = 'disabled' where id = ${w.waiting.accountId}`;
    await expectRule(approve(w.b, w.staff, w.requestId, w.m.memberId), 'DESK_REQUEST_CLOSED');
  });

  it('a phone no longer registered to a registered member is PHONE_NOT_REGISTERED', async () => {
    const w = await world();
    await owner`update app.member_records set admission_state = 'revoked' where id = ${w.m.memberId}`;
    await expectRule(approve(w.b, w.staff, w.requestId, w.m.memberId), 'PHONE_NOT_REGISTERED');
    expect(await bindings(w.b, w.waiting.accountId)).toHaveLength(0);
    expect((await stateOf(w.requestId))?.['state']).toBe('open');
  });

  it('a registry entry re-pointed after the list was shown is VERSION_CONFLICT and binds nothing', async () => {
    const w = await world();
    const shown = (await list(w.b, w.staff))[0]!;
    expect(shown.member_id).toBe(w.m.memberId);
    // the number is now registered to a different member
    const other = await registered(w.b);
    const tmp = randomPhone();
    await owner.begin(async (tx) => {
      await tx`update app.member_records set phone_e164 = ${tmp} where id = ${w.m.memberId}`;
      await tx`update app.phone_registry set phone_e164 = ${tmp} where member_id = ${w.m.memberId}`;
      await tx`update app.member_records set phone_e164 = ${w.m.phone} where id = ${other.memberId}`;
      await tx`update app.phone_registry set phone_e164 = ${w.m.phone} where member_id = ${other.memberId}`;
    });
    await expectRule(approve(w.b, w.staff, w.requestId, shown.member_id!), 'VERSION_CONFLICT');
    expect(await bindings(w.b, w.waiting.accountId)).toHaveLength(0);
    const [acc] = await owner`select verified_phone_e164 from app.app_accounts where id = ${w.waiting.accountId}`;
    expect(acc?.['verified_phone_e164']).toBeNull();
    expect((await stateOf(w.requestId))?.['state']).toBe('open');
    // shown the new row, the staff member sees the other member
    expect((await list(w.b, w.staff))[0]!.member_id).toBe(other.memberId);
  });

  it('a phone another account verified first is PHONE_ALREADY_BOUND and binds nothing', async () => {
    const w = await world();
    const rival = await seedVerifiedActor(w.m.phone);
    await expectRule(approve(w.b, w.staff, w.requestId, w.m.memberId), 'PHONE_ALREADY_BOUND');
    expect(await bindings(w.b, w.waiting.accountId)).toHaveLength(0);
    const [acc] = await owner`select verified_phone_e164 from app.app_accounts where id = ${w.waiting.accountId}`;
    expect(acc?.['verified_phone_e164']).toBeNull();
    expect((await stateOf(w.requestId))?.['state']).toBe('open');
    // a disabled rival no longer holds the number
    await owner`update app.app_accounts set access_state = 'disabled' where id = ${rival.accountId}`;
    expect((await approve(w.b, w.staff, w.requestId, w.m.memberId)).state).toBe('approved');
  });

  it('a member already bound to another account is IDENTITY_BINDING_CONFLICT and rolls everything back', async () => {
    const w = await world();
    const holder = await seedAccount();
    await owner`insert into app.member_auth_bindings
      (organization_id, branch_id, member_id, account_id, verified_phone_e164, phone_proof_revision, registry_revision, bound_at)
      values (${w.b.orgId}, ${w.b.branchId}, ${w.m.memberId}, ${holder}, ${randomPhone()}, 1, 1, now())`;
    await expectRule(approve(w.b, w.staff, w.requestId, w.m.memberId), 'IDENTITY_BINDING_CONFLICT');
    const [acc] = await owner`select verified_phone_e164 from app.app_accounts where id = ${w.waiting.accountId}`;
    expect(acc?.['verified_phone_e164']).toBeNull();
    expect((await stateOf(w.requestId))?.['state']).toBe('open');
  });
});

describe('app.desk_request_approve, staff subjects (D203)', () => {
  it('lists staff_id and staff_name for a phone recorded for an active, granted, unlinked staff member', async () => {
    const b = await seedBranch();
    const phone = randomPhone();
    const staffId = await unlinkedStaff(b, phone);
    await open(b, await waitingActor(), phone);
    await open(b, await waitingActor(), randomPhone());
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
    for (const p of phones) await open(b, await waitingActor(), p);
    const rows = await list(b, await seedStaffActor(b, 'receptionist'));
    expect(rows).toHaveLength(3);
    for (const r of rows) expect(r).toMatchObject({ staff_id: null, staff_name: null });
  });

  it('lists the staff member linked to the requesting account, but not one linked to another account', async () => {
    const b = await seedBranch();
    const own = await waitingActor();
    const phone = randomPhone();
    const staffId = await unlinkedStaff(b, phone);
    await owner`update app.staff_members set account_id = ${own.accountId} where id = ${staffId}`;
    await open(b, own, phone);
    const other = await seedStaffActor(b, 'trainer');
    await open(b, await waitingActor(), other.phone!);
    const rows = await list(b, await seedStaffActor(b, 'receptionist'));
    expect(rows[0]).toMatchObject({ staff_id: staffId });
    expect(rows[1]).toMatchObject({ staff_id: null });
  });

  it('a staff-only phone sets the verified phone, binds no member, audits, and does not link the staff member', async () => {
    const b = await seedBranch();
    const phone = randomPhone();
    const staffId = await unlinkedStaff(b, phone);
    const waiting = await waitingActor();
    await open(b, waiting, phone);
    const [row] = await owner`select id from app.desk_verification_requests where account_id = ${waiting.accountId}`;
    const requestId = row?.['id'] as string;
    const desk = await seedStaffActor(b, 'receptionist', { write: true });

    expect(await approve(b, desk, requestId, null, staffId)).toEqual({ state: 'approved', member_id: null, staff_id: staffId });

    expect(await proofOf(waiting.accountId)).toMatchObject({ verified_phone_e164: phone, proof: 1 });
    expect(await bindings(b, waiting.accountId)).toHaveLength(0);
    const [req] = await owner`select state, member_id, phone_proof_revision::int as proof
                                from app.desk_verification_requests where id = ${requestId}`;
    expect(req).toMatchObject({ state: 'approved', member_id: null, proof: 1 });
    const [sm] = await owner`select account_id from app.staff_members where id = ${staffId}`;
    expect(sm?.['account_id']).toBeNull();
    expect(await staffAudit(staffId)).toEqual([
      expect.objectContaining({
        subject_kind: 'staff_member',
        action: 'desk_phone_verified',
        actor_role: 'receptionist',
        actor_staff_id: desk.staffId,
        actor_user_id: desk.accountId,
        actor_session_id: desk.sessionId,
        organization_id: b.orgId,
        branch_id: b.branchId,
      }),
    ]);
    // no member audit row: only the request event exists
    expect((await deskEvents(waiting.accountId)).map((e) => e['event_kind'])).toEqual(['desk_request']);
  });

  it('after a staff-only approval the requesting session is admitted to pending, not PHONE_NOT_VERIFIED', async () => {
    const b = await seedBranch();
    const phone = randomPhone();
    const staffId = await unlinkedStaff(b, phone);
    const waiting = await waitingActor();
    await open(b, waiting, phone);
    const [row] = await owner`select id from app.desk_verification_requests where account_id = ${waiting.accountId}`;
    const desk = await seedStaffActor(b, 'receptionist', { write: true });
    await approve(b, desk, row?.['id'] as string, null, staffId);

    expect(await admit(b, waiting)).toMatchObject({ state: 'pending' });
    expect(await bindings(b, waiting.accountId)).toHaveLength(0);
    // the desk approval proves the phone for the account's other sessions too (as account_phone_proven does)
    const other = await seedSession(waiting.accountId);
    await owner`update app.session_access set phone_proof_revision = 0 where id = ${other}`;
    expect(await admit(b, { ...waiting, sessionId: other })).toMatchObject({ state: 'pending' });
  });

  it('a phone that is both a member and a staff phone binds the member and verifies the phone once', async () => {
    const b = await seedBranch();
    const m = await registered(b);
    const staffId = await unlinkedStaff(b, m.phone);
    const waiting = await waitingActor();
    await open(b, waiting, m.phone);
    const [row] = await owner`select id from app.desk_verification_requests where account_id = ${waiting.accountId}`;
    const desk = await seedStaffActor(b, 'manager', { write: true });
    expect((await list(b, desk))[0]).toMatchObject({ member_id: m.memberId, staff_id: staffId });

    expect(await approve(b, desk, row?.['id'] as string, m.memberId, staffId)).toEqual({
      state: 'approved',
      member_id: m.memberId,
      staff_id: staffId,
    });
    expect(await proofOf(waiting.accountId)).toMatchObject({ verified_phone_e164: m.phone, proof: 1 });
    expect(await bindings(b, waiting.accountId)).toEqual([
      expect.objectContaining({ member_id: m.memberId, proof: 1 }),
    ]);
    expect((await deskEvents(waiting.accountId)).filter((e) => e['event_kind'] === 'desk_bind')).toHaveLength(1);
    expect(await staffAudit(staffId)).toHaveLength(1);
    const [sm] = await owner`select account_id from app.staff_members where id = ${staffId}`;
    expect(sm?.['account_id']).toBeNull();
  });

  it('a staff member linked to a different account is PHONE_ALREADY_BOUND and changes nothing', async () => {
    const b = await seedBranch();
    const linked = await seedStaffActor(b, 'trainer');
    const waiting = await waitingActor();
    await open(b, waiting, linked.phone!);
    const [row] = await owner`select id from app.desk_verification_requests where account_id = ${waiting.accountId}`;
    const requestId = row?.['id'] as string;
    const desk = await seedStaffActor(b, 'receptionist', { write: true });
    expect((await list(b, desk))[0]).toMatchObject({ member_id: null, staff_id: null });
    await expectRule(approve(b, desk, requestId, null, null), 'PHONE_ALREADY_BOUND');
    expect((await proofOf(waiting.accountId))?.['verified_phone_e164']).toBeNull();
    expect((await stateOf(requestId))?.['state']).toBe('open');
  });

  it('a staff member linked to the requesting account itself is an acceptable subject', async () => {
    const b = await seedBranch();
    const phone = randomPhone();
    const waiting = await waitingActor();
    const staffId = await unlinkedStaff(b, phone);
    await owner`update app.staff_members set account_id = ${waiting.accountId} where id = ${staffId}`;
    await open(b, waiting, phone);
    const [row] = await owner`select id from app.desk_verification_requests where account_id = ${waiting.accountId}`;
    const desk = await seedStaffActor(b, 'receptionist', { write: true });
    expect((await approve(b, desk, row?.['id'] as string, null, staffId)).state).toBe('approved');
  });

  it('no registered member and no staff subject is still PHONE_NOT_REGISTERED', async () => {
    const b = await seedBranch();
    const waiting = await waitingActor();
    await open(b, waiting, randomPhone());
    const [row] = await owner`select id from app.desk_verification_requests where account_id = ${waiting.accountId}`;
    const desk = await seedStaffActor(b, 'receptionist', { write: true });
    await expectRule(approve(b, desk, row?.['id'] as string, null, null), 'PHONE_NOT_REGISTERED');
  });

  it('the staff subject shown must be the current one, else VERSION_CONFLICT and nothing is written', async () => {
    const b = await seedBranch();
    const phone = randomPhone();
    const staffId = await unlinkedStaff(b, phone);
    const waiting = await waitingActor();
    await open(b, waiting, phone);
    const [row] = await owner`select id from app.desk_verification_requests where account_id = ${waiting.accountId}`;
    const requestId = row?.['id'] as string;
    const desk = await seedStaffActor(b, 'receptionist', { write: true });
    await expectRule(approve(b, desk, requestId, null, randomUUID()), 'VERSION_CONFLICT');
    await expectRule(approve(b, desk, requestId, null, null), 'VERSION_CONFLICT');
    await expectRule(approve(b, desk, requestId, randomUUID(), staffId), 'VERSION_CONFLICT');
    expect((await proofOf(waiting.accountId))?.['verified_phone_e164']).toBeNull();
    expect((await stateOf(requestId))?.['state']).toBe('open');
  });

  it('a member shown alone while a staff subject now exists is VERSION_CONFLICT', async () => {
    const w = await world();
    await unlinkedStaff(w.b, w.m.phone);
    await expectRule(approve(w.b, w.staff, w.requestId, w.m.memberId, null), 'VERSION_CONFLICT');
    expect((await stateOf(w.requestId))?.['state']).toBe('open');
  });

  it('approving your own request is FORBIDDEN', async () => {
    const b = await seedBranch();
    const phone = randomPhone();
    const desk = await seedStaffActor(b, 'receptionist', { write: true });
    // an account that holds an open request and a receptionist grant at once: unreachable through the API today
    await owner`insert into app.desk_verification_requests (organization_id, branch_id, account_id, phone_e164)
                values (${b.orgId}, ${b.branchId}, ${desk.accountId}, ${phone})`;
    const [row] = await owner`select id from app.desk_verification_requests where account_id = ${desk.accountId}`;
    const staffId = await unlinkedStaff(b, phone);
    await expectRule(approve(b, desk, row?.['id'] as string, null, staffId), 'FORBIDDEN');
    expect((await stateOf(row?.['id'] as string))?.['state']).toBe('open');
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
    await expectRule(approve(w.b, w.staff, w.requestId, w.m.memberId), 'DESK_REQUEST_CLOSED');
    expect(await list(w.b, w.staff)).toHaveLength(0);
    // the member may ask again
    await open(w.b, w.waiting, w.m.phone);
    expect(await list(w.b, w.staff)).toHaveLength(1);
  });

  it('is refused for a trainer', async () => {
    const w = await world();
    const trainer = await seedStaffActor(w.b, 'trainer', { write: true });
    await expectRule(decline(w.b, trainer, w.requestId), 'STAFF_GRANT_REQUIRED');
  });
});

describe('exposure', () => {
  const sigs = [
    'app.desk_request_open(uuid,text)',
    'app.desk_request_withdraw()',
    'app.desk_request_mine()',
    'app.desk_requests_open()',
    'app.desk_request_approve(uuid,uuid,uuid)',
    'app.desk_request_decline(uuid)',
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

// --- Plan 13, Task 3: review minors -------------------------------------------------------------------------

const accountCtx = (a: Actor): ApiContext => ({ orgId: '', branchId: '', actor: { ...a, role: 'account' } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Runs `fn` as the actor in a transaction that stays open after `fn` until `release()`; resolves once `fn` ran. */
async function holding<T>(ctx: ApiContext, fn: (tx: Parameters<Parameters<typeof asApi>[1]>[0]) => Promise<T>) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  let entered!: () => void;
  const inside = new Promise<void>((resolve) => (entered = resolve));
  const done = asApi(ctx, async (tx) => {
    const v = await fn(tx);
    entered();
    await gate;
    return v;
  });
  done.catch(() => entered());
  await inside;
  return { release, done };
}

/** Waits (bounded) until some backend running a statement matching `like` waits on a lock of this kind. */
async function waitParked(like: string, event?: 'advisory'): Promise<void> {
  const deadline = Date.now() + 10_000;
  for (;;) {
    const rows = await owner`
      select 1 from pg_stat_activity
       where wait_event_type = 'Lock' and query like ${like}
         and (${event ?? null}::text is null or wait_event = ${event ?? null})`;
    if (rows.length > 0) return;
    if (Date.now() > deadline) throw new Error(`no backend parked on a lock for ${like}`);
    await sleep(25);
  }
}

const backdate = (requestId: string, hours = 25) =>
  owner`update app.desk_verification_requests set created_at = now() - make_interval(hours => ${hours})
         where id = ${requestId}`;

/** A verified phone_attach challenge of the account, as the API leaves it after a correct code. */
async function attachChallenge(a: Actor, phone: string): Promise<string> {
  const id = randomUUID();
  await owner`
    insert into app.phone_challenges
      (id, account_id, session_id, purpose, branch_id, phone_e164, state, expires_at, resend_after, updated_at)
    values (${id}, ${a.accountId}, ${a.sessionId}, 'phone_attach', null, ${phone}, 'verified',
            now() + interval '5 minutes', now(), now())`;
  return id;
}
const attach = (a: Actor, challengeId: string) =>
  asApi(accountCtx(a), async (tx) => {
    const [r] = await tx`select app.complete_phone_attach(${challengeId}::uuid) as rev`;
    return Number(r?.['rev']);
  });
const phoneOf = async (accountId: string) =>
  (await owner`select verified_phone_e164 as p from app.app_accounts where id = ${accountId}`)[0]?.['p'] as string | null;

describe('one phone, one holder: the per-phone lock (minor 1)', () => {
  it('an approval first: the attach on the same phone waits, then answers PHONE_ALREADY_BOUND', async () => {
    const w = await world();
    const other = await waitingActor();
    const challengeId = await attachChallenge(other, w.m.phone);
    const held = await holding(ctxOf(w.b, w.staff), async (tx) => {
      await tx`select app.desk_request_approve(${w.requestId}::uuid, ${w.m.memberId}::uuid, null::uuid)`;
    });
    const outcome = expectRule(attach(other, challengeId), 'PHONE_ALREADY_BOUND');
    await waitParked('%complete_phone_attach%', 'advisory');
    held.release();
    await held.done;
    await outcome;
    expect(await phoneOf(w.waiting.accountId)).toBe(w.m.phone);
    expect(await phoneOf(other.accountId)).toBeNull();
  });

  it('an attach first: the approval on the same phone waits, then answers PHONE_ALREADY_BOUND', async () => {
    const w = await world();
    const other = await waitingActor();
    const challengeId = await attachChallenge(other, w.m.phone);
    const held = await holding(accountCtx(other), async (tx) => {
      await tx`select app.complete_phone_attach(${challengeId}::uuid)`;
    });
    const outcome = expectRule(approve(w.b, w.staff, w.requestId, w.m.memberId), 'PHONE_ALREADY_BOUND');
    await waitParked('%desk_request_approve%', 'advisory');
    held.release();
    await held.done;
    await outcome;
    expect(await phoneOf(other.accountId)).toBe(w.m.phone);
    expect(await phoneOf(w.waiting.accountId)).toBeNull();
    expect((await stateOf(w.requestId))?.['state']).toBe('open');
  });

  it('an attach of a number another enabled account holds is refused even without a race', async () => {
    const w = await world();
    await approve(w.b, w.staff, w.requestId, w.m.memberId);
    const other = await waitingActor();
    await expectRule(attach(other, await attachChallenge(other, w.m.phone)), 'PHONE_ALREADY_BOUND');
  });
});

describe('request expiry: 24 hours (minor 4)', () => {
  it('the staff list hides an expired request', async () => {
    const w = await world();
    expect(await list(w.b, w.staff)).toHaveLength(1);
    await backdate(w.requestId);
    expect(await list(w.b, w.staff)).toHaveLength(0);
  });

  it('a request just inside the window is still listed', async () => {
    const w = await world();
    await backdate(w.requestId, 23);
    expect(await list(w.b, w.staff)).toHaveLength(1);
  });

  it('the member sees an expired request as expired, with its time, and can open a new one', async () => {
    const w = await world();
    expect(await mine(w.b, w.waiting)).not.toBeNull();
    await backdate(w.requestId);
    const got = (await mine(w.b, w.waiting)) as unknown as Record<string, unknown>;
    const [row] = await owner`select created_at from app.desk_verification_requests where id = ${w.requestId}`;
    expect(Object.keys(got).sort()).toEqual(['requested_at', 'state']);
    expect(got['state']).toBe('expired');
    expect(new Date(got['requested_at'] as string).getTime()).toBe((row?.['created_at'] as Date).getTime());
    expect(await open(w.b, w.waiting, w.m.phone)).toMatchObject({ state: 'open' });
    expect(await mine(w.b, w.waiting)).toMatchObject({ state: 'open' });
  });

  it('approve and decline answer DESK_REQUEST_CLOSED and change nothing', async () => {
    const w = await world();
    await backdate(w.requestId);
    await expectRule(approve(w.b, w.staff, w.requestId, w.m.memberId), 'DESK_REQUEST_CLOSED');
    await expectRule(decline(w.b, w.staff, w.requestId), 'DESK_REQUEST_CLOSED');
    expect((await stateOf(w.requestId))?.['state']).toBe('open');
    expect(await phoneOf(w.waiting.accountId)).toBeNull();
    expect(await bindings(w.b, w.waiting.accountId)).toHaveLength(0);
  });

  it('opening a new request withdraws the expired one', async () => {
    const w = await world();
    await backdate(w.requestId);
    await open(w.b, w.waiting, w.m.phone);
    expect((await stateOf(w.requestId))?.['state']).toBe('withdrawn');
    expect(await list(w.b, w.staff)).toHaveLength(1);
  });

  it('a successful phone attach withdraws the account open request', async () => {
    const w = await world();
    await attach(w.waiting, await attachChallenge(w.waiting, w.m.phone));
    expect((await stateOf(w.requestId))?.['state']).toBe('withdrawn');
    expect(await list(w.b, w.staff)).toHaveLength(0);
  });
});

describe('app.desk_request_withdraw tells the truth (minor 5)', () => {
  it('answers DESK_REQUEST_CLOSED when there is nothing open: never opened, withdrawn twice, decided', async () => {
    const b = await seedBranch();
    const a = await waitingActor();
    await expectRule(withdraw(b, a), 'DESK_REQUEST_CLOSED');
    await open(b, a, randomPhone());
    await withdraw(b, a);
    await expectRule(withdraw(b, a), 'DESK_REQUEST_CLOSED');
    const w = await world();
    await decline(w.b, w.staff, w.requestId);
    await expectRule(withdraw(w.b, w.waiting), 'DESK_REQUEST_CLOSED');
  });

  it('an expired request is not open either', async () => {
    const w = await world();
    await backdate(w.requestId);
    await expectRule(withdraw(w.b, w.waiting), 'DESK_REQUEST_CLOSED');
  });

  it('a withdraw that waits behind a concurrent approval answers DESK_REQUEST_CLOSED, not success', async () => {
    const w = await world();
    const held = await holding(ctxOf(w.b, w.staff), async (tx) => {
      await tx`select app.desk_request_approve(${w.requestId}::uuid, ${w.m.memberId}::uuid, null::uuid)`;
    });
    const outcome = expectRule(withdraw(w.b, w.waiting), 'DESK_REQUEST_CLOSED');
    await waitParked('%desk_request_withdraw%');
    held.release();
    await held.done;
    await outcome;
    expect((await stateOf(w.requestId))?.['state']).toBe('approved');
  });
});

describe('app.desk_request_mine states (minor 9c)', () => {
  it('an open request carries state open', async () => {
    const w = await world();
    expect(await mine(w.b, w.waiting)).toMatchObject({ state: 'open', phone_e164: w.m.phone, branch_id: w.b.branchId });
  });

  it('a request declined within 24 hours reads as declined, with its decision time', async () => {
    const w = await world();
    await decline(w.b, w.staff, w.requestId);
    const got = (await mine(w.b, w.waiting)) as unknown as Record<string, unknown>;
    const [row] = await owner`select decided_at from app.desk_verification_requests where id = ${w.requestId}`;
    expect(Object.keys(got).sort()).toEqual(['decided_at', 'state']);
    expect(got['state']).toBe('declined');
    expect(new Date(got['decided_at'] as string).getTime()).toBe((row?.['decided_at'] as Date).getTime());
  });

  it('a decline older than 24 hours is gone', async () => {
    const w = await world();
    await decline(w.b, w.staff, w.requestId);
    await owner`update app.desk_verification_requests set decided_at = now() - interval '25 hours' where id = ${w.requestId}`;
    expect(await mine(w.b, w.waiting)).toBeNull();
  });

  it('a newer open request replaces the declined one; a newer withdrawn one hides it', async () => {
    const w = await world();
    await decline(w.b, w.staff, w.requestId);
    await open(w.b, w.waiting, w.m.phone);
    expect(await mine(w.b, w.waiting)).toMatchObject({ state: 'open' });
    await withdraw(w.b, w.waiting);
    expect(await mine(w.b, w.waiting)).toBeNull();
  });

  it('is null once the account has a verified phone, declined or not', async () => {
    const w = await world();
    await decline(w.b, w.staff, w.requestId);
    await attach(w.waiting, await attachChallenge(w.waiting, randomPhone()));
    expect(await mine(w.b, w.waiting)).toBeNull();
  });
});

// --- Plan 13 fix pass ---------------------------------------------------------------------------------------

/** Waits (bounded) until backend `pid` is blocked by backend `by`. */
async function waitBlockedBy(pid: number, by: number): Promise<void> {
  const deadline = Date.now() + 10_000;
  for (;;) {
    const [r] = await owner`select ${by}::int = any(pg_blocking_pids(${pid}::int)) as blocked`;
    if (r?.['blocked'] === true) return;
    if (Date.now() > deadline) throw new Error(`backend ${pid} is not blocked by ${by}`);
    await sleep(25);
  }
}

/**
 * Waits (bounded) until backend `attach` queues behind backend `hold` ('ordered'), or `hold` queues behind
 * `attach` or the attach already finished ('raced'). desk_request_open updates the account row, so when it commits the new row version is
 * free and either waiter may lock it first.
 */
async function accountQueueOrder(attach: number, hold: number, attachDone: () => boolean): Promise<'ordered' | 'raced'> {
  const deadline = Date.now() + 10_000;
  for (;;) {
    const [r] = await owner`
      select ${hold}::int = any(pg_blocking_pids(${attach}::int)) as ordered,
             ${attach}::int = any(pg_blocking_pids(${hold}::int)) as raced`;
    if (r?.['ordered'] === true) return 'ordered';
    if (r?.['raced'] === true || attachDone()) return 'raced';
    if (Date.now() > deadline) throw new Error(`backends ${attach} and ${hold} never queued on the account row`);
    await sleep(25);
  }
}

/** One attempt at the F1 interleaving; 'raced' when the attach took the account row first (scenario not formed). */
async function attachVsReplacedRequest(): Promise<'checked' | 'raced'> {
  const w = await world();
  const second = await registered(w.b);
  const attachPhone = randomPhone();
  const challengeId = await attachChallenge(w.waiting, attachPhone);
  const pids: Record<string, number> = {};

  // conn1: the member opens a replacement request (holds the old request and the account, uncommitted).
  const replacing = await holding(ctxOf(w.b, w.waiting), async (tx) => {
    const [p] = await tx`select pg_backend_pid() as pid`;
    pids['open'] = p?.['pid'] as number;
    await tx`select app.desk_request_open(${w.b.branchId}::uuid, ${second.phone})`;
  });
  // conn2: the phone attach parks on the old request.
  const attaching = asApi(accountCtx(w.waiting), async (tx) => {
    const [p] = await tx`select pg_backend_pid() as pid`;
    pids['attach'] = p?.['pid'] as number;
    await tx`select app.complete_phone_attach(${challengeId}::uuid)`;
  });
  let attachDone = false;
  void attaching.then(
    () => (attachDone = true),
    () => (attachDone = true),
  );
  while (pids['attach'] === undefined) await sleep(10);
  await waitBlockedBy(pids['attach'], pids['open']!);
  // conn4: queues for the account row behind conn1, so that conn2 usually queues behind conn4 once conn1 commits.
  const c4 = connect();
  const [p4] = await c4`select pg_backend_pid() as pid`;
  pids['hold'] = p4?.['pid'] as number;
  let releaseHold!: () => void;
  const holdGate = new Promise<void>((resolve) => (releaseHold = resolve));
  const holdingAccount = c4.begin(async (tx) => {
    await tx`select 1 from app.app_accounts where id = ${w.waiting.accountId} for update`;
    await holdGate;
  });
  try {
    await waitBlockedBy(pids['hold']!, pids['open']!);
    replacing.release();
    await replacing.done;
    if ((await accountQueueOrder(pids['attach']!, pids['hold']!, () => attachDone)) === 'raced') {
      await attaching.catch(() => undefined);
      return 'raced';
    }

    // conn3: staff approve the new request; they take it and then queue for the account row behind conn2 and conn4.
    const [r2] = await owner`
      select id from app.desk_verification_requests where account_id = ${w.waiting.accountId} and state = 'open'`;
    expect(r2).toBeDefined();
    const approving = asApi(ctxOf(w.b, w.staff), async (tx) => {
      const [p] = await tx`select pg_backend_pid() as pid`;
      pids['approve'] = p?.['pid'] as number;
      await tx`select app.desk_request_approve(${r2?.['id']}::uuid, ${second.memberId}::uuid, null::uuid)`;
    });
    while (pids['approve'] === undefined) await sleep(10);
    await waitBlockedBy(pids['approve'], pids['attach']!);

    releaseHold();
    await holdingAccount;
    const settled = await Promise.allSettled([attaching, approving]);
    const codes = settled.map((s) => (s.status === 'rejected' ? (s.reason as { code?: string }).code : 'ok'));
    expect(codes).not.toContain('40P01');
    expect(settled[0]?.status).toBe('fulfilled');
    expect(settled[1]).toMatchObject({ status: 'rejected', reason: { message: 'DESK_REQUEST_CLOSED' } });

    // Exactly one verified phone outcome: the attach. The new request is never approved and is not offered.
    expect(await phoneOf(w.waiting.accountId)).toBe(attachPhone);
    expect(await bindings(w.b, w.waiting.accountId)).toHaveLength(0);
    expect((await stateOf(r2?.['id'] as string))?.['state']).toBe('open');
    expect(await list(w.b, w.staff)).toHaveLength(0);
    expect(await mine(w.b, w.waiting)).toBeNull();
    return 'checked';
  } finally {
    releaseHold();
    await holdingAccount.catch(() => undefined);
    await c4.end();
  }
}

describe('attach vs a replaced request: no deadlock (fix pass F1)', () => {
  it('an attach that waited on a replaced request leaves the new request alone and the approval of it does not deadlock', async () => {
    // The lock queue on the account row is a race (see accountQueueOrder); retry on fresh data until it forms.
    for (let attempt = 1; attempt <= 8; attempt++) {
      if ((await attachVsReplacedRequest()) === 'checked') return;
    }
    throw new Error('the attach took the account row first in all 8 attempts; the interleaving never formed');
  }, 120_000);
});
