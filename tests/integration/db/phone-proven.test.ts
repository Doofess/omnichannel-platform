import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { asApi, expectRule, owner, type ApiContext } from './support/db.js';
import {
  randomPhone,
  registerPhone,
  seedAccount,
  seedBranch,
  seedMember,
  seedSession,
  seedStaff,
  seedStaffActor,
  seedVerifiedActor,
  type Actor,
  type Branch,
} from './support/fixtures.js';

// app.account_phone_proven(): the session's proof revision is current, or the account has an approved desk request
// that produced the current revision for the verified phone. A member binding alone no longer proves a session.

const ctxOf = (a: Actor): ApiContext => ({ orgId: '', branchId: '', actor: { ...a, role: 'account' } });

const proven = (a: Actor): Promise<boolean> =>
  asApi(ctxOf(a), async (tx) => {
    const [r] = await tx`select app.account_phone_proven() as v`;
    return r?.['v'] as boolean;
  });

/** A second session of the account, at the account's current proof revision (a fresh sign-in after the proof). */
async function oldSession(a: { accountId: string }, atRevision: number): Promise<Actor> {
  const sessionId = await seedSession(a.accountId);
  await owner`update app.session_access set phone_proof_revision = ${atRevision} where id = ${sessionId}`;
  return { accountId: a.accountId, sessionId, role: 'account' };
}

/**
 * An account waiting at the desk, with a session at revision 0 and an open `attach` request for `phone`. Plan R removed
 * the functions that opened and approved such requests, so the state is seeded through the owner connection; the
 * function under test (app.account_phone_proven) still reads approved requests.
 */
async function waiting(b: Branch, phone: string) {
  const accountId = await seedAccount();
  const sessionId = await seedSession(accountId);
  const actor: Actor = { accountId, sessionId, role: 'account' };
  const [row] = await owner`
    insert into app.desk_verification_requests (organization_id, branch_id, account_id, phone_e164, kind, state)
    values (${b.orgId}, ${b.branchId}, ${accountId}, ${phone}, 'attach', 'open')
    returning id`;
  return { actor, requestId: row?.['id'] as string };
}

/** What the removed desk approval left behind: the account holds the phone at a new proof revision, and the request is approved at it. */
async function approve(b: Branch, requestId: string, memberId: string | null, staffId: string | null) {
  const staff = await seedStaffActor(b, 'receptionist', { write: true });
  const [req] = await owner`select account_id, phone_e164 from app.desk_verification_requests where id = ${requestId}`;
  const [acc] = await owner`
    update app.app_accounts
       set verified_phone_e164 = ${req?.['phone_e164'] as string}, phone_verified_at = now(),
           phone_proof_revision = phone_proof_revision + 1
     where id = ${req?.['account_id'] as string}
    returning phone_proof_revision::int as rev`;
  await owner`
    update app.desk_verification_requests
       set state = 'approved', member_id = ${memberId}, subject_staff_id = ${staffId}, phone_proof_revision = ${acc?.['rev'] as number},
           decided_by_staff_id = ${staff.staffId!}, decided_role = 'receptionist', decided_session_id = ${staff.sessionId},
           decided_at = now()
     where id = ${requestId}`;
}

describe('app.account_phone_proven', () => {
  it('no session: UNAUTHENTICATED', async () => {
    await expectRule(
      asApi({ orgId: '', branchId: '', actor: { accountId: '', sessionId: '', role: 'account' } }, async (tx) => {
        await tx`select app.account_phone_proven()`;
      }),
      'UNAUTHENTICATED',
    );
  });

  it('an account with no verified phone is not proven', async () => {
    const accountId = await seedAccount();
    expect(await proven({ accountId, sessionId: await seedSession(accountId), role: 'account' })).toBe(false);
  });

  it('a code-verified session is proven, an older session of the account is not', async () => {
    const a = await seedVerifiedActor();
    expect(await proven(a)).toBe(true);
    const old = await oldSession(a, 0);
    expect(await proven(old)).toBe(false);
  });

  it('a later same-phone code verify on another session proves that session only', async () => {
    const a = await seedVerifiedActor();
    const other = await oldSession(a, 0);
    // the other session verifies the same phone by code: the account revision moves and that session follows it
    await owner`update app.app_accounts set phone_proof_revision = phone_proof_revision + 1 where id = ${a.accountId}`;
    await owner`update app.session_access set phone_proof_revision = 2 where id = ${other.sessionId}`;
    expect(await proven(other)).toBe(true);
    expect(await proven(a)).toBe(false);
  });

  it('a member approved at the desk is proven on the session that predates the approval', async () => {
    const b = await seedBranch();
    const phone = randomPhone();
    const { memberId } = await seedMember(b, { phone });
    await registerPhone(b, memberId);
    const w = await waiting(b, phone);
    expect(await proven(w.actor)).toBe(false);
    await approve(b, w.requestId, memberId, null);
    expect(await proven(w.actor)).toBe(true);
  });

  it('a staff member approved at the desk is proven on the session that predates the approval', async () => {
    const b = await seedBranch();
    const phone = randomPhone();
    const staffId = await seed(b, phone);
    const w = await waiting(b, phone);
    expect(await proven(w.actor)).toBe(false);
    await approve(b, w.requestId, null, staffId);
    expect(await proven(w.actor)).toBe(true);
  });

  it('a phone change after the desk approval makes the old session unproven', async () => {
    const b = await seedBranch();
    const phone = randomPhone();
    const { memberId } = await seedMember(b, { phone });
    await registerPhone(b, memberId);
    const w = await waiting(b, phone);
    await approve(b, w.requestId, memberId, null);
    expect(await proven(w.actor)).toBe(true);
    // recovery moves the account to another number: a new revision, and a different verified phone
    await owner`
      update app.app_accounts
         set verified_phone_e164 = ${randomPhone()}, phone_proof_revision = phone_proof_revision + 1
       where id = ${w.actor.accountId}`;
    expect(await proven(w.actor)).toBe(false);
  });

  it('an approved request for another phone than the verified one does not prove the session', async () => {
    const b = await seedBranch();
    const phone = randomPhone();
    const { memberId } = await seedMember(b, { phone });
    await registerPhone(b, memberId);
    const w = await waiting(b, phone);
    await approve(b, w.requestId, memberId, null);
    // same revision, but the verified phone is now someone else's number
    await owner`update app.app_accounts set verified_phone_e164 = ${randomPhone()} where id = ${w.actor.accountId}`;
    expect(await proven(w.actor)).toBe(false);
  });

  it('a live member binding without a desk approval no longer proves an old session', async () => {
    const b = await seedBranch();
    const phone = randomPhone();
    const { memberId } = await seedMember(b, { phone });
    await registerPhone(b, memberId);
    const accountId = await seedAccount();
    await owner`
      update app.app_accounts set verified_phone_e164 = ${phone}, phone_verified_at = now(), phone_proof_revision = 1
       where id = ${accountId}`;
    await owner`
      insert into app.member_auth_bindings
        (organization_id, branch_id, member_id, account_id, verified_phone_e164, phone_proof_revision,
         registry_revision, bound_at)
      values (${b.orgId}, ${b.branchId}, ${memberId}, ${accountId}, ${phone}, 1, 1, now())`;
    expect(await proven({ accountId, sessionId: await seedSession(accountId), role: 'account' })).toBe(true);
    expect(await proven(await oldSession({ accountId }, 0))).toBe(false);
  });
});

/** An active staff member with a live grant and the phone, not linked to any account. */
async function seed(b: Branch, phone: string): Promise<string> {
  const id = await seedStaff(b.orgId, phone);
  await owner`
    insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
    values (${b.orgId}, ${b.branchId}, ${id}, 'trainer', true, false)`;
  return id;
}

describe('backfill of plan-12 desk approvals', () => {
  // The migration backfills approved requests that predate phone_proof_revision. The test runs the migration's own
  // statement (between the markers) against a row shaped like a plan-12 approval.
  const sqlText = readFileSync(
    new URL('../../../supabase/migrations/20261024000300_desk_minors.sql', import.meta.url),
    'utf8',
  );
  const backfill = /-- backfill:begin\n([\s\S]*?)-- backfill:end/.exec(sqlText)?.[1];

  it('the migration carries the backfill statement', () => {
    expect(backfill).toBeTruthy();
  });

  it('a NULL-revision approved row proves the old session once backfilled, and the statement is idempotent', async () => {
    const b = await seedBranch();
    const phone = randomPhone();
    const { memberId } = await seedMember(b, { phone });
    await registerPhone(b, memberId);
    const w = await waiting(b, phone);
    await approve(b, w.requestId, memberId, null);
    // shape it like a plan-12 approval: no stored proof revision
    await owner`update app.desk_verification_requests set phone_proof_revision = null where id = ${w.requestId}`;
    expect(await proven(w.actor)).toBe(false);

    await owner.unsafe(backfill!);
    const [row] = await owner`
      select r.phone_proof_revision::int as rev, a.phone_proof_revision::int as acc
        from app.desk_verification_requests r join app.app_accounts a on a.id = r.account_id
       where r.id = ${w.requestId}`;
    expect(row?.['rev']).toBe(row?.['acc']);
    expect(await proven(w.actor)).toBe(true);

    await owner.unsafe(backfill!);
    const [again] = await owner`select phone_proof_revision::int as rev from app.desk_verification_requests where id = ${w.requestId}`;
    expect(again?.['rev']).toBe(row?.['rev']);
  });

  it('leaves an approved row alone when the verified phone differs from the request phone', async () => {
    const b = await seedBranch();
    const phone = randomPhone();
    const { memberId } = await seedMember(b, { phone });
    await registerPhone(b, memberId);
    const w = await waiting(b, phone);
    await approve(b, w.requestId, memberId, null);
    await owner`update app.desk_verification_requests set phone_proof_revision = null where id = ${w.requestId}`;
    await owner`update app.app_accounts set verified_phone_e164 = ${randomPhone()} where id = ${w.actor.accountId}`;
    await owner.unsafe(backfill!);
    const [row] = await owner`select phone_proof_revision from app.desk_verification_requests where id = ${w.requestId}`;
    expect(row?.['phone_proof_revision']).toBeNull();
  });
});

