import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { sql } from 'drizzle-orm';
import postgres from 'postgres';
import type { StaffRole } from '@omni/booking-domain';

export type Db = PostgresJsDatabase & { $client: postgres.Sql };
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** The roles a request can act as. `operator` is not an API role: it belongs to the `app_operator` login. */
export type ActingRole = 'account' | 'member' | StaffRole;

export interface ActorContext {
  accountId: string;
  sessionId: string;
  role: ActingRole;
  orgId?: string;
  branchId?: string;
  /** The viewer's saved language: person names are read in it (`app.shown_name`, L16). Hebrew when absent. */
  viewerLang?: ViewerLang;
}

export type ViewerLang = 'he' | 'en';

/** `prepare: false` is required for the Supavisor transaction pooler. */
export function createDb(url: string, opts: { max?: number; onQuery?: () => void } = {}): Db {
  const { onQuery } = opts;
  return drizzle({
    client: postgres(url, {
      prepare: false,
      max: opts.max ?? 10,
      ...(onQuery === undefined ? {} : { debug: () => onQuery() }),
    }),
  });
}

/**
 * Runs `fn` in one transaction as `app_api` with the verified actor context. Every setting is
 * transaction-local (`set local role`, `set_config(..., true)`), so nothing outlives the commit or
 * rollback on a pooled connection. Values are bound parameters, never interpolated.
 */
export async function withActor<T>(db: Db, ctx: ActorContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
  // The type already excludes it; this guards a cast or an unchecked caller before any SQL is sent.
  if ((ctx.role as string) === 'operator') {
    throw new Error('withActor: the operator role is not an API role');
  }
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role app_api`);
    await tx.execute(sql`
      select set_config('app.account_id', ${ctx.accountId}, true),
             set_config('app.session_id', ${ctx.sessionId}, true),
             set_config('app.acting_role', ${ctx.role}, true),
             set_config('app.org_id', ${ctx.orgId ?? ''}, true),
             set_config('app.branch_id', ${ctx.branchId ?? ''}, true),
             set_config('app.viewer_lang', ${ctx.viewerLang ?? 'he'}, true)`);
    return fn(tx);
  });
}

/**
 * First-sight bootstrap only: sets the role and `app.account_id`, and the viewer language when the caller passes one
 * (transaction-local like the rest).
 */
export async function withAccount<T>(db: Db, accountId: string, fn: (tx: Tx) => Promise<T>, viewerLang?: ViewerLang): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role app_api`);
    await tx.execute(sql`select set_config('app.account_id', ${accountId}, true)`);
    if (viewerLang !== undefined) await tx.execute(sql`select set_config('app.viewer_lang', ${viewerLang}, true)`);
    return fn(tx);
  });
}

/**
 * The signed-out read: one read-only transaction as `app_api` with no `app.*` settings at all. Row security stays closed
 * for the empty context, so the only way to data is a SECURITY DEFINER function that returns public fields (plan 16, D208).
 */
export async function withPublic<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set transaction read only`);
    await tx.execute(sql`set local role app_api`);
    return fn(tx);
  });
}

/**
 * The signed-out write: like `withPublic` but writable, still with no `app.*` settings. Row security stays closed for the
 * empty context, so the only way to data is a SECURITY DEFINER function that proves its own caller (the desktop device
 * functions take a device-token digest, plan 23).
 */
export async function withPublicWrite<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role app_api`);
    return fn(tx);
  });
}
