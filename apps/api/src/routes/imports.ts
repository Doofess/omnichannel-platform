import { IMPORT_ISSUE_CODES, IMPORT_ISSUE_FIELDS, ImportApprovalBody, ImportBatchListQuery } from '@omni/api-contract';
import { DomainError } from '@omni/booking-domain';
import { sql, type SQL } from 'drizzle-orm';
import { Hono } from 'hono';
import type { AppDeps, AppEnv } from '../app.js';
import { withActor, type Tx } from '../db/client.js';
import { idParam, jsonObject, parseBody, parseQuery } from '../http/body.js';
import { mapPgError, VersionConflictError } from '../http/problem.js';
import { ok } from '../http/respond.js';
import { runIdempotent } from '../ops/idempotency.js';
import { requirePermission } from '../auth/permissions.js';

const ISSUES_SAMPLE_LIMIT = 50;

interface BatchRow extends Record<string, unknown> {
  id: string;
  state: string;
  validated_digest: string | null;
  row_count: number;
  valid_count: number;
  error_count: number;
  approved_digest: string | null;
  approved_at: string | null;
  approved_by_staff_id: string | null;
  version: number;
}

/** drizzle hands jsonb back as text on some drivers and parsed on others. */
function asJson(value: unknown): unknown {
  return typeof value === 'string' ? (JSON.parse(value) as unknown) : value;
}

// An issue names the problem (`code`) and the field it is about, never the offending value. The stored JSON
// may carry more (values, messages), and a free-text or identifier-shaped value could sit in either key, so
// only the importer's own vocabulary passes (`@omni/api-contract` imports.ts, shared with the member importer)
// and everything else is dropped to `unknown`.
export const ISSUE_FIELDS: ReadonlySet<string> = new Set(IMPORT_ISSUE_FIELDS);
export const ISSUE_CODES: ReadonlySet<string> = new Set(IMPORT_ISSUE_CODES);

function issueNames(value: unknown): { field: string; code: string }[] {
  const list = asJson(value);
  if (!Array.isArray(list)) return [];
  return list.map((issue) => {
    const o = typeof issue === 'object' && issue !== null ? (issue as Record<string, unknown>) : {};
    const pick = (v: unknown, allowed: ReadonlySet<string>): string =>
      typeof v === 'string' && allowed.has(v) ? v : 'unknown';
    return { field: pick(o['field'], ISSUE_FIELDS), code: pick(o['code'], ISSUE_CODES) };
  });
}

/**
 * The batches as the manager reviews them: state, digests, counts and a sample of issues. Never a phone number, a
 * name or the organization; rows are named by their row number only. Reads through RLS, so a batch outside the
 * acting branch is simply absent. `where` is a fixed fragment built here, never request input.
 */
async function loadBatches(tx: Tx, where: SQL, limit: number): Promise<Record<string, unknown>[]> {
  const batches = await tx.execute<BatchRow>(sql`
    select id, state, encode(validated_digest, 'hex') as validated_digest,
           row_count, valid_count, error_count,
           encode(approved_digest, 'hex') as approved_digest,
           to_char(approved_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as approved_at,
           approved_by_staff_id, version::int as version
    from app.import_batches where ${where}
    order by created_at desc, id limit ${limit}`);
  const out: Record<string, unknown>[] = [];
  for (const b of batches) {
    const issues = await tx.execute<{ row_number: number; issues: unknown }>(sql`
      select row_number, issues from app.import_rows
      where batch_id = ${b.id}::uuid and jsonb_array_length(issues) > 0
      order by row_number limit ${ISSUES_SAMPLE_LIMIT}`);
    const data: Record<string, unknown> = {
      id: b.id,
      state: b.state,
      validated_digest: b.validated_digest,
      row_counts: {
        valid: b.valid_count,
        error: b.error_count,
        pending: b.row_count - b.valid_count - b.error_count,
      },
      issues_sample: issues.map((r) => ({ row_number: r.row_number, issues: issueNames(r.issues) })),
    };
    if (b.approved_digest !== null) data['approved_digest'] = b.approved_digest;
    if (b.approved_at !== null) data['approved_at'] = b.approved_at;
    if (b.approved_by_staff_id !== null) data['approved_by_staff_id'] = b.approved_by_staff_id;
    data['version'] = b.version;
    out.push(data);
  }
  return out;
}

const loadBatch = async (tx: Tx, id: string): Promise<Record<string, unknown> | null> =>
  (await loadBatches(tx, sql`id = ${id}::uuid`, 1))[0] ?? null;

const LIST_LIMIT = 20;

/**
 * Manager review and approval of an import validation report (Q19, D140). Mounted at /api/v1 behind the auth and
 * acting-role middleware, so the acting role has a live grant and a verified staff phone. Applying the import stays an operator
 * command. The batch is looked up through RLS inside the acting branch: another branch's batch is NOT_FOUND.
 */
export function importRoutes(deps: Pick<AppDeps, 'db'>): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  const base = '/branches/:branch_id/import-batches/:id';

  routes.get('/branches/:branch_id/import-batches', async (c) => {
    const actor = c.get('actor');
    requirePermission(actor.role, 'import.approve');
    parseQuery(c.req.query(), ImportBatchListQuery); // only `state=validated` exists
    const batches = await withActor(deps.db, actor, (tx) =>
      loadBatches(tx, sql`state = 'validated'`, LIST_LIMIT),
    );
    return ok(c, { batches });
  });

  routes.get(base, async (c) => {
    const id = idParam(c);
    const actor = c.get('actor');
    requirePermission(actor.role, 'import.approve');
    const data = await withActor(deps.db, actor, (tx) => loadBatch(tx, id));
    if (data === null) throw new DomainError('NOT_FOUND');
    return ok(c, data);
  });

  routes.post(`${base}/approval`, async (c) => {
    const id = idParam(c);
    const body = parseBody(await jsonObject(c), ImportApprovalBody);
    const digest = body.approved_digest.toLowerCase();
    requirePermission(c.get('actor').role, 'import.approve');

    // The batch id is part of the hashed request, so a key reused for another batch is IDEMPOTENCY_CONFLICT.
    return runIdempotent(
      c,
      'import.approval',
      { batch_id: id, approved_digest: digest, expected_version: body.expected_version },
      async (tx) => {
        try {
          // The row policy would show a read-only manager nothing; say why instead.
          const granted = await tx.execute<{ ok: boolean | null }>(sql`select app.actor_can('import.approve') as ok`);
          if (granted[0]?.ok !== true) throw new DomainError('STAFF_GRANT_REQUIRED');
          const locked = await tx.execute<{ version: number; validated: boolean }>(sql`
            select version::int as version, validated_digest is not null as validated
            from app.import_batches where id = ${id}::uuid for update`);
          const row = locked[0];
          if (row === undefined) throw new DomainError('NOT_FOUND');
          if (row.version !== body.expected_version) throw new VersionConflictError(row.version);
          if (!row.validated) throw new DomainError('IMPORT_NOT_VALIDATED');
          // The existing freeze guard refuses a digest other than the validated one (IMPORT_APPROVAL_REQUIRED);
          // the approval trigger checks the grant, the self-only rule and writes the audit row.
          await tx.execute(sql`
            update app.import_batches
            set approved_digest = decode(${digest}, 'hex'), approved_by_staff_id = app.actor_staff_id(),
                approved_at = now()
            where id = ${id}::uuid`);
          const data = await loadBatch(tx, id);
          if (data === null) throw new DomainError('TEMPORARILY_UNAVAILABLE');
          return { status: 200, data };
        } catch (err) {
          throw err instanceof DomainError ? err : mapPgError(err);
        }
      },
    );
  });

  return routes;
}
