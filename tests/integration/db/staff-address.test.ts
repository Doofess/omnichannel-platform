import type postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import { asApi, asApiRaw, expectRule, expectSqlState, owner, type ApiContext } from './support/db.js';
import {
  registerPhone,
  seedBranch,
  seedLegacyStreet,
  seedMember,
  seedOrg,
  seedStaff,
  seedStaffActor,
  seedStaffCardPhoto,
  seedVerifiedActor,
  type Actor,
  type Branch,
} from './support/fixtures.js';

/**
 * D507 (and the address part of D505): a staff member's home address is four columns (country, city, street, house
 * number), the city a row of the read-only app.localities. Table CHECKs hold what rows from before the change satisfy; the
 * rule that a street needs a city lives in the guard trigger and the two writers.
 */

const N = 1316;
const STREET = 'הרצל';
const LEGACY = 'הרצל 1, תל אביב';
const OLD_ADDRESS_COLUMNS = ['home_country', 'home_city_code', 'home_street', 'home_house_number'];

const accountCtx = (actor: Actor): ApiContext => ({ orgId: '', branchId: '', actor: { ...actor, role: 'account' } });
const ctxOf = (b: Branch, actor: Actor): ApiContext => ({ orgId: b.orgId, branchId: b.branchId, actor });

type Addr = { city: number | null; street: string | null; house: string | null };
const NONE: Addr = { city: null, street: null, house: null };

function setMyDetails(actor: Actor, a: Addr): Promise<number> {
  return asApi(accountCtx(actor), async (tx) => {
    const [r] = await tx`
      select app.set_my_details('דנה לוי'::text, 'Dana Levi'::text, 'female'::text, '1990-05-17'::date,
                                null::text, ${a.city}::integer, ${a.street}::text, ${a.house}::text) as v`;
    return Number(r?.['v']);
  });
}

function setMyContact(actor: Actor, email: string | null, a: Addr, setEmail: boolean, setAddress: boolean) {
  return asApi(accountCtx(actor), async (tx) => {
    const [r] = await tx`
      select app.set_my_contact(${email}::text, ${a.city}::integer, ${a.street}::text, ${a.house}::text,
                                ${setEmail}::boolean, ${setAddress}::boolean) as v`;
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

async function addressOf(staffId: string) {
  const [r] = await owner`
    select home_country, home_city_code, home_street, home_house_number from app.staff_members where id = ${staffId}`;
  return { ...r };
}

/** A bare staff row of a new organization, for the column checks. */
async function freshStaff(): Promise<string> {
  return seedStaff(await seedOrg());
}

/** The four columns with the guard trigger and the foreign key skipped (replica role), so a table CHECK is what answers. */
function viaReplica(staffId: string, set: { country: string | null; city: number | null; street: string | null; house: string | null }) {
  return owner.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`
      update app.staff_members
         set home_country = ${set.country}, home_city_code = ${set.city}, home_street = ${set.street},
             home_house_number = ${set.house}
       where id = ${staffId}`;
  });
}

const STORED_FULL = { home_country: 'IL', home_city_code: 3000, home_street: STREET, home_house_number: '12א' };
const FULL: Addr = { city: 3000, street: STREET, house: '12א' };

describe('app.localities', () => {
  it('holds the government list: count, a known row, readable by app_api', async () => {
    const [c] = await owner`select count(*)::int as n from app.localities`;
    expect(c?.['n']).toBe(N);
    const [j] = await owner`select name_he, name_en from app.localities where code = 3000`;
    expect({ ...j }).toEqual({ name_he: 'ירושלים', name_en: 'Jerusalem' });
    const [t] = await owner`select name_he, name_en from app.localities where code = 5000`;
    expect({ ...t }).toEqual({ name_he: 'תל אביב - יפו', name_en: 'Tel Aviv - Yafo' });
    const [seen] = await asApiRaw((tx) => tx`select count(*)::int as n from app.localities`);
    expect(seen?.['n']).toBe(N);
  });

  it('app_api cannot insert, update or delete a row', async () => {
    await expectSqlState(asApiRaw((tx) => tx`insert into app.localities (code, name_he) values (999999, 'בדיקה')`), '42501');
    await expectSqlState(asApiRaw((tx) => tx`update app.localities set name_en = 'X' where code = 3000`), '42501');
    await expectSqlState(asApiRaw((tx) => tx`delete from app.localities where code = 3000`), '42501');
  });
});

describe('the columns', () => {
  it('no home_address column remains; the four columns exist only on staff_members', async () => {
    const old = await owner`
      select table_name from information_schema.columns where table_schema = 'app' and column_name = 'home_address'`;
    expect(old).toHaveLength(0);
    const cols = await owner`
      select table_name, column_name from information_schema.columns
       where table_schema = 'app' and column_name = any(${OLD_ADDRESS_COLUMNS}::text[]) order by column_name`;
    expect(cols.map((c) => `${String(c['table_name'])}.${String(c['column_name'])}`)).toEqual(
      OLD_ADDRESS_COLUMNS.slice().sort().map((c) => `staff_members.${c}`),
    );
  });

  it('refuses a bad country, a country without a city and a city without a country', async () => {
    const id = await freshStaff();
    await expectSqlState(
      owner`update app.staff_members set home_country = 'US', home_city_code = 5000 where id = ${id}`,
      '23514',
      'staff_members_home_country_check',
    );
    await expectSqlState(
      owner`update app.staff_members set home_country = 'IL' where id = ${id}`,
      '23514',
      'staff_members_home_country_city_check',
    );
    await expectSqlState(
      owner`update app.staff_members set home_city_code = 5000 where id = ${id}`,
      '23514',
      'staff_members_home_country_city_check',
    );
  });

  it('refuses a street that is padded, one character or over 200, and accepts 2, 200 code points and emoji', async () => {
    const id = await freshStaff();
    for (const bad of [' ab', 'x', 'א'.repeat(201)]) {
      await expectSqlState(
        owner`update app.staff_members set home_country = 'IL', home_city_code = 5000, home_street = ${bad} where id = ${id}`,
        '23514',
        'staff_members_home_street_check',
      );
    }
    for (const ok of ['ab', 'א'.repeat(200), '😀😀']) {
      await owner`update app.staff_members set home_country = 'IL', home_city_code = 5000, home_street = ${ok} where id = ${id}`;
      expect((await addressOf(id)).home_street).toBe(ok);
    }
  });

  it('refuses a house number outside digits, Latin letters, Hebrew letters and /, however long, and accepts the rest', async () => {
    const id = await freshStaff();
    const bad = ['', ' 1', '12 א', '12-3', "12'", '١٢', '12345678901', 'é', '1\n', '12ְ', 'א́', '１２'];
    for (const h of bad) {
      await expectSqlState(
        owner`
          update app.staff_members
             set home_country = 'IL', home_city_code = 5000, home_street = ${STREET}, home_house_number = ${h}
           where id = ${id}`,
        '23514',
        'staff_members_home_house_number_check',
      );
    }
    for (const ok of ['1', '12א', '12/3', '3B', 'ך', '1234567890', 'א', 'ת', 'ם']) {
      await owner`
        update app.staff_members
           set home_country = 'IL', home_city_code = 5000, home_street = ${STREET}, home_house_number = ${ok}
         where id = ${id}`;
      expect((await addressOf(id)).home_house_number).toBe(ok);
    }
  });

  it('refuses a house number without a street or without a city (the table CHECK, with the guard trigger skipped)', async () => {
    const id = await freshStaff();
    await expectSqlState(
      viaReplica(id, { country: null, city: null, street: STREET, house: '1' }),
      '23514',
      'staff_members_home_house_number_tree_check',
    );
    await expectSqlState(
      viaReplica(id, { country: 'IL', city: 5000, street: null, house: '1' }),
      '23514',
      'staff_members_home_house_number_tree_check',
    );
    // a street without a city satisfies the table; only the trigger and the writers refuse it
    await viaReplica(id, { country: null, city: null, street: STREET, house: null });
    expect(await addressOf(id)).toEqual({
      home_country: null,
      home_city_code: null,
      home_street: STREET,
      home_house_number: null,
    });
  });

  it('refuses a city that is not in app.localities', async () => {
    const id = await freshStaff();
    await expectSqlState(
      owner`update app.staff_members set home_country = 'IL', home_city_code = 999999 where id = ${id}`,
      '23503',
      'staff_members_home_city_code_fkey',
    );
  });
});

describe('the guard trigger', () => {
  it('app_api cannot change any address column, even with staff.admin; name_en passes', async () => {
    const b = await seedBranch();
    const manager = await seedStaffActor(b, 'manager', { write: true });
    const trainer = await seedStaffActor(b, 'trainer', { write: true });
    const target = trainer.staffId!;
    const touched = await asApi(
      ctxOf(b, manager),
      (tx) => tx`update app.staff_members set name_en = 'Trainer' where id = ${target} returning id`,
    );
    expect(touched).toHaveLength(1);
    const sets: ((tx: postgres.TransactionSql) => PromiseLike<unknown>)[] = [
      (tx: postgres.TransactionSql) => tx`update app.staff_members set home_country = 'IL' where id = ${target}`,
      (tx: postgres.TransactionSql) => tx`update app.staff_members set home_city_code = 5000 where id = ${target}`,
      (tx: postgres.TransactionSql) => tx`update app.staff_members set home_street = ${STREET} where id = ${target}`,
      (tx: postgres.TransactionSql) => tx`update app.staff_members set home_house_number = '1' where id = ${target}`,
      (tx: postgres.TransactionSql) =>
        tx`update app.staff_members set home_country = 'IL', home_city_code = 5000, home_street = ${STREET} where id = ${target}`,
    ];
    for (const set of sets) {
      await expectRule(
        asApi(ctxOf(b, manager), async (tx) => { await set(tx); }),
        'FORBIDDEN',
      );
    }
    expect(await addressOf(target)).toEqual({
      home_country: null,
      home_city_code: null,
      home_street: null,
      home_house_number: null,
    });
  });

  it('an owner update that gives a city-less row a street is DETAILS_INCOMPLETE', async () => {
    const id = await freshStaff();
    await expectRule(
      Promise.resolve(owner`update app.staff_members set home_street = ${STREET} where id = ${id}`),
      'DETAILS_INCOMPLETE',
    );
    await expectRule(
      Promise.resolve(owner`update app.staff_members set home_country = 'IL', home_city_code = 5000, home_house_number = '1' where id = ${id}`),
      'DETAILS_INCOMPLETE',
    );
    // a city alone and the full tree pass
    await owner`update app.staff_members set home_country = 'IL', home_city_code = 5000 where id = ${id}`;
    await owner`update app.staff_members set home_street = ${STREET}, home_house_number = '1' where id = ${id}`;
  });

  it('a legacy street can stay while other columns change; the writers keep it', async () => {
    const b = await seedBranch();
    const manager = await seedStaffActor(b, 'manager', { write: true });
    const trainer = await seedStaffActor(b, 'trainer', { write: true });
    const target = trainer.staffId!;
    await seedLegacyStreet(target, LEGACY);
    const touched = await asApi(
      ctxOf(b, manager),
      (tx) => tx`update app.staff_members set name_en = 'Trainer' where id = ${target} returning id`,
    );
    expect(touched).toHaveLength(1);
    await owner`update app.staff_members set name_he = 'מאמן' where id = ${target}`;
    await setMyContact(trainer, 'legacy@example.invalid', NONE, true, false);
    const [r] = await owner`select email, home_street, home_city_code from app.staff_members where id = ${target}`;
    expect({ ...r }).toEqual({ email: 'legacy@example.invalid', home_street: LEGACY, home_city_code: null });
  });
});

describe('set_my_details', () => {
  it('stores a full address with country IL, and a city alone', async () => {
    const b = await seedBranch();
    const staff = await seedStaffActor(b, 'trainer');
    await seedStaffCardPhoto(b, staff.staffId!);
    await setMyDetails(staff, FULL);
    expect(await addressOf(staff.staffId!)).toEqual(STORED_FULL);
    await setMyDetails(staff, { city: 5000, street: null, house: null });
    expect(await addressOf(staff.staffId!)).toEqual({
      home_country: 'IL',
      home_city_code: 5000,
      home_street: null,
      home_house_number: null,
    });
  });

  it('a street with no city, or a house number with no street, is DETAILS_INCOMPLETE and nothing moves', async () => {
    const b = await seedBranch();
    const staff = await seedStaffActor(b, 'trainer');
    await seedStaffCardPhoto(b, staff.staffId!);
    const before = await accountVersion(staff.accountId);
    await expectRule(setMyDetails(staff, { city: null, street: STREET, house: null }), 'DETAILS_INCOMPLETE');
    await expectRule(setMyDetails(staff, { city: null, street: STREET, house: '1' }), 'DETAILS_INCOMPLETE');
    await expectRule(setMyDetails(staff, { city: 5000, street: null, house: '1' }), 'DETAILS_INCOMPLETE');
    await expectRule(setMyDetails(staff, { city: null, street: null, house: '1' }), 'DETAILS_INCOMPLETE');
    expect(await accountVersion(staff.accountId)).toBe(before);
    expect((await addressOf(staff.staffId!)).home_street).toBeNull();
  });

  it('an unknown city is DETAILS_INVALID, not a foreign-key error', async () => {
    const b = await seedBranch();
    const staff = await seedStaffActor(b, 'trainer');
    await seedStaffCardPhoto(b, staff.staffId!);
    const before = await accountVersion(staff.accountId);
    await expectRule(setMyDetails(staff, { city: 999999, street: null, house: null }), 'DETAILS_INVALID');
    await expectRule(setMyDetails(staff, { city: 999999, street: STREET, house: '1' }), 'DETAILS_INVALID');
    expect(await accountVersion(staff.accountId)).toBe(before);
  });

  it('all nulls clear a stored address, the country included', async () => {
    const b = await seedBranch();
    const staff = await seedStaffActor(b, 'trainer');
    await seedStaffCardPhoto(b, staff.staffId!);
    await setMyDetails(staff, FULL);
    expect(await addressOf(staff.staffId!)).toEqual(STORED_FULL);
    await setMyDetails(staff, NONE);
    expect(await addressOf(staff.staffId!)).toEqual({
      home_country: null,
      home_city_code: null,
      home_street: null,
      home_house_number: null,
    });
  });

  it('a legacy address sent back unchanged passes; a changed legacy street without a city does not', async () => {
    const b = await seedBranch();
    const staff = await seedStaffActor(b, 'trainer');
    await seedStaffCardPhoto(b, staff.staffId!);
    await seedLegacyStreet(staff.staffId!, LEGACY);
    await setMyDetails(staff, { city: null, street: LEGACY, house: null });
    expect((await addressOf(staff.staffId!)).home_street).toBe(LEGACY);
    await expectRule(setMyDetails(staff, { city: null, street: 'דיזנגוף 2', house: null }), 'DETAILS_INCOMPLETE');
    expect((await addressOf(staff.staffId!)).home_street).toBe(LEGACY);
    // picking a city and clearing the street are the two ways out
    await setMyDetails(staff, { city: 5000, street: LEGACY, house: null });
    expect(await addressOf(staff.staffId!)).toMatchObject({ home_country: 'IL', home_city_code: 5000, home_street: LEGACY });
  });

  it('a member account: no error, and the customer rows are untouched by the address', async () => {
    const b = await seedBranch();
    const acct = await seedVerifiedActor();
    const m = await seedMember(b, { phone: acct.phone });
    await registerPhone(b, m.memberId);
    await owner`
      insert into app.member_auth_bindings
        (organization_id, branch_id, member_id, account_id, verified_phone_e164, phone_proof_revision, registry_revision, bound_at)
      values (${b.orgId}, ${b.branchId}, ${m.memberId}, ${acct.accountId}, ${acct.phone}, 1, 1, now())`;
    await setMyDetails(acct, FULL);
    const [c] = await owner`select to_jsonb(c) as r from app.customers c where id = ${m.customerId}`;
    const keys = Object.keys(c?.['r'] as Record<string, unknown>);
    expect(keys.filter((k) => k.startsWith('home_'))).toEqual([]);
    const [n] = await owner`select name_he from app.customers where id = ${m.customerId}`;
    expect(n?.['name_he']).toBe('דנה לוי');
  });
});

describe('set_my_contact', () => {
  it('writes the address, clears it with nulls (the version moves), and keeps it when p_set_address is false', async () => {
    const b = await seedBranch();
    const staff = await seedStaffActor(b, 'trainer');
    await setMyContact(staff, null, FULL, false, true);
    expect(await addressOf(staff.staffId!)).toEqual(STORED_FULL);
    const kept = await accountVersion(staff.accountId);
    await setMyContact(staff, 'new@example.invalid', NONE, true, false);
    expect(await addressOf(staff.staffId!)).toEqual(STORED_FULL);
    const afterKeep = await accountVersion(staff.accountId);
    expect(afterKeep).toBeGreaterThan(kept);
    await setMyContact(staff, null, NONE, false, true);
    expect(await addressOf(staff.staffId!)).toEqual({
      home_country: null,
      home_city_code: null,
      home_street: null,
      home_house_number: null,
    });
    expect(await accountVersion(staff.accountId)).toBeGreaterThan(afterKeep);
  });

  it('refuses a broken tree and an unknown city; an email-only call ignores the address parameters', async () => {
    const b = await seedBranch();
    const staff = await seedStaffActor(b, 'trainer');
    const before = await accountVersion(staff.accountId);
    await expectRule(setMyContact(staff, null, { city: null, street: STREET, house: null }, false, true), 'DETAILS_INCOMPLETE');
    await expectRule(setMyContact(staff, null, { city: 5000, street: null, house: '1' }, false, true), 'DETAILS_INCOMPLETE');
    await expectRule(setMyContact(staff, null, { city: 999999, street: null, house: null }, false, true), 'DETAILS_INVALID');
    expect(await accountVersion(staff.accountId)).toBe(before);
    await setMyContact(staff, null, { city: 999999, street: STREET, house: null }, true, false);
    expect(await addressOf(staff.staffId!)).toMatchObject({ home_street: null });
  });

  it('a legacy address is kept by an email-only call; a changed street without a city is refused', async () => {
    const b = await seedBranch();
    const staff = await seedStaffActor(b, 'trainer');
    await seedLegacyStreet(staff.staffId!, LEGACY);
    await setMyContact(staff, 'a@example.invalid', NONE, true, false);
    expect((await addressOf(staff.staffId!)).home_street).toBe(LEGACY);
    await setMyContact(staff, null, { city: null, street: LEGACY, house: null }, false, true);
    await expectRule(
      setMyContact(staff, null, { city: null, street: 'דיזנגוף 2', house: null }, false, true),
      'DETAILS_INCOMPLETE',
    );
  });
});

describe('me_details and home_address_json', () => {
  it('returns the address object for staff: full, legacy and none', async () => {
    const b = await seedBranch();
    const staff = await seedStaffActor(b, 'trainer');
    await seedStaffCardPhoto(b, staff.staffId!);
    expect((await meDetails(staff))?.['home_address']).toBeNull();
    await setMyDetails(staff, FULL);
    expect((await meDetails(staff))?.['home_address']).toEqual({
      country: 'IL',
      city_code: 3000,
      city_he: 'ירושלים',
      city_en: 'Jerusalem',
      street: STREET,
      house_number: '12א',
    });
    await setMyDetails(staff, NONE);
    await seedLegacyStreet(staff.staffId!, LEGACY);
    expect((await meDetails(staff))?.['home_address']).toEqual({
      country: null,
      city_code: null,
      city_he: null,
      city_en: null,
      street: LEGACY,
      house_number: null,
    });
    await owner.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update app.staff_members set home_street = null where id = ${staff.staffId!}`;
    });
    expect((await meDetails(staff))?.['home_address']).toBeNull();
  });

  it('a city without an English name returns city_en null', async () => {
    const [row] = await owner`select code, name_he from app.localities where name_en is null order by code limit 1`;
    expect(row).toBeDefined();
    const b = await seedBranch();
    const staff = await seedStaffActor(b, 'trainer');
    await seedStaffCardPhoto(b, staff.staffId!);
    await setMyDetails(staff, { city: Number(row?.['code']), street: null, house: null });
    expect((await meDetails(staff))?.['home_address']).toMatchObject({
      city_code: row?.['code'],
      city_he: row?.['name_he'],
      city_en: null,
    });
  });

  it('a member gets null', async () => {
    const b = await seedBranch();
    const acct = await seedVerifiedActor();
    const m = await seedMember(b, { phone: acct.phone });
    await registerPhone(b, m.memberId);
    await owner`
      insert into app.member_auth_bindings
        (organization_id, branch_id, member_id, account_id, verified_phone_e164, phone_proof_revision, registry_revision, bound_at)
      values (${b.orgId}, ${b.branchId}, ${m.memberId}, ${acct.accountId}, ${acct.phone}, 1, 1, now())`;
    const r = await meDetails(acct);
    expect(r).toMatchObject({ kind: 'member', home_address: null });
  });

  it('home_address_json is null for four nulls and an object otherwise', async () => {
    const [a] = await owner`select app.home_address_json(null, null, null, null) as j`;
    expect(a?.['j']).toBeNull();
    const [b] = await owner`select app.home_address_json('IL', 5000, ${STREET}, null) as j`;
    expect(b?.['j']).toEqual({
      country: 'IL',
      city_code: 5000,
      city_he: 'תל אביב - יפו',
      city_en: 'Tel Aviv - Yafo',
      street: STREET,
      house_number: null,
    });
    const [t] = await owner`
      select app.home_address_tree_ok(null, null, null) as e, app.home_address_tree_ok(5000, null, null) as c,
             app.home_address_tree_ok(null, ${STREET}, null) as s, app.home_address_tree_ok(5000, ${STREET}, '1') as f,
             app.home_address_tree_ok(5000, null, '1') as h`;
    expect({ ...t }).toEqual({ e: true, c: true, s: false, f: true, h: false });
  });
});
