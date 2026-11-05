import postgres from 'postgres';
import { ImportCliError } from './output.js';

/**
 * What a transaction acts as. `orgId` and `branchId` are null only for the lookup that finds them; `importBatchId` is
 * set only while an apply runs.
 */
export interface OperatorContext {
  orgId: string | null;
  branchId: string | null;
  operatorId: string;
  importBatchId: string | null;
}

/**
 * One connection as the import operator. `application_name` lets a test see the apply waiting (plan item 23).
 * Notices stay out of the output: they can carry values.
 */
export function openOperator(url: string): postgres.Sql {
  return postgres(url, {
    max: 1,
    connection: { application_name: 'omni-import' },
    onnotice: () => {},
  });
}

/** The scoped credential is the security boundary: any other login is refused before anything is read or written. */
export async function assertOperatorLogin(sql: postgres.Sql): Promise<void> {
  const [row] = await sql<{ session_user: string }[]>`select session_user`;
  if (row?.session_user !== 'app_operator') throw new ImportCliError('WRONG_LOGIN');
}

/**
 * Runs `fn` in one transaction as `app_api` with the operator context, like `asApi` in the database tests. The settings
 * are transaction-local; a null value is set as '' (the policies read '' as unset).
 */
export async function withOperator<T>(
  sql: postgres.Sql,
  ctx: OperatorContext,
  fn: (tx: postgres.TransactionSql) => Promise<T>,
): Promise<T> {
  return (await sql.begin(async (tx) => {
    await tx`SET LOCAL ROLE app_api`;
    await tx`select set_config('app.org_id', ${ctx.orgId ?? ''}, true)`;
    await tx`select set_config('app.branch_id', ${ctx.branchId ?? ''}, true)`;
    await tx`select set_config('app.acting_role', 'operator', true)`;
    await tx`select set_config('app.operator_id', ${ctx.operatorId}, true)`;
    await tx`select set_config('app.import_batch_id', ${ctx.importBatchId ?? ''}, true)`;
    return fn(tx);
  })) as T;
}

/** The branch's organization and time zone, read through the definer function (RLS hides `branches` from the operator). */
export async function branchOf(
  sql: postgres.Sql,
  operatorId: string,
  branchId: string,
): Promise<{ orgId: string; timezone: string }> {
  const rows = await withOperator(
    sql,
    { orgId: null, branchId: null, operatorId, importBatchId: null },
    (tx) => tx<{ organization_id: string; timezone: string }[]>`select organization_id, timezone from app.import_branch(${branchId})`,
  );
  const row = rows[0];
  if (row === undefined) throw new ImportCliError('NOT_FOUND');
  return { orgId: row.organization_id, timezone: row.timezone };
}
