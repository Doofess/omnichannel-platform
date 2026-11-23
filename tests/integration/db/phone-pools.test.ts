import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import { afterEach, describe, expect, it } from 'vitest';
import { asApi, asApiRaw, connect, expectRule, owner } from './support/db.js';
import {
  type Branch,
  assignTrainer,
  deskReference,
  linkCouple,
  managerActor,
  nextClientNumber,
  operatorActor,
  randomPhone,
  registerPhone,
  seedAuthUser,
  seedBranch,
  seedBranchIn,
  seedCouplesPackage,
  seedImportBatch,
  seedMember,
  seedMemberActor,
  seedPackage,
  seedProvider,
  seedStaff,
  seedStaffActor,
  seedVerifiedActor,
} from './support/fixtures.js';

// D500: within a branch a phone number is in the member pool or the staff pool, never both. The guard is
// app.guard_phone_one_kind (per branch); app.member_hide_for_staff and app.member_restore hide and bring back a client
// card; a hidden card is not the member's own access, not a sign-in, not in /me.

async function twoBranches(): Promise<{ a: Branch; b: Branch }> {
  const a = await seedBranch();
  const b = await seedBranchIn(a.orgId);
  return { a, b };
}

const grant = (b: Branch, staffId: string, role = 'trainer') =>
  owner`
    insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
    values (${b.orgId}, ${b.branchId}, ${staffId}, ${role}, true, true)`;

const switchOff = (b: Branch, staffId: string) =>
  owner`
    insert into app.staff_branch_access_off (organization_id, branch_id, staff_id)
    values (${b.orgId}, ${b.branchId}, ${staffId})`;

const switchOn = (b: Branch, staffId: string) =>
  owner`delete from app.staff_branch_access_off where branch_id = ${b.branchId} and staff_id = ${staffId}`;

/** A staff member of the organization holding a live grant in the branch, with the phone. */
async function staffIn(b: Branch, phone: string): Promise<string> {
  const staffId = await seedStaff(b.orgId, phone);
  await grant(b, staffId);
  return staffId;
}

const hide = async (b: Branch, memberId: string, staffId: string): Promise<void> => {
  const actor = await managerActor(b);
  await asApi({ orgId: b.orgId, branchId: b.branchId, actor }, (tx) => tx`select app.member_hide_for_staff(${memberId}, ${staffId})`);
};

/** D501: a linked card cannot be hidden through the function any more. The backstop tests set that state as the owner
 * (the hidden-column guard refuses only app_api), with the same columns app.member_hide_for_staff writes. */
const hideLinked = (memberId: string, staffId: string) =>
  owner`update app.member_records set hidden_at = now(), hidden_staff_id = ${staffId}, active = false, activity_changed_at = now()
        where id = ${memberId}`;

const restore = async (b: Branch, memberId: string): Promise<number> => {
  const actor = await managerActor(b);
  const rows = await asApi(
    { orgId: b.orgId, branchId: b.branchId, actor },
    (tx) => tx`select app.member_restore(${memberId}) as days`,
  );
  return rows[0]?.['days'] as number;
};

/** Moves the pause back: hidden_at becomes `days` local calendar days (Asia/Jerusalem) before now. */
const backdate = (memberId: string, days: number) =>
  owner`
    update app.member_records
       set hidden_at = ((pg_catalog.now() at time zone 'Asia/Jerusalem') - make_interval(days => ${days}))
                       at time zone 'Asia/Jerusalem'
     where id = ${memberId}`;

/** A local (Asia/Jerusalem) date `offset` days from today, as text. */
async function localDay(offset: number): Promise<string> {
  const [r] = await owner`
    select to_char((now() at time zone 'Asia/Jerusalem')::date + ${offset}::integer, 'YYYY-MM-DD') as d`;
  return r?.['d'] as string;
}

const expiry = async (packageId: string): Promise<string> => {
  const [r] = await owner`select expires_on::text as d from app.workout_packages where id = ${packageId}`;
  return r?.['d'] as string;
};

describe('phone pools: the per-branch guard', () => {
  it('a client of one branch may be staff of another', async () => {
    const { a, b } = await twoBranches();
    const phone = randomPhone();
    await seedMember(a, { phone });
    const staffId = await seedStaff(a.orgId, phone);
    await grant(b, staffId);
    expect(await owner`select 1 from app.staff_role_grants where staff_id = ${staffId} and branch_id = ${b.branchId}`).toHaveLength(1);
    // the same person cannot be staff in the branch where they are a live client
    await expectRule(grant(a, staffId), 'PHONE_IS_CLIENT');
  });

  it('a new grant in the branch of a live client is refused with PHONE_IS_CLIENT', async () => {
    const { a } = await twoBranches();
    const phone = randomPhone();
    await seedMember(a, { phone });
    const staffId = await seedStaff(a.orgId, phone);
    await expectRule(grant(a, staffId), 'PHONE_IS_CLIENT');
    expect(await owner`select 1 from app.staff_role_grants where staff_id = ${staffId}`).toHaveLength(0);
  });

  it('a revoked grant coming back to life is checked like a new one', async () => {
    const { a } = await twoBranches();
    const phone = randomPhone();
    const staffId = await staffIn(a, phone);
    await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${staffId}`;
    await seedMember(a, { phone });
    await expectRule(owner`update app.staff_role_grants set revoked_at = null where staff_id = ${staffId}`, 'PHONE_IS_CLIENT');
  });

  it('after member_hide_for_staff the same grant goes in, the card is inactive, hidden and its membership date unchanged', async () => {
    const { a } = await twoBranches();
    const phone = randomPhone();
    const { memberId } = await seedMember(a, { phone });
    await owner`update app.member_records set membership_expires_on = '2027-06-30' where id = ${memberId}`;
    const staffId = await seedStaff(a.orgId, phone);
    await expectRule(grant(a, staffId), 'PHONE_IS_CLIENT');

    await hide(a, memberId, staffId);
    await grant(a, staffId);

    const [m] = await owner`
      select active, hidden_at is not null as hidden, hidden_staff_id, membership_expires_on::text as expires
        from app.member_records where id = ${memberId}`;
    expect(m).toMatchObject({ active: false, hidden: true, hidden_staff_id: staffId, expires: '2027-06-30' });
    const [log] = await owner`
      select count(*)::int as n from app.audit_log where subject_id = ${memberId} and action = 'member.hidden_for_staff'`;
    expect(log?.['n']).toBe(1);

    // hiding again is a no-op: no second audit row
    await hide(a, memberId, staffId);
    const [log2] = await owner`
      select count(*)::int as n from app.audit_log where subject_id = ${memberId} and action = 'member.hidden_for_staff'`;
    expect(log2?.['n']).toBe(1);
  });

  it('a live member insert whose phone is in the branch staff pool is refused with PHONE_IS_STAFF; with access off it goes in', async () => {
    const { a, b } = await twoBranches();
    const phone = randomPhone();
    const staffId = await staffIn(a, phone);
    await expectRule(seedMember(a, { phone }), 'PHONE_IS_STAFF');
    // another branch's staff pool does not count
    await seedMember(b, { phone });
    await switchOff(a, staffId);
    await seedMember(a, { phone });
    expect(await owner`select 1 from app.member_records where branch_id = ${a.branchId} and phone_e164 = ${phone}`).toHaveLength(1);
  });

  it('a staff row with no live grant in the branch is not in its pool; a disabled one is not either', async () => {
    const { a } = await twoBranches();
    const noGrant = randomPhone();
    await seedStaff(a.orgId, noGrant);
    await seedMember(a, { phone: noGrant });
    const disabled = randomPhone();
    const staffId = await staffIn(a, disabled);
    await owner`update app.staff_members set state = 'disabled' where id = ${staffId}`;
    await seedMember(a, { phone: disabled });
    // re-enabling the disabled staff row is checked: its grant is live and the phone is a live client
    await expectRule(owner`update app.staff_members set state = 'active' where id = ${staffId}`, 'PHONE_IS_CLIENT');
  });

  it('turning access on (deleting the access-off row) while the phone is a live client is refused with PHONE_IS_CLIENT', async () => {
    const { a } = await twoBranches();
    const phone = randomPhone();
    const staffId = await staffIn(a, phone);
    await switchOff(a, staffId);
    const { memberId } = await seedMember(a, { phone });
    await expectRule(switchOn(a, staffId), 'PHONE_IS_CLIENT');
    expect(await owner`select 1 from app.staff_branch_access_off where staff_id = ${staffId}`).toHaveLength(1);
    // once the card is hidden, access may go on
    await hide(a, memberId, staffId);
    await switchOn(a, staffId);
    expect(await owner`select 1 from app.staff_branch_access_off where staff_id = ${staffId}`).toHaveLength(0);
  });
});

describe('phone pools: restoring a hidden card', () => {
  it('member_restore shifts unexpired package expiry by the hidden days and leaves expired packages', async () => {
    const { a } = await twoBranches();
    const phone = randomPhone();
    const { memberId } = await seedMember(a, { phone });
    const staffId = await seedStaff(a.orgId, phone);
    const future = await seedPackage(a, memberId, { count: 5, expiresOn: await localDay(5) });
    const old = await seedPackage(a, memberId, { count: 5, expiresOn: await localDay(-12) });
    const open = await seedPackage(a, memberId, { count: 5 });
    await hide(a, memberId, staffId);
    await backdate(memberId, 10);

    expect(await restore(a, memberId)).toBe(10);

    expect(await expiry(future)).toBe(await localDay(15));
    expect(await expiry(old)).toBe(await localDay(-12));
    expect(await expiry(open)).toBeNull();
    const [m] = await owner`select active, hidden_at, hidden_staff_id from app.member_records where id = ${memberId}`;
    expect(m).toMatchObject({ active: false, hidden_at: null, hidden_staff_id: null });
    const [log] = await owner`
      select count(*)::int as n from app.audit_log where subject_id = ${memberId} and action = 'member.restored'`;
    expect(log?.['n']).toBe(1);
  });

  it('a receptionist (members.register) restores a card and its package expiry moves too', async () => {
    const { a } = await twoBranches();
    const phone = randomPhone();
    const { memberId } = await seedMember(a, { phone });
    const staffId = await seedStaff(a.orgId, phone);
    const future = await seedPackage(a, memberId, { count: 5, expiresOn: await localDay(5) });
    await hide(a, memberId, staffId);
    await backdate(memberId, 4);
    const receptionist = await seedStaffActor(a, 'receptionist', { write: true });

    const rows = await asApi(
      { orgId: a.orgId, branchId: a.branchId, actor: receptionist },
      (tx) => tx`select app.member_restore(${memberId}) as days`,
    );
    expect(rows[0]?.['days']).toBe(4);
    expect(await expiry(future)).toBe(await localDay(9));
  });

  it('hide, restore, hide, restore counts each pause once', async () => {
    const { a } = await twoBranches();
    const phone = randomPhone();
    const { memberId } = await seedMember(a, { phone });
    const staffId = await seedStaff(a.orgId, phone);
    const live = await seedPackage(a, memberId, { count: 5, expiresOn: await localDay(20) });
    const expired = await seedPackage(a, memberId, { count: 5, expiresOn: await localDay(-30) });

    await hide(a, memberId, staffId);
    await backdate(memberId, 10);
    expect(await restore(a, memberId)).toBe(10);
    expect(await expiry(live)).toBe(await localDay(30));

    await hide(a, memberId, staffId);
    await backdate(memberId, 4);
    expect(await restore(a, memberId)).toBe(4);
    expect(await expiry(live)).toBe(await localDay(34));
    expect(await expiry(expired)).toBe(await localDay(-30));
  });

  it('restoring a card whose phone is in the branch staff pool is refused with PHONE_IS_STAFF; a card that is not hidden restores nothing', async () => {
    const { a } = await twoBranches();
    const phone = randomPhone();
    const { memberId } = await seedMember(a, { phone });
    const staffId = await seedStaff(a.orgId, phone);
    await hide(a, memberId, staffId);
    await grant(a, staffId);
    await expectRule(restore(a, memberId), 'PHONE_IS_STAFF');
    const other = await seedMember(a);
    await expectRule(restore(a, other.memberId), 'NOT_FOUND');
  });

  it('hide and restore need the permission and the member in the context branch', async () => {
    const { a, b } = await twoBranches();
    const phone = randomPhone();
    const { memberId } = await seedMember(a, { phone });
    const staffId = await seedStaff(a.orgId, phone);
    const elsewhere = await managerActor(b);
    await expectRule(
      asApi({ orgId: b.orgId, branchId: b.branchId, actor: elsewhere }, (tx) => tx`select app.member_hide_for_staff(${memberId}, ${staffId})`),
      'NOT_FOUND',
    );
    const member = await seedMemberActor(a);
    await expectRule(
      asApi({ orgId: a.orgId, branchId: a.branchId, actor: member }, (tx) => tx`select app.member_hide_for_staff(${memberId}, ${staffId})`),
      'FORBIDDEN',
    );
    await expectRule(
      asApi({ orgId: a.orgId, branchId: a.branchId, actor: member }, (tx) => tx`select app.member_restore(${memberId})`),
      'FORBIDDEN',
    );
  });
});

describe('phone pools: what a hidden card loses', () => {
  it('a hidden card is not actor_member_id, not sign-in eligible as a member, and absent from me_branches', async () => {
    const { a } = await twoBranches();
    const actor = await seedMemberActor(a);
    const [row] = await owner`select phone_e164 from app.member_records where id = ${actor.memberId}`;
    const phone = row?.['phone_e164'] as string;
    const ctx = { orgId: a.orgId, branchId: a.branchId, actor };
    const probe = () =>
      asApi(ctx, async (tx) => {
        const [id] = await tx`select app.actor_member_id() as id`;
        const [elig] = await tx`select app.sign_in_code_eligible(${phone}, 'android') as ok`;
        const [me] = await tx`select app.me_branches() as r`;
        const entries = me?.['r'] as { branch_id: string; member_id?: string }[];
        return { id: id?.['id'], ok: elig?.['ok'], member: entries.find((e) => e.branch_id === a.branchId)?.member_id };
      });

    expect(await probe()).toEqual({ id: actor.memberId, ok: true, member: actor.memberId });

    // The staff member has the number but no grant; a person with no live grant is sign-in eligible as staff, so the
    // staff row is disabled and only the member side is under test.
    const taker = await seedStaff(a.orgId, phone);
    await hide(a, actor.memberId, taker);
    await owner`update app.staff_members set state = 'disabled' where id = ${taker}`;
    expect(await probe()).toEqual({ id: null, ok: false, member: undefined });

    await restore(a, actor.memberId);
    // restored, still inactive but live again: the member's own access is back
    expect(await probe()).toEqual({ id: actor.memberId, ok: true, member: actor.memberId });
  });
});

describe('phone pools: a hidden card is not a sign-in either', () => {
  const admit = (b: Branch, actor: Awaited<ReturnType<typeof seedVerifiedActor>>) =>
    asApi({ orgId: b.orgId, branchId: b.branchId, actor }, async (tx) => {
      const [r] = await tx`select app.admit_account(${b.branchId}::uuid) as r`;
      return r?.['r'] as { state: string; member_id?: string };
    });
  const writes = async (b: Branch, accountId: string) => ({
    bindings: (await owner`select 1 from app.member_auth_bindings where branch_id = ${b.branchId} and account_id = ${accountId}`).length,
    events: (await owner`select 1 from app.admission_events where branch_id = ${b.branchId} and account_id = ${accountId} and event_kind = 'bind'`).length,
  });

  it('admit_account on a hidden card with no binding yet binds nothing and does not answer admitted', async () => {
    const { a } = await twoBranches();
    const phone = randomPhone();
    const { memberId } = await seedMember(a, { phone });
    await registerPhone(a, memberId);
    await hide(a, memberId, await seedStaff(a.orgId, phone));
    const actor = await seedVerifiedActor(phone);
    const answer = await admit(a, actor);
    expect(answer.state).toBe('pending');
    expect(answer.member_id).toBeUndefined();
    expect(await writes(a, actor.accountId)).toEqual({ bindings: 0, events: 0 });
  });

  it('admit_account for an account already bound to the card answers pending once the card is hidden, and admitted again after the restore', async () => {
    const { a } = await twoBranches();
    const phone = randomPhone();
    const { memberId } = await seedMember(a, { phone });
    await registerPhone(a, memberId);
    const actor = await seedVerifiedActor(phone);
    expect((await admit(a, actor)).state).toBe('admitted');
    await hide(a, memberId, await seedStaff(a.orgId, phone));
    const hidden = await admit(a, actor);
    expect(hidden.state).toBe('pending');
    expect(hidden.member_id).toBeUndefined();
    await restore(a, memberId);
    expect(await admit(a, actor)).toMatchObject({ state: 'admitted', member_id: memberId });
  });

  async function deskWorld() {
    const { a } = await twoBranches();
    const phone = randomPhone();
    const { memberId } = await seedMember(a, { phone });
    await registerPhone(a, memberId);
    await hide(a, memberId, await seedStaff(a.orgId, phone));
    const staff = await seedStaffActor(a, 'receptionist', { write: true });
    const { digest } = deskReference();
    const pickup = createHash('sha256').update(randomBytes(32)).digest();
    await asApiRaw(
      (tx) => tx`select * from app.desk_sign_in_open(${a.branchId}::uuid, ${phone}, ${randomUUID()}::uuid, 'android', ${pickup}, ${digest})`,
    );
    const [row] = await owner`select id from app.desk_verification_requests where pickup_digest = ${pickup}`;
    return { a, memberId, staff, digest, requestId: row?.['id'] as string };
  }

  it('desk_requests_open shows no member behind the phone of a hidden card', async () => {
    const { a, staff, requestId } = await deskWorld();
    const listed = await asApi(
      { orgId: a.orgId, branchId: a.branchId, actor: staff },
      (tx) => tx`select * from app.desk_requests_open()`,
    );
    const item = listed.find((r) => r['id'] === requestId)!;
    expect(item['member_id']).toBeNull();
    expect(item['member_name']).toBeNull();
  });

  it('desk_sign_in_approve refuses a hidden card as the member: PHONE_NOT_REGISTERED', async () => {
    const { a, memberId, staff, digest, requestId } = await deskWorld();
    const ctx = { orgId: a.orgId, branchId: a.branchId, actor: staff };
    const operation = randomUUID();
    await asApi(ctx, (tx) => tx`select app.desk_sign_in_reference_check(${requestId}::uuid, ${digest}, ${operation}::uuid)`);
    await expectRule(
      asApi(ctx, (tx) => tx`
        select app.desk_sign_in_approve(${requestId}::uuid, ${digest}, ${memberId}::uuid, null::uuid, ${operation}::uuid)`),
      'PHONE_NOT_REGISTERED',
    );
    const [row] = await owner`select state from app.desk_verification_requests where id = ${requestId}`;
    expect(row?.['state']).toBe('open');
  });

  it('desk_sign_in_bind of a request approved before the card was hidden binds nothing: DESK_REQUEST_CLOSED', async () => {
    const { a } = await twoBranches();
    const phone = randomPhone();
    const { memberId } = await seedMember(a, { phone });
    await registerPhone(a, memberId);
    const staff = await seedStaffActor(a, 'receptionist', { write: true });
    const { digest } = deskReference();
    const pickup = createHash('sha256').update(randomBytes(32)).digest();
    await asApiRaw(
      (tx) => tx`select * from app.desk_sign_in_open(${a.branchId}::uuid, ${phone}, ${randomUUID()}::uuid, 'android', ${pickup}, ${digest})`,
    );
    const [row] = await owner`select id from app.desk_verification_requests where pickup_digest = ${pickup}`;
    const requestId = row?.['id'] as string;
    const ctx = { orgId: a.orgId, branchId: a.branchId, actor: staff };
    const operation = randomUUID();
    await asApi(ctx, (tx) => tx`select app.desk_sign_in_reference_check(${requestId}::uuid, ${digest}, ${operation}::uuid)`);
    await asApi(ctx, (tx) => tx`
      select app.desk_sign_in_approve(${requestId}::uuid, ${digest}, ${memberId}::uuid, null::uuid, ${operation}::uuid)`);
    const [approved] = await owner`select state from app.desk_verification_requests where id = ${requestId}`;
    expect(approved?.['state']).toBe('approved');

    await hide(a, memberId, await seedStaff(a.orgId, phone));
    const newAccount = await seedAuthUser();
    await expectRule(
      asApiRaw((tx) => tx`select * from app.desk_sign_in_bind(${pickup}, ${newAccount}::uuid)`),
      'DESK_REQUEST_CLOSED',
    );
    expect((await owner`select 1 from app.member_auth_bindings where member_id = ${memberId}`).length).toBe(0);
  });
});

describe('phone pools: the import reports only the staff pool of the branch', () => {
  it('import_collisions reports staff_phone for a staff pool phone of the branch only', async () => {
    const { a, b } = await twoBranches();
    const inPool = randomPhone();
    const otherBranch = randomPhone();
    const noGrant = randomPhone();
    await staffIn(a, inPool);
    await staffIn(b, otherBranch);
    await seedStaff(a.orgId, noGrant);
    const batchId = await seedImportBatch(a);

    const rows = await asApi(
      { orgId: a.orgId, branchId: a.branchId, actor: operatorActor() },
      (tx) => tx`
        select row_number, field, code from app.import_collisions(
          ${batchId},
          ${tx.array([1, 2, 3, 4])}::integer[],
          '{NULL,NULL,NULL,NULL}'::text[],
          ${tx.array([inPool, otherBranch, noGrant, randomPhone()])}::text[])`,
    );
    expect(rows).toEqual([{ row_number: 1, field: 'phone_e164', code: 'staff_phone' }]);
  });
});

/** Connections opened by a test, ended after it even when an assertion throws. */
const open: postgres.Sql[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.end({ timeout: 5 })));
});

async function session(): Promise<{ c: postgres.Sql; pid: number }> {
  const c = connect();
  open.push(c);
  await c`begin`;
  await c`set local lock_timeout = '5s'`;
  const [r] = await c`select pg_backend_pid() as pid`;
  return { c, pid: r?.['pid'] as number };
}

async function waitUntilBlocked(pid: number): Promise<void> {
  for (let i = 0; i < 100; i++) {
    const [r] = await owner`select 1 as blocked from pg_stat_activity where pid = ${pid} and wait_event_type = 'Lock'`;
    if (r) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`backend ${pid} never blocked on a lock`);
}

function start<T>(p: Promise<T>): Promise<T> {
  p.catch(() => {});
  return p;
}

async function customerFor(orgId: string): Promise<string> {
  const customerId = randomUUID();
  await owner.begin(async (tx) => {
    await tx`insert into app.customers (id, organization_id, display_name) values (${customerId}, ${orgId}, ${'member-' + customerId})`;
    await tx`insert into app.customer_numbers (organization_id, customer_id, client_number) values (${orgId}, ${customerId}, ${nextClientNumber()})`;
  });
  return customerId;
}

const insertMemberRecord = (c: postgres.Sql, b: Branch, customerId: string, phone: string) =>
  c`
    insert into app.member_records (organization_id, branch_id, customer_id, phone_e164, workout_history_state)
    values (${b.orgId}, ${b.branchId}, ${customerId}, ${phone}, 'none')`;

/** A staff create: the staff row, then its grant in the branch. */
async function createStaff(c: postgres.Sql, b: Branch, phone: string): Promise<void> {
  const id = randomUUID();
  await c`
    insert into app.staff_members (id, organization_id, display_name, state, phone_e164)
    values (${id}, ${b.orgId}, 'racing staff', 'active', ${phone})`;
  await c`
    insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
    values (${b.orgId}, ${b.branchId}, ${id}, 'trainer', true, true)`;
}

describe('phone pools: concurrent registration and staff create of one phone', () => {
  it('a registration and a staff create of the same phone serialise (the registration first)', async () => {
    const { a } = await twoBranches();
    const phone = randomPhone();
    const customerId = await customerFor(a.orgId);
    const reg = await session();
    const staff = await session();

    await insertMemberRecord(reg.c, a, customerId, phone);
    const creating = start(createStaff(staff.c, a, phone));
    await waitUntilBlocked(staff.pid);
    await reg.c`commit`;
    await expectRule(creating, 'PHONE_IS_CLIENT');
    await staff.c`rollback`;

    expect(await owner`select 1 from app.member_records where branch_id = ${a.branchId} and phone_e164 = ${phone}`).toHaveLength(1);
    expect(await owner`select 1 from app.staff_members where organization_id = ${a.orgId} and phone_e164 = ${phone}`).toHaveLength(0);
  });

  it('a registration and a staff create of the same phone serialise (the staff create first)', async () => {
    const { a } = await twoBranches();
    const phone = randomPhone();
    const customerId = await customerFor(a.orgId);
    const staff = await session();
    const reg = await session();

    await createStaff(staff.c, a, phone);
    const registering = start(insertMemberRecord(reg.c, a, customerId, phone));
    await waitUntilBlocked(reg.pid);
    await staff.c`commit`;
    await expectRule(registering, 'PHONE_IS_STAFF');
    await reg.c`rollback`;

    expect(await owner`select 1 from app.staff_members where organization_id = ${a.orgId} and phone_e164 = ${phone}`).toHaveLength(1);
    expect(await owner`select 1 from app.member_records where branch_id = ${a.branchId} and phone_e164 = ${phone}`).toHaveLength(0);
  });

  it('turning access on and a registration of the same phone serialise', async () => {
    const { a } = await twoBranches();
    const phone = randomPhone();
    const staffId = await staffIn(a, phone);
    await switchOff(a, staffId);
    const customerId = await customerFor(a.orgId);
    const on = await session();
    const reg = await session();

    await on.c`delete from app.staff_branch_access_off where staff_id = ${staffId}`;
    const registering = start(insertMemberRecord(reg.c, a, customerId, phone));
    await waitUntilBlocked(reg.pid);
    await on.c`commit`;
    await expectRule(registering, 'PHONE_IS_STAFF');
    await reg.c`rollback`;
  });
});

// Review fixes ------------------------------------------------------------------------------------------------------

/** A session that holds the phone lock, so a competing phone path parks on it. */
async function parkedPhoneLock(phone: string) {
  const holder = await session();
  await holder.c`select pg_advisory_xact_lock(hashtextextended('phone:' || ${phone}::text, 0))`;
  return holder;
}

/** A trainer of the branch with a provider profile, so trainees can be assigned to them. */
const trainerOf = async (b: Branch): Promise<string> => (await seedProvider(b, 'trainer')).staffId;

/** Runs `fn` in an API transaction and exposes the backend pid, so a test can wait for it to block. */
function inApiTx<T>(ctx: Parameters<typeof asApi>[0], fn: (tx: postgres.TransactionSql) => Promise<T>) {
  const box: { pid: number | null } = { pid: null };
  const result = start(
    asApi(ctx, async (tx) => {
      const [r] = await tx`select pg_backend_pid() as pid`;
      box.pid = r?.['pid'] as number;
      return fn(tx);
    }),
  );
  const pid = async (): Promise<number> => {
    for (let i = 0; i < 200 && box.pid === null; i++) await new Promise((resolve) => setTimeout(resolve, 20));
    if (box.pid === null) throw new Error('no backend pid');
    return box.pid;
  };
  return { result, pid };
}

describe('phone pools review: only the two functions write hidden_at and hidden_staff_id', () => {
  it('a direct app_api write of hidden_at or hidden_staff_id is refused; hide and restore still work', async () => {
    const { a } = await twoBranches();
    const phone = randomPhone();
    const { memberId } = await seedMember(a, { phone });
    const staffId = await seedStaff(a.orgId, phone);
    const otherStaff = await seedStaff(a.orgId);
    const manager = await managerActor(a);
    const ctx = { orgId: a.orgId, branchId: a.branchId, actor: manager };

    await expectRule(
      asApi(ctx, (tx) => tx`update app.member_records set hidden_at = now(), hidden_staff_id = ${staffId} where id = ${memberId}`),
      'FORBIDDEN',
    );
    await hide(a, memberId, staffId);
    await expectRule(
      asApi(ctx, (tx) => tx`update app.member_records set hidden_at = null, hidden_staff_id = null where id = ${memberId}`),
      'FORBIDDEN',
    );
    await expectRule(
      asApi(ctx, (tx) => tx`update app.member_records set hidden_staff_id = ${otherStaff} where id = ${memberId}`),
      'FORBIDDEN',
    );
    const [m] = await owner`select hidden_at is not null as hidden, hidden_staff_id from app.member_records where id = ${memberId}`;
    expect(m).toMatchObject({ hidden: true, hidden_staff_id: staffId });
    await restore(a, memberId);
    const [back] = await owner`select hidden_at from app.member_records where id = ${memberId}`;
    expect(back?.['hidden_at']).toBeNull();
  });

  it('an app_api insert of a member row with hidden_at set is refused', async () => {
    const { a } = await twoBranches();
    const staffId = await seedStaff(a.orgId);
    const customerId = await customerFor(a.orgId);
    const manager = await managerActor(a);
    await expectRule(
      asApi(
        { orgId: a.orgId, branchId: a.branchId, actor: manager },
        (tx) => tx`
          insert into app.member_records
            (organization_id, branch_id, customer_id, phone_e164, active, workout_history_state, hidden_at, hidden_staff_id)
          values (${a.orgId}, ${a.branchId}, ${customerId}, ${randomPhone()}, false, 'none', now(), ${staffId})`,
      ),
      'FORBIDDEN',
    );
  });
});

describe('phone pools review: member_hide_for_staff checks the staff member and re-reads the phone', () => {
  it('a staff member whose phone is not the card phone is refused with NOT_FOUND and nothing is hidden', async () => {
    const { a } = await twoBranches();
    const { memberId } = await seedMember(a, { phone: randomPhone() });
    const other = await seedStaff(a.orgId, randomPhone());
    await expectRule(hide(a, memberId, other), 'NOT_FOUND');
    const [m] = await owner`select hidden_at from app.member_records where id = ${memberId}`;
    expect(m?.['hidden_at']).toBeNull();
  });

  it('a person whose grants are all in another branch is the one a first grant here brings in: hiding for them is allowed', async () => {
    const { a, b } = await twoBranches();
    const phone = randomPhone();
    const { memberId } = await seedMember(a, { phone });
    const staffId = await seedStaff(a.orgId, phone);
    await grant(b, staffId);
    await hide(a, memberId, staffId);
    const [m] = await owner`select hidden_staff_id from app.member_records where id = ${memberId}`;
    expect(m?.['hidden_staff_id']).toBe(staffId);
  });

  it('member_hide_for_staff reads the phone again after the phone lock: VERSION_CONFLICT when it changed', async () => {
    const { a } = await twoBranches();
    const phone = randomPhone();
    const { memberId } = await seedMember(a, { phone });
    const staffId = await seedStaff(a.orgId, phone);
    const manager = await managerActor(a);
    const holder = await parkedPhoneLock(phone);
    const hiding = inApiTx({ orgId: a.orgId, branchId: a.branchId, actor: manager }, (tx) =>
      tx`select app.member_hide_for_staff(${memberId}, ${staffId})`,
    );
    await waitUntilBlocked(await hiding.pid());
    await holder.c`update app.member_records set phone_e164 = ${randomPhone()} where id = ${memberId}`;
    await holder.c`commit`;
    await expectRule(hiding.result, 'VERSION_CONFLICT');
    const [m] = await owner`select hidden_at from app.member_records where id = ${memberId}`;
    expect(m?.['hidden_at']).toBeNull();
  });

  it('member_restore reads the phone again after the phone lock: VERSION_CONFLICT when it changed', async () => {
    const { a } = await twoBranches();
    const phone = randomPhone();
    const { memberId } = await seedMember(a, { phone });
    const staffId = await seedStaff(a.orgId, phone);
    await hide(a, memberId, staffId);
    const manager = await managerActor(a);
    const holder = await parkedPhoneLock(phone);
    const restoring = inApiTx({ orgId: a.orgId, branchId: a.branchId, actor: manager }, (tx) =>
      tx`select app.member_restore(${memberId})`,
    );
    await waitUntilBlocked(await restoring.pid());
    await holder.c`update app.member_records set phone_e164 = ${randomPhone()} where id = ${memberId}`;
    await holder.c`commit`;
    await expectRule(restoring.result, 'VERSION_CONFLICT');
    const [m] = await owner`select hidden_at is not null as hidden from app.member_records where id = ${memberId}`;
    expect(m?.['hidden']).toBe(true);
  });

  it('a grant reads the staff phone again after the phone lock: VERSION_CONFLICT when it changed', async () => {
    const { a } = await twoBranches();
    const phone = randomPhone();
    const staffId = await seedStaff(a.orgId, phone);
    const holder = await parkedPhoneLock(phone);
    const granting = await session();
    const attempt = start(
      granting.c`
        insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
        values (${a.orgId}, ${a.branchId}, ${staffId}, 'trainer', true, true)`,
    );
    await waitUntilBlocked(granting.pid);
    await holder.c`update app.staff_members set phone_e164 = ${randomPhone()} where id = ${staffId}`;
    await holder.c`commit`;
    await expectRule(attempt, 'VERSION_CONFLICT');
    await granting.c`rollback`;
    expect(await owner`select 1 from app.staff_role_grants where staff_id = ${staffId}`).toHaveLength(0);
  });

  it('turning access on reads the staff phone again after the phone lock: VERSION_CONFLICT when it changed', async () => {
    const { a } = await twoBranches();
    const phone = randomPhone();
    const staffId = await staffIn(a, phone);
    await switchOff(a, staffId);
    const holder = await parkedPhoneLock(phone);
    const turning = await session();
    const attempt = start(turning.c`delete from app.staff_branch_access_off where staff_id = ${staffId}`);
    await waitUntilBlocked(turning.pid);
    await holder.c`update app.staff_members set phone_e164 = ${randomPhone()} where id = ${staffId}`;
    await holder.c`commit`;
    await expectRule(attempt, 'VERSION_CONFLICT');
    await turning.c`rollback`;
    expect(await owner`select 1 from app.staff_branch_access_off where staff_id = ${staffId}`).toHaveLength(1);
  });
});

/** Two members of one branch, linked as a couple, each with a staff row of the same phone (the move target). */
async function coupleWorld() {
  const { a } = await twoBranches();
  const trainer = await trainerOf(a);
  const firstPhone = randomPhone();
  const secondPhone = randomPhone();
  const first = await seedMember(a, { phone: firstPhone });
  const second = await seedMember(a, { phone: secondPhone });
  await assignTrainer(a, first.memberId, trainer);
  await assignTrainer(a, second.memberId, trainer);
  await linkCouple(a, first.memberId, second.memberId);
  return {
    a,
    first,
    second,
    firstStaff: await seedStaff(a.orgId, firstPhone),
    secondStaff: await seedStaff(a.orgId, secondPhone),
  };
}

describe('phone pools review: a couples purchase pauses as a whole', () => {
  it('member_restore shifts the visible sibling row of a couples purchase by the same days', async () => {
    const { a, first, second, firstStaff } = await coupleWorld();
    const ids = await seedCouplesPackage(a, first.memberId, second.memberId, { count: 4, expiresOn: await localDay(5) });
    await hideLinked(first.memberId, firstStaff);
    await backdate(first.memberId, 10);
    expect(await restore(a, first.memberId)).toBe(10);
    expect(await expiry(ids[first.memberId]!)).toBe(await localDay(15));
    expect(await expiry(ids[second.memberId]!)).toBe(await localDay(15));
  });

  it('a hidden sibling still moves with the purchase (one expiry per couples purchase), and an expired purchase does not move', async () => {
    const { a, first, second, firstStaff, secondStaff } = await coupleWorld();
    const live = await seedCouplesPackage(a, first.memberId, second.memberId, { count: 4, expiresOn: await localDay(5) });
    const old = await seedCouplesPackage(a, first.memberId, second.memberId, { count: 4, expiresOn: await localDay(-15) });
    await hideLinked(second.memberId, secondStaff);
    await hideLinked(first.memberId, firstStaff);
    await backdate(first.memberId, 10);
    await restore(a, first.memberId);
    expect(await expiry(live[first.memberId]!)).toBe(await localDay(15));
    expect(await expiry(live[second.memberId]!)).toBe(await localDay(15));
    expect(await expiry(old[first.memberId]!)).toBe(await localDay(-15));
    expect(await expiry(old[second.memberId]!)).toBe(await localDay(-15));
  });

  /** Both partners hidden: the first began 10 days ago, the second 5 days ago (the pauses overlap for 5 days). */
  async function overlapping() {
    const w = await coupleWorld();
    const ids = await seedCouplesPackage(w.a, w.first.memberId, w.second.memberId, { count: 4, expiresOn: await localDay(5) });
    await hideLinked(w.first.memberId, w.firstStaff);
    await backdate(w.first.memberId, 10);
    await hideLinked(w.second.memberId, w.secondStaff);
    await backdate(w.second.memberId, 5);
    return { ...w, ids };
  }

  it('overlapping pauses give the union of the days, restoring the later-hidden partner first', async () => {
    const { a, first, second, ids } = await overlapping();
    // The second partner restores first: its 5 days all lie inside the first partner's pause, so nothing moves yet.
    expect(await restore(a, second.memberId)).toBe(5);
    expect(await expiry(ids[first.memberId]!)).toBe(await localDay(5));
    expect(await expiry(ids[second.memberId]!)).toBe(await localDay(5));
    // The first partner then adds its whole pause: the union is 10 days.
    expect(await restore(a, first.memberId)).toBe(10);
    expect(await expiry(ids[first.memberId]!)).toBe(await localDay(15));
    expect(await expiry(ids[second.memberId]!)).toBe(await localDay(15));
  });

  it('overlapping pauses give the union of the days, restoring the earlier-hidden partner first', async () => {
    const { a, first, second, ids } = await overlapping();
    // The first partner restores first: only the 5 days before the second partner's pause began count.
    expect(await restore(a, first.memberId)).toBe(10);
    expect(await expiry(ids[first.memberId]!)).toBe(await localDay(10));
    expect(await expiry(ids[second.memberId]!)).toBe(await localDay(10));
    // The second partner then adds its own 5 days: the union is 10 days.
    expect(await restore(a, second.memberId)).toBe(5);
    expect(await expiry(ids[first.memberId]!)).toBe(await localDay(15));
    expect(await expiry(ids[second.memberId]!)).toBe(await localDay(15));
  });

  it('pauses that do not overlap add up, and an own package still moves by the whole pause', async () => {
    const { a, first, second, firstStaff, secondStaff } = await coupleWorld();
    const ids = await seedCouplesPackage(a, first.memberId, second.memberId, { count: 4, expiresOn: await localDay(30) });
    const own = await seedPackage(a, first.memberId, { count: 3, expiresOn: await localDay(30) });
    await hideLinked(first.memberId, firstStaff);
    await backdate(first.memberId, 5);
    expect(await restore(a, first.memberId)).toBe(5);
    await hideLinked(second.memberId, secondStaff);
    await backdate(second.memberId, 7);
    expect(await restore(a, second.memberId)).toBe(7);
    expect(await expiry(ids[first.memberId]!)).toBe(await localDay(42));
    expect(await expiry(ids[second.memberId]!)).toBe(await localDay(42));
    expect(await expiry(own)).toBe(await localDay(35));
  });
});

describe('phone pools review: a hidden partner is not named to the visible member', () => {
  it('app.member_partner() names a visible partner and leaves a hidden one out', async () => {
    const { a } = await twoBranches();
    const trainer = await trainerOf(a);
    const viewer = await seedMemberActor(a);
    const partnerPhone = randomPhone();
    const partner = await seedMember(a, { phone: partnerPhone });
    await assignTrainer(a, viewer.memberId, trainer);
    await assignTrainer(a, partner.memberId, trainer);
    await linkCouple(a, viewer.memberId, partner.memberId);
    const ctx = { orgId: a.orgId, branchId: a.branchId, actor: viewer };
    const named = () => asApi(ctx, (tx) => tx`select member_id from app.member_partner()`);

    expect((await named()).map((r) => r['member_id'])).toEqual([partner.memberId]);
    await hideLinked(partner.memberId, await seedStaff(a.orgId, partnerPhone));
    expect(await named()).toEqual([]);
    await restore(a, partner.memberId);
    expect((await named()).map((r) => r['member_id'])).toEqual([partner.memberId]);
  });
});

describe('D501: a linked card is not hidden for staff', () => {
  const hiddenAt = async (memberId: string) => {
    const [m] = await owner`select hidden_at, active from app.member_records where id = ${memberId}`;
    return m as { hidden_at: Date | null; active: boolean };
  };

  it('member_hide_for_staff refuses a card linked to a partner', async () => {
    const { a, first, firstStaff } = await coupleWorld();
    const before = await hiddenAt(first.memberId);
    await expectRule(hide(a, first.memberId, firstStaff), 'CLIENT_LINKED_TO_PARTNER');
    const after = await hiddenAt(first.memberId);
    expect(after.hidden_at).toBeNull();
    expect(after.active).toBe(before.active);
    expect(
      await owner`select 1 from app.audit_log where subject_id = ${first.memberId} and action = 'member.hidden_for_staff'`,
    ).toHaveLength(0);
  });

  it('a card already hidden stays as it is when it is still linked', async () => {
    const { a, first, firstStaff } = await coupleWorld();
    await hideLinked(first.memberId, firstStaff);
    const before = await hiddenAt(first.memberId);
    expect(before.hidden_at).not.toBeNull();
    await hide(a, first.memberId, firstStaff);
    const after = await hiddenAt(first.memberId);
    expect(after.hidden_at?.getTime()).toBe(before.hidden_at?.getTime());
  });

  it('after the link is removed the card can be hidden, and its couples purchase still pauses as a whole', async () => {
    const { a, first, second, firstStaff } = await coupleWorld();
    const ids = await seedCouplesPackage(a, first.memberId, second.memberId, { count: 4, expiresOn: await localDay(5) });
    const staffId = await seedStaff(a.orgId);
    await owner.begin(async (tx) => {
      await tx`
        update app.couples set unlinked_at = now(), unlinked_by_staff_id = ${staffId}, unlink_reason = 'ended'
        where member_a in (${first.memberId}, ${second.memberId}) and unlinked_at is null`;
      await tx`update app.member_records set couple_id = null where id in (${first.memberId}, ${second.memberId})`;
    });
    await hide(a, first.memberId, firstStaff);
    expect((await hiddenAt(first.memberId)).hidden_at).not.toBeNull();
    await backdate(first.memberId, 10);
    expect(await restore(a, first.memberId)).toBe(10);
    expect(await expiry(ids[first.memberId]!)).toBe(await localDay(15));
    expect(await expiry(ids[second.memberId]!)).toBe(await localDay(15));
  });

  it('a link that commits first is seen by a waiting hide', async () => {
    const { a } = await twoBranches();
    const trainer = await trainerOf(a);
    const firstPhone = randomPhone();
    const first = await seedMember(a, { phone: firstPhone });
    const second = await seedMember(a, { phone: randomPhone() });
    await assignTrainer(a, first.memberId, trainer);
    await assignTrainer(a, second.memberId, trainer);
    const firstStaff = await seedStaff(a.orgId, firstPhone);
    const linkedBy = await seedStaff(a.orgId);
    const [memberA, memberB] = first.memberId < second.memberId ? [first.memberId, second.memberId] : [second.memberId, first.memberId];
    const manager = await managerActor(a);

    // The link holds both member rows inside an open transaction; the hide parks on the first card's row.
    const linking = await session();
    const coupleId = randomUUID();
    await linking.c`
      insert into app.couples (id, organization_id, branch_id, member_a, member_b, linked_by_staff_id)
      values (${coupleId}, ${a.orgId}, ${a.branchId}, ${memberA}, ${memberB}, ${linkedBy})`;
    await linking.c`update app.member_records set couple_id = ${coupleId} where id in (${memberA}, ${memberB})`;
    const hiding = inApiTx({ orgId: a.orgId, branchId: a.branchId, actor: manager }, (tx) =>
      tx`select app.member_hide_for_staff(${first.memberId}, ${firstStaff})`,
    );
    await waitUntilBlocked(await hiding.pid());
    await linking.c`commit`;
    await expectRule(hiding.result, 'CLIENT_LINKED_TO_PARTNER');
    expect((await hiddenAt(first.memberId)).hidden_at).toBeNull();
  });
});

/** A member card of the branch with a live binding to the account. */
async function bound(accountId: string, phone: string, b: Branch) {
  const m = await seedMember(b, { phone });
  await registerPhone(b, m.memberId);
  await owner`
    insert into app.member_auth_bindings
      (organization_id, branch_id, member_id, account_id, verified_phone_e164, phone_proof_revision, registry_revision, bound_at)
    values (${b.orgId}, ${b.branchId}, ${m.memberId}, ${accountId}, ${phone}, 1, 1, now())`;
  return m;
}

describe('phone pools review: set_my_details skips a hidden card', () => {
  const setDetails = (actor: Awaited<ReturnType<typeof seedVerifiedActor>>, b: Branch) =>
    asApi(
      { orgId: b.orgId, branchId: b.branchId, actor },
      (tx) =>
        tx`select app.set_my_details('Dana Hidden'::text, 'Dana En'::text, null::text, null::date, 'dana@example.invalid'::text, null::integer, null::text, null::text)`,
    );

  it('a hidden card keeps its customer row; a visible card of another branch is still written', async () => {
    const { a, b } = await twoBranches();
    const acct = await seedVerifiedActor();
    const hiddenCard = await bound(acct.accountId, acct.phone, a);
    const visibleCard = await bound(acct.accountId, acct.phone, b);
    await hide(a, hiddenCard.memberId, await seedStaff(a.orgId, acct.phone));
    const [before] = await owner`select name_he, name_en, email from app.customers where id = ${hiddenCard.customerId}`;

    await setDetails(acct, b);

    const [hiddenRow] = await owner`select name_he, name_en, email from app.customers where id = ${hiddenCard.customerId}`;
    expect({ ...hiddenRow }).toEqual({ ...before });
    const [visibleRow] = await owner`select name_he, email from app.customers where id = ${visibleCard.customerId}`;
    expect({ ...visibleRow }).toEqual({ name_he: 'Dana Hidden', email: 'dana@example.invalid' });
  });

  it('an account whose only card is hidden has nothing to write: NOT_FOUND', async () => {
    const { a } = await twoBranches();
    const acct = await seedVerifiedActor();
    const card = await bound(acct.accountId, acct.phone, a);
    await hide(a, card.memberId, await seedStaff(a.orgId, acct.phone));
    await expectRule(setDetails(acct, a), 'NOT_FOUND');
  });
});

describe('phone pools review: set_my_contact and me_details skip a hidden card', () => {
  const setContact = (actor: Awaited<ReturnType<typeof seedVerifiedActor>>, b: Branch) =>
    asApi(
      { orgId: b.orgId, branchId: b.branchId, actor },
      (tx) => tx`select app.set_my_contact('lena@example.invalid'::text, null::integer, null::text, null::text, true, false)`,
    );
  const email = async (customerId: string) => {
    const [r] = await owner`select email from app.customers where id = ${customerId}`;
    return r?.['email'] as string | null;
  };

  it('a hidden card keeps its customer email; a visible card of another branch is still written', async () => {
    const { a, b } = await twoBranches();
    const acct = await seedVerifiedActor();
    const hiddenCard = await bound(acct.accountId, acct.phone, a);
    const visibleCard = await bound(acct.accountId, acct.phone, b);
    await hide(a, hiddenCard.memberId, await seedStaff(a.orgId, acct.phone));
    const before = await email(hiddenCard.customerId);

    await setContact(acct, b);

    expect(await email(hiddenCard.customerId)).toBe(before);
    expect(await email(visibleCard.customerId)).toBe('lena@example.invalid');
  });

  it('an account whose only card is hidden has nothing to write: NOT_FOUND, and the email stays', async () => {
    const { a } = await twoBranches();
    const acct = await seedVerifiedActor();
    const card = await bound(acct.accountId, acct.phone, a);
    await hide(a, card.memberId, await seedStaff(a.orgId, acct.phone));
    const before = await email(card.customerId);
    await expectRule(setContact(acct, a), 'NOT_FOUND');
    expect(await email(card.customerId)).toBe(before);
  });

  it('me_details reads the visible card, not the hidden one bound first', async () => {
    const { a, b } = await twoBranches();
    const acct = await seedVerifiedActor();
    const hiddenCard = await bound(acct.accountId, acct.phone, a);
    const visibleCard = await bound(acct.accountId, acct.phone, b);
    await owner`update app.customers set name_en = 'Hidden Card' where id = ${hiddenCard.customerId}`;
    await owner`update app.customers set name_en = 'Visible Card' where id = ${visibleCard.customerId}`;
    const read = async () => {
      const rows = await asApi(
        { orgId: b.orgId, branchId: b.branchId, actor: acct },
        (tx) => tx`select app.me_details() as d`,
      );
      return (rows[0]?.['d'] as { name_en?: string } | null)?.name_en;
    };
    expect(await read()).toBe('Hidden Card');
    await hide(a, hiddenCard.memberId, await seedStaff(a.orgId, acct.phone));
    expect(await read()).toBe('Visible Card');
  });
});

describe('phone pools review: more orderings', () => {
  it('two pauses that do not overlap: a package that expired between them does not move at the second restore', async () => {
    const { a } = await twoBranches();
    const phone = randomPhone();
    const { memberId } = await seedMember(a, { phone });
    const staffId = await seedStaff(a.orgId, phone);
    const long = await seedPackage(a, memberId, { count: 5, expiresOn: await localDay(40) });
    const between = await seedPackage(a, memberId, { count: 5, expiresOn: await localDay(0) });

    // First pause: began 10 days ago and ends today. Both packages run past its start and move by 10.
    await hide(a, memberId, staffId);
    await backdate(memberId, 10);
    expect(await restore(a, memberId)).toBe(10);
    expect(await expiry(long)).toBe(await localDay(50));
    expect(await expiry(between)).toBe(await localDay(10));

    // Twenty days pass: every date moves 20 days nearer the present (trigger-free, the guard allows only later dates). The
    // first pause ended 20 days ago, `between` ended 10 days ago, and the second pause begins 4 days ago.
    await owner.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update app.workout_packages set expires_on = expires_on - 20 where member_id = ${memberId}`;
    });
    expect(await expiry(between)).toBe(await localDay(-10));
    await hide(a, memberId, staffId);
    await backdate(memberId, 4);
    expect(await restore(a, memberId)).toBe(4);
    expect(await expiry(long)).toBe(await localDay(34));
    expect(await expiry(between)).toBe(await localDay(-10));
  });

  it('a client of branch A who is staff of branch B is sign-in eligible, and me_branches shows both sides', async () => {
    const { a, b } = await twoBranches();
    const actor = await seedMemberActor(a);
    const [row] = await owner`select phone_e164 from app.member_records where id = ${actor.memberId}`;
    const phone = row?.['phone_e164'] as string;
    const staffId = await seedStaff(a.orgId, phone);
    await grant(b, staffId);
    await owner`update app.staff_members set account_id = ${actor.accountId} where id = ${staffId}`;

    const answer = await asApi({ orgId: a.orgId, branchId: a.branchId, actor }, async (tx) => {
      const [elig] = await tx`select app.sign_in_code_eligible(${phone}, 'android') as ok`;
      const [me] = await tx`select app.me_branches() as r`;
      return {
        ok: elig?.['ok'],
        entries: me?.['r'] as { branch_id: string; member_id?: string; staff_id?: string; staff_roles?: string[] }[],
      };
    });
    expect(answer.ok).toBe(true);
    const inA = answer.entries.find((e) => e.branch_id === a.branchId);
    const inB = answer.entries.find((e) => e.branch_id === b.branchId);
    expect(inA?.member_id).toBe(actor.memberId);
    expect(inA?.staff_id).toBeUndefined();
    expect(inB?.staff_id).toBe(staffId);
    expect(inB?.staff_roles).toEqual(['trainer']);
    expect(inB?.member_id).toBeUndefined();
  });

  it('turning access on and a registration of the same phone serialise (the registration first)', async () => {
    const { a } = await twoBranches();
    const phone = randomPhone();
    const staffId = await staffIn(a, phone);
    await switchOff(a, staffId);
    const customerId = await customerFor(a.orgId);
    const reg = await session();
    const on = await session();

    await insertMemberRecord(reg.c, a, customerId, phone);
    const turningOn = start(on.c`delete from app.staff_branch_access_off where staff_id = ${staffId}`);
    await waitUntilBlocked(on.pid);
    await reg.c`commit`;
    await expectRule(turningOn, 'PHONE_IS_CLIENT');
    await on.c`rollback`;
    expect(await owner`select 1 from app.staff_branch_access_off where staff_id = ${staffId}`).toHaveLength(1);
  });
});
