import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import { afterEach, describe, expect, it } from 'vitest';
import { asApi, asApiRaw, connect, expectRule, owner } from './support/db.js';
import {
  type Branch,
  deskReference,
  managerActor,
  nextClientNumber,
  operatorActor,
  randomPhone,
  registerPhone,
  seedAuthUser,
  seedBranch,
  seedBranchIn,
  seedImportBatch,
  seedMember,
  seedMemberActor,
  seedPackage,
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

    await hide(a, actor.memberId, await seedStaff(a.orgId)); // a staff member with another phone, so only the member side is under test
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
    await hide(a, memberId, await seedStaff(a.orgId));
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
    await hide(a, memberId, await seedStaff(a.orgId));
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
    await hide(a, memberId, await seedStaff(a.orgId));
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

    await hide(a, memberId, await seedStaff(a.orgId));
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
