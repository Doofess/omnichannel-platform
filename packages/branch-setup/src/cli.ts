import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { boundTarget, checkTarget, chooseSpec, connectOptions, extraQueryKeys, parseArgs, QUERY_KEYS_REFUSAL } from './args.js';
import { normalisePhone } from './phone.js';
import { runSetup } from './setup.js';
import type { SetupSpec } from './spec.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * `pnpm branch-setup plan|apply --manager-name "<name>" [--confirm <8>]`, with SETUP_DATABASE_URL,
 * SETUP_DATABASE_PASSWORD (optional; kept out of the URL so the env file holds only 1Password references),
 * SETUP_MANAGER_PHONE and SETUP_OPERATOR_ID (D369). Without a `spec` it uses the made-up details on the staging database and the real pilot
 * details everywhere else (D448). Returns 0 when done, 2 when refused (usage, confirm, phone,
 * operator id, owner) and 1 on a database error. Never prints the phone or the password; before connecting it prints
 * the host, database and user, so a run pointed at the wrong environment shows it.
 */
export async function main(
  argv: string[],
  env: Record<string, string | undefined>,
  out: (line: string) => void,
  spec?: SetupSpec,
): Promise<number> {
  const args = parseArgs(argv);
  if ('error' in args) {
    out(args.error);
    return 2;
  }
  const raw = env['SETUP_DATABASE_URL']?.trim() ?? '';
  let url: URL;
  let target: ReturnType<typeof boundTarget>;
  try {
    url = new URL(raw);
    target = boundTarget(url);
  } catch {
    out('Refused: SETUP_DATABASE_URL is not a database URL.');
    return 2;
  }
  if (extraQueryKeys(url).length > 0) {
    out(QUERY_KEYS_REFUSAL);
    return 2;
  }
  let use: SetupSpec;
  if (spec !== undefined) use = spec;
  else {
    const chosen = chooseSpec(raw, args.profile);
    if ('refusal' in chosen) {
      out(chosen.refusal);
      return 2;
    }
    use = chosen.spec;
  }
  if (checkTarget(raw, use.branchId, args.confirm) !== 'ok') {
    out(`Refused: add --confirm ${use.branchId.slice(0, 8)} for a non-local database.`);
    return 2;
  }
  const phone = normalisePhone(env['SETUP_MANAGER_PHONE'] ?? '');
  if (phone === null) {
    out('Refused: SETUP_MANAGER_PHONE is not a phone number.');
    return 2;
  }
  const operatorId = env['SETUP_OPERATOR_ID']?.trim() ?? '';
  if (!UUID.test(operatorId)) {
    out('Refused: SETUP_OPERATOR_ID is not a UUID.');
    return 2;
  }
  const password = env['SETUP_DATABASE_PASSWORD'];
  // postgres.js decodes the URL password; the WHATWG setter would leave '%' as it is, so encode it fully first.
  if (password !== undefined && password !== '') url.password = encodeURIComponent(password);

  out(`Target: ${target.host}:${target.port}/${target.database} as ${target.username}`);
  out(use.madeUp === true ? 'Profile: staging (made-up details, D448)' : 'Profile: pilot branch');
  const sql = postgres(url.toString(), connectOptions(url, { requireTls: false }));
  try {
    const apply = args.command === 'apply';
    const steps = await runSetup(sql, use, { phone, name: args.managerName.trim() }, { apply, operatorId: operatorId.toLowerCase() });
    for (const s of steps) out(`${s.kind} ${s.what}`);
    out(apply ? `Done. PILOT_BRANCH_ID=${use.branchId}` : 'Dry run: nothing written. Run again with apply to write.');
    return 0;
  } catch (e) {
    if (e instanceof Error && e.message === 'NOT_OWNER') {
      out('Refused: run as the database owner (postgres).');
      return 2;
    }
    const code = typeof e === 'object' && e !== null && 'code' in e ? String(e.code) : '';
    // On made-up details (D448) the real record is on the server: an error it raised can quote a row, so print the SQLSTATE only.
    if (use.madeUp === true && e instanceof Error && e.name === 'PostgresError') {
      out(`Failed: ${code} (database error, message not shown). Nothing was written.`);
      return 1;
    }
    out(`Failed: ${code === '' ? '' : code + ' '}${e instanceof Error ? e.message : String(e)}. Nothing was written.`);
    return 1;
  } finally {
    await sql.end({ timeout: 5 });
  }
}

const fold = (p: string): string => (process.platform === 'win32' ? p.toLowerCase() : p);
const entry = process.argv[1];
if (entry !== undefined && fold(resolve(entry)) === fold(fileURLToPath(import.meta.url))) {
  process.exitCode = await main(process.argv.slice(2), process.env, (line) => process.stdout.write(`${line}\n`));
}
