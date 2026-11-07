import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { owner, roleUrl } from '../../../tests/integration/db/support/db.js';
import { seedAuthUser } from '../../../tests/integration/db/support/fixtures.js';
import { createDb } from '../src/db/client.js';
import { runSweeps } from '../src/worker/sweeps.js';

// Phone sign-in server plan, Task 1: the worker removes limit events older than the longest window (24 hours).

const wdb = createDb(roleUrl('app_worker_authenticator', 'local-only-worker'), { max: 2 });

afterAll(async () => {
  await wdb.$client.end({ timeout: 1 });
});

describe('runSweeps', () => {
  it('runSweeps removes day-old limit events and reports them', async () => {
    const bucket = `t:${randomUUID()}`;
    await owner`insert into app.public_limit_events (bucket, key, at) values (${bucket}, ${randomBytes(32)}, now() - interval '25 hours')`;
    await owner`insert into app.public_limit_events (bucket, key) values (${bucket}, ${randomBytes(32)})`;
    const counts = await runSweeps(wdb);
    expect(counts.limitEvents).toBeGreaterThanOrEqual(1);
    const [left] = await owner`select count(*)::int as n from app.public_limit_events where bucket = ${bucket}`;
    expect(left!['n']).toBe(1);
  });

  it('runSweeps deletes hour-old orphan auth users', async () => {
    const old = await seedAuthUser();
    const young = await seedAuthUser();
    await owner`update auth.users set created_at = now() - interval '2 hours' where id = ${old}::uuid`;
    const counts = await runSweeps(wdb);
    expect(counts.orphanUsers).toBeGreaterThanOrEqual(1);
    const left = await owner`select id from auth.users where id in (${old}::uuid, ${young}::uuid)`;
    expect(left.map((r) => r['id'])).toEqual([young]);
  });
});
