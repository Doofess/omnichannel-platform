import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  assignConsultant,
  bookTrainerSession,
  seedMemberActor,
  seedPackage,
  seedStaffActor,
  type Actor,
} from '../../../tests/integration/db/support/fixtures.js';
import { addWindow, assignTrainer, at, seedBookingWorld, type BookingWorld, type MemberPerson, type Person } from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';

// Plan 30, Task 4: the new manager-family roles over HTTP. Time is pinned to Sunday 2027-01-03 08:00 local.

const nowIso = '2027-01-03T06:00:00Z';
const { app, db } = testApp({ now: () => new Date(nowIso) });
let w: BookingWorld;
let vice: Person;
let fitness: Person;
let pastWindow = '';

beforeAll(async () => {
  w = await seedBookingWorld();
  vice = (await seedStaffActor(w.b, 'vice_manager', { write: true })) as Person;
  fitness = (await seedStaffActor(w.b, 'fitness_manager', { write: true })) as Person;
  pastWindow = await addWindow(w.b, w.perA0, w.trainerA.staffId, at('2026-12-29', '08:00'), at('2026-12-29', '20:00'));
}, 120_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };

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

type Seeded = MemberPerson & { pkg: string };
async function newMember(): Promise<Seeded> {
  const m = (await seedMemberActor(w.b)) as MemberPerson;
  await assignTrainer(w.b, m.memberId, w.trainerA.staffId);
  return Object.assign(m, { pkg: await seedPackage(w.b, m.memberId, { count: 3 }) });
}
const used = async (pkg: string): Promise<number> =>
  (await owner`select used::int as used from app.workout_packages where id = ${pkg}`)[0]!['used'] as number;

// Trainer A's draft week (Mon 2027-01-11 09:00-12:00 from the template): one fresh hour per call, staff may book drafts.
let hour = 9;
function workoutBody(m: { memberId: string }): Json {
  return {
    member_id: m.memberId,
    provider_staff_id: w.trainerA.staffId,
    appointment_type_id: w.typeT,
    starts_at: at('2027-01-11', `${String(hour++).padStart(2, '0')}:00`),
  };
}
const cancelBody = (version: number, extra: Json = {}): Json => ({ expected_version: version, confirmed: true, reason: 'member is ill', ...extra });

describe('vice_manager', () => {
  it('books a workout and cancels it without returning the credit', async () => {
    const m = await newMember();
    const booked = await http('POST', '/appointments', vice, 'vice_manager', workoutBody(m));
    expect(booked.status, JSON.stringify(booked.body)).toBe(201);
    expect(await used(m.pkg)).toBe(1);
    const id = booked.body['data']['id'] as string;
    const res = await http('POST', `/appointments/${id}/cancel`, vice, 'vice_manager', cancelBody(1, { return_credit: false }));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({ status: 'cancelled', credit: { source: 'package', returned: false } });
    expect(await used(m.pkg)).toBe(1);
  });

  it('cancelling a workout with return_credit true is 403 FORBIDDEN and nothing changes', async () => {
    const m = await newMember();
    const booked = await http('POST', '/appointments', vice, 'vice_manager', workoutBody(m));
    const id = booked.body['data']['id'] as string;
    const res = await http('POST', `/appointments/${id}/cancel`, vice, 'vice_manager', cancelBody(1, { return_credit: true }));
    expectProblem(res, 403, 'FORBIDDEN');
    expect(await used(m.pkg)).toBe(1);
    const [row] = await owner`select status, version::int as version from app.appointments where id = ${id}`;
    expect(row).toMatchObject({ status: 'confirmed', version: 1 });
  });

  it('may not use the zero-credit override (branch manager, area manager and chain admin only, until plan 32)', async () => {
    const m = (await seedMemberActor(w.b)) as MemberPerson;
    await assignTrainer(w.b, m.memberId, w.trainerA.staffId);
    const res = await http('POST', '/appointments', vice, 'vice_manager', { ...workoutBody(m), credit_override: { reason: 'one-off' } });
    expectProblem(res, 403, 'FORBIDDEN');
  });
});

describe('fitness_manager', () => {
  it('moves a session after its start (D141, D304) and an audit row records it', async () => {
    const m = await newMember();
    const id = await bookTrainerSession(owner, w.b, {
      packageId: m.pkg, memberId: m.memberId, staffId: w.trainerA.staffId, profileId: w.profA, typeId: w.typeT,
      periodId: w.perA0, startsAt: at('2026-12-29', '10:00'), windowId: pastWindow, minutes: 60,
      accountId: w.trainerA.accountId,
    });
    const res = await http('POST', `/appointments/${id}/move`, fitness, 'fitness_manager', {
      starts_at: at('2026-12-29', '12:00'), expected_version: 1, confirmed: false, reason: 'wrong day entered',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const audit = await owner`select action, actor_role from app.audit_log where subject_id = ${id}`;
    expect(audit.map((r) => ({ action: r['action'], actor_role: r['actor_role'] }))).toEqual([
      { action: 'appointment_moved_after_start', actor_role: 'fitness_manager' },
    ]);
  });

  it('cannot change member activity: 403 FORBIDDEN', async () => {
    const m = await newMember();
    const res = await http('POST', `/members/${m.memberId}/activity`, fitness, 'fitness_manager', {
      active: false, expected_version: 1, reason: 'left the gym',
    });
    expectProblem(res, 403, 'FORBIDDEN');
  });
});

describe('receptionist', () => {
  it('cancelling a counselling meeting with return_credit true still works (ruling 11)', async () => {
    const m = (await seedMemberActor(w.b)) as MemberPerson;
    const pkg = await seedPackage(w.b, m.memberId, { count: 3, kind: 'counselling' });
    await assignConsultant(w.b, m.memberId, w.consultant.staffId);
    const booked = await http('POST', '/appointments', w.receptionist, 'receptionist', {
      member_id: m.memberId,
      provider_staff_id: w.consultant.staffId,
      appointment_type_id: w.typeC,
      starts_at: at('2027-01-06', '10:00'),
    });
    expect(booked.status, JSON.stringify(booked.body)).toBe(201);
    expect(await used(pkg)).toBe(1);
    const id = booked.body['data']['id'] as string;
    const res = await http('POST', `/appointments/${id}/cancel`, w.receptionist, 'receptionist', cancelBody(1, { return_credit: true }));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await used(pkg)).toBe(0);
  });
});
