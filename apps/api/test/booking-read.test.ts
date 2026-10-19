import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  seedBranchIn,
  seedMemberActor,
  seedPackage,
  seedVerifiedActor,
  type Actor,
} from '../../../tests/integration/db/support/fixtures.js';
import { assignTrainer, seedBookingWorld, MON, TUE, type BookingWorld } from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';

// Plan 3, Task 4: the booking read endpoints, over HTTP, against the real database (RLS and the definer helpers).
// Time is pinned through deps.now; the database keeps its own clock for sessions and assignments.

let nowIso = '2027-01-03T06:00:00Z'; // Sunday 08:00 local
const { app, db } = testApp({ now: () => new Date(nowIso) });
let w: BookingWorld;
let w2: BookingWorld; // a second world for tests that change assignments

beforeAll(async () => {
  w = await seedBookingWorld();
  w2 = await seedBookingWorld();
}, 120_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };

const ids = (rows: Json[]): string[] => rows.map((r) => r['id'] as string);
const WEEK = { from: '2027-01-02T22:00:00Z', to: '2027-01-09T22:00:00Z' }; // Sunday 2027-01-03 .. Sunday 2027-01-10 local

/** Responses never carry the organization id, the key `organization_id`, override reasons, or other members' names. */
async function assertNoLeak(world: BookingWorld, actor: Actor, body: Json): Promise<void> {
  const text = JSON.stringify(body);
  expect(text).not.toContain(world.b.orgId);
  expect(text).not.toContain('organization_id');
  expect(text).not.toMatch(/"(override_)?reason"/);
  if (actor.role === 'member') {
    const rows = await owner`
      select m.id::text as member_id, c.display_name
      from app.member_records m join app.customers c on c.id = m.customer_id
      where m.organization_id = ${world.b.orgId}`;
    for (const r of rows) {
      if (r['member_id'] !== (actor as { memberId?: string }).memberId) expect(text).not.toContain(r['display_name']);
    }
  }
}

async function call(
  world: BookingWorld,
  actor: Actor,
  role: string | null,
  path: string,
  query: Record<string, string> = {},
): Promise<Res> {
  const headers: Record<string, string> = { authorization: `Bearer ${await tokenFor(actor)}` };
  if (role !== null) headers['x-acting-role'] = role;
  const qs = new URLSearchParams(query).toString();
  const res = await app.request(`/api/v1${path}${qs === '' ? '' : `?${qs}`}`, { headers });
  const body = (await res.json()) as Json;
  if (res.status === 200) await assertNoLeak(world, actor, body);
  return { status: res.status, body };
}

const base = (world: BookingWorld) => `/branches/${world.b.branchId}`;
const get = (actor: Actor, role: string, path: string, query: Record<string, string> = {}, world = w) =>
  call(world, actor, role, `${base(world)}${path}`, query);

function expectProblem(res: Res, status: number, code: string): void {
  expect(res.status).toBe(status);
  expect(res.body['code']).toBe(code);
}

describe('GET /appointment-types', () => {
  it('a member sees only the enabled trainer-session types; the list envelope and Type fields', async () => {
    const res = await get(w.mA, 'member', '/appointment-types');
    expect(res.status).toBe(200);
    expect(ids(res.body['data'])).toEqual([w.typeT]);
    expect(Object.keys(res.body['data'][0]).sort()).toEqual(
      ['branch_id', 'color', 'default_duration_minutes', 'enabled', 'id', 'kind', 'name_en', 'name_he', 'version'],
    );
    expect(res.body['page']).toMatchObject({ next_cursor: null, has_more: false, as_of: '2027-01-03T06:00:00Z' });
    expect(typeof res.body['request_id']).toBe('string');
  });

  it('staff see every type and can filter by kind and enabled', async () => {
    const all = await get(w.manager, 'manager', '/appointment-types');
    expect(new Set(ids(all.body['data']))).toEqual(new Set([w.typeT, w.typeOff, w.typeC]));
    const consult = await get(w.receptionist, 'receptionist', '/appointment-types', { kind: 'consultant_meeting' });
    expect(ids(consult.body['data'])).toEqual([w.typeC]);
    const disabled = await get(w.manager, 'manager', '/appointment-types', { enabled: 'false' });
    expect(ids(disabled.body['data'])).toEqual([w.typeOff]);
    // a member cannot widen the catalog with a filter
    const sneaky = await get(w.mA, 'member', '/appointment-types', { kind: 'consultant_meeting', enabled: 'false' });
    expect(sneaky.body['data']).toEqual([]);
  });

  it('pages with an opaque cursor: every type once, no overlap', async () => {
    const first = await get(w.manager, 'manager', '/appointment-types', { limit: '2' });
    expect(first.body['data']).toHaveLength(2);
    expect(first.body['page'].has_more).toBe(true);
    expect(typeof first.body['page'].next_cursor).toBe('string');
    const second = await get(w.manager, 'manager', '/appointment-types', {
      limit: '2',
      cursor: first.body['page'].next_cursor,
    });
    expect(second.body['data']).toHaveLength(1);
    expect(second.body['page']).toMatchObject({ has_more: false, next_cursor: null });
    expect(new Set([...ids(first.body['data']), ...ids(second.body['data'])])).toEqual(
      new Set([w.typeT, w.typeOff, w.typeC]),
    );
  });

  it('rejects a bad cursor, limit or filter', async () => {
    expectProblem(await get(w.manager, 'manager', '/appointment-types', { cursor: 'not-a-cursor' }), 400, 'INVALID_CURSOR');
    const wrongShape = Buffer.from(JSON.stringify({ a: 1 })).toString('base64url');
    expectProblem(await get(w.manager, 'manager', '/appointment-types', { cursor: wrongShape }), 400, 'INVALID_CURSOR');
    for (const limit of ['0', '101', 'abc', '1.5']) {
      expectProblem(await get(w.manager, 'manager', '/appointment-types', { limit }), 400, 'INVALID_REQUEST');
    }
    expectProblem(await get(w.manager, 'manager', '/appointment-types', { kind: 'nope' }), 400, 'INVALID_REQUEST');
    expectProblem(await get(w.manager, 'manager', '/appointment-types', { enabled: 'maybe' }), 400, 'INVALID_REQUEST');
  });
});

describe('GET /providers', () => {
  it('a member sees only the assigned trainer, with no staff-only fields', async () => {
    const res = await get(w.mA, 'member', '/providers', { kind: 'trainer' });
    expect(res.status).toBe(200);
    expect(res.body['data']).toEqual([
      {
        id: w.trainerA.staffId,
        display_name: expect.any(String),
        provider_profiles: [{ id: w.profA, branch_id: w.b.branchId, kind: 'trainer', enabled: true }],
      },
    ]);
    expect(ids((await get(w.mB, 'member', '/providers')).body['data'])).toEqual([w.trainerB.staffId]);
    expect((await get(w.mNone, 'member', '/providers')).body['data']).toEqual([]);
    expect((await get(w.mA, 'member', '/providers', { kind: 'consultant' })).body['data']).toEqual([]);
  });

  it('staff get the Staff projection of enabled providers of the kind', async () => {
    const trainers = await get(w.manager, 'manager', '/providers', { kind: 'trainer' });
    expect(new Set(ids(trainers.body['data']))).toEqual(new Set([w.trainerA.staffId, w.trainerB.staffId]));
    const a = trainers.body['data'].find((p: Json) => p['id'] === w.trainerA.staffId);
    expect(Object.keys(a).sort()).toEqual(['display_name', 'id', 'provider_profiles', 'state', 'version']);
    expect(a['state']).toBe('active');
    expect(typeof a['version']).toBe('number');
    expect(a['provider_profiles']).toEqual([{ id: w.profA, branch_id: w.b.branchId, kind: 'trainer', enabled: true }]);
    const consultants = await get(w.receptionist, 'receptionist', '/providers', { kind: 'consultant' });
    expect(ids(consultants.body['data'])).toEqual([w.consultant.staffId]);
  });

  it('appointment_type_id implies the kind, member_id limits trainers to the current trainer', async () => {
    const byType = await get(w.manager, 'manager', '/providers', { appointment_type_id: w.typeC });
    expect(ids(byType.body['data'])).toEqual([w.consultant.staffId]);
    const byMember = await get(w.manager, 'manager', '/providers', { kind: 'trainer', member_id: w.mB.memberId });
    expect(ids(byMember.body['data'])).toEqual([w.trainerB.staffId]);
    expectProblem(
      await get(w.manager, 'manager', '/providers', { kind: 'trainer', member_id: randomUUID() }),
      404,
      'NOT_FOUND',
    );
    expectProblem(await get(w.manager, 'manager', '/providers', { kind: 'janitor' }), 400, 'INVALID_REQUEST');
  });
});

describe('GET /availability', () => {
  const avail = (actor: Actor, role: string, q: Record<string, string>) =>
    get(actor, role, '/availability', { ...WEEK, ...q });

  it('a member sees the published free windows of the assigned trainer, minus busy time, with the notice', async () => {
    const res = await avail(w.mA, 'member', { provider_staff_id: w.trainerA.staffId, appointment_type_id: w.typeT });
    expect(res.status).toBe(200);
    const d = res.body['data'];
    expect(d).toMatchObject({
      provider_staff_id: w.trainerA.staffId,
      appointment_type_id: w.typeT,
      duration_minutes: 60,
      timezone: 'Asia/Jerusalem',
      from: WEEK.from,
      to: WEEK.to,
      eligibility: { bookable: true, reason_codes: [], min_notice_hours: 6 },
    });
    // Monday 08:00-12:00 minus the other member's 08:00-09:00; Tuesday 08:00-12:00 minus this member's 10:00-11:00.
    // The cancelled 11:00 appointment blocks nothing.
    expect(d['free_windows'].map((f: Json) => [f['starts_at'], f['ends_at']])).toEqual([
      ['2027-01-04T07:00:00Z', '2027-01-04T10:00:00Z'],
      ['2027-01-05T06:00:00Z', '2027-01-05T08:00:00Z'],
      ['2027-01-05T09:00:00Z', '2027-01-05T10:00:00Z'],
    ]);
    for (const f of d['free_windows']) {
      expect(f).toMatchObject({ period_id: w.perA1, state: 'published_locked', period_version: expect.any(Number) });
      expect(typeof f['window_id']).toBe('string');
    }
    // nothing identifies the other member's appointment
    const text = JSON.stringify(res.body);
    for (const id of [w.appts.aOther, w.mOther.memberId, w.mB.memberId]) expect(text).not.toContain(id);
  });

  it('a member asking about any other provider learns nothing: TRAINER_NOT_ASSIGNED and no windows', async () => {
    for (const [who, trainer] of [
      [w.mA, w.trainerB],
      [w.mNone, w.trainerA],
    ] as const) {
      const res = await avail(who, 'member', { provider_staff_id: trainer.staffId, appointment_type_id: w.typeT });
      expect(res.status).toBe(200);
      expect(res.body['data']['free_windows']).toEqual([]);
      expect(res.body['data']['eligibility']).toMatchObject({
        bookable: false,
        reason_codes: ['TRAINER_NOT_ASSIGNED'],
      });
    }
  });

  it('eligibility reasons: no credit, inactive member, no configured notice', async () => {
    const noCredit = await avail(w.mNoCredit, 'member', {
      provider_staff_id: w.trainerA.staffId,
      appointment_type_id: w.typeT,
    });
    expect(noCredit.body['data']['eligibility']).toMatchObject({ bookable: false, reason_codes: ['NO_CREDIT'] });
    const inactive = await avail(w.mInactive, 'member', {
      provider_staff_id: w.trainerA.staffId,
      appointment_type_id: w.typeT,
    });
    expect(inactive.body['data']['eligibility']['reason_codes']).toContain('MEMBER_INACTIVE');
    const noNotice = await avail(w.mB, 'member', {
      provider_staff_id: w.trainerB.staffId,
      appointment_type_id: w.typeT,
    });
    expect(noNotice.body['data']['eligibility']).toMatchObject({
      bookable: false,
      reason_codes: ['NOTICE_NOT_CONFIGURED'],
    });
  });

  it('an expired package is reported as PACKAGE_EXPIRED, not as missing credit', async () => {
    const m = await seedMemberActor(w.b);
    await assignTrainer(w.b, m.memberId, w.trainerA.staffId);
    await seedPackage(w.b, m.memberId, { count: 3, expiresOn: '2026-12-01' });
    const res = await avail(m, 'member', { provider_staff_id: w.trainerA.staffId, appointment_type_id: w.typeT });
    expect(res.body['data']['eligibility']).toMatchObject({ bookable: false, reason_codes: ['PACKAGE_EXPIRED'] });
  });

  it('applies the member notice to the offered times (window start moves to now + notice)', async () => {
    nowIso = '2027-01-04T02:00:00Z'; // Monday 04:00 local; notice 6 h puts the first start at 10:00 local
    try {
      const res = await avail(w.mA, 'member', {
        provider_staff_id: w.trainerA.staffId,
        appointment_type_id: w.typeT,
        from: '2027-01-03T22:00:00Z',
        to: '2027-01-04T22:00:00Z',
      });
      expect(res.body['data']['free_windows'].map((f: Json) => [f['starts_at'], f['ends_at']])).toEqual([
        ['2027-01-04T08:00:00Z', '2027-01-04T10:00:00Z'],
      ]);
    } finally {
      nowIso = '2027-01-03T06:00:00Z';
    }
  });

  it('staff also see draft windows (the template) that members do not', async () => {
    const range = { from: '2027-01-10T22:00:00Z', to: '2027-01-11T22:00:00Z' }; // Monday 2027-01-11 local
    const staff = await avail(w.manager, 'manager', {
      ...range,
      provider_staff_id: w.trainerA.staffId,
      appointment_type_id: w.typeT,
    });
    expect(staff.body['data']['eligibility']).toEqual({ bookable: true, reason_codes: [] });
    expect(staff.body['data']['free_windows']).toEqual([
      {
        period_id: w.perA2,
        state: 'draft',
        period_version: expect.any(Number),
        starts_at: '2027-01-11T07:00:00Z',
        ends_at: '2027-01-11T10:00:00Z',
      },
    ]);
    const member = await avail(w.mA, 'member', {
      ...range,
      provider_staff_id: w.trainerA.staffId,
      appointment_type_id: w.typeT,
    });
    expect(member.body['data']['free_windows']).toEqual([]);
    expect(member.body['data']['eligibility']['reason_codes']).toContain('PERIOD_UNPUBLISHED');
  });

  it('with no template the branch hours apply (consultant draft period), minus the meeting', async () => {
    const res = await avail(w.receptionist, 'receptionist', {
      provider_staff_id: w.consultant.staffId,
      appointment_type_id: w.typeC,
      from: '2027-01-03T22:00:00Z',
      to: '2027-01-04T22:00:00Z',
    });
    expect(res.status).toBe(200);
    expect(res.body['data']['duration_minutes']).toBe(30);
    expect(res.body['data']['free_windows'].map((f: Json) => [f['starts_at'], f['ends_at']])).toEqual([
      ['2027-01-04T04:00:00Z', '2027-01-04T12:00:00Z'], // 06:00-14:00 local
      ['2027-01-04T12:30:00Z', '2027-01-04T21:00:00Z'], // 14:30-23:00 local
    ]);
  });

  it('staff never get starts at or before now, even without a notice rule', async () => {
    nowIso = '2027-01-04T07:15:00Z'; // Monday 09:15 local, inside the free 09:00-12:00 stretch
    try {
      const res = await avail(w.manager, 'manager', {
        provider_staff_id: w.trainerA.staffId,
        appointment_type_id: w.typeT,
        from: '2027-01-03T22:00:00Z',
        to: '2027-01-04T22:00:00Z',
      });
      expect(res.body['data']['free_windows'].map((f: Json) => [f['starts_at'], f['ends_at']])).toEqual([
        ['2027-01-04T07:15:00Z', '2027-01-04T10:00:00Z'],
      ]);
      nowIso = '2027-01-04T09:10:00Z'; // 11:10 local: the 11:00 start is past and 12:00 leaves no room
      const late = await avail(w.manager, 'manager', {
        provider_staff_id: w.trainerA.staffId,
        appointment_type_id: w.typeT,
        from: '2027-01-03T22:00:00Z',
        to: '2027-01-04T22:00:00Z',
      });
      expect(late.body['data']['free_windows']).toEqual([]);
    } finally {
      nowIso = '2027-01-03T06:00:00Z';
    }
  });

  it('staff: a duration override, and a target member who is not this trainer\'s', async () => {
    const res = await avail(w.manager, 'manager', {
      provider_staff_id: w.trainerA.staffId,
      appointment_type_id: w.typeT,
      duration_minutes: '90',
      member_id: w.mB.memberId,
    });
    expect(res.body['data']['duration_minutes']).toBe(90);
    expect(res.body['data']['eligibility']).toMatchObject({
      bookable: false,
      reason_codes: ['TRAINER_NOT_ASSIGNED'],
    });
    expectProblem(
      await avail(w.manager, 'manager', {
        provider_staff_id: w.trainerA.staffId,
        appointment_type_id: w.typeT,
        member_id: randomUUID(),
      }),
      404,
      'NOT_FOUND',
    );
    expectProblem(
      await avail(w.manager, 'manager', {
        provider_staff_id: w.trainerA.staffId,
        appointment_type_id: w.typeT,
        duration_minutes: '0',
      }),
      400,
      'INVALID_REQUEST',
    );
  });

  it('range rules: 31 days is allowed, one millisecond more or from >= to is TIME_RANGE_INVALID', async () => {
    const q = { provider_staff_id: w.trainerA.staffId, appointment_type_id: w.typeT };
    const from = '2027-01-03T00:00:00.000Z';
    expect((await avail(w.manager, 'manager', { ...q, from, to: '2027-02-03T00:00:00.000Z' })).status).toBe(200);
    expectProblem(
      await avail(w.manager, 'manager', { ...q, from, to: '2027-02-03T00:00:00.001Z' }),
      400,
      'TIME_RANGE_INVALID',
    );
    expectProblem(await avail(w.manager, 'manager', { ...q, from, to: from }), 400, 'TIME_RANGE_INVALID');
    expectProblem(
      await avail(w.manager, 'manager', { ...q, from: '2027-01-04T00:00:00Z', to: from }),
      400,
      'TIME_RANGE_INVALID',
    );
    expectProblem(await get(w.manager, 'manager', '/availability', { ...q, to: from }), 400, 'INVALID_REQUEST');
    expectProblem(await avail(w.manager, 'manager', { ...q, from: 'tomorrow' }), 400, 'INVALID_REQUEST');
    expectProblem(await avail(w.manager, 'manager', { ...q, from: '2027-01-03T00:00:00' }), 400, 'INVALID_REQUEST');
  });

  it('type and provider checks: unknown or disabled type, member with a meeting type, wrong provider kind', async () => {
    const trainer = { provider_staff_id: w.trainerA.staffId };
    expectProblem(await avail(w.manager, 'manager', { ...trainer, appointment_type_id: randomUUID() }), 404, 'NOT_FOUND');
    expectProblem(await avail(w.manager, 'manager', { ...trainer, appointment_type_id: w.typeOff }), 404, 'NOT_FOUND');
    expectProblem(await avail(w.mA, 'member', { ...trainer, appointment_type_id: w.typeC }), 404, 'NOT_FOUND');
    expectProblem(await avail(w.manager, 'manager', { ...trainer, appointment_type_id: w.typeC }), 422, 'PROVIDER_UNAVAILABLE');
    expectProblem(
      await avail(w.manager, 'manager', { provider_staff_id: randomUUID(), appointment_type_id: w.typeT }),
      422,
      'PROVIDER_UNAVAILABLE',
    );
  });
});

describe('GET /appointments', () => {
  it('a member sees only its own appointments: upcoming by default, history, and all', async () => {
    const upcoming = await get(w.mA, 'member', '/appointments');
    expect(ids(upcoming.body['data'])).toEqual([w.appts.aMine]);
    const history = await get(w.mA, 'member', '/appointments', { view: 'history' });
    expect(ids(history.body['data'])).toEqual([w.appts.aCancelled, w.appts.past]);
    const all = await get(w.mA, 'member', '/appointments', { view: 'all' });
    expect(ids(all.body['data'])).toEqual([w.appts.past, w.appts.aCancelled, w.appts.aMine]);
    // the member id filter cannot reach another member
    const other = await get(w.mA, 'member', '/appointments', { view: 'all', member_id: w.mOther.memberId });
    expect(ids(other.body['data'])).toEqual(ids(all.body['data']));
    expect(upcoming.body['page'].as_of).toBe('2027-01-03T06:00:00Z');
  });

  it('projects the Appointment for a member without staff-only fields', async () => {
    const [a] = (await get(w.mA, 'member', '/appointments')).body['data'];
    expect(a).toEqual({
      id: w.appts.aMine,
      branch_id: w.b.branchId,
      member: { id: w.mA.memberId, display_name: expect.any(String) },
      provider: { staff_id: w.trainerA.staffId, display_name: expect.any(String), kind: 'trainer' },
      type: { id: w.typeT, name_he: expect.any(String), name_en: expect.any(String), color: '#3366CC' },
      starts_at: '2027-01-05T08:00:00Z',
      ends_at: '2027-01-05T09:00:00Z',
      duration_minutes: 60,
      status: 'confirmed',
      version: expect.any(Number),
      history: false,
      credit: { source: 'package', package_id: expect.any(String), package_expired_now: false, returned: false },
      allowed_actions: ['contact'],
    });
    const cancelled = (await get(w.mA, 'member', '/appointments', { view: 'history' })).body['data'][0];
    expect(cancelled).toMatchObject({ status: 'cancelled', allowed_actions: [] });
    expect(cancelled).not.toHaveProperty('cancel_reason');
    expect(cancelled).not.toHaveProperty('created_by');
  });

  it('staff: filters, creator and cancel reason, hours flags for the manager and the provider only', async () => {
    const all = await get(w.manager, 'manager', '/appointments', { view: 'all' });
    expect(new Set(ids(all.body['data']))).toEqual(
      new Set(Object.values(w.appts)), // every appointment of the branch
    );
    const byProvider = await get(w.manager, 'manager', '/appointments', { view: 'all', provider_staff_id: w.trainerB.staffId });
    expect(ids(byProvider.body['data'])).toEqual([w.appts.bOne]);
    const byMember = await get(w.manager, 'manager', '/appointments', { view: 'all', member_id: w.mA.memberId });
    expect(ids(byMember.body['data'])).toEqual([w.appts.past, w.appts.aCancelled, w.appts.aMine]);
    const cancelled = await get(w.manager, 'manager', '/appointments', { view: 'all', status: 'cancelled' });
    expect(ids(cancelled.body['data'])).toEqual([w.appts.aCancelled]);
    expect(cancelled.body['data'][0]).toMatchObject({
      cancel_reason: 'cancelled in test',
      created_by: { actor_id: w.trainerA.staffId, role: 'trainer' },
      allowed_actions: [],
    });
    const inRange = await get(w.manager, 'manager', '/appointments', { view: 'all', from: '2027-01-04T22:00:00Z', to: '2027-01-05T22:00:00Z' });
    expect(ids(inRange.body['data'])).toEqual([w.appts.aMine]);

    const mgrRow = byMember.body['data'].find((r: Json) => r['id'] === w.appts.aMine);
    expect(mgrRow).toMatchObject({ outside_branch_hours: false, hours_revision: expect.any(Number) });
    const own = await get(w.trainerA, 'trainer', '/appointments');
    expect(own.body['data'].find((r: Json) => r['id'] === w.appts.aMine)).toMatchObject({ outside_branch_hours: false });
    const reception = await get(w.receptionist, 'receptionist', '/appointments', { view: 'all' });
    expect(reception.body['data'][0]).not.toHaveProperty('outside_branch_hours');
    expect(reception.body['data'][0]).not.toHaveProperty('hours_revision');
  });

  it('each role sees what the appointment policy gives it', async () => {
    const seen = async (actor: Actor, role: string) =>
      ids((await get(actor, role, '/appointments', { view: 'all' })).body['data']).sort();
    expect(await seen(w.trainerA, 'trainer')).toEqual([w.appts.past, w.appts.aOther, w.appts.aCancelled, w.appts.aMine].sort());
    expect(await seen(w.trainerB, 'trainer')).toEqual([w.appts.bOne]);
    expect(await seen(w.consultant, 'consultant')).toEqual([w.appts.cOne]);
    expect(await seen(w.receptionist, 'receptionist')).toEqual([w.appts.cOne]);
    expect(await seen(w.mB, 'member')).toEqual([w.appts.bOne]);
  });

  it('allowed_actions follow the domain rules for the viewer', async () => {
    const actions = async (actor: Actor, role: string, id: string) => {
      const rows = (await get(actor, role, '/appointments', { view: 'all' })).body['data'] as Json[];
      return rows.find((r) => r['id'] === id)?.['allowed_actions'];
    };
    expect(await actions(w.trainerA, 'trainer', w.appts.aMine)).toEqual(['move', 'duration', 'cancel', 'prepared_reminder']);
    expect(await actions(w.manager, 'manager', w.appts.aMine)).toEqual(['move', 'duration', 'cancel']);
    expect(await actions(w.receptionist, 'receptionist', w.appts.cOne)).toEqual(['move', 'cancel']);
    expect(await actions(w.consultant, 'consultant', w.appts.cOne)).toEqual(['move', 'duration', 'cancel']);
  });

  it('a retained session of a former trainee is history and read-only for the trainer (D133, D171)', async () => {
    await owner`
      update app.trainer_assignments set valid_until = now()
      where member_id = ${w2.mOther.memberId} and valid_until is null`;
    const rows = (await get(w2.trainerA, 'trainer', '/appointments', { view: 'all' }, w2)).body['data'] as Json[];
    const retained = rows.find((r) => r['id'] === w2.appts.aOther);
    expect(retained).toMatchObject({ history: true, allowed_actions: [] });
    const current = rows.find((r) => r['id'] === w2.appts.aMine);
    expect(current).toMatchObject({ history: false });
  });

  it('pages in start order with an opaque cursor: every row once', async () => {
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 10; page += 1) {
      const q: Record<string, string> = { view: 'all', limit: '2' };
      if (cursor !== null) q['cursor'] = cursor;
      const res: Res = await get(w.manager, 'manager', '/appointments', q);
      expect(res.body['data'].length).toBeLessThanOrEqual(2);
      seen.push(...ids(res.body['data']));
      cursor = res.body['page'].next_cursor;
      if (!res.body['page'].has_more) {
        expect(cursor).toBeNull();
        break;
      }
      expect(typeof cursor).toBe('string');
    }
    expect(seen).toHaveLength(Object.keys(w.appts).length);
    expect(new Set(seen).size).toBe(seen.length);
    const direct = (await get(w.manager, 'manager', '/appointments', { view: 'all' })).body['data'] as Json[];
    expect(seen).toEqual(ids(direct));
    const starts = direct.map((r) => r['starts_at'] as string);
    expect([...starts].sort()).toEqual(starts);
  });

  it('rejects a bad cursor, a half range, an inverted range and unknown values', async () => {
    expectProblem(await get(w.manager, 'manager', '/appointments', { cursor: '%%%' }), 400, 'INVALID_CURSOR');
    const wrong = Buffer.from(JSON.stringify(['2027-01-01', 'x'])).toString('base64url');
    expectProblem(await get(w.manager, 'manager', '/appointments', { cursor: wrong }), 400, 'INVALID_CURSOR');
    expectProblem(await get(w.manager, 'manager', '/appointments', { from: '2027-01-03T00:00:00Z' }), 400, 'INVALID_REQUEST');
    expectProblem(
      await get(w.manager, 'manager', '/appointments', { from: '2027-01-03T00:00:00Z', to: '2027-01-03T00:00:00Z' }),
      400,
      'TIME_RANGE_INVALID',
    );
    expectProblem(await get(w.manager, 'manager', '/appointments', { view: 'soon' }), 400, 'INVALID_REQUEST');
    expectProblem(await get(w.manager, 'manager', '/appointments', { status: 'pending' }), 400, 'INVALID_REQUEST');
    expectProblem(await get(w.manager, 'manager', '/appointments', { member_id: 'nope' }), 400, 'INVALID_REQUEST');
  });
});

describe('GET /calendar', () => {
  const cal = (actor: Actor, role: string, q: Record<string, string> = {}) =>
    get(actor, role, '/calendar', { ...WEEK, ...q });

  it('is staff only: a member gets STAFF_GRANT_REQUIRED', async () => {
    expectProblem(await cal(w.mA, 'member'), 403, 'STAFF_GRANT_REQUIRED');
  });

  it('a trainer sees its own sessions and its trainees\', never another trainer\'s; a receptionist only meetings', async () => {
    const trainer = await cal(w.trainerA, 'trainer');
    expect(ids(trainer.body['data']).sort()).toEqual([w.appts.aOther, w.appts.aMine].sort());
    expect(ids((await cal(w.trainerB, 'trainer')).body['data'])).toEqual([w.appts.bOne]);
    expect(ids((await cal(w.receptionist, 'receptionist')).body['data'])).toEqual([w.appts.cOne]);
    expect(ids((await cal(w.consultant, 'consultant')).body['data'])).toEqual([w.appts.cOne]);
  });

  it('a manager sees every confirmed appointment in the range, in start order, with filters', async () => {
    const res = await cal(w.manager, 'manager');
    const rows = res.body['data'] as Json[];
    expect(new Set(ids(rows))).toEqual(new Set([w.appts.aOther, w.appts.bOne, w.appts.cOne, w.appts.aMine]));
    const keys = rows.map((r) => `${r['starts_at']}|${r['id']}`);
    expect([...keys].sort()).toEqual(keys);
    expect(rows.every((r) => r['status'] === 'confirmed')).toBe(true);
    const byProvider = await cal(w.manager, 'manager', { provider_staff_id: w.trainerB.staffId });
    expect(ids(byProvider.body['data'])).toEqual([w.appts.bOne]);
    const byType = await cal(w.manager, 'manager', { appointment_type_id: w.typeC });
    expect(ids(byType.body['data'])).toEqual([w.appts.cOne]);
  });

  it('pages with a cursor', async () => {
    const first = await cal(w.manager, 'manager', { limit: '3' });
    expect(first.body['data']).toHaveLength(3);
    expect(first.body['page'].has_more).toBe(true);
    const second = await cal(w.manager, 'manager', { limit: '3', cursor: first.body['page'].next_cursor });
    expect(second.body['data']).toHaveLength(1);
    expect(second.body['page'].has_more).toBe(false);
    expectProblem(await cal(w.manager, 'manager', { cursor: 'junk' }), 400, 'INVALID_CURSOR');
  });

  it('requires the range, at most 31 days, from before to', async () => {
    expectProblem(await get(w.manager, 'manager', '/calendar', { from: WEEK.from }), 400, 'INVALID_REQUEST');
    expectProblem(await get(w.manager, 'manager', '/calendar'), 400, 'INVALID_REQUEST');
    expectProblem(
      await get(w.manager, 'manager', '/calendar', { from: '2027-01-03T00:00:00Z', to: '2027-02-03T00:00:00.001Z' }),
      400,
      'TIME_RANGE_INVALID',
    );
    expectProblem(await get(w.manager, 'manager', '/calendar', { from: WEEK.to, to: WEEK.from }), 400, 'TIME_RANGE_INVALID');
    expect(
      (await get(w.manager, 'manager', '/calendar', { from: '2027-01-03T00:00:00Z', to: '2027-02-03T00:00:00Z' })).status,
    ).toBe(200);
  });
});

describe('GET /appointments/:id', () => {
  it('a member reads its own appointment; anything it cannot see is NOT_FOUND', async () => {
    const own = await get(w.mA, 'member', `/appointments/${w.appts.aMine}`);
    expect(own.status).toBe(200);
    expect(own.body['data']).toMatchObject({ id: w.appts.aMine, status: 'confirmed', allowed_actions: ['contact'] });
    expectProblem(await get(w.mA, 'member', `/appointments/${w.appts.aOther}`), 404, 'NOT_FOUND');
    expectProblem(await get(w.mA, 'member', `/appointments/${w.appts.cOne}`), 404, 'NOT_FOUND');
    expectProblem(await get(w.mA, 'member', `/appointments/${randomUUID()}`), 404, 'NOT_FOUND');
    expectProblem(await get(w.mA, 'member', '/appointments/not-a-uuid'), 404, 'NOT_FOUND');
  });

  it('staff are scoped by role', async () => {
    expect((await get(w.manager, 'manager', `/appointments/${w.appts.bOne}`)).status).toBe(200);
    expect((await get(w.trainerA, 'trainer', `/appointments/${w.appts.aOther}`)).status).toBe(200);
    expectProblem(await get(w.trainerA, 'trainer', `/appointments/${w.appts.bOne}`), 404, 'NOT_FOUND');
    expectProblem(await get(w.trainerA, 'trainer', `/appointments/${w.appts.cOne}`), 404, 'NOT_FOUND');
    const meeting = await get(w.receptionist, 'receptionist', `/appointments/${w.appts.cOne}`);
    expect(meeting.body['data']).toMatchObject({
      provider: { kind: 'consultant' },
      type: { id: w.typeC },
      allowed_actions: ['move', 'cancel'],
    });
    expect(meeting.body['data']).not.toHaveProperty('credit');
  });
});

describe('GET /branches and /branches/:branch_id', () => {
  const projection = (b: { branchId: string }) => ({
    id: b.branchId,
    name_he: expect.any(String),
    timezone: 'Asia/Jerusalem',
    whatsapp_contact_url: expect.stringMatching(/^https:\/\/wa\.me\/[1-9][0-9]{1,14}$/),
  });

  it('every role reads the branch it acts in: the scoped Branch projection', async () => {
    for (const [actor, role] of [
      [w.mA, 'member'],
      [w.trainerA, 'trainer'],
      [w.consultant, 'consultant'],
      [w.receptionist, 'receptionist'],
      [w.manager, 'manager'],
    ] as const) {
      const res = await call(w, actor, role, base(w));
      expect(res.status, role).toBe(200);
      expect(res.body['data'], role).toMatchObject(projection(w.b));
      expect(Object.keys(res.body['data']).every((k) => ['id', 'name_he', 'name_en', 'timezone', 'whatsapp_contact_url'].includes(k))).toBe(true);
    }
    expectProblem(await call(w, w.mA, null, base(w)), 400, 'ACTING_ROLE_REQUIRED');
    expectProblem(await call(w, w.mA, 'member', `/branches/${randomUUID()}`), 404, 'NOT_FOUND');
  });

  it('GET /branches lists only the branches the account is admitted to or holds a grant in', async () => {
    const member = await call(w, w.mA, null, '/branches');
    expect(member.status).toBe(200);
    expect(member.body['data']).toEqual([expect.objectContaining(projection(w.b))]);
    expect(member.body['page']).toMatchObject({ next_cursor: null, has_more: false });

    const stranger = await seedVerifiedActor();
    expect((await call(w, stranger, null, '/branches')).body['data']).toEqual([]);

    // a manager with a grant in a second branch of the organization sees both, paged by cursor
    const second = await seedBranchIn(w.b.orgId);
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${second.orgId}, ${second.branchId}, ${w.manager.staffId}, 'manager', true, true)`;
    const both = await call(w, w.manager, null, '/branches');
    expect(new Set(ids(both.body['data']))).toEqual(new Set([w.b.branchId, second.branchId]));
    const p1 = await call(w, w.manager, null, '/branches', { limit: '1' });
    expect(p1.body['page'].has_more).toBe(true);
    const p2 = await call(w, w.manager, null, '/branches', { limit: '1', cursor: p1.body['page'].next_cursor });
    expect(p2.body['page']).toMatchObject({ has_more: false, next_cursor: null });
    expect(new Set([...ids(p1.body['data']), ...ids(p2.body['data'])])).toEqual(new Set([w.b.branchId, second.branchId]));
    expectProblem(await call(w, w.manager, null, '/branches', { cursor: 'x' }), 400, 'INVALID_CURSOR');

    // a revoked member binding no longer lists the branch
    const gone = await seedMemberActor(w.b);
    expect(ids((await call(w, gone, null, '/branches')).body['data'])).toEqual([w.b.branchId]);
    await owner`update app.member_auth_bindings set revoked_at = now() where member_id = ${gone.memberId}`;
    expect((await call(w, gone, null, '/branches')).body['data']).toEqual([]);
  });
});

describe('weekday sanity of the world', () => {
  it('MON and TUE are the days after the period start', () => {
    expect([MON, TUE]).toEqual(['2027-01-04', '2027-01-05']);
  });
});
