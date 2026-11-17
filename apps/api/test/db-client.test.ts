import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { createDb, withAccount, withActor, type ActorContext } from '../src/db/client.js';
import { owner } from '../../../tests/integration/db/support/db.js';
import { API_DATABASE_URL, newUser } from './support/harness.js';

const dbs: ReturnType<typeof createDb>[] = [];
function pooled(max: number) {
  const db = createDb(API_DATABASE_URL, { max });
  dbs.push(db);
  return db;
}

afterAll(async () => {
  await Promise.all(dbs.map((db) => db.$client.end({ timeout: 1 })));
});

describe('withActor', () => {
  it('runs as app_api with context', async () => {
    const db = pooled(1);
    const { userId, sessionId } = await newUser();
    const ctx: ActorContext = { accountId: userId, sessionId, role: 'account' };
    const rows = await withActor(db, ctx, (tx) =>
      tx.execute(sql`
        select current_user as who, app.ctx_session() as session, app.ctx_account() as account,
               current_setting('app.acting_role', true) as role,
               nullif(current_setting('app.org_id', true), '') as org`),
    );
    expect(rows[0]).toEqual({
      who: 'app_api',
      session: sessionId,
      account: userId,
      role: 'account',
      org: null,
    });
  });

  it('context does not survive the transaction', async () => {
    const db = pooled(1);
    const { userId, sessionId } = await newUser();
    const ctx: ActorContext = {
      accountId: userId,
      sessionId,
      role: 'manager',
      orgId: randomUUID(),
      branchId: randomUUID(),
    };
    await withActor(db, ctx, (tx) => tx.execute(sql`select 1`));
    // max: 1, so this statement runs on the very connection the transaction used.
    const rows = await db.execute(sql`
      select current_user as who,
             coalesce(current_setting('app.account_id', true), '') as account,
             coalesce(current_setting('app.session_id', true), '') as session,
             coalesce(current_setting('app.acting_role', true), '') as role,
             coalesce(current_setting('app.org_id', true), '') as org,
             coalesce(current_setting('app.branch_id', true), '') as branch`);
    expect(rows[0]).toEqual({
      who: 'app_api_authenticator',
      account: '',
      session: '',
      role: '',
      org: '',
      branch: '',
    });
  });

  it('withAccount context does not survive the transaction either', async () => {
    const db = pooled(1);
    const { userId } = await newUser();
    await withAccount(db, userId, (tx) => tx.execute(sql`select 1`));
    const rows = await db.execute(sql`
      select current_user as who, coalesce(current_setting('app.account_id', true), '') as account`);
    expect(rows[0]).toEqual({ who: 'app_api_authenticator', account: '' });
  });

  it('rollback on throw leaves no context and no rows', async () => {
    const db = pooled(1);
    const userId = randomUUID();
    await owner`insert into auth.users (id, email) values (${userId}, ${'test+' + userId + '@example.invalid'})`;
    const sessionId = randomUUID();
    await owner`insert into auth.sessions (id, user_id, created_at) values (${sessionId}, ${userId}, now())`;
    await expect(
      withAccount(db, userId, async (tx) => {
        await tx.execute(sql`select app.register_session(${sessionId}::uuid)`);
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    const [row] = await owner`select count(*)::int as n from app.app_accounts where id = ${userId}`;
    expect(row?.['n']).toBe(0);
    const rows = await db.execute(sql`
      select current_user as who, coalesce(current_setting('app.account_id', true), '') as account`);
    expect(rows[0]).toEqual({ who: 'app_api_authenticator', account: '' });
  });

  it('values are bound, not interpolated', async () => {
    const db = pooled(1);
    const { userId, sessionId } = await newUser();
    const hostile = "member'; drop table x;--";
    const rows = await withActor(
      db,
      { accountId: userId, sessionId, role: hostile as never },
      (tx) =>
        tx.execute(sql`
          select current_setting('app.acting_role') as role, app.actor_member_id() as member`),
    );
    expect(rows[0]).toEqual({ role: hostile, member: null });
  });

  it('viewer_language_is_transaction_local: an English viewer leaves nothing on the pooled connection (L16)', async () => {
    const db = pooled(1);
    const { userId, sessionId } = await newUser();
    const read = (tx: Parameters<Parameters<typeof withActor>[2]>[0]) =>
      tx.execute(sql`
        select coalesce(current_setting('app.viewer_lang', true), '') as lang,
               app.shown_name('דנה', 'Dana') as shown`);
    const en = await withActor(db, { accountId: userId, sessionId, role: 'account', viewerLang: 'en' }, read);
    expect(en[0]).toEqual({ lang: 'en', shown: 'Dana' });
    // max: 1, so the next request runs on the connection the English transaction used.
    const after = await db.execute(sql`select coalesce(current_setting('app.viewer_lang', true), '') as lang`);
    expect(after[0]).toEqual({ lang: '' });
    // A request with no language (or Hebrew) sees Hebrew first, not the previous viewer's English.
    const none = await withActor(db, { accountId: userId, sessionId, role: 'account' }, read);
    expect(none[0]).toEqual({ lang: 'he', shown: 'דנה' });
  });

  it('withAccount sets the viewer language only when its caller passes one (L16)', async () => {
    const db = pooled(1);
    const { userId } = await newUser();
    const read = (tx: Parameters<Parameters<typeof withAccount>[2]>[0]) =>
      tx.execute(sql`select coalesce(current_setting('app.viewer_lang', true), '') as lang`);
    expect((await withAccount(db, userId, read))[0]).toEqual({ lang: '' });
    expect((await withAccount(db, userId, read, 'en'))[0]).toEqual({ lang: 'en' });
    expect((await db.execute(sql`select coalesce(current_setting('app.viewer_lang', true), '') as lang`))[0]).toEqual({ lang: '' });
  });

  it('withActor rejects role operator', async () => {
    const db = pooled(1);
    const transaction = vi.spyOn(db, 'transaction');
    const fn = vi.fn();
    await expect(
      withActor(db, { accountId: randomUUID(), sessionId: randomUUID(), role: 'operator' as never }, fn),
    ).rejects.toThrow(/operator/);
    expect(transaction).not.toHaveBeenCalled();
    expect(fn).not.toHaveBeenCalled();
  });
});
