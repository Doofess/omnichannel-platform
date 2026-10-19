import postgres from 'postgres';
import { expect } from 'vitest';

export const DATABASE_URL =
  process.env['DATABASE_URL'] ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

const options = { onnotice: () => {} } as const;

/** Shared pool for ordinary test statements (runs as the owner role). */
export const owner: postgres.Sql = postgres(DATABASE_URL, { ...options, max: 10 });

/** A fresh single connection, for concurrency tests. The caller ends it. */
export function connect(): postgres.Sql {
  return postgres(DATABASE_URL, { ...options, max: 1 });
}

export type ApiContext = { orgId: string; branchId: string; accountId?: string };

/** Runs `fn` in a transaction as `app_api` with transaction-local actor context. */
export async function asApi<T>(
  ctx: ApiContext,
  fn: (tx: postgres.TransactionSql) => Promise<T>,
): Promise<T> {
  return (await owner.begin(async (tx) => {
    await tx`SET LOCAL ROLE app_api`;
    await tx`select set_config('app.org_id', ${ctx.orgId}, true)`;
    await tx`select set_config('app.branch_id', ${ctx.branchId}, true)`;
    await tx`select set_config('app.account_id', ${ctx.accountId ?? ''}, true)`;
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
