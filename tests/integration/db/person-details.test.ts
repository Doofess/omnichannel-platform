import { randomBytes, randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import {
  asApi,
  asApiRaw,
  expectRule,
  expectSqlState,
  owner,
  withWorker,
  type ApiContext,
} from './support/db.js';
import {
  assignTrainer,
  nextClientNumber,
  operatorActor,
  randomPhone,
  registerPhone,
  seedBranch,
  seedBranchIn,
  seedBranchProfile,
  seedImportBatch,
  seedManager,
  seedMedia,
  seedMember,
  seedMemberActor,
  seedStaffActor,
  seedStaffCardPhoto,
  seedVerifiedActor,
  type Actor,
  type Branch,
} from './support/fixtures.js';
import type { StaffRole } from '../../../packages/booking-domain/src/roles.js';

/**
 * L25, L27 (D464-D468, D473): gender, birth date, email and home address on the person rows, the member photo, the
 * narrower members.register, the self-service writers and the guard that keeps email and address with the person.
 */

const HE = 'דנה לוי';
const EN = 'Dana Levi';

const ctxOf = (b: Branch, actor: Actor): ApiContext => ({ orgId: b.orgId, branchId: b.branchId, actor });
/** The context of a /me call: no branch, the account role. */
const accountCtx = (actor: Actor): ApiContext => ({ orgId: '', branchId: '', actor: { ...actor, role: 'account' } });
const staffOf = (b: Branch, role: StaffRole) => seedStaffActor(b, role, { write: true });

class Rollback extends Error {}

/** Runs `fn` as the actor and rolls the transaction back afterwards; rejects with whatever `fn` threw. */
async function dry(ctx: ApiContext, fn: (tx: postgres.TransactionSql) => Promise<unknown>): Promise<void> {
  try {
    await asApi(ctx, async (tx) => {
      await fn(tx);
      throw new Rollback();
    });
  } catch (e) {
    if (!(e instanceof Rollback)) throw e;
  }
}

async function customerOf(memberId: string): Promise<string> {
  const [r] = await owner`select customer_id from app.member_records where id = ${memberId}`;
  return r?.['customer_id'] as string;
}

/** A member of the branch bound to the account (registered phone, live binding). */
async function bindMember(accountId: string, phone: string, b: Branch) {
  const m = await seedMember(b, { phone });
  await registerPhone(b, m.memberId);
  await owner`
    insert into app.member_auth_bindings
      (organization_id, branch_id, member_id, account_id, verified_phone_e164, phone_proof_revision, registry_revision, bound_at)
    values (${b.orgId}, ${b.branchId}, ${m.memberId}, ${accountId}, ${phone}, 1, 1, now())`;
  return m;
}

/** A staff row of the organization linked to the account (no role grant needed: the details functions read the row). */
async function linkStaff(accountId: string, orgId: string, phone: string, state: 'active' | 'disabled' = 'active') {
  const id = randomUUID();
  await owner`
    insert into app.staff_members (id, organization_id, account_id, display_name, state, phone_e164)
    values (${id}, ${orgId}, ${accountId}, ${'staff-' + id}, ${state}, ${phone})`;
  return id;
}

type Details = {
  he?: string | null;
  en?: string | null;
  gender?: string | null;
  birth?: string | null;
  email?: string | null;
  city?: number | null;
  street?: string | null;
  house?: string | null;
};

/** The four address fields as the writers take them (D507); country follows the city. */
type Addr = { city: number | null; street: string | null; house: string | null };
const TLV: Addr = { city: 5000, street: 'הרצל', house: '1' };
const TLV2: Addr = { city: 5000, street: 'דיזנגוף', house: '2' };
const STORED_TLV = { home_country: 'IL', home_city_code: 5000, home_street: 'הרצל', home_house_number: '1' };
const NO_ADDRESS = { home_country: null, home_city_code: null, home_street: null, home_house_number: null };

function setMyDetails(actor: Actor, d: Details): Promise<number> {
  return asApi(accountCtx(actor), async (tx) => {
    const [r] = await tx`
      select app.set_my_details(${d.he ?? null}::text, ${d.en ?? null}::text, ${d.gender ?? null}::text,
                                ${d.birth ?? null}::date, ${d.email ?? null}::text, ${d.city ?? null}::integer,
                                ${d.street ?? null}::text, ${d.house ?? null}::text) as v`;
    return Number(r?.['v']);
  });
}

function setMyContact(actor: Actor, email: string | null, address: Addr | null, setEmail: boolean, setAddress: boolean) {
  return asApi(accountCtx(actor), async (tx) => {
    const [r] = await tx`
      select app.set_my_contact(${email}::text, ${address?.city ?? null}::integer, ${address?.street ?? null}::text,
                                ${address?.house ?? null}::text, ${setEmail}::boolean, ${setAddress}::boolean) as v`;
    return Number(r?.['v']);
  });
}

function meDetails(actor: Actor): Promise<Record<string, unknown> | null> {
  return asApi(accountCtx(actor), async (tx) => {
    const [r] = await tx`select app.me_details() as r`;
    return (r?.['r'] ?? null) as Record<string, unknown> | null;
  });
}

async function accountVersion(accountId: string): Promise<number> {
  const [r] = await owner`select version from app.app_accounts where id = ${accountId}`;
  return Number(r?.['version']);
}

async function jerusalemDays(): Promise<{ today: string; tomorrow: string }> {
  const [r] = await owner`
    select (now() at time zone 'Asia/Jerusalem')::date::text as today,
           ((now() at time zone 'Asia/Jerusalem')::date + 1)::text as tomorrow`;
  return { today: r?.['today'] as string, tomorrow: r?.['tomorrow'] as string };
}

describe('column checks', () => {
  it('gender check refuses x on customers and staff_members', async () => {
    const b = await seedBranch();
    const { customerId } = await seedMember(b);
    const staff = await seedStaffActor(b, 'trainer');
    await expectSqlState(
      owner`update app.customers set gender = 'x' where id = ${customerId}`,
      '23514',
      'customers_gender_check',
    );
    await expectSqlState(
      owner`update app.staff_members set gender = 'x' where id = ${staff.staffId!}`,
      '23514',
      'staff_members_gender_check',
    );
    for (const g of ['male', 'female', 'other', 'prefer_not_to_say']) {
      await owner`update app.customers set gender = ${g} where id = ${customerId}`;
      await owner`update app.staff_members set gender = ${g} where id = ${staff.staffId!}`;
    }
  });

  it('birth_date before 1900 is refused', async () => {
    const b = await seedBranch();
    const { customerId } = await seedMember(b);
    const staff = await seedStaffActor(b, 'trainer');
    await expectSqlState(
      owner`update app.customers set birth_date = '1899-12-31' where id = ${customerId}`,
      '23514',
      'customers_birth_date_check',
    );
    await expectSqlState(
      owner`update app.staff_members set birth_date = '1899-12-31' where id = ${staff.staffId!}`,
      '23514',
      'staff_members_birth_date_check',
    );
    await owner`update app.customers set birth_date = '1900-01-01' where id = ${customerId}`;
    await owner`update app.staff_members set birth_date = '1900-01-01' where id = ${staff.staffId!}`;
  });

  it('started_on before 1980-01-01 is refused; 1980-01-01 and NULL are accepted', async () => {
    const b = await seedBranch();
    const staff = await seedStaffActor(b, 'trainer');
    await expectSqlState(
      owner`update app.staff_members set started_on = '1979-12-31' where id = ${staff.staffId!}`,
      '23514',
      'staff_members_started_on_check',
    );
    await owner`update app.staff_members set started_on = '1980-01-01' where id = ${staff.staffId!}`;
    await owner`update app.staff_members set started_on = null where id = ${staff.staffId!}`;
  });

  it('email over 254 or without @ is refused', async () => {
    const b = await seedBranch();
    const { customerId } = await seedMember(b);
    const staff = await seedStaffActor(b, 'trainer');
    const tooLong = 'x'.repeat(250) + '@b.co';
    expect(tooLong.length).toBe(255);
    for (const bad of [tooLong, 'ab.co', 'a@b', 'a b@c.co', ' a@b.co']) {
      await expectSqlState(
        owner`update app.customers set email = ${bad} where id = ${customerId}`,
        '23514',
        'customers_email_check',
      );
      await expectSqlState(
        owner`update app.staff_members set email = ${bad} where id = ${staff.staffId!}`,
        '23514',
        'staff_members_email_check',
      );
    }
    const longest = 'x'.repeat(249) + '@b.co';
    expect(longest.length).toBe(254);
    await owner`update app.customers set email = ${longest} where id = ${customerId}`;
    await owner`update app.staff_members set email = 'dana@example.invalid' where id = ${staff.staffId!}`;
  });

  it('the import rows carry the same three columns with the same checks', async () => {
    const b = await seedBranch();
    const batchId = await seedImportBatch(b);
    const rowId = randomUUID();
    await owner`
      insert into app.import_rows
        (id, organization_id, branch_id, batch_id, row_number, external_member_key, display_name, phone_e164,
         remaining_workouts, active, state, gender, birth_date, email)
      values (${rowId}, ${b.orgId}, ${b.branchId}, ${batchId}, 1, ${'ext-' + rowId}, 'row', ${randomPhone()},
              0, true, 'pending', 'female', '1990-05-17', 'a@b.co')`;
    await expectSqlState(owner`update app.import_rows set gender = 'x' where id = ${rowId}`, '23514', 'import_rows_gender_check');
    await expectSqlState(
      owner`update app.import_rows set birth_date = '1899-01-01' where id = ${rowId}`,
      '23514',
      'import_rows_birth_date_check',
    );
    await expectSqlState(owner`update app.import_rows set email = 'ab.co' where id = ${rowId}`, '23514', 'import_rows_email_check');
  });
});

describe('the form of address follows gender', () => {
  it("setting gender sets customers.form_of_address and the bound account's form", async () => {
    const b = await seedBranch();
    const m = await seedMemberActor(b);
    const other = await seedMemberActor(b);
    const customerId = await customerOf(m.memberId);
    const cases: [string, string][] = [
      ['female', 'feminine'],
      ['male', 'masculine'],
      ['other', 'prefer_not_to_say'],
      ['prefer_not_to_say', 'prefer_not_to_say'],
      ['female', 'feminine'],
    ];
    for (const [gender, form] of cases) {
      await owner`update app.customers set gender = ${gender} where id = ${customerId}`;
      const [c] = await owner`select form_of_address from app.customers where id = ${customerId}`;
      const [a] = await owner`select form_of_address from app.app_accounts where id = ${m.accountId}`;
      expect({ gender, customer: c?.['form_of_address'], account: a?.['form_of_address'] }).toEqual({
        gender,
        customer: form,
        account: form,
      });
    }
    // another member's account is not touched
    const [o] = await owner`select form_of_address from app.app_accounts where id = ${other.accountId}`;
    expect(o?.['form_of_address']).toBeNull();
  });

  it("a staff gender edit moves the bound account's form_of_address", async () => {
    const b = await seedBranch();
    const staff = await seedStaffActor(b, 'trainer');
    await owner`update app.staff_members set gender = 'male' where id = ${staff.staffId!}`;
    const read = async () => {
      const [s] = await owner`select form_of_address from app.staff_members where id = ${staff.staffId!}`;
      const [a] = await owner`select form_of_address from app.app_accounts where id = ${staff.accountId}`;
      return [s?.['form_of_address'], a?.['form_of_address']];
    };
    expect(await read()).toEqual(['masculine', 'masculine']);
    await owner`update app.staff_members set gender = 'female' where id = ${staff.staffId!}`;
    expect(await read()).toEqual(['feminine', 'feminine']);
  });

  it("gender null clears the record's form_of_address; a bound account keeps its own (D493)", async () => {
    const b = await seedBranch();
    const m = await seedMemberActor(b);
    const customerId = await customerOf(m.memberId);
    await owner`update app.customers set gender = 'female' where id = ${customerId}`;
    await owner`update app.customers set gender = null where id = ${customerId}`;
    const [c] = await owner`select gender, form_of_address from app.customers where id = ${customerId}`;
    const [a] = await owner`select form_of_address from app.app_accounts where id = ${m.accountId}`;
    expect({ ...c }).toEqual({ gender: null, form_of_address: null });
    expect(a?.['form_of_address']).toBe('feminine');
  });

  it("a staff row's cleared gender clears its form_of_address; the bound account keeps its own (D493)", async () => {
    const b = await seedBranch();
    const staff = await seedStaffActor(b, 'trainer');
    await owner`update app.staff_members set gender = 'male' where id = ${staff.staffId!}`;
    await owner`update app.staff_members set gender = null where id = ${staff.staffId!}`;
    const [s] = await owner`select gender, form_of_address from app.staff_members where id = ${staff.staffId!}`;
    const [a] = await owner`select form_of_address from app.app_accounts where id = ${staff.accountId}`;
    expect({ ...s }).toEqual({ gender: null, form_of_address: null });
    expect(a?.['form_of_address']).toBe('masculine');
  });

  it('a gender set again after a clear gives its form back', async () => {
    const b = await seedBranch();
    const m = await seedMemberActor(b);
    const customerId = await customerOf(m.memberId);
    await owner`update app.customers set gender = 'female' where id = ${customerId}`;
    await owner`update app.customers set gender = null where id = ${customerId}`;
    await owner`update app.customers set gender = 'male' where id = ${customerId}`;
    const [c] = await owner`select gender, form_of_address from app.customers where id = ${customerId}`;
    expect({ ...c }).toEqual({ gender: 'male', form_of_address: 'masculine' });
  });

  it('backfill: masculine becomes male, feminine female, prefer_not_to_say stays null', async () => {
    const b = await seedBranch();
    const rows = [] as { customerId: string; form: string }[];
    for (const form of ['masculine', 'feminine', 'prefer_not_to_say']) {
      const { customerId } = await seedMember(b);
      await owner`update app.customers set form_of_address = ${form} where id = ${customerId}`;
      rows.push({ customerId, form });
    }
    const ids = rows.map((r) => r.customerId);
    let out: Record<string, unknown>[] = [];
    try {
      await owner.begin(async (tx) => {
        // The statement of the migration's backfill.
        await tx`
          update app.customers
             set gender = case form_of_address when 'masculine' then 'male' when 'feminine' then 'female' end
           where gender is null and form_of_address in ('masculine', 'feminine')
             and id = any(${ids}::uuid[])`;
        out = await tx`select id, gender, form_of_address from app.customers where id = any(${ids}::uuid[])`;
        throw new Rollback();
      });
    } catch (e) {
      if (!(e instanceof Rollback)) throw e;
    }
    const byForm = Object.fromEntries(rows.map((r) => [r.form, out.find((o) => o['id'] === r.customerId)?.['gender']]));
    expect(byForm).toEqual({ masculine: 'male', feminine: 'female', prefer_not_to_say: null });
  });
});

describe('nameless people', () => {
  it('a customer insert with no names is allowed and display_name is null', async () => {
    const b = await seedBranch();
    const id = randomUUID();
    await owner.begin(async (tx) => {
      await tx`insert into app.customers (id, organization_id) values (${id}, ${b.orgId})`;
      await tx`
        insert into app.customer_numbers (organization_id, customer_id, client_number)
        values (${b.orgId}, ${id}, ${nextClientNumber()})`;
    });
    const [c] = await owner`select name_he, name_en, display_name from app.customers where id = ${id}`;
    expect({ ...c }).toEqual({ name_he: null, name_en: null, display_name: null });
    const staffId = randomUUID();
    await owner`insert into app.staff_members (id, organization_id, state) values (${staffId}, ${b.orgId}, 'active')`;
    const [s] = await owner`select name_he, name_en, display_name from app.staff_members where id = ${staffId}`;
    expect({ ...s }).toEqual({ name_he: null, name_en: null, display_name: null });
    // a nameless row stays editable
    await owner`update app.customers set email = 'a@b.co' where id = ${id}`;
    await owner`update app.staff_members set email = 'a@b.co' where id = ${staffId}`;
  });

  it('name_in falls back when both names are null', async () => {
    const [r] = await owner`
      select app.name_in(null, null, 'he') as he, app.name_in(null, null, 'en') as en,
             app.name_in(null, null, null) as unset, app.name_in(${HE}, null, 'en') as kept`;
    expect({ ...r }).toEqual({ he: 'ללא שם', en: 'No name yet', unset: 'ללא שם', kept: HE });
  });

  it('an update that clears both names of a named row raises NAME_REQUIRED', async () => {
    const b = await seedBranch();
    const { customerId } = await seedMember(b);
    await owner`update app.customers set name_en = ${EN} where id = ${customerId}`;
    await expectRule(owner`update app.customers set name_he = null, name_en = null where id = ${customerId}`, 'NAME_REQUIRED');
    const staff = await seedStaffActor(b, 'trainer');
    await expectRule(
      owner`update app.staff_members set name_he = null, name_en = null where id = ${staff.staffId!}`,
      'NAME_REQUIRED',
    );
    const [c] = await owner`select name_en, display_name from app.customers where id = ${customerId}`;
    expect({ ...c }).toEqual({ name_en: EN, display_name: EN });
  });
});

describe('members.register narrowing (D466)', () => {
  const REFUSED = ['trainer', 'consultant', 'fitness_manager'] as const;
  const ALLOWED = ['receptionist', 'manager', 'vice_manager', 'area_manager', 'chain_admin'] as const;
  const TABLES = ['customers', 'member_records', 'phone_registry', 'customer_numbers'] as const;

  /**
   * One insert as the actor, rolled back when it passes. A customer or member a table needs is made as the owner inside the
   * same transaction (`reset role`), so only the policy of the table under test is judged.
   */
  function attempt(table: (typeof TABLES)[number], b: Branch, actor: Actor, phone: string): Promise<void> {
    return dry(ctxOf(b, actor), async (tx) => {
      const customerId = randomUUID();
      const memberId = randomUUID();
      if (table !== 'customers') {
        await tx`reset role`;
        await tx`insert into app.customers (id, organization_id, display_name) values (${customerId}, ${b.orgId}, 'synthetic')`;
        if (table === 'phone_registry') {
          await tx`
            insert into app.member_records (id, organization_id, branch_id, customer_id, phone_e164, active, workout_history_state)
            values (${memberId}, ${b.orgId}, ${b.branchId}, ${customerId}, ${phone}, false, 'none')`;
        }
        await tx`set local role app_api`;
      }
      if (table === 'customers') {
        await tx`insert into app.customers (id, organization_id, display_name) values (${customerId}, ${b.orgId}, 'synthetic')`;
      } else if (table === 'member_records') {
        await tx`
          insert into app.member_records (id, organization_id, branch_id, customer_id, phone_e164, active, workout_history_state)
          values (${memberId}, ${b.orgId}, ${b.branchId}, ${customerId}, ${phone}, false, 'none')`;
      } else if (table === 'phone_registry') {
        await tx`
          insert into app.phone_registry (id, organization_id, branch_id, member_id, phone_e164, registered_by_staff_id)
          values (${randomUUID()}, ${b.orgId}, ${b.branchId}, ${memberId}, ${phone}, ${actor.staffId!})`;
      } else {
        await tx`
          insert into app.customer_numbers (organization_id, customer_id, client_number)
          values (${b.orgId}, ${customerId}, ${nextClientNumber()})`;
      }
    });
  }

  it('a trainer, a consultant and a fitness manager cannot insert into the four registration tables', async () => {
    const b = await seedBranch();
    for (const role of REFUSED) {
      const actor = await staffOf(b, role);
      for (const table of TABLES) {
        await expectSqlState(attempt(table, b, actor, randomPhone()), '42501');
      }
    }
  });

  it('a receptionist, a manager, a vice manager, an area manager and the chain admin each can', async () => {
    const b = await seedBranch();
    for (const role of ALLOWED) {
      const actor = await staffOf(b, role);
      for (const table of TABLES) {
        await attempt(table, b, actor, randomPhone());
      }
    }
  });

  it('role_permissions no longer holds the three removed rows', async () => {
    const rows = await owner`select role from app.role_permissions where permission = 'members.register' order by role`;
    expect(rows.map((r) => r['role'])).toEqual(['area_manager', 'chain_admin', 'manager', 'receptionist', 'vice_manager']);
  });

  it('registration still writes a client email on INSERT as app_api (D466)', async () => {
    const b = await seedBranch();
    const receptionist = await staffOf(b, 'receptionist');
    // The registrar cannot read the customer back before a member record exists, so the row is committed and read as owner.
    const id = randomUUID();
    await asApi(ctxOf(b, receptionist), async (tx) => {
      await tx`
        insert into app.customers (id, organization_id, display_name, email)
        values (${id}, ${b.orgId}, 'synthetic', 'client@example.invalid')`;
      await tx`
        insert into app.customer_numbers (organization_id, customer_id, client_number)
        values (${b.orgId}, ${id}, ${nextClientNumber()})`;
    });
    const [r] = await owner`select email from app.customers where id = ${id}`;
    expect(r?.['email']).toBe('client@example.invalid');
  });
});

describe('set_my_details', () => {
  it('writes every live customer and active staff row of the account', async () => {
    const b1 = await seedBranch();
    const b2 = await seedBranch();
    const b3 = await seedBranch();
    const acct = await seedVerifiedActor();
    const m1 = await bindMember(acct.accountId, acct.phone, b1);
    const m2 = await bindMember(acct.accountId, acct.phone, b2);
    const staffId = await linkStaff(acct.accountId, b3.orgId, acct.phone);
    const before = await accountVersion(acct.accountId);
    const v = await setMyDetails(acct, {
      he: HE,
      en: EN,
      gender: 'female',
      birth: '1990-05-17',
      email: 'dana@example.invalid',
      ...TLV,
    });
    expect(v).toBeGreaterThan(before);
    expect(v).toBe(await accountVersion(acct.accountId));
    const customers = await owner`
      select name_he, name_en, gender, birth_date::text as birth_date, email, form_of_address
        from app.customers where id = any(${[m1.customerId, m2.customerId]}::uuid[])`;
    expect(customers).toHaveLength(2);
    for (const c of customers) {
      expect({ ...c }).toEqual({
        name_he: HE,
        name_en: EN,
        gender: 'female',
        birth_date: '1990-05-17',
        email: 'dana@example.invalid',
        form_of_address: 'feminine',
      });
    }
    const [s] = await owner`
      select name_he, name_en, gender, birth_date::text as birth_date, email, home_country, home_city_code, home_street, home_house_number, form_of_address
        from app.staff_members where id = ${staffId}`;
    expect({ ...s }).toEqual({
      name_he: HE,
      name_en: EN,
      gender: 'female',
      birth_date: '1990-05-17',
      email: 'dana@example.invalid',
      ...STORED_TLV,
      form_of_address: 'feminine',
    });
    const [a] = await owner`select form_of_address from app.app_accounts where id = ${acct.accountId}`;
    expect(a?.['form_of_address']).toBe('feminine');
  });

  it('on an unconfirmed account it still overwrites every record, a typed name included', async () => {
    const b1 = await seedBranch();
    const b2 = await seedBranch();
    const acct = await seedVerifiedActor();
    const m1 = await bindMember(acct.accountId, acct.phone, b1);
    const m2 = await bindMember(acct.accountId, acct.phone, b2);
    await owner`update app.customers set name_he = 'שם מהקבלה', name_en = 'Desk Typed', gender = 'male', birth_date = '1980-01-01'
                 where id = ${m1.customerId}`;
    await setMyDetails(acct, { he: HE, en: EN, gender: 'female', birth: '1990-05-17', email: 'dana@example.invalid' });
    const rows = await owner`
      select name_he, name_en, gender, birth_date::text as birth_date, form_of_address
        from app.customers where id = any(${[m1.customerId, m2.customerId]}::uuid[])`;
    expect(rows).toHaveLength(2);
    for (const r of rows) {
      expect({ ...r }).toEqual({ name_he: HE, name_en: EN, gender: 'female', birth_date: '1990-05-17', form_of_address: 'feminine' });
    }
  });

  it('on a confirmed account it fills only what a record lacks', async () => {
    const b1 = await seedBranch();
    const b2 = await seedBranch();
    const acct = await seedVerifiedActor();
    const a = await bindMember(acct.accountId, acct.phone, b1);
    const bRec = await bindMember(acct.accountId, acct.phone, b2);
    await owner`update app.customers set name_he = 'שם א', name_en = 'Name A', gender = 'male', birth_date = '1980-01-01', email = 'old@example.invalid'
                 where id = ${a.customerId}`;
    await owner`update app.customers set name_he = 'שם ב', name_en = null, gender = null, birth_date = null where id = ${bRec.customerId}`;
    await owner`update app.app_accounts set details_confirmed_at = now() where id = ${acct.accountId}`;
    await setMyDetails(acct, { he: HE, en: EN, gender: 'female', birth: '1990-05-17', email: 'new@example.invalid' });
    const [ra] = await owner`
      select name_he, name_en, gender, birth_date::text as birth_date, email, form_of_address
        from app.customers where id = ${a.customerId}`;
    expect({ ...ra }).toEqual({
      name_he: 'שם א',
      name_en: 'Name A',
      gender: 'male',
      birth_date: '1980-01-01',
      email: 'new@example.invalid',
      form_of_address: 'masculine',
    });
    const [rb] = await owner`
      select name_he, name_en, gender, birth_date::text as birth_date, email, form_of_address
        from app.customers where id = ${bRec.customerId}`;
    expect({ ...rb }).toEqual({
      name_he: 'שם ב',
      name_en: EN,
      gender: 'female',
      birth_date: '1990-05-17',
      email: 'new@example.invalid',
      form_of_address: 'feminine',
    });
  });

  it('on a confirmed account a staff row keeps its names and gets the address and email', async () => {
    const b = await seedBranch();
    const acct = await seedVerifiedActor();
    const staffId = await linkStaff(acct.accountId, b.orgId, acct.phone);
    await owner`update app.staff_members set name_he = 'שם צוות', name_en = null, gender = 'male', birth_date = '1980-01-01'
                 where id = ${staffId}`;
    await owner`update app.app_accounts set details_confirmed_at = now() where id = ${acct.accountId}`;
    await setMyDetails(acct, { he: HE, en: EN, gender: 'female', birth: '1990-05-17', email: 'new@example.invalid', ...TLV });
    const [s] = await owner`
      select name_he, name_en, gender, birth_date::text as birth_date, email, home_country, home_city_code, home_street, home_house_number
        from app.staff_members where id = ${staffId}`;
    expect({ ...s }).toEqual({
      name_he: 'שם צוות',
      name_en: EN,
      gender: 'male',
      birth_date: '1980-01-01',
      email: 'new@example.invalid',
      ...STORED_TLV,
    });
  });

  it("a filled gender on a confirmed account's record moves nothing; a newly filled gender moves the account's form", async () => {
    const b = await seedBranch();
    const acct = await seedVerifiedActor();
    const m = await bindMember(acct.accountId, acct.phone, b);
    await owner`update app.customers set gender = 'female' where id = ${m.customerId}`;
    await owner`update app.app_accounts set details_confirmed_at = now(), form_of_address = 'masculine' where id = ${acct.accountId}`;
    await setMyDetails(acct, { he: HE, gender: 'other', birth: '1990-05-17' });
    const [kept] = await owner`select gender, form_of_address from app.customers where id = ${m.customerId}`;
    expect({ ...kept }).toEqual({ gender: 'female', form_of_address: 'feminine' });
    const [acc] = await owner`select form_of_address from app.app_accounts where id = ${acct.accountId}`;
    expect(acc?.['form_of_address']).toBe('masculine');
    // the record loses its gender (staff cleared it); the form fills it and the account's form follows
    await owner`update app.customers set gender = null where id = ${m.customerId}`;
    await setMyDetails(acct, { he: HE, gender: 'other', birth: '1990-05-17' });
    const [filled] = await owner`select gender, form_of_address from app.customers where id = ${m.customerId}`;
    expect({ ...filled }).toEqual({ gender: 'other', form_of_address: 'prefer_not_to_say' });
    const [acc2] = await owner`select form_of_address from app.app_accounts where id = ${acct.accountId}`;
    expect(acc2?.['form_of_address']).toBe('prefer_not_to_say');
  });

  it('writes home_address only to staff rows', async () => {
    const b = await seedBranch();
    const acct = await seedVerifiedActor();
    const m = await bindMember(acct.accountId, acct.phone, b);
    await setMyDetails(acct, { he: HE, gender: 'male', birth: '1991-01-02', ...TLV });
    const [c] = await owner`select to_jsonb(c) as r from app.customers c where id = ${m.customerId}`;
    expect(c?.['r']).not.toHaveProperty('home_address');
    expect(await meDetails(acct)).toMatchObject({ kind: 'member', home_address: null });
  });

  it('sets details_confirmed_at', async () => {
    const b = await seedBranch();
    const acct = await seedVerifiedActor();
    await bindMember(acct.accountId, acct.phone, b);
    const [x] = await owner`select details_confirmed_at from app.app_accounts where id = ${acct.accountId}`;
    expect(x?.['details_confirmed_at']).toBeNull();
    await setMyDetails(acct, { he: HE, gender: 'male', birth: '1991-01-02' });
    const [y] = await owner`select details_confirmed_at from app.app_accounts where id = ${acct.accountId}`;
    expect(y?.['details_confirmed_at']).not.toBeNull();
  });

  it('refuses without a session', async () => {
    await expectRule(
      asApiRaw((tx) => tx`select app.set_my_details(null::text, null::text, null::text, null::date, null::text, null::integer, null::text, null::text)`),
      'UNAUTHENTICATED',
    );
    await expectRule(asApiRaw((tx) => tx`select app.me_details()`), 'UNAUTHENTICATED');
    await expectRule(
      asApiRaw((tx) => tx`select app.set_my_contact(null::text, null::integer, null::text, null::text, true, true)`),
      'UNAUTHENTICATED',
    );
  });

  it('refuses an account with only a pending admission (no live binding, no staff row)', async () => {
    const pending = await seedVerifiedActor();
    await expectRule(setMyDetails(pending, { he: HE, gender: 'male', birth: '1991-01-02' }), 'NOT_FOUND');
    await expectRule(setMyContact(pending, 'a@b.co', null, true, false), 'NOT_FOUND');
  });

  it('refuses tomorrow in Asia/Jerusalem and accepts today', async () => {
    const b = await seedBranch();
    const acct = await seedVerifiedActor();
    const m = await bindMember(acct.accountId, acct.phone, b);
    const { today, tomorrow } = await jerusalemDays();
    await expectRule(setMyDetails(acct, { he: HE, gender: 'male', birth: tomorrow }), 'DETAILS_INVALID');
    const [none] = await owner`select birth_date from app.customers where id = ${m.customerId}`;
    expect(none?.['birth_date']).toBeNull();
    await setMyDetails(acct, { he: HE, gender: 'male', birth: today });
    const [ok] = await owner`select birth_date::text as d from app.customers where id = ${m.customerId}`;
    expect(ok?.['d']).toBe(today);
  });

  it("another account's rows are untouched", async () => {
    const b1 = await seedBranch();
    const b3 = await seedBranch();
    const mine = await seedVerifiedActor();
    const theirs = await seedVerifiedActor();
    await bindMember(mine.accountId, mine.phone, b1);
    const other = await bindMember(theirs.accountId, theirs.phone, b1);
    await linkStaff(mine.accountId, b3.orgId, mine.phone);
    const otherStaff = await linkStaff(theirs.accountId, b3.orgId, theirs.phone);
    await setMyDetails(mine, { he: HE, en: EN, gender: 'female', birth: '1990-05-17', email: 'a@b.co', ...TLV });
    const [c] = await owner`select name_he, gender, birth_date, email, form_of_address from app.customers where id = ${other.customerId}`;
    expect(c?.['name_he']).toBeNull();
    expect({ gender: c?.['gender'], birth: c?.['birth_date'], email: c?.['email'], form: c?.['form_of_address'] }).toEqual({
      gender: null,
      birth: null,
      email: null,
      form: null,
    });
    const [s] = await owner`select gender, birth_date, email, home_country, home_city_code, home_street, home_house_number from app.staff_members where id = ${otherStaff}`;
    expect({ ...s }).toEqual({ gender: null, birth_date: null, email: null, ...NO_ADDRESS });
    const [a] = await owner`select form_of_address, details_confirmed_at from app.app_accounts where id = ${theirs.accountId}`;
    expect({ ...a }).toEqual({ form_of_address: null, details_confirmed_at: null });
  });

  it("a revoked binding's customer and a disabled staff row are untouched", async () => {
    const live = await seedBranch();
    const old = await seedBranch();
    const gone = await seedBranch();
    const acct = await seedVerifiedActor();
    const liveMember = await bindMember(acct.accountId, acct.phone, live);
    const oldMember = await bindMember(acct.accountId, acct.phone, old);
    await owner`update app.member_auth_bindings set revoked_at = now() where member_id = ${oldMember.memberId}`;
    const disabled = await linkStaff(acct.accountId, gone.orgId, acct.phone, 'disabled');
    await setMyDetails(acct, { he: HE, en: EN, gender: 'male', birth: '1990-05-17', email: 'a@b.co', ...TLV });
    const [l] = await owner`select gender from app.customers where id = ${liveMember.customerId}`;
    expect(l?.['gender']).toBe('male');
    const [o] = await owner`select gender, email, name_he from app.customers where id = ${oldMember.customerId}`;
    expect({ gender: o?.['gender'], email: o?.['email'], he: o?.['name_he'] }).toEqual({ gender: null, email: null, he: null });
    const [d] = await owner`select gender, email, home_country, home_city_code, home_street, home_house_number, name_he from app.staff_members where id = ${disabled}`;
    expect({ ...d }).toEqual({ gender: null, email: null, ...NO_ADDRESS, name_he: null });
  });
});

describe('me_details', () => {
  it('me_details prefers the staff row', async () => {
    const b1 = await seedBranch();
    const b3 = await seedBranch();
    const acct = await seedVerifiedActor();
    const m = await bindMember(acct.accountId, acct.phone, b1);
    const staffId = await linkStaff(acct.accountId, b3.orgId, acct.phone);
    await owner`update app.customers set name_he = 'שם לקוח', gender = 'male' where id = ${m.customerId}`;
    await owner`
      update app.staff_members
         set name_he = 'שם עובד', name_en = 'Staff Name', gender = 'female', birth_date = '1985-03-04',
             email = 'staff@example.invalid', home_country = 'IL', home_city_code = 5000, home_street = 'הרצל',
             home_house_number = '1'
       where id = ${staffId}`;
    const r = await meDetails(acct);
    expect(Object.keys(r!).sort()).toEqual(
      [
        'birth_date',
        'confirmed',
        'email',
        'first_name_en',
        'first_name_he',
        'gender',
        'home_address',
        'kind',
        'last_name_en',
        'last_name_he',
        'name_en',
        'name_he',
        'staff_acts',
        'staff_photo',
      ].sort(),
    );
    expect(r).toEqual({
      kind: 'staff',
      name_he: 'שם עובד',
      name_en: 'Staff Name',
      first_name_he: 'שם',
      last_name_he: 'עובד',
      first_name_en: 'Staff',
      last_name_en: 'Name',
      gender: 'female',
      birth_date: '1985-03-04',
      email: 'staff@example.invalid',
      home_address: {
        country: 'IL',
        city_code: 5000,
        city_he: 'תל אביב - יפו',
        city_en: 'Tel Aviv - Yafo',
        street: 'הרצל',
        house_number: '1',
      },
      confirmed: false,
      staff_photo: false,
      staff_acts: false,
    });
  });

  it('a member account gets the customer of its live binding, and confirmed follows details_confirmed_at', async () => {
    const b = await seedBranch();
    const acct = await seedVerifiedActor();
    const m = await bindMember(acct.accountId, acct.phone, b);
    await owner`update app.customers set name_en = ${EN}, birth_date = '1990-05-17' where id = ${m.customerId}`;
    expect(await meDetails(acct)).toEqual({
      kind: 'member',
      name_he: null,
      name_en: EN,
      first_name_he: null,
      last_name_he: null,
      first_name_en: 'Dana',
      last_name_en: 'Levi',
      gender: null,
      birth_date: '1990-05-17',
      email: null,
      home_address: null,
      confirmed: false,
      staff_photo: false,
      staff_acts: false,
    });
    await setMyDetails(acct, { he: HE, en: EN, gender: 'male', birth: '1990-05-17' });
    expect(await meDetails(acct)).toMatchObject({ kind: 'member', gender: 'male', confirmed: true });
  });

  it('returns null for an account with only a pending admission', async () => {
    const pending = await seedVerifiedActor();
    expect(await meDetails(pending)).toBeNull();
  });

  it('ignores a revoked binding and a disabled staff row', async () => {
    const b = await seedBranch();
    const gone = await seedBranch();
    const acct = await seedVerifiedActor();
    const m = await bindMember(acct.accountId, acct.phone, b);
    await owner`update app.member_auth_bindings set revoked_at = now() where member_id = ${m.memberId}`;
    await linkStaff(acct.accountId, gone.orgId, acct.phone, 'disabled');
    expect(await meDetails(acct)).toBeNull();
  });
});

describe('set_my_contact', () => {
  it('writes email to every live customer and active staff row, the address to staff only, and only what is asked', async () => {
    const b1 = await seedBranch();
    const b3 = await seedBranch();
    const acct = await seedVerifiedActor();
    const m = await bindMember(acct.accountId, acct.phone, b1);
    const staffId = await linkStaff(acct.accountId, b3.orgId, acct.phone);
    const before = await accountVersion(acct.accountId);
    const v = await setMyContact(acct, 'new@example.invalid', TLV, true, true);
    expect(v).toBeGreaterThan(before);
    const [c] = await owner`select email from app.customers where id = ${m.customerId}`;
    const [s] = await owner`select email, home_country, home_city_code, home_street, home_house_number from app.staff_members where id = ${staffId}`;
    expect(c?.['email']).toBe('new@example.invalid');
    expect({ ...s }).toEqual({ email: 'new@example.invalid', ...STORED_TLV });
    // only the address
    await setMyContact(acct, 'ignored@example.invalid', TLV2, false, true);
    const [c2] = await owner`select email from app.customers where id = ${m.customerId}`;
    const [s2] = await owner`select email, home_country, home_city_code, home_street, home_house_number from app.staff_members where id = ${staffId}`;
    expect(c2?.['email']).toBe('new@example.invalid');
    expect({ ...s2 }).toEqual({ email: 'new@example.invalid', ...STORED_TLV, home_street: 'דיזנגוף', home_house_number: '2' });
    // the client's email is optional: asking for it with null clears it
    await setMyContact(acct, null, null, true, false);
    const [c3] = await owner`select email from app.customers where id = ${m.customerId}`;
    const [s3] = await owner`select email, home_country, home_city_code, home_street, home_house_number from app.staff_members where id = ${staffId}`;
    expect(c3?.['email']).toBeNull();
    expect({ ...s3 }).toEqual({ email: null, ...STORED_TLV, home_street: 'דיזנגוף', home_house_number: '2' });
  });
});

describe('set_member_details', () => {
  function setDetails(b: Branch, actor: Actor, memberId: string, version: number, gender: string | null, birth: string | null) {
    return asApi(ctxOf(b, actor), async (tx) => {
      const [r] = await tx`
        select app.set_member_details(${memberId}::uuid, ${version}::bigint, ${gender}::text, ${birth}::date) as v`;
      return Number(r?.['v']);
    });
  }
  async function memberVersion(memberId: string): Promise<number> {
    const [r] = await owner`select version from app.member_records where id = ${memberId}`;
    return Number(r?.['version']);
  }
  async function readCustomer(customerId: string) {
    const [r] = await owner`select gender, birth_date::text as birth_date, form_of_address from app.customers where id = ${customerId}`;
    return { ...r };
  }

  it('a trainer edits only their own current trainee', async () => {
    const b = await seedBranch();
    const trainer = await staffOf(b, 'trainer');
    const mine = await seedMember(b);
    const notMine = await seedMember(b);
    await owner`
      insert into app.provider_profiles (organization_id, branch_id, staff_id, provider_kind, enabled, whatsapp_opt_in)
      values (${b.orgId}, ${b.branchId}, ${trainer.staffId!}, 'trainer', true, false)`;
    await assignTrainer(b, mine.memberId, trainer.staffId!);
    const v = await memberVersion(mine.memberId);
    expect(await setDetails(b, trainer, mine.memberId, v, 'female', '1990-05-17')).toBe(v + 1);
    expect(await readCustomer(mine.customerId)).toEqual({ gender: 'female', birth_date: '1990-05-17', form_of_address: 'feminine' });
    await expectRule(setDetails(b, trainer, notMine.memberId, await memberVersion(notMine.memberId), 'male', '1990-05-17'), 'FORBIDDEN');
    expect(await readCustomer(notMine.customerId)).toEqual({ gender: null, birth_date: null, form_of_address: null });
  });

  it('a receptionist in another branch is refused', async () => {
    const b = await seedBranch();
    const elsewhere = await seedBranchIn(b.orgId);
    const away = await staffOf(elsewhere, 'receptionist');
    const here = await staffOf(b, 'receptionist');
    const m = await seedMember(b);
    const v = await memberVersion(m.memberId);
    await expectRule(setDetails(elsewhere, away, m.memberId, v, 'male', '1990-05-17'), 'NOT_FOUND');
    expect(await readCustomer(m.customerId)).toEqual({ gender: null, birth_date: null, form_of_address: null });
    // the same call from the member's own branch works
    expect(await setDetails(b, here, m.memberId, v, 'male', '1990-05-17')).toBe(v + 1);
  });

  it('the version moves, a stale one conflicts and an unchanged write is a no-op', async () => {
    const b = await seedBranch();
    const mgr = await staffOf(b, 'manager');
    const m = await seedMember(b);
    const v0 = await memberVersion(m.memberId);
    const v1 = await setDetails(b, mgr, m.memberId, v0, 'other', '1990-05-17');
    expect(v1).toBe(v0 + 1);
    expect(await memberVersion(m.memberId)).toBe(v1);
    expect(await readCustomer(m.customerId)).toEqual({ gender: 'other', birth_date: '1990-05-17', form_of_address: 'prefer_not_to_say' });
    await expectRule(setDetails(b, mgr, m.memberId, v0, 'male', '1990-05-17'), 'VERSION_CONFLICT');
    expect(await setDetails(b, mgr, m.memberId, v1, 'other', '1990-05-17')).toBe(v1);
    expect(await memberVersion(m.memberId)).toBe(v1);
  });

  it('refuses tomorrow in Asia/Jerusalem, a member caller and a read-only grant', async () => {
    const b = await seedBranch();
    const mgr = await staffOf(b, 'manager');
    const m = await seedMember(b);
    const v = await memberVersion(m.memberId);
    const { today, tomorrow } = await jerusalemDays();
    await expectRule(setDetails(b, mgr, m.memberId, v, 'male', tomorrow), 'DETAILS_INVALID');
    expect(await memberVersion(m.memberId)).toBe(v);
    expect(await setDetails(b, mgr, m.memberId, v, 'male', today)).toBe(v + 1);
    const actor = await seedMemberActor(b);
    await expectRule(setDetails(b, actor, actor.memberId, await memberVersion(actor.memberId), 'male', today), 'STAFF_GRANT_REQUIRED');
    const reader = await seedStaffActor(b, 'manager');
    await expectRule(setDetails(b, reader, m.memberId, v + 1, 'female', today), 'STAFF_GRANT_REQUIRED');
  });
});

describe('set_member_photo', () => {
  function setPhoto(b: Branch, actor: Actor, memberId: string, mediaId: string | null) {
    return asApi(ctxOf(b, actor), async (tx) => {
      const [r] = await tx`select app.set_member_photo(${memberId}::uuid, ${mediaId}::uuid) as v`;
      return Number(r?.['v']);
    });
  }
  async function photoOf(memberId: string) {
    const [r] = await owner`select photo_media_id, photo_purpose from app.member_records where id = ${memberId}`;
    return { ...r };
  }

  it('only the member themself sets and clears the photo', async () => {
    const b = await seedBranch();
    const m1 = await seedMemberActor(b);
    const m2 = await seedMemberActor(b);
    const manager = await staffOf(b, 'manager');
    const media = await seedMedia(b, 'member_photo', { uploadedBy: m1.accountId });
    await expectRule(setPhoto(b, manager, m1.memberId, media.id), 'FORBIDDEN');
    await expectRule(setPhoto(b, m2, m1.memberId, media.id), 'FORBIDDEN');
    expect(await photoOf(m1.memberId)).toEqual({ photo_media_id: null, photo_purpose: 'member_photo' });
    const [v0] = await owner`select version from app.member_records where id = ${m1.memberId}`;
    const v = await setPhoto(b, m1, m1.memberId, media.id);
    expect(v).toBe(Number(v0?.['version']) + 1);
    expect(await photoOf(m1.memberId)).toEqual({ photo_media_id: media.id, photo_purpose: 'member_photo' });
    // a file sits in one member's slot only
    await expectRule(setPhoto(b, m2, m2.memberId, media.id), 'FORBIDDEN');
    await expectSqlState(
      owner`update app.member_records set photo_media_id = ${media.id} where id = ${m2.memberId}`,
      '23505',
      'member_records_photo_media_key',
    );
    // clearing
    await setPhoto(b, m1, m1.memberId, null);
    expect(await photoOf(m1.memberId)).toEqual({ photo_media_id: null, photo_purpose: 'member_photo' });
  });

  it('a staff_photo media row is refused by the FK purpose', async () => {
    const b = await seedBranch();
    const m = await seedMemberActor(b);
    const wrong = await seedMedia(b, 'staff_photo', { uploadedBy: m.accountId });
    await expectSqlState(setPhoto(b, m, m.memberId, wrong.id), '23503', 'member_records_photo_fk');
    expect((await photoOf(m.memberId))['photo_media_id']).toBeNull();
  });

  it('a media row of another branch is refused', async () => {
    const b = await seedBranch();
    const elsewhere = await seedBranchIn(b.orgId);
    const m = await seedMemberActor(b);
    const foreign = await seedMedia(elsewhere, 'member_photo', { uploadedBy: m.accountId });
    await expectRule(setPhoto(b, m, m.memberId, foreign.id), 'FORBIDDEN');
    await expectRule(setPhoto(b, m, m.memberId, randomUUID()), 'FORBIDDEN');
  });

  it('a media row uploaded by another account is refused', async () => {
    const b = await seedBranch();
    const m = await seedMemberActor(b);
    const other = await seedMemberActor(b);
    const theirs = await seedMedia(b, 'member_photo', { uploadedBy: other.accountId });
    await expectRule(setPhoto(b, m, m.memberId, theirs.id), 'FORBIDDEN');
    expect((await photoOf(m.memberId))['photo_media_id']).toBeNull();
  });

  it('a row that is not attached yet is refused', async () => {
    const b = await seedBranch();
    const m = await seedMemberActor(b);
    const pending = await seedMedia(b, 'member_photo', { uploadedBy: m.accountId, state: 'pending' });
    await expectRule(setPhoto(b, m, m.memberId, pending.id), 'MEDIA_INVALID');
  });

  it('the member_photo slot counts as in use for the other slots', async () => {
    const b = await seedBranch();
    const m = await seedMemberActor(b);
    const media = await seedMedia(b, 'member_photo', { uploadedBy: m.accountId });
    await setPhoto(b, m, m.memberId, media.id);
    await expectRule(
      owner`select app.media_slot_check(${b.orgId}::uuid, ${b.branchId}::uuid, ${media.id}::uuid, 'member_photo')`,
      'MEDIA_INVALID',
    );
  });
});

describe('member photo media rows', () => {
  const rowOf = (b: Branch, id: string, purpose: string, uploader: string) =>
    [id, b.orgId, b.branchId, purpose, `${b.orgId}/${b.branchId}/${purpose}/${id}`, uploader] as const;
  function insertRow(tx: postgres.TransactionSql, b: Branch, purpose: string, uploader: string) {
    const id = randomUUID();
    const [i, o, br, p, path, u] = rowOf(b, id, purpose, uploader);
    return tx`
      insert into app.media_objects
        (id, organization_id, branch_id, purpose, content_type, declared_byte_size, object_path, state, uploaded_by_account_id)
      values (${i}, ${o}, ${br}, ${p}, 'image/png', 1000, ${path}, 'pending', ${u}) returning id`;
  }

  it('a member inserts and updates their own pending member_photo row', async () => {
    const b = await seedBranch();
    const m = await seedMemberActor(b);
    await asApi(ctxOf(b, m), async (tx) => {
      const [row] = await insertRow(tx, b, 'member_photo', m.accountId);
      const small = await insertRow(tx, b, 'member_photo_small', m.accountId);
      expect(small).toHaveLength(1);
      const updated = await tx`
        update app.media_objects set state = 'attached', byte_size = 1000, attached_at = now()
         where id = ${row!['id'] as string} returning id`;
      expect(updated).toHaveLength(1);
    });
  });

  it('a member cannot insert a staff_photo row, or a member_photo row of another account', async () => {
    const b = await seedBranch();
    const m = await seedMemberActor(b);
    const other = await seedMemberActor(b);
    await expectSqlState(asApi(ctxOf(b, m), (tx) => insertRow(tx, b, 'staff_photo', m.accountId)), '42501');
    await expectSqlState(asApi(ctxOf(b, m), (tx) => insertRow(tx, b, 'certificate_file', m.accountId)), '42501');
    await expectSqlState(asApi(ctxOf(b, m), (tx) => insertRow(tx, b, 'member_photo', other.accountId)), '42501');
  });

  it("a member cannot select or update another member's photo row", async () => {
    const b = await seedBranch();
    const m = await seedMemberActor(b);
    const other = await seedMemberActor(b);
    const theirs = await seedMedia(b, 'member_photo', { uploadedBy: other.accountId, small: {} });
    const seen = (actor: Actor) =>
      asApi(ctxOf(b, actor), (tx) => tx`select id from app.media_objects where purpose in ('member_photo', 'member_photo_small')`);
    expect((await seen(m)).map((r) => r['id'])).toEqual([]);
    expect((await seen(other)).map((r) => r['id']).sort()).toEqual([theirs.id, theirs.smallId!].sort());
    const changed = await asApi(
      ctxOf(b, m),
      (tx) => tx`update app.media_objects set state = 'retired', retired_at = now() where id = ${theirs.id} returning id`,
    );
    expect(changed).toHaveLength(0);
  });

  it('a member still selects attached staff_photo and certificate rows', async () => {
    const b = await seedBranch();
    const m = await seedMemberActor(b);
    const photo = await seedMedia(b, 'staff_photo');
    const cert = await seedMedia(b, 'certificate_file');
    const pending = await seedMedia(b, 'staff_photo', { state: 'pending' });
    const rows = await asApi(ctxOf(b, m), (tx) => tx`select id from app.media_objects`);
    const ids = rows.map((r) => r['id']);
    expect(ids).toEqual(expect.arrayContaining([photo.id, cert.id]));
    expect(ids).not.toContain(pending.id);
  });

  it('staff of the branch select member_photo rows; staff of another branch do not', async () => {
    const b = await seedBranch();
    const elsewhere = await seedBranch();
    const m = await seedMemberActor(b);
    const photo = await seedMedia(b, 'member_photo', { uploadedBy: m.accountId, small: {} });
    const trainer = await staffOf(b, 'trainer');
    const away = await staffOf(elsewhere, 'manager');
    const read = (bb: Branch, actor: Actor) =>
      asApi(ctxOf(bb, actor), (tx) => tx`select id from app.media_objects where purpose = 'member_photo'`);
    expect((await read(b, trainer)).map((r) => r['id'])).toEqual([photo.id]);
    expect(await read(elsewhere, away)).toHaveLength(0);
  });
});

describe('email and address stay with the person (D467, ruling 15)', () => {
  it('app_api cannot update customers.email directly; set_my_contact can', async () => {
    const b = await seedBranch();
    const manager = await staffOf(b, 'manager');
    const m = await seedMemberActor(b);
    const customerId = await customerOf(m.memberId);
    // positive control: the manager's update of the same row passes the policy for another column
    const touched = await asApi(
      ctxOf(b, manager),
      (tx) => tx`update app.customers set name_en = ${EN} where id = ${customerId} returning id`,
    );
    expect(touched).toHaveLength(1);
    await expectRule(
      asApi(ctxOf(b, manager), (tx) => tx`update app.customers set email = 'staff@example.invalid' where id = ${customerId}`),
      'FORBIDDEN',
    );
    // writing the same value is not a change
    await asApi(ctxOf(b, manager), (tx) => tx`update app.customers set email = email where id = ${customerId}`);
    const [none] = await owner`select email from app.customers where id = ${customerId}`;
    expect(none?.['email']).toBeNull();
    await setMyContact(m, 'me@example.invalid', null, true, false);
    const [c] = await owner`select email from app.customers where id = ${customerId}`;
    expect(c?.['email']).toBe('me@example.invalid');
  });

  it('app_api cannot update staff_members.email or the address columns directly, even with staff.admin', async () => {
    const b = await seedBranch();
    const manager = await staffOf(b, 'manager');
    const trainer = await staffOf(b, 'trainer');
    for (const target of [trainer.staffId!, manager.staffId!]) {
      // positive control: the manager's update of that row passes the policy and the ceiling for another column
      const touched = await asApi(
        ctxOf(b, manager),
        (tx) => tx`update app.staff_members set name_en = ${EN} where id = ${target} returning id`,
      );
      expect(touched).toHaveLength(1);
      await expectRule(
        asApi(ctxOf(b, manager), (tx) => tx`update app.staff_members set email = 'x@example.invalid' where id = ${target}`),
        'FORBIDDEN',
      );
      await expectRule(
        asApi(ctxOf(b, manager), (tx) => tx`update app.staff_members set home_street = 'הרצל' where id = ${target}`),
        'FORBIDDEN',
      );
    }
    const [r] = await owner`select email, home_country, home_city_code, home_street, home_house_number from app.staff_members where id = ${trainer.staffId!}`;
    expect({ ...r }).toEqual({ email: null, ...NO_ADDRESS });
    // the person's own writer passes
    await setMyContact(trainer, 'trainer@example.invalid', TLV, true, true);
    const [after] = await owner`select email, home_country, home_city_code, home_street, home_house_number from app.staff_members where id = ${trainer.staffId!}`;
    expect({ ...after }).toEqual({ email: 'trainer@example.invalid', ...STORED_TLV });
  });

  it('set_my_details and set_my_contact write email through the guard', async () => {
    const b = await seedBranch();
    const staff = await seedStaffActor(b, 'trainer');
    await seedStaffCardPhoto(b, staff.staffId!);
    await setMyDetails(staff, { he: HE, en: EN, gender: 'male', birth: '1990-05-17', email: 'one@example.invalid', ...TLV });
    const [s1] = await owner`select email from app.staff_members where id = ${staff.staffId!}`;
    expect(s1?.['email']).toBe('one@example.invalid');
    await setMyContact(staff, 'two@example.invalid', null, true, false);
    const [s2] = await owner`select email, home_country, home_city_code, home_street, home_house_number from app.staff_members where id = ${staff.staffId!}`;
    expect({ ...s2 }).toEqual({ email: 'two@example.invalid', ...STORED_TLV });
  });

  it('an INSERT of a customer with an email as app_api is allowed (registration, D466)', async () => {
    const b = await seedBranch();
    const manager = await staffOf(b, 'manager');
    await dry(ctxOf(b, manager), async (tx) => {
      await tx`
        insert into app.customers (id, organization_id, display_name, email)
        values (${randomUUID()}, ${b.orgId}, 'synthetic', 'client@example.invalid')`;
    });
  });
});

describe('import', () => {
  it('the import insert policy admits gender and birth_date, and a form of address only when it follows the gender', async () => {
    const b = await seedBranch();
    const batchId = await seedImportBatch(b);
    const approver = await seedManager(b);
    const digest = randomBytes(32);
    await owner`
      update app.import_batches
         set state = 'validated', row_count = 0, valid_count = 0, error_count = 0, validated_digest = ${digest},
             approved_by_staff_id = ${approver}, approved_at = now(), approved_digest = ${digest}
       where id = ${batchId}`;
    const ctx: ApiContext = { orgId: b.orgId, branchId: b.branchId, actor: operatorActor() };
    const asOperator = (fn: (tx: postgres.TransactionSql) => Promise<unknown>) =>
      dry(ctx, async (tx) => {
        await tx`select set_config('app.import_batch_id', ${batchId}, true)`;
        await fn(tx);
      });
    const insert = (tx: postgres.TransactionSql, gender: string | null, birth: string | null, form: string | null) =>
      tx`
        insert into app.customers (id, organization_id, display_name, gender, birth_date, email, form_of_address)
        values (${randomUUID()}, ${b.orgId}, 'synthetic', ${gender}, ${birth}::date, 'a@b.co', ${form})`;
    await asOperator((tx) => insert(tx, 'female', '1990-05-17', null));
    await asOperator((tx) => insert(tx, 'female', '1990-05-17', 'feminine'));
    await asOperator((tx) => insert(tx, null, null, null));
    // a form of address with no gender behind it is still refused
    await expectSqlState(asOperator((tx) => insert(tx, null, null, 'feminine')), '42501');
  });
});

describe('worker', () => {
  it('app_worker cannot select gender, birth_date, email or the address columns, and still reads form_of_address', async () => {
    for (const column of ['gender', 'birth_date', 'email']) {
      await expectSqlState(withWorker((tx) => tx.unsafe(`select ${column} from app.customers limit 1`)), '42501');
      await expectSqlState(withWorker((tx) => tx.unsafe(`select ${column} from app.staff_members limit 1`)), '42501');
    }
    for (const column of ['home_country', 'home_city_code', 'home_street', 'home_house_number']) {
      await expectSqlState(withWorker((tx) => tx.unsafe(`select ${column} from app.staff_members limit 1`)), '42501');
    }
    await expectSqlState(withWorker((tx) => tx.unsafe('select photo_media_id from app.member_records limit 1')), '42501');
    await expectSqlState(withWorker((tx) => tx.unsafe('select details_confirmed_at from app.app_accounts limit 1')), '42501');
    await withWorker((tx) => tx`select form_of_address from app.customers limit 1`);
    await withWorker((tx) => tx`select form_of_address from app.staff_members limit 1`);
    await withWorker((tx) => tx`select form_of_address from app.app_accounts limit 1`);
  });
});

describe('branch profile', () => {
  it('branch_profiles has no reception_phone_e164 column and public_branch_info returns no such column', async () => {
    const cols = await owner`
      select column_name from information_schema.columns
       where table_schema = 'app' and table_name = 'branch_profiles' and column_name = 'reception_phone_e164'`;
    expect(cols).toHaveLength(0);
    const b = await seedBranch();
    await seedBranchProfile(b);
    const rows = await asApiRaw((tx) => tx`select * from app.public_branch_info(${b.branchId})`);
    expect(rows).toHaveLength(1);
    expect(Object.keys(rows[0]!)).not.toContain('reception_phone_e164');
    expect(Object.keys(rows[0]!)).toContain('customer_service_phone_e164');
    const out = await owner`
      select pg_get_function_result('app.public_branch_info(uuid)'::regprocedure) as r`;
    expect(String(out[0]?.['r'])).not.toContain('reception_phone_e164');
  });
});

describe('the form of address follows a new link, and a birth date edit leaves it alone (#164)', () => {
  const formOf = async (accountId: string) =>
    (await owner`select form_of_address from app.app_accounts where id = ${accountId}`)[0]?.['form_of_address'] ?? null;

  /** What the sign-in does for a registered member's phone: the admission check binds the account to the member. */
  const admit = (b: Branch, actor: Actor) =>
    asApi(ctxOf(b, actor), async (tx) => tx`select app.admit_account(${b.branchId}::uuid) as r`);

  /** A registered member with the given gender and a verified account that is not yet bound. */
  async function memberWithGender(b: Branch, gender: string | null) {
    const phone = randomPhone();
    const m = await seedMember(b, { phone });
    await registerPhone(b, m.memberId);
    if (gender) await owner`update app.customers set gender = ${gender} where id = ${m.customerId}`;
    return { ...m, actor: await seedVerifiedActor(phone) };
  }

  it("a birth-date-only set_member_details leaves the bound account's form of address alone", async () => {
    const b = await seedBranch();
    const mgr = await staffOf(b, 'manager');
    const m = await seedMemberActor(b);
    const customerId = await customerOf(m.memberId);
    await owner`update app.customers set gender = 'female' where id = ${customerId}`;
    // the person picked another form at the details form
    await owner`update app.app_accounts set form_of_address = 'masculine' where id = ${m.accountId}`;
    const [v] = await owner`select version from app.member_records where id = ${m.memberId}`;
    await asApi(ctxOf(b, mgr), async (tx) => {
      await tx`select app.set_member_details(${m.memberId}::uuid, ${Number(v?.['version'])}::bigint, 'female'::text, '1990-05-17'::date)`;
    });
    expect(await formOf(m.accountId)).toBe('masculine');
    const [c] = await owner`select birth_date::text as birth, form_of_address from app.customers where id = ${customerId}`;
    expect({ ...c }).toEqual({ birth: '1990-05-17', form_of_address: 'feminine' });
  });

  it('a member registered with a gender: the account takes the form at the binding, before the details form is saved', async () => {
    const b = await seedBranch();
    const m = await memberWithGender(b, 'male');
    expect(await formOf(m.actor.accountId)).toBeNull();
    await admit(b, m.actor);
    expect(await owner`select 1 from app.member_auth_bindings where account_id = ${m.actor.accountId} and revoked_at is null`).toHaveLength(1);
    expect(await formOf(m.actor.accountId)).toBe('masculine');
  });

  it('a staff member with a gender: the account takes the form when link_staff_for_phone links it', async () => {
    const b = await seedBranch();
    const manager = await staffOf(b, 'manager');
    const holder = await seedVerifiedActor();
    const id = randomUUID();
    await owner`
      insert into app.staff_members (id, organization_id, display_name, state, phone_e164, gender)
      values (${id}, ${b.orgId}, ${'staff-' + id}, 'invited', ${holder.phone}, 'female')`;
    expect(await formOf(holder.accountId)).toBeNull();
    await asApi(ctxOf(b, manager), async (tx) => tx`select app.link_staff_for_phone(${holder.phone})`);
    expect(await owner`select account_id from app.staff_members where id = ${id}`).toMatchObject([{ account_id: holder.accountId }]);
    expect(await formOf(holder.accountId)).toBe('feminine');
  });

  it('an account that already has a form keeps it when bound to a record of another gender', async () => {
    const b = await seedBranch();
    const m = await memberWithGender(b, 'female');
    await owner`update app.app_accounts set form_of_address = 'masculine' where id = ${m.actor.accountId}`;
    await admit(b, m.actor);
    expect(await owner`select 1 from app.member_auth_bindings where account_id = ${m.actor.accountId} and revoked_at is null`).toHaveLength(1);
    expect(await formOf(m.actor.accountId)).toBe('masculine');
  });

  it('an account bound after its record lost its gender gets no form (D493)', async () => {
    const b = await seedBranch();
    const m = await memberWithGender(b, 'male');
    await owner`update app.customers set gender = null where id = ${m.customerId}`;
    await admit(b, m.actor);
    expect(await owner`select 1 from app.member_auth_bindings where account_id = ${m.actor.accountId} and revoked_at is null`).toHaveLength(1);
    expect(await formOf(m.actor.accountId)).toBeNull();
  });

  it("a record without a gender leaves the account's form null", async () => {
    const b = await seedBranch();
    const m = await memberWithGender(b, null);
    await admit(b, m.actor);
    expect(await owner`select 1 from app.member_auth_bindings where account_id = ${m.actor.accountId} and revoked_at is null`).toHaveLength(1);
    expect(await formOf(m.actor.accountId)).toBeNull();
  });
});
