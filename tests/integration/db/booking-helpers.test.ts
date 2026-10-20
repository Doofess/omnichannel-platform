import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { asApi, asApiRaw, expectRule, owner } from './support/db.js';
import {
  bookConsultantMeeting,
  bookTrainerSession,
  seedBranch,
  seedBranchIn,
  seedMemberActor,
  seedPackage,
  seedPeriod,
  seedRegularHours,
  seedStaffActor,
  seedType,
  seedSession,
  seedVerifiedActor,
  setAnchor,
  type Actor,
  type Branch,
} from './support/fixtures.js';

// Plan 3, Task 4 (X5): definer helpers that give a member (or staff) exactly the reads RLS withholds.
// Every assertion runs as app_api through asApi.

const DAY = '2027-01-03'; // a Sunday
const at = (hhmm: string) => `${DAY}T${hhmm}:00+02:00`;
const FROM = `${DAY}T00:00:00+02:00`;
const TO = '2027-01-04T00:00:00+02:00';
const ctxOf = (b: Branch, actor: Actor) => ({ orgId: b.orgId, branchId: b.branchId, actor });

async function profileFor(b: Branch, staffId: string, kind: 'trainer' | 'consultant'): Promise<string> {
  const id = randomUUID();
  await owner`
    insert into app.provider_profiles (id, organization_id, branch_id, staff_id, provider_kind, enabled, whatsapp_opt_in)
    values (${id}, ${b.orgId}, ${b.branchId}, ${staffId}, ${kind}, true, false)`;
  return id;
}

async function assign(b: Branch, memberId: string, trainerStaffId: string): Promise<void> {
  await owner`
    insert into app.trainer_assignments
      (organization_id, branch_id, member_id, trainer_staff_id, valid_from, reason, actor_role)
    values (${b.orgId}, ${b.branchId}, ${memberId}, ${trainerStaffId},
            ${new Date(Date.now() - 86_400_000).toISOString()}, 'test assignment', 'manager')`;
}

type World = Awaited<ReturnType<typeof buildWorld>>;
let w: World;

async function buildWorld() {
  const b = await seedBranch();
  await seedRegularHours(b);
  await setAnchor(b, DAY);
  const typeT = await seedType(b, 'trainer_session');
  const typeC = await seedType(b, 'consultant_meeting', 30);

  const trainerA = await seedStaffActor(b, 'trainer', { write: true });
  const trainerB = await seedStaffActor(b, 'trainer', { write: true });
  const consultant = await seedStaffActor(b, 'consultant', { write: true });
  const receptionist = await seedStaffActor(b, 'receptionist', { write: true });
  const manager = await seedStaffActor(b, 'manager', { write: true });
  const memberA = await seedMemberActor(b); // trainer A's trainee
  const memberB = await seedMemberActor(b); // trainer B's trainee
  const memberNone = await seedMemberActor(b); // no trainer
  const memberOther = await seedMemberActor(b); // trainer A's trainee too, books with A

  const profA = await profileFor(b, trainerA.staffId!, 'trainer');
  const profB = await profileFor(b, trainerB.staffId!, 'trainer');
  const profC = await profileFor(b, consultant.staffId!, 'consultant');
  const perA = await seedPeriod(b, profA, DAY);
  const perB = await seedPeriod(b, profB, DAY);
  const perC = await seedPeriod(b, profC, DAY);
  await assign(b, memberA.memberId, trainerA.staffId!);
  await assign(b, memberOther.memberId, trainerA.staffId!);
  await assign(b, memberB.memberId, trainerB.staffId!);
  await owner`
    insert into app.trainer_settings (organization_id, staff_id, min_notice_hours)
    values (${b.orgId}, ${trainerA.staffId!}, 12)`;

  const session = async (who: Actor, profileId: string, periodId: string, member: string, hhmm: string, minutes = 60) =>
    bookTrainerSession(owner, b, {
      packageId: await seedPackage(b, member, { count: 3 }),
      memberId: member, staffId: who.staffId!, profileId, typeId: typeT, periodId,
      startsAt: at(hhmm), minutes, accountId: who.accountId,
    });
  const aOne = await session(trainerA, profA, perA, memberOther.memberId, '10:00');
  const aCancelled = await session(trainerA, profA, perA, memberOther.memberId, '12:00');
  await owner`
    update app.appointments
    set status = 'cancelled', cancelled_at = now(), cancel_reason = 'x', cancel_return_credit = false,
        version = version + 1
    where id = ${aCancelled}`;
  const aNextDay = await bookTrainerSession(owner, b, {
    packageId: await seedPackage(b, memberOther.memberId, { count: 3 }),
    memberId: memberOther.memberId, staffId: trainerA.staffId!, profileId: profA, typeId: typeT, periodId: perA,
    startsAt: '2027-01-05T10:00:00+02:00', minutes: 60, accountId: trainerA.accountId,
  });
  const bOne = await session(trainerB, profB, perB, memberB.memberId, '10:00');
  const cOne = await bookConsultantMeeting(owner, b, {
    memberId: memberNone.memberId, staffId: consultant.staffId!, profileId: profC, typeId: typeC, periodId: perC,
    startsAt: at('14:00'), minutes: 30, accountId: consultant.accountId,
  });
  return {
    b, typeT, trainerA, trainerB, consultant, receptionist, manager, memberA, memberB, memberNone, memberOther,
    profA, profB, profC, aOne, aCancelled, aNextDay, bOne, cOne,
  };
}

beforeAll(async () => {
  w = await buildWorld();
}, 60_000);

const busyOf = (actor: Actor, provider: string, from = FROM, to = TO, b: Branch = w.b) =>
  asApi(ctxOf(b, actor), (tx) =>
    tx`select * from app.provider_busy(${provider}::uuid, ${from}::timestamptz, ${to}::timestamptz)`,
  );

describe('app.provider_busy', () => {
  it('a member gets the busy ranges of its own assigned trainer: confirmed, overlapping, no ids', async () => {
    const rows = await busyOf(w.memberA, w.trainerA.staffId!);
    expect(rows.map((r) => (r['starts_at'] as Date).toISOString())).toEqual(['2027-01-03T08:00:00.000Z']);
    expect(Object.keys(rows[0]!).sort()).toEqual(['ends_at', 'starts_at']);
    expect((rows[0]!['ends_at'] as Date).toISOString()).toBe('2027-01-03T09:00:00.000Z');
  });

  it("a member gets nothing for another trainer, although that trainer has confirmed appointments", async () => {
    const [truth] = await owner`
      select count(*)::int as n from app.appointments
      where provider_staff_id = ${w.trainerB.staffId!} and status = 'confirmed'`;
    expect(truth?.['n']).toBeGreaterThan(0);
    expect(await busyOf(w.memberA, w.trainerB.staffId!)).toEqual([]);
    expect(await busyOf(w.memberA, w.consultant.staffId!)).toEqual([]);
  });

  it('a member without an assigned trainer gets nothing, even for a trainer with bookings', async () => {
    expect(await busyOf(w.memberNone, w.trainerA.staffId!)).toEqual([]);
  });

  it('cancelled rows and rows outside the range are not returned; the range is half-open', async () => {
    const rows = await busyOf(w.manager, w.trainerA.staffId!, FROM, '2027-01-06T00:00:00+02:00');
    expect(rows.map((r) => (r['starts_at'] as Date).toISOString())).toEqual([
      '2027-01-03T08:00:00.000Z',
      '2027-01-05T08:00:00.000Z',
    ]);
    // [09:00, 10:00) neither overlaps the 10:00-11:00 appointment nor touches it from the left
    expect(await busyOf(w.manager, w.trainerA.staffId!, at('11:00'), at('12:00'))).toEqual([]);
    expect(await busyOf(w.manager, w.trainerA.staffId!, at('09:00'), at('10:00'))).toEqual([]);
    expect(await busyOf(w.manager, w.trainerA.staffId!, at('10:59'), at('11:01'))).toHaveLength(1);
  });

  it('staff with a branch grant get the busy ranges of any provider in the branch', async () => {
    for (const staff of [w.trainerB, w.consultant, w.receptionist, w.manager]) {
      expect(await busyOf(staff, w.trainerA.staffId!)).toHaveLength(1);
    }
    expect(await busyOf(w.receptionist, w.consultant.staffId!)).toHaveLength(1);
  });

  it('staff without step-up assurance, an account-level actor and a revoked session get nothing', async () => {
    const unassured = await seedStaffActor(w.b, 'manager', { write: true, assurance: 'none' });
    expect(await busyOf(unassured, w.trainerA.staffId!)).toEqual([]);

    const account = await seedVerifiedActor();
    const accountRows = await asApi(
      { orgId: w.b.orgId, branchId: w.b.branchId, actor: account },
      (tx) => tx`select * from app.provider_busy(${w.trainerA.staffId!}::uuid, ${FROM}::timestamptz, ${TO}::timestamptz)`,
    );
    expect(accountRows).toEqual([]);

    const revoked = await seedMemberActor(w.b);
    await assign(w.b, revoked.memberId, w.trainerA.staffId!);
    expect(await busyOf(revoked, w.trainerA.staffId!)).toHaveLength(1);
    await owner`update app.session_access set state = 'revoked' where id = ${revoked.sessionId}`;
    expect(await busyOf(revoked, w.trainerA.staffId!)).toEqual([]);
  });

  it('is scoped to the context branch: another branch of the organization sees nothing', async () => {
    const other = await seedBranchIn(w.b.orgId);
    const staffThere = await seedStaffActor(other, 'manager', { write: true });
    expect(await busyOf(staffThere, w.trainerA.staffId!, FROM, TO, other)).toEqual([]);
  });

  it('is executable by app_api only, security definer with an empty search_path', async () => {
    const sig = 'app.provider_busy(uuid,timestamptz,timestamptz)';
    const [r] = await owner`
      select has_function_privilege('app_api', ${sig}, 'EXECUTE') as api,
             has_function_privilege('anon', ${sig}, 'EXECUTE') as anon,
             has_function_privilege('authenticated', ${sig}, 'EXECUTE') as authenticated,
             has_function_privilege('public', ${sig}, 'EXECUTE') as pub,
             p.prosecdef as definer, p.proconfig as config
      from pg_proc p where p.oid = ${sig}::regprocedure`;
    expect(r).toMatchObject({ api: true, anon: false, authenticated: false, pub: false, definer: true });
    expect(r?.['config']).toContain('search_path=""');
  });
});

describe('app.member_provider_directory', () => {
  const directory = (actor: Actor) =>
    asApi(ctxOf(w.b, actor), (tx) => tx`select * from app.member_provider_directory()`);

  it('a member sees its assigned trainer with the trainer notice, and the providers of its own appointments', async () => {
    const rows = await directory(w.memberOther);
    const a = rows.find((r) => r['staff_id'] === w.trainerA.staffId);
    expect(a).toMatchObject({ profile_id: w.profA, provider_kind: 'trainer', enabled: true, assigned: true, min_notice_hours: 12 });
    expect(typeof a?.['display_name']).toBe('string');
    expect(rows.map((r) => r['staff_id'])).not.toContain(w.trainerB.staffId);
  });

  it('a member never sees another trainer, and the notice only for the assigned trainer', async () => {
    const rows = await directory(w.memberB);
    expect(rows.map((r) => r['staff_id'])).toEqual([w.trainerB.staffId]);
    expect(rows[0]).toMatchObject({ assigned: true, min_notice_hours: null });
    expect(await directory(w.memberNone)).toEqual(
      [{ staff_id: w.consultant.staffId, display_name: expect.any(String), profile_id: w.profC, provider_kind: 'consultant', enabled: true, assigned: false, min_notice_hours: null, eligible: true }],
    ); // only through its own consultant meeting
  });

  it('eligible: the provider is active and holds a live role grant of its kind in the branch (C2)', async () => {
    const eligible = async () => (await directory(w.memberOther)).find((r) => r['staff_id'] === w.trainerA.staffId)?.['eligible'];
    expect(await eligible()).toBe(true);
    await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${w.trainerA.staffId!} and role = 'trainer' and branch_id = ${w.b.branchId}`;
    try {
      expect(await eligible()).toBe(false);
    } finally {
      await owner`update app.staff_role_grants set revoked_at = null where staff_id = ${w.trainerA.staffId!} and role = 'trainer' and branch_id = ${w.b.branchId}`;
    }
    await owner`update app.staff_members set state = 'disabled' where id = ${w.trainerA.staffId!}`;
    try {
      expect(await eligible()).toBe(false);
    } finally {
      await owner`update app.staff_members set state = 'active' where id = ${w.trainerA.staffId!}`;
    }
    expect(await eligible()).toBe(true);
  });

  it('staff and account-level actors get nothing', async () => {
    expect(await directory(w.manager)).toEqual([]);
    const account = await seedVerifiedActor();
    expect(
      await asApi({ orgId: w.b.orgId, branchId: w.b.branchId, actor: account }, (tx) => tx`select * from app.member_provider_directory()`),
    ).toEqual([]);
  });

  it('is executable by app_api only, security definer with an empty search_path', async () => {
    const sig = 'app.member_provider_directory()';
    const [r] = await owner`
      select has_function_privilege('app_api', ${sig}, 'EXECUTE') as api,
             has_function_privilege('anon', ${sig}, 'EXECUTE') as anon,
             has_function_privilege('public', ${sig}, 'EXECUTE') as pub,
             p.prosecdef as definer, p.proconfig as config
      from pg_proc p where p.oid = ${sig}::regprocedure`;
    expect(r).toMatchObject({ api: true, anon: false, pub: false, definer: true });
    expect(r?.['config']).toContain('search_path=""');
  });
});

describe('app.actor_branches', () => {
  const branchesOf = (actor: Actor) =>
    asApi({ orgId: '', branchId: '', actor: { ...actor, role: 'account' } }, (tx) => tx`select * from app.actor_branches()`);

  it('lists the branches where the account is admitted or holds a live staff grant, with the contact fields only', async () => {
    const second = await seedBranchIn(w.b.orgId);
    const rows = await branchesOf(w.memberA);
    expect(rows.map((r) => r['id'])).toEqual([w.b.branchId]);
    expect(Object.keys(rows[0]!).sort()).toEqual(['id', 'name_en', 'name_he', 'timezone', 'whatsapp_phone_e164']);
    // a staff member of the first branch only does not see the second
    expect((await branchesOf(w.manager)).map((r) => r['id'])).toEqual([w.b.branchId]);
    expect((await branchesOf(w.manager)).map((r) => r['id'])).not.toContain(second.branchId);
  });

  it('a pending or revoked member and a revoked staff grant list nothing', async () => {
    expect(await branchesOf(await seedVerifiedActor())).toEqual([]);
    const staff = await seedStaffActor(w.b, 'receptionist');
    expect(await branchesOf(staff)).toHaveLength(1);
    await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${staff.staffId!}`;
    expect(await branchesOf(staff)).toEqual([]);
    const member = await seedMemberActor(w.b);
    await owner`update app.member_auth_bindings set revoked_at = now() where member_id = ${member.memberId}`;
    expect(await branchesOf(member)).toEqual([]);
  });

  it('raises without an actor context or a live session', async () => {
    await expectRule(asApiRaw((tx) => tx`select * from app.actor_branches()`), 'UNAUTHENTICATED');
    const account = await seedVerifiedActor();
    const dead = await seedSession(account.accountId);
    await owner`update app.session_access set state = 'revoked' where id = ${dead}`;
    await expectRule(
      asApi({ orgId: '', branchId: '', actor: { ...account, sessionId: dead } }, (tx) => tx`select * from app.actor_branches()`),
      'UNAUTHENTICATED',
    );
  });

  it('is executable by app_api only, security definer with an empty search_path', async () => {
    const sig = 'app.actor_branches()';
    const [r] = await owner`
      select has_function_privilege('app_api', ${sig}, 'EXECUTE') as api,
             has_function_privilege('anon', ${sig}, 'EXECUTE') as anon,
             has_function_privilege('public', ${sig}, 'EXECUTE') as pub,
             p.prosecdef as definer, p.proconfig as config
      from pg_proc p where p.oid = ${sig}::regprocedure`;
    expect(r).toMatchObject({ api: true, anon: false, pub: false, definer: true });
    expect(r?.['config']).toContain('search_path=""');
  });
});

// Fix pass 5b, C1: staff overlap detection sees the member's appointments that RLS hides from the acting role.
describe('app.member_busy', () => {
  const busy = (actor: Actor, memberId: string, exclude: string | null = null, from = FROM, to = TO) =>
    asApi(
      ctxOf(w.b, actor),
      (tx) => tx`select * from app.member_busy(${memberId}::uuid, ${from}::timestamptz, ${to}::timestamptz, ${exclude}::uuid)`,
    );
  const canSelect = (actor: Actor, id: string) =>
    asApi(ctxOf(w.b, actor), async (tx) => (await tx`select id from app.appointments where id = ${id}`).length === 1);

  it('a receptionist gets the trainer session it cannot read, flagged invisible, with id, version and range', async () => {
    const rows = await busy(w.receptionist, w.memberOther.memberId);
    expect(rows).toHaveLength(1); // aCancelled (12:00) is not confirmed
    expect(rows[0]).toMatchObject({ id: w.aOne, version: 1, visible: false });
    expect((rows[0]!['starts_at'] as Date).toISOString()).toBe('2027-01-03T08:00:00.000Z');
    expect((rows[0]!['ends_at'] as Date).toISOString()).toBe('2027-01-03T09:00:00.000Z');
    expect(Object.keys(rows[0]!).sort()).toEqual(['ends_at', 'id', 'starts_at', 'version', 'visible']);
    expect(await canSelect(w.receptionist, w.aOne)).toBe(false);
  });

  it('visible is true exactly when the acting role may read the row (manager, provider trainer, receptionist for meetings)', async () => {
    expect((await busy(w.manager, w.memberOther.memberId))[0]).toMatchObject({ id: w.aOne, visible: true });
    expect((await busy(w.trainerA, w.memberOther.memberId))[0]).toMatchObject({ id: w.aOne, visible: true });
    expect((await busy(w.consultant, w.memberOther.memberId))[0]).toMatchObject({ id: w.aOne, visible: false });
    expect((await busy(w.receptionist, w.memberNone.memberId))[0]).toMatchObject({ id: w.cOne, visible: true });
    expect((await busy(w.consultant, w.memberNone.memberId))[0]).toMatchObject({ id: w.cOne, visible: true });
    expect((await busy(w.manager, w.memberNone.memberId))[0]).toMatchObject({ id: w.cOne, visible: true });
  });

  it('visible never disagrees with the appointments SELECT policy', async () => {
    for (const actor of [w.manager, w.trainerA, w.consultant, w.receptionist]) {
      for (const m of [w.memberOther, w.memberNone]) {
        for (const r of await busy(actor, m.memberId)) {
          expect({ id: r['id'], visible: r['visible'] }).toEqual({ id: r['id'], visible: await canSelect(actor, r['id'] as string) });
        }
      }
    }
  });

  it('excludes p_exclude and anything not confirmed or not overlapping; the range is half-open', async () => {
    expect(await busy(w.manager, w.memberOther.memberId, w.aOne)).toEqual([]);
    expect(await busy(w.manager, w.memberOther.memberId, null, at('11:00'), at('12:00'))).toEqual([]);
    expect(await busy(w.manager, w.memberOther.memberId, null, at('09:00'), at('10:00'))).toEqual([]);
    expect(await busy(w.manager, w.memberOther.memberId, null, at('10:59'), at('11:01'))).toHaveLength(1);
    const wide = await busy(w.manager, w.memberOther.memberId, null, FROM, '2027-01-06T00:00:00+02:00');
    expect(wide.map((r) => r['id'])).toEqual([w.aOne, w.aNextDay]);
  });

  it('members cannot use it: not for themselves, not for anyone else', async () => {
    expect(await busy(w.memberOther, w.memberOther.memberId)).toEqual([]);
    expect(await busy(w.memberA, w.memberOther.memberId)).toEqual([]);
  });

  it('staff who do not see the member get nothing, although the member has confirmed appointments', async () => {
    // trainer B neither trains memberOther nor serves it; trainer A neither trains memberNone nor serves it
    expect(await busy(w.trainerB, w.memberOther.memberId)).toEqual([]);
    expect(await busy(w.trainerA, w.memberNone.memberId)).toEqual([]);
    const [truth] = await owner`select count(*)::int as n from app.appointments where member_id = ${w.memberNone.memberId} and status = 'confirmed'`;
    expect(truth?.['n']).toBeGreaterThan(0);
  });

  it('staff without step-up assurance, an account-level actor, a revoked session and another branch get nothing', async () => {
    const unassured = await seedStaffActor(w.b, 'manager', { write: true, assurance: 'none' });
    expect(await busy(unassured, w.memberOther.memberId)).toEqual([]);
    const account = await seedVerifiedActor();
    expect(await busy(account, w.memberOther.memberId)).toEqual([]);
    const gone = await seedStaffActor(w.b, 'receptionist', { write: true });
    expect(await busy(gone, w.memberNone.memberId)).toHaveLength(1);
    await owner`update app.session_access set state = 'revoked' where id = ${gone.sessionId}`;
    expect(await busy(gone, w.memberNone.memberId)).toEqual([]);
    const other = await seedBranchIn(w.b.orgId);
    const staffThere = await seedStaffActor(other, 'manager', { write: true });
    expect(
      await asApi(
        ctxOf(other, staffThere),
        (tx) => tx`select * from app.member_busy(${w.memberOther.memberId}::uuid, ${FROM}::timestamptz, ${TO}::timestamptz, null)`,
      ),
    ).toEqual([]);
  });

  it('is executable by app_api only, security definer with an empty search_path', async () => {
    const sig = 'app.member_busy(uuid,timestamptz,timestamptz,uuid)';
    const [r] = await owner`
      select has_function_privilege('app_api', ${sig}, 'EXECUTE') as api,
             has_function_privilege('anon', ${sig}, 'EXECUTE') as anon,
             has_function_privilege('authenticated', ${sig}, 'EXECUTE') as authenticated,
             has_function_privilege('public', ${sig}, 'EXECUTE') as pub,
             p.prosecdef as definer, p.proconfig as config
      from pg_proc p where p.oid = ${sig}::regprocedure`;
    expect(r).toMatchObject({ api: true, anon: false, authenticated: false, pub: false, definer: true });
    expect(r?.['config']).toContain('search_path=""');
  });
});
