import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import { assignConsultant, seedMemberActor, seedStaffActor, type Actor } from '../../../tests/integration/db/support/fixtures.js';
import { addProfile, assignTrainer, seedBookingWorld, type BookingWorld, type MemberPerson, type Person } from './support/booking.js';
import { priceIdOf } from './support/prices.js';
import { testApp, tokenFor } from './support/harness.js';

// D499 review: a member is not moved to a trainer or consultant whose access to the branch is off (409
// PROVIDER_ACCESS_OFF). Taking the assignment away, or moving the member away from an off person, stays allowed.

const { app, db } = testApp({ now: () => new Date('2027-01-03T06:00:00Z') });
let w: BookingWorld;
let trainerOff: Person;
let consultantOff: Person;
let consultantOn: Person;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };

async function switchOffRow(who: Person): Promise<void> {
  await owner`insert into app.staff_branch_access_off (organization_id, branch_id, staff_id)
              values (${w.b.orgId}, ${w.b.branchId}, ${who.staffId})`;
}

beforeAll(async () => {
  w = await seedBookingWorld();
  trainerOff = (await seedStaffActor(w.b, 'trainer', { write: true })) as Person;
  await addProfile(w.b, trainerOff.staffId, 'trainer');
  consultantOff = (await seedStaffActor(w.b, 'consultant', { write: true })) as Person;
  consultantOn = (await seedStaffActor(w.b, 'consultant', { write: true })) as Person;
  await switchOffRow(trainerOff);
  await switchOffRow(consultantOff);
}, 120_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

async function post(actor: Actor, role: string, path: string, body: Record<string, unknown>): Promise<Res> {
  const res = await app.request(`/api/v1/branches/${w.b.branchId}/${path}`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${await tokenFor(actor)}`,
      'x-acting-role': role,
      'content-type': 'application/json',
      'idempotency-key': randomUUID(),
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Json };
}
const versionOf = async (memberId: string): Promise<number> =>
  (await owner`select version::int as v from app.member_records where id = ${memberId}`)[0]!['v'] as number;
const newMember = async (): Promise<MemberPerson> => (await seedMemberActor(w.b)) as MemberPerson;
const reassignTrainer = async (m: MemberPerson, trainer: string): Promise<Res> =>
  post(w.consultant, 'consultant', `members/${m.memberId}/trainer-assignments`, {
    trainer_staff_id: trainer, expected_member_version: await versionOf(m.memberId), reason: 'a new trainer',
  });
const reassignConsultant = async (m: MemberPerson, consultant: string): Promise<Res> =>
  post(w.receptionist, 'receptionist', `members/${m.memberId}/consultant-assignments`, {
    consultant_staff_id: consultant, expected_member_version: await versionOf(m.memberId), reason: 'a new consultant',
  });
const trainerRows = (memberId: string) => owner`
  select trainer_staff_id::text as trainer, valid_until from app.trainer_assignments where member_id = ${memberId} order by valid_from`;
const consultantRows = (memberId: string) => owner`
  select consultant_staff_id::text as consultant, valid_until from app.consultant_assignments where member_id = ${memberId} order by valid_from`;

describe('trainer reassignment', () => {
  it('to an off trainer is 409 PROVIDER_ACCESS_OFF, and nothing changes', async () => {
    const m = await newMember();
    await assignTrainer(w.b, m.memberId, w.trainerA.staffId);
    const res = await reassignTrainer(m, trainerOff.staffId);
    expect({ status: res.status, code: res.body['code'] }, JSON.stringify(res.body)).toEqual({ status: 409, code: 'PROVIDER_ACCESS_OFF' });
    const rows = await trainerRows(m.memberId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ trainer: w.trainerA.staffId, valid_until: null });
  });

  it('a first assignment to an off trainer is refused too', async () => {
    const m = await newMember();
    const res = await reassignTrainer(m, trainerOff.staffId);
    expect(res.status, JSON.stringify(res.body)).toBe(409);
    expect(res.body['code']).toBe('PROVIDER_ACCESS_OFF');
    expect(await trainerRows(m.memberId)).toHaveLength(0);
  });

  it('away from an off trainer to an on trainer is allowed', async () => {
    const m = await newMember();
    await assignTrainer(w.b, m.memberId, trainerOff.staffId);
    const res = await reassignTrainer(m, w.trainerB.staffId);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((await trainerRows(m.memberId)).map((r) => r['trainer'])).toEqual([trainerOff.staffId, w.trainerB.staffId]);
  });
});

describe('consultant reassignment', () => {
  it('to an off consultant is 409 PROVIDER_ACCESS_OFF, and nothing changes', async () => {
    const m = await newMember();
    await assignConsultant(w.b, m.memberId, consultantOn.staffId);
    const res = await reassignConsultant(m, consultantOff.staffId);
    expect({ status: res.status, code: res.body['code'] }, JSON.stringify(res.body)).toEqual({ status: 409, code: 'PROVIDER_ACCESS_OFF' });
    const rows = await consultantRows(m.memberId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ consultant: consultantOn.staffId, valid_until: null });
  });

  it('a first assignment to an off consultant is refused', async () => {
    const m = await newMember();
    const res = await reassignConsultant(m, consultantOff.staffId);
    expect(res.body['code'], JSON.stringify(res.body)).toBe('PROVIDER_ACCESS_OFF');
    expect(await consultantRows(m.memberId)).toHaveLength(0);
  });

  it('away from an off consultant to an on consultant is allowed', async () => {
    const m = await newMember();
    await assignConsultant(w.b, m.memberId, consultantOff.staffId);
    const res = await reassignConsultant(m, consultantOn.staffId);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((await consultantRows(m.memberId)).map((r) => r['consultant'])).toEqual([consultantOff.staffId, consultantOn.staffId]);
  });
});

describe('the first trainer on a package entry', () => {
  it('an off trainer is 409 PROVIDER_ACCESS_OFF, with no package and no assignment written', async () => {
    const m = await newMember();
    const res = await post(w.consultant, 'consultant', `members/${m.memberId}/packages`, {
      price_id: await priceIdOf(w.b.branchId, 'personal', 6, 1),
      first_trainer_staff_id: trainerOff.staffId,
      expected_member_version: await versionOf(m.memberId),
    });
    expect({ status: res.status, code: res.body['code'] }, JSON.stringify(res.body)).toEqual({ status: 409, code: 'PROVIDER_ACCESS_OFF' });
    expect((await owner`select count(*)::int as n from app.workout_packages where member_id = ${m.memberId}`)[0]!['n']).toBe(0);
    expect(await trainerRows(m.memberId)).toHaveLength(0);
  });

  it('a trainer whose access is on is still accepted', async () => {
    const m = await newMember();
    const res = await post(w.consultant, 'consultant', `members/${m.memberId}/packages`, {
      price_id: await priceIdOf(w.b.branchId, 'personal', 6, 1),
      first_trainer_staff_id: w.trainerA.staffId,
      expected_member_version: await versionOf(m.memberId),
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect((await trainerRows(m.memberId)).map((r) => r['trainer'])).toEqual([w.trainerA.staffId]);
  });
});
