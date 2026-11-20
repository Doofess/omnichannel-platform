import { LANDMARK, STAGING, type SetupSpec } from './spec.js';

export type Args = { command: 'plan' | 'apply'; confirm?: string; managerName: string };

export const USAGE = 'Usage: pnpm branch-setup plan|apply --manager-name "<name>" [--confirm <first 8 of the branch id>]';

export function parseArgs(argv: string[]): Args | { error: string } {
  const [command, ...rest] = argv;
  if (command !== 'plan' && command !== 'apply') return { error: USAGE };
  let managerName: string | undefined;
  let confirm: string | undefined;
  for (let i = 0; i < rest.length; i += 2) {
    const flag = rest[i];
    const value = rest[i + 1];
    if (value === undefined) return { error: USAGE };
    if (flag === '--manager-name') managerName = value;
    else if (flag === '--confirm') confirm = value;
    else return { error: USAGE };
  }
  if (managerName === undefined || managerName.trim() === '') return { error: USAGE };
  return confirm === undefined ? { command, managerName } : { command, managerName, confirm };
}

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

/** A database other than the local stack needs the first 8 characters of the branch id (the importer's rule). */
export function checkTarget(url: string, branchId: string, confirm: string | undefined): 'ok' | 'CONFIRM_REQUIRED' {
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    return 'CONFIRM_REQUIRED';
  }
  if (LOCAL_HOSTS.has(host)) return 'ok';
  return confirm === branchId.slice(0, 8) ? 'ok' : 'CONFIRM_REQUIRED';
}

/** The Supabase project ref of the staging database (docs/INFRASTRUCTURE.md). The ids are the same in every environment, so only this can tell staging apart. */
export const STAGING_PROJECT_REF = 'gjfthqplmcusedzpkcka';

/**
 * True only for the two connection forms of the staging project: the direct host `db.<ref>.supabase.co`, or a host
 * ending in `.pooler.supabase.com` whose user is `postgres.<ref>`. The ref in a database name, a query string or a
 * look-alike host does not count: a false positive would let a later command overwrite production's real details.
 */
export function isStagingTarget(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  if (host === `db.${STAGING_PROJECT_REF}.supabase.co`) return true;
  if (!host.endsWith('.pooler.supabase.com')) return false;
  let user: string;
  try {
    user = decodeURIComponent(parsed.username);
  } catch {
    return false;
  }
  return user === `postgres.${STAGING_PROJECT_REF}`;
}

/** The made-up details on staging, the real pilot details everywhere else (D448). */
export function specFor(url: string): SetupSpec {
  return isStagingTarget(url) ? STAGING : LANDMARK;
}
