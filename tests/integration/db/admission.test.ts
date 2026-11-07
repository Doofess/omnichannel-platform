import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { asApi, asApiRaw, expectRule, owner } from './support/db.js';
import {
  randomPhone,
  registerPhone,
  seedBranch,
  seedBranchIn,
  seedMember,
  seedVerifiedActor,
  type Actor,
  type Branch,
} from './support/fixtures.js';

type Admission = {
  state: 'pending' | 'admitted' | 'revoked';
  member_id?: string;
  member_active?: boolean;
  branch_whatsapp_phone_e164: string;
};

const UUID_IN_TEXT = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/** The admission check as the API runs it: role app_api, account context for the branch. */
function admit(actor: Actor, b: Branch, branchId = b.branchId): Promise<Admission> {
  return asApi({ orgId: b.orgId, branchId: b.branchId, actor }, async (tx) => {
    const [r] = await tx`select app.admit_account(${branchId}::uuid) as r`;
    return r?.['r'] as Admission;
  });
}

/** A member of the branch whose phone is in the registry. */
async function registered(b: Branch, phone = randomPhone()) {
  const { memberId } = await seedMember(b, { phone });
  const registryId = await registerPhone(b, memberId);
  return { memberId, registryId, phone };
}

/**
 * One live account holds a verified phone (app_accounts_verified_phone_live_key), so a second claimant of a member's
 * phone exists only after the first account's phone changed: its binding to the member stays.
 */
async function movePhoneAway(accountId: string): Promise<void> {
  await owner`update app.app_accounts set verified_phone_e164 = ${randomPhone()} where id = ${accountId}`;
}

async function liveBindings(b: Branch, accountId: string) {
  return owner`select member_id, phone_proof_revision::int as proof, registry_revision::int as registry
    from app.member_auth_bindings
    where organization_id = ${b.orgId} and branch_id = ${b.branchId} and account_id = ${accountId} and revoked_at is null`;
}
async function events(b: Branch, accountId: string) {
  return owner`select event_kind, actor_role, actor_user_id, actor_session_id, member_id, registry_id
    from app.admission_events where organization_id = ${b.orgId} and branch_id = ${b.branchId}
      and account_id = ${accountId} order by created_at, id`;
}

describe('app.admit_account: the caller', () => {
  it('rejects an account without a verified phone: PHONE_NOT_VERIFIED', async () => {
    const b = await seedBranch();
    const actor = await seedVerifiedActor();
    await owner`update app.app_accounts set verified_phone_e164 = null, phone_verified_at = null where id = ${actor.accountId}`;
    await expectRule(admit(actor, b), 'PHONE_NOT_VERIFIED');
  });

  it('rejects a session behind the account phone proof revision: PHONE_NOT_VERIFIED', async () => {
    const b = await seedBranch();
    const m = await registered(b);
    const actor = await seedVerifiedActor(m.phone);
    await owner`update app.app_accounts set phone_proof_revision = 2 where id = ${actor.accountId}`;
    await expectRule(admit(actor, b), 'PHONE_NOT_VERIFIED');
    expect(await liveBindings(b, actor.accountId)).toHaveLength(0);
    // the session catches up (a fresh proof on that session): now it binds
    await owner`update app.session_access set phone_proof_revision = 2 where id = ${actor.sessionId}`;
    expect((await admit(actor, b)).state).toBe('admitted');
  });

  it('rejects a recovery-locked account: RECOVERY_IN_PROGRESS, and nothing is bound', async () => {
    const b = await seedBranch();
    const m = await registered(b);
    const actor = await seedVerifiedActor(m.phone);
    await owner`update app.app_accounts set access_state = 'recovery_locked' where id = ${actor.accountId}`;
    await expectRule(admit(actor, b), 'RECOVERY_IN_PROGRESS');
    expect(await liveBindings(b, actor.accountId)).toHaveLength(0);
  });

  it('rejects a revoked session, a stale epoch and a disabled account: UNAUTHENTICATED', async () => {
    const b = await seedBranch();
    const m = await registered(b);
    const revoked = await seedVerifiedActor(m.phone);
    await owner`update app.session_access set state = 'revoked' where id = ${revoked.sessionId}`;
    await expectRule(admit(revoked, b), 'UNAUTHENTICATED');
    // The caller is judged before the phone, and one live account holds a phone (app_accounts_verified_phone_live_key),
    // so the others hold a phone of their own.
    const stale = await seedVerifiedActor();
    await owner`update app.app_accounts set security_epoch = 1 where id = ${stale.accountId}`;
    await expectRule(admit(stale, b), 'UNAUTHENTICATED');
    const disabled = await seedVerifiedActor();
    await owner`update app.app_accounts set access_state = 'disabled' where id = ${disabled.accountId}`;
    await expectRule(admit(disabled, b), 'UNAUTHENTICATED');
    // another account's session id
    const foreign = { ...(await seedVerifiedActor()), sessionId: (await seedVerifiedActor()).sessionId };
    await expectRule(admit(foreign, b), 'UNAUTHENTICATED');
  });

  it('takes the account from the context only: no context is UNAUTHENTICATED', async () => {
    const b = await seedBranch();
    await expectRule(
      asApiRaw(async (tx) => tx`select app.admit_account(${b.branchId}::uuid)`),
      'UNAUTHENTICATED',
    );
  });

  it('is executable by app_api only, security definer with an empty search_path', async () => {
    const [r] = await owner`
      select has_function_privilege('app_api', 'app.admit_account(uuid)', 'EXECUTE') as api,
             has_function_privilege('anon', 'app.admit_account(uuid)', 'EXECUTE') as anon,
             has_function_privilege('authenticated', 'app.admit_account(uuid)', 'EXECUTE') as authenticated,
             has_function_privilege('service_role', 'app.admit_account(uuid)', 'EXECUTE') as service_role,
             p.prosecdef as definer, p.proconfig as config
      from pg_proc p where p.oid = 'app.admit_account(uuid)'::regprocedure`;
    expect(r).toMatchObject({ api: true, anon: false, authenticated: false, service_role: false, definer: true });
    expect(r?.['config']).toContain('search_path=""');
  });
});

describe('app.admit_account: lookup', () => {
  it('an unknown branch is NOT_FOUND', async () => {
    const b = await seedBranch();
    const actor = await seedVerifiedActor();
    await expectRule(admit(actor, b, randomUUID()), 'NOT_FOUND');
  });

  it('an unlisted phone is pending with no member id, and the check is recorded', async () => {
    const b = await seedBranch();
    const actor = await seedVerifiedActor();
    const r = await admit(actor, b);
    expect(r.state).toBe('pending');
    expect(r).not.toHaveProperty('member_id');
    expect(r.branch_whatsapp_phone_e164).toBe('+972500000001');
    expect(await liveBindings(b, actor.accountId)).toHaveLength(0);
    expect(await events(b, actor.accountId)).toEqual([
      expect.objectContaining({
        event_kind: 'pending_check',
        actor_role: 'member',
        actor_user_id: actor.accountId,
        actor_session_id: actor.sessionId,
        member_id: null,
      }),
    ]);
  });

  it('pending reveals nothing about a phone registered in another branch or organization', async () => {
    const b = await seedBranch();
    const sameOrg = await seedBranchIn(b.orgId);
    const otherOrg = await seedBranch();
    const phone = randomPhone();
    await registered(sameOrg, phone);
    await registered(otherOrg, phone);
    const actor = await seedVerifiedActor(phone);
    const withRegistry = await admit(actor, b);
    const empty = await admit(await seedVerifiedActor(), b);
    expect(withRegistry).toEqual(empty);
    expect(withRegistry.state).toBe('pending');
    expect(await liveBindings(sameOrg, actor.accountId)).toHaveLength(0);
    expect(await liveBindings(otherOrg, actor.accountId)).toHaveLength(0);
  });

  it('a registered phone binds: admitted with the member, revisions and a bind event', async () => {
    const b = await seedBranch();
    const m = await registered(b);
    const actor = await seedVerifiedActor(m.phone);
    await owner`update app.phone_registry set revision = 3 where id = ${m.registryId}`;
    const r = await admit(actor, b);
    expect(r).toMatchObject({ state: 'admitted', member_id: m.memberId, member_active: true });
    expect(await liveBindings(b, actor.accountId)).toEqual([{ member_id: m.memberId, proof: 1, registry: 3 }]);
    expect(await events(b, actor.accountId)).toEqual([
      expect.objectContaining({
        event_kind: 'bind',
        actor_role: 'member',
        actor_user_id: actor.accountId,
        actor_session_id: actor.sessionId,
        member_id: m.memberId,
        registry_id: m.registryId,
      }),
    ]);
  });

  it('reports member_active=false for an inactive member', async () => {
    const b = await seedBranch();
    const phone = randomPhone();
    const { memberId } = await seedMember(b, { active: false, phone });
    await registerPhone(b, memberId);
    const actor = await seedVerifiedActor(phone);
    expect(await admit(actor, b)).toMatchObject({ state: 'admitted', member_id: memberId, member_active: false });
  });

  it('is idempotent: a second call returns admitted and adds no binding or event', async () => {
    const b = await seedBranch();
    const m = await registered(b);
    const actor = await seedVerifiedActor(m.phone);
    const first = await admit(actor, b);
    const second = await admit(actor, b);
    expect(second).toEqual(first);
    expect(await liveBindings(b, actor.accountId)).toHaveLength(1);
    expect((await events(b, actor.accountId)).map((e) => e['event_kind'])).toEqual(['bind']);
  });

  it('a revoked binding is revoked and is not bound again', async () => {
    const b = await seedBranch();
    const m = await registered(b);
    const actor = await seedVerifiedActor(m.phone);
    await admit(actor, b);
    await owner`update app.member_auth_bindings set revoked_at = now(), revocation_reason = 'test'
      where account_id = ${actor.accountId}`;
    const r = await admit(actor, b);
    expect(r.state).toBe('revoked');
    expect(r).not.toHaveProperty('member_id');
    expect(await liveBindings(b, actor.accountId)).toHaveLength(0);
  });

  it('a revoked member is not re-admitted through a new account, and that looks like pending', async () => {
    const b = await seedBranch();
    const m = await registered(b);
    const first = await seedVerifiedActor(m.phone);
    await admit(first, b);
    await owner`update app.member_auth_bindings set revoked_at = now(), revocation_reason = 'test'
      where account_id = ${first.accountId}`;
    await owner`update app.member_records set admission_state = 'revoked' where id = ${m.memberId}`;
    await movePhoneAway(first.accountId); // one live account holds a phone: the first gives it up before the second takes it
    const second = await seedVerifiedActor(m.phone);
    const r = await admit(second, b);
    expect(r).toEqual(await admit(await seedVerifiedActor(), b));
    expect(r.state).toBe('pending');
    expect(await liveBindings(b, second.accountId)).toHaveLength(0);
  });
});

describe('app.admit_account: same-phone race', () => {
  it('a second account that later takes the phone loses with IDENTITY_BINDING_CONFLICT (no id in the message)', async () => {
    const b = await seedBranch();
    const m = await registered(b);
    const a = await seedVerifiedActor(m.phone);

    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let bound!: () => void;
    const firstBound = new Promise<void>((r) => (bound = r));
    const winner = asApi({ orgId: b.orgId, branchId: b.branchId, actor: a }, async (tx) => {
      const [r] = await tx`select app.admit_account(${b.branchId}::uuid) as r`;
      bound();
      await gate; // hold the locks until the loser is waiting
      return r?.['r'] as Admission;
    });
    await firstBound;
    // The winner holds the account, registry and member rows, so a revocation cannot slip in between.
    for (const row of [
      owner`select 1 from app.app_accounts where id = ${a.accountId} for no key update nowait`,
      owner`select 1 from app.phone_registry where id = ${m.registryId} for no key update nowait`,
      owner`select 1 from app.member_records where id = ${m.memberId} for no key update nowait`,
    ]) {
      await expect(row).rejects.toMatchObject({ code: '55P03' });
    }
    release();
    expect((await winner).state).toBe('admitted');

    // Two live accounts cannot hold one phone at once, so the claim comes after the first account's phone changed.
    await movePhoneAway(a.accountId);
    const c = await seedVerifiedActor(m.phone);
    const out = await admit(c, b).then(
      (v) => ({ ok: true as const, v }),
      (e: unknown) => ({ ok: false as const, e }),
    );
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.e).toMatchObject({ code: 'P0001', message: 'IDENTITY_BINDING_CONFLICT' });
    const text = JSON.stringify(out.e, Object.getOwnPropertyNames(out.e));
    expect(text).not.toContain(m.memberId);
    expect(text).not.toContain(a.accountId);
    expect(String((out.e as Error).message)).not.toMatch(UUID_IN_TEXT);
    expect(await liveBindings(b, c.accountId)).toHaveLength(0);
    expect(await liveBindings(b, a.accountId)).toHaveLength(1);
  });

  it('several simultaneous admissions of one account bind the member once', async () => {
    // Two accounts cannot hold one phone at once (app_accounts_verified_phone_live_key), so the race is the one account's.
    const b = await seedBranch();
    const m = await registered(b);
    const claimant = await seedVerifiedActor(m.phone);
    const results = await Promise.allSettled([1, 2, 3, 4].map(() => admit(claimant, b)));
    expect(results.every((r) => r.status === 'fulfilled' && r.value.state === 'admitted')).toBe(true);
    const [count] = await owner`select count(*)::int as n from app.member_auth_bindings
      where member_id = ${m.memberId} and revoked_at is null`;
    expect(count?.['n']).toBe(1);
  });

  it('a later claim by another account conflicts as well', async () => {
    const b = await seedBranch();
    const m = await registered(b);
    const first = await seedVerifiedActor(m.phone);
    await admit(first, b);
    await movePhoneAway(first.accountId);
    await expectRule(admit(await seedVerifiedActor(m.phone), b), 'IDENTITY_BINDING_CONFLICT');
  });
});
