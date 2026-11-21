import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import type postgres from 'postgres';
import { importShortCode } from '@omni/api-contract';
import { applyBatch } from './apply.js';
import { assertOperatorLogin, branchOf, openOperator, withOperator, type OperatorContext } from './db.js';
import { computeDigest } from './digest.js';
import { ImportCliError, exitCodeOf, formatError } from './output.js';
import { assertOutsideRepo, reportDir } from './paths.js';
import { ImportFileError, OUTDATED_HINT, readCurrentWorkbook } from './reader.js';
import { writeReport } from './report.js';
import {
  batchStatus,
  loadDigestInput,
  lockBatch,
  markValidated,
  stageBatch,
  withdrawApproval,
  writeValidation,
} from './staging.js';
import { writeTemplate } from './template.js';
import {
  probeKeys,
  todayInJerusalem,
  validateWorkbook,
  type Collision,
  type PriceEntry,
  type StaffEntry,
  type Validation,
} from './validate.js';

export interface CliIo {
  out(line: string): void;
  err(line: string): void;
}

const USAGE_TEXT = [
  'usage: member-import template --out <path>',
  '       member-import stage <file> --branch <id> --cutover <YYYY-MM-DD> [--confirm <x>]',
  '       member-import validate <batch> --branch <id> --file <file> [--confirm <x>]',
  '       member-import status <batch> --branch <id>',
  '       member-import apply <batch> --branch <id> --digest <hex> [--confirm <x>]',
];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LOCAL_HOSTS = ['127.0.0.1', 'localhost', '::1'];
const MAX_ROW_LINES = 50;

/**
 * Anything but a local database needs `--confirm` with the first 8 characters of the branch id, so a command pointed at
 * the wrong environment stops (plan item 8). A malformed URL is a usage error; its text is never echoed.
 */
export function requireConfirm(databaseUrl: string, branchId: string, confirm: string | undefined): void {
  let host: string;
  try {
    host = new URL(databaseUrl).hostname;
  } catch {
    throw new ImportCliError('USAGE');
  }
  host = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (LOCAL_HOSTS.includes(host)) return;
  if (confirm !== branchId.slice(0, 8)) throw new ImportCliError('CONFIRM_REQUIRED');
}

type Parsed = { values: Record<string, string | undefined>; positionals: string[] };

function parse(args: readonly string[], options: readonly string[]): Parsed {
  try {
    const spec = Object.fromEntries(options.map((o) => [o, { type: 'string' as const }]));
    const { values, positionals } = parseArgs({ args: [...args], options: spec, allowPositionals: true, strict: true });
    return { values: values as Record<string, string | undefined>, positionals };
  } catch {
    throw new ImportCliError('USAGE');
  }
}

function need(value: string | undefined): string {
  if (value === undefined || value === '') throw new ImportCliError('USAGE');
  return value;
}

function needUuid(value: string | undefined): string {
  const v = need(value);
  if (!UUID.test(v)) throw new ImportCliError('USAGE');
  return v.toLowerCase();
}

function needDate(value: string | undefined): string {
  const v = need(value);
  const d = new Date(`${v}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) {
    throw new ImportCliError('USAGE');
  }
  return v;
}

function onlyPositional(p: Parsed): string {
  if (p.positionals.length !== 1) throw new ImportCliError('USAGE');
  return p.positionals[0]!;
}

function operatorIdOf(env: NodeJS.ProcessEnv): string {
  const id = env['IMPORT_OPERATOR_ID'];
  if (id === undefined || !UUID.test(id)) throw new ImportCliError('OPERATOR_ID');
  return id.toLowerCase();
}

function urlOf(env: NodeJS.ProcessEnv): string {
  const url = env['IMPORT_DATABASE_URL'];
  if (url === undefined || url === '') throw new ImportCliError('USAGE');
  return url;
}

async function readInput(path: string): Promise<Buffer> {
  try {
    return await readFile(path);
  } catch {
    throw new ImportCliError('USAGE');
  }
}

/** Opens the operator connection, refuses any other login, and always closes it. */
async function withConnection<T>(url: string, fn: (sql: postgres.Sql) => Promise<T>): Promise<T> {
  const sql = openOperator(url);
  try {
    await assertOperatorLogin(sql);
    return await fn(sql);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

async function scopeOf(sql: postgres.Sql, operatorId: string, branchId: string): Promise<OperatorContext> {
  const { orgId } = await branchOf(sql, operatorId, branchId);
  return { orgId, branchId, operatorId, importBatchId: null };
}

async function runTemplate(args: readonly string[], io: CliIo): Promise<void> {
  const out = need(parse(args, ['out']).values['out']);
  assertOutsideRepo(out);
  await mkdir(resolve(out, '..'), { recursive: true });
  await writeFile(out, await writeTemplate());
  io.out('template written');
}

async function runStage(args: readonly string[], env: NodeJS.ProcessEnv, io: CliIo): Promise<void> {
  const p = parse(args, ['branch', 'cutover', 'confirm']);
  const file = onlyPositional(p);
  const branchId = needUuid(p.values['branch']);
  const cutover = needDate(p.values['cutover']);
  const operatorId = operatorIdOf(env);
  const url = urlOf(env);
  requireConfirm(url, branchId, p.values['confirm']);
  assertOutsideRepo(file);

  await withConnection(url, async (sql) => {
    const bytes = await readInput(file);
    const raw = await readCurrentWorkbook(bytes);
    const checksum = createHash('sha256').update(bytes).digest();
    const ctx = await scopeOf(sql, operatorId, branchId);
    const memberRows = raw.members.map((r) => r.rowNumber);
    const packageRows = raw.packages.map((r) => r.rowNumber);
    const id = await withOperator(sql, ctx, (tx) => stageBatch(tx, ctx, { checksum, cutover, templateVersion: raw.templateVersion, memberRows, packageRows }));
    io.out(`batch ${id} staged: ${memberRows.length} member rows, ${packageRows.length} package rows`);
  });
}

interface Validated {
  validation: Validation;
  staff: StaffEntry[];
  digest: Buffer;
  cutover: string;
  /** The finished report, written beside its final name and not yet renamed. */
  reportTmp: string;
}

/** Runs `work`; when it fails, the temp file it may have written is removed first. */
async function removingOnFailure<T>(tmp: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    await rm(tmp, { force: true }).catch(() => undefined);
    throw e;
  }
}

async function runValidate(args: readonly string[], env: NodeJS.ProcessEnv, io: CliIo): Promise<void> {
  const p = parse(args, ['branch', 'file', 'confirm']);
  const batchId = needUuid(onlyPositional(p));
  const branchId = needUuid(p.values['branch']);
  const file = need(p.values['file']);
  const operatorId = operatorIdOf(env);
  const url = urlOf(env);
  requireConfirm(url, branchId, p.values['confirm']);
  assertOutsideRepo(file);
  const dir = reportDir(env, batchId);
  assertOutsideRepo(dir);
  const reportFile = join(dir, `report-${batchId}.xlsx`);
  const reportTmp = `${reportFile}.tmp`;

  // The report is written to a temp file before the transaction commits and renamed after it: a report that cannot
  // be written rolls the validation back, so a validated batch never lacks its report.
  const done = await removingOnFailure(reportTmp, () => withConnection(url, async (sql): Promise<Validated> => {
    const bytes = await readInput(file);
    const checksumHex = createHash('sha256').update(bytes).digest('hex');
    const ctx = await scopeOf(sql, operatorId, branchId);
    return withOperator(sql, ctx, async (tx) => {
      const meta = await lockBatch(tx, batchId);
      if (meta.state === 'applied') throw new ImportCliError('IMPORT_ALREADY_EXISTS');
      if (meta.checksumHex !== checksumHex) throw new ImportCliError('CHECKSUM_MISMATCH');
      const raw = await readCurrentWorkbook(bytes);
      // Rows of an approved batch are frozen: the approval goes first, and the batch must be approved again.
      if (meta.approvedDigestHex !== null) await withdrawApproval(tx, batchId);

      const staff: StaffEntry[] = (
        await tx<{ staff_number: number; staff_id: string; display_name: string; provider_kind: StaffEntry['kind'] }[]>`
          select staff_number, staff_id, display_name, provider_kind from app.import_staff_directory()`
      ).map((r) => ({
        staffNumber: r.staff_number,
        staffId: r.staff_id,
        displayName: r.display_name,
        kind: r.provider_kind,
      }));
      // price_minor is a bigint, which the driver returns as a string.
      const prices: PriceEntry[] = (
        await tx<{ id: string; kind: PriceEntry['kind']; size: number; level: number; price_minor: string }[]>`
          select id, kind, size, level, price_minor from app.import_price_list()`
      ).map((r) => ({ id: r.id, kind: r.kind, size: Number(r.size), level: Number(r.level), priceMinor: Number(r.price_minor) }));
      const keys = probeKeys(raw);
      const collisions: Collision[] = (
        await tx<{ row_number: number; field: Collision['field']; code: Collision['code'] }[]>`
          select row_number, field, code
            from app.import_collisions(
                   ${batchId}::uuid,
                   ${tx.array(keys.rowNumbers, 23)}::int[],
                   ${tx.array(keys.clientIds, 25)}::text[],
                   ${tx.array(keys.phones, 25)}::text[])`
      ).map((r) => ({ rowNumber: r.row_number, field: r.field, code: r.code }));

      const validation = validateWorkbook(raw, { cutover: meta.cutover, today: todayInJerusalem(), staff, prices, collisions });
      await writeValidation(tx, ctx, batchId, validation);
      // Hash what staging now holds, the same read-back the apply will use.
      const digest = computeDigest(await loadDigestInput(tx, batchId));
      await markValidated(tx, batchId, digest);
      const reportBytes = await writeReport({
        batchId,
        digestHex: digest.toString('hex'),
        cutover: meta.cutover,
        validation,
        staff,
      });
      try {
        await mkdir(dir, { recursive: true });
        await writeFile(reportTmp, reportBytes);
      } catch {
        throw new ImportCliError('REPORT_WRITE_FAILED');
      }
      return { validation, staff, digest, cutover: meta.cutover, reportTmp };
    });
  }));

  const { validation: v } = done;
  const hex = done.digest.toString('hex');
  const excludedOf = (sheet: 'members' | 'packages') =>
    v.excluded.filter((e) => e.sheet === sheet).sort((a, b) => a.rowNumber - b.rowNumber);
  const excludedMembers = excludedOf('members');
  const excludedPackages = excludedOf('packages');
  io.out(
    `batch ${batchId} validated: ${v.members.length} members included, ${excludedMembers.length} members left out, ` +
      `${v.packages.length} packages included, ${excludedPackages.length} package rows left out ` +
      `(${v.orphanPackageRows.length} without a member)`,
  );
  io.out(`digest ${hex}`);
  io.out(`check code ${importShortCode(hex)}`);

  // The validation has committed by now, so a failed rename (say, the old report open in Excel) is not a failed
  // validate: say where the finished report is instead of reporting an error for a batch that is validated.
  try {
    await rename(done.reportTmp, reportFile);
    io.out(`report written to ${dir}`);
  } catch {
    io.err(`warning REPORT_NOT_RENAMED: the batch is validated; its report is ${done.reportTmp}, rename it to report-${batchId}.xlsx`);
  }

  const lines = [
    ...excludedMembers.map((e) => ({ sheet: 'members', e })),
    ...excludedPackages.map((e) => ({ sheet: 'packages', e })),
  ];
  for (const { sheet, e } of lines.slice(0, MAX_ROW_LINES)) {
    io.out(`row ${e.rowNumber} (${sheet}): ${e.issues.map((i) => `${i.field}:${i.code}`).join(', ')}`);
  }
}

async function runStatus(args: readonly string[], env: NodeJS.ProcessEnv, io: CliIo): Promise<void> {
  const p = parse(args, ['branch']);
  const batchId = needUuid(onlyPositional(p));
  const branchId = needUuid(p.values['branch']);
  const operatorId = operatorIdOf(env);

  await withConnection(urlOf(env), async (sql) => {
    const ctx = await scopeOf(sql, operatorId, branchId);
    const s = await withOperator(sql, ctx, (tx) => batchStatus(tx, batchId));
    const c = (x: { valid: number; error: number; pending: number }): string => `${x.valid}/${x.error}/${x.pending}`;
    io.out(
      `batch ${s.id} ${s.state}: members ${c(s.members)}, packages ${c(s.packages)}, approved ${s.approved ? 'yes' : 'no'}`,
    );
  });
}

async function runApply(args: readonly string[], env: NodeJS.ProcessEnv, io: CliIo): Promise<void> {
  const p = parse(args, ['branch', 'digest', 'confirm']);
  const batchId = needUuid(onlyPositional(p));
  const branchId = needUuid(p.values['branch']);
  const digest = need(p.values['digest']);
  if (!/^[0-9a-f]{64}$/i.test(digest)) throw new ImportCliError('USAGE');
  const operatorId = operatorIdOf(env);
  const url = urlOf(env);
  requireConfirm(url, branchId, p.values['confirm']);

  await withConnection(url, async (sql) => {
    const { orgId } = await branchOf(sql, operatorId, branchId);
    const s = await applyBatch(sql, { orgId, branchId, operatorId }, batchId, digest);
    io.out(
      `batch ${s.batchId} ${s.alreadyApplied ? 'was already applied' : 'applied'}: ${s.members} members, ` +
        `${s.packages} packages, ${s.excluded} left out`,
    );
  });
}

/** Runs one command. Reads only `env`, never `process.env`. Returns the exit code. */
export async function main(argv: readonly string[], env: NodeJS.ProcessEnv, io: CliIo): Promise<number> {
  try {
    const [command, ...rest] = argv;
    switch (command) {
      case 'template':
        await runTemplate(rest, io);
        break;
      case 'stage':
        await runStage(rest, env, io);
        break;
      case 'validate':
        await runValidate(rest, env, io);
        break;
      case 'status':
        await runStatus(rest, env, io);
        break;
      case 'apply':
        await runApply(rest, env, io);
        break;
      default:
        throw new ImportCliError('USAGE');
    }
    return 0;
  } catch (err) {
    io.err(formatError(err));
    if (err instanceof ImportCliError && err.code === 'USAGE') for (const line of USAGE_TEXT) io.err(line);
    if (err instanceof ImportFileError && err.code === 'template_outdated') io.err(OUTDATED_HINT);
    return exitCodeOf(err);
  }
}

const fold = (p: string): string => (process.platform === 'win32' ? p.toLowerCase() : p);
const entry = process.argv[1];
if (entry !== undefined && fold(resolve(entry)) === fold(fileURLToPath(import.meta.url))) {
  process.exitCode = await main(process.argv.slice(2), process.env, {
    out: (line) => process.stdout.write(`${line}\n`),
    err: (line) => process.stderr.write(`${line}\n`),
  });
}
