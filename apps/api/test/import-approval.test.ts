import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  managerActor,
  seedBranch,
  seedImportBatch,
  seedImportRow,
  randomPhone,
  seedStaffActor,
  type Actor,
  type Branch,
} from '../../../tests/integration/db/support/fixtures.js';
import { testApp, tokenFor } from './support/harness.js';

const { app, db } = testApp();
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

interface Batch {
  id: string;
  state: string;
  validated_digest: string | null;
  row_counts: { valid: number; error: number; pending: number };
  issues_sample: { row_number: number; issues: unknown[] }[];
  approved_digest?: string;
  approved_at?: string;
  approved_by_staff_id?: string;
  version: number;
}
interface Body {
  data?: Batch;
  operation_id?: string;
  code?: string;
  current_version?: number;
}

type Validated = { b: Branch; batchId: string; digest: Buffer };

/** A validated batch (one valid row) in a fresh branch. */
async function validated(b?: Branch): Promise<Validated> {
  const branch = b ?? (await seedBranch());
  const batchId = await seedImportBatch(branch);
  const rowId = await seedImportRow(branch, batchId, 1);
  await owner`update app.import_rows set state = 'valid' where id = ${rowId}`;
  const digest = randomBytes(32);
  await owner`
    update app.import_batches
    set state = 'validated', row_count = 1, valid_count = 1, error_count = 0, validated_digest = ${digest}
    where id = ${batchId}`;
  return { b: branch, batchId, digest };
}

const url = (b: Branch, batchId: string) => `/api/v1/branches/${b.branchId}/import-batches/${batchId}`;

async function headersFor(actor: Actor, role = 'manager', key: string | null = randomUUID()) {
  const h: Record<string, string> = {
    authorization: `Bearer ${await tokenFor(actor)}`,
    'x-acting-role': role,
    'content-type': 'application/json',
  };
  if (key !== null) h['idempotency-key'] = key;
  return h;
}
async function approve(
  actor: Actor,
  b: Branch,
  batchId: string,
  body: unknown,
  opts: { role?: string; key?: string | null } = {},
) {
  return app.request(`${url(b, batchId)}/approval`, {
    method: 'POST',
    headers: await headersFor(actor, opts.role, opts.key),
    body: JSON.stringify(body),
  });
}
async function show(actor: Actor, b: Branch, batchId: string, role = 'manager') {
  const h = await headersFor(actor, role, null);
  return app.request(url(b, batchId), { headers: h });
}
async function expectProblem(res: Response, status: number, code: string): Promise<Body> {
  const body = (await res.json()) as Body;
  expect({ status: res.status, code: body.code }).toEqual({ status, code });
  expect(res.headers.get('content-type')).toMatch(/^application\/problem\+json/);
  return body;
}
const hex = (d: Buffer) => d.toString('hex');
const auditRows = (batchId: string) =>
  owner`select action, actor_role, actor_staff_id, actor_session_id, after_redacted
        from app.audit_log where subject_id = ${batchId} order by created_at, id`;
const approvedBy = async (batchId: string) =>
  (await owner`select approved_by_staff_id from app.import_batches where id = ${batchId}`)[0]?.['approved_by_staff_id'];

describe('POST /branches/:branch_id/import-batches/:id/approval', () => {
  it('manager approves validated digest → 200, audit row has session', async () => {
    const v = await validated();
    const m = await managerActor(v.b);
    const res = await approve(m, v.b, v.batchId, { approved_digest: hex(v.digest), expected_version: 2 });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Body;
    expect(body.operation_id).toBeTruthy();
    expect(body.data).toMatchObject({
      id: v.batchId,
      state: 'validated',
      validated_digest: hex(v.digest),
      approved_digest: hex(v.digest),
      approved_by_staff_id: m.staffId,
    });
    expect(body.data?.approved_at).toMatch(/\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:\d{2})$/);
    expect(body.data?.version).toBe(3);
    const audit = await auditRows(v.batchId);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      action: 'import_approved',
      actor_role: 'manager',
      actor_staff_id: m.staffId,
      actor_session_id: m.sessionId,
    });
    expect(audit[0]?.['after_redacted']).toMatchObject({ approved_digest: hex(v.digest) });
  });

  it('the same key and body replays one approval', async () => {
    const v = await validated();
    const m = await managerActor(v.b);
    const key = randomUUID();
    const first = await approve(m, v.b, v.batchId, { approved_digest: hex(v.digest), expected_version: 2 }, { key });
    const second = await approve(m, v.b, v.batchId, { approved_digest: hex(v.digest), expected_version: 2 }, { key });
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(((await second.json()) as Body).data).toEqual(((await first.json()) as Body).data);
    expect(await auditRows(v.batchId)).toHaveLength(1);
  });

  it('a key reused for a different batch id → 409 IDEMPOTENCY_CONFLICT', async () => {
    const v1 = await validated();
    const v2 = await validated(v1.b);
    const m = await managerActor(v1.b);
    const key = randomUUID();
    const body = { approved_digest: hex(v1.digest), expected_version: 2 };
    expect((await approve(m, v1.b, v1.batchId, body, { key })).status).toBe(200);
    await expectProblem(await approve(m, v1.b, v2.batchId, body, { key }), 409, 'IDEMPOTENCY_CONFLICT');
    expect(await approvedBy(v2.batchId)).toBeNull();
  });

  it('manager whose staff phone differs from the verified phone → 403 STAFF_PHONE_MISMATCH', async () => {
    const v = await validated();
    const m = await seedStaffActor(v.b, 'manager', { write: true, staffPhone: randomPhone() });
    await expectProblem(
      await approve(m, v.b, v.batchId, { approved_digest: hex(v.digest), expected_version: 2 }),
      403,
      'STAFF_PHONE_MISMATCH',
    );
    expect(await approvedBy(v.batchId)).toBeNull();
  });

  it('trainer → 403 STAFF_GRANT_REQUIRED', async () => {
    const v = await validated();
    const t = await seedStaffActor(v.b, 'trainer', { write: true });
    await expectProblem(
      await approve(t, v.b, v.batchId, { approved_digest: hex(v.digest), expected_version: 2 }),
      403,
      'STAFF_GRANT_REQUIRED',
    );
    expect(await approvedBy(v.batchId)).toBeNull();
  });

  it('a read-only manager grant → 403 STAFF_GRANT_REQUIRED', async () => {
    const v = await validated();
    const m = await seedStaffActor(v.b, 'manager', { write: false });
    await expectProblem(
      await approve(m, v.b, v.batchId, { approved_digest: hex(v.digest), expected_version: 2 }),
      403,
      'STAFF_GRANT_REQUIRED',
    );
    expect(await approvedBy(v.batchId)).toBeNull();
    expect(await auditRows(v.batchId)).toHaveLength(0);
  });

  it('a revoked manager grant → 403 STAFF_GRANT_REQUIRED', async () => {
    const v = await validated();
    const m = await managerActor(v.b);
    await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${m.staffId!}`;
    await expectProblem(
      await approve(m, v.b, v.batchId, { approved_digest: hex(v.digest), expected_version: 2 }),
      403,
      'STAFF_GRANT_REQUIRED',
    );
  });

  it('stale digest → 409 IMPORT_APPROVAL_REQUIRED, recorded as a rejection', async () => {
    const v = await validated();
    const m = await managerActor(v.b);
    const key = randomUUID();
    const body = { approved_digest: hex(randomBytes(32)), expected_version: 2 };
    await expectProblem(await approve(m, v.b, v.batchId, body, { key }), 409, 'IMPORT_APPROVAL_REQUIRED');
    expect(await approvedBy(v.batchId)).toBeNull();
    expect(await auditRows(v.batchId)).toHaveLength(0);
    const [op] = await owner`
      select state, http_status from app.api_operations
      where account_id = ${m.accountId} and idempotency_key = ${key}`;
    expect(op).toMatchObject({ state: 'rejected', http_status: 409 });
    await expectProblem(await approve(m, v.b, v.batchId, body, { key }), 409, 'IMPORT_APPROVAL_REQUIRED');
  });

  it('unvalidated batch → 409 IMPORT_NOT_VALIDATED', async () => {
    const b = await seedBranch();
    const batchId = await seedImportBatch(b);
    const m = await managerActor(b);
    await expectProblem(
      await approve(m, b, batchId, { approved_digest: hex(randomBytes(32)), expected_version: 1 }),
      409,
      'IMPORT_NOT_VALIDATED',
    );
    expect(await approvedBy(batchId)).toBeNull();
  });

  it('stale expected_version → 409 VERSION_CONFLICT with the current version', async () => {
    const v = await validated();
    const m = await managerActor(v.b);
    const body = await expectProblem(
      await approve(m, v.b, v.batchId, { approved_digest: hex(v.digest), expected_version: 1 }),
      409,
      'VERSION_CONFLICT',
    );
    expect(body.current_version).toBe(2);
    expect(await approvedBy(v.batchId)).toBeNull();
  });

  it('batch in another branch → 404', async () => {
    const mine = await seedBranch();
    const m = await managerActor(mine);
    const theirs = await validated();
    const body = { approved_digest: hex(theirs.digest), expected_version: 2 };
    const res = await approve(m, mine, theirs.batchId, body);
    const problem = await expectProblem(res, 404, 'NOT_FOUND');
    expect(JSON.stringify(problem)).not.toContain(theirs.b.orgId);
    await expectProblem(await approve(m, mine, randomUUID(), body), 404, 'NOT_FOUND');
    await expectProblem(await approve(m, mine, 'not-a-uuid', body), 404, 'NOT_FOUND');
    await expectProblem(await show(m, mine, theirs.batchId), 404, 'NOT_FOUND');
    expect(await approvedBy(theirs.batchId)).toBeNull();
  });

  it('a manager of the other branch is refused before the batch is looked up', async () => {
    const theirs = await validated();
    const other = await seedBranch();
    const m = await managerActor(other);
    await expectProblem(await show(m, theirs.b, theirs.batchId), 403, 'STAFF_GRANT_REQUIRED');
  });

  it('rejects a malformed body and a missing key', async () => {
    const v = await validated();
    const m = await managerActor(v.b);
    await expectProblem(await approve(m, v.b, v.batchId, { approved_digest: 'abc', expected_version: 2 }), 400, 'INVALID_REQUEST');
    await expectProblem(await approve(m, v.b, v.batchId, { approved_digest: hex(v.digest) }), 400, 'INVALID_REQUEST');
    await expectProblem(
      await approve(m, v.b, v.batchId, { approved_digest: hex(v.digest), expected_version: 2, approved_by_staff_id: m.staffId }),
      400,
      'INVALID_REQUEST',
    );
    await expectProblem(
      await approve(m, v.b, v.batchId, { approved_digest: hex(v.digest), expected_version: 2 }, { key: null }),
      400,
      'IDEMPOTENCY_KEY_REQUIRED',
    );
  });
});

describe('GET /branches/:branch_id/import-batches/:id', () => {
  it('GET returns no phone or name fields', async () => {
    const v = await validated();
    const m = await managerActor(v.b);
    const res = await show(m, v.b, v.batchId);
    expect(res.status).toBe(200);
    const raw = await res.text();
    const body = JSON.parse(raw) as Body;
    expect(Object.keys(body.data ?? {}).sort()).toEqual(
      ['id', 'issues_sample', 'row_counts', 'state', 'validated_digest', 'version'].sort(),
    );
    expect(body.data).toMatchObject({
      id: v.batchId,
      state: 'validated',
      validated_digest: hex(v.digest),
      row_counts: { valid: 1, error: 0, pending: 0 },
      issues_sample: [],
      version: 2,
    });
    const [row] = await owner`select display_name, phone_e164 from app.import_rows where batch_id = ${v.batchId}`;
    expect(raw).not.toContain(row?.['display_name']);
    expect(raw).not.toContain(row?.['phone_e164']);
    expect(raw).not.toContain(v.b.orgId);
  });

  it('GET after approval adds the approval fields', async () => {
    const v = await validated();
    const m = await managerActor(v.b);
    await approve(m, v.b, v.batchId, { approved_digest: hex(v.digest), expected_version: 2 });
    const body = (await (await show(m, v.b, v.batchId)).json()) as Body;
    expect(Object.keys(body.data ?? {}).sort()).toEqual(
      [
        'approved_at',
        'approved_by_staff_id',
        'approved_digest',
        'id',
        'issues_sample',
        'row_counts',
        'state',
        'validated_digest',
        'version',
      ].sort(),
    );
    expect(body.data?.approved_by_staff_id).toBe(m.staffId);
  });

  it('issues_sample holds at most 50 rows in row order, with only row_number and issues', async () => {
    const b = await seedBranch();
    const batchId = await seedImportBatch(b);
    for (let n = 1; n <= 55; n += 1) {
      const id = await seedImportRow(b, batchId, n);
      await owner`
        update app.import_rows set state = 'error',
            external_member_key = null, display_name = null, phone_e164 = null, remaining_workouts = null,
            expires_on = null, trainer_external_key = null, mapped_trainer_staff_id = null, active = null,
            issues = '[{"field":"phone_e164","code":"duplicate"}]'::jsonb
        where id = ${id}`;
    }
    await owner`
      update app.import_batches set row_count = 56, valid_count = 0, error_count = 55
      where id = ${batchId}`;
    const m = await managerActor(b);
    const body = (await (await show(m, b, batchId)).json()) as Body;
    expect(body.data?.row_counts).toEqual({ valid: 0, error: 55, pending: 1 });
    expect(body.data?.issues_sample).toHaveLength(50);
    expect(body.data?.issues_sample.map((r) => r.row_number)).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
    expect(body.data?.issues_sample[0]).toEqual({ row_number: 1, issues: [{ field: 'phone_e164', code: 'duplicate' }] });
  });

  it('issues_sample carries issue codes and field names only, never values', async () => {
    const b = await seedBranch();
    const batchId = await seedImportBatch(b);
    const id = await seedImportRow(b, batchId, 1);
    await owner`
      update app.import_rows set state = 'error',
        external_member_key = null, display_name = null, phone_e164 = null, remaining_workouts = null,
        expires_on = null, trainer_external_key = null, mapped_trainer_staff_id = null, active = null,
        issues = ${owner.json([
        { field: 'phone_e164', code: 'duplicate', value: '+972500000042', message: 'Dana Levi is listed twice' },
        { field: '+972500000043', code: 'Dana Levi' },
        'free text +972500000044',
        { field: 'display_name', code: 'missing' },
        { field: 'dana.levi', code: 'dana.levi' },
        { field: 'display_name', code: 'dana_levi' },
        { field: 'phone_e164', code: 'zero_credit' },
      ])}::jsonb
      where id = ${id}`;
    await owner`update app.import_batches set row_count = 1, valid_count = 0, error_count = 1 where id = ${batchId}`;
    const m = await managerActor(b);
    const res = await show(m, b, batchId);
    const text = await res.text();
    expect(text).not.toContain('972500000');
    expect(text).not.toContain('Dana');
    expect((JSON.parse(text) as Body).data?.issues_sample[0]).toEqual({
      row_number: 1,
      issues: [
        { field: 'phone_e164', code: 'duplicate' },
        { field: 'unknown', code: 'unknown' },
        { field: 'unknown', code: 'unknown' },
        { field: 'display_name', code: 'missing' },
        { field: 'unknown', code: 'unknown' },
        { field: 'display_name', code: 'unknown' },
        { field: 'phone_e164', code: 'zero_credit' },
      ],
    });
  });

  it('issues_sample_passes_the_importer_vocabulary', async () => {
    const b = await seedBranch();
    const batchId = await seedImportBatch(b);
    const id = await seedImportRow(b, batchId, 1);
    const issues = [
      { field: 'membership_expires_on', code: 'cascade' },
      { field: 'packages', code: 'not_listed' },
      { field: 'partner_external_key', code: 'mismatch' },
      { field: 'consultant_external_key', code: 'foreign' },
      { field: 'level', code: 'missing' },
      { field: 'price_per_workout_minor', code: 'invalid' },
    ];
    await owner`
      update app.import_rows set state = 'error',
        external_member_key = null, display_name = null, phone_e164 = null, remaining_workouts = null,
        expires_on = null, trainer_external_key = null, mapped_trainer_staff_id = null, active = null,
        issues = ${owner.json(issues)}::jsonb
      where id = ${id}`;
    await owner`update app.import_batches set row_count = 1, valid_count = 0, error_count = 1 where id = ${batchId}`;
    const m = await managerActor(b);
    const res = await show(m, b, batchId);
    expect(res.status).toBe(200);
    expect(((await res.json()) as Body).data?.issues_sample[0]).toEqual({ row_number: 1, issues });
  });

  it('GET needs a manager whose phone matches', async () => {
    const v = await validated();
    const t = await seedStaffActor(v.b, 'trainer');
    await expectProblem(await show(t, v.b, v.batchId, 'manager'), 403, 'STAFF_GRANT_REQUIRED');
    await expectProblem(await show(t, v.b, v.batchId, 'trainer'), 403, 'FORBIDDEN');
    const m = await seedStaffActor(v.b, 'manager', { write: true, staffPhone: randomPhone() });
    await expectProblem(await show(m, v.b, v.batchId), 403, 'STAFF_PHONE_MISMATCH');
    const noRole = await headersFor(await managerActor(v.b), 'manager', null);
    delete noRole['x-acting-role'];
    await expectProblem(await app.request(url(v.b, v.batchId), { headers: noRole }), 400, 'ACTING_ROLE_REQUIRED');
  });
});

describe('GET /branches/:branch_id/import-batches', () => {
  const listUrl = (b: Branch, query = '') => `/api/v1/branches/${b.branchId}/import-batches${query}`;
  const list = async (actor: Actor, b: Branch, role = 'manager', query = '') =>
    app.request(listUrl(b, query), { headers: await headersFor(actor, role, null) });

  it('returns_validated_batches_newest_first_with_the_batch_projection', async () => {
    const first = await validated();
    const second = await validated(first.b);
    const uploaded = await seedImportBatch(first.b);
    await owner`update app.import_batches set created_at = now() - interval '2 hours' where id = ${first.batchId}`;
    await owner`update app.import_batches set created_at = now() - interval '1 hour' where id = ${second.batchId}`;
    const m = await managerActor(first.b);
    const res = await list(m, first.b);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data?: { batches: Batch[] } };
    const batches = body.data?.batches ?? [];
    expect(batches.map((x) => x.id)).toEqual([second.batchId, first.batchId]);
    expect(batches.map((x) => x.id)).not.toContain(uploaded);
    const one = (await (await show(m, first.b, first.batchId)).json()) as Body;
    expect(Object.keys(batches[1] ?? {}).sort()).toEqual(Object.keys(one.data ?? {}).sort());
    expect(batches[1]).toEqual(one.data);
  });

  it('needs_import_approve', async () => {
    const v = await validated();
    const r = await seedStaffActor(v.b, 'receptionist', { write: true });
    await expectProblem(await list(r, v.b, 'receptionist'), 403, 'FORBIDDEN');
    const f = await seedStaffActor(v.b, 'fitness_manager', { write: true });
    await expectProblem(await list(f, v.b, 'fitness_manager'), 403, 'FORBIDDEN');
  });

  it('another_branchs_batches_are_absent', async () => {
    const other = await validated();
    const mine = await seedBranch();
    const m = await managerActor(mine);
    const res = await list(m, mine);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { data?: { batches: Batch[] } }).data?.batches).toEqual([]);
    expect(other.batchId).toBeTruthy();
  });

  it('never_carries_names_or_phones', async () => {
    const v = await validated();
    const m = await managerActor(v.b);
    const raw = await (await list(m, v.b)).text();
    const rows = await owner`select display_name, phone_e164 from app.import_rows where batch_id = ${v.batchId}`;
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(raw).not.toContain(r['display_name']);
      expect(raw).not.toContain(r['phone_e164']);
    }
  });

  it('refuses_another_state', async () => {
    const v = await validated();
    const m = await managerActor(v.b);
    expect((await list(m, v.b, 'manager', '?state=uploaded')).status).toBe(400);
  });
});

describe('a second approval of an already approved batch', () => {
  it('is refused with 409 IMPORT_APPROVAL_REQUIRED and keeps the first approval (the desktop shows an old approval as expired, without an Approve button)', async () => {
    const v = await validated();
    const m = await managerActor(v.b);
    const first = await approve(m, v.b, v.batchId, { approved_digest: hex(v.digest), expected_version: 2 });
    expect(first.status).toBe(200);
    const firstBatch = ((await first.json()) as Body).data!;
    const [before] = await owner`select approved_at from app.import_batches where id = ${v.batchId}`;
    await expectProblem(
      await approve(m, v.b, v.batchId, { approved_digest: hex(v.digest), expected_version: firstBatch.version }),
      409,
      'IMPORT_APPROVAL_REQUIRED',
    );
    const [after] = await owner`select approved_at, version::int as version from app.import_batches where id = ${v.batchId}`;
    expect(after?.['approved_at']).toEqual(before?.['approved_at']);
    expect(after?.['version']).toBe(firstBatch.version);
    expect(await auditRows(v.batchId)).toHaveLength(1);
  });
});
