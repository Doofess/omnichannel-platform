import { randomUUID } from 'node:crypto';
import { owner } from '../../../../tests/integration/db/support/db.js';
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
} from '../../../../tests/integration/db/support/fixtures.js';

// API-side seeding for the booking endpoints. Everything here is synthetic. Dates are in January 2027 (no DST change)
// and every Sunday used as a period start is also the consultant anchor.

export const SUNDAY = '2027-01-03';
/** Local (+02:00) wall time on a January 2027 day. */
export const at = (day: string, hhmm: string): string => `${day}T${hhmm}:00+02:00`;
export const MON = '2027-01-04';
export const TUE = '2027-01-05';

export type Person = Actor & { staffId: string };
export type MemberPerson = Actor & { memberId: string };

export async function addProfile(b: Branch, staffId: string, kind: 'trainer' | 'consultant'): Promise<string> {
  const id = randomUUID();
  await owner`
    insert into app.provider_profiles (id, organization_id, branch_id, staff_id, provider_kind, enabled, whatsapp_opt_in)
    values (${id}, ${b.orgId}, ${b.branchId}, ${staffId}, ${kind}, true, false)`;
  return id;
}

export async function assignTrainer(b: Branch, memberId: string, trainerStaffId: string): Promise<void> {
  await owner`
    insert into app.trainer_assignments
      (organization_id, branch_id, member_id, trainer_staff_id, valid_from, reason, actor_role)
    values (${b.orgId}, ${b.branchId}, ${memberId}, ${trainerStaffId},
            ${new Date(Date.now() - 86_400_000).toISOString()}, 'test assignment', 'manager')`;
}

/** A published window on a published period; returns its id. */
export async function addWindow(
  b: Branch,
  periodId: string,
  staffId: string,
  startsAt: string,
  endsAt: string,
): Promise<string> {
  const [row] = await owner`
    insert into app.published_availability_windows
      (organization_id, branch_id, period_id, provider_staff_id, starts_at, ends_at)
    values (${b.orgId}, ${b.branchId}, ${periodId}, ${staffId}, ${startsAt}::timestamptz, ${endsAt}::timestamptz)
    returning id`;
  return row!['id'] as string;
}

/** A template (one row per profile and kind) with its windows: `[dayOffset, 'HH:mm', 'HH:mm']`. */
export async function addTemplate(
  b: Branch,
  profileId: string,
  kind: 'weekly' | 'two_weekly',
  windows: readonly (readonly [number, string, string])[],
): Promise<void> {
  const id = randomUUID();
  await owner.begin(async (tx) => {
    await tx`
      insert into app.availability_templates (id, organization_id, branch_id, provider_profile_id, period_kind)
      values (${id}, ${b.orgId}, ${b.branchId}, ${profileId}, ${kind})`;
    for (const [offset, start, end] of windows) {
      await tx`
        insert into app.availability_template_windows
          (organization_id, branch_id, template_id, day_offset, local_start, local_end)
        values (${b.orgId}, ${b.branchId}, ${id}, ${offset}, ${start}, ${end})`;
    }
  });
}

export async function cancelAppointment(id: string): Promise<void> {
  await owner`
    update app.appointments
    set status = 'cancelled', cancelled_at = now(), cancel_reason = 'cancelled in test', cancel_return_credit = false,
        version = version + 1
    where id = ${id}`;
}

export async function seedBookingWorld() {
  const b = await seedBranch();
  await seedRegularHours(b);
  await setAnchor(b, SUNDAY);
  const typeT = await seedType(b, 'trainer_session', 60);
  const typeOff = await seedType(b, 'trainer_session', 60);
  await owner`update app.appointment_types set enabled = false where id = ${typeOff}`;
  const typeC = await seedType(b, 'consultant_meeting', 30);

  const trainerA = (await seedStaffActor(b, 'trainer', { write: true })) as Person;
  const trainerB = (await seedStaffActor(b, 'trainer', { write: true })) as Person;
  const consultant = (await seedStaffActor(b, 'consultant', { write: true })) as Person;
  const receptionist = (await seedStaffActor(b, 'receptionist', { write: true })) as Person;
  const manager = (await seedStaffActor(b, 'manager', { write: true })) as Person;
  const profA = await addProfile(b, trainerA.staffId, 'trainer');
  const profB = await addProfile(b, trainerB.staffId, 'trainer');
  const profC = await addProfile(b, consultant.staffId, 'consultant');
  await owner`
    insert into app.trainer_settings (organization_id, staff_id, min_notice_hours)
    values (${b.orgId}, ${trainerA.staffId}, 6)`;

  const mA = await seedMemberActor(b);
  const mOther = await seedMemberActor(b);
  const mB = await seedMemberActor(b);
  const mNone = await seedMemberActor(b);
  const mNoCredit = await seedMemberActor(b);
  const mInactive = await seedMemberActor(b);
  for (const m of [mA, mOther, mNoCredit, mInactive]) await assignTrainer(b, m.memberId, trainerA.staffId);
  await assignTrainer(b, mB.memberId, trainerB.staffId);
  await owner`update app.member_records set active = false where id = ${mInactive.memberId}`;
  const pkgA = await seedPackage(b, mA.memberId, { count: 5 });
  const pkgOther = await seedPackage(b, mOther.memberId, { count: 5 });
  const pkgB = await seedPackage(b, mB.memberId, { count: 5 });
  await seedPackage(b, mInactive.memberId, { count: 5 });

  // trainer A: a past published period, the current published one, and a draft one with a template
  const perA0 = await seedPeriod(b, profA, '2026-12-27', { state: 'published_locked' });
  const winA0 = await addWindow(b, perA0, trainerA.staffId, at('2026-12-31', '08:00'), at('2026-12-31', '12:00'));
  const perA1 = await seedPeriod(b, profA, SUNDAY, { state: 'published_locked' });
  const winA1Mon = await addWindow(b, perA1, trainerA.staffId, at(MON, '08:00'), at(MON, '12:00'));
  const winA1Tue = await addWindow(b, perA1, trainerA.staffId, at(TUE, '08:00'), at(TUE, '12:00'));
  const perA2 = await seedPeriod(b, profA, '2027-01-10'); // draft
  await addTemplate(b, profA, 'weekly', [[1, '09:00', '12:00']]); // Monday 2027-01-11 09:00-12:00
  const perB1 = await seedPeriod(b, profB, SUNDAY, { state: 'published_locked' });
  const winB1Mon = await addWindow(b, perB1, trainerB.staffId, at(MON, '08:00'), at(MON, '12:00'));
  const perC1 = await seedPeriod(b, profC, SUNDAY); // draft, no template: the branch hours apply

  const session = (
    who: Person,
    profileId: string,
    periodId: string,
    windowId: string,
    m: MemberPerson,
    pkg: string,
    day: string,
    hhmm: string,
  ) =>
    bookTrainerSession(owner, b, {
      packageId: pkg, memberId: m.memberId, staffId: who.staffId, profileId, typeId: typeT, periodId,
      startsAt: at(day, hhmm), minutes: 60, accountId: who.accountId, windowId,
    });
  const past = await session(trainerA, profA, perA0, winA0, mA, pkgA, '2026-12-31', '09:00');
  const aOther = await session(trainerA, profA, perA1, winA1Mon, mOther, pkgOther, MON, '08:00');
  const aCancelled = await session(trainerA, profA, perA1, winA1Mon, mA, pkgA, MON, '11:00');
  await cancelAppointment(aCancelled);
  const aMine = await session(trainerA, profA, perA1, winA1Tue, mA, pkgA, TUE, '10:00');
  const bOne = await session(trainerB, profB, perB1, winB1Mon, mB, pkgB, MON, '08:00');
  const cOne = await bookConsultantMeeting(owner, b, {
    memberId: mNone.memberId, staffId: consultant.staffId, profileId: profC, typeId: typeC, periodId: perC1,
    startsAt: at(MON, '14:00'), minutes: 30, accountId: consultant.accountId,
  });

  return {
    b, typeT, typeOff, typeC,
    trainerA, trainerB, consultant, receptionist, manager,
    mA, mOther, mB, mNone, mNoCredit, mInactive,
    profA, profB, profC, perA0, perA1, perA2, perB1, perC1,
    appts: { past, aOther, aCancelled, aMine, bOne, cOne },
  };
}
export type BookingWorld = Awaited<ReturnType<typeof seedBookingWorld>>;
