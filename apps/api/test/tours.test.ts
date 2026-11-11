import { createHash, createHmac, randomUUID } from 'node:crypto';
import { Temporal } from 'temporal-polyfill';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  randomPhone,
  seedBranch,
  seedRegularHours,
  seedSpecialHours,
  seedMember,
  seedStaffActor,
  seedMemberActor,
  type Actor,
  type Branch,
} from '../../../tests/integration/db/support/fixtures.js';
import { at } from './support/booking.js';
import { testApp, testEnv, tokenFor } from './support/harness.js';

// Plan "receptionist tours", Task 4: the /branches/{branch_id}/tours routes over HTTP against the real database (RLS,
// the tour triggers, the time blocks). Time is pinned through deps.now (Sunday 2027-01-03 08:00 local). January 2027 is
// standard time in Asia/Jerusalem (+02:00). Guest names and phones are synthetic and unique per tour.

const nowIso = '2027-01-03T06:00:00Z';
let clock: () => string = () => nowIso;
const { app, db } = testApp({ now: () => new Date(clock()) });

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };
type Person = Actor & { staffId: string };

const MON = '2027-01-04';
const TUE = '2027-01-05';
const WED = '2027-01-06';
const THU = '2027-01-07';
const FRI = '2027-01-08';
const SAT = '2027-01-09';

let b: Branch;
let recA: Person;
let recB: Person;
let recC: Person;
let recD: Person;
let manager: Person;
let vice: Person;
let area: Person;
let chain: Person;
let fitness: Person;
let trainer: Person;
let consultant: Person;
let dual: Person; // receptionist and consultant grants on one person
let member: Actor;

const staff = async (role: Parameters<typeof seedStaffActor>[1]): Promise<Person> =>
  (await seedStaffActor(b, role, { write: true })) as Person;

beforeAll(async () => {
  b = await seedBranch();
  await seedRegularHours(b);
  [recA, recB, recC, recD, manager, vice, area, chain, fitness, trainer, consultant, dual] = await Promise.all([
    staff('receptionist'),
    staff('receptionist'),
    staff('receptionist'),
    staff('receptionist'),
    staff('manager'),
    staff('vice_manager'),
    staff('area_manager'),
    staff('chain_admin'),
    staff('fitness_manager'),
    staff('trainer'),
    staff('consultant'),
    staff('receptionist'),
  ]);
  await owner`
    insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
    values (${b.orgId}, ${b.branchId}, ${dual.staffId}, 'consultant', true, true)`;
  member = await seedMemberActor(b);
}, 180_000);
afterEach(() => {
  clock = () => nowIso;
});
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

// ------------------------------------------------------------------------------------------------------------- http

async function call(
  actor: Actor,
  role: string,
  method: 'GET' | 'POST',
  path: string,
  body?: Record<string, unknown>,
  opts: { key?: string | null } = {},
): Promise<Res> {
  const headers: Record<string, string> = {
    authorization: `Bearer ${await tokenFor(actor)}`,
    'x-acting-role': role,
  };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (method === 'POST' && opts.key !== null) headers['idempotency-key'] = opts.key ?? randomUUID();
  const res = await app.request(`/api/v1/branches/${b.branchId}${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as Json };
}

function expectProblem(res: Res, status: number, code: string): void {
  expect({ status: res.status, code: res.body['code'] }).toEqual({ status, code });
}

// ------------------------------------------------------------------------------------------------------ factories

let fresh = 0;
/** A never-reused 10-minute start on Monday to Wednesday between 06:00 and 21:00. */
function freshStart(): string {
  const n = fresh++;
  const day = [MON, TUE, WED][Math.floor(n / 90)]!;
  const minutes = 6 * 60 + (n % 90) * 10;
  return at(day, `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`);
}
let late = 0;
/** A never-reused start on Thursday evening, after any clock a test sets. */
function lateStart(): string {
  const minutes = 18 * 60 + (late++ % 30) * 10;
  return at(THU, `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`);
}

let guests = 0;
type Guest = { guest_name: string; guest_phone_e164: string };
function newGuest(): Guest {
  return { guest_name: `Gwen Synthetic ${guests++}x${randomUUID().slice(0, 6)}`, guest_phone_e164: randomPhone() };
}

const book = (
  actor: Actor,
  role: string,
  giver: Person | undefined,
  startsAt: string,
  extra: Record<string, unknown> = {},
  opts: { key?: string | null } = {},
): Promise<Res> =>
  call(
    actor,
    role,
    'POST',
    '/tours',
    { ...(giver === undefined ? {} : { giver_staff_id: giver.staffId }), starts_at: startsAt, ...newGuest(), ...extra },
    opts,
  );

async function bookedTour(giver: Person = recA, startsAt: string = freshStart()): Promise<Json> {
  const r = await book(giver, 'receptionist', undefined, startsAt);
  expect(r.status).toBe(201);
  return r.body['data'] as Json;
}

const instant = (iso: string): string => new Date(iso).toISOString().replace('.000Z', 'Z');

// --------------------------------------------------------------------------------------------------- booking

describe('POST /tours', () => {
  it('a receptionist books for themselves; giver_staff_id defaults to the acting staff member', async () => {
    const start = freshStart();
    const guest = newGuest();
    const r = await call(recA, 'receptionist', 'POST', '/tours', { starts_at: start, ...guest });
    expect(r.status).toBe(201);
    const t = r.body['data'] as Json;
    expect(t).toMatchObject({
      branch_id: b.branchId,
      giver_staff_id: recA.staffId,
      starts_at: instant(start),
      ends_at: instant(new Date(Date.parse(start) + 10 * 60_000).toISOString()),
      status: 'confirmed',
      guest: { name: guest.guest_name, phone_e164: guest.guest_phone_e164 },
      guest_erased: false,
      attended: null,
      joined: false,
      joined_source: null,
      cancel_reason: null,
      cancel_note: null,
      version: 1,
      colour: { key: 'violet' },
    });
    expect(t['giver_name']).toEqual(expect.any(String));
    expect(t['created_by_name']).toEqual(expect.any(String));
    expect(t['allowed_actions']).toEqual(['move', 'cancel', 'edit_guest', 'prepared_whatsapp']);
    expect(JSON.stringify(r.body)).not.toContain(b.orgId);
    const [row] = await owner`
      select created_by_staff_id::text as s, created_by_role as r, version::int as v from app.tours where id = ${t['id']}`;
    expect(row).toMatchObject({ s: recA.staffId, r: 'receptionist', v: 1 });
  });

  it.each([
    ['manager', () => manager],
    ['vice_manager', () => vice],
    ['area_manager', () => area],
    ['chain_admin', () => chain],
  ] as const)('a %s books for any receptionist of the branch', async (role, who) => {
    const r = await book(who(), role, recB, freshStart());
    expect(r.status).toBe(201);
    expect(r.body['data']).toMatchObject({ giver_staff_id: recB.staffId, colour: { key: 'violet' } });
    expect(r.body['data']['allowed_actions']).toEqual(['move', 'cancel', 'edit_guest', 'prepared_whatsapp']);
    const [row] = await owner`select created_by_staff_id::text as s, created_by_role as r from app.tours where id = ${r.body['data']['id']}`;
    expect(row).toMatchObject({ s: who().staffId, r: role });
  });

  it('writes one tour.created outbox row, one audit row, and the result reference holds only the tour id', async () => {
    const t = await bookedTour();
    const events = await owner`
      select aggregate_kind, event_kind, aggregate_version::int as v, dedup_key, payload
        from app.outbox_events where aggregate_id = ${t['id']}`;
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      aggregate_kind: 'tour',
      event_kind: 'tour.created',
      v: 1,
      dedup_key: `tour:${t['id']}:1`,
      payload: { tour_id: t['id'], giver_staff_id: recA.staffId, actor_staff_id: recA.staffId, starts_at: t['starts_at'] },
    });
    const audit = await owner`select action, subject_kind from app.audit_log where subject_id = ${t['id']}`;
    expect(audit).toEqual([{ action: 'tour_created', subject_kind: 'tour' }]);
    const ops = await owner`
      select result_reference from app.api_operations where operation_kind = 'tour.create' and result_reference->>'tour_id' = ${t['id']}`;
    expect(ops[0]!['result_reference']).toEqual({ tour_id: t['id'] });
  });

  it('refuses a receptionist booking for another receptionist, the fitness manager, a trainer, a consultant and a member', async () => {
    const start = freshStart();
    expectProblem(await book(recA, 'receptionist', recB, start), 403, 'FORBIDDEN');
    expectProblem(await book(fitness, 'fitness_manager', recA, start), 403, 'FORBIDDEN');
    expectProblem(await book(trainer, 'trainer', recA, start), 403, 'FORBIDDEN');
    expectProblem(await book(consultant, 'consultant', recA, start), 403, 'FORBIDDEN');
    expectProblem(await book(member, 'member', recA, start), 403, 'FORBIDDEN');
    const rows = await owner`select 1 from app.tours where starts_at = ${start}::timestamptz and branch_id = ${b.branchId}`;
    expect(rows).toHaveLength(0);
  });

  it('TOUR_GIVER_INVALID for a trainer, an unknown id and a manager who has no receptionist grant', async () => {
    const start = freshStart();
    expectProblem(await book(manager, 'manager', trainer, start), 422, 'TOUR_GIVER_INVALID');
    expectProblem(await call(manager, 'manager', 'POST', '/tours', { giver_staff_id: randomUUID(), starts_at: start, ...newGuest() }), 422, 'TOUR_GIVER_INVALID');
    expectProblem(await book(manager, 'manager', manager, start), 422, 'TOUR_GIVER_INVALID');
  });

  it('validates the guest, the 5-minute mark, the past and the branch hours', async () => {
    const start = freshStart();
    const bad = async (extra: Record<string, unknown>): Promise<void> =>
      expectProblem(await book(recA, 'receptionist', undefined, start, extra), 400, 'INVALID_REQUEST');
    await bad({ guest_name: '   ' });
    await bad({ guest_name: 'x'.repeat(81) });
    await bad({ guest_phone_e164: '050-1234567' });
    await bad({ unknown_field: 1 });
    expectProblem(await call(recA, 'receptionist', 'POST', '/tours', { starts_at: start }), 400, 'INVALID_REQUEST');
    // off a 5-minute mark
    expectProblem(await book(recA, 'receptionist', undefined, at(MON, '12:03')), 400, 'INVALID_REQUEST');
    // before the current mark
    clock = () => at(FRI, '10:07');
    expectProblem(await book(recB, 'receptionist', undefined, at(FRI, '10:00')), 409, 'APPOINTMENT_IN_PAST');
    // a walk-in: "now" is 10:07, the start is the mark at or before it
    const walkIn = await book(recB, 'receptionist', undefined, at(FRI, '10:05'));
    expect(walkIn.status).toBe(201);
    expect(walkIn.body['data']['starts_at']).toBe(instant(at(FRI, '10:05')));
    // Friday closes at 17:00: 16:55 does not fit, 16:50 does
    expectProblem(await book(recB, 'receptionist', undefined, at(FRI, '16:55')), 422, 'OUTSIDE_BRANCH_HOURS');
    expect((await book(recB, 'receptionist', undefined, at(FRI, '16:50'))).status).toBe(201);
  });

  it('a second tour at the same time for the giver is SLOT_UNAVAILABLE with the next free start', async () => {
    const start = freshStart();
    await bookedTour(recA, start);
    const r = await book(manager, 'manager', recA, start);
    expectProblem(r, 409, 'SLOT_UNAVAILABLE');
    expect(r.body['details']).toEqual({ next_free_starts_at: instant(new Date(Date.parse(start) + 10 * 60_000).toISOString()) });
  });

  it('a tour that overlaps the giver\'s tour by five minutes is refused too', async () => {
    const start = freshStart();
    await bookedTour(dual, start);
    const r = await book(manager, 'manager', dual, new Date(Date.parse(start) + 5 * 60_000).toISOString());
    expectProblem(r, 409, 'SLOT_UNAVAILABLE');
  });

  it('two managers book the same receptionist at overlapping times at once: one wins, the loser learns the next free start, a replay returns the winner', async () => {
    const t0 = at(FRI, '09:00');
    const t5 = at(FRI, '09:05');
    const keyA = randomUUID();
    const keyB = randomUUID();
    const bodyA = { giver_staff_id: recC.staffId, starts_at: t0, ...newGuest() };
    const bodyB = { giver_staff_id: recC.staffId, starts_at: t5, ...newGuest() };
    const [ra, rb] = await Promise.all([
      call(manager, 'manager', 'POST', '/tours', bodyA, { key: keyA }),
      call(vice, 'vice_manager', 'POST', '/tours', bodyB, { key: keyB }),
    ]);
    const statuses = [ra.status, rb.status].sort();
    expect(statuses).toEqual([201, 409]);
    const aWon = ra.status === 201;
    const winner = aWon ? ra : rb;
    const loser = aWon ? rb : ra;
    expectProblem(loser, 409, 'SLOT_UNAVAILABLE');
    // winner 09:00-09:10 and loser from 09:05: first free 09:10; winner 09:05-09:15 and loser from 09:00: first free 09:15
    expect(loser.body['details']).toEqual({ next_free_starts_at: instant(aWon ? at(FRI, '09:10') : at(FRI, '09:15')) });
    const rows = await owner`select id::text as id from app.tours where giver_staff_id = ${recC.staffId} and status = 'confirmed'`;
    expect(rows).toHaveLength(1);
    // the winner's request again with its own key returns the same tour
    const replay = await call(aWon ? manager : vice, aWon ? 'manager' : 'vice_manager', 'POST', '/tours', aWon ? bodyA : bodyB, {
      key: aWon ? keyA : keyB,
    });
    expect(replay.status).toBe(201);
    expect(replay.body['data']['id']).toBe(winner.body['data']['id']);
    expect(rows[0]!['id']).toBe(winner.body['data']['id']);
  });
});

// ------------------------------------------------------------------------------------------------------- reading

describe('GET /tours', () => {
  it('lists the confirmed tours of the branch in time order, pages with limit=2, and filters by giver', async () => {
    const times = [at(SAT, '08:00'), at(SAT, '08:10'), at(SAT, '08:20')];
    const ids: string[] = [];
    for (const t of times) ids.push(((await book(manager, 'manager', recD, t)).body['data'] as Json)['id']);
    const cancelled = ((await book(manager, 'manager', recD, at(SAT, '08:30'))).body['data'] as Json)['id'] as string;
    expect(
      (await call(manager, 'manager', 'POST', `/tours/${cancelled}/cancel`, { expected_version: 1, reason: 'guest_cancelled' })).status,
    ).toBe(200);

    const range = `from=${encodeURIComponent(at(SAT, '00:00'))}&to=${encodeURIComponent(at(SAT, '23:00'))}`;
    const first = await call(recA, 'receptionist', 'GET', `/tours?${range}&limit=2`);
    expect(first.status).toBe(200);
    expect(first.body['data'].map((t: Json) => t['id'])).toEqual(ids.slice(0, 2));
    expect(first.body['page']).toMatchObject({ has_more: true });
    expect(first.body['page']['next_cursor']).toEqual(expect.any(String));
    expect(first.body['page']['as_of']).toEqual(expect.any(String));
    const second = await call(recA, 'receptionist', 'GET', `/tours?${range}&limit=2&cursor=${first.body['page']['next_cursor']}`);
    expect(second.body['data'].map((t: Json) => t['id'])).toEqual([ids[2]]);
    expect(second.body['page']).toMatchObject({ has_more: false, next_cursor: null });

    const other = await call(manager, 'manager', 'GET', `/tours?${range}&giver_staff_id=${recA.staffId}`);
    expect(other.body['data']).toEqual([]);
    const mine = await call(manager, 'manager', 'GET', `/tours?${range}&giver_staff_id=${recD.staffId}`);
    expect(mine.body['data']).toHaveLength(3);
  });

  it('refuses a range that is reversed, over 31 days, or missing', async () => {
    const q = (from: string, to: string) => `/tours?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
    expectProblem(await call(manager, 'manager', 'GET', q(at(SAT, '10:00'), at(SAT, '09:00'))), 400, 'TIME_RANGE_INVALID');
    expectProblem(await call(manager, 'manager', 'GET', q(at(SAT, '10:00'), at('2027-03-09', '10:00'))), 400, 'TIME_RANGE_INVALID');
    expectProblem(await call(manager, 'manager', 'GET', '/tours'), 400, 'INVALID_REQUEST');
  });

  it('every role with tours.read lists them; trainers, consultants and members get FORBIDDEN', async () => {
    const t = await bookedTour();
    const q = `/tours?from=${encodeURIComponent(t['starts_at'])}&to=${encodeURIComponent(instant(new Date(Date.parse(t['ends_at']) + 60_000).toISOString()))}`;
    for (const [who, role] of [
      [recB, 'receptionist'],
      [manager, 'manager'],
      [vice, 'vice_manager'],
      [fitness, 'fitness_manager'],
      [area, 'area_manager'],
      [chain, 'chain_admin'],
    ] as const) {
      const r = await call(who, role, 'GET', q);
      expect(r.status, role).toBe(200);
      expect(r.body['data'].map((x: Json) => x['id'])).toEqual([t['id']]);
    }
    // the fitness manager only sees: no actions beyond the prepared WhatsApp
    const seen = await call(fitness, 'fitness_manager', 'GET', `/tours/${t['id']}`);
    expect(seen.body['data']['allowed_actions']).toEqual(['prepared_whatsapp']);
    expect((await call(recB, 'receptionist', 'GET', `/tours/${t['id']}`)).body['data']['allowed_actions']).toEqual(['prepared_whatsapp']);
    for (const [who, role] of [
      [trainer, 'trainer'],
      [consultant, 'consultant'],
      [member, 'member'],
    ] as const) {
      expectProblem(await call(who, role, 'GET', q), 403, 'FORBIDDEN');
      expectProblem(await call(who, role, 'GET', `/tours/${t['id']}`), 403, 'FORBIDDEN');
    }
  });

  it('visibility follows the acting role: one person with receptionist and consultant grants', async () => {
    const t = await bookedTour(recA);
    const q = `/tours?from=${encodeURIComponent(t['starts_at'])}&to=${encodeURIComponent(instant(new Date(Date.parse(t['ends_at']) + 60_000).toISOString()))}`;
    expectProblem(await call(dual, 'consultant', 'GET', q), 403, 'FORBIDDEN');
    const asReceptionist = await call(dual, 'receptionist', 'GET', q);
    expect(asReceptionist.status).toBe(200);
    expect(asReceptionist.body['data'].map((x: Json) => x['id'])).toEqual([t['id']]);
    expectProblem(await book(dual, 'consultant', dual, freshStart()), 403, 'FORBIDDEN');
  });

  it('GET one returns a cancelled tour with its reason; an unknown or malformed id is NOT_FOUND', async () => {
    const t = await bookedTour();
    await call(recA, 'receptionist', 'POST', `/tours/${t['id']}/cancel`, { expected_version: 1, reason: 'other', note: '  Called back later  ' });
    const r = await call(recB, 'receptionist', 'GET', `/tours/${t['id']}`);
    expect(r.status).toBe(200);
    expect(r.body['data']).toMatchObject({ status: 'cancelled', cancel_reason: 'other', cancel_note: 'Called back later', allowed_actions: [], version: 2 });
    expectProblem(await call(recB, 'receptionist', 'GET', `/tours/${randomUUID()}`), 404, 'NOT_FOUND');
    expectProblem(await call(recB, 'receptionist', 'GET', '/tours/not-a-uuid'), 404, 'NOT_FOUND');
  });

  it('a tour whose branch hours shrank after booking reads outside_branch_hours', async () => {
    const day = WED;
    const t = await bookedTour(recA, at(day, '12:00'));
    const ok = await call(recA, 'receptionist', 'GET', `/tours/${t['id']}`);
    expect(ok.body['data']['outside_branch_hours']).toBe(false);
    await seedSpecialHours(b, { date: day, closed: true, windows: [] });
    try {
      const flagged = await call(manager, 'manager', 'GET', `/tours/${t['id']}`);
      expect(flagged.body['data']['outside_branch_hours']).toBe(true);
      const listed = await call(recA, 'receptionist', 'GET', `/tours?from=${encodeURIComponent(at(day, '11:59'))}&to=${encodeURIComponent(at(day, '12:11'))}`);
      expect(listed.body['data'][0]['outside_branch_hours']).toBe(true);
    } finally {
      await owner`delete from app.branch_special_hours where branch_id = ${b.branchId} and local_date = ${day}`;
    }
  });

  it('a tour that ended 91 days ago and was never swept reads without the guest; 89 days ago it keeps it', async () => {
    const mk = async (startsAt: string, over: Record<string, unknown> = {}): Promise<string> => {
      const id = randomUUID();
      const row = {
        id,
        organization_id: b.orgId,
        branch_id: b.branchId,
        giver_staff_id: recA.staffId,
        starts_at: startsAt,
        ends_at: new Date(Date.parse(startsAt) + 600_000).toISOString(),
        guest_name: 'Old Synthetic Guest',
        guest_phone_e164: randomPhone(),
        created_by_account_id: recA.accountId,
        created_by_staff_id: recA.staffId,
        created_by_role: 'receptionist',
        ...over,
      };
      await owner`insert into app.tours ${owner(row)}`;
      return id;
    };
    const old = await mk('2026-10-04T10:00:00Z', {
      status: 'cancelled',
      cancelled_at: '2026-10-01T10:00:00Z',
      cancelled_by_staff_id: recA.staffId,
      cancel_reason: 'other',
      cancel_note: 'old note',
    });
    const recent = await mk('2026-10-06T10:00:00Z', { attended: true });
    const o = await call(manager, 'manager', 'GET', `/tours/${old}`);
    expect(o.body['data']).toMatchObject({ guest: null, guest_erased: true, cancel_reason: 'other', cancel_note: null });
    const r = await call(manager, 'manager', 'GET', `/tours/${recent}`);
    expect(r.body['data']).toMatchObject({ guest_erased: false, attended: true });
    expect(r.body['data']['guest']).toEqual({ name: 'Old Synthetic Guest', phone_e164: expect.any(String) });
    expect(r.body['data']['allowed_actions']).toEqual(['move', 'cancel', 'edit_guest', 'mark', 'prepared_whatsapp']);
    // an erased tour keeps its marks and loses edit_guest and the prepared WhatsApp
    expect(o.body['data']['allowed_actions']).toEqual([]);
    const done = await mk('2026-10-04T11:00:00Z', { attended: false, joined: true, joined_source: 'auto', joined_at: '2026-10-05T09:00:00Z' });
    const d = await call(manager, 'manager', 'GET', `/tours/${done}`);
    expect(d.body['data']).toMatchObject({ guest: null, guest_erased: true, attended: false, joined: true, joined_source: 'auto' });
    expect(d.body['data']['allowed_actions']).toEqual(['move', 'cancel', 'mark']);
    expectProblem(await call(manager, 'manager', 'GET', `/tours/${done}/prepared-whatsapp`), 422, 'CONTACT_UNAVAILABLE');
    expectProblem(
      await call(manager, 'manager', 'POST', `/tours/${done}/guest`, { guest_name: 'New', guest_phone_e164: randomPhone(), expected_version: 1 }),
      422,
      'CONTACT_UNAVAILABLE',
    );
    // marks still work after the erase
    const mark = await call(manager, 'manager', 'POST', `/tours/${done}/marks`, { attended: true, expected_version: 1 });
    expect(mark.status).toBe(200);
    expect(mark.body['data']).toMatchObject({ attended: true, guest: null });
  });
});

// -------------------------------------------------------------------------------------------------------- move

describe('POST /tours/{id}/move', () => {
  it('a receptionist moves their own tour; the version and the outbox follow, and nobody is told of one\'s own change', async () => {
    const t = await bookedTour();
    const to = freshStart();
    const r = await call(recA, 'receptionist', 'POST', `/tours/${t['id']}/move`, { starts_at: to, expected_version: 1 });
    expect(r.status).toBe(200);
    expect(r.body['data']).toMatchObject({ id: t['id'], starts_at: instant(to), version: 2, giver_staff_id: recA.staffId });
    const ev = await owner`select event_kind, dedup_key, payload from app.outbox_events where aggregate_id = ${t['id']} order by aggregate_version`;
    expect(ev.map((e) => e['event_kind'])).toEqual(['tour.created', 'tour.moved']);
    expect(ev[1]).toMatchObject({
      dedup_key: `tour:${t['id']}:2`,
      payload: { tour_id: t['id'], giver_staff_id: recA.staffId, actor_staff_id: recA.staffId, starts_at: instant(to), from: t['starts_at'], to: instant(to) },
    });
    expect(ev[1]!['payload']).not.toHaveProperty('previous_giver_staff_id');
    const audit = await owner`select action from app.audit_log where subject_id = ${t['id']} order by created_at, id`;
    expect(audit.map((a) => a['action'])).toEqual(['tour_created', 'tour_moved']);
  });

  it('a receptionist cannot move another receptionist\'s tour or change the giver', async () => {
    const t = await bookedTour(recA);
    expectProblem(await call(recB, 'receptionist', 'POST', `/tours/${t['id']}/move`, { starts_at: freshStart(), expected_version: 1 }), 403, 'FORBIDDEN');
    expectProblem(
      await call(recA, 'receptionist', 'POST', `/tours/${t['id']}/move`, { starts_at: freshStart(), giver_staff_id: recB.staffId, expected_version: 1 }),
      403,
      'FORBIDDEN',
    );
  });

  it('a manager changes the giver; the outbox payload names the previous giver', async () => {
    const t = await bookedTour(recA);
    const r = await call(manager, 'manager', 'POST', `/tours/${t['id']}/move`, { starts_at: t['starts_at'], giver_staff_id: recB.staffId, expected_version: 1 });
    expect(r.status).toBe(200);
    expect(r.body['data']).toMatchObject({ giver_staff_id: recB.staffId, version: 2 });
    const [ev] = await owner`select payload from app.outbox_events where aggregate_id = ${t['id']} and event_kind = 'tour.moved'`;
    expect(ev!['payload']).toMatchObject({ giver_staff_id: recB.staffId, previous_giver_staff_id: recA.staffId, actor_staff_id: manager.staffId });
    // and to someone who is not a receptionist
    expectProblem(
      await call(manager, 'manager', 'POST', `/tours/${t['id']}/move`, { starts_at: t['starts_at'], giver_staff_id: trainer.staffId, expected_version: 2 }),
      422,
      'TOUR_GIVER_INVALID',
    );
  });

  it('stale expected_version is VERSION_CONFLICT with the current version; the move onto a busy time is SLOT_UNAVAILABLE with the next free start', async () => {
    const t = await bookedTour();
    const stale = await call(recA, 'receptionist', 'POST', `/tours/${t['id']}/move`, { starts_at: freshStart(), expected_version: 7 });
    expectProblem(stale, 409, 'VERSION_CONFLICT');
    expect(stale.body['current_version']).toBe(1);
    const busyStart = freshStart();
    await bookedTour(recA, busyStart);
    const r = await call(recA, 'receptionist', 'POST', `/tours/${t['id']}/move`, { starts_at: busyStart, expected_version: 1 });
    expectProblem(r, 409, 'SLOT_UNAVAILABLE');
    expect(r.body['details']).toEqual({ next_free_starts_at: instant(new Date(Date.parse(busyStart) + 600_000).toISOString()) });
    // the original booking survives
    expect((await call(recA, 'receptionist', 'GET', `/tours/${t['id']}`)).body['data']['starts_at']).toBe(t['starts_at']);
  });

  it('the next free start after a refused move does not count its own time as busy', async () => {
    const giver = recD;
    const b0 = await book(manager, 'manager', giver, at(WED, '22:00'));
    expect(b0.status, JSON.stringify(b0.body)).toBe(201);
    const a = await book(manager, 'manager', giver, at(WED, '22:15'));
    expect(a.status).toBe(201);
    const r = await call(manager, 'manager', 'POST', `/tours/${a.body['data']['id']}/move`, { starts_at: at(WED, '22:05'), expected_version: 1 });
    expectProblem(r, 409, 'SLOT_UNAVAILABLE');
    expect(r.body['details']).toEqual({ next_free_starts_at: instant(at(WED, '22:10')) });
  });

  it('the next free start after a refused move is never the tour\'s own current start (a move there changes nothing)', async () => {
    const giver = recD;
    const x = await book(manager, 'manager', giver, at(WED, '21:00'));
    expect(x.status, JSON.stringify(x.body)).toBe(201);
    const a = await book(manager, 'manager', giver, at(WED, '21:10'));
    expect(a.status).toBe(201);
    const r = await call(manager, 'manager', 'POST', `/tours/${a.body['data']['id']}/move`, { starts_at: at(WED, '21:05'), expected_version: 1 });
    expectProblem(r, 409, 'SLOT_UNAVAILABLE');
    expect(r.body['details']).toEqual({ next_free_starts_at: instant(at(WED, '21:15')) });
  });

  it('after the start only a tours.manage holder moves: APPOINTMENT_IN_PAST for the receptionist, 200 and an audit row for a manager', async () => {
    const t = await bookedTour();
    clock = () => new Date(Date.parse(t['starts_at']) + 60_000).toISOString();
    expectProblem(await call(recA, 'receptionist', 'POST', `/tours/${t['id']}/move`, { starts_at: lateStart(), expected_version: 1 }), 409, 'APPOINTMENT_IN_PAST');
    const to = lateStart();
    const r = await call(manager, 'manager', 'POST', `/tours/${t['id']}/move`, { starts_at: to, expected_version: 1 });
    expect(r.status).toBe(200);
    expect(r.body['data']['starts_at']).toBe(instant(to));
    const audit = await owner`select action, actor_staff_id::text as a from app.audit_log where subject_id = ${t['id']} order by created_at, id`;
    expect(audit.at(-1)).toEqual({ action: 'tour_moved', a: manager.staffId });
  });

  it('a cancelled tour cannot be moved', async () => {
    const t = await bookedTour();
    await call(recA, 'receptionist', 'POST', `/tours/${t['id']}/cancel`, { expected_version: 1, reason: 'guest_no_answer' });
    expectProblem(await call(recA, 'receptionist', 'POST', `/tours/${t['id']}/move`, { starts_at: freshStart(), expected_version: 2 }), 409, 'APPOINTMENT_CANCELLED');
  });
});

// ------------------------------------------------------------------------------------------------------ cancel

describe('POST /tours/{id}/cancel', () => {
  it('cancels with "other" and a note, and with "guest_no_answer" and no note; a manager cancels any tour', async () => {
    const a = await bookedTour();
    const r = await call(recA, 'receptionist', 'POST', `/tours/${a['id']}/cancel`, { expected_version: 1, reason: 'other', note: 'Moved abroad' });
    expect(r.status).toBe(200);
    expect(r.body['data']).toMatchObject({ status: 'cancelled', cancel_reason: 'other', cancel_note: 'Moved abroad', version: 2, allowed_actions: [] });
    const [row] = await owner`select cancelled_by_staff_id::text as c from app.tours where id = ${a['id']}`;
    expect(row!['c']).toBe(recA.staffId);
    const ev = await owner`select event_kind, payload from app.outbox_events where aggregate_id = ${a['id']} order by aggregate_version`;
    expect(ev.map((e) => e['event_kind'])).toEqual(['tour.created', 'tour.cancelled']);
    expect(ev[1]!['payload']).toMatchObject({ tour_id: a['id'], giver_staff_id: recA.staffId, actor_staff_id: recA.staffId, starts_at: a['starts_at'] });

    const c = await bookedTour();
    const m = await call(manager, 'manager', 'POST', `/tours/${c['id']}/cancel`, { expected_version: 1, reason: 'guest_no_answer' });
    expect(m.status).toBe(200);
    expect(m.body['data']).toMatchObject({ status: 'cancelled', cancel_reason: 'guest_no_answer', cancel_note: null });
    const audit = await owner`select action from app.audit_log where subject_id = ${c['id']} order by created_at, id`;
    expect(audit.map((x) => x['action'])).toEqual(['tour_created', 'tour_cancelled']);
  });

  it('refuses a note without "other", an unknown reason, a missing reason and a blank or oversized note', async () => {
    const t = await bookedTour();
    const path = `/tours/${t['id']}/cancel`;
    expectProblem(await call(recA, 'receptionist', 'POST', path, { expected_version: 1, reason: 'guest_cancelled', note: 'why' }), 400, 'INVALID_REQUEST');
    expectProblem(await call(recA, 'receptionist', 'POST', path, { expected_version: 1, reason: 'bored' }), 400, 'INVALID_REQUEST');
    expectProblem(await call(recA, 'receptionist', 'POST', path, { expected_version: 1 }), 400, 'INVALID_REQUEST');
    expectProblem(await call(recA, 'receptionist', 'POST', path, { expected_version: 1, reason: 'other', note: '   ' }), 400, 'INVALID_REQUEST');
    expectProblem(await call(recA, 'receptionist', 'POST', path, { expected_version: 1, reason: 'other', note: 'x'.repeat(501) }), 400, 'INVALID_REQUEST');
    expect((await call(recA, 'receptionist', 'GET', `/tours/${t['id']}`)).body['data']['status']).toBe('confirmed');
  });

  it('a receptionist cannot cancel another\'s tour or any tour after its start; a cancel frees the time; a second cancel is APPOINTMENT_CANCELLED', async () => {
    const start = freshStart();
    const t = await bookedTour(recA, start);
    expectProblem(await call(recB, 'receptionist', 'POST', `/tours/${t['id']}/cancel`, { expected_version: 1, reason: 'guest_cancelled' }), 403, 'FORBIDDEN');
    clock = () => new Date(Date.parse(start) + 60_000).toISOString();
    expectProblem(await call(recA, 'receptionist', 'POST', `/tours/${t['id']}/cancel`, { expected_version: 1, reason: 'guest_cancelled' }), 409, 'APPOINTMENT_IN_PAST');
    const done = await call(manager, 'manager', 'POST', `/tours/${t['id']}/cancel`, { expected_version: 1, reason: 'guest_cancelled' });
    expect(done.status).toBe(200);
    expectProblem(await call(manager, 'manager', 'POST', `/tours/${t['id']}/cancel`, { expected_version: 2, reason: 'guest_cancelled' }), 409, 'APPOINTMENT_CANCELLED');
    clock = () => nowIso;
    expect((await book(recA, 'receptionist', undefined, start)).status).toBe(201);
  });

  it('a stale expected_version is VERSION_CONFLICT', async () => {
    const t = await bookedTour();
    expectProblem(await call(recA, 'receptionist', 'POST', `/tours/${t['id']}/cancel`, { expected_version: 3, reason: 'guest_cancelled' }), 409, 'VERSION_CONFLICT');
  });
});

// ------------------------------------------------------------------------------------------- guest and marks

describe('POST /tours/{id}/guest', () => {
  it('the giver corrects the guest after the start: 200, audited, no outbox row, no notice', async () => {
    const t = await bookedTour();
    clock = () => new Date(Date.parse(t['starts_at']) + 3_600_000).toISOString();
    const guest = newGuest();
    const r = await call(recA, 'receptionist', 'POST', `/tours/${t['id']}/guest`, { ...guest, expected_version: 1 });
    expect(r.status).toBe(200);
    expect(r.body['data']).toMatchObject({ guest: { name: guest.guest_name, phone_e164: guest.guest_phone_e164 }, version: 2 });
    const ev = await owner`select event_kind from app.outbox_events where aggregate_id = ${t['id']}`;
    expect(ev.map((e) => e['event_kind'])).toEqual(['tour.created']);
    const audit = await owner`select action, before_redacted, after_redacted from app.audit_log where subject_id = ${t['id']} order by created_at, id`;
    expect(audit.map((a) => a['action'])).toEqual(['tour_created', 'tour_guest_corrected']);
    expect(JSON.stringify(audit)).not.toContain(guest.guest_name);
    expect(JSON.stringify(audit)).not.toContain(guest.guest_phone_e164);
  });

  it('a correction to an active member phone marks the started tour joined and returns the final version', async () => {
    // the database decides "started" with its own clock, so the tour is inserted in real time: yesterday 12:00 local,
    // inside the branch hours on every weekday, whatever the hour of the run (three hours back failed before 09:00)
    const startsAt = new Date(
      Temporal.Now.plainDateISO('Asia/Jerusalem')
        .subtract({ days: 1 })
        .toZonedDateTime({ timeZone: 'Asia/Jerusalem', plainTime: '12:00' }).epochMilliseconds,
    );
    const [t] = await owner`
      insert into app.tours (organization_id, branch_id, giver_staff_id, starts_at, ends_at, guest_name, guest_phone_e164,
                             created_by_account_id, created_by_staff_id, created_by_role)
      values (${b.orgId}, ${b.branchId}, ${recA.staffId}, ${startsAt.toISOString()}, ${new Date(+startsAt + 600_000).toISOString()},
              'Old Synthetic Guest', ${randomPhone()}, ${recA.accountId}, ${recA.staffId}, 'receptionist')
      returning id`;
    clock = () => new Date().toISOString();
    const phone = randomPhone();
    await seedMember(b, { phone });
    const r = await call(recA, 'receptionist', 'POST', `/tours/${t!['id']}/guest`, { ...newGuest(), guest_phone_e164: phone, expected_version: 1 });
    expect(r.status).toBe(200);
    expect(r.body['data']).toMatchObject({ joined: true, joined_source: 'auto', version: 3 });
    const m = await call(recA, 'receptionist', 'POST', `/tours/${t!['id']}/marks`, { attended: true, expected_version: r.body['data']['version'] });
    expect(m.status).toBe(200);
  });

  it('another receptionist may not; a manager may; a bad phone or stale version is refused', async () => {
    const t = await bookedTour();
    const guest = newGuest();
    expectProblem(await call(recB, 'receptionist', 'POST', `/tours/${t['id']}/guest`, { ...guest, expected_version: 1 }), 403, 'FORBIDDEN');
    expectProblem(await call(fitness, 'fitness_manager', 'POST', `/tours/${t['id']}/guest`, { ...guest, expected_version: 1 }), 403, 'FORBIDDEN');
    expectProblem(await call(manager, 'manager', 'POST', `/tours/${t['id']}/guest`, { ...guest, guest_phone_e164: '0501234567', expected_version: 1 }), 400, 'INVALID_REQUEST');
    expectProblem(await call(manager, 'manager', 'POST', `/tours/${t['id']}/guest`, { ...guest, expected_version: 4 }), 409, 'VERSION_CONFLICT');
    const ok = await call(manager, 'manager', 'POST', `/tours/${t['id']}/guest`, { ...guest, expected_version: 1 });
    expect(ok.status).toBe(200);
    expect(ok.body['data']['guest']).toEqual({ name: guest.guest_name, phone_e164: guest.guest_phone_e164 });
  });
});

describe('POST /tours/{id}/marks', () => {
  it('before the start TOUR_NOT_STARTED; after it the giver marks came and joined (source staff)', async () => {
    const t = await bookedTour();
    expectProblem(await call(recA, 'receptionist', 'POST', `/tours/${t['id']}/marks`, { attended: true, expected_version: 1 }), 409, 'TOUR_NOT_STARTED');
    clock = () => new Date(Date.parse(t['starts_at']) + 60_000).toISOString();
    const a = await call(recA, 'receptionist', 'POST', `/tours/${t['id']}/marks`, { attended: true, expected_version: 1 });
    expect(a.status).toBe(200);
    expect(a.body['data']).toMatchObject({ attended: true, joined: false, joined_source: null, version: 2 });
    expect(a.body['data']['allowed_actions']).toEqual(['edit_guest', 'mark', 'prepared_whatsapp']);
    const j = await call(recA, 'receptionist', 'POST', `/tours/${t['id']}/marks`, { joined: true, expected_version: 2 });
    expect(j.body['data']).toMatchObject({ attended: true, joined: true, joined_source: 'staff', version: 3 });
    const [row] = await owner`select joined_at is not null as at from app.tours where id = ${t['id']}`;
    expect(row!['at']).toBe(true);
    // unmark both
    const u = await call(recA, 'receptionist', 'POST', `/tours/${t['id']}/marks`, { attended: null, joined: false, expected_version: 3 });
    expect(u.body['data']).toMatchObject({ attended: null, joined: false, joined_source: null });
    const audit = await owner`select action from app.audit_log where subject_id = ${t['id']} order by created_at, id`;
    expect(audit.map((x) => x['action'])).toEqual(['tour_created', 'tour_marked', 'tour_marked', 'tour_marked']);
    const ev = await owner`select event_kind from app.outbox_events where aggregate_id = ${t['id']}`;
    expect(ev).toHaveLength(1);
  });

  it('a manager marks any tour; another receptionist, the fitness manager and an empty body are refused', async () => {
    const t = await bookedTour();
    clock = () => new Date(Date.parse(t['starts_at']) + 60_000).toISOString();
    expectProblem(await call(recB, 'receptionist', 'POST', `/tours/${t['id']}/marks`, { attended: false, expected_version: 1 }), 403, 'FORBIDDEN');
    expectProblem(await call(fitness, 'fitness_manager', 'POST', `/tours/${t['id']}/marks`, { attended: false, expected_version: 1 }), 403, 'FORBIDDEN');
    expectProblem(await call(manager, 'manager', 'POST', `/tours/${t['id']}/marks`, { expected_version: 1 }), 400, 'INVALID_REQUEST');
    const m = await call(manager, 'manager', 'POST', `/tours/${t['id']}/marks`, { attended: false, expected_version: 1 });
    expect(m.status).toBe(200);
    expect(m.body['data']).toMatchObject({ attended: false, status: 'confirmed' });
  });
});

// --------------------------------------------------------------------------------------------- WhatsApp

describe('GET /tours/{id}/prepared-whatsapp', () => {
  it('names the local date, time and branch in Hebrew by default and in English on request; nothing is sent', async () => {
    const start = at(MON, '19:40');
    const guest = newGuest();
    const t = ((await call(manager, 'manager', 'POST', '/tours', { giver_staff_id: recD.staffId, starts_at: start, ...guest })).body['data']) as Json;
    const he = await call(recD, 'receptionist', 'GET', `/tours/${t['id']}/prepared-whatsapp`);
    expect(he.status).toBe(200);
    expect(he.body['data']['delivery_status']).toBe('not_tracked');
    expect(he.body['data']['prepared_text']).toContain('04/01/2027');
    expect(he.body['data']['prepared_text']).toContain('19:40');
    expect(he.body['data']['prepared_text']).toContain('סניף בדיקה');
    expect(he.body['data']['prepared_text']).toContain('סיור');
    expect(he.body['data']['whatsapp_url']).toMatch(new RegExp(`^https://wa\\.me/972\\d+\\?text=`));
    expect(he.body['data']['whatsapp_url']).toContain(encodeURIComponent(he.body['data']['prepared_text']));
    const en = await call(recD, 'receptionist', 'GET', `/tours/${t['id']}/prepared-whatsapp?language=en`);
    expect(en.body['data']['prepared_text']).toMatch(/tour/i);
    expect(en.body['data']['prepared_text']).toContain('04/01/2027');
    expect(en.body['data']['prepared_text']).toContain('19:40');
    expect(en.body['data']['prepared_text']).toContain('סניף בדיקה');
    expectProblem(await call(recD, 'receptionist', 'GET', `/tours/${t['id']}/prepared-whatsapp?language=fr`), 400, 'INVALID_REQUEST');
    // every role that sees the tour may open it, a trainer may not
    expect((await call(fitness, 'fitness_manager', 'GET', `/tours/${t['id']}/prepared-whatsapp`)).status).toBe(200);
    expectProblem(await call(trainer, 'trainer', 'GET', `/tours/${t['id']}/prepared-whatsapp`), 403, 'FORBIDDEN');
    // a cancelled tour has no prepared message
    await call(recD, 'receptionist', 'POST', `/tours/${t['id']}/cancel`, { expected_version: 1, reason: 'guest_cancelled' });
    expectProblem(await call(recD, 'receptionist', 'GET', `/tours/${t['id']}/prepared-whatsapp`), 409, 'APPOINTMENT_CANCELLED');
  });
});

// ------------------------------------------------------------------------------------------- tour givers

describe('GET /tour-givers', () => {
  it('lists the branch\'s active receptionists, marking a busy one free:false when starts_at is given', async () => {
    const start = freshStart();
    await bookedTour(recA, start);
    const plain = await call(manager, 'manager', 'GET', '/tour-givers');
    expect(plain.status).toBe(200);
    const ids = plain.body['data'].map((g: Json) => g['staff_id']).sort();
    expect(ids).toEqual([recA.staffId, recB.staffId, recC.staffId, recD.staffId, dual.staffId].sort());
    expect(plain.body['data'][0]).toEqual({ staff_id: expect.any(String), display_name: expect.any(String) });
    const at0 = await call(manager, 'manager', 'GET', `/tour-givers?starts_at=${encodeURIComponent(start)}`);
    const byId = new Map<string, Json>(at0.body['data'].map((g: Json) => [g['staff_id'], g]));
    expect(byId.get(recA.staffId)!['free']).toBe(false);
    expect(byId.get(recB.staffId)!['free']).toBe(true);
    // the tour holds the person's time for any overlapping 10 minutes
    const overlap = await call(recB, 'receptionist', 'GET', `/tour-givers?starts_at=${encodeURIComponent(new Date(Date.parse(start) + 300_000).toISOString())}`);
    expect(new Map<string, Json>(overlap.body['data'].map((g: Json) => [g['staff_id'], g])).get(recA.staffId)!['free']).toBe(false);
    expect((await call(fitness, 'fitness_manager', 'GET', '/tour-givers')).status).toBe(200);
    expectProblem(await call(trainer, 'trainer', 'GET', '/tour-givers'), 403, 'FORBIDDEN');
    expectProblem(await call(consultant, 'consultant', 'GET', '/tour-givers'), 403, 'FORBIDDEN');
    expectProblem(await call(manager, 'manager', 'GET', '/tour-givers?starts_at=yesterday'), 400, 'INVALID_REQUEST');
  });

  describe('tour_id (the move dialog)', () => {
    const giversAt = async (startsAt: string, tourId?: string): Promise<Map<string, Json>> => {
      const extra = tourId === undefined ? '' : `&tour_id=${tourId}`;
      const res = await call(manager, 'manager', 'GET', `/tour-givers?starts_at=${encodeURIComponent(startsAt)}${extra}`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return new Map<string, Json>(res.body['data'].map((g: Json) => [g['staff_id'], g]));
    };
    const minus5 = (iso: string): string => new Date(Date.parse(iso) - 300_000).toISOString();

    it("(a) the moved tour's own time stops counting as busy for its own giver", async () => {
      freshStart(); // skip a slot so that T - 5 min meets no earlier test's tour
      const start = freshStart();
      const t = await bookedTour(recA, start);
      expect((await giversAt(minus5(start))).get(recA.staffId)!['free']).toBe(false);
      expect((await giversAt(minus5(start), t['id'])).get(recA.staffId)!['free']).toBe(true);
    });

    it('(b) a second giver busy at that time stays busy', async () => {
      freshStart(); // skip a slot so that T - 5 min meets no earlier test's tour
      const start = freshStart();
      const t = await bookedTour(recA, start);
      await bookedTour(recB, start);
      const g = await giversAt(minus5(start), t['id']);
      expect(g.get(recA.staffId)!['free']).toBe(true);
      expect(g.get(recB.staffId)!['free']).toBe(false);
    });

    it("(c) a cancelled tour's id changes nothing", async () => {
      freshStart(); // skip a slot so that T - 5 min meets no earlier test's tour
      const start = freshStart();
      const t = await bookedTour(recA, start);
      const cancelled = await call(manager, 'manager', 'POST', `/tours/${t['id']}/cancel`, { expected_version: 1, reason: 'other' });
      expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
      await bookedTour(recA, start);
      expect((await giversAt(minus5(start), t['id'])).get(recA.staffId)!['free']).toBe(false);
    });

    it('(e) without starts_at the plain list comes back; a trainer is still FORBIDDEN', async () => {
      const t = await bookedTour();
      const plain = await call(manager, 'manager', 'GET', `/tour-givers?tour_id=${t['id']}`);
      expect(plain.status).toBe(200);
      expect(plain.body['data'].map((g: Json) => Object.keys(g).sort())[0]).toEqual(['display_name', 'staff_id']);
      expectProblem(await call(trainer, 'trainer', 'GET', `/tour-givers?tour_id=${t['id']}`), 403, 'FORBIDDEN');
    });

    it('(d) a malformed id is INVALID_REQUEST and an unreadable one is NOT_FOUND', async () => {
      const start = encodeURIComponent(freshStart());
      expectProblem(await call(manager, 'manager', 'GET', `/tour-givers?starts_at=${start}&tour_id=nope`), 400, 'INVALID_REQUEST');
      expectProblem(await call(manager, 'manager', 'GET', `/tour-givers?starts_at=${start}&tour_id=${randomUUID()}`), 404, 'NOT_FOUND');
    });
  });
});

// ---------------------------------------------------------------------------------------------- privacy

describe('guest details stay out of everything but the tour row', () => {
  it('no outbox payload, audit row or api_operations row carries the name or the phone', async () => {
    const start = freshStart();
    const guest = newGuest();
    const created = await call(recA, 'receptionist', 'POST', '/tours', { starts_at: start, ...guest });
    const t = created.body['data'] as Json;
    const corrected = newGuest();
    clock = () => new Date(Date.parse(start) + 60_000).toISOString();
    await call(recA, 'receptionist', 'POST', `/tours/${t['id']}/guest`, { ...corrected, expected_version: 1 });
    await call(recA, 'receptionist', 'POST', `/tours/${t['id']}/marks`, { attended: true, expected_version: 2 });
    await call(manager, 'manager', 'POST', `/tours/${t['id']}/move`, { starts_at: lateStart(), expected_version: 3 });
    await call(manager, 'manager', 'POST', `/tours/${t['id']}/cancel`, { expected_version: 4, reason: 'other', note: 'a note' });
    // a rejected request is stored with its problem: the SLOT_UNAVAILABLE one too
    clock = () => nowIso;
    const other = newGuest();
    await call(manager, 'manager', 'POST', '/tours', { giver_staff_id: recA.staffId, starts_at: freshStart(), ...other });
    const outbox = await owner`select payload::text as p from app.outbox_events where organization_id = ${b.orgId}`;
    const audit = await owner`select coalesce(before_redacted::text, '') || coalesce(after_redacted::text, '') || coalesce(reason, '') as p from app.audit_log where organization_id = ${b.orgId}`;
    const ops = await owner`
      select coalesce(result_reference::text, '') || coalesce(safe_problem::text, '') as p
        from app.api_operations where organization_id = ${b.orgId}`;
    const digits = (s: string): string => s.replace(/\D/g, '');
    for (const text of [...outbox, ...audit, ...ops].map((r) => r['p'] as string)) {
      for (const g of [guest, corrected, other]) {
        expect(text).not.toContain(g.guest_name);
        expect(text).not.toContain(g.guest_phone_e164);
        expect(text).not.toContain(digits(g.guest_phone_e164));
      }
    }
    expect(ops.length).toBeGreaterThan(0);
  });
});

describe('the cancel note is keyed in the request hash', () => {
  it('the stored hash of a cancel covers an HMAC of the note, never the note itself', async () => {
    const start = freshStart();
    const created = await call(recA, 'receptionist', 'POST', '/tours', { starts_at: start, ...newGuest() });
    const id = created.body['data']['id'] as string;
    const note = `Gwen Synthetic ${randomUUID().slice(0, 8)} asked to cancel`;
    const key = randomUUID();
    const body = { expected_version: 1, reason: 'other', note };
    const res = await call(manager, 'manager', 'POST', `/tours/${id}/cancel`, body, { key });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const [row] = await owner`select encode(request_hash, 'hex') as h from app.api_operations where idempotency_key = ${key}`;
    const scope = JSON.stringify(['manager', b.orgId, b.branchId]);
    const hashOf = (noteValue: string): string =>
      createHash('sha256')
        .update('tour.cancel')
        .update('\n')
        .update(scope)
        .update('\n')
        .update(JSON.stringify({ ...body, id, note: noteValue }, ['expected_version', 'id', 'note', 'reason']))
        .digest('hex');
    const keyed = `hmac:${createHmac('sha256', testEnv.REQUEST_DIGEST_KEY).update(JSON.stringify(note)).digest('hex')}`;
    expect(row!['h']).not.toBe(hashOf(note));
    expect(row!['h']).toBe(hashOf(keyed));
  });
});

// ------------------------------------------------------------------------------------------- idempotency

describe('idempotency', () => {
  it('the same key and body replays the same tour; the same key with another body is IDEMPOTENCY_CONFLICT; no key is IDEMPOTENCY_KEY_REQUIRED', async () => {
    const key = randomUUID();
    const body = { starts_at: freshStart(), ...newGuest() };
    const a = await call(recA, 'receptionist', 'POST', '/tours', body, { key });
    const again = await call(recA, 'receptionist', 'POST', '/tours', body, { key });
    expect([a.status, again.status]).toEqual([201, 201]);
    expect(again.body['data']['id']).toBe(a.body['data']['id']);
    expectProblem(await call(recA, 'receptionist', 'POST', '/tours', { ...body, starts_at: freshStart() }, { key }), 409, 'IDEMPOTENCY_CONFLICT');
    expectProblem(await call(recA, 'receptionist', 'POST', '/tours', body, { key: null }), 400, 'IDEMPOTENCY_KEY_REQUIRED');
    // a replay after the tour was corrected shows its current state, not the first response
    const t = a.body['data'] as Json;
    const fixed = newGuest();
    await call(recA, 'receptionist', 'POST', `/tours/${t['id']}/guest`, { ...fixed, expected_version: 1 });
    const replay = await call(recA, 'receptionist', 'POST', '/tours', body, { key });
    expect(replay.body['data']['guest']).toEqual({ name: fixed.guest_name, phone_e164: fixed.guest_phone_e164 });
  });
});
