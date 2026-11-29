import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { asApi, expectRule, expectSqlState, owner, type ApiContext } from './support/db.js';
import {
  assignTrainer,
  nextClientNumber,
  registerPhone,
  seedBranch,
  seedImportBatch,
  seedImportRow,
  seedMember,
  seedMemberActor,
  seedStaffActor,
  seedVerifiedActor,
  type Actor,
  type Branch,
} from './support/fixtures.js';

/**
 * Q1 (D542, D543): the first and last name parts beside the composed full names. The sync trigger keeps name_X equal to
 * app.join_name(first_name_X, last_name_X), splits a legacy full-name write at the first space, and the old 4-argument
 * app.set_member_names and 8-argument app.set_my_details keep working beside their part overloads.
 */

const PARTS = ['first_name_he', 'last_name_he', 'first_name_en', 'last_name_en'] as const;
type Part = (typeof PARTS)[number];
type Row = Record<Part | 'name_he' | 'name_en' | 'display_name', string | null>;

const COLS = 'first_name_he, last_name_he, first_name_en, last_name_en, name_he, name_en, display_name';

async function customerRow(id: string): Promise<Row> {
  const [r] = await owner.unsafe(`select ${COLS} from app.customers where id = $1`, [id]);
  return { ...r } as Row;
}

async function staffRow(id: string): Promise<Row> {
  const [r] = await owner.unsafe(`select ${COLS} from app.staff_members where id = $1`, [id]);
  return { ...r } as Row;
}

/** A customer inserted with exactly these columns, in its own transaction (the client number is checked at commit). */
async function insertCustomer(orgId: string, cols: Partial<Row>): Promise<string> {
  const id = randomUUID();
  await owner.begin(async (tx) => {
    await tx`insert into app.customers ${tx({ id, organization_id: orgId, ...cols })}`;
    await tx`
      insert into app.customer_numbers (organization_id, customer_id, client_number)
      values (${orgId}, ${id}, ${nextClientNumber()})`;
  });
  return id;
}

const row = (r: Partial<Row>): Row => ({
  first_name_he: null,
  last_name_he: null,
  first_name_en: null,
  last_name_en: null,
  name_he: null,
  name_en: null,
  display_name: null,
  ...r,
});

async function memberVersion(memberId: string): Promise<number> {
  const [r] = await owner`select version from app.member_records where id = ${memberId}`;
  return Number(r?.['version']);
}

type Names4 = { fh: string | null; lh: string | null; fe: string | null; le: string | null };

function setParts(b: Branch, actor: Actor, memberId: string, version: number, n: Names4) {
  return asApi({ orgId: b.orgId, branchId: b.branchId, actor }, async (tx) => {
    const [r] = await tx`
      select app.set_member_names(${memberId}, ${version}::bigint, ${n.fh}::text, ${n.lh}::text, ${n.fe}::text,
                                  ${n.le}::text) as v`;
    return Number(r?.['v']);
  });
}

function setFull(b: Branch, actor: Actor, memberId: string, version: number, he: string | null, en: string | null) {
  return asApi({ orgId: b.orgId, branchId: b.branchId, actor }, async (tx) => {
    const [r] = await tx`select app.set_member_names(${memberId}, ${version}::bigint, ${he}::text, ${en}::text) as v`;
    return Number(r?.['v']);
  });
}

const accountCtx = (actor: Actor): ApiContext => ({ orgId: '', branchId: '', actor: { ...actor, role: 'account' } });

function setMyDetailsParts(actor: Actor, n: Names4): Promise<number> {
  return asApi(accountCtx(actor), async (tx) => {
    const [r] = await tx`
      select app.set_my_details(${n.fh}::text, ${n.lh}::text, ${n.fe}::text, ${n.le}::text, 'female'::text,
                                '1990-05-17'::date, null::text, null::integer, null::text, null::text) as v`;
    return Number(r?.['v']);
  });
}

function setMyDetailsFull(actor: Actor, he: string | null, en: string | null): Promise<number> {
  return asApi(accountCtx(actor), async (tx) => {
    const [r] = await tx`
      select app.set_my_details(${he}::text, ${en}::text, 'female'::text, '1990-05-17'::date, null::text,
                                null::integer, null::text, null::text) as v`;
    return Number(r?.['v']);
  });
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

/** A staff row of the organization linked to the account. */
async function linkStaff(accountId: string, orgId: string, phone: string) {
  const id = randomUUID();
  await owner`
    insert into app.staff_members (id, organization_id, account_id, display_name, state, phone_e164)
    values (${id}, ${orgId}, ${accountId}, ${'staff-' + id}, 'active', ${phone})`;
  return id;
}

/** Clears every name of a person row with the triggers off (the CHECKs still apply), as a row saved without one. */
async function clearNames(table: 'customers' | 'staff_members', id: string) {
  await owner.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx.unsafe(
      `update app.${table} set name_he = null, name_en = null, display_name = null, first_name_he = null,
              last_name_he = null, first_name_en = null, last_name_en = null where id = $1`,
      [id],
    );
  });
}

describe('backfill', () => {
  it('backfill_splits_at_the_first_space', async () => {
    // The expressions of the migration's backfill, run over sample names.
    const samples = [
      'דנה בן דוד',
      '  Ben  ',
      'דנה  לוי',
      'Moshe כהן',
      'Dana Levi',
      'א',
      '',
      'x'.repeat(60) + ' y',
      'a ' + 'b'.repeat(60),
    ];
    const rows = await owner<{ first: string | null; last: string | null; name: string | null }[]>`
      select first, last, app.join_name(first, last) as name
        from (select btrim(left(app.name_first_part(v), 50)) as first,
                     nullif(btrim(left(app.name_last_part(v), 50)), '') as last, o
                from unnest(${samples}::text[]) with ordinality as t(v, o)) s
       order by o`;
    expect(rows.map((r) => [r.first, r.last, r.name])).toEqual([
      ['דנה', 'בן דוד', 'דנה בן דוד'],
      ['Ben', null, 'Ben'],
      ['דנה', 'לוי', 'דנה לוי'],
      ['Moshe', 'כהן', 'Moshe כהן'],
      ['Dana', 'Levi', 'Dana Levi'],
      ['א', null, 'א'],
      [null, null, null],
      ['x'.repeat(50), 'y', 'x'.repeat(50) + ' y'],
      ['a', 'b'.repeat(50), 'a ' + 'b'.repeat(50)],
    ]);
    const [nulls] = await owner`
      select app.name_first_part(null) as f, app.name_last_part(null) as l, app.name_first_part('   ') as bf,
             app.join_name(null, 'x') as j`;
    expect({ ...nulls }).toEqual({ f: null, l: null, bf: null, j: null });
    // Every stored person with a name has its parts (the composed CHECK holds them equal).
    const [left] = await owner`
      select (select count(*) from app.customers where (name_he is not null and first_name_he is null)
                                                    or (name_en is not null and first_name_en is null))::int as c,
             (select count(*) from app.staff_members where (name_he is not null and first_name_he is null)
                                                        or (name_en is not null and first_name_en is null))::int as s`;
    expect({ ...left }).toEqual({ c: 0, s: 0 });
  });
});

describe('the sync trigger', () => {
  it('insert_with_parts_composes_the_full_name', async () => {
    const b = await seedBranch();
    const id = await insertCustomer(b.orgId, { first_name_he: 'אנה מריה', last_name_he: 'כהן' });
    expect(await customerRow(id)).toEqual(
      row({ first_name_he: 'אנה מריה', last_name_he: 'כהן', name_he: 'אנה מריה כהן', display_name: 'אנה מריה כהן' }),
    );
    // Parts win over a full name given in the same insert; a first name alone composes to itself.
    const id2 = await insertCustomer(b.orgId, { name_he: 'משהו אחר', first_name_he: 'דנה', last_name_he: 'לוי', first_name_en: 'Dana' });
    expect(await customerRow(id2)).toEqual(
      row({ first_name_he: 'דנה', last_name_he: 'לוי', first_name_en: 'Dana', name_he: 'דנה לוי', name_en: 'Dana', display_name: 'דנה לוי' }),
    );
    // Staff, too.
    const sid = randomUUID();
    await owner`
      insert into app.staff_members (id, organization_id, first_name_en, last_name_en, state)
      values (${sid}, ${b.orgId}, 'Dana', 'Levi', 'active')`;
    expect(await staffRow(sid)).toEqual(
      row({ first_name_en: 'Dana', last_name_en: 'Levi', name_en: 'Dana Levi', display_name: 'Dana Levi' }),
    );
  });

  it('insert_with_full_name_only_splits_it', async () => {
    const b = await seedBranch();
    const id = await insertCustomer(b.orgId, { name_he: 'דנה בן דוד', name_en: 'Ben' });
    expect(await customerRow(id)).toEqual(
      row({
        first_name_he: 'דנה',
        last_name_he: 'בן דוד',
        first_name_en: 'Ben',
        name_he: 'דנה בן דוד',
        name_en: 'Ben',
        display_name: 'דנה בן דוד',
      }),
    );
  });

  it('insert_with_display_name_only_places_and_splits', async () => {
    const b = await seedBranch();
    const id = await insertCustomer(b.orgId, { display_name: 'Dana Levi' });
    expect(await customerRow(id)).toEqual(
      row({ first_name_en: 'Dana', last_name_en: 'Levi', name_en: 'Dana Levi', display_name: 'Dana Levi' }),
    );
    const sid = randomUUID();
    await owner`insert into app.staff_members (id, organization_id, display_name, state) values (${sid}, ${b.orgId}, '  דנה  לוי ', 'active')`;
    expect(await staffRow(sid)).toEqual(
      row({ first_name_he: 'דנה', last_name_he: 'לוי', name_he: 'דנה לוי', display_name: 'דנה לוי' }),
    );
  });

  it('update_of_a_part_recomposes', async () => {
    const b = await seedBranch();
    const id = await insertCustomer(b.orgId, { first_name_he: 'דנה', first_name_en: 'Dana', last_name_en: 'Levi' });
    await owner`update app.customers set last_name_he = 'כהן' where id = ${id}`;
    expect(await customerRow(id)).toMatchObject({ name_he: 'דנה כהן', display_name: 'דנה כהן', name_en: 'Dana Levi' });
    await owner`update app.customers set first_name_he = 'אנה מריה' where id = ${id}`;
    expect(await customerRow(id)).toMatchObject({ first_name_he: 'אנה מריה', last_name_he: 'כהן', name_he: 'אנה מריה כהן' });
    // An update of another column keeps the parts and the names.
    const before = await customerRow(id);
    await owner`update app.customers set gender = 'female' where id = ${id}`;
    expect(await customerRow(id)).toEqual(before);
    const staff = await seedStaffActor(b, 'trainer');
    await owner`update app.staff_members set first_name_he = 'רון', last_name_he = 'לוי' where id = ${staff.staffId!}`;
    expect(await staffRow(staff.staffId!)).toMatchObject({ name_he: 'רון לוי', display_name: 'רון לוי' });
  });

  it('legacy_full_name_update_resplits', async () => {
    const b = await seedBranch();
    const id = await insertCustomer(b.orgId, { first_name_he: 'דנה', last_name_he: 'לוי', first_name_en: 'Dana', last_name_en: 'Levi' });
    await owner`update app.customers set name_he = 'רות בן חיים' where id = ${id}`;
    expect(await customerRow(id)).toMatchObject({ first_name_he: 'רות', last_name_he: 'בן חיים', name_he: 'רות בן חיים' });
    // A one-word full name keeps only its first part; a null full name clears both parts.
    await owner`update app.customers set name_he = 'רות', name_en = null where id = ${id}`;
    expect(await customerRow(id)).toEqual(row({ first_name_he: 'רות', name_he: 'רות', display_name: 'רות' }));
    // A legacy full name is trimmed and split; a single word over 50 characters is not cut (its part CHECK reports it).
    await owner`update app.customers set name_en = ' Dana  Levi ' where id = ${id}`;
    expect(await customerRow(id)).toMatchObject({ first_name_en: 'Dana', last_name_en: 'Levi', name_en: 'Dana Levi' });
    await expectSqlState(
      owner`update app.customers set name_en = ${'x'.repeat(51)} where id = ${id}`,
      '23514',
      'customers_first_name_en_shape',
    );
    const staff = await seedStaffActor(b, 'trainer');
    await owner`update app.staff_members set name_en = 'Dana Levi' where id = ${staff.staffId!}`;
    expect(await staffRow(staff.staffId!)).toMatchObject({ first_name_en: 'Dana', last_name_en: 'Levi', name_en: 'Dana Levi' });
  });

  it('parts_win_over_a_full_name_in_one_update', async () => {
    const b = await seedBranch();
    const id = await insertCustomer(b.orgId, { first_name_he: 'דנה', last_name_he: 'לוי' });
    await owner`update app.customers set name_he = 'שם אחר לגמרי', last_name_he = 'כהן' where id = ${id}`;
    expect(await customerRow(id)).toMatchObject({ first_name_he: 'דנה', last_name_he: 'כהן', name_he: 'דנה כהן' });
  });

  it('clearing_both_parts_clears_the_language', async () => {
    const b = await seedBranch();
    const id = await insertCustomer(b.orgId, { first_name_he: 'דנה', last_name_he: 'לוי', first_name_en: 'Dana', last_name_en: 'Levi' });
    await owner`update app.customers set first_name_he = null, last_name_he = null where id = ${id}`;
    expect(await customerRow(id)).toEqual(
      row({ first_name_en: 'Dana', last_name_en: 'Levi', name_en: 'Dana Levi', display_name: 'Dana Levi' }),
    );
  });

  it('clearing_every_part_is_name_required', async () => {
    const b = await seedBranch();
    const id = await insertCustomer(b.orgId, { first_name_he: 'דנה', last_name_he: 'לוי', first_name_en: 'Dana', last_name_en: 'Levi' });
    await expectRule(
      owner`update app.customers set first_name_he = null, last_name_he = null, first_name_en = null, last_name_en = null
             where id = ${id}`,
      'NAME_REQUIRED',
    );
    const staff = await seedStaffActor(b, 'trainer');
    await expectRule(owner`update app.staff_members set first_name_en = null where id = ${staff.staffId!}`, 'NAME_REQUIRED');
  });
});

describe('constraints', () => {
  it('rejects_bad_parts', async () => {
    const b = await seedBranch();
    const { customerId } = await seedMember(b);
    const staff = await seedStaffActor(b, 'trainer');
    for (const [table, id] of [
      ['customers', customerId],
      ['staff_members', staff.staffId!],
    ] as const) {
      for (const [set, params, constraint] of [
        ['first_name_he = $1, last_name_he = $2', [' דנה', 'לוי'], 'first_name_he_shape'],
        ['first_name_he = $1, last_name_he = $2', ['ד'.repeat(51), 'לוי'], 'first_name_he_shape'],
        ['first_name_he = $1, last_name_he = $2', ['דנה', 'לוי '], 'last_name_he_shape'],
        ['first_name_he = $1, last_name_he = $2', ['דנה', 'ל'.repeat(51)], 'last_name_he_shape'],
        ['first_name_he = null, last_name_he = $1', ['לוי'], 'last_name_he_needs_first'],
        ['first_name_en = $1, last_name_en = $2', ['Dana ', 'Levi'], 'first_name_en_shape'],
        ['first_name_en = $1, last_name_en = $2', ['Dana', ''], 'last_name_en_shape'],
        ['first_name_en = null, last_name_en = $1, first_name_he = $2', ['Levi', 'דנה'], 'last_name_en_needs_first'],
      ] as const) {
        await expectSqlState(
          owner.unsafe(`update app.${table} set ${set} where id = $${params.length + 1}`, [...params, id]),
          '23514',
          `${table}_${constraint}`,
        );
      }
      // 50 + 50 characters are allowed and compose a 101-character full name.
      await owner.unsafe(`update app.${table} set first_name_he = $1, last_name_he = $2 where id = $3`, [
        'ד'.repeat(50),
        'ל'.repeat(50),
        id,
      ]);
      const [r] = await owner.unsafe(`select char_length(name_he) as n from app.${table} where id = $1`, [id]);
      expect(r?.['n']).toBe(101);
    }
    // A stored full name that does not match its parts is refused (the trigger is off for this write).
    await expectSqlState(
      owner.begin(async (tx) => {
        await tx`set local session_replication_role = replica`;
        await tx`update app.customers set name_he = 'אחר' where id = ${customerId}`;
      }),
      '23514',
      'customers_name_he_composed',
    );
    // Import rows carry the shape and needs-first checks only, with no composed full name.
    const batch = await seedImportBatch(b);
    const ir = await seedImportRow(b, batch);
    await expectSqlState(
      owner`update app.import_rows set first_name_en = ${' Dana'} where id = ${ir}`,
      '23514',
      'import_rows_first_name_en_shape',
    );
    await expectSqlState(
      owner`update app.import_rows set first_name_he = 'דנה', last_name_he = ${'ל'.repeat(51)} where id = ${ir}`,
      '23514',
      'import_rows_last_name_he_shape',
    );
    await expectSqlState(
      owner`update app.import_rows set last_name_he = 'לוי' where id = ${ir}`,
      '23514',
      'import_rows_last_name_he_needs_first',
    );
    await owner`
      update app.import_rows
         set first_name_he = 'דנה', last_name_he = 'לוי', first_name_en = 'Dana', last_name_en = 'Levi', name_he = null
       where id = ${ir}`;
  });
});

describe('app.set_member_names with parts', () => {
  const DANA: Names4 = { fh: 'דנה', lh: 'לוי', fe: 'Dana', le: 'Levi' };

  it('set_member_names_parts_bumps_version_and_noop', async () => {
    const b = await seedBranch();
    const mgr = await seedStaffActor(b, 'manager', { write: true });
    const { memberId, customerId } = await seedMember(b);
    const v0 = await memberVersion(memberId);
    const v1 = await setParts(b, mgr, memberId, v0, DANA);
    expect(v1).toBe(v0 + 1);
    expect(await customerRow(customerId)).toEqual(
      row({ ...{ first_name_he: 'דנה', last_name_he: 'לוי', first_name_en: 'Dana', last_name_en: 'Levi' }, name_he: 'דנה לוי', name_en: 'Dana Levi', display_name: 'דנה לוי' }),
    );
    // The same four parts are a no-op that returns the current version.
    expect(await setParts(b, mgr, memberId, v1, DANA)).toBe(v1);
    expect(await memberVersion(memberId)).toBe(v1);
    // One changed part bumps the version; a language may be removed while the other stays.
    const v2 = await setParts(b, mgr, memberId, v1, { ...DANA, fh: 'אנה מריה', lh: 'כהן' });
    expect(v2).toBe(v1 + 1);
    expect(await customerRow(customerId)).toMatchObject({ name_he: 'אנה מריה כהן', display_name: 'אנה מריה כהן' });
    const v3 = await setParts(b, mgr, memberId, v2, { ...DANA, fh: null, lh: null });
    expect(await customerRow(customerId)).toMatchObject({ name_he: null, first_name_he: null, display_name: 'Dana Levi' });
    await expectRule(setParts(b, mgr, memberId, v3, { fh: null, lh: null, fe: null, le: null }), 'NAME_REQUIRED');
    await expectRule(setParts(b, mgr, memberId, v3 + 5, DANA), 'VERSION_CONFLICT');
    expect(await memberVersion(memberId)).toBe(v3);
    // A part that breaks its shape is the CHECK's.
    await expectSqlState(setParts(b, mgr, memberId, v3, { ...DANA, lh: ' לוי' }), '23514', 'customers_last_name_he_shape');
  });

  it('set_member_names_parts_trainer_reach', async () => {
    const b = await seedBranch();
    const trainer = await seedStaffActor(b, 'trainer', { write: true });
    const other = await seedStaffActor(b, 'trainer', { write: true });
    for (const t of [trainer, other]) {
      await owner`
        insert into app.provider_profiles (organization_id, branch_id, staff_id, provider_kind, enabled, whatsapp_opt_in)
        values (${b.orgId}, ${b.branchId}, ${t.staffId!}, 'trainer', true, false)`;
    }
    const mine = await seedMember(b);
    const theirs = await seedMember(b);
    await assignTrainer(b, mine.memberId, trainer.staffId!);
    await assignTrainer(b, theirs.memberId, other.staffId!);
    const v = await memberVersion(mine.memberId);
    expect(await setParts(b, trainer, mine.memberId, v, DANA)).toBe(v + 1);
    await expectRule(setParts(b, trainer, theirs.memberId, await memberVersion(theirs.memberId), DANA), 'NOT_FOUND');
    expect(await customerRow(theirs.customerId)).toMatchObject({ first_name_he: null, name_he: null });
    // A member in another branch and a read-only grant.
    const elsewhere = await seedMember(await seedBranch());
    const mgr = await seedStaffActor(b, 'manager', { write: true });
    await expectRule(setParts(b, mgr, elsewhere.memberId, 1, DANA), 'NOT_FOUND');
    const reader = await seedStaffActor(b, 'manager');
    await expectRule(setParts(b, reader, mine.memberId, v + 1, DANA), 'STAFF_GRANT_REQUIRED');
  });

  it('old_set_member_names_still_splits', async () => {
    const b = await seedBranch();
    const mgr = await seedStaffActor(b, 'manager', { write: true });
    const { memberId, customerId } = await seedMember(b);
    const v0 = await memberVersion(memberId);
    const v1 = await setFull(b, mgr, memberId, v0, 'דנה בן דוד', 'Dana Levi');
    expect(v1).toBe(v0 + 1);
    expect(await customerRow(customerId)).toEqual(
      row({
        first_name_he: 'דנה',
        last_name_he: 'בן דוד',
        first_name_en: 'Dana',
        last_name_en: 'Levi',
        name_he: 'דנה בן דוד',
        name_en: 'Dana Levi',
        display_name: 'דנה בן דוד',
      }),
    );
    // Unchanged full names stay a no-op; a one-word name lands as a first part alone.
    expect(await setFull(b, mgr, memberId, v1, 'דנה בן דוד', 'Dana Levi')).toBe(v1);
    await setFull(b, mgr, memberId, v1, 'דנה', 'Dana Levi');
    expect(await customerRow(customerId)).toMatchObject({ first_name_he: 'דנה', last_name_he: null, name_he: 'דנה' });
  });
});

describe('app.set_my_details with parts', () => {
  it('set_my_details_parts_first_form_writes_all_parts', async () => {
    const b = await seedBranch();
    const acct = await seedVerifiedActor();
    const m = await bindMember(acct.accountId, acct.phone, b);
    const staffId = await linkStaff(acct.accountId, b.orgId, acct.phone);
    const [a0] = await owner`select version from app.app_accounts where id = ${acct.accountId}`;
    const v = await setMyDetailsParts(acct, { fh: 'אנה מריה', lh: 'כהן', fe: 'Anna Maria', le: 'Cohen' });
    expect(v).toBeGreaterThan(Number(a0?.['version']));
    const expected = row({
      first_name_he: 'אנה מריה',
      last_name_he: 'כהן',
      first_name_en: 'Anna Maria',
      last_name_en: 'Cohen',
      name_he: 'אנה מריה כהן',
      name_en: 'Anna Maria Cohen',
      display_name: 'אנה מריה כהן',
    });
    expect(await customerRow(m.customerId)).toEqual(expected);
    expect(await staffRow(staffId)).toEqual(expected);
    const [c] = await owner`select gender, birth_date::text as birth from app.customers where id = ${m.customerId}`;
    expect({ ...c }).toEqual({ gender: 'female', birth: '1990-05-17' });
    const [a] = await owner`select details_confirmed_at is not null as done from app.app_accounts where id = ${acct.accountId}`;
    expect(a?.['done']).toBe(true);
  });

  it('set_my_details_parts_reopened_keeps_held_language_whole', async () => {
    const b = await seedBranch();
    const acct = await seedVerifiedActor();
    const m = await bindMember(acct.accountId, acct.phone, b);
    const staffId = await linkStaff(acct.accountId, b.orgId, acct.phone);
    // A held one-word Hebrew name (split from a legacy full name) and no English name.
    await owner`update app.customers set name_he = 'דנה', name_en = null where id = ${m.customerId}`;
    await owner`update app.staff_members set name_he = 'דנה', name_en = null where id = ${staffId}`;
    await owner`update app.app_accounts set details_confirmed_at = now() where id = ${acct.accountId}`;
    await setMyDetailsParts(acct, { fh: 'דנה', lh: 'כהן', fe: 'Dana', le: 'Cohen' });
    const expected = row({
      first_name_he: 'דנה',
      last_name_he: null,
      first_name_en: 'Dana',
      last_name_en: 'Cohen',
      name_he: 'דנה',
      name_en: 'Dana Cohen',
      display_name: 'דנה',
    });
    expect(await customerRow(m.customerId)).toEqual(expected);
    expect(await staffRow(staffId)).toEqual(expected);
    // A second reopened form changes neither held language.
    await setMyDetailsParts(acct, { fh: 'רות', lh: 'לוי', fe: 'Ruth', le: 'Levi' });
    expect(await customerRow(m.customerId)).toEqual(expected);
    expect(await staffRow(staffId)).toEqual(expected);
  });

  it('old_set_my_details_still_works', async () => {
    const b = await seedBranch();
    const acct = await seedVerifiedActor();
    const m = await bindMember(acct.accountId, acct.phone, b);
    const staffId = await linkStaff(acct.accountId, b.orgId, acct.phone);
    await setMyDetailsFull(acct, 'דנה בן דוד', 'Dana');
    const expected = row({
      first_name_he: 'דנה',
      last_name_he: 'בן דוד',
      first_name_en: 'Dana',
      name_he: 'דנה בן דוד',
      name_en: 'Dana',
      display_name: 'דנה בן דוד',
    });
    expect(await customerRow(m.customerId)).toEqual(expected);
    expect(await staffRow(staffId)).toEqual(expected);
    // Reopened, the old form still fills only a missing language.
    await setMyDetailsFull(acct, 'רות לוי', 'Ruth Levi');
    expect(await customerRow(m.customerId)).toEqual(expected);
  });
});

describe('reads', () => {
  it('me_details_carries_parts', async () => {
    const b = await seedBranch();
    const acct = await seedVerifiedActor();
    const m = await bindMember(acct.accountId, acct.phone, b);
    await owner`update app.customers set first_name_he = 'אנה מריה', last_name_he = 'כהן', name_en = 'Dana' where id = ${m.customerId}`;
    const read = () =>
      asApi(accountCtx(acct), async (tx) => {
        const [r] = await tx`select app.me_details() as r`;
        return r?.['r'] as Record<string, unknown>;
      });
    expect(await read()).toMatchObject({
      kind: 'member',
      name_he: 'אנה מריה כהן',
      name_en: 'Dana',
      first_name_he: 'אנה מריה',
      last_name_he: 'כהן',
      first_name_en: 'Dana',
      last_name_en: null,
    });
    const staffId = await linkStaff(acct.accountId, b.orgId, acct.phone);
    await owner`update app.staff_members set first_name_en = 'Ruth', last_name_en = 'Levi' where id = ${staffId}`;
    expect(await read()).toMatchObject({
      kind: 'staff',
      name_en: 'Ruth Levi',
      first_name_he: null,
      last_name_he: null,
      first_name_en: 'Ruth',
      last_name_en: 'Levi',
    });
  });

  it('me_branches_first_names_follow_viewer_lang', async () => {
    const b = await seedBranch();
    const m = await seedMemberActor(b);
    const s = await seedStaffActor(b, 'trainer');
    const [mr] = await owner`select customer_id from app.member_records where id = ${m.memberId}`;
    const customerId = mr?.['customer_id'] as string;
    await owner`
      update app.customers
         set first_name_he = 'אנה מריה', last_name_he = 'כהן', first_name_en = 'Anna Maria', last_name_en = 'Cohen'
       where id = ${customerId}`;
    await owner`update app.staff_members set first_name_he = 'רון', last_name_he = 'לוי' where id = ${s.staffId!}`;
    await owner`update app.staff_members set first_name_en = null where id = ${s.staffId!}`;
    type Entry = { member_first_name?: string; staff_first_name?: string; member_display_name?: string };
    const read = (actor: Actor, lang: string | null) =>
      asApi(accountCtx(actor), async (tx) => {
        if (lang !== null) await tx`select set_config('app.viewer_lang', ${lang}, true)`;
        const [r] = await tx`select app.me_branches() as r`;
        return (r?.['r'] as Entry[])[0];
      });
    expect(await read(m, null)).toMatchObject({ member_first_name: 'אנה מריה', member_display_name: 'אנה מריה כהן' });
    expect(await read(m, 'he')).toMatchObject({ member_first_name: 'אנה מריה' });
    expect(await read(m, 'en')).toMatchObject({ member_first_name: 'Anna Maria', member_display_name: 'Anna Maria Cohen' });
    // A Hebrew-only person read by an English viewer: the Hebrew first name.
    expect((await read(s, 'en'))?.staff_first_name).toBe('רון');
    expect((await read(s, null))?.staff_first_name).toBe('רון');
    expect(await read(s, null)).not.toHaveProperty('member_first_name');
    // No name at all: the key is left out.
    await clearNames('customers', customerId);
    await clearNames('staff_members', s.staffId!);
    expect(await read(m, 'en')).not.toHaveProperty('member_first_name');
    expect(await read(s, 'en')).not.toHaveProperty('staff_first_name');
  });
});
