import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  bookConsultantMeeting,
  bookTrainerSession,
  seedBranchIn,
  seedMemberActor,
  seedPackage,
  seedVerifiedActor,
  type Actor,
  seedSpecialHours,
} from '../../../tests/integration/db/support/fixtures.js';
import { addWindow, assignTrainer, at, seedBookingWorld, MON, TUE, type BookingWorld } from './support/booking.js';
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
const cancelMeeting = (id: string) => owner`
  update app.appointments
  set status = 'cancelled', cancelled_at = now(), cancel_reason = 'cancelled in test', version = version + 1
  where id = ${id}`;
const deleteAppointment = (id: string) => owner`delete from app.appointments where id = ${id}`;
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
        taking_bookings: true, // D499: false while the trainer's access to the branch is off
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

  describe('exclude_appointment_id (staff only): the appointment being moved frees its own range', () => {
    const THU = '2027-01-07';
    const thuRange = { from: '2027-01-06T22:00:00Z', to: '2027-01-07T22:00:00Z' }; // Thursday local
    const windows = (res: Res) => (res.body['data']['free_windows'] as Json[]).map((f) => [f['starts_at'], f['ends_at']]);
    // A 10:00-11:00 session with trainer A inside a free window 09:00-13:00 (local = UTC + 2), in the second world.
    let appt: string;
    beforeAll(async () => {
      const m = await seedMemberActor(w2.b);
      const pkg = await seedPackage(w2.b, m.memberId, { count: 3 });
      const winA = await addWindow(w2.b, w2.perA1, w2.trainerA.staffId, at(THU, '09:00'), at(THU, '13:00'));
      await addWindow(w2.b, w2.perB1, w2.trainerB.staffId, at(THU, '09:00'), at(THU, '13:00'));
      appt = await bookTrainerSession(owner, w2.b, {
        packageId: pkg, memberId: m.memberId, staffId: w2.trainerA.staffId, profileId: w2.profA, typeId: w2.typeT,
        periodId: w2.perA1, startsAt: at(THU, '10:00'), minutes: 60, accountId: w2.trainerA.accountId, windowId: winA,
      });
    });
    const q = (staffId: string, extra: Record<string, string> = {}) => ({
      ...thuRange, provider_staff_id: staffId, appointment_type_id: w2.typeT, ...extra,
    });

    it("exclude_appointment_id frees the appointment's own range for its provider", async () => {
      const without = await get(w2.manager, 'manager', '/availability', q(w2.trainerA.staffId), w2);
      // 10:00-11:00 is busy: a 60-minute start fits 09:00 and from 11:00, not 09:30..10:30
      expect(windows(without)).toEqual([
        ['2027-01-07T07:00:00Z', '2027-01-07T08:00:00Z'],
        ['2027-01-07T09:00:00Z', '2027-01-07T11:00:00Z'],
      ]);
      const withParam = await get(w2.manager, 'manager', '/availability', q(w2.trainerA.staffId, { exclude_appointment_id: appt }), w2);
      expect(withParam.status).toBe(200);
      // one window 09:00-13:00: 09:30, 10:00 and 10:30 are offered again
      expect(windows(withParam)).toEqual([['2027-01-07T07:00:00Z', '2027-01-07T11:00:00Z']]);
    });

    it('exclude_appointment_id for another provider changes nothing', async () => {
      const plain = await get(w2.manager, 'manager', '/availability', q(w2.trainerB.staffId), w2);
      const withParam = await get(w2.manager, 'manager', '/availability', q(w2.trainerB.staffId, { exclude_appointment_id: appt }), w2);
      expect(withParam.status).toBe(200);
      expect(windows(plain).length).toBeGreaterThan(0);
      expect(windows(withParam)).toEqual(windows(plain));
    });

    it('exclude_appointment_id from a member is INVALID_REQUEST', async () => {
      const res = await avail(w.mA, 'member', {
        provider_staff_id: w.trainerA.staffId,
        appointment_type_id: w.typeT,
        exclude_appointment_id: w.appts.aMine,
      });
      expectProblem(res, 400, 'INVALID_REQUEST');
      expect(res.body['field_errors']).toEqual([{ field: 'exclude_appointment_id', message: expect.any(String) }]);
    });

    it('an unknown exclude_appointment_id is NOT_FOUND', async () => {
      const res = await avail(w.manager, 'manager', {
        provider_staff_id: w.trainerA.staffId,
        appointment_type_id: w.typeT,
        exclude_appointment_id: randomUUID(),
      });
      expectProblem(res, 404, 'NOT_FOUND');
    });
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

  it('membership expiry: windows after the expiry date are omitted; expired before today gives MEMBER_INACTIVE', async () => {
    const fresh = async (expiresOn: string) => {
      const m = await seedMemberActor(w.b);
      await assignTrainer(w.b, m.memberId, w.trainerA.staffId);
      await seedPackage(w.b, m.memberId, { count: 3 });
      await owner`update app.member_records set membership_expires_on = ${expiresOn} where id = ${m.memberId}`;
      return m;
    };
    const q = { provider_staff_id: w.trainerA.staffId, appointment_type_id: w.typeT };
    const mid = await avail(await fresh('2027-01-04'), 'member', q); // Monday is the last day
    const days = new Set(mid.body['data']['free_windows'].map((f: Json) => (f['starts_at'] as string).slice(0, 10)));
    expect([...days]).toEqual(['2027-01-04']);
    expect(mid.body['data']['eligibility']['reason_codes']).not.toContain('MEMBER_INACTIVE');
    const past = await avail(await fresh('2027-01-02'), 'member', q); // expired yesterday
    expect(past.body['data']['free_windows']).toEqual([]);
    expect(past.body['data']['eligibility']['reason_codes']).toContain('MEMBER_INACTIVE');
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

  describe('package expiry is judged per offered start (D115, D135), as the booking command does', () => {
    const range = { from: '2027-01-02T22:00:00Z', to: '2027-01-05T22:00:00Z' }; // Sunday 2027-01-03 .. Tuesday 2027-01-05 local
    const memberWithExpiry = async (expiresOn: string) => {
      const m = await seedMemberActor(w.b);
      await assignTrainer(w.b, m.memberId, w.trainerA.staffId);
      await seedPackage(w.b, m.memberId, { count: 3, expiresOn });
      return m;
    };
    const times = (res: Res) => (res.body['data']['free_windows'] as Json[]).map((f) => [f['starts_at'], f['ends_at']]);

    it('offers no start after the expiry date (inclusive), whatever the date of the request', async () => {
      const m = await memberWithExpiry('2027-01-04'); // Monday
      const res = await avail(m, 'member', { ...range, provider_staff_id: w.trainerA.staffId, appointment_type_id: w.typeT });
      expect(res.body['data']['eligibility']).toMatchObject({ bookable: true, reason_codes: [] });
      // Monday 09:00-12:00 stays (the expiry day is inclusive); Tuesday's windows are after the expiry
      expect(times(res)).toEqual([['2027-01-04T07:00:00Z', '2027-01-04T10:00:00Z']]);
    });

    it('a range wholly after the expiry offers nothing and reports PACKAGE_EXPIRED', async () => {
      const m = await memberWithExpiry('2027-01-03'); // Sunday, which is also the pinned today
      const res = await avail(m, 'member', {
        from: '2027-01-03T22:00:00Z', // Monday local
        to: '2027-01-05T22:00:00Z',
        provider_staff_id: w.trainerA.staffId,
        appointment_type_id: w.typeT,
      });
      expect(res.body['data']['eligibility']).toMatchObject({ bookable: false, reason_codes: ['PACKAGE_EXPIRED'] });
      expect(times(res)).toEqual([]);
    });

    it('a manager asking for a member sees the same rule', async () => {
      const m = await memberWithExpiry('2027-01-04');
      const q = { ...range, member_id: m.memberId, provider_staff_id: w.trainerA.staffId, appointment_type_id: w.typeT };
      const mid = await avail(w.manager, 'manager', q);
      expect(mid.body['data']['eligibility']).toEqual({ bookable: true, reason_codes: [] });
      expect(times(mid)).toEqual([['2027-01-04T07:00:00Z', '2027-01-04T10:00:00Z']]);
      const after = await avail(w.manager, 'manager', { ...q, from: '2027-01-04T22:00:00Z' }); // Tuesday on
      expect(after.body['data']['eligibility']).toMatchObject({ bookable: false, reason_codes: ['PACKAGE_EXPIRED'] });
      expect(times(after)).toEqual([]);
    });
  });

  it("a member's own confirmed appointments are subtracted: no start overlaps them (MEMBER_SELF_BOOKING_OVERLAP)", async () => {
    const m = await seedMemberActor(w.b);
    await assignTrainer(w.b, m.memberId, w.trainerA.staffId);
    await seedPackage(w.b, m.memberId, { count: 3 });
    const meeting = await bookConsultantMeeting(owner, w.b, {
      memberId: m.memberId, staffId: w.consultant.staffId, profileId: w.profC, typeId: w.typeC, periodId: w.perC1,
      startsAt: at(MON, '10:00'), minutes: 30, accountId: w.consultant.accountId,
    });
    try {
      const q = {
        from: '2027-01-03T22:00:00Z', // Monday local
        to: '2027-01-04T22:00:00Z',
        provider_staff_id: w.trainerA.staffId,
        appointment_type_id: w.typeT,
      };
      const res = await avail(m, 'member', q);
      // Monday 09:00-12:00 minus the 10:00-10:30 meeting: the 10:00 start is gone, 10:30 stays
      expect(res.body['data']['free_windows'].map((f: Json) => [f['starts_at'], f['ends_at']])).toEqual([
        ['2027-01-04T07:00:00Z', '2027-01-04T08:00:00Z'],
        ['2027-01-04T08:30:00Z', '2027-01-04T10:00:00Z'],
      ]);
      // staff may book an overlap with the confirmation token, so the staff view is unchanged
      const staff = await avail(w.manager, 'manager', { ...q, member_id: m.memberId });
      expect(staff.body['data']['free_windows'].map((f: Json) => [f['starts_at'], f['ends_at']])).toEqual([
        ['2027-01-04T07:00:00Z', '2027-01-04T10:00:00Z'],
      ]);
      // a cancelled meeting blocks nothing
      await cancelMeeting(meeting);
      const after = await avail(m, 'member', q);
      expect(after.body['data']['free_windows'].map((f: Json) => [f['starts_at'], f['ends_at']])).toEqual([
        ['2027-01-04T07:00:00Z', '2027-01-04T10:00:00Z'],
      ]);
    } finally {
      await deleteAppointment(meeting); // the shared world's calendar tests count every row
    }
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
    // matches the pattern but is not a real instant (C6)
    for (const key of ['from', 'to'] as const) {
      const res = await avail(w.manager, 'manager', { ...q, [key]: '2027-02-30T10:00:00Z' });
      expectProblem(res, 400, 'INVALID_REQUEST');
      expect(res.body['field_errors']).toEqual([{ field: key, message: expect.any(String) }]);
    }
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

describe('GET /availability: published windows follow the current branch hours (C5, D153)', () => {
  it('special hours set after publication clip what is offered', async () => {
    const WED = '2027-01-06';
    await addWindow(w2.b, w2.perA1, w2.trainerA.staffId, at(WED, '06:00'), at(WED, '23:00'));
    const q = { provider_staff_id: w2.trainerA.staffId, appointment_type_id: w2.typeT, ...WEEK };
    const wed = (res: Res) =>
      (res.body['data']['free_windows'] as Json[])
        .filter((f) => (f['starts_at'] as string).startsWith('2027-01-06'))
        .map((f) => [f['starts_at'], f['ends_at']]);
    expect(wed(await get(w2.mA, 'member', '/availability', q, w2))).toEqual([['2027-01-06T04:00:00Z', '2027-01-06T21:00:00Z']]);
    await seedSpecialHours(w2.b, { date: WED, closed: false, windows: [['10:00', '12:00']] });
    expect(wed(await get(w2.mA, 'member', '/availability', q, w2))).toEqual([['2027-01-06T08:00:00Z', '2027-01-06T10:00:00Z']]);
    const asManager = await get(w2.manager, 'manager', '/availability', { ...q, member_id: w2.mA.memberId }, w2);
    expect(wed(asManager)).toEqual([['2027-01-06T08:00:00Z', '2027-01-06T10:00:00Z']]);
  });
});

describe('provider eligibility on reads: active staff with a live grant of the kind (C2)', () => {
  const setState = (staffId: string, state: string) => owner`update app.staff_members set state = ${state} where id = ${staffId}`;
  const setGrant = (staffId: string, role: string, revoked: boolean) =>
    owner`
      update app.staff_role_grants set revoked_at = ${revoked ? new Date() : null}
      where staff_id = ${staffId} and role = ${role} and branch_id = ${w2.b.branchId}`;
  const providers = async (actor: Actor, role: string, q: Record<string, string> = {}) =>
    ids((await get(actor, role, '/providers', { kind: 'trainer', ...q }, w2)).body['data']);
  const avail = (actor: Actor, role: string, q: Record<string, string>) =>
    get(actor, role, '/availability', { ...WEEK, ...q }, w2);

  it('a trainer whose grant is revoked, or who is disabled, drops out of /providers for staff and members', async () => {
    expect(await providers(w2.manager, 'manager')).toContain(w2.trainerA.staffId);
    expect(await providers(w2.mA, 'member')).toEqual([w2.trainerA.staffId]);
    await setGrant(w2.trainerA.staffId, 'trainer', true);
    try {
      expect(await providers(w2.manager, 'manager')).not.toContain(w2.trainerA.staffId);
      expect(await providers(w2.mA, 'member')).toEqual([]);
    } finally {
      await setGrant(w2.trainerA.staffId, 'trainer', false);
    }
    await setState(w2.trainerA.staffId, 'disabled');
    try {
      expect(await providers(w2.manager, 'manager')).not.toContain(w2.trainerA.staffId);
      expect(await providers(w2.mA, 'member')).toEqual([]);
    } finally {
      await setState(w2.trainerA.staffId, 'active');
    }
    expect(await providers(w2.mA, 'member')).toEqual([w2.trainerA.staffId]);
  });

  it('/availability offers no windows for such a trainer: PROVIDER_UNAVAILABLE for staff and members', async () => {
    const q = { provider_staff_id: w2.trainerA.staffId, appointment_type_id: w2.typeT };
    expect((await avail(w2.mA, 'member', q)).status).toBe(200);
    expect((await avail(w2.manager, 'manager', { ...q, member_id: w2.mA.memberId })).status).toBe(200);
    await setGrant(w2.trainerA.staffId, 'trainer', true);
    try {
      expectProblem(await avail(w2.manager, 'manager', { ...q, member_id: w2.mA.memberId }), 422, 'PROVIDER_UNAVAILABLE');
      expectProblem(await avail(w2.mA, 'member', q), 422, 'PROVIDER_UNAVAILABLE');
    } finally {
      await setGrant(w2.trainerA.staffId, 'trainer', false);
    }
    await setState(w2.trainerA.staffId, 'disabled');
    try {
      expectProblem(await avail(w2.manager, 'manager', { ...q, member_id: w2.mA.memberId }), 422, 'PROVIDER_UNAVAILABLE');
      expectProblem(await avail(w2.mA, 'member', q), 422, 'PROVIDER_UNAVAILABLE');
    } finally {
      await setState(w2.trainerA.staffId, 'active');
    }
    expect((await avail(w2.mA, 'member', q)).status).toBe(200);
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

  it('provider_name_in_viewer_language (L16)', async () => {
    const [orig] = await owner`select name_he, name_en from app.staff_members where id = ${w.trainerA.staffId}`;
    await owner`update app.staff_members set name_he = ${'דנה לוי'}, name_en = 'Dana Levi' where id = ${w.trainerA.staffId}`;
    try {
      const providerOf = async (actor: Actor, role: string): Promise<string> => {
        const rows = (await get(actor, role, '/appointments', { view: 'all' })).body['data'] as Json[];
        const mine = rows.find((r) => r['id'] === w.appts.aMine);
        return mine?.['provider']['display_name'];
      };
      expect(await providerOf(w.mA, 'member')).toBe('דנה לוי');
      await owner`update app.app_accounts set preferred_language = 'en' where id = ${w.mA.accountId}`;
      expect(await providerOf(w.mA, 'member')).toBe('Dana Levi');
      // another account, still Hebrew, is not affected by the English request before it
      expect(await providerOf(w.manager, 'manager')).toBe('דנה לוי');
      await owner`update app.staff_members set name_en = null where id = ${w.trainerA.staffId}`;
      expect(await providerOf(w.mA, 'member')).toBe('דנה לוי');
    } finally {
      await owner`update app.app_accounts set preferred_language = 'he' where id = ${w.mA.accountId}`;
      await owner`update app.staff_members set name_he = ${orig!['name_he']}, name_en = ${orig!['name_en']} where id = ${w.trainerA.staffId}`;
    }
  });

  it('appointment_member_first_name_follows_viewer_language (Q1)', async () => {
    const [orig] = await owner`
      select c.id::text as id, c.first_name_he, c.last_name_he, c.first_name_en, c.last_name_en
        from app.customers c join app.member_records m on m.customer_id = c.id where m.id = ${w.mA.memberId}`;
    const customer = orig!['id'] as string;
    await owner`
      update app.customers
         set first_name_he = ${'אנה מריה'}, last_name_he = ${'כהן'}, first_name_en = 'Anna', last_name_en = 'Cohen'
       where id = ${customer}`;
    try {
      const memberOf = async (actor: Actor, role: string): Promise<Json> => {
        const rows = (await get(actor, role, '/appointments', { view: 'all' })).body['data'] as Json[];
        return rows.find((r) => r['id'] === w.appts.aMine)!['member'];
      };
      expect(await memberOf(w.mA, 'member')).toEqual({ id: w.mA.memberId, display_name: 'אנה מריה כהן', first_name: 'אנה מריה' });
      expect(await memberOf(w.manager, 'manager')).toMatchObject({ first_name: 'אנה מריה' });
      expect((await get(w.manager, 'manager', `/appointments/${w.appts.aMine}`)).body['data']['member']).toMatchObject({
        first_name: 'אנה מריה',
      });
      await owner`update app.app_accounts set preferred_language = 'en' where id = ${w.mA.accountId}`;
      expect(await memberOf(w.mA, 'member')).toEqual({ id: w.mA.memberId, display_name: 'Anna Cohen', first_name: 'Anna' });
      // another account, still Hebrew, is not affected
      expect(await memberOf(w.manager, 'manager')).toMatchObject({ first_name: 'אנה מריה' });
    } finally {
      await owner`update app.app_accounts set preferred_language = 'he' where id = ${w.mA.accountId}`;
      await owner`
        update app.customers
           set first_name_he = ${orig!['first_name_he']}, last_name_he = ${orig!['last_name_he']},
               first_name_en = ${orig!['first_name_en']}, last_name_en = ${orig!['last_name_en']}
         where id = ${customer}`;
    }
  });

  it('projects the Appointment for a member without staff-only fields', async () => {
    const [a] = (await get(w.mA, 'member', '/appointments')).body['data'];
    expect(a).toEqual({
      id: w.appts.aMine,
      branch_id: w.b.branchId,
      member: { id: w.mA.memberId, display_name: expect.any(String), first_name: expect.any(String) },
      provider: { staff_id: w.trainerA.staffId, display_name: expect.any(String), kind: 'trainer' },
      type: { id: w.typeT, name_he: expect.any(String), name_en: expect.any(String), color: '#3366CC' },
      colour: { key: 'blue', source: 'default', inherited: 'blue' },
      starts_at: '2027-01-05T08:00:00Z',
      ends_at: '2027-01-05T09:00:00Z',
      duration_minutes: 60,
      status: 'confirmed',
      version: expect.any(Number),
      history: false,
      unfunded_legacy: false,
      credit: { source: 'package', package_id: expect.any(String), package_expired_now: false, returned: false },
      allowed_actions: ['contact'],
      couple_id: null,
      partner_member_id: null,
      partner_display_name: null,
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

  it('after a reassignment the package belongs to the new trainer: the former trainer sees no package fields (D133, C9)', async () => {
    const read = async (actor: Actor, id: string) =>
      ((await get(actor, 'trainer', '/appointments', { view: 'all' }, w2)).body['data'] as Json[]).find((r) => r['id'] === id);
    const before = await read(w2.trainerA, w2.appts.aMine);
    expect(before).toMatchObject({ history: false, credit: { source: 'package', package_id: expect.any(String) } });
    await owner`
      update app.trainer_assignments set valid_until = now() - interval '1 hour'
      where member_id = ${w2.mA.memberId} and valid_until is null`;
    await owner`
      insert into app.trainer_assignments
        (organization_id, branch_id, member_id, trainer_staff_id, valid_from, reason, actor_role)
      values (${w2.b.orgId}, ${w2.b.branchId}, ${w2.mA.memberId}, ${w2.trainerB.staffId},
              now() - interval '1 hour', 'reassigned', 'manager')`;
    const former = await read(w2.trainerA, w2.appts.aMine);
    expect(former).toMatchObject({ history: true, credit: { source: 'package', returned: false } });
    expect(Object.keys(former!['credit']).sort()).toEqual(['returned', 'source']);
    expect(JSON.stringify(former)).not.toContain(before!['credit'].package_id);
    const current = await read(w2.trainerB, w2.appts.aMine);
    expect(current).toMatchObject({
      history: false,
      credit: { source: 'package', package_id: before!['credit'].package_id, package_expired_now: false, returned: false },
    });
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

  it('a paged view=upcoming list keeps the first page as_of: nothing vanishes between pages (C10)', async () => {
    const SUN = '2027-01-03';
    const mx = (await seedMemberActor(w2.b)) as Actor & { memberId: string };
    const my = (await seedMemberActor(w2.b)) as Actor & { memberId: string };
    const px = await seedPackage(w2.b, mx.memberId, { count: 3 });
    const py = await seedPackage(w2.b, my.memberId, { count: 3 });
    // A 10:00-11:00Z with trainer A, B 10:30-10:45Z with trainer B (local = UTC + 2)
    const winA = await addWindow(w2.b, w2.perA1, w2.trainerA.staffId, at(SUN, '12:00'), at(SUN, '13:00'));
    const winB = await addWindow(w2.b, w2.perB1, w2.trainerB.staffId, at(SUN, '12:30'), at(SUN, '12:45'));
    const apptA = await bookTrainerSession(owner, w2.b, {
      packageId: px, memberId: mx.memberId, staffId: w2.trainerA.staffId, profileId: w2.profA, typeId: w2.typeT,
      periodId: w2.perA1, startsAt: at(SUN, '12:00'), minutes: 60, accountId: w2.trainerA.accountId, windowId: winA,
    });
    const apptB = await bookTrainerSession(owner, w2.b, {
      packageId: py, memberId: my.memberId, staffId: w2.trainerB.staffId, profileId: w2.profB, typeId: w2.typeT,
      periodId: w2.perB1, startsAt: at(SUN, '12:30'), minutes: 15, accountId: w2.trainerB.accountId, windowId: winB,
    });
    const range = { from: '2027-01-03T10:00:00Z', to: '2027-01-03T11:00:00Z' };
    const saved = nowIso;
    try {
      nowIso = '2027-01-03T10:40:00Z';
      const first = await get(w2.manager, 'manager', '/appointments', { ...range, limit: '1' }, w2);
      expect(ids(first.body['data'])).toEqual([apptA]);
      expect(first.body['page']).toMatchObject({ has_more: true, as_of: '2027-01-03T10:40:00Z' });
      nowIso = '2027-01-03T10:46:00Z'; // B ended at 10:45
      const second = await get(w2.manager, 'manager', '/appointments', { ...range, limit: '1', cursor: first.body['page'].next_cursor }, w2);
      expect(ids(second.body['data'])).toEqual([apptB]);
      expect(second.body['page']).toMatchObject({ has_more: false, next_cursor: null, as_of: '2027-01-03T10:40:00Z' });
      // a fresh list at the later time no longer has it
      const fresh = await get(w2.manager, 'manager', '/appointments', { ...range }, w2);
      expect(ids(fresh.body['data'])).toEqual([apptA]);
    } finally {
      nowIso = saved;
    }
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
