import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  seedBranch,
  seedBranchIn,
  seedMember,
  registerPhone,
  seedMemberActor,
  seedSession,
  seedStaffActor,
  seedAccount,
  randomPhone,
  type Actor,
  type Branch,
} from '../../../tests/integration/db/support/fixtures.js';
import { testApp, tokenFor } from './support/harness.js';

const { app, db } = testApp();
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

async function whoami(actor: Actor, branchId: string, role?: string, extra: Record<string, string> = {}) {
  const headers: Record<string, string> = {
    authorization: `Bearer ${await tokenFor(actor)}`,
    ...extra,
  };
  if (role !== undefined) headers['x-acting-role'] = role;
  return app.request(`/api/v1/branches/${branchId}/whoami`, { headers });
}

async function expectProblem(res: Response, status: number, code: string) {
  expect(res.status).toBe(status);
  expect(res.headers.get('content-type')).toMatch(/^application\/problem\+json/);
  expect(((await res.json()) as { code: string }).code).toBe(code);
}

let branch: Branch;
async function fixtureBranch(): Promise<Branch> {
  branch ??= await seedBranch();
  return branch;
}

describe('X-Acting-Role header', () => {
  it('branch route without header → 400 ACTING_ROLE_REQUIRED', async () => {
    const b = await fixtureBranch();
    const m = await seedMemberActor(b);
    await expectProblem(await whoami(m, b.branchId), 400, 'ACTING_ROLE_REQUIRED');
  });

  it.each(['manager,trainer', 'manager, trainer', 'Manager', 'account', 'operator', 'admin', ''])(
    'invalid or ambiguous value %j → 400 ACTING_ROLE_REQUIRED',
    async (value) => {
      const b = await fixtureBranch();
      const mgr = await seedStaffActor(b, 'manager', { write: true });
      await expectProblem(await whoami(mgr, b.branchId, value), 400, 'ACTING_ROLE_REQUIRED');
    },
  );

  it('a duplicated header is ambiguous → 400', async () => {
    const b = await fixtureBranch();
    const mgr = await seedStaffActor(b, 'manager', { write: true });
    const headers = new Headers({ authorization: `Bearer ${await tokenFor(mgr)}` });
    headers.append('x-acting-role', 'manager');
    headers.append('x-acting-role', 'manager');
    const res = await app.request(`/api/v1/branches/${b.branchId}/whoami`, { headers });
    await expectProblem(res, 400, 'ACTING_ROLE_REQUIRED');
  });

  it('account routes need no X-Acting-Role and ignore one', async () => {
    const m = await seedMemberActor(await fixtureBranch());
    const res = await app.request('/api/v1/me/_whoami', {
      headers: { authorization: `Bearer ${await tokenFor(m)}`, 'x-acting-role': 'manager' },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { actor: { role: string; orgId?: string } } };
    expect(body.data.actor.role).toBe('account');
    expect(body.data.actor.orgId).toBeUndefined();
  });
});

describe('acting-role resolution', () => {
  it('claimed role without grant is denied', async () => {
    const b = await fixtureBranch();
    const member = await seedMemberActor(b);
    await expectProblem(await whoami(member, b.branchId, 'manager'), 403, 'STAFF_GRANT_REQUIRED');
    // A pure account with no staff or member rows at all.
    const accountId = await seedAccount();
    const bare: Actor = { accountId, sessionId: await seedSession(accountId), role: 'account' };
    for (const role of ['manager', 'trainer', 'consultant', 'receptionist']) {
      await expectProblem(await whoami(bare, b.branchId, role), 403, 'STAFF_GRANT_REQUIRED');
    }
  });

  it('a grant for another role, another branch or another org does not carry over', async () => {
    const b = await fixtureBranch();
    const trainer = await seedStaffActor(b, 'trainer');
    await expectProblem(await whoami(trainer, b.branchId, 'manager'), 403, 'STAFF_GRANT_REQUIRED');
    const sameOrgOther = await seedBranchIn(b.orgId);
    await expectProblem(await whoami(trainer, sameOrgOther.branchId, 'trainer'), 403, 'STAFF_GRANT_REQUIRED');
    const otherOrg = await seedBranch();
    await expectProblem(await whoami(trainer, otherOrg.branchId, 'trainer'), 403, 'STAFF_GRANT_REQUIRED');
  });

  it('revoked grant and disabled staff member are denied as missing grants', async () => {
    const b = await fixtureBranch();
    const revoked = await seedStaffActor(b, 'consultant');
    expect((await whoami(revoked, b.branchId, 'consultant')).status).toBe(200);
    await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${revoked.staffId!}`;
    await expectProblem(await whoami(revoked, b.branchId, 'consultant'), 403, 'STAFF_GRANT_REQUIRED');

    const disabled = await seedStaffActor(b, 'receptionist');
    expect((await whoami(disabled, b.branchId, 'receptionist')).status).toBe(200);
    await owner`update app.staff_members set state = 'disabled' where id = ${disabled.staffId!}`;
    await expectProblem(await whoami(disabled, b.branchId, 'receptionist'), 403, 'STAFF_GRANT_REQUIRED');
  });

  it('D202: a staff session that never stepped up is authorized when the verified phone matches', async () => {
    const b = await fixtureBranch();
    const staff = await seedStaffActor(b, 'receptionist');
    expect((await whoami(staff, b.branchId, 'receptionist')).status).toBe(200);
  });

  it('D202: a verified phone that differs from the staff phone → 403 STAFF_PHONE_MISMATCH, at once', async () => {
    const b = await fixtureBranch();
    const staff = await seedStaffActor(b, 'manager', { write: true });
    expect((await whoami(staff, b.branchId, 'manager')).status).toBe(200);
    await owner`update app.staff_members set phone_e164 = ${randomPhone()} where id = ${staff.staffId!}`;
    await expectProblem(await whoami(staff, b.branchId, 'manager'), 403, 'STAFF_PHONE_MISMATCH');
    const other = await seedStaffActor(b, 'manager', { write: true, staffPhone: randomPhone() });
    await expectProblem(await whoami(other, b.branchId, 'manager'), 403, 'STAFF_PHONE_MISMATCH');
  });

  it('a staff account whose phone mismatches the staff phone still acts as a member: 200 for member reads, 403 for staff', async () => {
    const b = await fixtureBranch();
    const staff = await seedStaffActor(b, 'manager', { write: true, staffPhone: randomPhone() });
    // the same account is also a member of the branch (bound with its own verified phone)
    const { memberId } = await seedMember(b, { phone: staff.phone! });
    await registerPhone(b, memberId);
    await owner`
      insert into app.member_auth_bindings
        (organization_id, branch_id, member_id, account_id, verified_phone_e164, phone_proof_revision,
         registry_revision, bound_at)
      values (${b.orgId}, ${b.branchId}, ${memberId}, ${staff.accountId}, ${staff.phone!}, 1, 1, now())`;
    const token = await tokenFor(staff);
    const meRes = await app.request('/api/v1/me', { headers: { authorization: `Bearer ${token}` } });
    expect(meRes.status).toBe(200);
    expect((await whoami(staff, b.branchId, 'member')).status).toBe(200);
    await expectProblem(await whoami(staff, b.branchId, 'manager'), 403, 'STAFF_PHONE_MISMATCH');
  });

  it('D202: no verified phone → 403 PHONE_NOT_VERIFIED', async () => {
    const b = await fixtureBranch();
    const staff = await seedStaffActor(b, 'manager', { write: true, phone: null, staffPhone: randomPhone() });
    await expectProblem(await whoami(staff, b.branchId, 'manager'), 403, 'PHONE_NOT_VERIFIED');
  });

  it('a missing grant is reported as a grant problem even when the phone does not match', async () => {
    const b = await fixtureBranch();
    const trainer = await seedStaffActor(b, 'trainer', { staffPhone: randomPhone() });
    await expectProblem(await whoami(trainer, b.branchId, 'manager'), 403, 'STAFF_GRANT_REQUIRED');
  });

  it('member without binding → 403 ADMISSION_REQUIRED', async () => {
    const b = await fixtureBranch();
    const accountId = await seedAccount();
    const pending: Actor = { accountId, sessionId: await seedSession(accountId), role: 'account' };
    await expectProblem(await whoami(pending, b.branchId, 'member'), 403, 'ADMISSION_REQUIRED');
  });

  it('member with a revoked binding, or bound in another branch → 403 ADMISSION_REQUIRED', async () => {
    const b = await fixtureBranch();
    const m = await seedMemberActor(b);
    expect((await whoami(m, b.branchId, 'member')).status).toBe(200);
    const other = await seedBranchIn(b.orgId);
    await expectProblem(await whoami(m, other.branchId, 'member'), 403, 'ADMISSION_REQUIRED');
    await owner`update app.member_auth_bindings set revoked_at = now(), revocation_reason = 'test' where account_id = ${m.accountId}`;
    await expectProblem(await whoami(m, b.branchId, 'member'), 403, 'ADMISSION_REQUIRED');
  });

  it('unknown branch id → 404 NOT_FOUND', async () => {
    const m = await seedMemberActor(await fixtureBranch());
    await expectProblem(await whoami(m, randomUUID(), 'member'), 404, 'NOT_FOUND');
    await expectProblem(await whoami(m, 'not-a-uuid', 'member'), 404, 'NOT_FOUND');
  });

  it('valid member → 200 with role member', async () => {
    const b = await fixtureBranch();
    const m = await seedMemberActor(b);
    const res = await whoami(m, b.branchId, 'member');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { actor: Record<string, unknown> } };
    expect(body.data.actor).toEqual({
      accountId: m.accountId,
      sessionId: m.sessionId,
      role: 'member',
      orgId: b.orgId,
      branchId: b.branchId,
      viewerLang: 'he',
    });
  });

  it.each(['trainer', 'consultant', 'receptionist', 'manager'] as const)(
    'valid %s → 200',
    async (role) => {
      const b = await fixtureBranch();
      const staff = await seedStaffActor(b, role);
      const res = await whoami(staff, b.branchId, role);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { data: { actor: { role: string; orgId: string; branchId: string } } };
      expect(body.data.actor).toMatchObject({ role, orgId: b.orgId, branchId: b.branchId });
    },
  );

  it('the org comes from the branch, never from a header', async () => {
    const mine = await fixtureBranch();
    const theirs = await seedBranch();
    const mgr = await seedStaffActor(mine, 'manager', { write: true });
    const res = await whoami(mgr, theirs.branchId, 'manager', {
      'x-org-id': mine.orgId,
      'x-organization-id': mine.orgId,
    });
    await expectProblem(res, 403, 'STAFF_GRANT_REQUIRED');
  });

  it('a bound member cannot claim a staff role', async () => {
    const b = await fixtureBranch();
    const m = await seedMemberActor(b);
    await expectProblem(await whoami(m, b.branchId, 'trainer'), 403, 'STAFF_GRANT_REQUIRED');
  });
});
