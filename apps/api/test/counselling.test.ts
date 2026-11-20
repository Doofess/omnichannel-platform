import { randomUUID } from 'node:crypto';
import { Temporal } from 'temporal-polyfill';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner, roleUrl } from '../../../tests/integration/db/support/db.js';
import {
  assignConsultant,
  assignTrainer,
  bookConsultantMeeting,
  fundByOverride,
  seedMemberActor,
  seedPackage,
  seedPeriod,
  seedStaffActor,
  type Actor,
} from '../../../tests/integration/db/support/fixtures.js';
import { createDb } from '../src/db/client.js';
import { processOutbox } from '../src/worker/outbox.js';
import { addProfile, at, SUNDAY, seedBookingWorld, type BookingWorld, type MemberPerson, type Person } from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';

// Plan 21, Task 5: fitness counselling (a consultant meeting) funded by counselling packages, over HTTP against the real
// database. The API clock is pinned to Sunday 2027-01-03 08:30 local; the outbox worker runs with its own clock, after it.

const API_NOW = '2027-01-03T06:30:00Z';
const { app, db } = testApp({ now: () => new Date(API_NOW) });
const wdb = createDb(roleUrl('app_worker_authenticator', 'local-only-worker'), { max: 6 });
const workerNow = Temporal.Instant.from('2027-01-03T06:40:00Z');
const clock = async (): Promise<Temporal.Instant> => workerNow;

let w: BookingWorld;
let consultant2: Person;
let profC2: string;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };
const WED = '2027-01-06';
const THU = '2027-01-07';

beforeAll(async () => {
  w = await seedBookingWorld();
  consultant2 = (await seedStaffActor(w.b, 'consultant', { write: true })) as Person;
  profC2 = await addProfile(w.b, consultant2.staffId, 'consultant');
  await seedPeriod(w.b, profC2, SUNDAY); // draft, no template: the branch hours apply
  await owner`update app.outbox_events set state = 'processed', processed_at = now() where branch_id = ${w.b.branchId}::uuid`;
}, 180_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
  await wdb.$client.end({ timeout: 1 });
});

// ------------------------------------------------------------------------------------------------------ fixtures

const hhmm = (h: number, m = 0): string => `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
let slotCounter = 0;
/** A fresh half-hour start on Wednesday: 08:00, 08:30, ... (neither consultant is ever booked twice at one time). */
function slot(): string {
  const i = slotCounter++;
  const j = i % 30; // 08:00 to 22:30; the next thirty starts move to Thursday
  return at(i < 30 ? WED : THU, hhmm(8 + Math.floor(j / 2), (j % 2) * 30));
}

type Seeded = MemberPerson & { pkg: string | null; personalPkg: string };
/** A member with a counselling package of `count` (null: none), a personal package, and `consultant` as the assigned consultant. */
async function newMember(
  opts: { count?: number | null; expiresOn?: string; consultant?: Person | null } = {},
): Promise<Seeded> {
  const m = (await seedMemberActor(w.b)) as MemberPerson;
  await assignTrainer(w.b, m.memberId, w.trainerA.staffId);
  const personalPkg = await seedPackage(w.b, m.memberId, { count: 3 });
  const count = opts.count === undefined ? 3 : opts.count;
  const pkg =
    count === null
      ? null
      : await seedPackage(w.b, m.memberId, { count, kind: 'counselling', ...(opts.expiresOn ? { expiresOn: opts.expiresOn } : {}) });
  const assigned = opts.consultant === undefined ? w.consultant : opts.consultant;
  if (assigned !== null) await assignConsultant(w.b, m.memberId, assigned.staffId);
  return Object.assign(m, { pkg, personalPkg });
}

/** An old manager-override-funded counselling meeting (a funded, not legacy, meeting), seeded as the db owner: the API creates none now (D303). */
async function overrideMeeting(m: { memberId: string }): Promise<string> {
  return (await owner.begin(async (tx) => {
    const id = randomUUID();
    const startsAt = slot();
    await tx`
      insert into app.appointments
        (id, organization_id, branch_id, member_id, provider_staff_id, provider_profile_id, appointment_type_id, kind,
         starts_at, ends_at, availability_period_id, type_name_he_snapshot, type_name_en_snapshot, color_snapshot,
         duration_minutes, created_by_account_id, created_by_staff_id, created_by_role, unfunded_legacy)
      select ${id}, ${w.b.orgId}, ${w.b.branchId}, ${m.memberId}, ${w.consultant.staffId}, ${w.profC}, t.id, t.kind,
             ${startsAt}::timestamptz, ${startsAt}::timestamptz + interval '30 minutes', ${w.perC1}, t.name_he, t.name_en, t.color, 30,
             ${w.manager.accountId}, ${w.manager.staffId}, 'manager', false
      from app.appointment_types t where t.id = ${w.typeC}`;
    await fundByOverride(tx, w.b, m.memberId, id, w.manager);
    return id;
  })) as string;
}

async function http(method: string, path: string, actor: Actor, role: string, body?: Json): Promise<Res> {
  const res = await app.request(`/api/v1/branches/${w.b.branchId}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${await tokenFor(actor)}`,
      'x-acting-role': role,
      ...(body === undefined ? {} : { 'content-type': 'application/json', 'idempotency-key': randomUUID() }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as Json };
}
function expectProblem(res: Res, status: number, code: string): void {
  expect({ status: res.status, code: res.body['code'] }).toEqual({ status, code });
}
const meetingBody = (m: { memberId: string }, startsAt = slot(), extra: Json = {}): Json => ({
  member_id: m.memberId,
  provider_staff_id: w.consultant.staffId,
  appointment_type_id: w.typeC,
  starts_at: startsAt,
  ...extra,
});
const book = (who: Actor, role: string, body: Json): Promise<Res> => http('POST', '/appointments', who, role, body);
async function bookOk(who: Actor, role: string, body: Json): Promise<Json> {
  const res = await book(who, role, body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body['data'] as Json;
}
const cancel = (id: string, who: Actor, role: string, body: Json, version = 1): Promise<Res> =>
  http('POST', `/appointments/${id}/cancel`, who, role, { expected_version: version, confirmed: true, reason: 'member asked', ...body });

const used = async (pkg: string): Promise<number> =>
  (await owner`select used::int as used from app.workout_packages where id = ${pkg}`)[0]!['used'] as number;
const ledgerOf = (appointmentId: string) =>
  owner`
    select entry_kind, delta::int as delta, package_id::text as package_id, override_id::text as override_id, actor_role
    from app.credit_ledger where appointment_id = ${appointmentId} order by created_at, id`;
const memberVersion = async (memberId: string): Promise<number> =>
  (await owner`select version::int as v from app.member_records where id = ${memberId}`)[0]!['v'] as number;

// =============================================================================================================
describe('booking a counselling meeting', () => {
  it('receptionist books counselling and one session is used', async () => {
    const m = await newMember();
    const a = await bookOk(w.receptionist, 'receptionist', meetingBody(m));
    expect(a).toMatchObject({
      provider: { kind: 'consultant' },
      created_by: { role: 'receptionist' },
      unfunded_legacy: false,
      credit: { source: 'package', package_id: m.pkg, returned: false },
    });
    expect(await used(m.pkg!)).toBe(1);
    expect(await used(m.personalPkg)).toBe(0);
    expect(await ledgerOf(a['id'])).toEqual([
      { entry_kind: 'consume', delta: -1, package_id: m.pkg, override_id: null, actor_role: 'receptionist' },
    ]);
    const events = await owner`select payload from app.outbox_events where aggregate_id = ${a['id']}`;
    expect(events).toHaveLength(1);
    expect(events[0]!['payload']).toMatchObject({ funded_by: 'package', usable_after: 2 });
  });

  it('consultant books counselling for another consultant', async () => {
    const m = await newMember({ consultant: consultant2 });
    const a = await bookOk(w.consultant, 'consultant', {
      ...meetingBody(m),
      provider_staff_id: consultant2.staffId,
    });
    expect(a).toMatchObject({ provider: { staff_id: consultant2.staffId }, created_by: { role: 'consultant' }, unfunded_legacy: false });
    expect(await used(m.pkg!)).toBe(1);
    expect((await ledgerOf(a['id']))[0]).toMatchObject({ entry_kind: 'consume', actor_role: 'consultant' });
  });

  it('member cannot book counselling', async () => {
    const m = await newMember();
    const res = await book(m, 'member', {
      provider_staff_id: w.consultant.staffId,
      appointment_type_id: w.typeC,
      starts_at: slot(),
    });
    expectProblem(res, 403, 'FORBIDDEN');
    expect(await used(m.pkg!)).toBe(0);
  });

  it('zero sessions: NO_CREDIT for a receptionist and a manager alike (the override is gone, D303); credit_override is an unknown field', async () => {
    const m = await newMember({ count: 1 });
    await bookOk(w.receptionist, 'receptionist', meetingBody(m)); // the one session
    expectProblem(await book(w.receptionist, 'receptionist', meetingBody(m)), 422, 'NO_CREDIT');
    expectProblem(await book(w.manager, 'manager', meetingBody(m)), 422, 'NO_CREDIT');
    for (const [who, role] of [[w.receptionist, 'receptionist'], [w.manager, 'manager']] as const) {
      const res = await book(who, role, meetingBody(m, slot(), { credit_override: { reason: 'goodwill' } }));
      expectProblem(res, 400, 'INVALID_REQUEST');
      expect(res.body['field_errors']).toEqual([{ field: 'credit_override', message: 'Unknown field.' }]);
    }
    const left = await owner`select count(*)::int as n from app.appointments where member_id = ${m.memberId}`;
    expect(left[0]!['n']).toBe(1); // the refused bookings left nothing behind
    expect(await used(m.pkg!)).toBe(1);
  });

  it('expired counselling package gives PACKAGE_EXPIRED', async () => {
    const m = await newMember({ expiresOn: '2027-01-01' });
    expectProblem(await book(w.receptionist, 'receptionist', meetingBody(m)), 422, 'PACKAGE_EXPIRED');
    expect(await used(m.pkg!)).toBe(0);
  });

  it('a personal package does not fund counselling', async () => {
    const m = await newMember({ count: null });
    expectProblem(await book(w.receptionist, 'receptionist', meetingBody(m)), 422, 'NO_CREDIT');
    expect(await used(m.personalPkg)).toBe(0);
  });

  it('no assigned consultant gives CONSULTANT_REQUIRED', async () => {
    const m = await newMember({ consultant: null });
    expectProblem(await book(w.receptionist, 'receptionist', meetingBody(m)), 409, 'CONSULTANT_REQUIRED');
    expect(await used(m.pkg!)).toBe(0);
  });

  it('other consultant needs other_consultant_confirmed', async () => {
    const m = await newMember({ consultant: consultant2 });
    const start = slot();
    const first = await book(w.receptionist, 'receptionist', meetingBody(m, start));
    expectProblem(first, 409, 'CONSULTANT_CONFIRMATION_REQUIRED');
    expect(first.body['assigned_consultant']).toEqual({
      staff_id: consultant2.staffId,
      display_name: `staff-${consultant2.staffId}`,
    });
    expect(await used(m.pkg!)).toBe(0);
    const second = await book(w.receptionist, 'receptionist', meetingBody(m, start, { other_consultant_confirmed: true }));
    expect(second.status, JSON.stringify(second.body)).toBe(201);
    expect(second.body['data']['provider']['staff_id']).toBe(w.consultant.staffId);
    expect(await used(m.pkg!)).toBe(1);
  });

  it('other_consultant_confirmed is false-proof: only true is accepted', async () => {
    const m = await newMember();
    const res = await book(w.receptionist, 'receptionist', meetingBody(m, slot(), { other_consultant_confirmed: false }));
    expect(res.status).toBe(400);
    expect(res.body['code']).toBe('INVALID_REQUEST');
  });
});

// =============================================================================================================
describe('cancelling a counselling meeting', () => {
  it('cancel with return gives the session back to its package', async () => {
    const m = await newMember();
    const a = await bookOk(w.receptionist, 'receptionist', meetingBody(m));
    expect(await used(m.pkg!)).toBe(1);
    const res = await cancel(a['id'], w.receptionist, 'receptionist', { return_credit: true });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({ status: 'cancelled', credit: { source: 'package', returned: true } });
    expect(await used(m.pkg!)).toBe(0);
    expect((await ledgerOf(a['id'])).map((l) => [l['entry_kind'], l['delta'], l['package_id']])).toEqual([
      ['consume', -1, m.pkg],
      ['return', 1, m.pkg],
    ]);
  });

  it('cancel without return keeps it used', async () => {
    const m = await newMember();
    const a = await bookOk(w.receptionist, 'receptionist', meetingBody(m));
    const res = await cancel(a['id'], w.receptionist, 'receptionist', { return_credit: false });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({ status: 'cancelled', credit: { returned: false } });
    expect(await used(m.pkg!)).toBe(1);
    expect(await ledgerOf(a['id'])).toHaveLength(1);
  });

  it('a funded meeting needs the return choice', async () => {
    const m = await newMember();
    const a = await bookOk(w.receptionist, 'receptionist', meetingBody(m));
    const res = await cancel(a['id'], w.receptionist, 'receptionist', {});
    expect(res.status).toBe(400);
    expect(res.body['code']).toBe('INVALID_REQUEST');
    expect(await used(m.pkg!)).toBe(1);
  });

  it('cancelling an override returns nothing', async () => {
    const m = await newMember({ count: 1 });
    await bookOk(w.receptionist, 'receptionist', meetingBody(m));
    const a = { id: await overrideMeeting(m) };
    const res = await cancel(a['id'], w.manager, 'manager', { return_credit: false });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({ status: 'cancelled', credit: { source: 'manager_override', returned: true } });
    expect(await used(m.pkg!)).toBe(1); // no session was added to the package
    expect((await ledgerOf(a['id'])).map((l) => [l['entry_kind'], l['package_id']])).toEqual([
      ['override_consume', null],
      ['override_return', null],
    ]);
  });

  it.each([
    ['receptionist', () => w.receptionist],
    ['consultant', () => w.consultant],
  ] as const)('a %s cancels a manager override-funded meeting and nothing returns to a package', async (role, who) => {
    const m = await newMember({ count: 1 });
    await bookOk(w.receptionist, 'receptionist', meetingBody(m));
    const a = { id: await overrideMeeting(m) };
    const res = await cancel(a['id'], who(), role, { return_credit: false });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({ status: 'cancelled', credit: { source: 'manager_override', returned: true } });
    expect(await used(m.pkg!)).toBe(1); // D148: the override is reversed, no session is added
    expect((await ledgerOf(a['id'])).map((l) => [l['entry_kind'], l['package_id'], l['actor_role']])).toEqual([
      ['override_consume', null, 'manager'],
      ['override_return', null, role],
    ]);
  });

  it('legacy meeting cancels without a return choice', async () => {
    const m = (await seedMemberActor(w.b)) as MemberPerson;
    const id = await bookConsultantMeeting(owner, w.b, {
      memberId: m.memberId, staffId: w.consultant.staffId, profileId: w.profC, typeId: w.typeC, periodId: w.perC1,
      startsAt: slot(), minutes: 30, accountId: w.consultant.accountId,
    });
    const read = await http('GET', `/appointments/${id}`, w.receptionist, 'receptionist');
    expect(read.body['data']).toMatchObject({ unfunded_legacy: true });
    expect(read.body['data']).not.toHaveProperty('credit');
    const withChoice = await cancel(id, w.receptionist, 'receptionist', { return_credit: true });
    expect(withChoice.status).toBe(400);
    const res = await cancel(id, w.receptionist, 'receptionist', {});
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({ status: 'cancelled', unfunded_legacy: true });
    expect(await ledgerOf(id)).toHaveLength(0);
  });
});

// =============================================================================================================
describe('GET /availability for a counselling type', () => {
  const availability = (who: Actor, role: string, memberId: string): Promise<Res> =>
    http(
      'GET',
      `/availability?${new URLSearchParams({
        provider_staff_id: w.consultant.staffId,
        appointment_type_id: w.typeC,
        member_id: memberId,
        from: '2027-01-06T00:00:00Z',
        to: '2027-01-07T00:00:00Z',
      }).toString()}`,
      who,
      role,
    );

  it('offers the windows and is bookable for a member with sessions left', async () => {
    const m = await newMember();
    const res = await availability(w.receptionist, 'receptionist', m.memberId);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']['eligibility']).toMatchObject({ bookable: true, reason_codes: [] });
    expect(res.body['data']['free_windows'].length).toBeGreaterThan(0);
  });

  it('reports NO_CREDIT when the counselling package is used up, as booking does', async () => {
    const m = await newMember({ count: 1 });
    await bookOk(w.receptionist, 'receptionist', meetingBody(m));
    const res = await availability(w.receptionist, 'receptionist', m.memberId);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']['eligibility']).toMatchObject({ bookable: false, reason_codes: ['NO_CREDIT'] });
  });

  it('reports NO_CREDIT for a member whose only package is personal', async () => {
    const m = await newMember({ count: null });
    const res = await availability(w.receptionist, 'receptionist', m.memberId);
    expect(res.body['data']['eligibility']).toMatchObject({ bookable: false, reason_codes: ['NO_CREDIT'] });
  });

  it('reports PACKAGE_EXPIRED for an expired counselling package, as booking does', async () => {
    const m = await newMember({ expiresOn: '2027-01-01' });
    const res = await availability(w.receptionist, 'receptionist', m.memberId);
    expect(res.body['data']['eligibility']).toMatchObject({ bookable: false, reason_codes: ['PACKAGE_EXPIRED'] });
  });

  it('reports CONSULTANT_REQUIRED for a member without an assigned consultant, as booking does', async () => {
    const m = await newMember({ consultant: null });
    const res = await availability(w.receptionist, 'receptionist', m.memberId);
    expect(res.body['data']['eligibility']).toMatchObject({ bookable: false, reason_codes: ['CONSULTANT_REQUIRED'] });
  });
});

// =============================================================================================================
describe('counselling notices', () => {
  const run = () => processOutbox(wdb, clock, randomUUID(), 50, { branchId: w.b.branchId });
  async function drain(): Promise<void> {
    for (let i = 0; i < 3; i++) expect(await run()).toMatchObject({ failed: 0 });
  }
  const lowOf = (memberId: string) =>
    owner`
      select template_key, template_args from app.notification_inbox
      where recipient_member_id = ${memberId} and template_key = 'counselling_low' order by created_at, id`;

  it('counselling_low at 1 and 0', async () => {
    const m = await newMember({ count: 3 });
    await bookOk(w.receptionist, 'receptionist', meetingBody(m)); // 2 left: nothing to say
    await drain();
    expect(await lowOf(m.memberId)).toHaveLength(0);
    await bookOk(w.receptionist, 'receptionist', meetingBody(m)); // 1 left
    await drain();
    await bookOk(w.receptionist, 'receptionist', meetingBody(m)); // 0 left
    await drain();
    const rows = await lowOf(m.memberId);
    expect(rows.map((r) => [r['template_key'], r['template_args']])).toEqual([
      ['counselling_low', { usable: 1 }],
      ['counselling_low', { usable: 0 }],
    ]);
    // the personal credit notices are not used for counselling
    const other = await owner`
      select template_key from app.notification_inbox
      where recipient_member_id = ${m.memberId} and template_key in ('credit_low_1', 'credit_low_0')`;
    expect(other).toHaveLength(0);
  });

  it('the cancel notice carries the credit outcome of a funded meeting', async () => {
    const m = await newMember();
    const a = await bookOk(w.receptionist, 'receptionist', meetingBody(m));
    expect((await cancel(a['id'], w.receptionist, 'receptionist', { return_credit: true })).status).toBe(200);
    await drain();
    const rows = await owner`
      select template_args from app.notification_inbox
      where target_id = ${a['id']} and template_key = 'appointment_cancelled'`;
    expect(rows).toHaveLength(1);
    expect(rows[0]!['template_args']).toMatchObject({ appointment_kind: 'consultant_meeting', credit_outcome: 'returned' });
  });
});

// =============================================================================================================
describe('counselling packages and the member card', () => {
  it('receptionist creates counselling package, gets FORBIDDEN for personal', async () => {
    const m = await newMember({ count: null });
    const version = await memberVersion(m.memberId);
    const personal = await http('POST', `/members/${m.memberId}/packages`, w.receptionist, 'receptionist', {
      kind: 'personal', count: 5, expected_member_version: version,
    });
    expectProblem(personal, 403, 'FORBIDDEN');
    const implicit = await http('POST', `/members/${m.memberId}/packages`, w.receptionist, 'receptionist', {
      count: 5, expected_member_version: version,
    });
    expectProblem(implicit, 403, 'FORBIDDEN');
    const res = await http('POST', `/members/${m.memberId}/packages`, w.receptionist, 'receptionist', {
      kind: 'counselling', count: 5, expected_member_version: version,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body['data']['package']).toMatchObject({ kind: 'counselling', count: 5, used: 0, remaining: 5, couple_purchase_id: null });
    expect(res.body['data']['member']).toMatchObject({
      counselling_credit: { available: 5, expired_unused: 0, override_consumptions: 0, bought: true },
      credit: null,
      couples_credit: null,
    });
    const ledger = await owner`
      select entry_kind, delta::int as delta, actor_role from app.credit_ledger
      where package_id = ${res.body['data']['package']['id']}`;
    expect(ledger).toEqual([{ entry_kind: 'opening', delta: 5, actor_role: 'receptionist' }]);
    // a counselling entry takes no trainer and does not make the first-trainer rule apply
    const tooMany = await http('POST', `/members/${m.memberId}/packages`, w.receptionist, 'receptionist', {
      kind: 'counselling', count: 5, first_trainer_staff_id: w.trainerA.staffId, expected_member_version: await memberVersion(m.memberId),
    });
    expect(tooMany.status).toBe(400);
  });

  it('counselling add bumps the member version', async () => {
    const m = await newMember({ count: null });
    const version = await memberVersion(m.memberId);
    const body = { kind: 'counselling', count: 3, expected_member_version: version };
    const res = await http('POST', `/members/${m.memberId}/packages`, w.receptionist, 'receptionist', body);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body['data']['member']['version']).toBe(version + 1);
    expect(await memberVersion(m.memberId)).toBe(version + 1);
    const again = await http('POST', `/members/${m.memberId}/packages`, w.receptionist, 'receptionist', body);
    expectProblem(again, 409, 'VERSION_CONFLICT');
    const [row] = await owner<{ n: number }[]>`select count(*)::int as n from app.workout_packages where member_id = ${m.memberId} and kind = 'counselling'`;
    expect(row?.n).toBe(1);
  });

  it('a trainer cannot enter a counselling package; a consultant and a manager can', async () => {
    const m = await newMember({ count: null });
    for (const [who, role, status] of [
      [w.trainerA, 'trainer', 403],
      [w.consultant, 'consultant', 201],
      [w.manager, 'manager', 201],
    ] as const) {
      const res = await http('POST', `/members/${m.memberId}/packages`, who, role, {
        kind: 'counselling', count: 2, expected_member_version: await memberVersion(m.memberId),
      });
      expect(res.status, JSON.stringify(res.body)).toBe(status);
    }
  });

  it('receptionist reads the counselling packages of a member and nothing else', async () => {
    const m = await newMember();
    const res = await http('GET', `/members/${m.memberId}/packages`, w.receptionist, 'receptionist');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data'].map((p: Json) => p['kind'])).toEqual(['counselling']);
    const trainer = await http('GET', `/members/${m.memberId}/packages`, w.trainerA, 'trainer');
    expect(trainer.body['data'].map((p: Json) => p['kind'])).toEqual(['personal']);
  });

  it('member projection shows counselling_credit to receptionist and null to trainer', async () => {
    const m = await newMember({ count: 3, consultant: consultant2 });
    const asReceptionist = await http('GET', `/members/${m.memberId}`, w.receptionist, 'receptionist');
    expect(asReceptionist.body['data']).toMatchObject({
      counselling_credit: { available: 3, expired_unused: 0, override_consumptions: 0, bought: true },
      credit: null,
      couples_credit: null,
      assigned_consultant: { staff_id: consultant2.staffId, display_name: `staff-${consultant2.staffId}` },
    });
    const asTrainer = await http('GET', `/members/${m.memberId}`, w.trainerA, 'trainer');
    expect(asTrainer.body['data']).toMatchObject({ counselling_credit: null, credit: { available: 3 } });
    const asConsultant = await http('GET', `/members/${m.memberId}`, w.consultant, 'consultant');
    expect(asConsultant.body['data']).toMatchObject({ counselling_credit: { available: 3 }, credit: { available: 3 } });
    const asMember = await http('GET', `/members/${m.memberId}`, m, 'member');
    expect(asMember.body['data']).toMatchObject({ counselling_credit: { available: 3 }, credit: { available: 3 } });
    const none = await newMember({ count: null, consultant: null });
    const bare = await http('GET', `/members/${none.memberId}`, w.manager, 'manager');
    expect(bare.body['data']).toMatchObject({ counselling_credit: { available: 0 }, assigned_consultant: null });
  });

  it('an override on a counselling meeting counts as a counselling override only', async () => {
    const m = await newMember({ count: 1 });
    await bookOk(w.receptionist, 'receptionist', meetingBody(m));
    await overrideMeeting(m);
    const res = await http('GET', `/members/${m.memberId}`, w.manager, 'manager');
    expect(res.body['data']).toMatchObject({
      counselling_credit: { available: 0, override_consumptions: 1 },
      credit: { override_consumptions: 0 },
      couples_credit: { override_consumptions: 0 },
    });
  });
});
