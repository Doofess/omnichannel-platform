import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { supabaseObjectStore, type ObjectStore } from '../media/store.js';
import { ExpoPushTransport, type PushTransport } from '../notify/expo.js';
import { FcmPushTransport, parseFcmEnv } from '../notify/fcm.js';
import { RoutingPushTransport } from '../notify/router.js';
import { parsePushTokenKey } from '../notify/token-crypto.js';
import { createWorkerDb, dbWorkerClock, workerDatabaseUrl, type WorkerClock, type WorkerDb } from './db.js';
import { materializePeriods, publishDuePeriods, type MaterializeResult, type PublishResult } from './periods.js';
import { processOutbox } from './outbox.js';
import { checkReceipts, dispatchPush, type DispatchResult } from './push.js';
import { cleanMedia } from './media.js';
import { emitDueReminders, type EmitResult } from './reminders.js';
import { bookStandingOccurrences, queueStandingHoursNotices } from './standing.js';
import { runSweeps, type SweepCounts } from './sweeps.js';

// Plan 4, Task 8: the worker runner. One pass runs the steps (periods, standing, standingHours, reminders, outbox, push, receipts, media, sweeps) in order; a failing step is logged by error code only
// (never tokens, message text or the error message) and does not stop the later steps or the loop.

export const PASS_INTERVAL_MS = 15_000;

export type StepName = 'periods' | 'standing' | 'standingHours' | 'reminders' | 'outbox' | 'push' | 'receipts' | 'media' | 'sweeps';

export type Steps = {
  materializePeriods: typeof materializePeriods;
  publishDuePeriods: typeof publishDuePeriods;
  bookStandingOccurrences: typeof bookStandingOccurrences;
  queueStandingHoursNotices: typeof queueStandingHoursNotices;
  emitDueReminders: typeof emitDueReminders;
  processOutbox: typeof processOutbox;
  dispatchPush: typeof dispatchPush;
  checkReceipts: typeof checkReceipts;
  cleanMedia: typeof cleanMedia;
  runSweeps: typeof runSweeps;
};

export type RunDeps = {
  db: WorkerDb;
  clock: WorkerClock;
  transport: PushTransport;
  tokenKey: Buffer;
  /** Private object storage for the media cleanup step; without one that step is skipped. */
  store?: ObjectStore | undefined;
  /** Names the pass (and is the push lease owner); a fresh uuid per pass when absent. */
  runId?: string | undefined;
  branchId?: string | undefined;
  /** Replaces the step functions (fault injection in tests). */
  steps?: Partial<Steps> | undefined;
};

export type RunResult = {
  /** `materialized.errors` are notes of a normal outcome; `materialized.failures` and `published.failed` are step failures. */
  periods: { materialized: MaterializeResult | null; published: PublishResult | null } | null;
  /** Occurrences booked and skipped (a skip is a normal outcome); `failed` threw, were logged by code and retry next pass (a step error). */
  standing: { booked: number; skipped: number; failed: number } | null;
  /** New out-of-hours notices queued for booked standing occurrences. */
  standingHours: number | null;
  reminders: EmitResult | null;
  outbox: { processed: number; failed: number } | null;
  push: DispatchResult | null;
  receipts: { checked: number; invalid: number } | null;
  /** Files removed from storage (retired, or never attached within 24 hours). */
  media: { removed: number } | null;
  /** Housekeeping rows removed (public limit events older than a day). */
  sweeps: SweepCounts | null;
  /** Error code per failed step. */
  errors: Partial<Record<StepName, string>>;
};

function errorCode(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^[A-Za-z0-9_.-]{1,64}$/.test(code) ? code : 'STEP_ERROR';
}

export async function runOnce(deps: RunDeps): Promise<RunResult> {
  const runId = deps.runId ?? randomUUID();
  const steps: Steps = { materializePeriods, publishDuePeriods, bookStandingOccurrences, queueStandingHoursNotices, emitDueReminders, processOutbox, dispatchPush, checkReceipts, cleanMedia, runSweeps, ...deps.steps };
  const scope = { branchId: deps.branchId };
  const result: RunResult = { periods: null, standing: null, standingHours: null, reminders: null, outbox: null, push: null, receipts: null, media: null, sweeps: null, errors: {} };

  const step = async <T>(name: StepName, fn: () => Promise<T>): Promise<T | null> => {
    try {
      return await fn();
    } catch (err) {
      result.errors[name] = errorCode(err);
      return null;
    }
  };

  // Materialize and publish fail independently: a materialize failure still lets due periods publish.
  {
    let code: string | undefined;
    let materialized: MaterializeResult | null = null;
    let published: PublishResult | null = null;
    try {
      materialized = await steps.materializePeriods(deps.db, deps.clock, scope);
    } catch (err) {
      code = errorCode(err);
    }
    try {
      published = await steps.publishDuePeriods(deps.db, deps.clock, runId, 50, scope);
    } catch (err) {
      code ??= errorCode(err);
    }
    result.periods = { materialized, published };
    // A branch whose materialization threw, or a publication that failed, is a periods step error: the operator must see it.
    // (`errors` are notes, not step errors.) Each failed period is logged by id and code where it happens.
    if (materialized !== null && materialized.failures.length > 0) code ??= materialized.failures[0];
    if (published !== null && published.failed > 0) code ??= 'PUBLICATION_FAILED';
    if (code !== undefined) result.errors.periods = code;
  }
  result.standing = await step('standing', () => steps.bookStandingOccurrences(deps.db, deps.clock, scope));
  // an occurrence that threw is logged where it happened; the operator must still see that the pass did not finish cleanly
  if (result.standing !== null && result.standing.failed > 0) result.errors.standing = 'OCCURRENCE_FAILED';
  result.standingHours = await step('standingHours', () => steps.queueStandingHoursNotices(deps.db));
  result.reminders = await step('reminders', () => steps.emitDueReminders(deps.db, deps.clock, runId, 50, scope));
  result.outbox = await step('outbox', () => steps.processOutbox(deps.db, deps.clock, runId, 50, scope));
  result.push = await step('push', () => steps.dispatchPush(deps.db, deps.transport, deps.clock, runId, deps.tokenKey, scope));
  result.receipts = await step('receipts', () => steps.checkReceipts(deps.db, deps.transport, deps.clock, scope));
  const store = deps.store;
  if (store !== undefined) result.media = await step('media', () => steps.cleanMedia(deps.db, store, deps.clock));
  result.sweeps = await step('sweeps', () => steps.runSweeps(deps.db));
  return result;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done(): void {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done);
  });
}

/** `--once` runs a single pass and exits (for a scheduled host); anything else is rejected. */
export function parseArgs(argv: readonly string[]): { once: boolean } {
  const args = argv.filter((a) => a !== '--');
  for (const a of args) if (a !== '--once') throw Object.assign(new Error('unknown argument'), { code: 'BAD_ARGUMENT' });
  return { once: args.includes('--once') };
}

export async function main(
  source: Record<string, string | undefined> = process.env,
  argv: readonly string[] = process.argv.slice(2),
): Promise<void> {
  const { once } = parseArgs(argv);
  const url = workerDatabaseUrl(source);
  const tokenKey = parsePushTokenKey(source['PUSH_TOKEN_KEY'] ?? '');
  const accessToken = source['EXPO_ACCESS_TOKEN'];
  const fcm = parseFcmEnv(source);
  const transport = new RoutingPushTransport({
    expo: new ExpoPushTransport(fetch, accessToken === '' ? undefined : accessToken),
    ...(fcm !== null && { fcm: new FcmPushTransport(fetch, fcm) }),
  });
  if (fcm === null) console.warn('worker push: FCM_PROJECT_ID and FCM_SERVICE_ACCOUNT_JSON_B64 not set, Android (fcm) pushes fail with transport_unconfigured');
  const db = createWorkerDb(url);
  // The cleanup step needs the Storage key. A worker host without it runs every other step and says so once.
  const storageUrl = source['SUPABASE_URL'];
  const storageKey = source['STORAGE_SECRET_KEY'];
  const store =
    source['STORAGE_MODE'] !== 'disabled' &&
    storageUrl !== undefined &&
    storageUrl !== '' &&
    storageKey !== undefined &&
    storageKey !== ''
      ? supabaseObjectStore({ url: storageUrl, secretKey: storageKey, bucket: 'media', timeoutMs: 10_000 })
      : undefined;
  if (store === undefined) console.warn('worker media: STORAGE_MODE disabled or SUPABASE_URL or STORAGE_SECRET_KEY not set, media cleanup is skipped');

  const stop = new AbortController();
  const onSignal = (): void => stop.abort();
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);

  console.log('worker started');
  try {
    while (!stop.signal.aborted) {
      const pass = await runOnce({ db, clock: dbWorkerClock, transport, tokenKey, store });
      const periods = pass.periods;
      if (periods !== null) {
        const m = periods.materialized;
        const p = periods.published;
        console.log(
          `worker periods: materialized ${m?.periods ?? 0} periods ${m?.jobs ?? 0} jobs, published ${p?.published ?? 0} failed ${p?.failed ?? 0}` +
            (m !== null && m.errors.length > 0 ? `, notes ${m.errors.join(',')}` : ''),
        );
      }
      if (pass.standing !== null && (pass.standing.booked > 0 || pass.standing.skipped > 0)) {
        console.log(`worker standing: booked ${pass.standing.booked} skipped ${pass.standing.skipped}`);
      }
      if (pass.media !== null && pass.media.removed > 0) console.log(`worker media: removed ${pass.media.removed}`);
      if (pass.sweeps !== null && pass.sweeps.limitEvents > 0) console.log(`worker sweeps: removed ${pass.sweeps.limitEvents} limit events`);
      for (const [name, code] of Object.entries(pass.errors)) console.error(`worker step failed: ${name} ${code}`);
      if (once) break;
      await sleep(PASS_INTERVAL_MS, stop.signal);
    }
  } finally {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    await db.$client.end({ timeout: 5 });
    console.log('worker stopped');
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err: unknown) => {
    console.error(`worker failed: ${errorCode(err)}`);
    process.exitCode = 1;
  });
}
