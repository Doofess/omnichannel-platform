import { LANDMARK, STAGING, type SetupSpec } from './spec.js';

export type Args = { command: 'plan' | 'apply'; confirm?: string; managerName: string; profile?: 'pilot' };

export const USAGE =
  'Usage: pnpm branch-setup plan|apply --manager-name "<name>" [--confirm <first 8 of the branch id>] [--profile pilot]';

export function parseArgs(argv: string[]): Args | { error: string } {
  const [command, ...rest] = argv;
  if (command !== 'plan' && command !== 'apply') return { error: USAGE };
  let managerName: string | undefined;
  let confirm: string | undefined;
  let profile: 'pilot' | undefined;
  for (let i = 0; i < rest.length; i += 2) {
    const flag = rest[i];
    const value = rest[i + 1];
    if (value === undefined) return { error: USAGE };
    if (flag === '--manager-name') managerName = value;
    else if (flag === '--confirm') confirm = value;
    else if (flag === '--profile' && value === 'pilot') profile = 'pilot';
    else return { error: USAGE };
  }
  if (managerName === undefined || managerName.trim() === '') return { error: USAGE };
  return {
    command,
    managerName,
    ...(confirm === undefined ? {} : { confirm }),
    ...(profile === undefined ? {} : { profile }),
  };
}

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

/** A loopback host, as `URL.hostname` spells it. Only the host: whether a URL is the local stack is `isLocalTarget`. */
export function isLocalHost(hostname: string): boolean {
  return LOCAL_HOSTS.has(hostname);
}

/** The `[db] port` in `supabase/config.toml`: where the local stack listens (a test compares the two). */
export const LOCAL_STACK_PORT = 54322;

/**
 * True only for the local Supabase stack: a loopback host, the stack's port (an empty port is 5432) and a user name with
 * no '.' (the pooler's user form is `<role>.<project ref>`, and no local role has a dot). A tunnel or port-forward to
 * staging or production through 127.0.0.1 therefore counts as remote: it needs `--confirm` or `--profile pilot` and gets
 * TLS. `checkTarget`, `chooseSpec` and `connectOptions` all use this one function, so no URL is local for one and
 * remote for another. A tunnel to the direct host on port 54322 as `postgres` still cannot be told apart from the local
 * stack; the documents say tunnels are not supported.
 */
export function isLocalTarget(url: URL): boolean {
  if (!isLocalHost(url.hostname)) return false;
  if ((url.port === '' ? 5432 : Number(url.port)) !== LOCAL_STACK_PORT) return false;
  try {
    return !decodeURIComponent(url.username).includes('.');
  } catch {
    return false;
  }
}

/** A database other than the local stack needs the first 8 characters of the branch id (the importer's rule). */
export function checkTarget(url: string, branchId: string, confirm: string | undefined): 'ok' | 'CONFIRM_REQUIRED' {
  try {
    if (isLocalTarget(new URL(url))) return 'ok';
  } catch {
    return 'CONFIRM_REQUIRED';
  }
  return confirm === branchId.slice(0, 8) ? 'ok' : 'CONFIRM_REQUIRED';
}

/** The Supabase project ref of the staging database (docs/INFRASTRUCTURE.md). The ids are the same in every environment, so only this can tell staging apart. */
export const STAGING_PROJECT_REF = 'gjfthqplmcusedzpkcka';

/** Plain DNS labels: letters, digits and inner hyphens, separated by single dots. No '%', ',', '@', ':' or '/' can pass. */
const DNS_NAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/;

/**
 * True only for the two connection forms of the staging project: the direct host `db.<ref>.supabase.co`, or a host
 * ending in `.pooler.supabase.com` whose user is `postgres.<ref>`. The ref in a database name, a query string or a
 * look-alike host does not count: a false positive would let a later command overwrite production's real details.
 */
export function isStagingTarget(url: string): boolean {
  // postgres.js cuts the host out of the text itself (see `boundTarget`), so anything the WHATWG parser would strip or
  // reshape, such as a tab, a newline or a non-ASCII letter, is refused here instead of being read two ways.
  if ([...url].some((c) => c.charCodeAt(0) < 0x21 || c.charCodeAt(0) > 0x7e)) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
    // Only the postgres schemes, and only a URL the CLIs can read: a user or database that cannot be decoded is refused.
    if (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') return false;
    boundTarget(parsed);
  } catch {
    return false;
  }
  // postgres.js puts every query key that is not one of its own options into the startup message, where it overrides `user`
  // and `database`: only a single `sslmode` may follow the '?', and a fragment is refused.
  if (url.includes('#') || extraQueryKeys(parsed).length > 0 || parsed.searchParams.getAll('sslmode').length > 1) return false;
  // The text between '://' and the first '/', '?' or '#': one '@' at most and no comma, the two things postgres.js reads differently.
  const authority = url.slice(url.indexOf('://') + 3).split(/[?/#]/)[0] ?? '';
  if (authority.includes(',') || authority.split('@').length > 2) return false;
  const host = parsed.hostname.toLowerCase();
  if (!DNS_NAME.test(host)) return false;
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

const REFUSE_STAGING_PILOT = 'Refused: staging takes the made-up details (D448). Remove --profile pilot.';
const REFUSE_UNKNOWN_TARGET =
  'Refused: this database is not recognised as staging. Add --profile pilot to write the real pilot details, or correct SETUP_DATABASE_URL.';
const REFUSE_TUNNEL = `Refused: a loopback address other than the local stack (port ${LOCAL_STACK_PORT}) is a tunnel, and tunnels are not supported (D491). Use the database's own address.`;
// Neutral on purpose: the host can be staging's own pooler with another role, such as `app_operator.<ref>`.
const REFUSE_STAGING_USER =
  'Refused: the user names the staging project, but this is not the recognised staging address (D491). Correct SETUP_DATABASE_URL.';

/**
 * Which details `branch-setup` writes when no spec is passed (D448). The local stack gets the real pilot details, with or
 * without the flag. The staging project gets the made-up ones, and `--profile pilot` there is refused. Any other database
 * is refused unless `--profile pilot` says the real details are meant, so a staging database under a new project id or a
 * mistyped URL never receives them by default. Two kinds of URL are refused with or without the flag (D491), so no
 * refusal suggests a flag that is refused next: a loopback address that is not the local stack (a tunnel; the database
 * that takes the real details, production, is reached by its own address), and a staging role's user at an address that is not the recognised staging one.
 */
export function chooseSpec(url: string, profile: 'pilot' | undefined): { spec: SetupSpec } | { refusal: string } {
  let parsed: URL | null = null;
  try {
    parsed = new URL(url);
  } catch {
    // not a URL: treated as an unrecognised database
  }
  if (parsed !== null && isLocalTarget(parsed)) return { spec: LANDMARK };
  if (isStagingTarget(url)) return profile === 'pilot' ? { refusal: REFUSE_STAGING_PILOT } : { spec: STAGING };
  // Any tunnel: to a pooler (`<role>.<ref>`) or to a project's direct host on another port (plain `postgres`).
  if (parsed !== null && isLocalHost(parsed.hostname)) return { refusal: REFUSE_TUNNEL };
  // A role of the staging project (`<role>.<ref>`, the pooler's form) is staging on whatever host it reaches, staging's own
  // pooler with a role other than `postgres` included: it never takes the real details, and the made-up ones go only to the
  // recognised staging address.
  if (namesStagingUser(url)) return { refusal: REFUSE_STAGING_USER };
  return profile === 'pilot' ? { spec: LANDMARK } : { refusal: REFUSE_UNKNOWN_TARGET };
}

/** True when the URL's decoded user ends in `.<staging project ref>`; false for a URL or user that cannot be read. */
function namesStagingUser(url: string): boolean {
  try {
    return decodeURIComponent(new URL(url).username).toLowerCase().endsWith(`.${STAGING_PROJECT_REF}`);
  } catch {
    return false;
  }
}

/** The query keys of a database URL other than `sslmode` (see `isStagingTarget`: postgres.js would send them to the server). */
export function extraQueryKeys(url: URL): string[] {
  return [...url.searchParams.keys()].filter((k) => k !== 'sslmode');
}

export const QUERY_KEYS_REFUSAL = 'Refused: SETUP_DATABASE_URL may carry only sslmode after the "?".';

/**
 * Where a run connects, from the one WHATWG parse that `isStagingTarget` and `checkTarget` judged. postgres.js parses the
 * string again by itself (the host is the text after the first '@', percent-decoded, and a comma makes a host list), and
 * the two parses can disagree: `...@evil.example,@aws-1-eu-central-1.pooler.supabase.com` is the pooler to WHATWG and
 * `evil.example` first to postgres.js. Passing these values as explicit options makes them win over postgres.js's own parse,
 * so the target that is checked, printed and connected to is one.
 */
export function boundTarget(url: URL): { host: string; port: number; username: string; database: string } {
  return {
    host: url.hostname,
    port: url.port === '' ? 5432 : Number(url.port),
    username: decodeURIComponent(url.username),
    database: decodeURIComponent(url.pathname.slice(1)) || 'postgres',
  };
}

/**
 * The options the three CLIs pass to postgres.js with the URL: the bound target, one connection and a connect timeout.
 * A remote target (anything `isLocalTarget` refuses) always gets TLS, whatever the URL's `sslmode` says (an explicit option
 * wins over `?sslmode=`): the URL's `verify-full` or `verify-ca` becomes postgres.js's documented `verify-full` (certificate
 * and host name checked), so a stronger mode is never lowered, and any other value or none becomes `require` (encrypted,
 * certificate not checked). The local stack gets no `ssl` key.
 * `verify-full` connects only when Node trusts the server's CA (Supabase's is not in Node's store; `NODE_EXTRA_CA_CERTS`
 * naming its file adds it). Until launch item O30 builds that check, the env file keeps `sslmode=require`.
 */
export function connectOptions(url: URL) {
  const target = boundTarget(url);
  // Read in any case, so `VERIFY-FULL` is not lowered to `require`.
  const mode = url.searchParams.get('sslmode')?.toLowerCase();
  // Only the two values postgres.js documents: 'verify-ca' is mapped to 'verify-full', which checks at least as much.
  const ssl = mode === 'verify-full' || mode === 'verify-ca' ? ('verify-full' as const) : ('require' as const);
  return {
    ...target,
    max: 1,
    connect_timeout: 10,
    onnotice: () => {},
    ...(isLocalTarget(url) ? {} : { ssl }),
  };
}
