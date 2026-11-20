import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  bookConsultantMeeting,
  bookTrainerSession,
  linkCouple,
  seedBranchIn,
  seedCouplesPackage,
  seedOperation,
  seedMemberActor,
  seedPackage,
  seedPeriod,
  seedType,
  type Actor,
} from '../../../tests/integration/db/support/fixtures.js';
import { addWindow, assignTrainer, at, seedBookingWorld, type BookingWorld, type MemberPerson, type Person } from './support/booking.js';
import { linkDirect } from './support/couples.js';
import { testApp, tokenFor } from './support/harness.js';

// Trainee and couple colours over HTTP against the real database (L26, D469). A trainer's private colour for a trainee
// and for a linked couple of their trainees: shown only to that account acting as trainer, on the sessions it gives;
// written only by the trainee's current trainer; keyed on the member pair, so unlink and relink behave as D315 and D322
// say. Time is pinned (Sunday 2027-01-03 08:00 local). Every member, couple and session is synthetic and made per test.

const { app, db } = testApp({ now: () => new Date('2027-01-03T06:00:00Z') });
let w: BookingWorld;
let coupleType: string;

beforeAll(async () => {
  w = await seedBookingWorld();
  coupleType = await seedType(w.b, 'couples_session', 60);
}, 120_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };

const MON = '2027-01-04';
const TUE = '2027-01-05';
const WED = '2027-01-06';
const THU = '2027-01-07';
const FRI = '2027-01-08';
const hhmm = (h: number): string => `${String(h).padStart(2, '0')}:00`;

// ------------------------------------------------------------------------------------------------------------ http

async function raw(actor: Actor, role: string | null, method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown): Promise<Res> {
  const headers: Record<string, string> = { authorization: `Bearer ${await tokenFor(actor)}` };
  if (role !== null) headers['x-acting-role'] = role;
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (method === 'POST') headers['idempotency-key'] = randomUUID();
  const res = await app.request(`/api/v1${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  return { status: res.status, body: text === '' ? {} : (JSON.parse(text) as Json) };
}
/** A call under a branch (default: the world's branch). */
const call = (
  actor: Actor,
  role: string | null,
  method: 'GET' | 'POST' | 'PUT',
  path: string,
  body?: unknown,
  branchId: string = w.b.branchId,
): Promise<Res> => raw(actor, role, method, `/branches/${branchId}${path}`, body);

const putMember = (actor: Actor, role: string, memberId: string, colour_key: unknown, branchId?: string) =>
  call(actor, role, 'PUT', `/members/${memberId}/my-colour`, { colour_key }, branchId);
const putCouple = (actor: Actor, role: string, coupleId: string, colour_key: unknown, branchId?: string) =>
  call(actor, role, 'PUT', `/couples/${coupleId}/my-colour`, { colour_key }, branchId);
const putType = (actor: Actor, typeId: string, colour_key: string | null) =>
  raw(actor, null, 'PUT', `/me/colours/types/${typeId}`, { colour_key });
const putAppt = (actor: Actor, id: string, colour_key: string | null) =>
  raw(actor, null, 'PUT', `/appointments/${id}/my-colour`, { colour_key });

async function memberBody(actor: Actor, role: string, memberId: string): Promise<Json> {
  const r = await call(actor, role, 'GET', `/members/${memberId}`);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body['data'] as Json;
}

/** The colour a viewer sees for one appointment, in the list and in the single read. */
async function seen(actor: Actor, role: string, id: string): Promise<{ list: Json; detail: Json }> {
  const list = await call(actor, role, 'GET', '/appointments?view=all&limit=100');
  expect(list.status, JSON.stringify(list.body)).toBe(200);
  const row = (list.body['data'] as Json[]).find((r) => r['id'] === id);
  expect(row, 'appointment missing from the list').toBeDefined();
  const detail = await call(actor, role, 'GET', `/appointments/${id}`);
  expect(detail.status, JSON.stringify(detail.body)).toBe(200);
  return { list: row!['colour'], detail: detail.body['data']['colour'] };
}
const both = (c: Json) => ({ list: c, detail: c });

// ------------------------------------------------------------------------------------------------------- fixtures

let slotCounter = 0;
let pastCounter = 0;
let pastPeriod: string | undefined;
const SLOT_PLAN: [string, number][] = [
  ...Array.from({ length: 16 }, (_, i): [string, number] => [THU, 6 + i]),
  ...Array.from({ length: 16 }, (_, i): [string, number] => [WED, 6 + i]),
  ...Array.from({ length: 10 }, (_, i): [string, number] => [FRI, 7 + i]),
  ...Array.from({ length: 9 }, (_, i): [string, number] => [MON, 13 + i]),
  ...Array.from({ length: 9 }, (_, i): [string, number] => [TUE, 13 + i]),
];
/** A fresh one-hour published window of the trainer (never overlapping an earlier one). */
async function slot(who: Person, periodId: string, past = false): Promise<{ startsAt: string; endsAt: string; windowId: string | null }> {
  if (past) {
    // before the database's own today (the unlink check reads it): a window of a published period in late October
    pastPeriod ??= await seedPeriod(w.b, w.profA, '2026-10-25', { state: 'published_locked' });
    const n = pastCounter++;
    const day = `2026-10-${String(26 + Math.floor(n / 8)).padStart(2, '0')}`;
    const windowId = await addWindow(w.b, pastPeriod, who.staffId, at(day, hhmm(13 + (n % 8))), at(day, hhmm(14 + (n % 8))));
    return { startsAt: at(day, hhmm(13 + (n % 8))), endsAt: at(day, hhmm(14 + (n % 8))), windowId };
  }
  const [day, hour] = SLOT_PLAN[slotCounter++]!;
  const windowId = await addWindow(w.b, periodId, who.staffId, at(day, hhmm(hour)), at(day, hhmm(hour + 1)));
  return { startsAt: at(day, hhmm(hour)), endsAt: at(day, hhmm(hour + 1)), windowId };
}

type Trainee = MemberPerson & { pkg: string };
/** A new member assigned to the trainer, with a personal package. */
async function trainee(who: Person = w.trainerA): Promise<Trainee> {
  const m = (await seedMemberActor(w.b)) as MemberPerson;
  await assignTrainer(w.b, m.memberId, who.staffId);
  const pkg = await seedPackage(w.b, m.memberId, { count: 5 });
  return { ...m, pkg };
}

/** One personal session of the member with the trainer (default: trainer A). */
async function personal(m: Trainee, who: Person = w.trainerA): Promise<string> {
  const isA = who.staffId === w.trainerA.staffId;
  const s = await slot(who, isA ? w.perA1 : w.perB1);
  return bookTrainerSession(owner, w.b, {
    packageId: m.pkg, memberId: m.memberId, staffId: who.staffId, profileId: isA ? w.profA : w.profB, typeId: w.typeT,
    periodId: isA ? w.perA1 : w.perB1, startsAt: s.startsAt, minutes: 60, accountId: who.accountId, ...(s.windowId === null ? {} : { windowId: s.windowId }),
  });
}

let consultantHour = 7;
async function meeting(m: Trainee): Promise<string> {
  return bookConsultantMeeting(owner, w.b, {
    memberId: m.memberId, staffId: w.consultant.staffId, profileId: w.profC, typeId: w.typeC, periodId: w.perC1,
    startsAt: at(TUE, hhmm(consultantHour++)), minutes: 30, accountId: w.consultant.accountId,
  });
}

type Pair = { A: Trainee; B: Trainee; coupleId: string; couples: Record<string, string> };
/** Two members of one trainer, linked as a couple. A is the smaller member id (the stored member_id). */
async function pair(who: Person = w.trainerA): Promise<Pair> {
  const x = await trainee(who);
  const y = await trainee(who);
  const [A, B] = x.memberId < y.memberId ? [x, y] : [y, x];
  const { coupleId } = await linkCouple(w.b, A.memberId, B.memberId);
  const couples = await seedCouplesPackage(w.b, A.memberId, B.memberId, { count: 20 });
  return { A, B, coupleId, couples };
}

/** One couples session of trainer A for the pair (member_id = A, partner = B, as the API stores it). */
async function couplesSession(p: Pair, past = false): Promise<string> {
  const s = await slot(w.trainerA, w.perA1, past);
  const id = randomUUID();
  await owner.begin(async (tx) => {
    await tx`select set_config('app.org_id', ${w.b.orgId}, true), set_config('app.branch_id', ${w.b.branchId}, true)`;
    await tx`
      insert into app.appointments
        (id, organization_id, branch_id, member_id, partner_member_id, couple_id, provider_staff_id,
         provider_profile_id, appointment_type_id, kind, starts_at, ends_at, availability_period_id,
         availability_window_id, type_name_he_snapshot, type_name_en_snapshot, color_snapshot, duration_minutes,
         created_by_account_id, created_by_staff_id, created_by_role)
      select ${id}, ${w.b.orgId}, ${w.b.branchId}, ${p.A.memberId}, ${p.B.memberId}, ${p.coupleId},
             ${w.trainerA.staffId}, ${w.profA}, t.id, t.kind, ${s.startsAt}::timestamptz,
             ${s.endsAt}::timestamptz, ${past ? pastPeriod! : w.perA1}, ${s.windowId}::uuid, t.name_he, t.name_en, t.color, 60,
             ${w.trainerA.accountId}, ${w.trainerA.staffId}, 'trainer'
      from app.appointment_types t where t.id = ${coupleType}`;
    // a couples session is funded once for each partner (the funding trigger checks both)
    const op = await seedOperation(w.b);
    for (const m of [p.A, p.B]) {
      await tx`update app.workout_packages set used = used + 1 where id = ${p.couples[m.memberId]!}`;
      await tx`
        insert into app.credit_ledger
          (organization_id, branch_id, member_id, package_id, appointment_id, entry_kind, delta, reason,
           actor_user_id, actor_staff_id, actor_role, operation_id)
        values (${w.b.orgId}, ${w.b.branchId}, ${m.memberId}, ${p.couples[m.memberId]!}, ${id}, 'consume', -1, 'booking',
                ${w.trainerA.accountId}, ${w.trainerA.staffId}, 'trainer', ${op})`;
    }
  });
  return id;
}

let managerGrant = false;
/** Trainer A also holds the manager role (D137) for the tests that act as manager with the same account. */
async function trainerAlsoManager(): Promise<void> {
  if (managerGrant) return;
  await owner`
    insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
    values (${w.b.orgId}, ${w.b.branchId}, ${w.trainerA.staffId}, 'manager', true, true)`;
  managerGrant = true;
}

// ------------------------------------------------------------------------------------------------------------ rows

const memberKey = async (acct: string, memberId: string): Promise<string | null> =>
  ((await owner`select colour_key from app.user_member_colours where account_id = ${acct} and member_id = ${memberId}`)[0]?.['colour_key'] as string | undefined) ?? null;
const coupleKey = async (acct: string, p: Pair): Promise<string | null> =>
  ((await owner`
    select colour_key from app.user_couple_colours
    where account_id = ${acct} and member_a = ${p.A.memberId} and member_b = ${p.B.memberId}`)[0]?.['colour_key'] as string | undefined) ?? null;
const rowsOf = async (acct: string): Promise<number> => {
  const [r] = await owner`
    select (select count(*)::int from app.user_member_colours where account_id = ${acct})
         + (select count(*)::int from app.user_couple_colours where account_id = ${acct}) as n`;
  return r!['n'] as number;
};

const T = () => w.trainerA;
const consultantReq = () => ({ actor: w.consultant, role: 'consultant' as const });

// ------------------------------------------------------------------------------------------------------------ tests

describe('trainee and couple colours over HTTP', () => {
  it('trainee_colour_replaces_type_colour_on_own_sessions', async () => {
    const m = await trainee();
    const s = await personal(m);
    expect(await seen(T(), 'trainer', s)).toEqual(both({ key: 'blue', source: 'default', inherited: 'blue' }));
    expect((await putMember(T(), 'trainer', m.memberId, 'green')).status).toBe(204);
    expect(await seen(T(), 'trainer', s)).toEqual(both({ key: 'green', source: 'trainee', inherited: 'green' }));
  });

  it('trainee_colour_beats_own_type_colour', async () => {
    const m = await trainee();
    const s = await personal(m);
    expect((await putType(T(), w.typeT, 'violet')).status).toBe(204);
    try {
      expect(await seen(T(), 'trainer', s)).toEqual(both({ key: 'violet', source: 'type', inherited: 'violet' }));
      expect((await putMember(T(), 'trainer', m.memberId, 'green')).status).toBe(204);
      expect(await seen(T(), 'trainer', s)).toEqual(both({ key: 'green', source: 'trainee', inherited: 'green' }));
      expect((await putMember(T(), 'trainer', m.memberId, null)).status).toBe(204);
      expect(await seen(T(), 'trainer', s)).toEqual(both({ key: 'violet', source: 'type', inherited: 'violet' }));
    } finally {
      await putType(T(), w.typeT, null);
    }
  });

  it('appointment_colour_still_wins_and_inherited_is_trainee', async () => {
    const m = await trainee();
    const s = await personal(m);
    expect((await putMember(T(), 'trainer', m.memberId, 'green')).status).toBe(204);
    expect((await putAppt(T(), s, 'pink')).status).toBe(204);
    expect(await seen(T(), 'trainer', s)).toEqual(both({ key: 'pink', source: 'appointment', inherited: 'green' }));
  });

  it('other_viewers_never_see_it', async () => {
    const m = await trainee();
    const s = await personal(m);
    expect((await putMember(T(), 'trainer', m.memberId, 'green')).status).toBe(204);
    const plain = both({ key: 'blue', source: 'default', inherited: 'blue' });
    // a consultant's own appointments are the ones it provides or booked, so this session may not be theirs to see
    const consulted = await call(w.consultant, 'consultant', 'GET', `/appointments/${s}`);
    if (consulted.status === 200) expect(consulted.body['data']['colour']).toEqual(plain.detail);
    else expect(consulted.status).toBe(404);
    expect(await seen(w.manager, 'manager', s)).toEqual(plain);
    expect(await seen(m, 'member', s)).toEqual(plain);
    // another trainer does not see the session at all (D380), and their own sessions carry none of T's colours
    expect((await call(w.trainerB, 'trainer', 'GET', `/appointments/${s}`)).status).toBe(404);
    const list = await call(w.trainerB, 'trainer', 'GET', '/appointments?view=all&limit=100');
    expect((list.body['data'] as Json[]).find((r) => r['id'] === s)).toBeUndefined();
    expect(await seen(w.trainerB, 'trainer', w.appts.bOne)).toEqual(plain);
  });

  it('multi_role_viewer_sees_colours_only_acting_as_trainer', async () => {
    await trainerAlsoManager();
    const m = await trainee();
    const own = await personal(m);
    const colleague = await personal(m, w.trainerB);
    expect((await putMember(T(), 'trainer', m.memberId, 'green')).status).toBe(204);
    expect(await seen(T(), 'trainer', own)).toEqual(both({ key: 'green', source: 'trainee', inherited: 'green' }));
    const plain = both({ key: 'blue', source: 'default', inherited: 'blue' });
    expect(await seen(T(), 'manager', own)).toEqual(plain);
    expect(await seen(T(), 'manager', colleague)).toEqual(plain);
    const asManager = await memberBody(T(), 'manager', m.memberId);
    expect(asManager).not.toHaveProperty('trainee_colour');
    expect(asManager).not.toHaveProperty('couple_colour');
    expect((await memberBody(T(), 'trainer', m.memberId))['trainee_colour']).toEqual({ key: 'green' });
  });

  it('couples_session_takes_couple_colour', async () => {
    const p = await pair();
    const cs = await couplesSession(p);
    const personalA = await personal(p.A);
    expect((await putMember(T(), 'trainer', p.A.memberId, 'green')).status).toBe(204);
    expect((await putMember(T(), 'trainer', p.B.memberId, 'pink')).status).toBe(204);
    expect((await putCouple(T(), 'trainer', p.coupleId, 'petrol')).status).toBe(204);
    expect(await seen(T(), 'trainer', cs)).toEqual(both({ key: 'petrol', source: 'couple', inherited: 'petrol' }));
    expect(await seen(T(), 'trainer', personalA)).toEqual(both({ key: 'green', source: 'trainee', inherited: 'green' }));
  });

  it('couples_session_without_couple_colour_takes_type_colour', async () => {
    const p = await pair();
    const cs = await couplesSession(p);
    expect((await putMember(T(), 'trainer', p.A.memberId, 'green')).status).toBe(204);
    expect((await putMember(T(), 'trainer', p.B.memberId, 'pink')).status).toBe(204);
    expect(await seen(T(), 'trainer', cs)).toEqual(both({ key: 'teal', source: 'default', inherited: 'teal' }));
  });

  it('appointment_colour_beats_couple_colour', async () => {
    const p = await pair();
    const cs = await couplesSession(p);
    expect((await putCouple(T(), 'trainer', p.coupleId, 'petrol')).status).toBe(204);
    expect((await putAppt(T(), cs, 'pink')).status).toBe(204);
    expect(await seen(T(), 'trainer', cs)).toEqual(both({ key: 'pink', source: 'appointment', inherited: 'petrol' }));
  });

  it('couple_colour_shows_on_both_partners_pages', async () => {
    const p = await pair();
    const a = await memberBody(T(), 'trainer', p.A.memberId);
    expect(a['couple_colour']).toEqual({ key: null });
    expect((await putCouple(T(), 'trainer', p.coupleId, 'petrol')).status).toBe(204);
    expect((await memberBody(T(), 'trainer', p.A.memberId))['couple_colour']).toEqual({ key: 'petrol' });
    expect((await memberBody(T(), 'trainer', p.B.memberId))['couple_colour']).toEqual({ key: 'petrol' });
  });

  async function unlink(p: Pair): Promise<void> {
    const read = await call(w.consultant, 'consultant', 'GET', `/couples/${p.coupleId}`);
    expect(read.status, JSON.stringify(read.body)).toBe(200);
    const res = await call(w.consultant, 'consultant', 'POST', `/couples/${p.coupleId}/unlink`, {
      reason: 'stopped together',
      expected_version: read.body['data']['version'],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  }

  it('unlink_keeps_colour_on_history_and_refuses_change', async () => {
    const p = await pair();
    const cs = await couplesSession(p, true);
    expect((await putMember(T(), 'trainer', p.A.memberId, 'green')).status).toBe(204);
    expect((await putCouple(T(), 'trainer', p.coupleId, 'petrol')).status).toBe(204);
    await unlink(p);
    expect(await seen(T(), 'trainer', cs)).toEqual(both({ key: 'petrol', source: 'couple', inherited: 'petrol' }));
    const refused = await putCouple(T(), 'trainer', p.coupleId, 'navy');
    expect([refused.status, refused.body['code']]).toEqual([404, 'NOT_FOUND']);
    expect(await coupleKey(T().accountId, p)).toBe('petrol');
    const a = await memberBody(T(), 'trainer', p.A.memberId);
    expect(a).not.toHaveProperty('couple_colour');
    expect(a['trainee_colour']).toEqual({ key: 'green' });
  });

  it('relink_same_pair_restores_colour', async () => {
    const p = await pair();
    expect((await putCouple(T(), 'trainer', p.coupleId, 'petrol')).status).toBe(204);
    await unlink(p);
    const again = await linkDirect(app, w.b.branchId, consultantReq(), p.A, p.B);
    expect(again.coupleId).not.toBe(p.coupleId);
    expect((await memberBody(T(), 'trainer', p.A.memberId))['couple_colour']).toEqual({ key: 'petrol' });
    expect((await memberBody(T(), 'trainer', p.B.memberId))['couple_colour']).toEqual({ key: 'petrol' });
    expect((await putCouple(T(), 'trainer', again.coupleId, 'navy')).status).toBe(204);
    expect(await coupleKey(T().accountId, p)).toBe('navy');
  });

  it('new_partner_starts_without_colour', async () => {
    const p = await pair();
    expect((await putCouple(T(), 'trainer', p.coupleId, 'petrol')).status).toBe(204);
    await unlink(p);
    const c = await trainee();
    await linkDirect(app, w.b.branchId, consultantReq(), p.A, c);
    expect((await memberBody(T(), 'trainer', p.A.memberId))['couple_colour']).toEqual({ key: null });
    expect((await memberBody(T(), 'trainer', c.memberId))['couple_colour']).toEqual({ key: null });
  });

  it('tour_and_consultant_meeting_unaffected', async () => {
    const m = await trainee();
    expect((await putMember(T(), 'trainer', m.memberId, 'green')).status).toBe(204);
    const meetingId = await meeting(m);
    const berry = both({ key: 'berry', source: 'default', inherited: 'berry' });
    expect(await seen(w.consultant, 'consultant', meetingId)).toEqual(berry);
    expect(await seen(w.manager, 'manager', meetingId)).toEqual(berry);
    expect(await seen(m, 'member', meetingId)).toEqual(berry);
    // the receptionist's tour stays violet whatever any trainer has set
    const tour = await call(w.receptionist, 'receptionist', 'POST', '/tours', {
      starts_at: at(WED, '21:30'),
      guest_name: `Gwen Synthetic ${randomUUID().slice(0, 6)}`,
      guest_phone_e164: `+97250${String(Math.floor(Math.random() * 9_000_000) + 1_000_000)}`,
    });
    expect(tour.status, JSON.stringify(tour.body)).toBe(201);
    expect(tour.body['data']['colour']).toEqual({ key: 'violet' });
  });

  it('put_on_non_trainee_is_not_found', async () => {
    const other = await trainee(w.trainerB);
    const theirs = await pair(w.trainerB);
    const m = await putMember(T(), 'trainer', other.memberId, 'green');
    expect([m.status, m.body['code']]).toEqual([404, 'NOT_FOUND']);
    const c = await putCouple(T(), 'trainer', theirs.coupleId, 'petrol');
    expect([c.status, c.body['code']]).toEqual([404, 'NOT_FOUND']);
    expect((await putMember(T(), 'trainer', randomUUID(), 'green')).status).toBe(404);
    expect((await putCouple(T(), 'trainer', randomUUID(), 'green')).status).toBe(404);
    expect(await memberKey(T().accountId, other.memberId)).toBeNull();
    expect(await coupleKey(T().accountId, theirs)).toBeNull();
  });

  it('put_by_a_non_trainer_role_is_not_found', async () => {
    await trainerAlsoManager();
    const p = await pair();
    expect((await putMember(T(), 'trainer', p.A.memberId, 'green')).status).toBe(204);
    expect((await putCouple(T(), 'trainer', p.coupleId, 'petrol')).status).toBe(204);
    const who: [string, Actor, string][] = [
      ['consultant', w.consultant, 'consultant'],
      ['manager', w.manager, 'manager'],
      ['receptionist', w.receptionist, 'receptionist'],
      ['trainer A acting as manager', T(), 'manager'],
    ];
    for (const [label, actor, role] of who) {
      for (const key of ['orange', null]) {
        const m = await putMember(actor, role, p.A.memberId, key);
        expect([label, m.status, m.body['code']]).toEqual([label, 404, 'NOT_FOUND']);
        const c = await putCouple(actor, role, p.coupleId, key);
        expect([label, c.status, c.body['code']]).toEqual([label, 404, 'NOT_FOUND']);
      }
      if (actor !== T()) expect(await rowsOf(actor.accountId), label).toBe(0);
    }
    expect(await memberKey(T().accountId, p.A.memberId)).toBe('green');
    expect(await coupleKey(T().accountId, p)).toBe('petrol');
  });

  it('put_acting_as_member_is_not_found', async () => {
    const p = await pair();
    for (const m of [p.A, p.B]) {
      const r = await putMember(m, 'member', m.memberId, 'green');
      expect([r.status, r.body['code']]).toEqual([404, 'NOT_FOUND']);
      const c = await putCouple(m, 'member', p.coupleId, 'petrol');
      expect([c.status, c.body['code']]).toEqual([404, 'NOT_FOUND']);
      expect(await rowsOf(m.accountId)).toBe(0);
    }
  });

  it('put_through_another_branch_is_not_found', async () => {
    const second = await seedBranchIn(w.b.orgId);
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${second.orgId}, ${second.branchId}, ${T().staffId!}, 'trainer', true, true)`;
    const p = await pair();
    expect((await putMember(T(), 'trainer', p.A.memberId, 'green')).status).toBe(204);
    expect((await putCouple(T(), 'trainer', p.coupleId, 'petrol')).status).toBe(204);
    // the second branch is really reachable for T as trainer
    const reach = await call(T(), 'trainer', 'GET', '/appointments?limit=1', undefined, second.branchId);
    expect(reach.status, JSON.stringify(reach.body)).toBe(200);
    for (const key of ['orange', null]) {
      const m = await putMember(T(), 'trainer', p.A.memberId, key, second.branchId);
      expect([m.status, m.body['code']]).toEqual([404, 'NOT_FOUND']);
      const c = await putCouple(T(), 'trainer', p.coupleId, key, second.branchId);
      expect([c.status, c.body['code']]).toEqual([404, 'NOT_FOUND']);
    }
    expect(await memberKey(T().accountId, p.A.memberId)).toBe('green');
    expect(await coupleKey(T().accountId, p)).toBe('petrol');
    const [r] = await owner`
      select (select count(*)::int from app.user_member_colours where branch_id = ${second.branchId}) as m,
             (select count(*)::int from app.user_couple_colours where branch_id = ${second.branchId}) as c`;
    expect(r).toEqual({ m: 0, c: 0 });
  });

  async function reassign(memberId: string, to: Person): Promise<void> {
    const version = (await memberBody(w.consultant, 'consultant', memberId))['version'];
    const res = await call(w.consultant, 'consultant', 'POST', `/members/${memberId}/trainer-assignments`, {
      trainer_staff_id: to.staffId,
      expected_member_version: version,
      reason: 'new trainer',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  }

  it('reassigned_trainer_gets_not_found_and_history_keeps_colour', async () => {
    // the trainee
    const m = await trainee();
    const s = await personal(m);
    expect((await putMember(T(), 'trainer', m.memberId, 'green')).status).toBe(204);
    await reassign(m.memberId, w.trainerB);
    const refused = await putMember(T(), 'trainer', m.memberId, 'orange');
    expect([refused.status, refused.body['code']]).toEqual([404, 'NOT_FOUND']);
    expect((await putMember(T(), 'trainer', m.memberId, null)).status).toBe(404);
    expect(await memberKey(T().accountId, m.memberId)).toBe('green');
    expect(await seen(T(), 'trainer', s)).toEqual(both({ key: 'green', source: 'trainee', inherited: 'green' }));
    expect((await memberBody(w.trainerB, 'trainer', m.memberId))['trainee_colour']).toEqual({ key: null });
    expect((await putMember(w.trainerB, 'trainer', m.memberId, 'pink')).status).toBe(204);
    expect(await memberKey(T().accountId, m.memberId)).toBe('green');

    // the couple: reassigning one linked member moves the partner in the same write (D224)
    const p = await pair();
    const cs = await couplesSession(p);
    expect((await putCouple(T(), 'trainer', p.coupleId, 'petrol')).status).toBe(204);
    await reassign(p.A.memberId, w.trainerB);
    const c = await putCouple(T(), 'trainer', p.coupleId, 'navy');
    expect([c.status, c.body['code']]).toEqual([404, 'NOT_FOUND']);
    expect((await putCouple(T(), 'trainer', p.coupleId, null)).status).toBe(404);
    expect(await coupleKey(T().accountId, p)).toBe('petrol');
    expect(await seen(T(), 'trainer', cs)).toEqual(both({ key: 'petrol', source: 'couple', inherited: 'petrol' }));
    expect((await memberBody(w.trainerB, 'trainer', p.A.memberId))['couple_colour']).toEqual({ key: null });
    expect((await memberBody(w.trainerB, 'trainer', p.B.memberId))['couple_colour']).toEqual({ key: null });
    expect((await putCouple(w.trainerB, 'trainer', p.coupleId, 'teal')).status).toBe(204);
    expect(await coupleKey(T().accountId, p)).toBe('petrol');
  });

  it('null_clears', async () => {
    const p = await pair();
    const s = await personal(p.A);
    const cs = await couplesSession(p);
    expect((await putMember(T(), 'trainer', p.A.memberId, 'green')).status).toBe(204);
    expect((await putCouple(T(), 'trainer', p.coupleId, 'petrol')).status).toBe(204);
    expect(await memberKey(T().accountId, p.A.memberId)).toBe('green');
    expect(await coupleKey(T().accountId, p)).toBe('petrol');
    expect((await putMember(T(), 'trainer', p.A.memberId, null)).status).toBe(204);
    expect((await putCouple(T(), 'trainer', p.coupleId, null)).status).toBe(204);
    expect(await memberKey(T().accountId, p.A.memberId)).toBeNull();
    expect(await coupleKey(T().accountId, p)).toBeNull();
    expect(await seen(T(), 'trainer', s)).toEqual(both({ key: 'blue', source: 'default', inherited: 'blue' }));
    expect(await seen(T(), 'trainer', cs)).toEqual(both({ key: 'teal', source: 'default', inherited: 'teal' }));
    // clearing what was never set is fine too
    expect((await putMember(T(), 'trainer', p.A.memberId, null)).status).toBe(204);
    expect((await putCouple(T(), 'trainer', p.coupleId, null)).status).toBe(204);
  });

  it('invalid_key_is_invalid_request', async () => {
    const p = await pair();
    expect((await putMember(T(), 'trainer', p.A.memberId, 'green')).status).toBe(204);
    for (const raw of [{ colour_key: 'red' }, {}, { colour_key: 'blue', extra: 1 }, { colour_key: 3 }]) {
      const m = await call(T(), 'trainer', 'PUT', `/members/${p.A.memberId}/my-colour`, raw);
      expect([m.status, m.body['code']]).toEqual([400, 'INVALID_REQUEST']);
      const c = await call(T(), 'trainer', 'PUT', `/couples/${p.coupleId}/my-colour`, raw);
      expect([c.status, c.body['code']]).toEqual([400, 'INVALID_REQUEST']);
    }
    expect(await memberKey(T().accountId, p.A.memberId)).toBe('green');
    expect(await coupleKey(T().accountId, p)).toBeNull();
  });

  it('concurrent_puts_both_succeed_and_one_wins', async () => {
    const p = await pair();
    const same = await Promise.all([
      putMember(T(), 'trainer', p.A.memberId, 'green'),
      putMember(T(), 'trainer', p.A.memberId, 'pink'),
    ]);
    expect(same.map((r) => r.status)).toEqual([204, 204]);
    expect(['green', 'pink']).toContain((await memberBody(T(), 'trainer', p.A.memberId))['trainee_colour']['key']);
    const cp = await Promise.all([
      putCouple(T(), 'trainer', p.coupleId, 'petrol'),
      putCouple(T(), 'trainer', p.coupleId, 'navy'),
    ]);
    expect(cp.map((r) => r.status)).toEqual([204, 204]);
    const a = (await memberBody(T(), 'trainer', p.A.memberId))['couple_colour']['key'];
    const b = (await memberBody(T(), 'trainer', p.B.memberId))['couple_colour']['key'];
    expect(['petrol', 'navy']).toContain(a);
    expect(b).toBe(a);
    const [n] = await owner`
      select count(*)::int as n from app.user_couple_colours
      where account_id = ${T().accountId} and member_a = ${p.A.memberId} and member_b = ${p.B.memberId}`;
    expect(n!['n']).toBe(1);
  });

  it('new_key_petrol_accepted_for_type_and_appointment_colours', async () => {
    const m = await trainee();
    const s = await personal(m);
    expect((await putType(T(), w.typeT, 'petrol')).status).toBe(204);
    try {
      expect(await seen(T(), 'trainer', s)).toEqual(both({ key: 'petrol', source: 'type', inherited: 'petrol' }));
      expect((await putAppt(T(), s, 'navy')).status).toBe(204);
      expect(await seen(T(), 'trainer', s)).toEqual(both({ key: 'navy', source: 'appointment', inherited: 'petrol' }));
      expect((await putAppt(T(), s, 'petrol')).status).toBe(204);
      expect(await seen(T(), 'trainer', s)).toEqual(both({ key: 'petrol', source: 'appointment', inherited: 'petrol' }));
    } finally {
      await putType(T(), w.typeT, null);
    }
  });

  it('member_body_carries_colours_only_for_the_trainer', async () => {
    const p = await pair();
    const lone = await trainee();
    // a linked trainee: both fields, empty at first
    let a = await memberBody(T(), 'trainer', p.A.memberId);
    expect(a['trainee_colour']).toEqual({ key: null });
    expect(a['couple_colour']).toEqual({ key: null });
    expect((await putMember(T(), 'trainer', p.A.memberId, 'green')).status).toBe(204);
    expect((await putCouple(T(), 'trainer', p.coupleId, 'petrol')).status).toBe(204);
    a = await memberBody(T(), 'trainer', p.A.memberId);
    expect(a['trainee_colour']).toEqual({ key: 'green' });
    expect(a['couple_colour']).toEqual({ key: 'petrol' });
    // an unlinked trainee: no couple colour
    const l = await memberBody(T(), 'trainer', lone.memberId);
    expect(l['trainee_colour']).toEqual({ key: null });
    expect(l).not.toHaveProperty('couple_colour');
    // everyone else gets neither
    for (const [actor, role] of [[w.consultant, 'consultant'], [p.A, 'member']] as const) {
      const body = await memberBody(actor, role, p.A.memberId);
      expect(body).not.toHaveProperty('trainee_colour');
      expect(body).not.toHaveProperty('couple_colour');
    }
    // another trainer's view of a member that is not theirs: not found, so nothing is shown
    expect((await call(w.trainerB, 'trainer', 'GET', `/members/${p.A.memberId}`)).status).toBe(404);
    // a manager acting on the member list shows no colours either
    const listed = await call(w.manager, 'manager', 'GET', `/members?limit=100`);
    expect(listed.status).toBe(200);
    for (const row of listed.body['data'] as Json[]) {
      expect(row).not.toHaveProperty('trainee_colour');
      expect(row).not.toHaveProperty('couple_colour');
    }
  });

  it('colour_write_changes_no_member_version_and_no_outbox', async () => {
    const p = await pair();
    const snapshot = async () => {
      const [r] = await owner`
        select (select array_agg(version::int order by id) from app.member_records where id in (${p.A.memberId}, ${p.B.memberId})) as members,
               (select version::int from app.couples where id = ${p.coupleId}) as couple,
               (select count(*)::int from app.outbox_events where organization_id = ${w.b.orgId}) as outbox,
               (select count(*)::int from app.notification_inbox where organization_id = ${w.b.orgId}) as notices`;
      return r;
    };
    const before = await snapshot();
    expect((await putMember(T(), 'trainer', p.A.memberId, 'green')).status).toBe(204);
    expect((await putMember(T(), 'trainer', p.B.memberId, 'pink')).status).toBe(204);
    expect((await putCouple(T(), 'trainer', p.coupleId, 'petrol')).status).toBe(204);
    expect(await snapshot()).toEqual(before);
    expect((await putMember(T(), 'trainer', p.A.memberId, null)).status).toBe(204);
    expect((await putCouple(T(), 'trainer', p.coupleId, null)).status).toBe(204);
    expect(await snapshot()).toEqual(before);
  });
});
