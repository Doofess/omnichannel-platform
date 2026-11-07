import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { checkTarget, parseArgs } from './args.js';
import { normalisePhone } from './phone.js';
import { runSetup } from './setup.js';
import { LANDMARK, type SetupSpec } from './spec.js';

/**
 * `pnpm branch-setup plan|apply --manager-name "<name>" [--confirm <8>]`, with SETUP_DATABASE_URL,
 * SETUP_DATABASE_PASSWORD (optional; kept out of the URL so the env file holds only 1Password references) and
 * SETUP_MANAGER_PHONE. Returns 0 when done, 2 when refused (usage, confirm, phone, owner) and 1 on a database error.
 * Never prints the phone, the password or the URL.
 */
export async function main(
  argv: string[],
  env: Record<string, string | undefined>,
  out: (line: string) => void,
  spec: SetupSpec = LANDMARK,
): Promise<number> {
  const args = parseArgs(argv);
  if ('error' in args) {
    out(args.error);
    return 2;
  }
  const raw = env['SETUP_DATABASE_URL']?.trim() ?? '';
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    out('Refused: SETUP_DATABASE_URL is not a database URL.');
    return 2;
  }
  if (checkTarget(raw, spec.branchId, args.confirm) !== 'ok') {
    out(`Refused: add --confirm ${spec.branchId.slice(0, 8)} for a non-local database.`);
    return 2;
  }
  const phone = normalisePhone(env['SETUP_MANAGER_PHONE'] ?? '');
  if (phone === null) {
    out('Refused: SETUP_MANAGER_PHONE is not a phone number.');
    return 2;
  }
  const password = env['SETUP_DATABASE_PASSWORD'];
  // postgres.js decodes the URL password; the WHATWG setter would leave '%' as it is, so encode it fully first.
  if (password !== undefined && password !== '') url.password = encodeURIComponent(password);

  const sql = postgres(url.toString(), { max: 1, connect_timeout: 10, onnotice: () => {} });
  try {
    const apply = args.command === 'apply';
    const steps = await runSetup(sql, spec, { phone, name: args.managerName.trim() }, { apply });
    for (const s of steps) out(`${s.kind} ${s.what}`);
    out(apply ? `Done. PILOT_BRANCH_ID=${spec.branchId}` : 'Dry run: nothing written. Run again with apply to write.');
    return 0;
  } catch (e) {
    if (e instanceof Error && e.message === 'NOT_OWNER') {
      out('Refused: run as the database owner (postgres).');
      return 2;
    }
    const code = typeof e === 'object' && e !== null && 'code' in e ? `${String(e.code)} ` : '';
    out(`Failed: ${code}${e instanceof Error ? e.message : String(e)}. Nothing was written.`);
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
