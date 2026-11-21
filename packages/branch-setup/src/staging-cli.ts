import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { boundTarget, connectOptions, extraQueryKeys, isStagingTarget, QUERY_KEYS_REFUSAL, STAGING_PROJECT_REF } from './args.js';
import { STAGING, type SetupSpec } from './spec.js';
import { replaceWithMadeUp } from './staging.js';

export const STAGING_USAGE = 'Usage: pnpm staging:details plan|apply';

/**
 * `pnpm staging:details plan|apply`, with SETUP_DATABASE_URL and SETUP_DATABASE_PASSWORD as `pnpm branch-setup` reads them.
 * Replaces the pilot branch's public details with the made-up ones (D448) and refuses, before connecting, any database that
 * is not the staging project. Returns 0 when done, 2 when refused and 1 on a database error. Prints no value read from the
 * branch record. `deps` is for the tests, which reach the happy path against the local stack with a fresh-id spec.
 */
export async function stagingMain(
  argv: string[],
  env: Record<string, string | undefined>,
  out: (line: string) => void,
  deps: { isStaging: (url: string) => boolean; spec: SetupSpec; lockTimeoutMs?: number } = {
    isStaging: isStagingTarget,
    spec: STAGING,
  },
): Promise<number> {
  const [command, ...rest] = argv;
  if ((command !== 'plan' && command !== 'apply') || rest.length > 0) {
    out(STAGING_USAGE);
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
  if (!deps.isStaging(raw)) {
    out(`Refused: this command runs only against the staging project (${STAGING_PROJECT_REF}).`);
    return 2;
  }
  const password = env['SETUP_DATABASE_PASSWORD'];
  // postgres.js decodes the URL password; the WHATWG setter would leave '%' as it is, so encode it fully first.
  if (password !== undefined && password !== '') url.password = encodeURIComponent(password);

  out(`Target: ${target.host}:${target.port}/${target.database} as ${target.username}`);
  // TLS for any remote host, whatever the URL's sslmode says (a verify-full or verify-ca in the URL is kept): this run must not go out in clear text.
  const sql = postgres(url.toString(), connectOptions(url));
  try {
    const apply = command === 'apply';
    const steps = await replaceWithMadeUp(sql, deps.spec, {
      apply,
      ...(deps.lockTimeoutMs === undefined ? {} : { lockTimeoutMs: deps.lockTimeoutMs }),
    });
    for (const s of steps) out(`${s.kind} ${s.what}`);
    out(apply ? 'Done.' : 'Dry run: nothing written. Run again with apply to write.');
    return 0;
  } catch (e) {
    if (e instanceof Error && e.message === 'NOT_OWNER') {
      out('Refused: run as the database owner (postgres).');
      return 2;
    }
    if (e instanceof Error && e.message === 'NO_BRANCH') {
      out('Refused: the pilot branch is not in this database.');
      return 2;
    }
    // An error the database server raised can quote the row it rejected, which is a real value: print its SQLSTATE only.
    // The command's own errors (VERIFY_FAILED names fields) and connection errors (not from the server) print their message.
    const code = typeof e === 'object' && e !== null && 'code' in e ? String(e.code) : '';
    if (e instanceof Error && e.name === 'PostgresError' && code === '55P03') {
      // The wait limit covers every lock of the run (the organization and branch rows too), so the line names no single row.
      out('Failed: 55P03 (another session holds a row this run needs, such as the branch profile or one of its photos). Nothing was written. Try again in a minute.');
      return 1;
    }
    if (e instanceof Error && e.name === 'PostgresError') {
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
  process.exitCode = await stagingMain(process.argv.slice(2), process.env, (line) => process.stdout.write(`${line}\n`));
}
