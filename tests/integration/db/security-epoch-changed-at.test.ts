import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { owner } from './support/db.js';
import { seedAccount, seedAuthSession } from './support/fixtures.js';

// app_accounts.security_epoch_changed_at: the moment security_epoch last increased, set by trigger. The API
// refuses to register a first-seen Auth session created before it (a session the API never saw before the bump).

const changedAt = async (id: string): Promise<Date> => {
  const [r] = await owner`select security_epoch_changed_at as t from app.app_accounts where id = ${id}`;
  return r?.['t'] as Date;
};

// Microseconds since the epoch. The trigger stamps with clock_timestamp(), so two bumps can fall in the same
// millisecond; comparing JS Dates (millisecond precision) would then see them as equal.
const changedAtMicros = async (id: string): Promise<bigint> => {
  const [r] = await owner`
    select (extract(epoch from security_epoch_changed_at) * 1000000)::bigint::text as t
    from app.app_accounts where id = ${id}`;
  return BigInt(r?.['t'] as string);
};

describe('security_epoch_changed_at', () => {
  it('is never null and predates every session of a never-bumped account', async () => {
    const id = await seedAccount();
    const sessionId = await seedAuthSession(id);
    const [r] = await owner`
      select a.security_epoch_changed_at <= s.created_at as before_session
      from app.app_accounts a, auth.sessions s where a.id = ${id} and s.id = ${sessionId}`;
    expect(r?.['before_session']).toBe(true);
  });

  it('moves to the bump time when security_epoch increases', async () => {
    const id = await seedAccount();
    const before = await changedAt(id);
    await owner`update app.app_accounts set security_epoch = security_epoch + 1 where id = ${id}`;
    const after = await changedAt(id);
    expect(after.getTime()).toBeGreaterThan(before.getTime());
    expect(Math.abs(after.getTime() - Date.now())).toBeLessThan(60_000);
    const [r] = await owner`select security_epoch::int as e from app.app_accounts where id = ${id}`;
    expect(r?.['e']).toBe(1);
  });

  it('moves again on each later bump, including a jump of more than one', async () => {
    const id = await seedAccount();
    await owner`update app.app_accounts set security_epoch = 1 where id = ${id}`;
    const first = await changedAtMicros(id);
    await owner`update app.app_accounts set security_epoch = 5 where id = ${id}`;
    expect(await changedAtMicros(id)).toBeGreaterThan(first);
  });

  it('is unchanged by updates that leave security_epoch alone or lower it', async () => {
    const id = await seedAccount();
    await owner`update app.app_accounts set security_epoch = 3 where id = ${id}`;
    const bumped = await changedAtMicros(id);
    await owner`update app.app_accounts set access_state = 'recovery_locked' where id = ${id}`;
    await owner`update app.app_accounts set security_epoch = 3 where id = ${id}`;
    expect(await changedAtMicros(id)).toBe(bumped);
    await owner`update app.app_accounts set security_epoch = 2 where id = ${id}`;
    expect(await changedAtMicros(id)).toBe(bumped);
  });

  it('cannot be written directly, not even backwards', async () => {
    const id = await seedAccount();
    await owner`update app.app_accounts set security_epoch = 1 where id = ${id}`;
    const bumped = await changedAtMicros(id);
    await owner`update app.app_accounts set security_epoch_changed_at = '2000-01-01T00:00:00Z' where id = ${id}`;
    expect(await changedAtMicros(id)).toBe(bumped);
    await owner`
      update app.app_accounts set security_epoch = 2, security_epoch_changed_at = '2000-01-01T00:00:00Z'
      where id = ${id}`;
    expect(await changedAtMicros(id)).toBeGreaterThan(bumped);
  });
});

describe('app.auth_session_created_at', () => {
  it('returns auth.sessions.created_at to app_api only when the session belongs to the user', async () => {
    const userId = await seedAccount();
    const otherId = await seedAccount();
    const sessionId = await seedAuthSession(userId);
    await owner`update auth.sessions set created_at = '2026-01-02T03:04:05.678Z' where id = ${sessionId}`;
    const created = (session: string, user: string) =>
      owner.begin(async (tx) => {
        await tx`SET LOCAL ROLE app_api`;
        const [r] = await tx`select app.auth_session_created_at(${session}::uuid, ${user}::uuid) as t`;
        return r?.['t'] as Date | null;
      });
    expect((await created(sessionId, userId))?.toISOString()).toBe('2026-01-02T03:04:05.678Z');
    expect(await created(sessionId, otherId)).toBeNull();
    expect(await created(randomUUID(), userId)).toBeNull();
  });

  it('is executable by app_api alone, and app_api still cannot read auth.sessions', async () => {
    const [r] = await owner`
      select has_function_privilege('app_api', p.oid, 'EXECUTE') as api,
             has_function_privilege('anon', p.oid, 'EXECUTE') as anon,
             has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated,
             has_function_privilege('service_role', p.oid, 'EXECUTE') as service_role,
             p.prosecdef as definer, p.proconfig as config
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'app' and p.proname = 'auth_session_created_at'`;
    expect(r).toMatchObject({
      api: true,
      anon: false,
      authenticated: false,
      service_role: false,
      definer: true,
      config: ['search_path=""'],
    });
    await expect(
      owner.begin(async (tx) => {
        await tx`SET LOCAL ROLE app_api`;
        return tx`select created_at from auth.sessions limit 1`;
      }),
    ).rejects.toThrow(/permission denied/);
  });
});
