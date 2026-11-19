import { AsyncLocalStorage } from 'node:async_hooks';
import type { MiddlewareHandler } from 'hono';
import type { AppEnv } from '../app.js';

// L28: opt-in request timing (API_TIMING=1). Phase names and counts only: never tokens, codes, phones, names or the query string.

export type Phase = { name: string; ms: number };
type Store = { phases: Phase[]; statements: number };

const als = new AsyncLocalStorage<Store>();

const round = (n: number): number => Math.round(n * 10) / 10;

export function serverTimingHeader(phases: readonly Phase[], statements: number, totalMs: number): string {
  return [...phases.map((p) => `${p.name};dur=${round(p.ms)}`), `stmts;desc="${statements}"`, `total;dur=${round(totalMs)}`].join(', ');
}

/** Records a phase on the active request; a plain call when no request is timed. */
export async function timed<T>(name: string, fn: () => Promise<T>): Promise<T> {
  const store = als.getStore();
  if (store === undefined) return fn();
  const start = performance.now();
  try {
    return await fn();
  } finally {
    store.phases.push({ name, ms: performance.now() - start });
  }
}

/** The postgres-js `debug` callback: +1 on the active request's store. */
export function countStatement(): void {
  const store = als.getStore();
  if (store !== undefined) store.statements += 1;
}

export function timingMiddleware(enabled: boolean): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (!enabled) return next();
    const store: Store = { phases: [], statements: 0 };
    const start = performance.now();
    await als.run(store, next);
    const total = performance.now() - start;
    // Only a request that passed authentication sees its timing: on a public route the statement count and the phase
    // times could tell a registered phone from an unknown one (D181). Every request still gets the server-side log line.
    if (c.get('actor') !== undefined) c.header('Server-Timing', serverTimingHeader(store.phases, store.statements, total));
    const phases: Record<string, number> = {};
    for (const p of store.phases) phases[p.name] = round((phases[p.name] ?? 0) + p.ms);
    console.log(
      JSON.stringify({
        t: 'timing',
        rid: c.get('requestId') ?? null,
        route: c.req.routePath,
        status: c.res.status,
        ms: round(total),
        stmts: store.statements,
        phases,
      }),
    );
  };
}
