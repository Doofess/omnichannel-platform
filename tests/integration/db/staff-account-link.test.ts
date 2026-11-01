import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { type ApiContext, asApi, expectRule, owner } from './support/db.js';
import {
  randomPhone,
  registerPhone,
  seedAccount,
  seedBranch,
  seedBranchIn,
  seedMember,
  seedSession,
  seedStaffActor,
  seedVerifiedActor,
  type Actor,
  type Branch,
} from './support/fixtures.js';

// Plan 30, Task 8 (D306, D167): an `invited` staff row is linked to the account that verifies its phone, by the
// WhatsApp code or at the desk, and when it is created for an account that already verified the phone.

type StaffState = 'invited' | 'active' | 'disabled';

/** A staff row of the branch's organization with a live grant here, in the given state, with no account. */
async function staffRow(b: Branch, phone: string, state: StaffState = 'invited', role = 'trainer'): Promise<string> {
  const id = randomUUID();
  await owner.begin(async (tx) => {
    await tx`
      insert into app.staff_members (id, organization_id, display_name, state, phone_e164)
      values (${id}, ${b.orgId}, ${'staff-' + id}, ${state}, ${phone})`;
    await tx`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${b.orgId}, ${b.branchId}, ${id}, ${role}, true, true)`;
  });
  return id;
}

const rowOf = async (id: string) =>
  (
    await owner`select state, account_id, version::int as version from app.staff_members where id = ${id}`
  )[0] as { state: string; account_id: string | null; version: number };
const linkedAudit = (staffId: string) =>
  owner`select subject_kind, action, actor_role, actor_user_id, branch_id, before_redacted, after_redacted
          from app.audit_log where subject_id = ${staffId} and action = 'staff.linked'`;
const phoneOf = async (accountId: string) =>
  (await owner`select verified_phone_e164 as p from app.app_accounts where id = ${accountId}`)[0]?.['p'] as string | null;

/** An account with a session and no verified phone. */
async function waitingActor(): Promise<Actor> {
  const accountId = await seedAccount();
  return { accountId, sessionId: await seedSession(accountId), role: 'account' };
}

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
const accountCtx = (a: Actor): ApiContext => ({ orgId: '', branchId: '', actor: { ...a, role: 'account' } });
const attach = (a: Actor, phone: string) =>
  attachChallenge(a, phone).then((challengeId) =>
    asApi(accountCtx(a), async (tx) => {
      const [r] = await tx`select app.complete_phone_attach(${challengeId}::uuid) as rev`;
      return Number(r?.['rev']);
    }),
  );

describe('app.complete_phone_attach links invited staff (D306)', () => {
  it('an invited row becomes active and linked, with its grants and a staff.linked audit row', async () => {
    const b = await seedBranch();
    const phone = randomPhone();
    const id = await staffRow(b, phone);
    const a = await waitingActor();
    const before = await rowOf(id);

    await attach(a, phone);

    expect(await rowOf(id)).toEqual({ state: 'active', account_id: a.accountId, version: before.version + 1 });
    expect(await owner`select role from app.staff_role_grants where staff_id = ${id} and revoked_at is null`).toHaveLength(1);
    const audit = await linkedAudit(id);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      subject_kind: 'staff',
      action: 'staff.linked',
      actor_role: 'system',
      actor_user_id: a.accountId,
      branch_id: b.branchId,
    });
    expect(audit[0]?.['after_redacted']).toMatchObject({ account_id: a.accountId, state: 'active' });
    // no phone anywhere in the audit payload
    expect(JSON.stringify(audit[0])).not.toContain(phone.slice(4));
  });

  it('links the invited rows of every organization that recorded the phone', async () => {
    const b1 = await seedBranch();
    const b2 = await seedBranch();
    const phone = randomPhone();
    const [s1, s2] = [await staffRow(b1, phone), await staffRow(b2, phone, 'invited', 'receptionist')];
    const a = await waitingActor();
    await attach(a, phone);
    expect((await rowOf(s1)).account_id).toBe(a.accountId);
    expect((await rowOf(s2)).account_id).toBe(a.accountId);
    expect((await rowOf(s2)).state).toBe('active');
  });

  it('a disabled row is not reactivated and an active unlinked row is left alone', async () => {
    const [bd, ba, bi] = [await seedBranch(), await seedBranch(), await seedBranch()];
    const phone = randomPhone();
    const disabled = await staffRow(bd, phone, 'disabled');
    const active = await staffRow(ba, phone, 'active');
    const invited = await staffRow(bi, phone);
    const a = await waitingActor();
    await attach(a, phone);
    expect(await rowOf(disabled)).toMatchObject({ state: 'disabled', account_id: null });
    expect(await rowOf(active)).toMatchObject({ state: 'active', account_id: null });
    expect(await rowOf(invited)).toMatchObject({ state: 'active', account_id: a.accountId });
    expect(await linkedAudit(disabled)).toHaveLength(0);
    expect(await linkedAudit(active)).toHaveLength(0);
  });

  it('a row already linked to the same account is a no-op: same version, no second audit row', async () => {
    const b = await seedBranch();
    const phone = randomPhone();
    const id = await staffRow(b, phone);
    const a = await waitingActor();
    await attach(a, phone);
    const linked = await rowOf(id);
    await attach(a, phone); // the same phone again is allowed (it changes nothing)
    expect(await rowOf(id)).toEqual(linked);
    expect(await linkedAudit(id)).toHaveLength(1);
  });

  it('a row linked to another account is STAFF_PHONE_TAKEN and the whole attach rolls back', async () => {
    const [b1, b2] = [await seedBranch(), await seedBranch()];
    const phone = randomPhone();
    const taken = await staffRow(b1, phone);
    const invited = await staffRow(b2, phone);
    const owning = await seedAccount();
    await owner`update app.staff_members set account_id = ${owning}, state = 'active' where id = ${taken}`;
    const b = await waitingActor();
    const [proof] = await owner`select phone_proof_revision::int as p from app.app_accounts where id = ${b.accountId}`;
    const challengeId = await attachChallenge(b, phone);

    await expectRule(
      asApi(accountCtx(b), (tx) => tx`select app.complete_phone_attach(${challengeId}::uuid)`),
      'STAFF_PHONE_TAKEN',
    );

    expect(await phoneOf(b.accountId)).toBeNull();
    const [after] = await owner`select phone_proof_revision::int as p from app.app_accounts where id = ${b.accountId}`;
    expect(after?.['p']).toBe(proof?.['p']);
    expect(await rowOf(invited)).toMatchObject({ state: 'invited', account_id: null });
    expect(await rowOf(taken)).toMatchObject({ account_id: owning });
    expect(await linkedAudit(invited)).toHaveLength(0);
  });

  it('an account that already has a staff row in the organization gets STAFF_PHONE_TAKEN, not a unique violation', async () => {
    const b = await seedBranch();
    const phone = randomPhone();
    const invited = await staffRow(b, phone);
    // the account is already linked to another staff row of the same organization (a different phone)
    const a = await waitingActor();
    const other = await staffRow(b, randomPhone(), 'active');
    await owner`update app.staff_members set account_id = ${a.accountId} where id = ${other}`;
    const challengeId = await attachChallenge(a, phone);

    await expectRule(
      asApi(accountCtx(a), (tx) => tx`select app.complete_phone_attach(${challengeId}::uuid)`),
      'STAFF_PHONE_TAKEN',
    );

    expect(await phoneOf(a.accountId)).toBeNull();
    expect(await rowOf(invited)).toMatchObject({ state: 'invited', account_id: null });
  });
});

describe('app.desk_request_approve links invited staff (D306, D203)', () => {
  const deskCtx = (b: Branch, actor: Actor): ApiContext => ({ orgId: b.orgId, branchId: b.branchId, actor });

  /** A registered member with a phone, a waiting account with an open request for it, and a receptionist. */
  async function world(b: Branch, phone = randomPhone()) {
    const { memberId } = await seedMember(b, { phone });
    await registerPhone(b, memberId);
    const waiting = await waitingActor();
    await asApi(deskCtx(b, waiting), (tx) => tx`select app.desk_request_open(${b.branchId}::uuid, ${phone})`);
    const [req] = await owner`select id from app.desk_verification_requests where account_id = ${waiting.accountId}`;
    const desk = await seedStaffActor(b, 'receptionist', { write: true });
    return { phone, memberId, waiting, desk, requestId: req?.['id'] as string };
  }
  const approve = (b: Branch, desk: Actor, requestId: string, memberId: string, staffId: string | null = null) =>
    asApi(deskCtx(b, desk), (tx) => tx`select app.desk_request_approve(${requestId}::uuid, ${memberId}::uuid, ${staffId}::uuid)`);

  it('links the invited rows holding the approved phone, in this and in another organization', async () => {
    const b = await seedBranch();
    const other = await seedBranch();
    const w = await world(b);
    const here = await staffRow(b, w.phone);
    const there = await staffRow(other, w.phone, 'invited', 'consultant');

    await approve(b, w.desk, w.requestId, w.memberId);

    expect(await phoneOf(w.waiting.accountId)).toBe(w.phone);
    expect(await rowOf(here)).toMatchObject({ state: 'active', account_id: w.waiting.accountId });
    expect(await rowOf(there)).toMatchObject({ state: 'active', account_id: w.waiting.accountId });
    expect(await linkedAudit(here)).toHaveLength(1);
  });

  it('a row linked to another account is STAFF_PHONE_TAKEN: nothing is verified and the request stays open', async () => {
    const [b, other] = [await seedBranch(), await seedBranch()];
    const w = await world(b);
    const invited = await staffRow(b, w.phone);
    const taken = await staffRow(other, w.phone, 'disabled');
    await owner`update app.staff_members set account_id = ${await seedAccount()} where id = ${taken}`;

    await expectRule(approve(b, w.desk, w.requestId, w.memberId), 'STAFF_PHONE_TAKEN');

    expect(await phoneOf(w.waiting.accountId)).toBeNull();
    expect(await rowOf(invited)).toMatchObject({ state: 'invited', account_id: null });
    const [req] = await owner`select state from app.desk_verification_requests where id = ${w.requestId}`;
    expect(req?.['state']).toBe('open');
    expect(await owner`select 1 from app.member_auth_bindings where account_id = ${w.waiting.accountId}`).toHaveLength(0);
  });

  it('an active unlinked staff row is still not linked by approval (D203)', async () => {
    const b = await seedBranch();
    const w = await world(b);
    const active = await staffRow(b, w.phone, 'active');
    await approve(b, w.desk, w.requestId, w.memberId, active);
    expect(await rowOf(active)).toMatchObject({ state: 'active', account_id: null });
  });
});

describe('app.link_staff_for_phone (create-time link)', () => {
  const ctxOf = (b: Branch, actor: Actor): ApiContext => ({ orgId: b.orgId, branchId: b.branchId, actor });
  const linkFor = (b: Branch, actor: Actor, phone: string) =>
    asApi(ctxOf(b, actor), async (tx) => {
      const [r] = await tx`select app.link_staff_for_phone(${phone}) as n`;
      return Number(r?.['n']);
    });

  it('links the caller organization rows to the enabled account holding the phone, and no other organization', async () => {
    const b = await seedBranch();
    const other = await seedBranch();
    const manager = await seedStaffActor(b, 'manager', { write: true });
    const holder = await seedVerifiedActor();
    const mine = await staffRow(b, holder.phone);
    const theirs = await staffRow(other, holder.phone);

    expect(await linkFor(b, manager, holder.phone)).toBe(1);

    expect(await rowOf(mine)).toMatchObject({ state: 'active', account_id: holder.accountId });
    expect(await rowOf(theirs)).toMatchObject({ state: 'invited', account_id: null });
    expect(await linkedAudit(mine)).toHaveLength(1);
    // a second call finds nothing to link
    expect(await linkFor(b, manager, holder.phone)).toBe(0);
  });

  it('links nothing when no account holds the phone, or the holder is disabled', async () => {
    const b = await seedBranch();
    const manager = await seedStaffActor(b, 'manager', { write: true });
    const phone = randomPhone();
    const id = await staffRow(b, phone);
    expect(await linkFor(b, manager, phone)).toBe(0);
    const holder = await seedVerifiedActor(phone);
    await owner`update app.app_accounts set access_state = 'disabled' where id = ${holder.accountId}`;
    expect(await linkFor(b, manager, phone)).toBe(0);
    expect(await rowOf(id)).toMatchObject({ state: 'invited', account_id: null });
  });

  it('needs staff.admin: a trainer, receptionist, consultant or fitness manager is FORBIDDEN and nothing links', async () => {
    const b = await seedBranch();
    const holder = await seedVerifiedActor();
    const id = await staffRow(b, holder.phone);
    for (const role of ['trainer', 'receptionist', 'consultant', 'fitness_manager'] as const) {
      const actor = await seedStaffActor(b, role, { write: true });
      await expectRule(linkFor(b, actor, holder.phone), 'FORBIDDEN');
    }
    // an account with no staff grant at all
    await expectRule(linkFor(b, await waitingActor(), holder.phone), 'FORBIDDEN');
    expect(await rowOf(id)).toMatchObject({ state: 'invited', account_id: null });
  });

  it('a row of the organization linked to another account is STAFF_PHONE_TAKEN', async () => {
    const b = await seedBranch();
    const manager = await seedStaffActor(b, 'manager', { write: true });
    const holder = await seedVerifiedActor();
    const id = await staffRow(b, holder.phone, 'active');
    await owner`update app.staff_members set account_id = ${await seedAccount()} where id = ${id}`;
    await expectRule(linkFor(b, manager, holder.phone), 'STAFF_PHONE_TAKEN');
  });

  it('works for a second branch of the same organization (the org is the scope)', async () => {
    const b = await seedBranch();
    const b2 = await seedBranchIn(b.orgId);
    const manager = await seedStaffActor(b2, 'manager', { write: true });
    const holder = await seedVerifiedActor();
    const id = await staffRow(b, holder.phone);
    expect(await linkFor(b2, manager, holder.phone)).toBe(1);
    expect((await rowOf(id)).account_id).toBe(holder.accountId);
  });
});

describe('link functions: exposure and self-guard', () => {
  const sigs = [
    'app.link_staff_by_phone(uuid,text)',
    'app.link_staff_rows(uuid,text,uuid)',
    'app.link_staff_for_phone(text)',
  ];

  it('are security definer with an empty search_path, executable by app_api and not by PUBLIC, anon, authenticated', async () => {
    for (const sig of sigs) {
      const [r] = await owner`
        select has_function_privilege('app_api', p.oid, 'EXECUTE') as api,
               has_function_privilege('anon', p.oid, 'EXECUTE') as anon,
               has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated,
               has_function_privilege('service_role', p.oid, 'EXECUTE') as service_role,
               coalesce(p.proacl::text ~ '(^\\{|,)=X', false) as pub,
               p.prosecdef as definer, p.proconfig as config
          from pg_proc p where p.oid = ${sig}::regprocedure`;
      expect({ ...r }, sig).toMatchObject({ api: true, anon: false, authenticated: false, service_role: false, pub: false, definer: true });
      expect(r?.['config'], sig).toContain('search_path=""');
    }
  });

  // rls.test.ts requires every app function to be executable by app_api, so these cannot be owner-only. The guard
  // that replaces it: an account is only ever linked to rows of the phone it has itself verified.
  it('app_api calling the worker directly links an account only to the phone it verified', async () => {
    const b = await seedBranch();
    const victimPhone = randomPhone();
    const id = await staffRow(b, victimPhone);
    const attacker = await seedVerifiedActor(); // verified a different phone
    const stranger = await waitingActor(); // verified nothing
    for (const actor of [attacker, stranger]) {
      const n = await asApi(
        { orgId: b.orgId, branchId: b.branchId, actor: { ...actor, role: 'account' } },
        async (tx) => (await tx`select app.link_staff_by_phone(${actor.accountId}::uuid, ${victimPhone}) as n`)[0]?.['n'],
      );
      expect(Number(n)).toBe(0);
      const m = await asApi(
        { orgId: b.orgId, branchId: b.branchId, actor: { ...actor, role: 'account' } },
        async (tx) => (await tx`select app.link_staff_rows(${actor.accountId}::uuid, ${victimPhone}, ${b.orgId}::uuid) as n`)[0]?.['n'],
      );
      expect(Number(m)).toBe(0);
    }
    expect(await rowOf(id)).toMatchObject({ state: 'invited', account_id: null });
  });
});
