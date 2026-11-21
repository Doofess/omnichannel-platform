import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { asApi, expectRule, expectSqlState, owner, type ApiContext } from './support/db.js';
import {
  assignTrainer,
  seedBranch,
  seedBranchIn,
  seedMember,
  seedMemberActor,
  seedStaffActor,
  type Actor,
  type Branch,
} from './support/fixtures.js';

/**
 * Plan 30, Task 6 (D286, D305): the client ID number lives in app.customer_numbers, a table members cannot read.
 * Every customer must have one at commit; 4 or 5 digits, unique in the organization, leading zeros kept.
 */

const ctxOf = (b: Branch, actor: Actor): ApiContext => ({ orgId: b.orgId, branchId: b.branchId, actor });

/** A customer and its number in one transaction (the deferred trigger checks at COMMIT). */
async function insertCustomer(orgId: string, number: string | null): Promise<string> {
  const id = randomUUID();
  await owner.begin(async (tx) => {
    await tx`insert into app.customers (id, organization_id, display_name) values (${id}, ${orgId}, 'synthetic')`;
    if (number !== null) {
      await tx`insert into app.customer_numbers (organization_id, customer_id, client_number)
               values (${orgId}, ${id}, ${number})`;
    }
  });
  return id;
}

const numberOf = async (customerId: string): Promise<string | undefined> =>
  (await owner`select client_number from app.customer_numbers where customer_id = ${customerId}`)[0]?.['client_number'] as
    | string
    | undefined;

/** A member with a known number, in the branch. */
async function memberWith(b: Branch, clientNumber: string): Promise<{ customerId: string; memberId: string }> {
  return seedMember(b, { clientNumber });
}

/** Gives the staff member an enabled trainer profile and makes them the member's current trainer. */
async function trainerOf(b: Branch, staffId: string, memberId: string): Promise<void> {
  await owner`
    insert into app.provider_profiles (id, organization_id, branch_id, staff_id, provider_kind, enabled, whatsapp_opt_in)
    values (${randomUUID()}, ${b.orgId}, ${b.branchId}, ${staffId}, 'trainer', true, false)`;
  await assignTrainer(b, memberId, staffId);
}

describe('customer_numbers: required, format, uniqueness', () => {
  it('a customer without a number fails at commit', async () => {
    const b = await seedBranch();
    await expectRule(insertCustomer(b.orgId, null), 'CLIENT_NUMBER_REQUIRED');
  });

  it('a duplicate number in one organization is refused; the same number in another organization is allowed', async () => {
    const a = await seedBranch();
    const other = await seedBranch();
    await insertCustomer(a.orgId, '4821');
    await expectSqlState(insertCustomer(a.orgId, '4821'), '23505', 'customer_numbers_org_number_key');
    const elsewhere = await insertCustomer(other.orgId, '4821');
    expect(await numberOf(elsewhere)).toBe('4821');
  });

  it("'01234' is kept as is, and 4 and 5 digit numbers are both accepted", async () => {
    const b = await seedBranch();
    expect(await numberOf(await insertCustomer(b.orgId, '01234'))).toBe('01234');
    expect(await numberOf(await insertCustomer(b.orgId, '0007'))).toBe('0007');
    expect(await numberOf(await insertCustomer(b.orgId, '99999'))).toBe('99999');
  });

  it("'123', '123456' and '12a4' are refused", async () => {
    const b = await seedBranch();
    for (const bad of ['123', '123456', '12a4', '', '12 34', '１２３４', '1234\n']) {
      await expectSqlState(insertCustomer(b.orgId, bad), '23514', 'customer_numbers_client_number_check');
    }
  });

  it('the number cannot point at a customer of another organization', async () => {
    const a = await seedBranch();
    const other = await seedBranch();
    await expectSqlState(
      owner.begin(async (tx) => {
        const customer = randomUUID();
        await tx`insert into app.customers (id, organization_id, display_name) values (${customer}, ${other.orgId}, 'synthetic')`;
        await tx`insert into app.customer_numbers (organization_id, customer_id, client_number)
                 values (${a.orgId}, ${customer}, '6666')`;
      }),
      '23503',
      'customer_numbers_customer_fkey',
    );
  });
});

describe('customer_numbers: who reads and who writes', () => {
  it("a member actor's SELECT returns 0 rows, for the own number and any other", async () => {
    const b = await seedBranch();
    const member = await seedMemberActor(b);
    await memberWith(b, '7001');
    const rows = await asApi(ctxOf(b, member), (tx) => tx`select client_number from app.customer_numbers`);
    expect(rows).toHaveLength(0);
  });

  it('a trainer at the member branch sees the row of a member they train', async () => {
    const b = await seedBranch();
    const trainer = await seedStaffActor(b, 'trainer');
    const { customerId, memberId } = await memberWith(b, '7002');
    await trainerOf(b, trainer.staffId!, memberId);
    const rows = await asApi(
      ctxOf(b, trainer),
      (tx) => tx`select client_number from app.customer_numbers where customer_id = ${customerId}`,
    );
    expect(rows.map((r) => r['client_number'])).toEqual(['7002']);
  });

  it('every other staff role sees the row at the member branch', async () => {
    const b = await seedBranch();
    const { customerId } = await memberWith(b, '7003');
    for (const role of ['receptionist', 'consultant', 'manager', 'vice_manager', 'fitness_manager'] as const) {
      const actor = await seedStaffActor(b, role);
      const rows = await asApi(
        ctxOf(b, actor),
        (tx) => tx`select client_number from app.customer_numbers where customer_id = ${customerId}`,
      );
      expect(rows.map((r) => r['client_number']), role).toEqual(['7003']);
    }
  });

  it("staff at another organization's branch see nothing", async () => {
    const b = await seedBranch();
    const other = await seedBranch();
    await memberWith(b, '7004');
    const outsider = await seedStaffActor(other, 'manager', { write: true });
    const rows = await asApi(ctxOf(other, outsider), (tx) => tx`select client_number from app.customer_numbers`);
    expect(rows).toHaveLength(0);
  });

  it("staff of the same organization see nothing at a branch where the customer has no member record", async () => {
    const b = await seedBranch();
    const second = await seedBranchIn(b.orgId);
    const { customerId } = await memberWith(b, '7005');
    const actor = await seedStaffActor(second, 'manager', { write: true });
    const rows = await asApi(
      ctxOf(second, actor),
      (tx) => tx`select client_number from app.customer_numbers where customer_id = ${customerId}`,
    );
    expect(rows).toHaveLength(0);
  });

  it('a member + trainer account acting as member sees 0 rows', async () => {
    // D473: a phone is a client's or a staff member's of one organization, so within one organization an account cannot be
    // both. The dual account is a member in organization A and a trainer in organization B (allowed: the rule is per
    // organization), on the same verified phone.
    const b = await seedBranch();
    const staffBranch = await seedBranch();
    const member = await seedMemberActor(b);
    const [acct] = await owner`select verified_phone_e164 as phone from app.app_accounts where id = ${member.accountId}`;
    const staffId = randomUUID();
    await owner.begin(async (tx) => {
      await tx`insert into app.staff_members (id, organization_id, account_id, display_name, state, phone_e164)
               values (${staffId}, ${staffBranch.orgId}, ${member.accountId}, 'dual', 'active', ${acct?.['phone'] as string})`;
      await tx`insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
               values (${staffBranch.orgId}, ${staffBranch.branchId}, ${staffId}, 'trainer', true, true)`;
    });
    const { memberId } = await memberWith(staffBranch, '7006');
    await trainerOf(staffBranch, staffId, memberId);
    // control: the same account acting as trainer in organization B does read the number of its trainee
    const asTrainer = await asApi(
      ctxOf(staffBranch, { ...member, role: 'trainer', staffId }),
      (tx) => tx`select client_number from app.customer_numbers`,
    );
    expect(asTrainer.map((r) => r['client_number'])).toEqual(['7006']);
    const asMember = await asApi(ctxOf(b, member), (tx) => tx`select client_number from app.customer_numbers`);
    expect(asMember).toHaveLength(0);
  });

  it('an update by fitness_manager is refused and one by vice_manager is allowed', async () => {
    const b = await seedBranch();
    const { customerId } = await memberWith(b, '7010');
    const fitness = await seedStaffActor(b, 'fitness_manager', { write: true });
    const refused = await asApi(
      ctxOf(b, fitness),
      (tx) => tx`update app.customer_numbers set client_number = '7011' where customer_id = ${customerId}`,
    );
    expect(refused.count).toBe(0);
    expect(await numberOf(customerId)).toBe('7010');

    const vice = await seedStaffActor(b, 'vice_manager', { write: true });
    const allowed = await asApi(
      ctxOf(b, vice),
      (tx) => tx`update app.customer_numbers set client_number = '7012' where customer_id = ${customerId}`,
    );
    expect(allowed.count).toBe(1);
    expect(await numberOf(customerId)).toBe('7012');
    const [row] = await owner`select version::int as v from app.customer_numbers where customer_id = ${customerId}`;
    expect(row?.['v']).toBe(2);
  });

  it('trainer, consultant and receptionist cannot update a number; a manager without a write grant cannot either', async () => {
    const b = await seedBranch();
    const { customerId } = await memberWith(b, '7020');
    for (const [role, write] of [
      ['trainer', true],
      ['consultant', true],
      ['receptionist', true],
      ['manager', false],
    ] as const) {
      const actor = await seedStaffActor(b, role, { write });
      const r = await asApi(
        ctxOf(b, actor),
        (tx) => tx`update app.customer_numbers set client_number = '7021' where customer_id = ${customerId}`,
      );
      expect(r.count, role).toBe(0);
    }
    expect(await numberOf(customerId)).toBe('7020');
  });

  it('an update cannot move a number to another customer or organization', async () => {
    const b = await seedBranch();
    const { customerId } = await memberWith(b, '7030');
    const other = await memberWith(b, '7031');
    const manager = await seedStaffActor(b, 'manager', { write: true });
    await expectSqlState(
      asApi(
        ctxOf(b, manager),
        (tx) => tx`update app.customer_numbers set customer_id = ${other.customerId} where customer_id = ${customerId}`,
      ),
      '42501',
    );
  });

  it('a member actor cannot insert or update a number', async () => {
    const b = await seedBranch();
    const member = await seedMemberActor(b);
    const { customerId } = await memberWith(b, '7040');
    const update = await asApi(
      ctxOf(b, member),
      (tx) => tx`update app.customer_numbers set client_number = '7041' where customer_id = ${customerId}`,
    );
    expect(update.count).toBe(0);
    await expectSqlState(
      asApi(ctxOf(b, member), (tx) => tx`
        insert into app.customer_numbers (organization_id, customer_id, client_number)
        values (${b.orgId}, ${customerId}, '7042')`),
      '42501',
    );
  });

  it('app_api cannot delete a number', async () => {
    const b = await seedBranch();
    const { customerId } = await memberWith(b, '7050');
    const manager = await seedStaffActor(b, 'manager', { write: true });
    await expectSqlState(
      asApi(ctxOf(b, manager), (tx) => tx`delete from app.customer_numbers where customer_id = ${customerId}`),
      '42501',
    );
  });

  it('the table has row level security enabled and forced', async () => {
    const [row] = await owner`
      select relrowsecurity as on, relforcerowsecurity as forced from pg_class
      where oid = 'app.customer_numbers'::regclass`;
    expect(row).toMatchObject({ on: true, forced: true });
  });
});
