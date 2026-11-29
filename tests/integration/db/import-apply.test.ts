import { describe, expect, it } from 'vitest';
import { openOperator } from '../../../packages/member-import/src/db.js';
import { applyBatch } from '../../../packages/member-import/src/apply.js';
import { syntheticMobile } from '../../../packages/member-import/test/support/workbook.js';
import { owner } from './support/db.js';
import { seedMember } from './support/fixtures.js';
import {
  IMPORT_URL,
  type ImportWorld,
  STANDARD_FILE,
  applyArgs,
  importEnv,
  runCli,
  seedImportWorld,
  stageValidateApprove,
  writeFile,
} from './support/imports.js';

// Member importer, Task 6: the apply transaction, through the CLI (runCli) unless a test says otherwise. Synthetic
// data only; files and reports live under os.tmpdir().

async function setup(extraMembers: Record<string, unknown>[] = [], extraPackages: Record<string, unknown>[] = []) {
  const w = await seedImportWorld();
  const std = STANDARD_FILE(w);
  const file = await writeFile(w, [...std.members, ...extraMembers], [...std.packages, ...extraPackages]);
  const env = importEnv(w.dir);
  const { id, digest } = await stageValidateApprove(w, env, file);
  return { w, file, env, id, digest };
}

const FILE_NAMES = ['מנוי בדיקה א', 'מנוי בדיקה ב', 'מנוי בדיקה ג', 'מנוי בדיקה ד', 'מנוי בדיקה ה'];

async function importedCustomers(w: ImportWorld): Promise<number> {
  const [r] = await owner`
    select count(*)::int as n from app.customers
    where organization_id = ${w.b.orgId} and display_name = any(${FILE_NAMES})`;
  return Number(r?.['n']);
}

async function stateOf(id: string) {
  const [r] = await owner`
    select state, approved_digest is not null as approved, applied_at is not null as applied
    from app.import_batches where id = ${id}`;
  return r;
}

async function expectNothingWritten(w: ImportWorld, id: string): Promise<void> {
  expect(await importedCustomers(w)).toBe(0);
  const [m] = await owner`select count(*)::int as n from app.member_records where branch_id = ${w.b.branchId}`;
  expect(m?.['n']).toBe(0);
  const [p] = await owner`select count(*)::int as n from app.workout_packages where branch_id = ${w.b.branchId}`;
  expect(p?.['n']).toBe(0);
  expect(await stateOf(id)).toMatchObject({ state: 'validated', approved: true, applied: false });
  const [r] = await owner`select count(*)::int as n from app.import_rows where batch_id = ${id} and state = 'applied'`;
  expect(r?.['n']).toBe(0);
}

describe('import apply: the standard file', () => {
  it('end_to_end_writes_every_table', async () => {
    const { w, env, id, digest } = await setup();
    const r = await runCli(applyArgs(w, id, digest), env);
    expect(r).toEqual({ code: 0, lines: [`batch ${id} applied: 4 members, 4 packages, 1 left out`] });

    const org = w.b.orgId;
    const branch = w.b.branchId;
    const operatorId = env['IMPORT_OPERATOR_ID'];

    const numbers = await owner`
      select cn.client_number, c.form_of_address
      from app.customer_numbers cn join app.customers c on c.id = cn.customer_id
      where cn.organization_id = ${org} order by cn.client_number`;
    expect(numbers.map((n) => n['client_number'])).toEqual(['01234', '1235', '1236', '1238']);
    // The form of address is no longer left empty: the database sets it from the gender (the test file's default is male).
    expect(numbers.every((n) => n['form_of_address'] === 'masculine')).toBe(true);
    expect(await importedCustomers(w)).toBe(4);
    const [excluded] = await owner`
      select count(*)::int as n from app.customers where organization_id = ${org} and display_name = 'מנוי בדיקה ד'`;
    expect(excluded?.['n']).toBe(0);

    const members = await owner`
      select cn.client_number as no, m.active, to_char(m.membership_expires_on, 'YYYY-MM-DD') as mexp,
             m.workout_history_state as hist, m.import_row_id is not null as linked, m.couple_id
      from app.member_records m join app.customer_numbers cn on cn.customer_id = m.customer_id
      where m.branch_id = ${branch} order by cn.client_number`;
    expect(members.map((m) => [m['no'], m['active'], m['mexp'], m['hist'], m['linked']])).toEqual([
      ['01234', true, '2027-01-31', 'has_purchase', true],
      ['1235', false, null, 'has_purchase', true],
      ['1236', true, null, 'has_purchase', true],
      ['1238', true, null, 'unknown', true],
    ]);

    const registry = await owner`
      select registered_by_staff_id, import_row_id is not null as linked from app.phone_registry where branch_id = ${branch}`;
    expect(registry).toHaveLength(4);
    expect(registry.every((p) => p['registered_by_staff_id'] === null && p['linked'] === true)).toBe(true);
    const events = await owner`
      select event_kind, actor_role, actor_operator_id from app.admission_events where branch_id = ${branch}`;
    expect(events).toHaveLength(4);
    expect(events.every((e) => e['event_kind'] === 'register' && e['actor_role'] === 'operator' && e['actor_operator_id'] === operatorId)).toBe(true);

    const trainers = await owner`
      select cn.client_number as no, ta.trainer_staff_id, ta.reason, ta.actor_role, ta.actor_operator_id, ta.valid_until
      from app.trainer_assignments ta
      join app.member_records m on m.id = ta.member_id
      join app.customer_numbers cn on cn.customer_id = m.customer_id
      where ta.branch_id = ${branch} order by cn.client_number`;
    expect(trainers.map((t) => [t['no'], t['trainer_staff_id'], t['reason'], t['actor_role'], t['actor_operator_id'], t['valid_until']])).toEqual(
      ['01234', '1235', '1236'].map((no) => [no, w.trainer.staffId, 'import', 'operator', operatorId, null]),
    );
    const consultants = await owner`
      select cn.client_number as no, ca.consultant_staff_id, ca.reason
      from app.consultant_assignments ca
      join app.member_records m on m.id = ca.member_id
      join app.customer_numbers cn on cn.customer_id = m.customer_id
      where ca.branch_id = ${branch}`;
    expect(consultants.map((c) => [c['no'], c['consultant_staff_id'], c['reason']])).toEqual([
      ['01234', w.consultant.staffId, 'import'],
    ]);

    const couples = await owner`
      select id, linked_by_staff_id, import_batch_id, member_a, member_b from app.couples where branch_id = ${branch}`;
    expect(couples).toHaveLength(1);
    expect(couples[0]?.['linked_by_staff_id']).toBeNull();
    expect(couples[0]?.['import_batch_id']).toBe(id);
    expect(String(couples[0]?.['member_a']) < String(couples[0]?.['member_b'])).toBe(true);
    const linked = members.filter((m) => m['couple_id'] !== null);
    expect(linked.map((m) => m['no'])).toEqual(['1235', '1236']);
    expect(linked.every((m) => m['couple_id'] === couples[0]?.['id'])).toBe(true);

    const sales = await owner`
      select source, price_id, price_minor::int as price_minor, kind, couple_id
      from app.package_sales where branch_id = ${branch} order by price_minor`;
    expect(sales.map((s) => [s['source'], s['price_id'], s['price_minor'], s['kind']])).toEqual([
      ['import', null, 108000, 'personal'],
      ['import', null, 210000, 'personal'],
      ['import', null, 288000, 'couples'],
    ]);
    expect(sales.filter((s) => s['couple_id'] !== null)).toHaveLength(1);

    const packages = await owner`
      select cn.client_number as no, wp.kind, wp.count, wp.used, wp.price_per_workout_minor as ppw,
             wp.sale_id is null as no_sale, wp.purchased_at, wp.source, wp.couple_purchase_id is not null as couple
      from app.workout_packages wp
      join app.member_records m on m.id = wp.member_id
      join app.customer_numbers cn on cn.customer_id = m.customer_id
      where wp.branch_id = ${branch} order by cn.client_number, wp.count`;
    expect(packages.map((p) => [p['no'], p['kind'], p['count'], p['used'], p['ppw'], p['no_sale'], p['couple'], p['source']])).toEqual([
      ['01234', 'personal', 6, 6, null, false, false, 'import'],
      ['01234', 'personal', 12, 7, null, false, false, 'import'],
      ['1235', 'couples', 12, 8, null, false, true, 'import'],
      ['1236', 'couples', 12, 6, null, false, true, 'import'],
      ['1238', 'counselling', 3, 1, 15000, true, false, 'import'],
    ]);
    const purchased = packages.map((p) => (p['purchased_at'] as Date).toISOString());
    expect(purchased).toEqual([
      '2026-06-30T21:00:00.000Z',
      '2026-02-28T22:00:00.000Z',
      '2026-06-14T21:00:00.000Z',
      '2026-06-14T21:00:00.000Z',
      '2026-09-30T21:00:00.000Z',
    ]);

    const ledger = await owner`
      select wp.id, wp.count, wp.used, sum(l.delta)::int as total,
             count(*) filter (where l.entry_kind = 'opening')::int as openings,
             count(*) filter (where l.entry_kind = 'import_used')::int as import_used,
             bool_and(l.reason = 'import' and l.actor_role = 'operator' and l.actor_operator_id = ${operatorId ?? null}) as by_operator
      from app.workout_packages wp join app.credit_ledger l on l.package_id = wp.id
      where wp.branch_id = ${branch} group by wp.id, wp.count, wp.used`;
    expect(ledger).toHaveLength(5);
    for (const l of ledger) {
      expect(l['total']).toBe(Number(l['count']) - Number(l['used']));
      expect(l['openings']).toBe(1);
      expect(l['import_used']).toBe(Number(l['used']) > 0 ? 1 : 0);
      expect(l['by_operator']).toBe(true);
    }

    const months = await owner`
      select to_char(date_trunc('month', sold_on), 'YYYY-MM') as month, sum(price_minor)::int as total
      from app.package_sales where branch_id = ${branch} and source in ('sale', 'import') group by 1 order by 1`;
    expect(months.map((m) => [m['month'], m['total']])).toEqual([
      ['2026-03', 210000],
      ['2026-06', 288000],
      ['2026-07', 108000],
    ]);

    const [outbox] = await owner`select count(*)::int as n from app.outbox_events where branch_id = ${branch}`;
    expect(outbox?.['n']).toBe(0);
    const audit = await owner`
      select after_redacted, actor_role, actor_operator_id from app.audit_log
      where subject_id = ${id} and action = 'import_applied'`;
    expect(audit).toHaveLength(1);
    expect(audit[0]?.['after_redacted']).toEqual({ members: 4, excluded: 1, packages: 4 });
    expect(audit[0]?.['actor_operator_id']).toBe(operatorId);

    const [op] = await owner`
      select operation_kind, idempotency_key, state, http_status, request_principal_id, account_id,
             encode(request_hash, 'hex') as hash
      from app.api_operations where branch_id = ${branch}`;
    expect(op).toMatchObject({
      operation_kind: 'import.apply',
      idempotency_key: id,
      state: 'succeeded',
      http_status: 200,
      request_principal_id: operatorId,
      account_id: null,
      hash: digest,
    });

    expect(await stateOf(id)).toMatchObject({ state: 'applied', applied: true });
    const rows = await owner`
      select state, member_id is not null as has_member from app.import_rows where batch_id = ${id} order by row_number`;
    expect(rows.map((r) => [r['state'], r['has_member']])).toEqual([
      ['applied', true],
      ['applied', true],
      ['applied', true],
      ['error', false],
      ['applied', true],
    ]);
    const prows = await owner`
      select state, package_id is not null as has_package, partner_package_id is not null as has_partner,
             sale_id is not null as has_sale
      from app.import_package_rows where batch_id = ${id} order by row_number`;
    expect(prows.map((r) => [r['state'], r['has_package'], r['has_partner'], r['has_sale']])).toEqual([
      ['applied', true, false, true],
      ['applied', true, false, true],
      ['applied', true, true, true],
      ['applied', true, false, false],
      ['error', false, false, false],
    ]);
    const [links] = await owner`
      select count(*)::int as n from app.import_source_links where branch_id = ${branch} and source_system = 'legacy'`;
    expect(links?.['n']).toBe(4);
  });

  it('applying_twice_prints_the_summary_and_changes_nothing', async () => {
    const { w, env, id, digest } = await setup();
    expect((await runCli(applyArgs(w, id, digest), env)).code).toBe(0);
    const [before] = await owner`
      select (select count(*) from app.credit_ledger where branch_id = ${w.b.branchId})::int as ledger,
             (select count(*) from app.audit_log where subject_id = ${id})::int as audit`;
    const again = await runCli(applyArgs(w, id, digest), env);
    expect(again).toEqual({ code: 0, lines: [`batch ${id} was already applied: 4 members, 4 packages, 1 left out`] });
    const [after] = await owner`
      select (select count(*) from app.credit_ledger where branch_id = ${w.b.branchId})::int as ledger,
             (select count(*) from app.audit_log where subject_id = ${id})::int as audit`;
    expect(after).toEqual(before);
  });

  it('validate_refuses_an_applied_batch', async () => {
    const { w, file, env, id, digest } = await setup();
    expect((await runCli(applyArgs(w, id, digest), env)).code).toBe(0);
    const r = await runCli(['validate', id, '--branch', w.b.branchId, '--file', file], env);
    expect(r).toEqual({ code: 1, lines: ['error IMPORT_ALREADY_EXISTS'] });
  });
});

describe('import apply: refusals', () => {
  it('apply_refuses_a_digest_other_than_the_approved_one', async () => {
    const { w, env, id } = await setup();
    const r = await runCli(applyArgs(w, id, 'ab'.repeat(32)), env);
    expect(r).toEqual({ code: 1, lines: ['error IMPORT_STALE'] });
    await expectNothingWritten(w, id);
  });

  it('apply_refuses_tampered_staging', async () => {
    const { w, env, id, digest } = await setup();
    await owner.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`
        update app.import_rows set phone_e164 = ${syntheticMobile(1999).e164}
        where batch_id = ${id} and row_number = 3`;
    });
    const r = await runCli(applyArgs(w, id, digest), env);
    expect(r).toEqual({ code: 1, lines: ['error IMPORT_APPROVAL_REQUIRED'] });
    await expectNothingWritten(w, id);
  });

  it('apply_refuses_an_unapproved_batch', async () => {
    const w = await seedImportWorld();
    const std = STANDARD_FILE(w);
    const file = await writeFile(w, std.members, std.packages);
    const env = importEnv(w.dir);
    const staged = await runCli(['stage', file, '--branch', w.b.branchId, '--cutover', '2026-11-30'], env);
    const id = /^batch (\S+) staged/.exec(staged.lines[0] ?? '')![1]!;
    expect((await runCli(['validate', id, '--branch', w.b.branchId, '--file', file], env)).code).toBe(0);
    const [row] = await owner`select encode(validated_digest, 'hex') as d from app.import_batches where id = ${id}`;
    const r = await runCli(applyArgs(w, id, String(row?.['d'])), env);
    expect(r).toEqual({ code: 1, lines: ['error IMPORT_APPROVAL_REQUIRED'] });
    expect(await importedCustomers(w)).toBe(0);
  });

  it('apply_refuses_a_batch_that_is_not_validated', async () => {
    const w = await seedImportWorld();
    const std = STANDARD_FILE(w);
    const file = await writeFile(w, std.members, std.packages);
    const env = importEnv(w.dir);
    const staged = await runCli(['stage', file, '--branch', w.b.branchId, '--cutover', '2026-11-30'], env);
    const id = /^batch (\S+) staged/.exec(staged.lines[0] ?? '')![1]!;
    const r = await runCli(applyArgs(w, id, 'cd'.repeat(32)), env);
    expect(r).toEqual({ code: 1, lines: ['error IMPORT_NOT_VALIDATED'] });
  });

  it.each([
    'approval_older_than_seven_days',
    'approver_grant_revoked',
    'snapshot_price_edited',
    'mapped_trainer_disabled',
  ])('apply_refuses_a_stale_approval_%s', async (change) => {
    const { w, env, id, digest } = await setup();
    await owner.begin(async (tx) => {
      // The owner changes the world behind the apply's back; the guards that would refuse are switched off for it.
      await tx`set local session_replication_role = replica`;
      if (change === 'approval_older_than_seven_days') {
        await tx`update app.import_batches set approved_at = now() - interval '8 days' where id = ${id}`;
      } else if (change === 'approver_grant_revoked') {
        await tx`update app.staff_role_grants set revoked_at = now() where staff_id = ${w.manager.staffId ?? null}`;
      } else if (change === 'snapshot_price_edited') {
        await tx`
          update app.package_prices set price_minor = price_minor + 100
          where organization_id = ${w.b.orgId} and branch_id = ${w.b.branchId}`;
      } else {
        await tx`update app.provider_profiles set enabled = false where staff_id = ${w.trainer.staffId}`;
      }
    });
    const r = await runCli(applyArgs(w, id, digest), env);
    expect(r).toEqual({ code: 1, lines: ['error IMPORT_STALE'] });
    await expectNothingWritten(w, id);
  });

  it('revalidating_withdraws_the_approval_so_apply_needs_a_new_one', async () => {
    const { w, file, env, id, digest } = await setup();
    expect((await runCli(['validate', id, '--branch', w.b.branchId, '--file', file], env)).code).toBe(0);
    const r = await runCli(applyArgs(w, id, digest), env);
    expect(r).toEqual({ code: 1, lines: ['error IMPORT_APPROVAL_REQUIRED'] });
    expect(await importedCustomers(w)).toBe(0);
  });
});

describe('import apply: collisions', () => {
  it('a_member_registered_after_approval_aborts_the_apply', async () => {
    const { w, env, id, digest } = await setup();
    await seedMember(w.b, { phone: syntheticMobile(1001).e164 });
    const r = await runCli(applyArgs(w, id, digest), env);
    expect(r).toEqual({ code: 1, lines: ['error IMPORT_COLLISION rows 3'] });
    expect(await importedCustomers(w)).toBe(0);
    expect(await stateOf(id)).toMatchObject({ state: 'validated', approved: true });
  });

  it('a_second_file_with_the_same_members_collides', async () => {
    const { w, env, id, digest } = await setup();
    expect((await runCli(applyArgs(w, id, digest), env)).code).toBe(0);

    const std = STANDARD_FILE(w);
    const file2 = await writeFile(
      w,
      [...std.members, { client_id: '1239', full_name: 'מנוי בדיקה ו', phone: syntheticMobile(1005).local, active: 'פעיל' }],
      std.packages,
    );
    const second = await stageValidateApprove(w, env, file2);
    const [rows] = await owner`
      select count(*) filter (where state = 'valid')::int as valid, count(*) filter (where state = 'error')::int as err
      from app.import_rows where batch_id = ${second.id}`;
    expect(rows).toEqual({ valid: 1, err: 5 });

    const r = await runCli(applyArgs(w, second.id, second.digest), env);
    expect(r.code).toBe(0);
    expect(r.lines[0]).toMatch(/^batch \S+ applied: 1 members, 0 packages, 5 left out$/);
    const [n] = await owner`select count(*)::int as n from app.member_records where branch_id = ${w.b.branchId}`;
    expect(n?.['n']).toBe(5);
  });
});

describe('import apply: names in two languages (L16)', () => {
  // The standard file's five members, with the one name of each given as a full name per language and split into the version 4 name parts (gender and birth date default). Row 4 (1237) is left
  // out by its invalid phone, as in the standard file.
  const nameMembers = (w: ImportWorld): Record<string, unknown>[] => {
    const names: Record<string, { name_he?: string; name_en?: string }> = {
      '01234': { name_he: 'דנה לוי', name_en: 'Dana Levi' },
      '1235': { name_he: 'רון כהן' },
      '1236': { name_en: 'Maya Katz' },
      '1237': { name_he: 'מנוי בדיקה ד' },
      '1238': { name_he: 'נועה בדיקה', name_en: 'Noa Test' },
    };
    return STANDARD_FILE(w).members.map(({ full_name: _drop, ...rest }) => ({ ...rest, ...names[String(rest['client_id'])] }));
  };

  const customersByNumber = async (w: ImportWorld) =>
    owner`
      select cn.client_number as no, c.name_he, c.name_en, c.display_name
      from app.customers c join app.customer_numbers cn on cn.customer_id = c.id
      where cn.organization_id = ${w.b.orgId} order by cn.client_number`;

  it('inserts_both_names', async () => {
    const w = await seedImportWorld();
    const std = STANDARD_FILE(w);
    const env = importEnv(w.dir);
    const file = await writeFile(w, nameMembers(w), std.packages);
    const { id, digest } = await stageValidateApprove(w, env, file);

    const staged = await owner`
      select row_number, state, name_he, name_en, display_name from app.import_rows where batch_id = ${id} order by row_number`;
    expect(staged.map((r) => [r['row_number'], r['state'], r['name_he'], r['name_en'], r['display_name']])).toEqual([
      [3, 'valid', 'דנה לוי', 'Dana Levi', 'דנה לוי'],
      [4, 'valid', 'רון כהן', null, 'רון כהן'],
      [5, 'valid', null, 'Maya Katz', 'Maya Katz'],
      [6, 'error', null, null, null],
      [7, 'valid', 'נועה בדיקה', 'Noa Test', 'נועה בדיקה'],
    ]);
    const [batch] = await owner`select template_version from app.import_batches where id = ${id}`;
    expect(batch?.['template_version']).toBe(4);

    const r = await runCli(applyArgs(w, id, digest), env);
    expect(r).toEqual({ code: 0, lines: [`batch ${id} applied: 4 members, 4 packages, 1 left out`] });
    expect((await customersByNumber(w)).map((c) => [c['no'], c['name_he'], c['name_en'], c['display_name']])).toEqual([
      ['01234', 'דנה לוי', 'Dana Levi', 'דנה לוי'],
      ['1235', 'רון כהן', null, 'רון כהן'],
      ['1236', null, 'Maya Katz', 'Maya Katz'],
      ['1238', 'נועה בדיקה', 'Noa Test', 'נועה בדיקה'],
    ]);
  });

  it('a_v1_or_v3_file_is_refused_at_stage_with_the_way_to_version_4', async () => {
    // D468, D544: only a version 4 file has the four name columns (and gender), so an old file is refused once, before a batch exists.
    for (const version of [1, 3]) {
      const w = await seedImportWorld();
      const std = STANDARD_FILE(w);
      const env = importEnv(w.dir);
      const members = version === 3
        ? std.members.map(({ full_name: name, ...rest }) => ({ ...rest, name_he: name, gender: 'זכר', birth_date: '15/05/1990' }))
        : std.members;
      const file = await writeFile(w, members, std.packages, { version });
      const staged = await runCli(['stage', file, '--branch', w.b.branchId, '--cutover', '2026-11-30'], env);
      expect(staged.code, `v${version}`).not.toBe(0);
      expect(staged.lines[0]).toBe('error IMPORT_INVALID template_outdated');
      expect(staged.lines[1]).toContain('version 4');
      expect(staged.lines[1]).toContain('member-import template');
      const batches = await owner`select 1 from app.import_batches where branch_id = ${w.b.branchId}`;
      expect(batches).toHaveLength(0);
      expect(await importedCustomers(w)).toBe(0);
    }
  });

  it('inserts_name_parts', async () => {
    // D544: the customer gets the four parts as written, and the composed full names beside them.
    const w = await seedImportWorld();
    const std = STANDARD_FILE(w);
    const env = importEnv(w.dir);
    const parts: Record<string, Record<string, string>> = {
      '01234': { first_name_he: 'אנה מריה', last_name_he: 'כהן', first_name_en: 'Anna Maria', last_name_en: 'Cohen' },
      '1235': { first_name_he: 'דנה', last_name_he: 'בן דוד' },
      '1236': { first_name_en: 'Maya', last_name_en: 'Katz' },
      '1237': { first_name_he: 'רון', last_name_he: 'לוי' },
      '1238': { first_name_he: 'נועה', last_name_he: 'בדיקה', first_name_en: 'Noa', last_name_en: 'Test' },
    };
    const members = std.members.map(({ full_name: _drop, ...rest }) => ({ ...rest, ...parts[String(rest['client_id'])] }));
    const { id, digest } = await stageValidateApprove(w, env, await writeFile(w, members, std.packages));

    const r = await runCli(applyArgs(w, id, digest), env);
    expect(r).toEqual({ code: 0, lines: [`batch ${id} applied: 4 members, 4 packages, 1 left out`] });
    const customers = await owner`
      select cn.client_number as no, c.first_name_he, c.last_name_he, c.first_name_en, c.last_name_en,
             c.name_he, c.name_en, c.display_name
        from app.customers c join app.customer_numbers cn on cn.customer_id = c.id
       where cn.organization_id = ${w.b.orgId} order by cn.client_number`;
    expect(customers.map((c) => Object.values(c))).toEqual([
      ['01234', 'אנה מריה', 'כהן', 'Anna Maria', 'Cohen', 'אנה מריה כהן', 'Anna Maria Cohen', 'אנה מריה כהן'],
      ['1235', 'דנה', 'בן דוד', null, null, 'דנה בן דוד', null, 'דנה בן דוד'],
      ['1236', null, null, 'Maya', 'Katz', null, 'Maya Katz', 'Maya Katz'],
      ['1238', 'נועה', 'בדיקה', 'Noa', 'Test', 'נועה בדיקה', 'Noa Test', 'נועה בדיקה'],
    ]);
  });

  it('a_name_part_changed_in_staging_after_approval_aborts_the_apply', async () => {
    // The same full name split another way is another name: the digest covers the parts, not only the joined names.
    const w = await seedImportWorld();
    const env = importEnv(w.dir);
    const std = STANDARD_FILE(w);
    const { id, digest } = await stageValidateApprove(w, env, await writeFile(w, std.members, std.packages));
    await owner.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      // row 3 is מנוי / בדיקה א; moving the space keeps name_he 'מנוי בדיקה א'
      await tx`
        update app.import_rows set first_name_he = ${'מנוי בדיקה'}, last_name_he = ${'א'}
         where batch_id = ${id} and row_number = 3`;
    });
    const r = await runCli(applyArgs(w, id, digest), env);
    expect(r).toEqual({ code: 1, lines: ['error IMPORT_APPROVAL_REQUIRED'] });
    expect(await customersByNumber(w)).toHaveLength(0);
  });

  it('apply writes gender and the form follows', async () => {
    const w = await seedImportWorld();
    const std = STANDARD_FILE(w);
    const details = [
      { gender: 'זכר', birth_date: '15/05/1990', email: 'dana@example.com' },
      { gender: 'נקבה', birth_date: '01/01/1900' },
      { gender: 'other', birth_date: '1985-12-31' },
      { gender: 'לא לציין', birth_date: '02/02/2000' },
      { gender: 'Female', birth_date: '29/02/2000', email: '  noa@example.com ' },
    ];
    const members = std.members.map((m, i) => ({ ...m, ...details[i] }));
    const env = importEnv(w.dir);
    const { id, digest } = await stageValidateApprove(w, env, await writeFile(w, members, std.packages));

    const staged = await owner`
      select row_number, gender, birth_date::text as birth_date, email from app.import_rows
      where batch_id = ${id} and state = 'valid' order by row_number`;
    expect(staged.map((r) => [r['row_number'], r['gender'], r['birth_date'], r['email']])).toEqual([
      [3, 'male', '1990-05-15', 'dana@example.com'],
      [4, 'female', '1900-01-01', null],
      [5, 'other', '1985-12-31', null],
      [7, 'female', '2000-02-29', 'noa@example.com'],
    ]);

    const r = await runCli(applyArgs(w, id, digest), env);
    expect(r).toEqual({ code: 0, lines: [`batch ${id} applied: 4 members, 4 packages, 1 left out`] });
    const customers = await owner`
      select cn.client_number as no, c.gender, c.birth_date::text as birth_date, c.email, c.form_of_address
      from app.customers c join app.customer_numbers cn on cn.customer_id = c.id
      where cn.organization_id = ${w.b.orgId} order by cn.client_number`;
    expect(customers.map((c) => [c['no'], c['gender'], c['birth_date'], c['email'], c['form_of_address']])).toEqual([
      ['01234', 'male', '1990-05-15', 'dana@example.com', 'masculine'],
      ['1235', 'female', '1900-01-01', null, 'feminine'],
      ['1236', 'other', '1985-12-31', null, 'prefer_not_to_say'],
      ['1238', 'female', '2000-02-29', 'noa@example.com', 'feminine'],
    ]);
  });

  it('a_gender_changed_in_staging_after_approval_aborts_the_apply', async () => {
    const w = await seedImportWorld();
    const env = importEnv(w.dir);
    const std = STANDARD_FILE(w);
    const { id, digest } = await stageValidateApprove(w, env, await writeFile(w, nameMembers(w), std.packages));
    await owner.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update app.import_rows set gender = 'female' where batch_id = ${id} and row_number = 3`;
    });
    const r = await runCli(applyArgs(w, id, digest), env);
    expect(r).toEqual({ code: 1, lines: ['error IMPORT_APPROVAL_REQUIRED'] });
    expect(await customersByNumber(w)).toHaveLength(0);
  });

  it('a_name_changed_in_staging_after_approval_aborts_the_apply', async () => {
    const w = await seedImportWorld();
    const env = importEnv(w.dir);
    const std = STANDARD_FILE(w);
    const { id, digest } = await stageValidateApprove(w, env, await writeFile(w, nameMembers(w), std.packages));
    await owner.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update app.import_rows set name_en = 'Dana Other' where batch_id = ${id} and row_number = 3`;
    });
    const r = await runCli(applyArgs(w, id, digest), env);
    expect(r).toEqual({ code: 1, lines: ['error IMPORT_APPROVAL_REQUIRED'] });
    expect(await customersByNumber(w)).toHaveLength(0);
  });
});

describe('import apply: size', () => {
  it('a_1000_member_batch_applies_in_one_transaction', async () => {
    const w = await seedImportWorld();
    const members: Record<string, unknown>[] = [];
    const packages: Record<string, unknown>[] = [];
    for (let i = 0; i < 1000; i++) {
      const clientId = String(10000 + i);
      members.push({
        client_id: clientId,
        full_name: `מנוי בדיקה ${i}`,
        phone: syntheticMobile(2000 + i).local,
        active: 'פעיל',
        trainer_no: w.trainer.serial,
      });
      packages.push({ client_id: clientId, kind: 'אישי', size: 6, level: '1', sold_on: '01/05/2026', remaining: 3 });
    }
    const env = importEnv(w.dir);
    const { id, digest } = await stageValidateApprove(w, env, await writeFile(w, members, packages));

    const sql = openOperator(IMPORT_URL);
    try {
      const [org] = [w.b.orgId];
      const summary = await applyBatch(
        sql,
        { orgId: org, branchId: w.b.branchId, operatorId: env['IMPORT_OPERATOR_ID']! },
        id,
        digest,
      );
      expect(summary).toEqual({ batchId: id, alreadyApplied: false, members: 1000, packages: 1000, excluded: 0 });
    } finally {
      await sql.end({ timeout: 5 });
    }
    const [m] = await owner`select count(*)::int as n from app.member_records where branch_id = ${w.b.branchId}`;
    const [p] = await owner`select count(*)::int as n from app.workout_packages where branch_id = ${w.b.branchId}`;
    expect([m?.['n'], p?.['n']]).toEqual([1000, 1000]);
  }, 120_000);
});
