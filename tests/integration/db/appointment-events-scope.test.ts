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
  seedOperation,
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


// appointment_events_select follows appointments_select: an event is visible exactly when its appointment is
// visible to the acting role (same rule set, evaluated under RLS), so the audit trail never leaks beyond the
// role-scoped appointment rows.
async function seedEvents(): Promise<Map<string, string>> {
  const all = [
    w.aTrainee, w.aStranger, w.aExTrainee, w.aExCancelled, w.bStranger, w.bTrainee, w.bExTrainee,
    w.m1Stranger, w.m1Trainee, w.m2Stranger,
  ];
  const byEvent = new Map<string, string>();
  for (const appointmentId of all) {
    const opId = await seedOperation(w.b);
    const [row] = await owner`
      insert into app.appointment_events
        (organization_id, branch_id, appointment_id, appointment_version, event_kind,
         after_redacted, actor_role, operation_id)
      values (${w.b.orgId}, ${w.b.branchId}, ${appointmentId}, 1, 'created', '{}'::jsonb, 'manager', ${opId})
      returning id::text as id`;
    byEvent.set(row!['id'] as string, appointmentId);
  }
  return byEvent;
}

let eventOf: Map<string, string>; // event id -> appointment id
const eventFor = (appointmentId: string): string =>
  [...eventOf.entries()].find(([, a]) => a === appointmentId)![0];
const eventIds = (...appointments: string[]): string[] => appointments.map(eventFor).sort();

const visibleEvents = async (tx: postgres.TransactionSql): Promise<string[]> =>
  (await tx`select id::text as id from app.appointment_events`).map((r) => r['id'] as string).sort();
const eventsBy = (actor: Actor) => asApi(ctxOf(w.b, actor), visibleEvents);

beforeAll(async () => {
  eventOf = await seedEvents();
}, 60_000);

describe('appointment_events_select is scoped like appointments_select', () => {
  it("trainer cannot read events of another trainer's non-trainee appointment", async () => {
    const seen = await eventsBy(w.trainerA);
    for (const a of [w.bStranger, w.bExTrainee, w.m1Stranger, w.m2Stranger]) {
      expect(seen).not.toContain(eventFor(a));
    }
  });

  it('trainer reads events of own provider rows and current trainees, nothing else', async () => {
    expect(await eventsBy(w.trainerA)).toEqual(
      eventIds(w.aTrainee, w.aStranger, w.aExTrainee, w.aExCancelled, w.bTrainee, w.m1Trainee),
    );
    expect(await eventsBy(w.trainerB)).toEqual(
      eventIds(w.bStranger, w.bTrainee, w.bExTrainee, w.aExTrainee, w.aExCancelled),
    );
  });

  it('consultant reads events of own-calendar meetings only', async () => {
    expect(await eventsBy(w.consultant1)).toEqual(eventIds(w.m1Stranger, w.m1Trainee));
    expect(await eventsBy(w.consultant2)).toEqual(eventIds(w.m2Stranger));
  });

  it('receptionist reads only consultant-meeting events', async () => {
    expect(await eventsBy(w.receptionist)).toEqual(eventIds(w.m1Stranger, w.m1Trainee, w.m2Stranger));
  });

  it('manager reads every event in the branch', async () => {
    expect(await eventsBy(w.manager)).toEqual([...eventOf.keys()].sort());
  });

  it('member reads events of own appointments only', async () => {
    expect(await eventsBy(w.memberT)).toEqual(eventIds(w.aTrainee, w.bTrainee, w.m1Trainee));
    expect(await eventsBy(w.memberS)).toEqual(
      eventIds(w.aStranger, w.bStranger, w.m1Stranger, w.m2Stranger),
    );
  });

  it('a claimed role without a live grant reads no events', async () => {
    expect(await eventsBy({ ...w.trainerA, role: 'manager' })).toEqual([]);
    expect(await eventsBy({ ...w.consultant1, role: 'receptionist' })).toEqual([]);
  });

  it('a staff actor from another branch reads no events here', async () => {
    const other = await seedBranch();
    const mgr = await seedStaffActor(other, 'manager', { write: true });
    expect(await asApi({ orgId: w.b.orgId, branchId: w.b.branchId, actor: mgr }, visibleEvents)).toEqual([]);
  });
});
