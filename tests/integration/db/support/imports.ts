import { randomUUID } from 'node:crypto';
import { mkdtemp, writeFile as writeFileToDisk } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../../../../packages/member-import/src/cli.js';
import { buildWorkbook, syntheticMobile } from '../../../../packages/member-import/test/support/workbook.js';
import { asApi, owner, roleUrl } from './db.js';
import {
  type Actor,
  type Branch,
  managerActor,
  seedBranch,
  seedProviderProfile,
  seedStaff,
} from './fixtures.js';

/** The import operator's own login on the local stack (global-setup sets the password). */
export const IMPORT_URL = roleUrl('app_operator', 'local-only-operator');

/** The environment the CLI reads: a fresh operator id and a report folder under `dir`. */
export function importEnv(dir: string): NodeJS.ProcessEnv {
  return { IMPORT_DATABASE_URL: IMPORT_URL, IMPORT_OPERATOR_ID: randomUUID(), LOCALAPPDATA: dir };
}

/** Runs the CLI in-process. `lines` holds the standard and error output in the order printed. */
export async function runCli(
  argv: readonly string[],
  env: NodeJS.ProcessEnv,
): Promise<{ code: number; lines: string[] }> {
  const lines: string[] = [];
  const code = await main(argv, env, { out: (l) => lines.push(l), err: (l) => lines.push(l) });
  return { code, lines };
}

export type StaffPick = { staffId: string; serial: number };

export type ImportWorld = {
  b: Branch;
  trainer: StaffPick;
  trainer2: StaffPick;
  consultant: StaffPick;
  manager: Actor;
  dir: string;
};

async function providerOf(b: Branch, kind: 'trainer' | 'consultant'): Promise<StaffPick> {
  const staffId = await seedStaff(b.orgId);
  await seedProviderProfile(b, staffId, kind);
  const [row] = await owner`select staff_number from app.staff_members where id = ${staffId}`;
  return { staffId, serial: Number(row?.['staff_number']) };
}

/**
 * A branch with the default price list, two trainers and a consultant (each with a provider profile and a live
 * grant), a manager who may approve, and a temporary folder for files and reports.
 */
export async function seedImportWorld(): Promise<ImportWorld> {
  const b = await seedBranch();
  const trainer = await providerOf(b, 'trainer');
  const trainer2 = await providerOf(b, 'trainer');
  const consultant = await providerOf(b, 'consultant');
  const manager = await managerActor(b);
  const dir = await mkdtemp(join(tmpdir(), 'omni-import-test-'));
  return { b, trainer, trainer2, consultant, manager, dir };
}

/** Builds a workbook from the template and writes it into the world's folder. Returns its path. The file is a version 4 one unless `version` says otherwise. */
export async function writeFile(
  w: ImportWorld,
  members: Record<string, unknown>[],
  packages: Record<string, unknown>[],
  opts: { version?: number } = {},
): Promise<string> {
  const path = join(w.dir, `${randomUUID()}.xlsx`);
  await writeFileToDisk(path, await buildWorkbook(members, packages, { version: 4, ...opts }));
  return path;
}

/** The manager approves the digest validation produced, as the Windows app's approve button does. */
export async function approveAsManager(w: ImportWorld, batchId: string): Promise<void> {
  await asApi({ orgId: w.b.orgId, branchId: w.b.branchId, actor: w.manager }, (tx) => tx`
    update app.import_batches
    set approved_digest = validated_digest, approved_by_staff_id = ${w.manager.staffId ?? null}, approved_at = now()
    where id = ${batchId}`);
}

/**
 * The standard file (plan, Task 6): cutover 2026-11-30. Members at rows 3-7 and packages at rows 3-7. Row 6's phone is
 * invalid, so that member and the package row 7 that follows it are left out; the rest are imported.
 */
export function STANDARD_FILE(w: ImportWorld): {
  members: Record<string, unknown>[];
  packages: Record<string, unknown>[];
} {
  const t = w.trainer.serial;
  return {
    members: [
      {
        client_id: '01234',
        full_name: 'מנוי בדיקה א',
        phone: syntheticMobile(1001).local,
        active: 'פעיל',
        membership_expires_on: '31/01/2027',
        trainer_no: t,
        consultant_no: w.consultant.serial,
      },
      {
        client_id: '1235',
        full_name: 'מנוי בדיקה ב',
        phone: syntheticMobile(1002).local,
        active: 'לא פעיל',
        trainer_no: t,
        partner_client_id: '1236',
      },
      {
        client_id: '1236',
        full_name: 'מנוי בדיקה ג',
        phone: syntheticMobile(1003).local,
        active: 'פעיל',
        trainer_no: t,
        partner_client_id: '1235',
      },
      { client_id: '1237', full_name: 'מנוי בדיקה ד', phone: '0311111111', active: 'פעיל', trainer_no: t },
      { client_id: '1238', full_name: 'מנוי בדיקה ה', phone: syntheticMobile(1004).local, active: 'פעיל' },
    ],
    packages: [
      { client_id: '01234', kind: 'אישי', size: 12, level: '2', sold_on: '01/03/2026', expires_on: '31/12/2026', remaining: 5 },
      { client_id: '01234', kind: 'אישי', size: 6, level: '1', sold_on: '01/07/2026', remaining: 0 },
      {
        client_id: '1235',
        kind: 'זוגי',
        size: 12,
        level: '1',
        sold_on: '15/06/2026',
        expires_on: '15/06/2027',
        remaining: 4,
        partner_remaining: 6,
      },
      { client_id: '1238', kind: 'ייעוץ', size: 3, sold_on: '01/10/2026', remaining: 2, session_price: 150 },
      { client_id: '1237', kind: 'אישי', size: 6, level: '1', sold_on: '01/05/2026', remaining: 6 },
    ],
  };
}

const BATCH_ID = /^batch ([0-9a-f-]{36}) staged: /;

/**
 * Stages and validates `file` through the CLI, then has the manager approve it. Returns the batch id and the digest
 * (hex) the apply must be given.
 */
export async function stageValidateApprove(
  w: ImportWorld,
  env: NodeJS.ProcessEnv,
  file: string,
): Promise<{ id: string; digest: string }> {
  const staged = await runCli(['stage', file, '--branch', w.b.branchId, '--cutover', '2026-11-30'], env);
  const id = BATCH_ID.exec(staged.lines[0] ?? '')?.[1];
  if (staged.code !== 0 || id === undefined) throw new Error(`stage failed: ${JSON.stringify(staged.lines)}`);
  const validated = await runCli(['validate', id, '--branch', w.b.branchId, '--file', file], env);
  if (validated.code !== 0) throw new Error(`validate failed: ${JSON.stringify(validated.lines)}`);
  await approveAsManager(w, id);
  const [row] = await owner`select encode(validated_digest, 'hex') as digest from app.import_batches where id = ${id}`;
  return { id, digest: String(row?.['digest']) };
}

/** The `apply` arguments for a batch. */
export const applyArgs = (w: ImportWorld, id: string, digest: string): string[] => [
  'apply',
  id,
  '--branch',
  w.b.branchId,
  '--digest',
  digest,
];
