import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { asApi, asApiRaw, owner, withWorker } from './support/db.js';
import {
  randomPhone,
  registerPhone,
  seedAccount,
  seedAuthSession,
  seedBranch,
  seedBranchIn,
  seedMember,
  seedStaff,
  seedStaffActor,
  seedVerifiedActor,
  type Actor,
  type Branch,
} from './support/fixtures.js';

// S03 part 2, Task 1: a push token is tied to the session that registered it (closes #186), the chooser's staff phone flag
// is reported per branch in /me, and a staff member's client cards in the organization are found at sign-in.

const accountCtx = (actor: Actor) => ({ orgId: '', branchId: '', actor: { ...actor, role: 'account' as const } });

/** The session registered through the function every sign-in calls, with the given proof. */
async function register(accountId: string, proof: 'code' | 'pin' = 'code'): Promise<string> {
  const id = await seedAuthSession(accountId);
  await asApiRaw((tx) => tx`select app.session_register_for(${accountId}::uuid, ${id}::uuid, ${proof})`);
  return id;
}

async function pushToken(accountId: string, sessionId: string | null): Promise<string> {
  const [r] = await owner`
    insert into app.device_push_tokens
      (account_id, installation_id, platform, transport, token_ciphertext, token_fingerprint, permission_state, state, session_id)
    values (${accountId}, ${randomUUID()}, 'android', 'expo', ${randomBytes(48)}, ${randomBytes(32)}, 'granted', 'active', ${sessionId})
    returning id`;
  return r!['id'] as string;
}

const mark = (accountId: string, b: Branch) =>
  owner`insert into app.account_branch_signouts (account_id, organization_id, branch_id, signed_out_at)
        values (${accountId}, ${b.orgId}, ${b.branchId}, clock_timestamp())`;

const tokenOk = (device: string, b: Branch) =>
  withWorker(async (tx) => (await tx`select app.push_token_branch_signed_in(${device}::uuid, ${b.branchId}::uuid) as r`)[0]!['r'] as boolean);

const label = (accountId: string, b: Branch, lang: string) =>
  withWorker(
    async (tx) => (await tx`select app.push_branch_label(${accountId}::uuid, ${b.branchId}::uuid, ${lang}) as r`)[0]!['r'] as string | null,
  );

const lookup = (actor: Actor) =>
  asApi(accountCtx(actor), async (tx) => (await tx`select app.admit_staff_client_branches() as n`)[0]!['n'] as number);

const nonBindEvents = async (accountId: string): Promise<number> =>
  (await owner`select count(*)::int as n from app.admission_events where account_id = ${accountId} and event_kind <> 'bind'`)[0]![
    'n'
  ] as number;

const bindEvents = async (accountId: string): Promise<number> =>
  (await owner`select count(*)::int as n from app.admission_events where account_id = ${accountId} and event_kind = 'bind'`)[0]!['n'] as number;

const liveBindings = async (accountId: string, b: Branch): Promise<number> =>
  (
    await owner`select count(*)::int as n from app.member_auth_bindings
                 where account_id = ${accountId} and branch_id = ${b.branchId} and revoked_at is null`
  )[0]!['n'] as number;

/** A client card at `b` for the phone, registered, and optionally bound to the account. */
async function card(b: Branch, phone: string, bindTo?: string): Promise<string> {
  const { memberId } = await seedMember(b, { phone });
  await registerPhone(b, memberId);
  if (bindTo !== undefined) {
    await owner`
      insert into app.member_auth_bindings
        (organization_id, branch_id, member_id, account_id, verified_phone_e164, phone_proof_revision, registry_revision, bound_at)
      values (${b.orgId}, ${b.branchId}, ${memberId}, ${bindTo}, ${phone}, 1, 1, now())`;
  }
  return memberId;
}

async function grantIn(b: Branch, staffId: string, role: string = 'trainer'): Promise<void> {
  await owner`
    insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
    values (${b.orgId}, ${b.branchId}, ${staffId}, ${role}, true, false)`;
}

/** Organization with branches A and B and a trainer with a live grant in A only. */
async function twoBranches() {
  const a = await seedBranch();
  const b = await seedBranchIn(a.orgId);
  const person = await seedStaffActor(a, 'trainer');
  return { a, b, person };
}

describe('app.push_token_branch_signed_in', () => {
  it('no marker → true for a token without a session', async () => {
    const { a, person } = await twoBranches();
    const t = await pushToken(person.accountId, null);
    expect(await tokenOk(t, a)).toBe(true);
  });

  it('null session at a marked branch is signed out', async () => {
    const { a, b, person } = await twoBranches();
    await grantIn(b, person.staffId!);
    await mark(person.accountId, a);
    const second = await register(person.accountId, 'code');

    const noSession = await pushToken(person.accountId, null);
    const oldSession = await pushToken(person.accountId, person.sessionId);
    const onSecond = await pushToken(person.accountId, second);
    expect(await tokenOk(noSession, a)).toBe(false);
    expect(await tokenOk(oldSession, a)).toBe(false);
    expect(await tokenOk(onSecond, a)).toBe(true);
    // the other branch has no marker
    expect(await tokenOk(noSession, b)).toBe(true);
  });

  it('a revoked, expired or old-epoch session is signed out at a marked branch', async () => {
    const { a, b, person } = await twoBranches();
    await grantIn(b, person.staffId!);
    await mark(person.accountId, a);

    const revoked = await register(person.accountId);
    const expired = await register(person.accountId);
    const oldEpoch = await register(person.accountId);
    const good = await register(person.accountId);
    const tRevoked = await pushToken(person.accountId, revoked);
    const tExpired = await pushToken(person.accountId, expired);
    const tOld = await pushToken(person.accountId, oldEpoch);
    const tGood = await pushToken(person.accountId, good);
    for (const t of [tRevoked, tExpired, tOld, tGood]) expect(await tokenOk(t, a)).toBe(true);

    await owner`update app.session_access set state = 'revoked' where id = ${revoked}`;
    await owner`update app.session_access
                   set signed_in_at = now() - interval '2 hours', expires_at = now() - interval '1 minute' where id = ${expired}`;
    // an old epoch: the account's epoch moves on, and only the newest session follows it
    await owner`update app.app_accounts set security_epoch = security_epoch + 1 where id = ${person.accountId}`;
    await owner`update app.session_access s set security_epoch = a.security_epoch
                  from app.app_accounts a where a.id = s.account_id and s.id = ${good}`;

    expect(await tokenOk(tRevoked, a)).toBe(false);
    expect(await tokenOk(tExpired, a)).toBe(false);
    expect(await tokenOk(tOld, a)).toBe(false);
    expect(await tokenOk(tGood, a)).toBe(true);
  });

  it('a session of another account, or an unknown device → false', async () => {
    const { a, person } = await twoBranches();
    const other = await twoBranches();
    await mark(person.accountId, a);
    const theirs = await register(other.person.accountId);
    const crossed = await pushToken(person.accountId, theirs);
    expect(await tokenOk(crossed, a)).toBe(false);
    expect(await tokenOk(randomUUID(), a)).toBe(false);
    // an unknown device is false even at a branch that has no marker anywhere
    expect(await tokenOk(randomUUID(), other.b)).toBe(false);
  });
});

describe('app.push_branch_label', () => {
  it('NULL for a person with one branch', async () => {
    const { a, person } = await twoBranches();
    expect(await label(person.accountId, a, 'he')).toBeNull();
  });

  it('the name for staff at A plus a client card at B, in the reader\'s language', async () => {
    const { a, b, person } = await twoBranches();
    await card(b, person.phone!, person.accountId);
    expect(await label(person.accountId, a, 'he')).toBe('סניף בדיקה');
    expect(await label(person.accountId, b, 'he')).toBe('סניף בדיקה שני');
    // no English name: the Hebrew one is the fallback; with one, 'en' reads it
    expect(await label(person.accountId, a, 'en')).toBe('סניף בדיקה');
    await owner`update app.branches set name_en = 'Branch A' where id = ${a.branchId}`;
    expect(await label(person.accountId, a, 'en')).toBe('Branch A');
    expect(await label(person.accountId, a, 'he')).toBe('סניף בדיקה');
  });

  it('an inactive member\'s branch counts', async () => {
    const a = await seedBranch();
    const b = await seedBranchIn(a.orgId);
    const person = await seedStaffActor(a, 'trainer');
    const { memberId } = await seedMember(b, { phone: person.phone!, active: false });
    await registerPhone(b, memberId);
    await owner`
      insert into app.member_auth_bindings
        (organization_id, branch_id, member_id, account_id, verified_phone_e164, phone_proof_revision, registry_revision, bound_at)
      values (${b.orgId}, ${b.branchId}, ${memberId}, ${person.accountId}, ${person.phone!}, 1, 1, now())`;
    expect(await label(person.accountId, a, 'he')).toBe('סניף בדיקה');
  });

  it('a branch with access off or a wrong staff phone does not count', async () => {
    const { a, b, person } = await twoBranches();
    await grantIn(b, person.staffId!);
    expect(await label(person.accountId, a, 'he')).toBe('סניף בדיקה');
    await owner`insert into app.staff_branch_access_off (organization_id, branch_id, staff_id)
                values (${b.orgId}, ${b.branchId}, ${person.staffId!})`;
    expect(await label(person.accountId, a, 'he')).toBeNull();
    await owner`delete from app.staff_branch_access_off where staff_id = ${person.staffId!}`;
    expect(await label(person.accountId, a, 'he')).toBe('סניף בדיקה');
    await owner`update app.staff_members set phone_e164 = ${randomPhone()} where id = ${person.staffId!}`;
    expect(await label(person.accountId, a, 'he')).toBeNull();
  });
});

describe('app.admit_staff_client_branches', () => {
  it('lookup binds only registered visible free cards in staff orgs', async () => {
    const { a, b, person } = await twoBranches();
    const memberId = await card(b, person.phone!);
    // the same phone as a client of another company is outside the person's organizations
    const p = await seedBranch();
    await card(p, person.phone!);

    expect(await lookup(person)).toBe(1);
    const [binding] = await owner`
      select member_id, branch_id, verified_phone_e164 from app.member_auth_bindings
       where account_id = ${person.accountId} and revoked_at is null`;
    expect(binding).toMatchObject({ member_id: memberId, branch_id: b.branchId, verified_phone_e164: person.phone });
    expect(await liveBindings(person.accountId, p)).toBe(0);
    expect(await liveBindings(person.accountId, a)).toBe(0);
    expect(await bindEvents(person.accountId)).toBe(1);

    // asked again: the card is bound already, nothing more is written
    expect(await lookup(person)).toBe(0);
    expect(await bindEvents(person.accountId)).toBe(1);
    expect(await nonBindEvents(person.accountId)).toBe(0);
  });

  it('an account with no live staff role gets 0', async () => {
    const b = await seedBranch();
    const plain = await seedVerifiedActor();
    await card(b, plain.phone);
    expect(await lookup(plain)).toBe(0);
    expect(await liveBindings(plain.accountId, b)).toBe(0);

    // a staff row whose grant is revoked is not a live role
    const staff = await seedStaffActor(b, 'trainer');
    const other = await seedBranchIn(b.orgId);
    await card(other, staff.phone!);
    await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${staff.staffId!}`;
    expect(await lookup(staff)).toBe(0);
  });

  it('a branch where the person already holds a staff grant (access off) is not bound', async () => {
    const { b, person } = await twoBranches();
    await grantIn(b, person.staffId!);
    await owner`insert into app.staff_branch_access_off (organization_id, branch_id, staff_id)
                values (${b.orgId}, ${b.branchId}, ${person.staffId!})`;
    await card(b, person.phone!);
    expect(await lookup(person)).toBe(0);
    expect(await bindEvents(person.accountId)).toBe(0);
    expect(await liveBindings(person.accountId, b)).toBe(0);
  });

  describe('lookup never raises and never writes pending_check', () => {
    const cases: Array<[string, (b: Branch, memberId: string, person: Actor & { phone: string | null }) => Promise<void>]> = [
      [
        'a hidden card',
        async (b, memberId) => {
          const staff = await seedStaff(b.orgId);
          await owner`update app.member_records set hidden_at = now(), hidden_staff_id = ${staff}, active = false,
                             activity_changed_at = now() where id = ${memberId}`;
        },
      ],
      [
        'a revoked card',
        async (_b, memberId) => {
          await owner`update app.member_records set admission_state = 'revoked' where id = ${memberId}`;
        },
      ],
      [
        'a revoked binding of this account',
        async (b, memberId, person) => {
          await owner`
            insert into app.member_auth_bindings
              (organization_id, branch_id, member_id, account_id, verified_phone_e164, phone_proof_revision, registry_revision,
               bound_at, revoked_at, revocation_reason)
            values (${b.orgId}, ${b.branchId}, ${memberId}, ${person.accountId}, ${person.phone!}, 1, 1, now(), now(), 'test')`;
        },
      ],
      [
        'a card bound to another account',
        async (b, memberId, person) => {
          const other = await seedAccount();
          await owner`
            insert into app.member_auth_bindings
              (organization_id, branch_id, member_id, account_id, verified_phone_e164, phone_proof_revision, registry_revision, bound_at)
            values (${b.orgId}, ${b.branchId}, ${memberId}, ${other}, ${person.phone!}, 1, 1, now())`;
        },
      ],
      [
        'no registry row',
        async (_b, memberId) => {
          await owner`delete from app.phone_registry where member_id = ${memberId}`;
        },
      ],
      [
        'a session with no current proof',
        async (_b, _memberId, person) => {
          await owner`update app.session_access set phone_proof_revision = 0 where id = ${person.sessionId}`;
        },
      ],
    ];
    for (const [name, mutate] of cases) {
      it(name, async () => {
        const { b, person } = await twoBranches();
        const memberId = await card(b, person.phone!);
        await mutate(b, memberId, person);
        const before = await nonBindEvents(person.accountId);
        const bindsBefore = await bindEvents(person.accountId);
        const bindingsBefore = await liveBindings(person.accountId, b);

        expect(await lookup(person)).toBe(0);
        expect(await nonBindEvents(person.accountId)).toBe(before);
        expect(await bindEvents(person.accountId)).toBe(bindsBefore);
        expect(await liveBindings(person.accountId, b)).toBe(bindingsBefore);
      });
    }

    it('a call with no actor context returns 0', async () => {
      const [r] = await asApiRaw((tx) => tx`select app.admit_staff_client_branches() as n`);
      expect(r!['n']).toBe(0);
    });
  });
});

describe('app.me_branches', () => {
  it('me_branches keeps every existing key and adds staff_phone_ok', async () => {
    const { a, b, person } = await twoBranches();
    await owner`update app.branches set name_en = 'Branch A' where id = ${a.branchId}`;
    await card(b, person.phone!, person.accountId);
    const entries = await asApi(
      accountCtx(person),
      async (tx) => (await tx`select app.me_branches() as r`)[0]!['r'] as Array<Record<string, unknown>>,
    );
    const at = (br: Branch) => entries.find((e) => e['branch_id'] === br.branchId)!;

    expect(entries).toHaveLength(2);
    expect(at(a)).toMatchObject({
      signed_out: false,
      branch_name_he: 'סניף בדיקה',
      branch_name_en: 'Branch A',
      staff_roles: ['trainer'],
      staff_id: person.staffId,
      staff_access_off: false,
      staff_phone_ok: true,
    });
    expect(Array.isArray(at(a)['role_permissions'])).toBe(true);
    expect(at(a)['staff_display_name']).toBeDefined();

    // a member-only entry has no staff_phone_ok key
    expect(at(b)['admission']).toBe('admitted');
    expect('staff_phone_ok' in at(b)).toBe(false);
    expect(at(b)['staff_id']).toBeUndefined();
  });

  it('a staff phone that is not the verified phone gives false', async () => {
    const { a, person } = await twoBranches();
    await owner`update app.staff_members set phone_e164 = ${randomPhone()} where id = ${person.staffId!}`;
    const entries = await asApi(
      accountCtx(person),
      async (tx) => (await tx`select app.me_branches() as r`)[0]!['r'] as Array<Record<string, unknown>>,
    );
    expect(entries.find((e) => e['branch_id'] === a.branchId)!['staff_phone_ok']).toBe(false);
  });

  it('a staff row with no phone gives false', async () => {
    const a = await seedBranch();
    const person = await seedStaffActor(a, 'trainer', { staffPhone: null });
    const entries = await asApi(
      accountCtx(person),
      async (tx) => (await tx`select app.me_branches() as r`)[0]!['r'] as Array<Record<string, unknown>>,
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]!['staff_phone_ok']).toBe(false);
  });
});

describe('grants', () => {
  it('the worker may call the two push functions, the API the lookup', async () => {
    const [r] = await owner`
      select has_function_privilege('app_worker', 'app.push_token_branch_signed_in(uuid, uuid)', 'execute') as tok,
             has_function_privilege('app_worker', 'app.push_branch_label(uuid, uuid, text)', 'execute') as lab,
             has_function_privilege('app_api', 'app.push_token_branch_signed_in(uuid, uuid)', 'execute') as tok_api,
             has_function_privilege('app_api', 'app.push_branch_label(uuid, uuid, text)', 'execute') as lab_api,
             has_function_privilege('app_api', 'app.admit_staff_client_branches()', 'execute') as lookup_api,
             has_function_privilege('app_worker', 'app.admit_staff_client_branches()', 'execute') as lookup_worker`;
    expect(r).toMatchObject({ tok: true, lab: true, tok_api: false, lab_api: false, lookup_api: true, lookup_worker: false });
  });
});
