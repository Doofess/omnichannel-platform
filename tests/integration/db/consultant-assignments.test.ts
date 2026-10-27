import type postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import { asApi, expectRule, expectSqlState, owner } from './support/db.js';
import {
  seedBranch,
  seedMember,
  seedMemberActor,
  seedProvider,
  seedStaffActor,
  type Actor,
  type Branch,
} from './support/fixtures.js';

// Consultant assignments (plan 21, Task 3): each member has at most one current assigned consultant, history is kept
// and closed rows never change. The table mirrors trainer_assignments; receptionists, consultants and managers write
// it, trainers do not. Fixtures are seeded as the owner; actor sessions run as app_api through asApi.

const ctxOf = (b: Branch, actor: Actor) => ({ orgId: b.orgId, branchId: b.branchId, actor });
type Role = 'trainer' | 'consultant' | 'receptionist' | 'manager';
type StaffActor = Actor & { staffId: string };
const staffOf = (b: Branch, role: Role) => seedStaffActor(b, role, { write: true }) as Promise<StaffActor>;

class Rollback extends Error {}
/** Runs `fn` as the actor and rolls the transaction back afterwards (it must not throw). */
async function dry<T>(b: Branch, actor: Actor, fn: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
  let out!: T;
  try {
    await asApi(ctxOf(b, actor), async (tx) => {
      out = await fn(tx);
      throw new Rollback();
    });
  } catch (e) {
    if (!(e instanceof Rollback)) throw e;
  }
  return out;
}

async function world() {
  const b = await seedBranch();
  const { memberId } = await seedMember(b);
  const consultant = await seedProvider(b, 'consultant');
  const trainer = await seedProvider(b, 'trainer');
  return { b, memberId, consultant, trainer };
}
type World = Awaited<ReturnType<typeof world>>;

/** A consultant assignment as the owner; `closed` makes it a past, closed row. */
async function seedAssignment(
  w: World,
  consultantStaffId: string,
  opts: { memberId?: string; from?: string; until?: string | null } = {},
): Promise<string> {
  const [row] = await owner`
    insert into app.consultant_assignments
      (organization_id, branch_id, member_id, consultant_staff_id, valid_from, valid_until, reason, actor_role)
    values (${w.b.orgId}, ${w.b.branchId}, ${opts.memberId ?? w.memberId}, ${consultantStaffId},
            ${opts.from ?? new Date(Date.now() - 172_800_000).toISOString()}::timestamptz,
            ${opts.until ?? null}::timestamptz, 'seed', 'manager')
    returning id::text as id`;
  return row?.['id'] as string;
}

const insertAs = (w: World, actor: StaffActor, consultantStaffId: string, memberId = w.memberId) =>
  (tx: postgres.TransactionSql) => tx`
    insert into app.consultant_assignments
      (organization_id, branch_id, member_id, consultant_staff_id, valid_from, reason, actor_user_id,
       actor_staff_id, actor_role)
    values (${w.b.orgId}, ${w.b.branchId}, ${memberId}, ${consultantStaffId}, now(), 'assign',
            ${actor.accountId}, ${actor.staffId}, ${actor.role})
    returning id::text as id`;

describe('consultant assignments', () => {
  it('one open assignment per member', async () => {
    const w = await world();
    await seedAssignment(w, w.consultant.staffId);
    const second = await seedProvider(w.b, 'consultant');
    await expectSqlState(
      seedAssignment(w, second.staffId),
      '23P01',
      'consultant_assignments_no_overlap',
    );
    // another member is independent, and history before the open row is fine
    const other = await seedMember(w.b);
    await seedAssignment(w, second.staffId, { memberId: other.memberId });
    await seedAssignment(w, second.staffId, {
      from: new Date(Date.now() - 864_000_000).toISOString(),
      until: new Date(Date.now() - 432_000_000).toISOString(),
    });
  });

  it('closed rows immutable', async () => {
    const w = await world();
    const id = await seedAssignment(w, w.consultant.staffId);
    // ending an open row is the one allowed change
    await owner`update app.consultant_assignments set valid_until = now() where id = ${id}`;
    await expectRule(
      owner`update app.consultant_assignments set reason = 'edited' where id = ${id}`,
      'APPEND_ONLY',
    );
    await expectRule(owner`update app.consultant_assignments set valid_until = null where id = ${id}`, 'APPEND_ONLY');
    await expectRule(owner`delete from app.consultant_assignments where id = ${id}`, 'APPEND_ONLY');
  });

  it('trainer cannot insert', async () => {
    const w = await world();
    const trainer = await staffOf(w.b, 'trainer');
    await expectSqlState(
      asApi(ctxOf(w.b, trainer), insertAs(w, trainer, w.consultant.staffId)),
      '42501',
    );
    const member = await seedMemberActor(w.b);
    await expectSqlState(
      asApi(ctxOf(w.b, member), (tx) => tx`
        insert into app.consultant_assignments
          (organization_id, branch_id, member_id, consultant_staff_id, valid_from, reason, actor_role)
        values (${w.b.orgId}, ${w.b.branchId}, ${member.memberId}, ${w.consultant.staffId}, now(), 'x', 'member')`),
      '42501',
    );
  });

  it('receptionist inserts', async () => {
    const w = await world();
    for (const role of ['receptionist', 'consultant', 'manager'] as const) {
      const actor = await staffOf(w.b, role);
      const id = await dry(w.b, actor, insertAs(w, actor, w.consultant.staffId));
      expect(id).toHaveLength(1);
    }
    // a receptionist also ends one; a trainer ends none
    await seedAssignment(w, w.consultant.staffId);
    const end = (tx: postgres.TransactionSql) => tx`
      update app.consultant_assignments set valid_until = now()
      where member_id = ${w.memberId} and valid_until is null returning id`;
    const receptionist = await staffOf(w.b, 'receptionist');
    await dry(w.b, receptionist, async (tx) => expect(await end(tx)).toHaveLength(1));
    const trainer = await staffOf(w.b, 'trainer');
    await asApi(ctxOf(w.b, trainer), async (tx) => expect(await end(tx)).toHaveLength(0));
  });

  it('non-consultant staff refused', async () => {
    const w = await world();
    const manager = await staffOf(w.b, 'manager');
    // a trainer's staff id is no consultant, whoever inserts
    await expectRule(asApi(ctxOf(w.b, manager), insertAs(w, manager, w.trainer.staffId)), 'PROVIDER_UNAVAILABLE');
    await expectRule(seedAssignment(w, w.trainer.staffId), 'PROVIDER_UNAVAILABLE');
    // a consultant grant that was revoked is no consultant either
    await owner`
      update app.staff_role_grants set revoked_at = now()
      where staff_id = ${w.consultant.staffId} and role = 'consultant'`;
    await expectRule(seedAssignment(w, w.consultant.staffId), 'PROVIDER_UNAVAILABLE');
    // nor a consultant of another branch
    const otherBranch = await seedBranch();
    const elsewhere = await seedProvider(otherBranch, 'consultant');
    await expectRule(seedAssignment(w, elsewhere.staffId), 'PROVIDER_UNAVAILABLE');
  });

  it('reads: receptionist, consultant, manager, the named consultant and the member; not a trainer or another member', async () => {
    const w = await world();
    const id = await seedAssignment(w, w.consultant.staffId);
    const idsFor = (actor: Actor) =>
      asApi(ctxOf(w.b, actor), (tx) => tx`select id::text as id from app.consultant_assignments`).then((rows) =>
        rows.map((r) => r['id']),
      );
    for (const role of ['receptionist', 'consultant', 'manager'] as const) {
      expect(await idsFor(await staffOf(w.b, role))).toEqual([id]);
    }
    expect(await idsFor(await staffOf(w.b, 'trainer'))).toEqual([]);
    // the named consultant reads their own row, even acting under another role they hold
    const named = (await seedStaffActor(w.b, 'consultant', { write: true })) as StaffActor;
    const namedId = await seedAssignment(w, named.staffId, { memberId: (await seedMember(w.b)).memberId });
    expect(await idsFor(named)).toContain(namedId);
    // a member reads only their own row
    const mine = await seedMemberActor(w.b);
    expect(await idsFor(mine)).toEqual([]);
    const own = await seedAssignment(w, w.consultant.staffId, { memberId: mine.memberId });
    expect(await idsFor(mine)).toEqual([own]);
  });
});
