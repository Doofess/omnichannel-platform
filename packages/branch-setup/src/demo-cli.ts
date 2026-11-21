import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { boundTarget, checkTarget, connectOptions, extraQueryKeys, QUERY_KEYS_REFUSAL } from './args.js';
import { DEMO_LISTED, DEMO_ORG_ID, seedDemo } from './demo.js';

const PHONE = /^\+[1-9]\d{7,14}$/;
const USAGE = 'Usage: pnpm review:seed-demo [--confirm <first 8 of the demo organization id>]';

/**
 * The member's and the trainer's numbers, from REVIEW_LOGINS (a JSON list of {phone_e164, code}, the same value the API
 * reads): the member first, the trainer second. Only the numbers are used here; the codes stay in the API environment.
 */
function reviewPhones(raw: string | undefined): { memberPhone: string; trainerPhone: string } | null {
  let list: unknown;
  try {
    list = JSON.parse(raw ?? '');
  } catch {
    return null;
  }
  if (!Array.isArray(list) || list.length < 2) return null;
  const phones = list.slice(0, 2).map((e: unknown) => (typeof e === 'object' && e !== null ? (e as { phone_e164?: unknown }).phone_e164 : undefined));
  const [memberPhone, trainerPhone] = phones;
  if (typeof memberPhone !== 'string' || typeof trainerPhone !== 'string') return null;
  if (!PHONE.test(memberPhone) || !PHONE.test(trainerPhone) || memberPhone === trainerPhone) return null;
  return { memberPhone, trainerPhone };
}

/**
 * `pnpm review:seed-demo [--confirm <8>]`, with SETUP_DATABASE_URL, SETUP_DATABASE_PASSWORD (optional) and REVIEW_LOGINS.
 * Seeds the store reviewers' demo organization (member first, trainer second). A non-local database needs
 * `--confirm 1e1fe872`. Returns 0 when done, 2 when refused and 1 on a database error. Never prints a phone number,
 * a code or the password; before connecting it prints the host, database and user.
 */
export async function demoMain(
  argv: string[],
  env: Record<string, string | undefined>,
  out: (line: string) => void,
): Promise<number> {
  let confirm: string | undefined;
  if (argv.length === 2 && argv[0] === '--confirm') confirm = argv[1];
  else if (argv.length !== 0) {
    out(USAGE);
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
  // checkTarget compares against the first 8 characters of the id it is given: here the demo organization's.
  if (checkTarget(raw, DEMO_ORG_ID, confirm) !== 'ok') {
    out(`Refused: add --confirm ${DEMO_ORG_ID.slice(0, 8)} for a non-local database.`);
    return 2;
  }
  const phones = reviewPhones(env['REVIEW_LOGINS']);
  if (phones === null) {
    out('Refused: REVIEW_LOGINS must list the member first and the trainer second.');
    return 2;
  }
  const password = env['SETUP_DATABASE_PASSWORD'];
  // postgres.js decodes the URL password; the WHATWG setter would leave '%' as it is, so encode it fully first.
  if (password !== undefined && password !== '') url.password = encodeURIComponent(password);

  out(`Target: ${target.host}:${target.port}/${target.database} as ${target.username}`);
  const sql = postgres(url.toString(), connectOptions(url));
  try {
    const { created } = await seedDemo(sql, phones);
    out(`Created ${created} rows.`);
    out('Done. The demo organization is_demo = true; review numbers work once REVIEW_LOGINS lists them in the API environment.');
    return 0;
  } catch (e) {
    if (e instanceof Error && e.message === 'NOT_OWNER') {
      out('Refused: run as the database owner (postgres).');
      return 2;
    }
    if (e instanceof Error && e.message === DEMO_LISTED) {
      out(
        'Refused: this database would list the demo branch publicly. Apply migration 20261121000500 first, and check that the demo organization is marked is_demo (D492). Nothing was written.',
      );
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
  process.exitCode = await demoMain(process.argv.slice(2), process.env, (line) => process.stdout.write(`${line}\n`));
}
