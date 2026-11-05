import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { applyBatch } from '../../../packages/member-import/src/apply.js';
import { openOperator } from '../../../packages/member-import/src/db.js';
import { syntheticMobile } from '../../../packages/member-import/test/support/workbook.js';
import { connect, owner } from '../../../tests/integration/db/support/db.js';
import { seedStaffActor } from '../../../tests/integration/db/support/fixtures.js';
import {
  IMPORT_URL,
  STANDARD_FILE,
  importEnv,
  seedImportWorld,
  stageValidateApprove,
  writeFile,
} from '../../../tests/integration/db/support/imports.js';
import { testApp, tokenFor } from './support/harness.js';

// Member importer, Task 6: a desk registering a phone that the file also holds waits for the apply's phone lock, then
// finds the phone taken. Synthetic data only.

const { app, db } = testApp();
const open: { end(o: { timeout: number }): Promise<void> }[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.end({ timeout: 5 })));
});
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

async function waitFor(what: string, query: () => Promise<boolean>): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (await query()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`${what} never happened`);
}

describe('registration against a running import apply', () => {
  it('a_registration_of_a_file_phone_waits_for_the_apply_then_finds_it_taken', async () => {
    const w = await seedImportWorld();
    const std = STANDARD_FILE(w);
    const env = importEnv(w.dir);
    const { id, digest } = await stageValidateApprove(w, env, await writeFile(w, std.members, std.packages));
    const receptionist = await seedStaffActor(w.b, 'receptionist', { write: true });

    // park the apply on the price rows: it holds its phone locks by then
    const hold = connect();
    open.push(hold);
    await hold`begin`;
    await hold`
      select id from app.package_prices where organization_id = ${w.b.orgId} and branch_id = ${w.b.branchId} for update`;
    const sql = openOperator(IMPORT_URL);
    open.push(sql);
    const [r] = await sql`select pg_backend_pid() as pid`;
    const pid = Number(r?.['pid']);
    const apply = applyBatch(
      sql,
      { orgId: w.b.orgId, branchId: w.b.branchId, operatorId: env['IMPORT_OPERATOR_ID']! },
      id,
      digest,
      { lockTimeoutMs: 30_000 },
    );
    apply.catch(() => {});
    await waitFor('the apply waiting', async () => {
      const [b] = await owner`select 1 as x from pg_stat_activity where pid = ${pid} and wait_event_type = 'Lock'`;
      return b !== undefined;
    });

    const post = Promise.resolve(app.request(`/api/v1/branches/${w.b.branchId}/members`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${await tokenFor(receptionist)}`,
        'x-acting-role': 'receptionist',
        'content-type': 'application/json',
        'idempotency-key': randomUUID(),
      },
      body: JSON.stringify({
        display_name: 'רישום בדיקה',
        client_number: '45678',
        phone_e164: syntheticMobile(1001).e164,
      }),
    }));
    const settled = post.then(
      (res) => res,
      (err: unknown) => err,
    );
    // a second backend waits on an advisory lock: the registration, behind the apply's phone lock
    await waitFor('the registration waiting on the phone lock', async () => {
      const [b] = await owner`
        select 1 as x from pg_locks where locktype = 'advisory' and not granted`;
      return b !== undefined;
    });

    await hold`commit`;
    const summary = await apply;
    expect(summary).toMatchObject({ alreadyApplied: false, members: 4, packages: 4 });

    const res = (await settled) as Response;
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code: string }).code).toBe('PHONE_ALREADY_REGISTERED');
    const [c] = await owner`
      select count(*)::int as n from app.customers where organization_id = ${w.b.orgId} and display_name = 'רישום בדיקה'`;
    expect(c?.['n']).toBe(0);
  });
});
