import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { asApi, expectRule, expectSqlState, owner, withWorker } from './support/db.js';
import {
  assignTrainer,
  nextClientNumber,
  seedBranch,
  seedImportBatch,
  seedImportRow,
  seedMember,
  seedMemberActor,
  seedStaffActor,
  type Actor,
  type Branch,
} from './support/fixtures.js';

/** L16 (D441, D442): the two names of a member and a staff member, the viewer-language reader and the name writer. */

const HE = 'דנה לוי';
const EN = 'Dana Levi';

/** A customer inserted the old way, with display_name only, in its own transaction (the number is checked at commit). */
async function insertLegacyCustomer(orgId: string, displayName: string) {
  const id = randomUUID();
  await owner.begin(async (tx) => {
    await tx`insert into app.customers (id, organization_id, display_name) values (${id}, ${orgId}, ${displayName})`;
    await tx`
      insert into app.customer_numbers (organization_id, customer_id, client_number)
      values (${orgId}, ${id}, ${nextClientNumber()})`;
  });
  const [row] = await owner`select name_he, name_en, display_name from app.customers where id = ${id}`;
  return row as { name_he: string | null; name_en: string | null; display_name: string };
}

async function memberVersion(memberId: string): Promise<number> {
  const [r] = await owner`select version from app.member_records where id = ${memberId}`;
  return Number(r?.['version']);
}

function setNames(
  b: Branch,
  actor: Actor,
  memberId: string,
  version: number,
  he: string | null,
  en: string | null,
) {
  return asApi({ orgId: b.orgId, branchId: b.branchId, actor }, async (tx) => {
    const [r] = await tx`select app.set_member_names(${memberId}, ${version}::bigint, ${he}::text, ${en}::text) as v`;
    return Number(r?.['v']);
  });
}

describe('backfill and legacy inserts', () => {
  it('backfill_places_by_letters', async () => {
    // The CASE expressions of the migration's backfill, run over sample names.
    const samples = [HE, EN, 'Moshe כהן', '12345', '  רן  ', '  Ben  ', 'א', 'x'.repeat(130)];
    const rows = await owner<{ v: string; he: string | null; en: string | null }[]>`
      select v,
             case when v ~ '[א-ת]' then btrim(left(btrim(v), 120)) end as he,
             case when v !~ '[א-ת]' then btrim(left(btrim(v), 120)) end as en
        from unnest(${samples}::text[]) as t(v)`;
    const placed = rows.map((r) => [r.he, r.en]);
    expect(placed).toEqual([
      [HE, null],
      [null, EN],
      ['Moshe כהן', null],
      [null, '12345'],
      ['רן', null],
      [null, 'Ben'],
      ['א', null],
      [null, 'x'.repeat(120)],
    ]);
  });

  it('insert_with_display_name_only_places_it', async () => {
    const b = await seedBranch();
    expect(await insertLegacyCustomer(b.orgId, HE)).toEqual({ name_he: HE, name_en: null, display_name: HE });
    expect(await insertLegacyCustomer(b.orgId, EN)).toEqual({ name_he: null, name_en: EN, display_name: EN });
    expect(await insertLegacyCustomer(b.orgId, '  Moshe כהן ')).toEqual({
      name_he: 'Moshe כהן',
      name_en: null,
      display_name: 'Moshe כהן',
    });
    expect(await insertLegacyCustomer(b.orgId, '2024')).toEqual({ name_he: null, name_en: '2024', display_name: '2024' });
    // Staff, too.
    const id = randomUUID();
    await owner`insert into app.staff_members (id, organization_id, display_name, state) values (${id}, ${b.orgId}, ${EN}, 'active')`;
    const [s] = await owner`select name_he, name_en, display_name from app.staff_members where id = ${id}`;
    expect({ ...s }).toEqual({ name_he: null, name_en: EN, display_name: EN });
    // An insert that gives only the new columns works too.
    const id2 = randomUUID();
    await owner`insert into app.staff_members (id, organization_id, name_he, state) values (${id2}, ${b.orgId}, ${HE}, 'active')`;
    const [s2] = await owner`select name_he, name_en, display_name from app.staff_members where id = ${id2}`;
    expect({ ...s2 }).toEqual({ name_he: HE, name_en: null, display_name: HE });
  });

  it('display_name_follows_names_on_update', async () => {
    const b = await seedBranch();
    const { customerId } = await seedMember(b);
    await owner`update app.customers set name_he = ${HE}, name_en = ${EN} where id = ${customerId}`;
    let [c] = await owner`select display_name from app.customers where id = ${customerId}`;
    expect(c?.['display_name']).toBe(HE);
    await owner`update app.customers set name_he = null where id = ${customerId}`;
    [c] = await owner`select display_name from app.customers where id = ${customerId}`;
    expect(c?.['display_name']).toBe(EN);
    // A display_name-only update is overwritten.
    await owner`update app.customers set display_name = 'other' where id = ${customerId}`;
    [c] = await owner`select display_name from app.customers where id = ${customerId}`;
    expect(c?.['display_name']).toBe(EN);
    const staff = await seedStaffActor(b, 'trainer');
    await owner`update app.staff_members set name_he = ${HE} where id = ${staff.staffId!}`;
    const [s] = await owner`select display_name from app.staff_members where id = ${staff.staffId!}`;
    expect(s?.['display_name']).toBe(HE);
  });
});

describe('constraints', () => {
  it('rejects_neither_name', async () => {
    const b = await seedBranch();
    const { customerId } = await seedMember(b);
    await owner`update app.customers set name_en = ${EN} where id = ${customerId}`;
    // D466: the names are optional at registration, so a table CHECK no longer holds them; the sync trigger refuses an
    // update that would take both names from a person who had one.
    await expectRule(
      owner`update app.customers set name_he = null, name_en = null where id = ${customerId}`,
      'NAME_REQUIRED',
    );
    const staff = await seedStaffActor(b, 'trainer');
    await expectRule(
      owner`update app.staff_members set name_he = null, name_en = null where id = ${staff.staffId!}`,
      'NAME_REQUIRED',
    );
  });

  it('rejects_untrimmed_and_121_chars', async () => {
    const b = await seedBranch();
    const { customerId } = await seedMember(b);
    const staff = await seedStaffActor(b, 'trainer');
    // Q1 (D543): a full-name write is split into parts and composed again by the sync trigger, so the shape checks that
    // can fail are the part ones (each part trimmed, 1 to 50 characters). The other part of the language is set to a
    // valid value in the same statement.
    for (const [set, bad, name] of [
      ["first_name_he = $1, last_name_he = 'לוי'", ' דנה', 'first_name_he_shape'],
      ["first_name_he = $1, last_name_he = 'לוי'", 'דנה ', 'first_name_he_shape'],
      ["first_name_he = $1, last_name_he = 'לוי'", 'ד'.repeat(51), 'first_name_he_shape'],
      ["first_name_he = 'דנה', last_name_he = $1", ' לוי', 'last_name_he_shape'],
      ["first_name_he = 'דנה', last_name_he = $1", 'ל'.repeat(51), 'last_name_he_shape'],
      ["first_name_en = $1, last_name_en = 'Levi'", ' Dana', 'first_name_en_shape'],
      ["first_name_en = $1, last_name_en = 'Levi'", 'Dana ', 'first_name_en_shape'],
      ["first_name_en = $1, last_name_en = 'Levi'", 'x'.repeat(51), 'first_name_en_shape'],
      ["first_name_en = 'Dana', last_name_en = $1", 'Levi ', 'last_name_en_shape'],
      ["first_name_en = 'Dana', last_name_en = $1", 'x'.repeat(51), 'last_name_en_shape'],
    ] as const) {
      await expectSqlState(
        owner.unsafe(`update app.customers set ${set} where id = $2`, [bad, customerId]),
        '23514',
        `customers_${name}`,
      );
      await expectSqlState(
        owner.unsafe(`update app.staff_members set ${set} where id = $2`, [bad, staff.staffId!]),
        '23514',
        `staff_members_${name}`,
      );
    }
    // A legacy full name is trimmed before it is split; a single word over 50 characters is not cut.
    await owner`update app.customers set name_he = ${' דנה לוי '} where id = ${customerId}`;
    const [trimmed] = await owner`select name_he from app.customers where id = ${customerId}`;
    expect(trimmed?.['name_he']).toBe('דנה לוי');
    await expectSqlState(
      owner`update app.customers set name_en = ${'x'.repeat(51)} where id = ${customerId}`,
      '23514',
      'customers_first_name_en_shape',
    );
    // 50 + 50 characters are allowed: a 101-character full name, within the 120 of the name_X_shape checks.
    await owner`update app.customers set first_name_en = ${'x'.repeat(50)}, last_name_en = ${'y'.repeat(50)} where id = ${customerId}`;
    const [long] = await owner`select char_length(name_en) as n from app.customers where id = ${customerId}`;
    expect(long?.['n']).toBe(101);
    // Import rows carry the per-field checks only: a row may have neither name.
    const batch = await seedImportBatch(b);
    const row = await seedImportRow(b, batch);
    await expectSqlState(
      owner`update app.import_rows set name_en = ${' Dana'} where id = ${row}`,
      '23514',
      'import_rows_name_en_shape',
    );
    await expectSqlState(
      owner`update app.import_rows set name_he = ${'ד'.repeat(121)} where id = ${row}`,
      '23514',
      'import_rows_name_he_shape',
    );
    await owner`update app.import_rows set name_he = ${HE}, name_en = ${EN} where id = ${row}`;
  });
});

describe('app.name_in and app.shown_name', () => {
  it('shown_name_hebrew_first_when_unset', async () => {
    const [r] = await owner`
      select app.shown_name(${HE}, ${EN}) as both,
             app.shown_name(null, ${EN}) as only_en,
             app.shown_name(${HE}, null) as only_he,
             app.shown_name(null, null) as neither,
             app.name_in(${HE}, ${EN}, null) as in_null,
             app.name_in(${HE}, ${EN}, 'he') as in_he,
             app.name_in(${HE}, ${EN}, 'en') as in_en,
             app.name_in(null, ${EN}, 'he') as he_missing,
             app.name_in(${HE}, null, 'en') as en_missing`;
    expect({ ...r }).toEqual({
      both: HE,
      only_en: EN,
      only_he: HE,
      // D466: a person with no name at all reads as "ללא שם" (Hebrew first when the viewer language is unset)
      neither: 'ללא שם',
      in_null: HE,
      in_he: HE,
      in_en: EN,
      he_missing: EN,
      en_missing: HE,
    });
    // An empty setting counts as unset.
    const empty = await owner.begin(async (tx) => {
      await tx`select set_config('app.viewer_lang', '', true)`;
      const [x] = await tx`select app.shown_name(${HE}, ${EN}) as n`;
      return x?.['n'];
    });
    expect(empty).toBe(HE);
  });

  it('shown_name_english_when_viewer_lang_en', async () => {
    const out = await owner.begin(async (tx) => {
      await tx`select set_config('app.viewer_lang', 'en', true)`;
      const [x] = await tx`
        select app.shown_name(${HE}, ${EN}) as both,
               app.shown_name(${HE}, null) as only_he,
               app.shown_name(null, ${EN}) as only_en`;
      return { ...x };
    });
    expect(out).toEqual({ both: EN, only_he: HE, only_en: EN });
    const other = await owner.begin(async (tx) => {
      await tx`select set_config('app.viewer_lang', 'fr', true)`;
      const [x] = await tx`select app.shown_name(${HE}, ${EN}) as n`;
      return x?.['n'];
    });
    expect(other).toBe(HE);
  });
});

describe('app.set_member_names', () => {
  it('set_member_names_bumps_member_version', async () => {
    const b = await seedBranch();
    const mgr = await seedStaffActor(b, 'manager', { write: true });
    const { memberId, customerId } = await seedMember(b);
    const v0 = await memberVersion(memberId);
    const v1 = await setNames(b, mgr, memberId, v0, HE, EN);
    expect(v1).toBe(v0 + 1);
    expect(await memberVersion(memberId)).toBe(v1);
    const [c] = await owner`select name_he, name_en, display_name from app.customers where id = ${customerId}`;
    expect({ ...c }).toEqual({ name_he: HE, name_en: EN, display_name: HE });
    // Unchanged values are a no-op that returns the current version.
    expect(await setNames(b, mgr, memberId, v1, HE, EN)).toBe(v1);
    expect(await memberVersion(memberId)).toBe(v1);
    // One name may be removed while the other stays; neither is refused.
    const v2 = await setNames(b, mgr, memberId, v1, null, EN);
    expect(v2).toBe(v1 + 1);
    const [c2] = await owner`select name_he, name_en, display_name from app.customers where id = ${customerId}`;
    expect({ ...c2 }).toEqual({ name_he: null, name_en: EN, display_name: EN });
    await expectRule(setNames(b, mgr, memberId, v2, null, null), 'NAME_REQUIRED');
    expect(await memberVersion(memberId)).toBe(v2);
  });

  it('set_member_names_version_conflict', async () => {
    const b = await seedBranch();
    const mgr = await seedStaffActor(b, 'manager', { write: true });
    const { memberId, customerId } = await seedMember(b);
    const v0 = await memberVersion(memberId);
    await expectRule(setNames(b, mgr, memberId, v0 + 5, HE, EN), 'VERSION_CONFLICT');
    const [c] = await owner`select name_he, name_en from app.customers where id = ${customerId}`;
    expect(c?.['name_he']).toBeNull();
    // A member in another branch, an unknown member and a read-only grant.
    const other = await seedBranch();
    const foreign = await seedMember(other);
    await expectRule(setNames(b, mgr, foreign.memberId, 1, HE, EN), 'NOT_FOUND');
    await expectRule(setNames(b, mgr, randomUUID(), 1, HE, EN), 'NOT_FOUND');
    const reader = await seedStaffActor(b, 'manager');
    await expectRule(setNames(b, reader, memberId, v0, HE, EN), 'STAFF_GRANT_REQUIRED');
  });

  it('trainer_edits_only_own_trainee', async () => {
    const b = await seedBranch();
    const trainer = await seedStaffActor(b, 'trainer', { write: true });
    const mine = await seedMember(b);
    const notMine = await seedMember(b);
    await owner`
      insert into app.provider_profiles (organization_id, branch_id, staff_id, provider_kind, enabled, whatsapp_opt_in)
      values (${b.orgId}, ${b.branchId}, ${trainer.staffId!}, 'trainer', true, false)`;
    await assignTrainer(b, mine.memberId, trainer.staffId!);
    const v = await memberVersion(mine.memberId);
    expect(await setNames(b, trainer, mine.memberId, v, HE, EN)).toBe(v + 1);
    await expectRule(setNames(b, trainer, notMine.memberId, await memberVersion(notMine.memberId), HE, EN), 'NOT_FOUND');
    const [c] = await owner`select name_he from app.customers where id = ${notMine.customerId}`;
    expect(c?.['name_he']).toBeNull();
  });

  it('member_cannot_call_set_member_names', async () => {
    const b = await seedBranch();
    const m = await seedMemberActor(b);
    await expectRule(setNames(b, m, m.memberId, await memberVersion(m.memberId), HE, EN), 'STAFF_GRANT_REQUIRED');
  });
});

describe('reads', () => {
  it('worker_reads_names_and_name_in', async () => {
    const b = await seedBranch();
    const { customerId } = await seedMember(b);
    const staff = await seedStaffActor(b, 'trainer');
    await owner`update app.customers set name_he = ${HE}, name_en = ${EN} where id = ${customerId}`;
    await owner`update app.staff_members set name_he = ${HE}, name_en = ${EN} where id = ${staff.staffId!}`;
    const out = await withWorker(async (tx) => {
      const [c] = await tx`select name_he, name_en from app.customers where id = ${customerId}`;
      const [s] = await tx`select name_he, name_en from app.staff_members where id = ${staff.staffId!}`;
      const [n] = await tx`select app.name_in(${HE}, ${EN}, 'en') as n`;
      return { c: { ...c }, s: { ...s }, n: n?.['n'] };
    });
    expect(out).toEqual({ c: { name_he: HE, name_en: EN }, s: { name_he: HE, name_en: EN }, n: EN });
    // The worker may not use the viewer reader or the writer.
    await expectSqlState(withWorker((tx) => tx`select app.shown_name(${HE}, ${EN})`), '42501');
    await expectSqlState(
      withWorker((tx) => tx`select app.set_member_names(${randomUUID()}, 1::bigint, ${HE}::text, ${EN}::text)`),
      '42501',
    );
  });

  it('me_branches_member_name_in_viewer_lang', async () => {
    const b = await seedBranch();
    const m = await seedMemberActor(b);
    const [mr] = await owner`select customer_id from app.member_records where id = ${m.memberId}`;
    await owner`update app.customers set name_he = ${HE}, name_en = ${EN} where id = ${mr?.['customer_id'] as string}`;
    const read = (lang: string | null) =>
      asApi({ orgId: '', branchId: '', actor: { ...m, role: 'account' } }, async (tx) => {
        if (lang !== null) await tx`select set_config('app.viewer_lang', ${lang}, true)`;
        const [r] = await tx`select app.me_branches() as r`;
        return (r?.['r'] as { member_display_name?: string }[])[0]?.member_display_name;
      });
    expect(await read(null)).toBe(HE);
    expect(await read('he')).toBe(HE);
    expect(await read('en')).toBe(EN);
  });

  it('branch_team_sorted_by_shown_name', async () => {
    const b = await seedBranch();
    const viewer = await seedStaffActor(b, 'manager', { write: true });
    const a = await seedStaffActor(b, 'trainer');
    const c = await seedStaffActor(b, 'trainer');
    const d = await seedStaffActor(b, 'trainer');
    await owner`update app.staff_members set name_he = 'אבי', name_en = 'Zed' where id = ${a.staffId!}`;
    await owner`update app.staff_members set name_he = 'בני', name_en = 'Amy' where id = ${c.staffId!}`;
    await owner`update app.staff_members set name_he = 'גיל', name_en = null where id = ${d.staffId!}`;
    const read = (lang: string | null) =>
      asApi({ orgId: b.orgId, branchId: b.branchId, actor: viewer }, async (tx) => {
        if (lang !== null) await tx`select set_config('app.viewer_lang', ${lang}, true)`;
        return await tx`select staff_id, display_name from app.branch_team()`;
      });
    const he = await read(null);
    expect(he.map((r) => r['display_name'])).toEqual(['אבי', 'בני', 'גיל']);
    expect(he.map((r) => r['staff_id'])).toEqual([a.staffId, c.staffId, d.staffId]);
    const en = await read('en');
    expect(en.map((r) => r['display_name'])).toEqual(['Amy', 'Zed', 'גיל']);
    expect(en.map((r) => r['staff_id'])).toEqual([c.staffId, a.staffId, d.staffId]);
  });
});
