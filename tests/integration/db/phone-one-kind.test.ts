import { randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import { afterEach, describe, expect, it } from 'vitest';
import { asApi, connect, expectRule, owner } from './support/db.js';
import {
  nextClientNumber,
  operatorActor,
  randomPhone,
  seedBranch,
  seedBranchIn,
  seedImportBatch,
  seedMember,
  seedStaff,
} from './support/fixtures.js';

// D473, revised by D500 from the organization to the branch: one phone number is in a branch's member pool or its staff
// pool, never both. The guard is app.guard_phone_one_kind; only live records (a member record that is not revoked or
// hidden, a staff row that is not disabled with a live grant in the branch and access on) hold the number against the
// other kind (ruling 13). phone-pools.test.ts covers hiding, restoring and the access-off rows.

/** A staff member of the organization with a live grant in the branch: in its staff pool. */
async function staffIn(b: { orgId: string; branchId: string }, phone: string): Promise<string> {
  const staffId = await seedStaff(b.orgId, phone);
  await owner`
    insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
    values (${b.orgId}, ${b.branchId}, ${staffId}, 'trainer', true, false)`;
  return staffId;
}

const setState = (staffId: string, state: string) => owner`update app.staff_members set state = ${state} where id = ${staffId}`;
const setAdmission = (memberId: string, state: string) =>
  owner`update app.member_records set admission_state = ${state} where id = ${memberId}`;

describe('phone_one_kind: one phone, one kind per branch', () => {
  it('a member record with a staff pool phone of the branch raises PHONE_IS_STAFF; another branch of the organization is free', async () => {
    const b = await seedBranch();
    const other = await seedBranchIn(b.orgId);
    const phone = randomPhone();
    await staffIn(b, phone);
    await expectRule(seedMember(b, { phone }), 'PHONE_IS_STAFF');
    expect(await owner`select 1 from app.member_records where branch_id = ${b.branchId} and phone_e164 = ${phone}`).toHaveLength(0);
    await seedMember(other, { phone });
    expect(await owner`select 1 from app.member_records where branch_id = ${other.branchId} and phone_e164 = ${phone}`).toHaveLength(1);
  });

  it('a staff grant in the branch of a client with that phone raises PHONE_IS_CLIENT; a branch without that client is free', async () => {
    const b = await seedBranch();
    const other = await seedBranchIn(b.orgId);
    const here = randomPhone();
    const there = randomPhone();
    await seedMember(b, { phone: here });
    await seedMember(other, { phone: there });
    await expectRule(staffIn(b, here), 'PHONE_IS_CLIENT');
    await expectRule(staffIn(other, there), 'PHONE_IS_CLIENT');
    expect(await owner`select 1 from app.staff_role_grants g join app.staff_members s on s.id = g.staff_id where g.organization_id = ${b.orgId} and s.phone_e164 in (${here}, ${there})`).toHaveLength(0);
    // a client of the other branch does not block staff here
    const [leftover] = await owner`select id from app.staff_members where organization_id = ${b.orgId} and phone_e164 = ${there}`;
    await owner`insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write) values (${b.orgId}, ${b.branchId}, ${leftover?.['id'] as string}, 'trainer', true, false)`;
    expect(await owner`select 1 from app.staff_role_grants where branch_id = ${b.branchId} and staff_id = ${leftover?.['id'] as string}`).toHaveLength(1);
  });

  it('changing a staff phone to a member phone raises PHONE_IS_CLIENT, as the owner', async () => {
    const b = await seedBranch();
    const memberPhone = randomPhone();
    await seedMember(b, { phone: memberPhone });
    const staffId = await staffIn(b, randomPhone());
    await expectRule(owner`update app.staff_members set phone_e164 = ${memberPhone} where id = ${staffId}`, 'PHONE_IS_CLIENT');
  });

  it('changing a member phone to a staff phone raises PHONE_IS_STAFF, as the owner', async () => {
    const b = await seedBranch();
    const staffPhone = randomPhone();
    await staffIn(b, staffPhone);
    const { memberId } = await seedMember(b);
    await expectRule(owner`update app.member_records set phone_e164 = ${staffPhone} where id = ${memberId}`, 'PHONE_IS_STAFF');
  });

  it('a disabled staff row does not block a client with its phone, and a revoked member record does not block staff with its phone', async () => {
    const b = await seedBranch();
    const staffPhone = randomPhone();
    const staffId = await staffIn(b, staffPhone);
    await setState(staffId, 'disabled');
    const { memberId } = await seedMember(b, { phone: staffPhone });
    expect(memberId).toBeTruthy();

    const memberPhone = randomPhone();
    const revoked = await seedMember(b, { phone: memberPhone });
    await setAdmission(revoked.memberId, 'revoked');
    const newStaff = await staffIn(b, memberPhone);
    expect(newStaff).toBeTruthy();
  });

  it('re-enabling a disabled staff row whose phone a live member record holds raises PHONE_IS_CLIENT, and restoring a revoked member record whose phone a live staff row holds raises PHONE_IS_STAFF', async () => {
    const b = await seedBranch();

    const sharedA = randomPhone();
    const staffId = await staffIn(b, sharedA);
    await setState(staffId, 'disabled');
    await seedMember(b, { phone: sharedA });
    await expectRule(setState(staffId, 'active'), 'PHONE_IS_CLIENT');
    await expectRule(setState(staffId, 'invited'), 'PHONE_IS_CLIENT');
    expect((await owner`select state from app.staff_members where id = ${staffId}`)[0]!['state']).toBe('disabled');

    const sharedB = randomPhone();
    const { memberId } = await seedMember(b, { phone: sharedB });
    await setAdmission(memberId, 'revoked');
    await staffIn(b, sharedB);
    await expectRule(setAdmission(memberId, 'registered'), 'PHONE_IS_STAFF');
    expect((await owner`select admission_state from app.member_records where id = ${memberId}`)[0]!['admission_state']).toBe('revoked');
  });

  it('a staff row with a NULL phone never collides', async () => {
    const b = await seedBranch();
    await seedMember(b);
    await seedStaff(b.orgId, null);
    await seedStaff(b.orgId, null);
    const staffId = await seedStaff(b.orgId, randomPhone());
    await owner`update app.staff_members set display_name = 'renamed' where id = ${staffId}`;
  });

  it('the same phone is a client in one organization and staff in another', async () => {
    const a = await seedBranch();
    const c = await seedBranch();
    const phone = randomPhone();
    await seedMember(a, { phone });
    await seedStaff(c.orgId, phone);
    expect(await owner`select 1 from app.staff_members where organization_id = ${c.orgId} and phone_e164 = ${phone}`).toHaveLength(1);
  });
});

/** Connections opened by a test, ended after it even when an assertion throws. */
const open: postgres.Sql[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.end({ timeout: 5 })));
});

async function session(): Promise<{ c: postgres.Sql; pid: number }> {
  const c = connect();
  open.push(c);
  await c`begin`;
  await c`set local lock_timeout = '5s'`;
  const [r] = await c`select pg_backend_pid() as pid`;
  return { c, pid: r?.['pid'] as number };
}

async function waitUntilBlocked(pid: number): Promise<void> {
  for (let i = 0; i < 100; i++) {
    const [r] = await owner`select 1 as blocked from pg_stat_activity where pid = ${pid} and wait_event_type = 'Lock'`;
    if (r) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`backend ${pid} never blocked on a lock`);
}

function start<T>(p: Promise<T>): Promise<T> {
  p.catch(() => {});
  return p;
}

/** A customer with a client number, committed beforehand, so the racing transaction inserts only the member record. */
async function customerFor(orgId: string): Promise<string> {
  const customerId = randomUUID();
  await owner.begin(async (tx) => {
    await tx`insert into app.customers (id, organization_id, display_name) values (${customerId}, ${orgId}, ${'member-' + customerId})`;
    await tx`insert into app.customer_numbers (organization_id, customer_id, client_number) values (${orgId}, ${customerId}, ${nextClientNumber()})`;
  });
  return customerId;
}

const insertMemberRecord = (c: postgres.Sql, orgId: string, branchId: string, customerId: string, phone: string) =>
  c`
    insert into app.member_records (organization_id, branch_id, customer_id, phone_e164, workout_history_state)
    values (${orgId}, ${branchId}, ${customerId}, ${phone}, 'none')`;

/** A staff create: the staff row, then its grant in the branch (D500: the grant puts the phone in the staff pool). */
async function insertStaffRow(c: postgres.Sql, b: { orgId: string; branchId: string }, phone: string): Promise<void> {
  const id = randomUUID();
  await c`
    insert into app.staff_members (id, organization_id, display_name, state, phone_e164)
    values (${id}, ${b.orgId}, 'racing staff', 'active', ${phone})`;
  await c`
    insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
    values (${b.orgId}, ${b.branchId}, ${id}, 'trainer', true, false)`;
}

describe('phone_one_kind: concurrent registration of one phone', () => {
  it('concurrent client and staff registration of one phone: exactly one commits (the client first)', async () => {
    const b = await seedBranch();
    const phone = randomPhone();
    const customerId = await customerFor(b.orgId);
    const a = await session();
    const s = await session();

    await insertMemberRecord(a.c, b.orgId, b.branchId, customerId, phone);
    const staffInsert = start(insertStaffRow(s.c, b, phone));
    await waitUntilBlocked(s.pid);
    await a.c`commit`;
    await expectRule(staffInsert, 'PHONE_IS_CLIENT');
    await s.c`rollback`;

    expect(await owner`select 1 from app.member_records where organization_id = ${b.orgId} and phone_e164 = ${phone}`).toHaveLength(1);
    expect(await owner`select 1 from app.staff_members where organization_id = ${b.orgId} and phone_e164 = ${phone}`).toHaveLength(0);
  });

  it('concurrent client and staff registration of one phone: exactly one commits (the staff member first)', async () => {
    const b = await seedBranch();
    const phone = randomPhone();
    const customerId = await customerFor(b.orgId);
    const a = await session();
    const s = await session();

    await insertStaffRow(a.c, b, phone);
    const memberInsert = start(insertMemberRecord(s.c, b.orgId, b.branchId, customerId, phone));
    await waitUntilBlocked(s.pid);
    await a.c`commit`;
    await expectRule(memberInsert, 'PHONE_IS_STAFF');
    await s.c`rollback`;

    expect(await owner`select 1 from app.staff_members where organization_id = ${b.orgId} and phone_e164 = ${phone}`).toHaveLength(1);
    expect(await owner`select 1 from app.member_records where organization_id = ${b.orgId} and phone_e164 = ${phone}`).toHaveLength(0);
  });
});

describe('phone_one_kind: the import reports a staff phone', () => {
  it('import_collisions reports staff_phone for a staff phone of the organization and nothing for a staff phone of another organization', async () => {
    const b = await seedBranch();
    const otherOrg = await seedBranch();
    const staffPhone = randomPhone();
    const foreignStaffPhone = randomPhone();
    await staffIn(b, staffPhone);
    await staffIn(otherOrg, foreignStaffPhone);
    const batchId = await seedImportBatch(b);

    const rows = await asApi(
      { orgId: b.orgId, branchId: b.branchId, actor: operatorActor() },
      (tx) => tx`
        select row_number, field, code from app.import_collisions(
          ${batchId},
          ${tx.array([1, 2, 3])}::integer[],
          '{NULL,NULL,NULL}'::text[],
          ${tx.array([staffPhone, foreignStaffPhone, randomPhone()])}::text[])`,
    );
    expect(rows).toEqual([{ row_number: 1, field: 'phone_e164', code: 'staff_phone' }]);
  });
});
