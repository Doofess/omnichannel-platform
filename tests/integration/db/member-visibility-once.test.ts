import { randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import { applyApiContext, owner, type ApiContext } from './support/db.js';
import {
  bookTrainerSession,
  seedBranch,
  seedBranchIn,
  seedMember,
  seedMemberActor,
  seedPackage,
  seedPeriod,
  seedRegularHours,
  seedStaffActor,
  seedType,
  type Actor,
  type Branch,
} from './support/fixtures.js';

// The member list's visibility is evaluated once per statement: member_records, customers, trainer_assignments,
// workout_packages and credit_ledger (and customer_numbers through its member_records subquery) no longer call
// app.staff_sees_member per row. The oracle is app.staff_sees_member itself, evaluated as the owner with the same
// settings (it is unchanged), so these tests pass on the old policies and must keep passing on the new ones.

const START = '2027-01-03T10:00:00+02:00';
const ctxOf = (b: Branch, actor: Actor): ApiContext => ({ orgId: b.orgId, branchId: b.branchId, actor });

async function ensureProfile(b: Branch, staffId: string): Promise<string> {
  const [existing] = await owner`
    select id from app.provider_profiles
    where organization_id = ${b.orgId} and branch_id = ${b.branchId} and staff_id = ${staffId}`;
  if (existing) return existing['id'] as string;
  const id = randomUUID();
  await owner`
    insert into app.provider_profiles (id, organization_id, branch_id, staff_id, provider_kind, enabled, whatsapp_opt_in)
    values (${id}, ${b.orgId}, ${b.branchId}, ${staffId}, 'trainer', true, false)`;
  return id;
}

/** A trainer assignment, current unless `ended` (then it ran from five to three days ago, before any current one). */
async function assign(b: Branch, memberId: string, trainerStaffId: string, ended = false): Promise<void> {
  await ensureProfile(b, trainerStaffId);
  await owner`
    insert into app.trainer_assignments
      (organization_id, branch_id, member_id, trainer_staff_id, valid_from, valid_until, reason, actor_role)
    values (${b.orgId}, ${b.branchId}, ${memberId}, ${trainerStaffId},
            now() - make_interval(days => ${ended ? 5 : 2}),
            ${ended ? new Date(Date.now() - 3 * 86_400_000).toISOString() : null}, 'test assignment', 'manager')`;
}

type Fixture = {
  b: Branch;
  trainer: Actor;
  other: Actor;
  /** current trainees of `trainer` */
  a: string;
  bb: string;
  /** ex-trainee (now with `other`) kept visible by a retained session, cancelled or not */
  retained: string;
  cancelledRetained: string;
  /** ex-trainee without a session, and a stranger */
  exNoSession: string;
  stranger: string;
  /** the member of `memberActor` (assigned to `other`) */
  memberActor: Actor & { memberId: string };
  /** another branch of the same organisation: a trainee of `trainer` and a session with `trainer` there */
  b2: Branch;
  otherBranchTrainee: string;
  all: string[];
};

async function bookRetained(
  b: Branch,
  trainer: Actor,
  typeId: string,
  periodId: string,
  memberId: string,
  startsAt: string,
  cancel: boolean,
): Promise<void> {
  const id = await bookTrainerSession(owner, b, {
    packageId: await seedPackage(b, memberId, { count: 3 }),
    memberId,
    staffId: trainer.staffId!,
    profileId: await ensureProfile(b, trainer.staffId!),
    typeId,
    periodId,
    startsAt,
    minutes: 60,
    accountId: trainer.accountId,
  });
  if (cancel) {
    await owner`
      update app.appointments
      set status = 'cancelled', cancelled_at = now(), cancel_reason = 'x', cancel_return_credit = false,
          version = version + 1
      where id = ${id}`;
  }
}

async function fixture(): Promise<Fixture> {
  const b = await seedBranch();
  await seedRegularHours(b);
  const typeId = await seedType(b, 'trainer_session');
  const trainer = await seedStaffActor(b, 'trainer', { write: true });
  const other = await seedStaffActor(b, 'trainer', { write: true });
  const periodId = await seedPeriod(b, await ensureProfile(b, trainer.staffId!), '2027-01-03');
  const mk = async (counselling = false) => {
    const { memberId } = await seedMember(b);
    await seedPackage(b, memberId, { count: 5 });
    if (counselling) await seedPackage(b, memberId, { count: 2, kind: 'counselling' });
    return memberId;
  };
  const a = await mk(true);
  const bb = await mk();
  const retained = await mk(true);
  const cancelledRetained = await mk();
  const exNoSession = await mk(true);
  const stranger = await mk(true);
  await assign(b, a, trainer.staffId!);
  await assign(b, bb, trainer.staffId!);
  await assign(b, retained, other.staffId!);
  await assign(b, cancelledRetained, other.staffId!);
  await assign(b, exNoSession, trainer.staffId!, true);
  await assign(b, exNoSession, other.staffId!);
  await bookRetained(b, trainer, typeId, periodId, retained, START, false);
  await bookRetained(b, trainer, typeId, periodId, cancelledRetained, '2027-01-03T12:00:00+02:00', true);

  const memberActor = await seedMemberActor(b);
  await seedPackage(b, memberActor.memberId, { count: 4 });
  await assign(b, memberActor.memberId, other.staffId!);

  const b2 = await seedBranchIn(b.orgId);
  await seedRegularHours(b2);
  const typeId2 = await seedType(b2, 'trainer_session');
  const periodId2 = await seedPeriod(b2, await ensureProfile(b2, trainer.staffId!), '2027-01-03');
  const { memberId: otherBranchTrainee } = await seedMember(b2);
  await seedPackage(b2, otherBranchTrainee, { count: 3 });
  await assign(b2, otherBranchTrainee, trainer.staffId!);
  await bookRetained(b2, trainer, typeId2, periodId2, otherBranchTrainee, '2027-01-03T14:00:00+02:00', false);

  return {
    b, trainer, other, a, bb, retained, cancelledRetained, exNoSession, stranger, memberActor, b2,
    otherBranchTrainee,
    all: [a, bb, retained, cancelledRetained, exNoSession, stranger, memberActor.memberId],
  };
}

const TABLES = ['member_records', 'customers', 'customer_numbers', 'trainer_assignments', 'workout_packages', 'credit_ledger'] as const;
type Table = (typeof TABLES)[number];
type Snapshot = Record<Table, string[]>;

/** The primary-key (customer_numbers: customer_id) values of every changed table, sorted. */
async function readAll(tx: postgres.TransactionSql): Promise<Snapshot> {
  const ids = async (rows: Promise<postgres.RowList<postgres.Row[]>>): Promise<string[]> =>
    (await rows).map((r) => r['k'] as string).sort();
  return {
    member_records: await ids(tx`select id::text as k from app.member_records`),
    customers: await ids(tx`select id::text as k from app.customers`),
    customer_numbers: await ids(tx`select customer_id::text as k from app.customer_numbers`),
    trainer_assignments: await ids(tx`select id::text as k from app.trainer_assignments`),
    workout_packages: await ids(tx`select id::text as k from app.workout_packages`),
    credit_ledger: await ids(tx`select id::text as k from app.credit_ledger`),
  };
}

/**
 * What the policies must show, computed as the owner (no RLS) from app.staff_sees_member with the actor's settings:
 * a member is visible when staff_sees_member or it is the actor's own member record; the other tables follow their
 * policy conditions around that.
 */
async function oracle(tx: postgres.TransactionSql, b: Branch): Promise<Snapshot> {
  const rows = async (q: Promise<postgres.RowList<postgres.Row[]>>): Promise<string[]> =>
    (await q).map((r) => r['k'] as string).sort();
  const org = b.orgId;
  const br = b.branchId;
  const visibleMembers = tx`
    select m.id from app.member_records m
    where m.organization_id = ${org} and m.branch_id = ${br}
      and (app.staff_sees_member(m.id) or m.id = app.actor_member_id())`;
  return {
    member_records: await rows(tx`select v.id::text as k from (${visibleMembers}) v`),
    customers: await rows(tx`
      select c.id::text as k from app.customers c
      where c.organization_id = ${org}
        and exists (select 1 from app.member_records m
                    where m.customer_id = c.id and m.organization_id = ${org} and m.branch_id = ${br}
                      and (app.staff_sees_member(m.id) or m.id = app.actor_member_id()))`),
    customer_numbers: await rows(tx`
      select n.customer_id::text as k from app.customer_numbers n
      where n.organization_id = ${org} and app.actor_is_staff()
        and exists (select 1 from app.member_records m
                    where m.customer_id = n.customer_id and m.organization_id = ${org} and m.branch_id = ${br}
                      and (app.staff_sees_member(m.id) or m.id = app.actor_member_id()))`),
    trainer_assignments: await rows(tx`
      select t.id::text as k from app.trainer_assignments t
      where t.organization_id = ${org} and t.branch_id = ${br}
        and (app.staff_sees_member(t.member_id) or t.member_id = app.actor_member_id())`),
    workout_packages: await rows(tx`
      select p.id::text as k from app.workout_packages p
      where p.organization_id = ${org} and p.branch_id = ${br}
        and ((app.staff_sees_member(p.member_id) and (app.ctx_role() <> 'receptionist' or p.kind = 'counselling'))
             or p.member_id = app.actor_member_id())`),
    credit_ledger: await rows(tx`
      select l.id::text as k from app.credit_ledger l
      where l.organization_id = ${org} and l.branch_id = ${br}
        and ((app.staff_sees_member(l.member_id)
              and (app.ctx_role() <> 'receptionist' or app.ledger_is_counselling(l.package_id, l.appointment_id)))
             or l.member_id = app.actor_member_id())`),
  };
}

/** The expected and the actual rows for one actor, in one transaction (same settings, same snapshot). */
async function compare(ctx: ApiContext): Promise<{ expected: Snapshot; actual: Snapshot }> {
  return (await owner.begin(async (tx) => {
    await applyApiContext(tx, ctx);
    const expected = await oracle(tx, { orgId: ctx.orgId, branchId: ctx.branchId });
    await tx`SET LOCAL ROLE app_api`;
    return { expected, actual: await readAll(tx) };
  })) as { expected: Snapshot; actual: Snapshot };
}

const memberIdsOf = async (ctx: ApiContext): Promise<string[]> =>
  (await compare(ctx)).actual.member_records;

describe('member visibility is evaluated once per statement', () => {
  it('as a trainer every changed table shows exactly the rows staff_sees_member allows', async () => {
    const f = await fixture();
    const { expected, actual } = await compare(ctxOf(f.b, f.trainer));
    // Not vacuous: current trainees, an ex-trainee with a retained session (also a cancelled one, D133); not an
    // ex-trainee without a session, a stranger, or the other trainer's own member.
    expect(expected.member_records).toEqual(
      [f.a, f.bb, f.retained, f.cancelledRetained].sort(),
    );
    expect(expected.member_records).not.toContain(f.exNoSession);
    expect(expected.member_records).not.toContain(f.stranger);
    for (const t of TABLES) expect(actual[t], t).toEqual(expected[t]);
    expect(actual.workout_packages.length).toBeGreaterThan(0);
    expect(actual.credit_ledger.length).toBeGreaterThan(0);
  });

  it('consultant, receptionist, manager and the member role see the same rows as before', async () => {
    const f = await fixture();
    const consultant = await seedStaffActor(f.b, 'consultant', { write: true });
    const receptionist = await seedStaffActor(f.b, 'receptionist', { write: true });
    const manager = await seedStaffActor(f.b, 'manager', { write: true });
    for (const actor of [consultant, receptionist, manager, f.memberActor]) {
      const { expected, actual } = await compare(ctxOf(f.b, actor));
      for (const t of TABLES) expect(actual[t], `${actor.role} ${t}`).toEqual(expected[t]);
      if (actor.role === 'member') {
        expect(actual.member_records).toEqual([f.memberActor.memberId]);
        expect(actual.workout_packages).toHaveLength(1);
      } else {
        // every member of this branch (and only this branch's)
        expect(actual.member_records).toEqual([...f.all].sort());
      }
    }
    // the receptionist sees counselling packages only, not personal ones
    const rec = await compare(ctxOf(f.b, receptionist));
    const [personal] = await owner`
      select count(*)::int as n from app.workout_packages where branch_id = ${f.b.branchId} and kind <> 'counselling'`;
    const [all] = await owner`
      select count(*)::int as n from app.workout_packages where branch_id = ${f.b.branchId}`;
    expect(rec.actual.workout_packages.length).toBe((all?.['n'] as number) - (personal?.['n'] as number));
    expect(rec.actual.workout_packages.length).toBeGreaterThan(0);
    expect(personal?.['n']).toBeGreaterThan(0);
  });

  it("another branch's trainee of the same staff member stays invisible", async () => {
    const f = await fixture();
    const { actual } = await compare(ctxOf(f.b, f.trainer));
    expect(actual.member_records).not.toContain(f.otherBranchTrainee);
    const [pkg] = await owner`
      select id::text as id from app.workout_packages where member_id = ${f.otherBranchTrainee}`;
    expect(actual.workout_packages).not.toContain(pkg?.['id']);
    // and in the other branch (where the staff member also holds a trainer grant) only that branch's trainee shows
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${f.b2.orgId}, ${f.b2.branchId}, ${f.trainer.staffId!}, 'trainer', true, true)`;

    const other = await compare(ctxOf(f.b2, { ...f.trainer, role: 'trainer' }));
    expect(other.actual.member_records).toEqual([f.otherBranchTrainee]);
    for (const t of TABLES) expect(other.actual[t], t).toEqual(other.expected[t]);
  });

  it('a revoked session sees no rows on any changed table', async () => {
    const f = await fixture();
    const manager = await seedStaffActor(f.b, 'manager', { write: true });
    for (const actor of [f.trainer, manager, f.memberActor]) {
      const before = await compare(ctxOf(f.b, actor));
      expect(before.actual.member_records.length, `${actor.role} sees rows before`).toBeGreaterThan(0);
      await owner`update app.session_access set state = 'revoked' where id = ${actor.sessionId}`;
      const after = await compare(ctxOf(f.b, actor));
      for (const t of TABLES) {
        expect(after.actual[t], `${actor.role} ${t}`).toEqual([]);
        expect(after.expected[t], `${actor.role} ${t} oracle`).toEqual([]);
      }
    }
  });

  it('a trainer acting as receptionist sees the receptionist set, not the union', async () => {
    const f = await fixture();
    // the same staff member also holds a receptionist grant
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${f.b.orgId}, ${f.b.branchId}, ${f.trainer.staffId!}, 'receptionist', true, true)`;
    const asReceptionist = { ...f.trainer, role: 'receptionist' } as Actor;
    const asTrainer = { ...f.trainer, role: 'trainer' } as Actor;

    const rec = await compare(ctxOf(f.b, asReceptionist));
    for (const t of TABLES) expect(rec.actual[t], `receptionist ${t}`).toEqual(rec.expected[t]);
    expect(rec.actual.member_records).toEqual([...f.all].sort());
    // personal packages stay hidden from the receptionist set even for this trainer's own trainees
    const personal = await owner`
      select id::text as id from app.workout_packages
      where member_id = ${f.a} and kind <> 'counselling'`;
    for (const p of personal) expect(rec.actual.workout_packages).not.toContain(p['id']);

    const tr = await compare(ctxOf(f.b, asTrainer));
    for (const t of TABLES) expect(tr.actual[t], `trainer ${t}`).toEqual(tr.expected[t]);
    expect(tr.actual.member_records).toEqual([f.a, f.bb, f.retained, f.cancelledRetained].sort());
    expect(await memberIdsOf(ctxOf(f.b, asReceptionist))).toHaveLength(f.all.length);
  });
});

describe('app.actor_trainer_member_ids', () => {
  it('is not executable by PUBLIC or anon, only by app_api', async () => {
    const [row] = await owner`
      select has_function_privilege('public', 'app.actor_trainer_member_ids()', 'EXECUTE') as pub,
             has_function_privilege('anon', 'app.actor_trainer_member_ids()', 'EXECUTE') as anon,
             has_function_privilege('authenticated', 'app.actor_trainer_member_ids()', 'EXECUTE') as authed,
             has_function_privilege('app_api', 'app.actor_trainer_member_ids()', 'EXECUTE') as api`;
    expect(row).toEqual({ pub: false, anon: false, authed: false, api: true });
  });

  it("returns the actor's current trainees and members of own appointments in the branch, nothing for a non-staff actor", async () => {
    const f = await fixture();
    const idsAs = async (ctx: ApiContext): Promise<string[]> =>
      (await owner.begin(async (tx) => {
        await tx`SET LOCAL ROLE app_api`;
        await applyApiContext(tx, ctx);
        const [r] = await tx`select app.actor_trainer_member_ids()::text[] as ids`;
        return [...((r?.['ids'] as string[]) ?? [])].sort();
      })) as string[];
    expect(await idsAs(ctxOf(f.b, f.trainer))).toEqual([f.a, f.bb, f.retained, f.cancelledRetained].sort());
    expect(await idsAs(ctxOf(f.b, f.memberActor))).toEqual([]);
    const revoked = await seedStaffActor(f.b, 'trainer', { write: true });
    await owner`update app.session_access set state = 'revoked' where id = ${revoked.sessionId}`;
    expect(await idsAs(ctxOf(f.b, revoked))).toEqual([]);
  });
});
