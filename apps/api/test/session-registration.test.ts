import { afterAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import { newUnregisteredUser, newUser, signToken, testApp } from './support/harness.js';

const { app, db } = testApp();
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

const get = (token: string) =>
  app.request('/api/v1/me/_whoami', { headers: { authorization: `Bearer ${token}` } });

async function expectProblem(res: Response, status: number, code: string) {
  expect(res.status).toBe(status);
  expect(((await res.json()) as { code: string }).code).toBe(code);
}

const sessionRows = async (sessionId: string): Promise<number> => {
  const [r] = await owner`select count(*)::int as n from app.session_access where id = ${sessionId}`;
  return (r?.['n'] as number | undefined) ?? -1;
};

describe('first-seen session registration', () => {
  it('rejects a session created before an epoch bump that the API never saw it through', async () => {
    const { userId, sessionId, token } = await newUnregisteredUser();
    // Another path (recovery, support) creates the account row and bumps the epoch before the API sees the session.
    await owner`insert into app.app_accounts (id) values (${userId})`;
    await owner`update app.app_accounts set security_epoch = security_epoch + 1 where id = ${userId}`;
    await expectProblem(await get(token), 401, 'SESSION_REVOKED');
    expect(await sessionRows(sessionId)).toBe(0);
  });

  it('keeps rejecting the same session on retry', async () => {
    const { userId, token } = await newUnregisteredUser();
    await owner`insert into app.app_accounts (id) values (${userId})`;
    await owner`update app.app_accounts set security_epoch = 4 where id = ${userId}`;
    await expectProblem(await get(token), 401, 'SESSION_REVOKED');
    await expectProblem(await get(token), 401, 'SESSION_REVOKED');
  });

  it('accepts a session created after the bump, stamped with the new epoch', async () => {
    const { userId, sessionId } = await newUnregisteredUser();
    await owner`insert into app.app_accounts (id) values (${userId})`;
    await owner`update app.app_accounts set security_epoch = security_epoch + 1 where id = ${userId}`;
    await owner`update auth.sessions set created_at = clock_timestamp() where id = ${sessionId}`;
    const token = await signToken({ sub: userId, session_id: sessionId });
    expect((await get(token)).status).toBe(200);
    const [s] = await owner`select security_epoch::int as e from app.session_access where id = ${sessionId}`;
    expect(s?.['e']).toBe(1);
  });

  it('already registered sessions: the bumped account is revoked, others are unaffected', async () => {
    const a = await newUser();
    expect((await get(a.token)).status).toBe(200);
    const b = await newUser();
    expect((await get(b.token)).status).toBe(200);
    await owner`update app.app_accounts set security_epoch = security_epoch + 1 where id = ${a.userId}`;
    await expectProblem(await get(a.token), 401, 'SESSION_REVOKED');
    expect((await get(b.token)).status).toBe(200);
  });

  it('does not re-evaluate an already registered session against auth.sessions.created_at', async () => {
    const { sessionId, token } = await newUser();
    expect((await get(token)).status).toBe(200);
    await owner`update auth.sessions set created_at = now() - interval '1 day' where id = ${sessionId}`;
    expect((await get(token)).status).toBe(200);
    expect(await sessionRows(sessionId)).toBe(1);
  });

  it('takes signed_in_at from auth.sessions.created_at, not from the token iat', async () => {
    const { userId, sessionId } = await newUnregisteredUser();
    await owner`update auth.sessions set created_at = '2026-10-18T10:00:00Z' where id = ${sessionId}`;
    const token = await signToken({ sub: userId, session_id: sessionId, iat: Math.floor(Date.now() / 1000) - 5 });
    expect((await get(token)).status).toBe(200);
    const [s] = await owner`
      select signed_in_at = (select created_at from auth.sessions where id = ${sessionId}) as same,
             signed_in_at as at
      from app.session_access where id = ${sessionId}`;
    expect(s?.['same']).toBe(true);
    expect((s?.['at'] as Date).toISOString()).toBe('2026-10-18T10:00:00.000Z');
  });

  it('a freshly issued token does not make an old session look new', async () => {
    const { userId, sessionId } = await newUnregisteredUser();
    await owner`insert into app.app_accounts (id) values (${userId})`;
    await owner`update auth.sessions set created_at = now() - interval '1 hour' where id = ${sessionId}`;
    await owner`update app.app_accounts set security_epoch = security_epoch + 1 where id = ${userId}`;
    const token = await signToken({ sub: userId, session_id: sessionId });
    await expectProblem(await get(token), 401, 'SESSION_REVOKED');
  });

  it('refuses to register a new session while the account is recovery_locked', async () => {
    const { userId, sessionId } = await newUnregisteredUser();
    await owner`insert into app.app_accounts (id, access_state) values (${userId}, 'recovery_locked')`;
    const token = await signToken({ sub: userId, session_id: sessionId });
    await expectProblem(await get(token), 401, 'SESSION_REVOKED');
    expect(await sessionRows(sessionId)).toBe(0);
  });

  it('an already registered session keeps the existing recovery_locked behaviour', async () => {
    const { userId, token } = await newUser();
    expect((await get(token)).status).toBe(200);
    await owner`update app.app_accounts set access_state = 'recovery_locked' where id = ${userId}`;
    await expectProblem(await get(token), 409, 'RECOVERY_IN_PROGRESS');
  });
});
