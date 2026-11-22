import { createHash, randomUUID } from 'node:crypto';
import { mkdir as mkdirFs, readdir, readFile, writeFile as writeFileFs } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadWorkbook } from '../../../packages/member-import/src/xlsx-io.js';
import { computeDigest } from '../../../packages/member-import/src/digest.js';
import { openOperator, withOperator } from '../../../packages/member-import/src/db.js';
import { repoRoot } from '../../../packages/member-import/src/paths.js';
import { readWorkbook } from '../../../packages/member-import/src/reader.js';
import { loadDigestInput } from '../../../packages/member-import/src/staging.js';
import { todayInJerusalem, validateWorkbook } from '../../../packages/member-import/src/validate.js';
import { syntheticMobile } from '../../../packages/member-import/test/support/workbook.js';
import { DATABASE_URL, owner } from './support/db.js';
import { seedMember, seedStaff } from './support/fixtures.js';
import {
  IMPORT_URL,
  type ImportWorld,
  STANDARD_FILE,
  approveAsManager,
  importEnv,
  runCli,
  seedImportWorld,
  writeFile,
} from './support/imports.js';

// Member importer, Task 5: the operator CLI's template, stage, validate and status, against the local stack as
// app_operator. Synthetic data only; files and reports live under os.tmpdir().

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

async function staged(w: ImportWorld, env: NodeJS.ProcessEnv, file: string): Promise<string> {
  const r = await runCli(['stage', file, '--branch', w.b.branchId, '--cutover', '2026-11-30'], env);
  expect(r.code).toBe(0);
  const id = new RegExp(`^batch (${UUID}) staged: `).exec(r.lines[0] ?? '')?.[1];
  if (id === undefined) throw new Error(`no batch id in ${JSON.stringify(r.lines)}`);
  return id;
}

const validateArgs = (w: ImportWorld, id: string, file: string): string[] => [
  'validate',
  id,
  '--branch',
  w.b.branchId,
  '--file',
  file,
];

async function setup(extraMembers: Record<string, unknown>[] = [], extraPackages: Record<string, unknown>[] = []) {
  const w = await seedImportWorld();
  const std = STANDARD_FILE(w);
  const members = [...std.members, ...extraMembers];
  const packages = [...std.packages, ...extraPackages];
  const file = await writeFile(w, members, packages);
  const env = importEnv(w.dir);
  return { w, members, packages, file, env };
}

async function stagedAndValidated(extraMembers: Record<string, unknown>[] = [], extraPackages: Record<string, unknown>[] = []) {
  const s = await setup(extraMembers, extraPackages);
  const id = await staged(s.w, s.env, s.file);
  const v = await runCli(validateArgs(s.w, id, s.file), s.env);
  expect(v.code).toBe(0);
  return { ...s, id, v };
}

describe('import CLI: template', () => {
  it('template_writes_outside_the_repo_and_refuses_inside', async () => {
    const w = await seedImportWorld();
    const env = importEnv(w.dir);
    const out = join(w.dir, 'template.xlsx');
    const ok = await runCli(['template', '--out', out], env);
    expect(ok).toEqual({ code: 0, lines: ['template written'] });
    const read = await readWorkbook(await readFile(out));
    expect(read.templateVersion).toBe(3);

    const inRepo = await runCli(['template', '--out', join(repoRoot(), 'x.xlsx')], env);
    expect(inRepo).toEqual({ code: 2, lines: ['error PATH_IN_REPO'] });
  });
});

describe('import CLI: stage', () => {
  it('stage_creates_an_uploaded_batch_with_row_numbers_only', async () => {
    const { w, file, env } = await setup();
    const r = await runCli(['stage', file, '--branch', w.b.branchId, '--cutover', '2026-11-30'], env);
    expect(r.code).toBe(0);
    expect(r.lines).toHaveLength(1);
    const m = new RegExp(`^batch (${UUID}) staged: 5 member rows, 5 package rows$`).exec(r.lines[0] ?? '');
    expect(m).not.toBeNull();
    const id = m![1]!;

    const [batch] = await owner`
      select state, source_system, template_version, trainer_mappings, source_cutover_at, row_count, valid_count,
             error_count, actor_role, actor_operator_id, encode(source_checksum, 'hex') as checksum
      from app.import_batches where id = ${id}`;
    expect(batch).toMatchObject({
      state: 'uploaded',
      source_system: 'legacy',
      template_version: 3,
      trainer_mappings: {},
      row_count: 5,
      valid_count: 0,
      error_count: 0,
      actor_role: 'operator',
      actor_operator_id: env['IMPORT_OPERATOR_ID'],
      checksum: createHash('sha256').update(await readFile(file)).digest('hex'),
    });
    expect((batch?.['source_cutover_at'] as Date).toISOString()).toBe('2026-11-29T22:00:00.000Z');

    const rows = await owner`
      select row_number, state, num_nonnulls(external_member_key, display_name, phone_e164, active) as n
      from app.import_rows where batch_id = ${id} order by row_number`;
    expect(rows.map((x) => x['row_number'])).toEqual([3, 4, 5, 6, 7]);
    expect(rows.every((x) => x['state'] === 'pending' && x['n'] === 0)).toBe(true);
    const pkgs = await owner`
      select row_number, state, num_nonnulls(kind, size, sold_on, remaining) as n
      from app.import_package_rows where batch_id = ${id} order by row_number`;
    expect(pkgs.map((x) => x['row_number'])).toEqual([3, 4, 5, 6, 7]);
    expect(pkgs.every((x) => x['state'] === 'pending' && x['n'] === 0)).toBe(true);
  });

  it('stage_refuses_the_same_file_twice', async () => {
    const { w, file, env } = await setup();
    await staged(w, env, file);
    const again = await runCli(['stage', file, '--branch', w.b.branchId, '--cutover', '2026-11-30'], env);
    expect(again).toEqual({ code: 1, lines: ['error SQLSTATE 23505 import_batches_source_checksum_key'] });
  });
});

describe('import CLI: validate', () => {
  it('validate_refuses_a_different_file', async () => {
    const { w, file, env } = await setup();
    const id = await staged(w, env, file);
    const std = STANDARD_FILE(w);
    const other = await writeFile(w, [...std.members, { client_id: '9999', full_name: 'מנוי בדיקה ו', phone: syntheticMobile(1005).local, active: 'פעיל' }], std.packages);
    const r = await runCli(validateArgs(w, id, other), env);
    expect(r).toEqual({ code: 1, lines: ['error CHECKSUM_MISMATCH'] });
  });

  it('validate_stores_values_for_included_rows_and_only_issues_for_excluded_ones', async () => {
    const { w, id, v } = await stagedAndValidated();
    expect(v.lines[0]).toBe(
      `batch ${id} validated: 4 members included, 1 members left out, 4 packages included, 1 package rows left out (0 without a member)`,
    );
    expect(v.lines[1]).toMatch(/^digest [0-9a-f]{64}$/);
    expect(v.lines[2]).toMatch(/^check code [0-9a-f]{4}-[0-9a-f]{4}$/);
    expect(v.lines[3]).toBe(`report written to ${join(w.dir, 'omni-import', id)}`);
    expect(v.lines.slice(4)).toEqual(['row 6 (members): phone_e164:invalid', 'row 7 (packages): external_member_key:cascade']);

    const rows = await owner`
      select row_number, state, display_name, phone_e164, active, external_member_key, remaining_workouts, issues,
             mapped_trainer_staff_id, mapped_consultant_staff_id, trainer_external_key, consultant_external_key,
             partner_external_key, to_char(membership_expires_on, 'YYYY-MM-DD') as membership_expires_on
      from app.import_rows where batch_id = ${id} order by row_number`;
    const byRow = new Map(rows.map((r) => [r['row_number'] as number, r]));
    expect(byRow.get(6)).toMatchObject({ state: 'error', display_name: null, phone_e164: null, active: null, external_member_key: null, issues: [{ field: 'phone_e164', code: 'invalid' }] });
    expect(byRow.get(3)).toMatchObject({
      state: 'valid',
      display_name: 'מנוי בדיקה א',
      phone_e164: '+972500001001',
      active: true,
      external_member_key: '01234',
      remaining_workouts: null,
      issues: [],
      mapped_trainer_staff_id: w.trainer.staffId,
      mapped_consultant_staff_id: w.consultant.staffId,
      trainer_external_key: String(w.trainer.serial),
      consultant_external_key: String(w.consultant.serial),
      membership_expires_on: '2027-01-31',
    });
    expect(byRow.get(4)).toMatchObject({ state: 'valid', active: false, partner_external_key: '1236' });

    const pkgs = await owner`
      select p.row_number, p.state, p.kind, p.size, p.level, p.remaining, p.partner_remaining, p.list_price_minor,
             p.price_per_workout_minor, mr.row_number as member_row, pr.row_number as partner_row, p.issues
      from app.import_package_rows p
      left join app.import_rows mr on mr.id = p.import_row_id
      left join app.import_rows pr on pr.id = p.partner_import_row_id
      where p.batch_id = ${id} order by p.row_number`;
    const byPkg = new Map(pkgs.map((r) => [r['row_number'] as number, r]));
    expect(byPkg.get(3)).toMatchObject({ state: 'valid', kind: 'personal', size: 12, level: 2, remaining: 5, member_row: 3, partner_row: null });
    expect(byPkg.get(5)).toMatchObject({ state: 'valid', kind: 'couples', remaining: 4, partner_remaining: 6, member_row: 4, partner_row: 5 });
    expect(byPkg.get(6)).toMatchObject({ state: 'valid', kind: 'counselling', size: 3, level: null, price_per_workout_minor: 15000, list_price_minor: null });
    expect(byPkg.get(7)).toMatchObject({ state: 'error', kind: null, size: null, member_row: null, issues: [{ field: 'external_member_key', code: 'cascade' }] });
    expect(Number(byPkg.get(3)?.['list_price_minor'])).toBe(210000);

    const [batch] = await owner`
      select state, valid_count, error_count, row_count, trainer_mappings, price_snapshot, validated_digest
      from app.import_batches where id = ${id}`;
    expect(batch).toMatchObject({
      state: 'validated',
      valid_count: 4,
      error_count: 1,
      row_count: 5,
      trainer_mappings: {
        trainer: { [String(w.trainer.serial)]: w.trainer.staffId },
        consultant: { [String(w.consultant.serial)]: w.consultant.staffId },
      },
    });
    const snapshot = batch?.['price_snapshot'] as { id: string; kind: string; size: number; level: number; price_minor: number }[];
    expect(snapshot).toHaveLength(3);
    expect(snapshot.every((s) => typeof s.price_minor === 'number' && typeof s.size === 'number')).toBe(true);
    expect(snapshot.map((s) => `${s.kind}:${s.size}:${s.level}:${s.price_minor}`).sort()).toEqual(
      ['couples:12:1:288000', 'personal:12:2:210000', 'personal:6:1:108000'],
    );
    expect((batch?.['validated_digest'] as Buffer).length).toBe(32);
  });

  it('validate_excludes_members_that_already_exist', async () => {
    const s = await setup();
    await seedMember(s.w.b, { phone: syntheticMobile(1002).e164 });
    const id = await staged(s.w, s.env, s.file);
    const v = await runCli(validateArgs(s.w, id, s.file), s.env);
    expect(v.code).toBe(0);
    const [row] = await owner`select state, issues from app.import_rows where batch_id = ${id} and row_number = 4`;
    expect(row?.['state']).toBe('error');
    expect(row?.['issues']).toContainEqual({ field: 'phone_e164', code: 'collision' });
  });

  it('validate_excludes_a_row_whose_phone_belongs_to_a_staff_member (D473)', async () => {
    const s = await setup();
    // D500: the staff pool of the branch, so the staff member holds a live grant here
    const staffId = await seedStaff(s.w.b.orgId, syntheticMobile(1002).e164);
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${s.w.b.orgId}, ${s.w.b.branchId}, ${staffId}, 'trainer', true, false)`;
    const id = await staged(s.w, s.env, s.file);
    const v = await runCli(validateArgs(s.w, id, s.file), s.env);
    expect(v.code).toBe(0);
    const [row] = await owner`select state, issues from app.import_rows where batch_id = ${id} and row_number = 4`;
    expect(row?.['state']).toBe('error');
    expect(row?.['issues']).toContainEqual({ field: 'phone_e164', code: 'staff_phone' });
  });

  it('the_validated_digest_equals_a_recompute_from_staging', async () => {
    // The orphan row: a package whose client ID lost its leading zero.
    const { w, id, file } = await stagedAndValidated(
      [],
      [{ client_id: '1234', kind: 'אישי', size: 6, level: '1', sold_on: '01/05/2026', remaining: 1 }],
    );
    const [stored] = await owner`select encode(validated_digest, 'hex') as hex from app.import_batches where id = ${id}`;
    const storedHex = stored?.['hex'] as string;

    const sql = openOperator(IMPORT_URL);
    try {
      const ctx = { orgId: w.b.orgId, branchId: w.b.branchId, operatorId: randomUUID(), importBatchId: null };
      const hex = await withOperator(sql, ctx, async (tx) => computeDigest(await loadDigestInput(tx, id)).toString('hex'));
      expect(hex).toBe(storedHex);
    } finally {
      await sql.end({ timeout: 5 });
    }

    // The same digest from the in-memory validation, which never went through the database: this is the round trip.
    const bytes = await readFile(file);
    const prices = (
      await owner`select id, kind, size, level, price_minor from app.package_prices
                  where branch_id = ${w.b.branchId} and retired_at is null`
    ).map((p) => ({
      id: p['id'] as string,
      kind: p['kind'] as 'personal' | 'couples',
      size: Number(p['size']),
      level: Number(p['level']),
      priceMinor: Number(p['price_minor']),
    }));
    const memory = validateWorkbook(await readWorkbook(bytes), {
      cutover: '2026-11-30',
      today: todayInJerusalem(),
      staff: [
        { staffNumber: w.trainer.serial, staffId: w.trainer.staffId, displayName: 'x', kind: 'trainer' },
        { staffNumber: w.consultant.serial, staffId: w.consultant.staffId, displayName: 'x', kind: 'consultant' },
      ],
      prices,
      collisions: [],
    });
    expect(memory.orphanPackageRows).toHaveLength(1);
    const expected = computeDigest({
      templateVersion: 3,
      sourceChecksum: createHash('sha256').update(bytes).digest('hex'),
      cutover: '2026-11-30',
      staffMappings: memory.staffMappings,
      priceSnapshot: memory.priceSnapshot,
      members: memory.members,
      packages: memory.packages.map(({ priceId: _priceId, ...p }) => p),
      excluded: memory.excluded.map((e) => ({
        sheet: e.sheet,
        rowNumber: e.rowNumber,
        codes: e.issues.map((i) => `${i.field}:${i.code}`),
      })),
    });
    expect(expected.toString('hex')).toBe(storedHex);
  });

  it('revalidating_an_approved_batch_withdraws_its_approval', async () => {
    const { w, id, file, env } = await stagedAndValidated();
    const [before] = await owner`select encode(validated_digest, 'hex') as hex from app.import_batches where id = ${id}`;
    await approveAsManager(w, id);
    const [approved] = await owner`select approved_digest from app.import_batches where id = ${id}`;
    expect(approved?.['approved_digest']).not.toBeNull();

    const again = await runCli(validateArgs(w, id, file), env);
    expect(again.code).toBe(0);

    const [after] = await owner`
      select state, approved_digest, approved_by_staff_id, approved_at, encode(validated_digest, 'hex') as hex
      from app.import_batches where id = ${id}`;
    expect(after).toMatchObject({ state: 'validated', approved_digest: null, approved_by_staff_id: null, approved_at: null, hex: before?.['hex'] });
    const audit = await owner`
      select action, actor_role, actor_operator_id from app.audit_log
      where subject_kind = 'import_batch' and subject_id = ${id} and action = 'import_approval_withdrawn'`;
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ actor_role: 'operator', actor_operator_id: env['IMPORT_OPERATOR_ID'] });
  });

  it('the_report_is_written_outside_the_repo_and_names_the_members', async () => {
    const { w, id } = await stagedAndValidated();
    const wb = await loadWorkbook(await readFile(join(w.dir, 'omni-import', id, `report-${id}.xlsx`)));
    const column = (sheet: string, col: number): string[] => {
      const out: string[] = [];
      wb.getWorksheet(sheet)!.eachRow((row, n) => {
        if (n > 1) out.push(String(row.getCell(col).value ?? ''));
      });
      return out;
    };
    expect(column('ייובאו', 3)).toEqual(['מנוי בדיקה א', 'מנוי בדיקה ב', 'מנוי בדיקה ג', 'מנוי בדיקה ה']);
    expect(column('לא ייובאו', 4)).toContain('מנוי בדיקה ד');
  });

  it('no_temp_report_is_left_behind_after_a_successful_validate', async () => {
    const { w, id } = await stagedAndValidated();
    expect(await readdir(join(w.dir, 'omni-import', id))).toEqual([`report-${id}.xlsx`]);
  });

  it('a_report_that_cannot_be_written_rolls_the_validation_back', async () => {
    const s = await setup();
    const id = await staged(s.w, s.env, s.file);
    const stateOf = async () => {
      const [b] = await owner`select state, validated_digest is not null as has_digest from app.import_batches where id = ${id}`;
      const [r] = await owner`
        select count(*) filter (where state = 'pending')::int as pending from app.import_rows where batch_id = ${id}`;
      return { state: b?.['state'], hasDigest: b?.['has_digest'], pending: r?.['pending'] };
    };
    const before = await stateOf();
    expect(before.state).toBe('uploaded');
    // a report folder below a regular file cannot be created
    const blocker = join(s.w.dir, 'not-a-folder');
    await writeFileFs(blocker, 'x');
    const broken = { ...s.env, LOCALAPPDATA: blocker };
    const failed = await runCli(validateArgs(s.w, id, s.file), broken);
    expect(failed).toEqual({ code: 1, lines: ['error REPORT_WRITE_FAILED'] });
    expect(await stateOf()).toEqual(before);
    // the same validate with a writable folder then succeeds, and leaves exactly one report
    const ok = await runCli(validateArgs(s.w, id, s.file), s.env);
    expect(ok.code).toBe(0);
    expect((await stateOf()).state).toBe('validated');
    expect(await readdir(join(s.w.dir, 'omni-import', id))).toEqual([`report-${id}.xlsx`]);
  });

  it('a_report_that_cannot_be_renamed_after_commit_says_the_batch_is_validated', async () => {
    const s = await setup();
    const id = await staged(s.w, s.env, s.file);
    // a folder in the report's place makes the rename after commit fail
    const folder = join(s.w.dir, 'omni-import', id);
    await mkdirFs(join(folder, `report-${id}.xlsx`), { recursive: true });
    const r = await runCli(validateArgs(s.w, id, s.file), s.env);
    expect(r.code).toBe(0);
    expect(r.lines).not.toContain('error REPORT_WRITE_FAILED');
    expect(r.lines.some((l) => l.startsWith('warning REPORT_NOT_RENAMED: the batch is validated;'))).toBe(true);
    const [b] = await owner`select state from app.import_batches where id = ${id}`;
    expect(b?.['state']).toBe('validated');
    expect((await readdir(folder)).sort()).toEqual([`report-${id}.xlsx`, `report-${id}.xlsx.tmp`]);
  });
});

describe('import CLI: status and output', () => {
  it('status_prints_counts_only', async () => {
    const { w, id, env } = await stagedAndValidated();
    const r = await runCli(['status', id, '--branch', w.b.branchId], env);
    expect(r.code).toBe(0);
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0]).toMatch(/^batch [0-9a-f-]{36} validated: members 4\/1\/0, packages 4\/1\/0, approved no$/);
  });

  it('cli_output_never_carries_names_phones_or_client_ids', async () => {
    const { w, members, file, env } = await setup();
    const all: string[] = [];
    const run = async (argv: string[]) => {
      const r = await runCli(argv, env);
      expect(r.code).toBe(0);
      all.push(...r.lines);
      return r;
    };
    await run(['template', '--out', join(w.dir, 'tpl.xlsx')]);
    const st = await run(['stage', file, '--branch', w.b.branchId, '--cutover', '2026-11-30']);
    const id = new RegExp(UUID).exec(st.lines[0] ?? '')![0];
    await run(validateArgs(w, id, file));
    await run(['status', id, '--branch', w.b.branchId]);

    const text = all
      .join('\n')
      .replaceAll(new RegExp(UUID, 'g'), '')
      .replaceAll(/[0-9a-f]{64}/g, '')
      .replaceAll(/[0-9a-f]{4}-[0-9a-f]{4}/g, '')
      .replaceAll(w.dir, '');
    for (const m of members) {
      const phone = String(m['phone']);
      for (const secret of [String(m['full_name']), phone, '+972' + phone.slice(1), phone.slice(1), String(m['client_id'])]) {
        expect(text).not.toContain(secret);
      }
    }
  });
});

describe('import CLI: login', () => {
  it('the_cli_refuses_a_login_other_than_app_operator', async () => {
    const w = await seedImportWorld();
    const env = { ...importEnv(w.dir), IMPORT_DATABASE_URL: DATABASE_URL };
    const r = await runCli(['status', randomUUID(), '--branch', w.b.branchId], env);
    expect(r).toEqual({ code: 2, lines: ['error WRONG_LOGIN'] });
  });
});
