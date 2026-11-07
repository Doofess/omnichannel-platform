import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { asApiRaw, expectRule, expectSqlState, owner, withWorker } from './support/db.js';

// Public limits (phone sign-in server plan, Task 1): rolling-window counters for the routes that have no session,
// kept in app.public_limit_events and reached only through SECURITY DEFINER functions.

const take = (bucket: string, key: Buffer, max = 2) =>
  asApiRaw((tx) => tx`select app.public_limit_take(${bucket}, ${key}, ${max}, '1 hour') as w`);
const spend = (bucket: string, key: Buffer, max = 2) =>
  asApiRaw((tx) => tx`select app.public_limit_spend(${bucket}, ${key}, ${max}, '1 hour') as n`);

describe('public_limit_take', () => {
  it('takes up to the maximum, then answers the wait; another key or bucket is separate', async () => {
    const bucket = `t:${randomUUID()}`;
    const k = randomBytes(32);
    expect([(await take(bucket, k))[0]!.w, (await take(bucket, k))[0]!.w]).toEqual([0, 0]);
    const w = (await take(bucket, k))[0]!.w;
    expect(w).toBeGreaterThan(0);
    expect(w).toBeLessThanOrEqual(3600);
    expect((await take(bucket, randomBytes(32)))[0]!.w).toBe(0);
    expect((await take(`${bucket}:b`, k))[0]!.w).toBe(0);
  });

  it('the wait is the time until the oldest counted event ages out', async () => {
    const bucket = `t:${randomUUID()}`;
    const k = randomBytes(32);
    await take(bucket, k);
    await take(bucket, k);
    await owner`
      update app.public_limit_events set at = now() - interval '50 minutes'
       where id = (select id from app.public_limit_events where bucket = ${bucket} order by at limit 1)`;
    const w = (await take(bucket, k))[0]!.w;
    expect(w).toBeGreaterThanOrEqual(590);
    expect(w).toBeLessThanOrEqual(600);
  });
});

describe('public_limit_spend', () => {
  it('counts up to the maximum, then answers null and inserts nothing', async () => {
    const bucket = `t:${randomUUID()}`;
    const k = randomBytes(32);
    expect([(await spend(bucket, k))[0]!.n, (await spend(bucket, k))[0]!.n, (await spend(bucket, k))[0]!.n]).toEqual([1, 2, null]);
    const [n] = await owner`select count(*)::int as n from app.public_limit_events where bucket = ${bucket}`;
    expect(n!.n).toBe(2);
  });
});

describe('public_limit_events', () => {
  it('is not readable by app_api', async () => {
    await expectSqlState(asApiRaw((tx) => tx`select count(*) from app.public_limit_events`), '42501');
  });

  it('public_limit_sweep deletes day-old events and is worker-only', async () => {
    const bucket = `t:${randomUUID()}`;
    await owner`insert into app.public_limit_events (bucket, key, at) values (${bucket}, ${randomBytes(32)}, now() - interval '25 hours')`;
    await owner`insert into app.public_limit_events (bucket, key) values (${bucket}, ${randomBytes(32)})`;
    const removed = await withWorker((tx) => tx`select app.public_limit_sweep(1000) as n`);
    expect(removed[0]!.n).toBeGreaterThanOrEqual(1);
    const [left] = await owner`select count(*)::int as n from app.public_limit_events where bucket = ${bucket}`;
    expect(left!.n).toBe(1);
    await expectRule(asApiRaw((tx) => tx`select app.public_limit_sweep(1000)`), 'FORBIDDEN');
  });
});
