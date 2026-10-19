import { randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import { beforeAll, describe, expect, it } from 'vitest';
import { asApi, owner } from './support/db.js';
import {
  bookConsultantMeeting,
  bookTrainerSession,
  seedBranch,
  seedMemberActor,
  seedPackage,
  seedPeriod,
  seedRegularHours,
  seedStaffActor,
  seedType,
  setAnchor,
  type Actor,
  type Branch,
} from './support/fixtures.js';

// appointments_select is role-scoped (DATA_MODEL_AND_API.md section 3.1, actor table). Readings of the matrix:
//   trainer      rows where the trainer is the provider (own sessions, including retained and cancelled history
//                after reassignment, D133) and every row of a CURRENT trainee; nothing else
//   consultant   consultant_meeting rows of the consultant's own calendar (provider = the actor)
//   receptionist consultant_meeting rows of the branch (the consultant calendar); no trainer sessions
//   manager      every row of the branch
//   member       own rows only
// Every assertion runs as app_api through asApi; rows are seeded as the owner.

const DAY = '2027-01-03';
const at = (hhmm: string) => `${DAY}T${hhmm}:00+02:00`;
const ctxOf = (b: Branch, actor: Actor) => ({ orgId: b.orgId, branchId: b.branchId, actor });

const visible = async (tx: postgres.TransactionSql): Promise<string[]> =>
  (await tx`select id::text as id from app.appointments`).map((r) => r['id'] as string).sort();
const seeBy = (b: Branch, actor: Actor) => asApi(ctxOf(b, actor), visible);
const ids = (...xs: string[]) => [...xs].sort();

async function profileFor(b: Branch, staffId: string, kind: 'trainer' | 'consultant'): Promise<string> {
  const id = randomUUID();
  await owner`
    insert into app.provider_profiles (id, organization_id, branch_id, staff_id, provider_kind, enabled, whatsapp_opt_in)
    values (${id}, ${b.orgId}, ${b.branchId}, ${staffId}, ${kind}, true, false)`;
  return id;
}

async function assign(b: Branch, memberId: string, trainerStaffId: string, ended = false): Promise<void> {
  await owner`
    insert into app.trainer_assignments
      (organization_id, branch_id, member_id, trainer_staff_id, valid_from, valid_until, reason, actor_role)
    values (${b.orgId}, ${b.branchId}, ${memberId}, ${trainerStaffId}, ${new Date(Date.now() - (ended ? 3 : 0.5) * 86_400_000).toISOString()},
            ${ended ? new Date(Date.now() - 86_400_000).toISOString() : null}, 'test assignment', 'manager')`;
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
  const consultant1 = await seedStaffActor(b, 'consultant', { write: true });
  const consultant2 = await seedStaffActor(b, 'consultant', { write: true });
  const receptionist = await seedStaffActor(b, 'receptionist', { write: true });
  const manager = await seedStaffActor(b, 'manager', { write: true });
  const memberT = await seedMemberActor(b); // current trainee of A
  const memberS = await seedMemberActor(b); // trainee of nobody
  const memberX = await seedMemberActor(b); // was A's, now B's

  const profA = await profileFor(b, trainerA.staffId!, 'trainer');
  const profB = await profileFor(b, trainerB.staffId!, 'trainer');
  const prof1 = await profileFor(b, consultant1.staffId!, 'consultant');
  const prof2 = await profileFor(b, consultant2.staffId!, 'consultant');
  const perA = await seedPeriod(b, profA, DAY);
  const perB = await seedPeriod(b, profB, DAY);
  const per1 = await seedPeriod(b, prof1, DAY);
  const per2 = await seedPeriod(b, prof2, DAY);

  await assign(b, memberT.memberId, trainerA.staffId!);
  await assign(b, memberX.memberId, trainerA.staffId!, true);
  await assign(b, memberX.memberId, trainerB.staffId!);

  const session = async (who: Actor, profileId: string, periodId: string, member: string, hhmm: string) =>
    bookTrainerSession(owner, b, {
      packageId: await seedPackage(b, member, { count: 3 }),
      memberId: member, staffId: who.staffId!, profileId, typeId: typeT, periodId,
      startsAt: at(hhmm), minutes: 60, accountId: who.accountId,
    });
  const meeting = (who: Actor, profileId: string, periodId: string, member: string, hhmm: string) =>
    bookConsultantMeeting(owner, b, {
      memberId: member, staffId: who.staffId!, profileId, typeId: typeC, periodId,
      startsAt: at(hhmm), minutes: 30, accountId: who.accountId,
    });

  const aTrainee = await session(trainerA, profA, perA, memberT.memberId, '10:00');
  const aStranger = await session(trainerA, profA, perA, memberS.memberId, '11:00'); // own provider row, not a trainee
  const aExTrainee = await session(trainerA, profA, perA, memberX.memberId, '12:00'); // retained after reassignment
  const aExCancelled = await session(trainerA, profA, perA, memberX.memberId, '13:00');
  await owner`
    update app.appointments
    set status = 'cancelled', cancelled_at = now(), cancel_reason = 'x', cancel_return_credit = false,
        version = version + 1
    where id = ${aExCancelled}`;
  const bStranger = await session(trainerB, profB, perB, memberS.memberId, '10:00');
  const bTrainee = await session(trainerB, profB, perB, memberT.memberId, '11:00'); // hand-off to another trainer (D136)
  const bExTrainee = await session(trainerB, profB, perB, memberX.memberId, '12:00');
  const m1Stranger = await meeting(consultant1, prof1, per1, memberS.memberId, '10:00');
  const m1Trainee = await meeting(consultant1, prof1, per1, memberT.memberId, '11:00');
  const m2Stranger = await meeting(consultant2, prof2, per2, memberS.memberId, '10:00');

  return {
    b, trainerA, trainerB, consultant1, consultant2, receptionist, manager, memberT, memberS, memberX,
    aTrainee, aStranger, aExTrainee, aExCancelled, bStranger, bTrainee, bExTrainee,
    m1Stranger, m1Trainee, m2Stranger,
  };
}

beforeAll(async () => {
  w = await buildWorld();
}, 60_000);

describe('appointments_select is scoped by the acting role', () => {
  it("trainer cannot read another trainer's appointment for a non-trainee", async () => {
    const seen = await seeBy(w.b, w.trainerA);
    expect(seen).not.toContain(w.bStranger);
    expect(seen).not.toContain(w.bExTrainee); // the ex-trainee is B's now; A keeps only A's own history
    expect(seen).not.toContain(w.m1Stranger);
    expect(seen).not.toContain(w.m2Stranger);
  });

  it('trainer reads own provider rows, current trainee rows (any provider) and retained cancelled history', async () => {
    expect(await seeBy(w.b, w.trainerA)).toEqual(
      ids(w.aTrainee, w.aStranger, w.aExTrainee, w.aExCancelled, w.bTrainee, w.m1Trainee),
    );
  });

  it('a second trainer sees only own provider rows and rows of own current trainees', async () => {
    expect(await seeBy(w.b, w.trainerB)).toEqual(
      ids(w.bStranger, w.bTrainee, w.bExTrainee, w.aExTrainee, w.aExCancelled),
    );
  });

  it('consultant reads only consultant meetings of the own calendar', async () => {
    expect(await seeBy(w.b, w.consultant1)).toEqual(ids(w.m1Stranger, w.m1Trainee));
    expect(await seeBy(w.b, w.consultant2)).toEqual(ids(w.m2Stranger));
  });

  it('receptionist reads the consultant calendar and no trainer session', async () => {
    expect(await seeBy(w.b, w.receptionist)).toEqual(ids(w.m1Stranger, w.m1Trainee, w.m2Stranger));
  });

  it('manager reads every appointment in the branch', async () => {
    expect(await seeBy(w.b, w.manager)).toEqual(
      ids(
        w.aTrainee, w.aStranger, w.aExTrainee, w.aExCancelled, w.bStranger, w.bTrainee, w.bExTrainee,
        w.m1Stranger, w.m1Trainee, w.m2Stranger,
      ),
    );
  });

  it('member reads only own appointments', async () => {
    expect(await seeBy(w.b, w.memberT)).toEqual(ids(w.aTrainee, w.bTrainee, w.m1Trainee));
    expect(await seeBy(w.b, w.memberS)).toEqual(ids(w.aStranger, w.bStranger, w.m1Stranger, w.m2Stranger));
  });

  it('follows the acting role: a staff member with trainer and manager grants sees what the acting role allows', async () => {
    const both = await seedStaffActor(w.b, 'trainer', { write: true });
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${w.b.orgId}, ${w.b.branchId}, ${both.staffId!}, 'manager', true, true)`;
    expect(await seeBy(w.b, both)).toEqual([]); // trainer of nobody, provider of nothing
    expect(await seeBy(w.b, { ...both, role: 'manager' })).toHaveLength(10);
  });

  it('a claimed role without a live grant reads nothing', async () => {
    expect(await seeBy(w.b, { ...w.trainerA, role: 'manager' })).toEqual([]);
    expect(await seeBy(w.b, { ...w.consultant1, role: 'receptionist' })).toEqual([]);
    expect(await seeBy(w.b, { ...w.receptionist, role: 'consultant' })).toEqual([]);
  });

  it('a staff actor from another branch reads nothing here', async () => {
    const other = await seedBranch();
    const mgr = await seedStaffActor(other, 'manager', { write: true });
    expect(await asApi({ orgId: w.b.orgId, branchId: w.b.branchId, actor: mgr }, visible)).toEqual([]);
  });
});
