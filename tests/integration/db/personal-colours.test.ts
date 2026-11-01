import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { asApi, expectSqlState, owner, withWorker } from './support/db.js';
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
  type Actor,
  type Branch,
} from './support/fixtures.js';

// Private personal colour tables (plan 22, Task 2; rulings 4 and 6, D210). Each account keeps its own colour per
// appointment type and per appointment. Rows are private to the account (RLS on account_id); a write also needs the
// type or appointment to be readable by the caller. A colour write touches nothing else: no version, no outbox event.
// Fixture rows are seeded as the owner; every assertion about access runs as app_api through asApi.

const DAY = '2027-01-03';
const ctxOf = (b: Branch, actor: Actor) => ({ orgId: b.orgId, branchId: b.branchId, actor });

/**
 * A branch with a trainer session (trainer T, member M1) and a consultant meeting (consultant C, member M1),
 * plus a second member M2 and a second trainer who see neither.
 */
async function world() {
  const b = await seedBranch();
  await seedRegularHours(b);
  const typeT = await seedType(b, 'trainer_session');
  const typeC = await seedType(b, 'consultant_meeting', 30);
  const trainer = await seedStaffActor(b, 'trainer', { write: true });
  const consultant = await seedStaffActor(b, 'consultant', { write: true });
  const stranger = await seedStaffActor(b, 'trainer', { write: true });
  const m1 = await seedMemberActor(b);
  const m2 = await seedMemberActor(b);
  const profT = randomUUID();
  const profC = randomUUID();
  await owner`
    insert into app.provider_profiles (id, organization_id, branch_id, staff_id, provider_kind, enabled, whatsapp_opt_in)
    values (${profT}, ${b.orgId}, ${b.branchId}, ${trainer.staffId!}, 'trainer', true, false),
           (${profC}, ${b.orgId}, ${b.branchId}, ${consultant.staffId!}, 'consultant', true, false)`;
  const perT = await seedPeriod(b, profT, DAY);
  const perC = await seedPeriod(b, profC, DAY);
  await owner`
    insert into app.trainer_assignments
      (organization_id, branch_id, member_id, trainer_staff_id, valid_from, reason, actor_role)
    values (${b.orgId}, ${b.branchId}, ${m1.memberId}, ${trainer.staffId!}, now() - interval '1 day', 'test', 'manager')`;
  const session = await bookTrainerSession(owner, b, {
    packageId: await seedPackage(b, m1.memberId, { count: 3 }),
    memberId: m1.memberId, staffId: trainer.staffId!, profileId: profT, typeId: typeT, periodId: perT,
    startsAt: `${DAY}T10:00:00+02:00`, minutes: 60, accountId: trainer.accountId,
  });
  const meeting = await bookConsultantMeeting(owner, b, {
    memberId: m1.memberId, staffId: consultant.staffId!, profileId: profC, typeId: typeC, periodId: perC,
    startsAt: `${DAY}T12:00:00+02:00`, minutes: 30, accountId: consultant.accountId,
  });
  return { b, typeT, typeC, trainer, consultant, stranger, m1, m2, session, meeting };
}

describe('personal colour tables', () => {
  it('1. two viewers of one appointment keep separate colours and each reads only their own', async () => {
    const w = await world();
    await asApi(ctxOf(w.b, w.trainer), (tx) => tx`
      insert into app.user_appointment_colours (account_id, appointment_id, colour_key)
      values (${w.trainer.accountId}, ${w.session}, 'blue')`);
    await asApi(ctxOf(w.b, w.m1), (tx) => tx`
      insert into app.user_appointment_colours (account_id, appointment_id, colour_key)
      values (${w.m1.accountId}, ${w.session}, 'berry')`);
    await asApi(ctxOf(w.b, w.trainer), (tx) => tx`
      insert into app.user_type_colours (account_id, appointment_type_id, colour_key)
      values (${w.trainer.accountId}, ${w.typeT}, 'teal')`);
    await asApi(ctxOf(w.b, w.m1), (tx) => tx`
      insert into app.user_type_colours (account_id, appointment_type_id, colour_key)
      values (${w.m1.accountId}, ${w.typeT}, 'orange')`);

    const rows = (a: Actor) =>
      asApi(ctxOf(w.b, a), async (tx) => ({
        appt: await tx`select account_id::text as a, colour_key as c from app.user_appointment_colours`,
        type: await tx`select account_id::text as a, colour_key as c from app.user_type_colours`,
      }));
    const t = await rows(w.trainer);
    expect(t.appt).toEqual([{ a: w.trainer.accountId, c: 'blue' }]);
    expect(t.type).toEqual([{ a: w.trainer.accountId, c: 'teal' }]);
    const m = await rows(w.m1);
    expect(m.appt).toEqual([{ a: w.m1.accountId, c: 'berry' }]);
    expect(m.type).toEqual([{ a: w.m1.accountId, c: 'orange' }]);
  });

  it('2. another account cannot select, update or delete a row: zero rows', async () => {
    const w = await world();
    await owner`
      insert into app.user_appointment_colours (account_id, appointment_id, colour_key)
      values (${w.trainer.accountId}, ${w.session}, 'blue'), (${w.m1.accountId}, ${w.session}, 'berry')`;
    await owner`
      insert into app.user_type_colours (account_id, appointment_type_id, colour_key)
      values (${w.trainer.accountId}, ${w.typeT}, 'blue'), (${w.m1.accountId}, ${w.typeT}, 'berry')`;

    await asApi(ctxOf(w.b, w.m1), async (tx) => {
      const a = await tx`select 1 from app.user_appointment_colours where account_id = ${w.trainer.accountId}`;
      const t = await tx`select 1 from app.user_type_colours where account_id = ${w.trainer.accountId}`;
      expect(a.length + t.length).toBe(0);
      const ua = await tx`
        update app.user_appointment_colours set colour_key = 'graphite' where account_id = ${w.trainer.accountId}`;
      const ut = await tx`
        update app.user_type_colours set colour_key = 'graphite' where account_id = ${w.trainer.accountId}`;
      const da = await tx`delete from app.user_appointment_colours where account_id = ${w.trainer.accountId}`;
      const dt = await tx`delete from app.user_type_colours where account_id = ${w.trainer.accountId}`;
      expect(ua.count + ut.count + da.count + dt.count).toBe(0);
    });
    const left = await owner`
      select colour_key from app.user_appointment_colours
      where account_id = ${w.trainer.accountId} and appointment_id = ${w.session}`;
    expect(left).toEqual([{ colour_key: 'blue' }]);

    // the owner of a row can update and delete it
    await asApi(ctxOf(w.b, w.m1), async (tx) => {
      const u = await tx`
        update app.user_appointment_colours set colour_key = 'teal'
        where account_id = ${w.m1.accountId} and appointment_id = ${w.session}`;
      expect(u.count).toBe(1);
      const d = await tx`delete from app.user_type_colours where account_id = ${w.m1.accountId}`;
      expect(d.count).toBe(1);
    });
  });

  it('3. inserting with another account id fails row level security', async () => {
    const w = await world();
    await expectSqlState(
      asApi(ctxOf(w.b, w.m1), (tx) => tx`
        insert into app.user_appointment_colours (account_id, appointment_id, colour_key)
        values (${w.trainer.accountId}, ${w.session}, 'blue')`),
      '42501',
    );
    await expectSqlState(
      asApi(ctxOf(w.b, w.m1), (tx) => tx`
        insert into app.user_type_colours (account_id, appointment_type_id, colour_key)
        values (${w.trainer.accountId}, ${w.typeT}, 'blue')`),
      '42501',
    );
    // an update cannot hand a row to another account either
    await owner`
      insert into app.user_type_colours (account_id, appointment_type_id, colour_key)
      values (${w.m1.accountId}, ${w.typeT}, 'blue')`;
    await expectSqlState(
      asApi(ctxOf(w.b, w.m1), (tx) => tx`
        update app.user_type_colours set account_id = ${w.trainer.accountId} where account_id = ${w.m1.accountId}`),
      '42501',
    );
  });

  it('4. a write needs the appointment or type to be readable by the caller (EXISTS runs under their RLS)', async () => {
    const w = await world();
    // M2 cannot read M1's appointment, so cannot colour it (own account id, so only the EXISTS check can refuse)
    await expectSqlState(
      asApi(ctxOf(w.b, w.m2), (tx) => tx`
        insert into app.user_appointment_colours (account_id, appointment_id, colour_key)
        values (${w.m2.accountId}, ${w.session}, 'blue')`),
      '42501',
    );
    // M2's own insert on a visible type works, so the refusal above is the appointment check and not the account check
    await asApi(ctxOf(w.b, w.m2), (tx) => tx`
      insert into app.user_type_colours (account_id, appointment_type_id, colour_key)
      values (${w.m2.accountId}, ${w.typeT}, 'blue')`);
    // a trainer who neither provides nor trains for the session cannot read it, so cannot colour it
    await expectSqlState(
      asApi(ctxOf(w.b, w.stranger), (tx) => tx`
        insert into app.user_appointment_colours (account_id, appointment_id, colour_key)
        values (${w.stranger.accountId}, ${w.session}, 'blue')`),
      '42501',
    );
    // a type of another branch is not readable through the caller's branch scope
    const other = await seedBranch();
    const foreignType = await seedType(other, 'trainer_session');
    await expectSqlState(
      asApi(ctxOf(w.b, w.m1), (tx) => tx`
        insert into app.user_type_colours (account_id, appointment_type_id, colour_key)
        values (${w.m1.accountId}, ${foreignType}, 'blue')`),
      '42501',
    );
    // an update cannot repoint a row at an appointment the caller cannot read
    await owner`
      insert into app.user_appointment_colours (account_id, appointment_id, colour_key)
      values (${w.stranger.accountId}, ${w.session}, 'blue')`;
    await expectSqlState(
      asApi(ctxOf(w.b, w.stranger), (tx) => tx`
        update app.user_appointment_colours set appointment_id = ${w.meeting}
        where account_id = ${w.stranger.accountId}`),
      '42501',
    );
  });

  it('5. a colour outside the palette violates the check', async () => {
    const w = await world();
    await expectSqlState(
      asApi(ctxOf(w.b, w.m1), (tx) => tx`
        insert into app.user_appointment_colours (account_id, appointment_id, colour_key)
        values (${w.m1.accountId}, ${w.session}, 'red')`),
      '23514',
      'user_appointment_colours_colour_key_check',
    );
    await expectSqlState(
      asApi(ctxOf(w.b, w.m1), (tx) => tx`
        insert into app.user_type_colours (account_id, appointment_type_id, colour_key)
        values (${w.m1.accountId}, ${w.typeT}, 'red')`),
      '23514',
      'user_type_colours_colour_key_check',
    );
    for (const key of ['blue', 'teal', 'violet', 'orange', 'berry', 'graphite']) {
      await asApi(ctxOf(w.b, w.m1), (tx) => tx`
        insert into app.user_type_colours (account_id, appointment_type_id, colour_key)
        values (${w.m1.accountId}, ${w.typeT}, ${key})
        on conflict (account_id, appointment_type_id) do update set colour_key = excluded.colour_key`);
    }
  });

  it('6. colour writes leave the appointment version unchanged and add no outbox event', async () => {
    const w = await world();
    const snap = async () => {
      const [a] = await owner`select version::text as v from app.appointments where id = ${w.session}`;
      const [o] = await owner`
        select count(*)::int as n from app.outbox_events where organization_id = ${w.b.orgId}`;
      const [e] = await owner`
        select count(*)::int as n from app.appointment_events where appointment_id = ${w.session}`;
      return { v: a!['v'], outbox: o!['n'], events: e!['n'] };
    };
    const before = await snap();
    await asApi(ctxOf(w.b, w.m1), async (tx) => {
      await tx`
        insert into app.user_appointment_colours (account_id, appointment_id, colour_key)
        values (${w.m1.accountId}, ${w.session}, 'violet')`;
      await tx`
        update app.user_appointment_colours set colour_key = 'graphite', updated_at = now()
        where account_id = ${w.m1.accountId} and appointment_id = ${w.session}`;
      await tx`
        insert into app.user_type_colours (account_id, appointment_type_id, colour_key)
        values (${w.m1.accountId}, ${w.typeT}, 'violet')`;
      await tx`
        update app.user_type_colours set colour_key = 'blue' where account_id = ${w.m1.accountId}`;
    });
    expect(await snap()).toEqual(before);
  });

  it('7. deleting the appointment cascades to its colour rows', async () => {
    const w = await world();
    await owner`
      insert into app.user_appointment_colours (account_id, appointment_id, colour_key)
      values (${w.trainer.accountId}, ${w.meeting}, 'blue'), (${w.m1.accountId}, ${w.meeting}, 'berry'),
             (${w.m1.accountId}, ${w.session}, 'teal')`;
    await owner`delete from app.appointments where id = ${w.meeting}`;
    const rows = await owner`
      select appointment_id::text as id from app.user_appointment_colours
      where appointment_id in (${w.meeting}, ${w.session})`;
    expect(rows).toEqual([{ id: w.session }]);
  });

  it('8. the worker has no privilege on either table', async () => {
    const [p] = await owner`
      select has_table_privilege('app_worker', 'app.user_type_colours', 'SELECT') as t,
             has_table_privilege('app_worker', 'app.user_appointment_colours', 'SELECT') as a,
             has_table_privilege('app_worker', 'app.user_type_colours', 'INSERT') as ti,
             has_table_privilege('app_worker', 'app.user_appointment_colours', 'INSERT') as ai`;
    expect(p).toEqual({ t: false, a: false, ti: false, ai: false });
    await expectSqlState(
      withWorker((tx) => tx`select 1 from app.user_type_colours`),
      '42501',
    );
    await expectSqlState(
      withWorker((tx) => tx`select 1 from app.user_appointment_colours`),
      '42501',
    );
  });
});
