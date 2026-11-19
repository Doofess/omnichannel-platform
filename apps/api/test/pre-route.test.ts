import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  randomPhone,
  seedBranch,
  seedStaffActor,
  seedMemberActor,
  seedAccount,
  seedSession,
  type Actor,
  type Branch,
} from '../../../tests/integration/db/support/fixtures.js';
import { createDb } from '../src/db/client.js';
import { API_DATABASE_URL, newUnregisteredUser, newUser, signToken, testApp, tokenFor } from './support/harness.js';

// L28 Task 3: the pre-route (session fence, branch org, role check) is one transaction. Synthetic data only.

let transactions = 0;
let statements = 0;
const counted = createDb(API_DATABASE_URL, { max: 4, onQuery: () => (statements += 1) });
const innerTransaction = counted.transaction.bind(counted);
counted.transaction = ((...args: Parameters<typeof innerTransaction>) => {
  transactions += 1;
  return innerTransaction(...args);
}) as typeof counted.transaction;

const { app, db } = testApp();
const countedApp = testApp({ db: counted });
let b: Branch;

beforeAll(async () => {
  b = await seedBranch();
}, 120_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
  await counted.$client.end({ timeout: 1 });
  await countedApp.db.$client.end({ timeout: 1 });
});

async function expectProblem(res: Response, status: number, code: string) {
  expect(res.status).toBe(status);
  expect(res.headers.get('content-type')).toMatch(/^application\/problem\+json/);
  expect(((await res.json()) as { code: string }).code).toBe(code);
}

async function whoami(token: string, branchId: string, role?: string, target = app) {
  const headers: Record<string, string> = { authorization: `Bearer ${token}` };
  if (role !== undefined) headers['x-acting-role'] = role;
  return target.request(`/api/v1/branches/${branchId}/whoami`, { headers });
}

const sessionRows = async (sessionId: string): Promise<number> => {
  const [r] = await owner`select count(*)::int as n from app.session_access where id = ${sessionId}`;
  return (r?.['n'] as number | undefined) ?? -1;
};

describe('the pre-route transaction', () => {
  it('a branch request opens exactly two transactions', async () => {
    const trainer = await seedStaffActor(b, 'trainer');
    const token = await tokenFor(trainer);
    // warm the pool and the type fetch
    await countedApp.app.request(`/api/v1/branches/${b.branchId}/members`, {
      headers: { authorization: `Bearer ${token}`, 'x-acting-role': 'trainer' },
    });
    transactions = 0;
    const res = await countedApp.app.request(`/api/v1/branches/${b.branchId}/members`, {
      headers: { authorization: `Bearer ${token}`, 'x-acting-role': 'trainer' },
    });
    expect(res.status).toBe(200);
    expect(transactions).toBe(2);
  });

  it('the pre-route sends at most 11 statements', async () => {
    // The test-only whoami route runs no query, so everything counted here is the pre-route (BEGIN and COMMIT included).
    const trainer = await seedStaffActor(b, 'trainer');
    const token = await tokenFor(trainer);
    await whoami(token, b.branchId, 'trainer', countedApp.app);
    statements = 0;
    const res = await whoami(token, b.branchId, 'trainer', countedApp.app);
    expect(res.status).toBe(200);
    console.log(`pre-route statements: ${statements}`);
    expect(statements).toBeLessThanOrEqual(11);
  });

  it('a revoked session is SESSION_REVOKED and registers nothing', async () => {
    const { userId, sessionId } = await newUnregisteredUser();
    await owner`insert into app.app_accounts (id) values (${userId})`;
    await owner`update app.app_accounts set security_epoch = security_epoch + 1 where id = ${userId}`;
    const token = await signToken({ sub: userId, session_id: sessionId });
    await expectProblem(await whoami(token, b.branchId, 'member'), 401, 'SESSION_REVOKED');
    expect(await sessionRows(sessionId)).toBe(0);
  });

  it('a missing X-Acting-Role on a revoked session is SESSION_REVOKED, not ACTING_ROLE_REQUIRED', async () => {
    const m = await seedMemberActor(b);
    await owner`update app.session_access set state = 'revoked' where id = ${m.sessionId}`;
    await expectProblem(await whoami(await tokenFor(m), b.branchId), 401, 'SESSION_REVOKED');
  });

  it('recovery-locked: GET /me passes, a branch route is RECOVERY_IN_PROGRESS before ACTING_ROLE_REQUIRED', async () => {
    const m = await seedMemberActor(b);
    const token = await tokenFor(m);
    await owner`update app.app_accounts set access_state = 'recovery_locked' where id = ${m.accountId}`;
    expect((await app.request('/api/v1/me', { headers: { authorization: `Bearer ${token}` } })).status).toBe(200);
    await expectProblem(await whoami(token, b.branchId), 409, 'RECOVERY_IN_PROGRESS');
    await expectProblem(await whoami(token, b.branchId, 'member'), 409, 'RECOVERY_IN_PROGRESS');
  });

  it('an unknown branch is NOT_FOUND and still slides the session', async () => {
    const m = await seedMemberActor(b);
    const token = await tokenFor(m);
    expect((await whoami(token, b.branchId, 'member')).status).toBe(200);
    await owner`
      update app.session_access
         set last_seen_at = now() - interval '2 days', expires_at = now() + interval '10 days'
       where id = ${m.sessionId}`;
    await expectProblem(await whoami(token, randomUUID(), 'member'), 404, 'NOT_FOUND');
    const [r] = await owner`
      select last_seen_at > now() - interval '1 minute' as seen_now, expires_at > now() + interval '89 days' as long
        from app.session_access where id = ${m.sessionId}`;
    expect(r).toMatchObject({ seen_now: true, long: true });
  });

  it('a trainer acting as manager is STAFF_GRANT_REQUIRED and a first-seen session is still registered', async () => {
    const trainer = await seedStaffActor(b, 'trainer');
    await owner`delete from app.session_access where id = ${trainer.sessionId}`;
    expect(await sessionRows(trainer.sessionId)).toBe(0);
    await expectProblem(await whoami(await tokenFor(trainer), b.branchId, 'manager'), 403, 'STAFF_GRANT_REQUIRED');
    expect(await sessionRows(trainer.sessionId)).toBe(1);
  });

  it('a staff phone mismatch is STAFF_PHONE_MISMATCH', async () => {
    const staff = await seedStaffActor(b, 'manager', { write: true, staffPhone: randomPhone() });
    await expectProblem(await whoami(await tokenFor(staff), b.branchId, 'manager'), 403, 'STAFF_PHONE_MISMATCH');
  });

  it('the member role without admission is ADMISSION_REQUIRED', async () => {
    const accountId = await seedAccount();
    const pending: Actor = { accountId, sessionId: await seedSession(accountId), role: 'account' };
    await expectProblem(await whoami(await tokenFor(pending), b.branchId, 'member'), 403, 'ADMISSION_REQUIRED');
  });

  it('a non-UUID branch with a valid role is NOT_FOUND and the session is still registered and slid', async () => {
    const { userId, sessionId } = await newUnregisteredUser();
    const token = await signToken({ sub: userId, session_id: sessionId });
    await expectProblem(await whoami(token, 'not-a-uuid', 'member'), 404, 'NOT_FOUND');
    expect(await sessionRows(sessionId)).toBe(1);
    await owner`
      update app.session_access
         set last_seen_at = now() - interval '2 days', expires_at = now() + interval '10 days'
       where id = ${sessionId}`;
    await expectProblem(await whoami(token, 'not-a-uuid', 'member'), 404, 'NOT_FOUND');
    const [r] = await owner`
      select last_seen_at > now() - interval '1 minute' as seen_now from app.session_access where id = ${sessionId}`;
    expect(r!['seen_now']).toBe(true);
  });

  it('an unknown X-Acting-Role value is ACTING_ROLE_REQUIRED', async () => {
    const m = await seedMemberActor(b);
    await expectProblem(await whoami(await tokenFor(m), b.branchId, 'admin'), 400, 'ACTING_ROLE_REQUIRED');
  });

  it('two concurrent first requests on a new session both pass and leave one session_access row', async () => {
    const { userId, sessionId } = await newUnregisteredUser();
    const token = await signToken({ sub: userId, session_id: sessionId });
    const get = () => app.request('/api/v1/me', { headers: { authorization: `Bearer ${token}` } });
    const [one, two] = await Promise.all([get(), get()]);
    expect(one.status).toBe(200);
    expect(two.status).toBe(200);
    expect(await sessionRows(sessionId)).toBe(1);
    // and on a branch route with a fresh session
    const fresh = await newUser();
    await owner`delete from app.session_access where id = ${fresh.sessionId}`;
    const pair = await Promise.all([whoami(fresh.token, randomUUID(), 'member'), whoami(fresh.token, randomUUID(), 'member')]);
    expect(pair.map((r) => r.status)).toEqual([404, 404]);
    expect(await sessionRows(fresh.sessionId)).toBe(1);
  });
});
