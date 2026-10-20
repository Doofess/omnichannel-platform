import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { ExpoPushTransport, type PushTransport } from '../notify/expo.js';
import { parsePushTokenKey } from '../notify/token-crypto.js';
import { createWorkerDb, dbWorkerClock, workerDatabaseUrl, type WorkerClock, type WorkerDb } from './db.js';
import { processOutbox } from './outbox.js';
import { checkReceipts, dispatchPush, type DispatchResult } from './push.js';
import { emitDueReminders, type EmitResult } from './reminders.js';

// Plan 4, Task 8: the worker runner. One pass runs the four steps in order; a failing step is logged by error code only
// (never tokens, message text or the error message) and does not stop the later steps or the loop.

export const PASS_INTERVAL_MS = 15_000;

export type StepName = 'reminders' | 'outbox' | 'push' | 'receipts';

export type Steps = {
  emitDueReminders: typeof emitDueReminders;
  processOutbox: typeof processOutbox;
  dispatchPush: typeof dispatchPush;
  checkReceipts: typeof checkReceipts;
};

export type RunDeps = {
  db: WorkerDb;
  clock: WorkerClock;
  transport: PushTransport;
  tokenKey: Buffer;
  /** Names the pass (and is the push lease owner); a fresh uuid per pass when absent. */
  runId?: string | undefined;
  branchId?: string | undefined;
  /** Replaces the step functions (fault injection in tests). */
  steps?: Partial<Steps> | undefined;
};

export type RunResult = {
  reminders: EmitResult | null;
  outbox: { processed: number; failed: number } | null;
  push: DispatchResult | null;
  receipts: { checked: number; invalid: number } | null;
  /** Error code per failed step. */
  errors: Partial<Record<StepName, string>>;
};

function errorCode(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^[A-Za-z0-9_.-]{1,64}$/.test(code) ? code : 'STEP_ERROR';
}

export async function runOnce(deps: RunDeps): Promise<RunResult> {
  const runId = deps.runId ?? randomUUID();
  const steps: Steps = { emitDueReminders, processOutbox, dispatchPush, checkReceipts, ...deps.steps };
  const scope = { branchId: deps.branchId };
  const result: RunResult = { reminders: null, outbox: null, push: null, receipts: null, errors: {} };

  const step = async <T>(name: StepName, fn: () => Promise<T>): Promise<T | null> => {
    try {
      return await fn();
    } catch (err) {
      result.errors[name] = errorCode(err);
      return null;
    }
  };

  result.reminders = await step('reminders', () => steps.emitDueReminders(deps.db, deps.clock, runId, 50, scope));
  result.outbox = await step('outbox', () => steps.processOutbox(deps.db, deps.clock, runId, 50, scope));
  result.push = await step('push', () => steps.dispatchPush(deps.db, deps.transport, deps.clock, runId, deps.tokenKey, scope));
  result.receipts = await step('receipts', () => steps.checkReceipts(deps.db, deps.transport, deps.clock, scope));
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
  const transport = new ExpoPushTransport(fetch, accessToken === '' ? undefined : accessToken);
  const db = createWorkerDb(url);

  const stop = new AbortController();
  const onSignal = (): void => stop.abort();
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);

  console.log('worker started');
  try {
    while (!stop.signal.aborted) {
      const pass = await runOnce({ db, clock: dbWorkerClock, transport, tokenKey });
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
