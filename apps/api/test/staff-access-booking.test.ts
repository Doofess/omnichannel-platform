import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  bookTrainerSession,
  seedMemberActor,
  seedPackage,
  seedStaffActor,
  type Actor,
} from '../../../tests/integration/db/support/fixtures.js';
import { isProviderAccessOffError, mapPgError } from '../src/http/problem.js';
import { addWindow, assignTrainer, at, seedBookingWorld, MON, TUE, type BookingWorld, type MemberPerson, type Person } from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';

// D499, Task 3: nothing new is booked with a provider whose access to the branch is off. The picker leaves them out (staff),
// a member's assigned trainer is shown with taking_bookings false and no times, a booking, a self-booking, a hand-off to
// them and a tour for an off receptionist are refused with PROVIDER_ACCESS_OFF, and their existing appointments can only be
// cancelled or handed to someone else. Time is pinned through deps.now (Sunday 2027-01-03 08:00 local).

const nowIso = '2027-01-03T06:00:00Z';
const { app, db } = testApp({ now: () => new Date(nowIso) });

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };

let w: BookingWorld;
let recOff: Person; // a receptionist whose access is switched off
let recOn: Person;
let tourToMove = '';
let tourStays = '';
let tourOnId = '';
// appointments of trainer A (access off from the beforeAll on)
const appt: Record<'move' | 'cancel' | 'handTime' | 'handKeep' | 'duration', string> = {
  move: '', cancel: '', handTime: '', handKeep: '', duration: '',
};
let memberFresh: MemberPerson; // for new bookings with trainer A
let memberSelf: MemberPerson; // for the member's own booking with trainer A
let availabilityBefore: Json = {};
const AVAIL = { from: '2027-01-04T00:00:00+02:00', to: '2027-01-07T00:00:00+02:00' };

async function call(
  actor: Actor,
  role: string,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH',
  path: string,
  body?: Record<string, unknown>,
): Promise<Res> {
  const headers: Record<string, string> = { authorization: `Bearer ${await tokenFor(actor)}`, 'x-acting-role': role };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET') headers['idempotency-key'] = randomUUID();
  const res = await app.request(`/api/v1/branches/${w.b.branchId}${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as Json };
}
const get = (actor: Actor, role: string, path: string, q: Record<string, string> = {}) =>
  call(actor, role, 'GET', `${path}${Object.keys(q).length === 0 ? '' : `?${new URLSearchParams(q)}`}`);

function expectProblem(res: Res, status: number, code: string): void {
  expect({ status: res.status, code: res.body['code'] }, JSON.stringify(res.body)).toEqual({ status, code });
}
const ids = (rows: Json[]): string[] => rows.map((r) => r['id'] as string);
const versionOf = async (id: string): Promise<number> =>
  Number((await owner`select version from app.appointments where id = ${id}`)[0]!['version']);
const rowOf = async (id: string) =>
  (await owner`select provider_staff_id::text as provider, starts_at, status from app.appointments where id = ${id}`)[0]!;

async function switchOff(who: Person): Promise<void> {
  const [s] = await owner`select version from app.staff_members where id = ${who.staffId}`;
  const res = await call(w.manager, 'manager', 'PUT', `/staff/${who.staffId}/access`, { access: 'off', expected_version: Number(s!['version']) });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
}

beforeAll(async () => {
  w = await seedBookingWorld();
  recOff = (await seedStaffActor(w.b, 'receptionist', { write: true })) as Person;
  recOn = (await seedStaffActor(w.b, 'receptionist', { write: true })) as Person;

  // trainer A: more published time (Tuesday 13:00-18:00) and one session each for the cases below, booked while access is on
  const evening = await addWindow(w.b, w.perA1, w.trainerA.staffId, at(TUE, '13:00'), at(TUE, '18:00'));
  const seeded = async (hhmm: string, day = TUE, windowId = evening): Promise<string> => {
    const m = (await seedMemberActor(w.b)) as MemberPerson;
    await assignTrainer(w.b, m.memberId, w.trainerA.staffId);
    const pkg = await seedPackage(w.b, m.memberId, { count: 5 });
    return bookTrainerSession(owner, w.b, {
      packageId: pkg, memberId: m.memberId, staffId: w.trainerA.staffId, profileId: w.profA, typeId: w.typeT,
      periodId: w.perA1, startsAt: at(day, hhmm), minutes: 60, accountId: w.trainerA.accountId, windowId,
    });
  };
  appt.move = await seeded('13:00');
  appt.cancel = await seeded('14:00');
  appt.handTime = await seeded('15:00');
  appt.duration = await seeded('16:00');
  // Monday 09:00, inside trainer B's published Monday window too: a hand-off that keeps its time
  const [winMon] = await owner`select id::text as id from app.published_availability_windows
                               where provider_staff_id = ${w.trainerA.staffId} and starts_at = ${at(MON, '08:00')}::timestamptz`;
  appt.handKeep = await seeded('09:00', MON, winMon!['id'] as string);

  memberFresh = (await seedMemberActor(w.b)) as MemberPerson;
  await assignTrainer(w.b, memberFresh.memberId, w.trainerA.staffId);
  await seedPackage(w.b, memberFresh.memberId, { count: 5 });
  memberSelf = w.mA;

  // tours: one of the receptionist who will be off, and one of another receptionist
  const t = await call(w.manager, 'manager', 'POST', '/tours', {
    giver_staff_id: recOff.staffId, starts_at: at(MON, '10:00'), guest_name: 'Gwen Synthetic', guest_phone_e164: '+972500000101',
  });
  expect(t.status, JSON.stringify(t.body)).toBe(201);
  tourToMove = t.body['data']['id'];
  const t2 = await call(w.manager, 'manager', 'POST', '/tours', {
    giver_staff_id: recOn.staffId, starts_at: at(MON, '10:30'), guest_name: 'Gil Synthetic', guest_phone_e164: '+972500000102',
  });
  tourOnId = t2.body['data']['id'];
  const t3 = await call(w.manager, 'manager', 'POST', '/tours', {
    giver_staff_id: recOff.staffId, starts_at: at(MON, '11:30'), guest_name: 'Gal Synthetic', guest_phone_e164: '+972500000104',
  });
  tourStays = t3.body['data']['id'];

  // a reading while access is still on, to see that the switch is what empties the times
  availabilityBefore = (
    await get(memberSelf, 'member', '/availability', {
      provider_staff_id: w.trainerA.staffId, appointment_type_id: w.typeT, ...AVAIL,
    })
  ).body;

  await switchOff(w.trainerA);
  await switchOff(recOff);
}, 180_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

describe('the member wording of a database refusal (a race past the pre-check)', () => {
  it('only the database trigger PROVIDER_ACCESS_OFF is recognised, wrapped or bare', () => {
    const off = Object.assign(new Error('PROVIDER_ACCESS_OFF'), { code: 'P0001' });
    expect(isProviderAccessOffError(off)).toBe(true);
    expect(isProviderAccessOffError({ cause: off })).toBe(true);
    expect(isProviderAccessOffError(Object.assign(new Error('SLOT_UNAVAILABLE'), { code: 'P0001' }))).toBe(false);
    expect(isProviderAccessOffError(new Error('PROVIDER_ACCESS_OFF'))).toBe(false);
  });
});

describe('the error code reaches the client as it is', () => {
  it('mapPgError passes the trigger\'s PROVIDER_ACCESS_OFF through as a 409 code', () => {
    const err = Object.assign(new Error('PROVIDER_ACCESS_OFF'), { code: 'P0001' });
    expect(mapPgError(err).code).toBe('PROVIDER_ACCESS_OFF');
    expect(mapPgError({ cause: err }).code).toBe('PROVIDER_ACCESS_OFF');
  });
});

describe('GET /providers', () => {
  it('leaves the off trainer out for staff, and keeps the trainer who is on', async () => {
    const res = await get(w.manager, 'manager', '/providers', { kind: 'trainer' });
    expect(res.status).toBe(200);
    expect(ids(res.body['data'])).toEqual([w.trainerB.staffId]);
    expect(ids((await get(w.receptionist, 'receptionist', '/providers', { kind: 'trainer' })).body['data'])).toEqual([w.trainerB.staffId]);
    // a member filter does not bring the off trainer back
    expect((await get(w.manager, 'manager', '/providers', { kind: 'trainer', member_id: memberSelf.memberId })).body['data']).toEqual([]);
  });

  it('shows a member the assigned off trainer with taking_bookings false, and an on trainer with true', async () => {
    const off = await get(memberSelf, 'member', '/providers');
    expect(off.status).toBe(200);
    expect(off.body['data']).toHaveLength(1);
    expect(off.body['data'][0]).toMatchObject({ id: w.trainerA.staffId, taking_bookings: false });
    const on = await get(w.mB, 'member', '/providers');
    expect(on.body['data']).toHaveLength(1);
    expect(on.body['data'][0]).toMatchObject({ id: w.trainerB.staffId, taking_bookings: true });
  });
});

describe('GET /availability', () => {
  it('had open times while access was on', () => {
    expect(availabilityBefore['data']?.['offered_starts']?.length ?? 0).toBeGreaterThan(0);
  });

  it('offers a member nothing with the off trainer, and says why', async () => {
    const res = await get(memberSelf, 'member', '/availability', {
      provider_staff_id: w.trainerA.staffId, appointment_type_id: w.typeT, ...AVAIL,
    });
    expect(res.status).toBe(200);
    expect(res.body['data']).toMatchObject({ free_windows: [], offered_starts: [], eligibility: { bookable: false } });
    // a member is not told why (D499): the note points to reception
    expect(res.body['data']['eligibility']['reason_codes']).toEqual(['TRAINER_UNAVAILABLE']);
  });

  it('offers staff nothing with the off trainer either', async () => {
    const res = await get(w.manager, 'manager', '/availability', {
      provider_staff_id: w.trainerA.staffId, appointment_type_id: w.typeT, member_id: memberFresh.memberId, ...AVAIL,
    });
    expect(res.status).toBe(200);
    expect(res.body['data']).toMatchObject({ free_windows: [], offered_starts: [], eligibility: { bookable: false } });
    expect(res.body['data']['eligibility']['reason_codes']).toEqual(['PROVIDER_ACCESS_OFF']);
  });
});

describe('a new booking with the off trainer', () => {
  const body = (m: MemberPerson, startsAt: string, extra: Record<string, unknown> = {}) => ({
    provider_staff_id: w.trainerA.staffId, appointment_type_id: w.typeT, starts_at: startsAt, member_id: m.memberId, ...extra,
  });

  it('a manager booking inside the trainer\'s published time gets 409 PROVIDER_ACCESS_OFF', async () => {
    const res = await call(w.manager, 'manager', 'POST', '/appointments', body(memberFresh, at(TUE, '17:00')));
    expectProblem(res, 409, 'PROVIDER_ACCESS_OFF');
  });

  it('a booking outside any availability is still PROVIDER_ACCESS_OFF, not OUTSIDE_AVAILABILITY', async () => {
    const res = await call(w.manager, 'manager', 'POST', '/appointments', body(memberFresh, at('2027-01-14', '03:00')));
    expectProblem(res, 409, 'PROVIDER_ACCESS_OFF');
  });

  it('a member booking their assigned trainer gets 409 TRAINER_UNAVAILABLE, with no reason', async () => {
    const { member_id: _ignored, ...own } = body(memberSelf, at(TUE, '17:00'));
    expectProblem(await call(memberSelf, 'member', 'POST', '/appointments', own), 409, 'TRAINER_UNAVAILABLE');
  });

  it('left nothing behind', async () => {
    const [r] = await owner`
      select count(*)::int as n from app.appointments
       where provider_staff_id = ${w.trainerA.staffId} and member_id = ${memberFresh.memberId}`;
    expect(r!['n']).toBe(0);
  });

  it('a manager still books the trainer who is on', async () => {
    const m = (await seedMemberActor(w.b)) as MemberPerson;
    await assignTrainer(w.b, m.memberId, w.trainerB.staffId);
    await seedPackage(w.b, m.memberId, { count: 2 });
    const res = await call(w.manager, 'manager', 'POST', '/appointments', {
      provider_staff_id: w.trainerB.staffId, appointment_type_id: w.typeT, starts_at: at(MON, '11:00'), member_id: m.memberId,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
  });
});

describe('an off trainer\'s existing appointments: only cancel or hand off', () => {
  const mv = (version: number, startsAt: string, extra: Record<string, unknown> = {}) => ({
    starts_at: startsAt, expected_version: version, confirmed: false, reason: 'rescheduled', ...extra,
  });

  it('a time move that keeps the trainer gets 409 PROVIDER_ACCESS_OFF, even to a time inside availability', async () => {
    const res = await call(w.manager, 'manager', 'POST', `/appointments/${appt.move}/move`, mv(await versionOf(appt.move), at(TUE, '17:00')));
    expectProblem(res, 409, 'PROVIDER_ACCESS_OFF');
    expect((await rowOf(appt.move))['provider']).toBe(w.trainerA.staffId);
    expect(new Date((await rowOf(appt.move))['starts_at']).toISOString()).toBe(new Date(at(TUE, '13:00')).toISOString());
  });

  it('a time move outside availability is PROVIDER_ACCESS_OFF, not OUTSIDE_AVAILABILITY', async () => {
    const res = await call(w.manager, 'manager', 'POST', `/appointments/${appt.move}/move`, mv(await versionOf(appt.move), at('2027-01-14', '03:00')));
    expectProblem(res, 409, 'PROVIDER_ACCESS_OFF');
  });

  it('a duration change gets 409 PROVIDER_ACCESS_OFF', async () => {
    const res = await call(w.manager, 'manager', 'PATCH', `/appointments/${appt.duration}/duration`, {
      duration_minutes: 30, expected_version: await versionOf(appt.duration), confirmed: true, reason: 'shorter',
    });
    expectProblem(res, 409, 'PROVIDER_ACCESS_OFF');
  });

  it('a cancel succeeds', async () => {
    const res = await call(w.manager, 'manager', 'POST', `/appointments/${appt.cancel}/cancel`, {
      expected_version: await versionOf(appt.cancel), confirmed: true, reason: 'trainer is away', return_credit: true,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({ status: 'cancelled' });
  });

  it('a hand-off to an on trainer with a new time succeeds', async () => {
    const res = await call(w.manager, 'manager', 'POST', `/appointments/${appt.handTime}/move`,
      mv(await versionOf(appt.handTime), at(MON, '10:00'), { provider_staff_id: w.trainerB.staffId, confirmed: true }));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((await rowOf(appt.handTime))['provider']).toBe(w.trainerB.staffId);
  });

  it('a hand-off to an on trainer that keeps the time succeeds', async () => {
    const res = await call(w.manager, 'manager', 'POST', `/appointments/${appt.handKeep}/move`,
      mv(await versionOf(appt.handKeep), at(MON, '09:00'), { provider_staff_id: w.trainerB.staffId, confirmed: true }));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((await rowOf(appt.handKeep))['provider']).toBe(w.trainerB.staffId);
  });

  it('a hand-off to the off trainer gets 409 PROVIDER_ACCESS_OFF', async () => {
    // trainer B's Monday session, handed to the off trainer A at a time inside A's published Monday window
    const res = await call(w.manager, 'manager', 'POST', `/appointments/${w.appts.bOne}/move`,
      mv(await versionOf(w.appts.bOne), at(MON, '10:00'), { provider_staff_id: w.trainerA.staffId, confirmed: true }));
    expectProblem(res, 409, 'PROVIDER_ACCESS_OFF');
    expect((await rowOf(w.appts.bOne))['provider']).toBe(w.trainerB.staffId);
  });
});

describe('staff reads of an appointment', () => {
  it('provider_access_off is true for the off trainer\'s confirmed appointment and false for the others, in the list, the calendar and the detail', async () => {
    const list = await get(w.manager, 'manager', '/appointments', { from: '2027-01-03T00:00:00Z', to: '2027-01-12T00:00:00Z', limit: '100' });
    expect(list.status).toBe(200);
    const byId = new Map<string, Json>((list.body['data'] as Json[]).map((a) => [a['id'], a]));
    expect(byId.get(w.appts.aMine)).toMatchObject({ provider_access_off: true });
    expect(byId.get(appt.move)).toMatchObject({ provider_access_off: true });
    const cancelled = await get(w.manager, 'manager', `/appointments/${appt.cancel}`);
    expect(cancelled.body['data']).toMatchObject({ status: 'cancelled', provider_access_off: false });
    expect(byId.get(w.appts.bOne)).toMatchObject({ provider_access_off: false });
    expect(byId.get(w.appts.cOne)).toMatchObject({ provider_access_off: false });
    // the one handed to trainer B is now on
    expect(byId.get(appt.handKeep)).toMatchObject({ provider_access_off: false });

    const detail = await get(w.manager, 'manager', `/appointments/${w.appts.aMine}`);
    expect(detail.body['data']).toMatchObject({ provider_access_off: true });
    expect((await get(w.manager, 'manager', `/appointments/${w.appts.bOne}`)).body['data']).toMatchObject({ provider_access_off: false });

    const cal = await get(w.manager, 'manager', '/calendar', { from: '2027-01-03T00:00:00Z', to: '2027-01-12T00:00:00Z' });
    expect(cal.status, JSON.stringify(cal.body)).toBe(200);
    const calRows = (cal.body['data'] as Json[]).filter((a) => a['id'] === w.appts.aMine || a['id'] === w.appts.bOne);
    expect(calRows.map((a) => [a['id'], a['provider_access_off']]).sort()).toEqual(
      [[w.appts.aMine, true], [w.appts.bOne, false]].sort(),
    );
  });

  it('a member\'s own read carries no provider_access_off', async () => {
    const mine = await get(memberSelf, 'member', `/appointments/${w.appts.aMine}`);
    expect(mine.status).toBe(200);
    expect(mine.body['data']).not.toHaveProperty('provider_access_off');
  });
});

describe('tours of an off receptionist', () => {
  it('a manager booking a tour for the off receptionist gets 409 PROVIDER_ACCESS_OFF', async () => {
    const res = await call(w.manager, 'manager', 'POST', '/tours', {
      giver_staff_id: recOff.staffId, starts_at: at(MON, '11:00'), guest_name: 'Gus Synthetic', guest_phone_e164: '+972500000103',
    });
    expectProblem(res, 409, 'PROVIDER_ACCESS_OFF');
  });

  it('a move of their tour to another time, or a hand-off of another tour to them, is refused; a hand-off away works', async () => {
    const same = await call(w.manager, 'manager', 'POST', `/tours/${tourToMove}/move`, {
      starts_at: at(MON, '12:00'), expected_version: 1,
    });
    expectProblem(same, 409, 'PROVIDER_ACCESS_OFF');
    const toOff = await call(w.manager, 'manager', 'POST', `/tours/${tourOnId}/move`, {
      starts_at: at(MON, '10:30'), expected_version: 1, giver_staff_id: recOff.staffId,
    });
    expectProblem(toOff, 409, 'PROVIDER_ACCESS_OFF');
    const away = await call(w.manager, 'manager', 'POST', `/tours/${tourToMove}/move`, {
      starts_at: at(MON, '10:00'), expected_version: 1, giver_staff_id: recOn.staffId,
    });
    expect(away.status, JSON.stringify(away.body)).toBe(200);
  });

  it('is left out of the tour givers, and a tour of theirs reads with provider_access_off', async () => {
    const givers = await get(w.manager, 'manager', '/tour-givers');
    const who = (givers.body['data'] as Json[]).map((g) => g['staff_id']);
    expect(who).toContain(recOn.staffId);
    expect(who).not.toContain(recOff.staffId);
    expect((await get(w.manager, 'manager', `/tours/${tourStays}`)).body['data']).toMatchObject({ provider_access_off: true });
    expect((await get(w.manager, 'manager', `/tours/${tourOnId}`)).body['data']).toMatchObject({ provider_access_off: false });
  });
});
