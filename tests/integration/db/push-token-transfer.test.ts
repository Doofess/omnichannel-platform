import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { asApi, asApiRaw, expectRule, expectSqlState, owner, withWorker } from './support/db.js';
import { seedAccount, seedSession, type Actor } from './support/fixtures.js';

async function account(): Promise<Actor> {
  const accountId = await seedAccount();
  return { accountId, sessionId: await seedSession(accountId), role: 'account' };
}

async function device(accountId: string, installation: string, fingerprint: Buffer, state = 'active'): Promise<string> {
  const [r] = await owner`
    insert into app.device_push_tokens
      (account_id, installation_id, platform, transport, token_ciphertext, token_fingerprint, permission_state, state)
    values (${accountId}, ${installation}, 'android', 'expo', ${randomBytes(48)}, ${fingerprint}, 'granted', ${state})
    returning id`;
  return r?.['id'] as string;
}
async function stateOf(id: string): Promise<{ state: string; version: number; revoked: boolean }> {
  const [r] = await owner`select state, version::int as version, revoked_at is not null as revoked from app.device_push_tokens where id = ${id}`;
  return r as unknown as { state: string; version: number; revoked: boolean };
}
const transfer = (actor: Actor, fp: Buffer, installation: string) =>
  asApi({ orgId: '', branchId: '', actor }, async (tx) => {
    const [r] = await tx`select app.transfer_push_token(${fp}, ${installation}) as n`;
    return r?.['n'] as number;
  });

describe('app.transfer_push_token', () => {
  it('revokes only an active row of another account with this fingerprint and installation', async () => {
    const me = await account();
    const them = await account();
    const installation = randomUUID();
    const fp = randomBytes(32);
    const target = await device(them.accountId, installation, fp);
    const otherInstallation = await device(them.accountId, randomUUID(), randomBytes(32));
    const otherFingerprint = await device(them.accountId, randomUUID(), randomBytes(32));
    const ownRow = await device(me.accountId, randomUUID(), randomBytes(32));

    expect(await transfer(me, fp, installation)).toBe(1);

    expect(await stateOf(target)).toMatchObject({ state: 'revoked', version: 2, revoked: true });
    for (const id of [otherInstallation, otherFingerprint, ownRow]) {
      expect(await stateOf(id)).toMatchObject({ state: 'active', version: 1, revoked: false });
    }
  });

  it('leaves a row of another installation alone and revokes nothing', async () => {
    const me = await account();
    const them = await account();
    const fp = randomBytes(32);
    const id = await device(them.accountId, randomUUID(), fp);
    expect(await transfer(me, fp, randomUUID())).toBe(0);
    expect(await stateOf(id)).toMatchObject({ state: 'active', version: 1 });
  });

  it('never touches the caller own row or a row that is not active', async () => {
    const me = await account();
    const them = await account();
    const installation = randomUUID();
    const fp = randomBytes(32);
    const mine = await device(me.accountId, installation, fp);
    const gone = await device(them.accountId, installation, fp, 'revoked');
    expect(await transfer(me, fp, installation)).toBe(0);
    expect((await stateOf(mine)).state).toBe('active');
    expect((await stateOf(gone)).state).toBe('revoked');
  });

  it('refuses a session without an account context (FORBIDDEN)', async () => {
    await expectRule(
      asApiRaw((tx) => tx`select app.transfer_push_token(${randomBytes(32)}, ${randomUUID()})`),
      'FORBIDDEN',
    );
  });

  it('refuses an account context whose session is not live (FORBIDDEN)', async () => {
    const me = await account();
    const them = await account();
    const installation = randomUUID();
    const fp = randomBytes(32);
    const id = await device(them.accountId, installation, fp);
    await owner`update app.session_access set state = 'revoked' where id = ${me.sessionId}`;
    await expectRule(transfer(me, fp, installation), 'FORBIDDEN');
    expect((await stateOf(id)).state).toBe('active');
  });

  it('is not executable by app_worker (42501)', async () => {
    await expectSqlState(
      withWorker((tx) => tx`select app.transfer_push_token(${randomBytes(32)}, ${randomUUID()})`),
      '42501',
    );
  });

  it('is not executable by PUBLIC', async () => {
    const [r] = await owner`
      select has_function_privilege('public', 'app.transfer_push_token(bytea, uuid)', 'EXECUTE') as pub,
             has_function_privilege('app_api', 'app.transfer_push_token(bytea, uuid)', 'EXECUTE') as api`;
    expect(r).toMatchObject({ pub: false, api: true });
  });
});
