import { beforeAll, describe, expect, it } from 'vitest';
import { asApi, owner, type ApiContext } from './support/db.js';
import {
  seedBranch,
  seedBranchIn,
  seedStaff,
  seedStaffActor,
  type Actor,
  type Branch,
} from './support/fixtures.js';
import type { StaffRole } from '../../../packages/booking-domain/src/roles.js';

/**
 * D512b, D408: app.staff_branches_for_actor() lists, for each staff member the actor may administer in the context branch,
 * the branches where that person holds a live grant AND the actor manages (a live grant of a role carrying staff.admin, with
 * the actor's own access to that branch on). A branch manager never learns that a person also works elsewhere. Synthetic data.
 */

type Row = { staff_id: string; branch_id: string; name_he: string; name_en: string | null };
const ctxOf = (b: Branch, actor: Actor): ApiContext => ({ orgId: b.orgId, branchId: b.branchId, actor });

/** What the function answers to `actor` acting in branch `b`. */
async function listed(b: Branch, actor: Actor): Promise<Row[]> {
  const rows = await asApi(
    ctxOf(b, actor),
    (tx) => tx`select staff_id, branch_id, name_he, name_en from app.staff_branches_for_actor()`,
  );
  return rows as unknown as Row[];
}

/** The branch ids listed for one person, sorted. */
const branchesOf = (rows: Row[], staffId: string) =>
  rows
    .filter((r) => r.staff_id === staffId)
    .map((r) => r.branch_id)
    .sort();

const grant = (b: Branch, staffId: string, role: StaffRole, write = true) =>
  owner`
    insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
    values (${b.orgId}, ${b.branchId}, ${staffId}, ${role}, true, ${write})`;

const revoke = (b: Branch, staffId: string, role: StaffRole) =>
  owner`
    update app.staff_role_grants set revoked_at = now()
     where branch_id = ${b.branchId} and staff_id = ${staffId} and role = ${role} and revoked_at is null`;

const accessOff = (b: Branch, staffId: string) =>
  owner`insert into app.staff_branch_access_off (organization_id, branch_id, staff_id) values (${b.orgId}, ${b.branchId}, ${staffId})`;
const accessOn = (b: Branch, staffId: string) =>
  owner`delete from app.staff_branch_access_off where branch_id = ${b.branchId} and staff_id = ${staffId}`;

type W = {
  a: Branch;
  b: Branch;
  other: Branch;
  manager: Actor; // manager in A only
  dual: Actor; // manager in A and in B
  dualTrainerB: Actor; // manager in A, trainer in B
  trainer: Actor; // trainer in A
  readOnly: Actor; // manager in A without write
  twoBranch: string; // consultant in A and B, plus trainer in A
  onlyA: string;
  onlyB: string;
  revokedB: string; // live in A, revoked in B
  nowhere: string; // no live grant anywhere
  foreign: Actor; // another organization
};
let w: W;

beforeAll(async () => {
  const a = await seedBranch();
  const b = await seedBranchIn(a.orgId);
  const other = await seedBranch();
  await owner`update app.branches set name_he = 'ב-סניף', name_en = 'Branch A' where id = ${a.branchId}`;
  await owner`update app.branches set name_he = 'א-סניף', name_en = null where id = ${b.branchId}`;
  const wr = { write: true };
  const dual = await seedStaffActor(a, 'manager', wr);
  await grant(b, dual.staffId!, 'manager');
  const dualTrainerB = await seedStaffActor(a, 'manager', wr);
  await grant(b, dualTrainerB.staffId!, 'trainer');
  const twoBranch = await seedStaff(a.orgId);
  await grant(a, twoBranch, 'consultant');
  await grant(a, twoBranch, 'trainer');
  await grant(b, twoBranch, 'consultant');
  const onlyA = await seedStaff(a.orgId);
  await grant(a, onlyA, 'trainer');
  const onlyB = await seedStaff(a.orgId);
  await grant(b, onlyB, 'trainer');
  const revokedB = await seedStaff(a.orgId);
  await grant(a, revokedB, 'trainer');
  await grant(b, revokedB, 'trainer');
  await revoke(b, revokedB, 'trainer');
  const nowhere = await seedStaff(a.orgId);
  w = {
    a,
    b,
    other,
    manager: await seedStaffActor(a, 'manager', wr),
    dual,
    dualTrainerB,
    trainer: await seedStaffActor(a, 'trainer', wr),
    readOnly: await seedStaffActor(a, 'manager'),
    twoBranch,
    onlyA,
    onlyB,
    revokedB,
    nowhere,
    foreign: await seedStaffActor(other, 'manager', wr),
  };
  // Another organization's person, with a live grant in its own branch.
  const foreignPerson = await seedStaff(other.orgId);
  await grant(other, foreignPerson, 'trainer');
});

describe('app.staff_branches_for_actor', () => {
  it('is a definer function with an empty search_path, executable by app_api only', async () => {
    const sig = 'app.staff_branches_for_actor()';
    const [r] = await owner`
      select has_function_privilege('app_api', ${sig}, 'EXECUTE') as api,
             has_function_privilege('app_worker', ${sig}, 'EXECUTE') as worker,
             has_function_privilege('anon', ${sig}, 'EXECUTE') as anon,
             has_function_privilege('authenticated', ${sig}, 'EXECUTE') as authenticated,
             has_function_privilege('public', ${sig}, 'EXECUTE') as pub,
             p.prosecdef as definer, p.proconfig as config
        from pg_proc p where p.oid = ${sig}::regprocedure`;
    expect(r).toMatchObject({ api: true, worker: false, anon: false, authenticated: false, pub: false, definer: true });
    expect(r?.['config']).toContain('search_path=""');
  });

  it('a manager of A alone sees only A for a person who works in A and B, once even with two roles in A', async () => {
    const rows = await listed(w.a, w.manager);
    expect(branchesOf(rows, w.twoBranch)).toEqual([w.a.branchId]);
    expect(rows.filter((r) => r.staff_id === w.twoBranch)).toHaveLength(1);
    expect(rows.some((r) => r.branch_id === w.b.branchId)).toBe(false);
  });

  it('carries the branch names', async () => {
    const rows = await listed(w.a, w.manager);
    expect(rows.find((r) => r.staff_id === w.onlyA)).toMatchObject({ name_he: 'ב-סניף', name_en: 'Branch A' });
  });

  it('a manager of A and B sees both, from either context branch, and the other branch name with a null English name', async () => {
    for (const ctx of [w.a, w.b]) {
      const rows = await listed(ctx, w.dual);
      expect(branchesOf(rows, w.twoBranch)).toEqual([w.a.branchId, w.b.branchId].sort());
      expect(rows.filter((r) => r.staff_id === w.twoBranch)).toHaveLength(2);
    }
    const rows = await listed(w.a, w.dual);
    expect(rows.find((r) => r.staff_id === w.twoBranch && r.branch_id === w.b.branchId)).toMatchObject({
      name_he: 'א-סניף',
      name_en: null,
    });
  });

  it('a person who works only elsewhere is not listed, nor is a person with no live grant', async () => {
    const rows = await listed(w.a, w.dual);
    expect(branchesOf(rows, w.onlyB)).toEqual([]);
    expect(branchesOf(rows, w.nowhere)).toEqual([]);
    // From B the person of B is listed (only in B), and the person of A alone is not.
    const fromB = await listed(w.b, w.dual);
    expect(branchesOf(fromB, w.onlyB)).toEqual([w.b.branchId]);
    expect(branchesOf(fromB, w.onlyA)).toEqual([]);
  });

  it('a revoked grant of the person is not listed', async () => {
    const rows = await listed(w.a, w.dual);
    expect(branchesOf(rows, w.revokedB)).toEqual([w.a.branchId]);
  });

  it('a revoked grant of the person in the context branch removes the person', async () => {
    const p = await seedStaff(w.a.orgId);
    await grant(w.a, p, 'trainer');
    await grant(w.b, p, 'trainer');
    await revoke(w.a, p, 'trainer');
    // No live grant in A while holding one elsewhere: not in the actor's branch.
    expect(branchesOf(await listed(w.a, w.dual), p)).toEqual([]);
  });

  it('an actor whose access to B is off sees only A, and sees B again when it is back on', async () => {
    await accessOff(w.b, w.dual.staffId!);
    try {
      expect(branchesOf(await listed(w.a, w.dual), w.twoBranch)).toEqual([w.a.branchId]);
    } finally {
      await accessOn(w.b, w.dual.staffId!);
    }
    expect(branchesOf(await listed(w.a, w.dual), w.twoBranch)).toEqual([w.a.branchId, w.b.branchId].sort());
  });

  it('a person whose own access to B is off is still listed for B', async () => {
    await accessOff(w.b, w.twoBranch);
    try {
      expect(branchesOf(await listed(w.a, w.dual), w.twoBranch)).toEqual([w.a.branchId, w.b.branchId].sort());
    } finally {
      await accessOn(w.b, w.twoBranch);
    }
  });

  it('a revoked grant of the actor in B hides B', async () => {
    const m = await seedStaffActor(w.a, 'manager', { write: true });
    await grant(w.b, m.staffId!, 'manager');
    expect(branchesOf(await listed(w.a, m), w.twoBranch)).toEqual([w.a.branchId, w.b.branchId].sort());
    await revoke(w.b, m.staffId!, 'manager');
    expect(branchesOf(await listed(w.a, m), w.twoBranch)).toEqual([w.a.branchId]);
  });

  it('an actor whose role in B has no staff.admin (a trainer there) sees only A', async () => {
    expect(branchesOf(await listed(w.a, w.dualTrainerB), w.twoBranch)).toEqual([w.a.branchId]);
  });

  it('an actor whose manager grant in B is read-only sees only A', async () => {
    const m = await seedStaffActor(w.a, 'manager', { write: true });
    await grant(w.b, m.staffId!, 'manager', false);
    expect(branchesOf(await listed(w.a, m), w.twoBranch)).toEqual([w.a.branchId]);
  });

  it('a trainer, and a manager without a writable grant, get no rows at all', async () => {
    expect(await listed(w.a, w.trainer)).toEqual([]);
    expect(await listed(w.a, w.readOnly)).toEqual([]);
  });

  it('another organization: nobody of it is listed to this one, and nobody of this one to it', async () => {
    const mine = await listed(w.a, w.dual);
    expect(mine.some((r) => r.branch_id === w.other.branchId)).toBe(false);
    expect(await listed(w.other, w.foreign)).not.toContainEqual(expect.objectContaining({ staff_id: w.twoBranch }));
    expect((await listed(w.other, w.foreign)).every((r) => r.branch_id === w.other.branchId)).toBe(true);
  });

  it('a person of this organization is not listed to an actor acting in another organization branch', async () => {
    // The actor of the other organization has no grant in A or B, so a context pointing at A gives nothing.
    const rows = await asApi(
      { orgId: w.a.orgId, branchId: w.a.branchId, actor: w.foreign },
      (tx) => tx`select staff_id from app.staff_branches_for_actor()`,
    );
    expect(rows).toHaveLength(0);
  });
});
