import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { asApi, expectRule, owner } from './support/db.js';
import {
  bookConsultantMeeting,
  bookTrainerSession,
  seedBranch,
  seedMemberActor,
  seedPackage,
  seedPeriod,
  seedProvider,
  seedRegularHours,
  seedStaffActor,
  seedType,
  setAnchor,
  type Branch,
} from './support/fixtures.js';

// Plan 3, Task 6 (moved from the Task 1 security review): a cancelled appointment is terminal for app_api. A trainer
// who chose "no return" could otherwise flip cancel_return_credit later and then write the return row.

const START = '2027-01-03T10:00:00+02:00';

async function world() {
  const b = await seedBranch();
  await seedRegularHours(b);
  await setAnchor(b, '2027-01-03');
  const typeId = await seedType(b, 'trainer_session', 60);
  const typeC = await seedType(b, 'consultant_meeting', 30);
  const trainer = await seedStaffActor(b, 'trainer', { write: true });
  const manager = await seedStaffActor(b, 'manager', { write: true });
  const profileId = randomUUID();
  await owner`
    insert into app.provider_profiles (id, organization_id, branch_id, staff_id, provider_kind, enabled, whatsapp_opt_in)
    values (${profileId}, ${b.orgId}, ${b.branchId}, ${trainer.staffId!}, 'trainer', true, false)`;
  const periodId = await seedPeriod(b, profileId, '2027-01-03');
  const member = await seedMemberActor(b);
  await owner`
    insert into app.trainer_assignments (organization_id, branch_id, member_id, trainer_staff_id, valid_from, reason, actor_role)
    values (${b.orgId}, ${b.branchId}, ${member.memberId}, ${trainer.staffId!}, now() - interval '2 days', 'test', 'manager')`;
  const packageId = await seedPackage(b, member.memberId, { count: 3 });
  const id = await bookTrainerSession(owner, b, {
    packageId, memberId: member.memberId, staffId: trainer.staffId!, profileId, typeId, periodId, startsAt: START,
    minutes: 60, accountId: trainer.accountId,
  });
  return { b, trainer, manager, member, id, typeC, profileId, periodId };
}
const ctxOf = (b: Branch, actor: Awaited<ReturnType<typeof world>>['trainer']) => ({ orgId: b.orgId, branchId: b.branchId, actor });

describe('cancelled appointments are terminal for the API role', () => {
  it('after a cancel without return, neither flipping cancel_return_credit nor any other column change is allowed', async () => {
    const w = await world();
    await asApi(ctxOf(w.b, w.trainer), async (tx) => {
      const r = await tx`
        update app.appointments set status = 'cancelled', cancelled_at = now(), cancel_reason = 'sick',
          cancel_return_credit = false, version = version + 1 where id = ${w.id} returning id`;
      expect(r).toHaveLength(1);
    });
    await expectRule(
      asApi(ctxOf(w.b, w.trainer), (tx) => tx`update app.appointments set cancel_return_credit = true where id = ${w.id}`),
      'APPOINTMENT_CANCELLED',
    );
    await expectRule(
      asApi(ctxOf(w.b, w.trainer), (tx) => tx`update app.appointments set cancel_reason = 'edited' where id = ${w.id}`),
      'APPOINTMENT_CANCELLED',
    );
    await expectRule(
      asApi(ctxOf(w.b, w.manager), (tx) => tx`update app.appointments set version = version + 1 where id = ${w.id}`),
      'APPOINTMENT_CANCELLED',
    );
    const [row] = await owner`select cancel_return_credit, cancel_reason, status from app.appointments where id = ${w.id}`;
    expect(row).toMatchObject({ cancel_return_credit: false, cancel_reason: 'sick', status: 'cancelled' });
  });

  it('the owner (migrations, repair) can still change a cancelled row', async () => {
    const w = await world();
    await owner`update app.appointments set status = 'cancelled', cancelled_at = now(), cancel_reason = 'x',
                cancel_return_credit = false, version = version + 1 where id = ${w.id}`;
    await owner`update app.appointments set cancel_reason = 'repaired' where id = ${w.id}`;
    const [row] = await owner`select cancel_reason from app.appointments where id = ${w.id}`;
    expect(row?.['cancel_reason']).toBe('repaired');
  });

  it('a manager cannot edit a cancelled consultant meeting either', async () => {
    const w = await world();
    const cons = await seedProvider(w.b, 'consultant');
    const per = await seedPeriod(w.b, cons.profileId, '2027-01-03');
    const m = await bookConsultantMeeting(owner, w.b, {
      memberId: w.member.memberId, staffId: cons.staffId, profileId: cons.profileId, typeId: w.typeC, periodId: per,
      startsAt: '2027-01-03T14:00:00+02:00', minutes: 30, accountId: w.manager.accountId,
    });
    await owner`update app.appointments set status = 'cancelled', cancelled_at = now(), cancel_reason = 'x',
                version = version + 1 where id = ${m}`;
    await expectRule(
      asApi(ctxOf(w.b, w.manager), (tx) => tx`update app.appointments set cancel_reason = 'y' where id = ${m}`),
      'APPOINTMENT_CANCELLED',
    );
  });
});
