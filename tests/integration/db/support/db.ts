import postgres from 'postgres';
import { expect } from 'vitest';
import type { Actor } from './fixtures.js';

export const DATABASE_URL =
  process.env['DATABASE_URL'] ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

const options = { onnotice: () => {} } as const;

/** Shared pool for ordinary test statements (runs as the owner role). */
export const owner: postgres.Sql = postgres(DATABASE_URL, { ...options, max: 10 });

/** A fresh single connection, for concurrency tests. The caller ends it. */
export function connect(): postgres.Sql {
  return postgres(DATABASE_URL, { ...options, max: 1 });
}

/** Connection URL for a login role (local-only passwords are set by global-setup). */
export function roleUrl(user: string, password: string): string {
  const u = new URL(DATABASE_URL);
  u.username = user;
  u.password = password;
  return u.toString();
}

let operatorPool: postgres.Sql | undefined;
/** Pool for the import operator login (`app_operator`); created on first use. */
function operator(): postgres.Sql {
  operatorPool ??= postgres(roleUrl('app_operator', 'local-only-operator'), { ...options, max: 4 });
  return operatorPool;
}

let workerPool: postgres.Sql | undefined;

/**
 * Runs `fn` in a transaction as `app_worker`, connected through `app_worker_authenticator` like the real
 * worker. There are no tenant GUCs: the worker serves every branch.
 */
export async function withWorker<T>(fn: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
  workerPool ??= postgres(roleUrl('app_worker_authenticator', 'local-only-worker'), { ...options, max: 4 });
  return (await workerPool.begin(async (tx) => {
    await tx`SET LOCAL ROLE app_worker`;
    return fn(tx);
  })) as T;
}

/** There is no default actor: a missing one is a type error, so no test silently gets branch-wide access. */
export type ApiContext = { orgId: string; branchId: string; actor: Actor };

/** Sets the transaction-local actor context GUCs (the caller has already switched to `app_api`). */
export async function applyApiContext(tx: postgres.TransactionSql, ctx: ApiContext): Promise<void> {
  await tx`select set_config('app.org_id', ${ctx.orgId}, true)`;
  await tx`select set_config('app.branch_id', ${ctx.branchId}, true)`;
  await tx`select set_config('app.account_id', ${ctx.actor.accountId}, true)`;
  await tx`select set_config('app.session_id', ${ctx.actor.sessionId}, true)`;
  await tx`select set_config('app.acting_role', ${ctx.actor.role}, true)`;
  await tx`select set_config('app.operator_id', ${ctx.actor.operatorId ?? ''}, true)`;
}

/**
 * Runs `fn` in a transaction as `app_api` with the actor's transaction-local context. Operator actors
 * connect as `app_operator` (the policies check `session_user`); everyone else uses the owner pool.
 */
export async function asApi<T>(
  ctx: ApiContext,
  fn: (tx: postgres.TransactionSql) => Promise<T>,
): Promise<T> {
  const pool = ctx.actor.role === 'operator' ? operator() : owner;
  return (await pool.begin(async (tx) => {
    await tx`SET LOCAL ROLE app_api`;
    await applyApiContext(tx, ctx);
    return fn(tx);
  })) as T;
}

/**
 * Runs `fn` in a transaction on the `app_operator` login itself, with no `SET ROLE`: what the operator's own tooling
 * does when it calls the operator functions, which are granted to `app_operator` only. Sets the operator context.
 */
export async function asOperatorLogin<T>(
  ctx: { orgId: string; branchId: string; operatorId: string },
  fn: (tx: postgres.TransactionSql) => Promise<T>,
): Promise<T> {
  return (await operator().begin(async (tx) => {
    await tx`select set_config('app.org_id', ${ctx.orgId}, true)`;
    await tx`select set_config('app.branch_id', ${ctx.branchId}, true)`;
    await tx`select set_config('app.acting_role', 'operator', true)`;
    await tx`select set_config('app.operator_id', ${ctx.operatorId}, true)`;
    return fn(tx);
  })) as T;
}

/** Like `asApi` but sets only the role, with no actor context. */
export async function asApiRaw<T>(fn: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
  return (await owner.begin(async (tx) => {
    await tx`SET LOCAL ROLE app_api`;
    return fn(tx);
  })) as T;
}

/**
 * Asserts the promise rejects with the given SQLSTATE and, when given, the named constraint.
 * Always pass `constraint` for generic codes (23503, 23505, 23514, 23P01) so that a different
 * constraint failing cannot make a test pass for the wrong reason.
 */
export async function expectSqlState(
  p: Promise<unknown>,
  state: string,
  constraint?: string,
): Promise<void> {
  await expect(p).rejects.toMatchObject(
    constraint === undefined ? { code: state } : { code: state, constraint_name: constraint },
  );
}

/** Asserts a business-rule trigger error: SQLSTATE P0001 with exactly this message. */
export async function expectRule(p: Promise<unknown>, message: string): Promise<void> {
  await expect(p).rejects.toMatchObject({ code: 'P0001', message });
}
