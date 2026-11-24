import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROLE } from '@omni/booking-domain';
import postgres from 'postgres';
import { Temporal } from 'temporal-polyfill';
import { LANDMARK } from '../../../../packages/branch-setup/src/spec.js';
import { createDb } from '../db/client.js';
import { supabaseObjectStore, type ObjectStore } from '../media/store.js';
import { seedBranchPictures, type PutObject } from './pictures.js';
import { buildRoster, LOCAL_PHONES, type RosterPhones } from './roster.js';
import { seedNotices } from './notices.js';
import { seedSecondBranch } from './second-branch.js';
import { planAppointments, planTours } from './schedule.js';
import {
  deactivateSeededInactive,
  seedAppointments,
  seedBranchLocation,
  seedPeopleAndAvailability,
  seedTours,
} from './write.js';

const OWNER_URL = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const WORKER_URL = 'postgresql://app_worker_authenticator:local-only-worker@127.0.0.1:54322/postgres';
// The local stack's Storage (the CLI's published local port). A constant, like the database URLs: never a cloud project.
const STORAGE_URL = 'http://127.0.0.1:54321';
const STORAGE_BUCKET = 'media';
const REPO_ROOT = resolve(fileURLToPath(import.meta.url), '../../../../..');
const USAGE =
  'Usage: npx -y pnpm@12.4.1 seed:local [-- --members <1-5000>] (default 120 members; it only ever targets the local stack)';

/** The seed's options: null for anything but nothing or `--members <whole number 1-5000>`. */
export function parseSeedArgs(argv: string[]): { memberCount?: number } | null {
  if (argv.length === 0) return {};
  if (argv.length !== 2 || argv[0] !== '--members' || !/^\d+$/.test(argv[1]!)) return null;
  const n = Number(argv[1]);
  return n >= 1 && n <= 5000 ? { memberCount: n } : null;
}
const NOT_RUNNING = 'The local stack is not running. Start it with: npx -y pnpm@12.4.1 db:start';
const NO_BRANCH = 'Run bash scripts/android-device.sh first (it creates the local Landmark branch).';

/** Whether the branch row exists. */
export async function landmarkExists(sql: postgres.Sql, branchId: string): Promise<boolean> {
  const rows = await sql`select 1 from app.branches where id = ${branchId}`;
  return rows.length > 0;
}

/** +972509700002 -> 050-970-0002. */
const phoneLabel = (e164: string): string => {
  const d = `0${e164.slice(4)}`;
  return `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`;
};

/**
 * The local stack's secret key, read at run time from `supabase status -o env` (as scripts/android-device.sh does); never
 * printed or stored. Null when the CLI fails or prints no SECRET_KEY line.
 */
async function readLocalSecretKey(): Promise<string | null> {
  return new Promise((done) => {
    // `npx` is a .cmd shim on Windows, which needs the shell, and the shell joins the arguments unquoted: so the
    // arguments are fixed words only, and the repo root (a path that may hold a space) goes in as the working directory.
    execFile(
      'npx',
      ['supabase', 'status', '-o', 'env'],
      { cwd: REPO_ROOT, timeout: 60_000, windowsHide: true, shell: process.platform === 'win32', maxBuffer: 1 << 20 },
      (err, stdout) => {
        if (err) return done(null);
        const line = stdout.split('\n').find((l) => l.startsWith('SECRET_KEY='));
        const key = line?.slice('SECRET_KEY='.length).replace(/["\r]/g, '').trim();
        done(key ? key : null);
      },
    );
  });
}

const errorCode = (e: unknown): string =>
  typeof e === 'object' && e !== null && 'code' in e ? String((e as { code: unknown }).code) : '';

const isConnectionFailure = (e: unknown): boolean =>
  ['ECONNREFUSED', 'CONNECT_TIMEOUT', 'ETIMEDOUT', 'ECONNRESET', 'EHOSTUNREACH'].includes(errorCode(e)) ||
  (e instanceof AggregateError && e.errors.some(isConnectionFailure));

/**
 * `pnpm seed:local`: fills the local Landmark branch with synthetic data. Local stack only: the database URLs are
 * constants. Returns 0 when done, 2 when refused and 1 on a database error. `deps` and `argv` are for tests.
 */
export async function localSeedMain(
  out: (line: string) => void,
  deps: {
    ownerUrl?: string;
    now?: Temporal.Instant;
    /** Tests only: the branch to seed (default the local Landmark branch) and the sign-in phones. */
    target?: { orgId: string; branchId: string };
    phones?: RosterPhones;
    /** The object store for the branch pictures; by default the local stack's, built from its key at run time. */
    store?: ObjectStore;
    putObject?: PutObject;
  } = {},
  argv: string[] = [],
): Promise<number> {
  const options = parseSeedArgs(argv);
  if (options === null) {
    out(USAGE);
    return 2;
  }
  const owner = postgres(deps.ownerUrl ?? OWNER_URL, { max: 2, connect_timeout: 3, onnotice: () => {} });
  const worker = createDb(WORKER_URL, { max: 4 });
  try {
    let exists: boolean;
    try {
      exists = await landmarkExists(owner, deps.target?.branchId ?? LANDMARK.branchId);
    } catch (e) {
      if (isConnectionFailure(e)) {
        out(NOT_RUNNING);
        return 2;
      }
      throw e;
    }
    if (!exists) {
      out(NO_BRANCH);
      return 2;
    }
    await owner.unsafe(`alter role app_worker_authenticator password 'local-only-worker'`);
    // One reading of the clock: the notices' days must be the same days as the roster's and the appointments'.
    const now = deps.now ?? Temporal.Now.instant();
    const today = now.toZonedDateTimeISO('Asia/Jerusalem').toPlainDate();
    const roster = buildRoster({ today, phones: deps.phones ?? LOCAL_PHONES, ...options });
    const plan = planAppointments(roster, today);
    const target = deps.target ?? { orgId: LANDMARK.orgId, branchId: LANDMARK.branchId };
    const report = await seedPeopleAndAvailability(owner, worker, target, roster, today);
    await seedSecondBranch(owner, target, deps.phones ?? LOCAL_PHONES);
    await seedAppointments(owner, target, roster, plan, report);
    await seedTours(owner, target, planTours(roster, today), report);
    await seedNotices(owner, target, roster, now, report);
    await seedBranchLocation(owner, target, roster, report);
    let store = deps.store ?? null;
    if (store === null) {
      const secretKey = await readLocalSecretKey();
      if (secretKey === null) {
        out('Branch pictures were skipped: the local stack key could not be read (is the stack running?).');
      } else {
        store = supabaseObjectStore({ url: STORAGE_URL, secretKey, bucket: STORAGE_BUCKET, timeoutMs: 15_000 });
      }
    }
    if (store !== null) {
      await seedBranchPictures(owner, target, roster, report, store, deps.putObject);
      if (report.skipped['branch_pictures_storage']) {
        out('Branch pictures were skipped: local Storage did not answer.');
        delete report.skipped['branch_pictures_storage'];
      }
    }
    const deactivated = await deactivateSeededInactive(owner, target, roster);

    out(`Seeded Landmark TLV as of ${today.toString()}.`);
    out('Created:');
    for (const [k, n] of Object.entries(report.created)) out(`  ${k}: ${n}`);
    out(`  members set inactive: ${deactivated}`);
    const skipped = Object.entries(report.skipped);
    out(skipped.length === 0 ? 'Skipped: nothing' : 'Skipped:');
    for (const [k, n] of skipped) out(`  ${k}: ${n}`);
    out('Sign-in (code 123456 when the API runs with VERIFY_MODE=dev):');
    const s = LOCAL_PHONES.signIn;
    const rows: [string, string][] = [
      [ROLE.trainer, s.trainer],
      [ROLE.consultant, s.consultant],
      [ROLE.receptionist, s.receptionist],
      ['member', s.member],
      [ROLE.vice_manager, s.viceManager],
      [ROLE.fitness_manager, s.fitnessManager],
      ['inactive member', s.inactiveMember],
    ];
    for (const [role, phone] of rows) out(`  ${role.padEnd(16)}${phoneLabel(phone)}`);
    out("050-970-0001 stays the device script's manager.");
    out(`Second branch (Landmark North): the manager is staff in both; ${phoneLabel(s.receptionist)} is a client there.`);
    return 0;
  } catch (e) {
    const code = errorCode(e);
    out(`Failed: ${code === '' ? '' : `${code} `}${e instanceof Error ? e.message : String(e)}`);
    return 1;
  } finally {
    await owner.end({ timeout: 5 });
    await worker.$client.end({ timeout: 5 });
  }
}

const fold = (p: string): string => (process.platform === 'win32' ? p.toLowerCase() : p);
// pnpm may pass the `--` of `pnpm seed:local -- --members 2000` through to the script: drop a leading one.
const seedArgv = (): string[] => {
  const a = process.argv.slice(2);
  return a[0] === '--' ? a.slice(1) : a;
};
const entry = process.argv[1];
if (entry !== undefined && fold(resolve(entry)) === fold(fileURLToPath(import.meta.url))) {
  process.exitCode = await localSeedMain((line) => process.stdout.write(`${line}\n`), {}, seedArgv());
}
