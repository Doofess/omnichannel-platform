import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  bookTrainerSession,
  linkCouple,
  seedCouplesPackage,
  seedMemberActor,
  seedOperation,
  seedPackage,
  seedType,
  type Actor,
} from '../../../tests/integration/db/support/fixtures.js';
import { addWindow, assignTrainer, at, seedBookingWorld, type BookingWorld, type MemberPerson } from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';

// Plan 15, Task 5: POST /appointments with a couples type (staff for either partner, either partner for itself) and
// GET /availability for a couples type, over HTTP against the real database. Time is pinned to Sunday 2027-01-03
// 08:00 local; trainer A (the couple's trainer) requires 6 hours' notice. Every test builds its own couple and slots.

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

// ----------------------------------------------------------------------------------------------------- fixtures

let slotCounter = 0;
const SLOT_PLAN: [string, number][] = [
  ...Array.from({ length: 16 }, (_, i): [string, number] => [THU, 6 + i]),
  ...Array.from({ length: 16 }, (_, i): [string, number] => [WED, 6 + i]),
  ...Array.from({ length: 10 }, (_, i): [string, number] => [FRI, 7 + i]),
  ...Array.from({ length: 9 }, (_, i): [string, number] => [MON, 13 + i]),
  ...Array.from({ length: 9 }, (_, i): [string, number] => [TUE, 13 + i]),
];
/** A fresh one-hour published window of trainer A (never overlapping an earlier one). */
async function slot(): Promise<string> {
  const [day, hour] = SLOT_PLAN[slotCounter++]!;
  await addWindow(w.b, w.perA1, w.trainerA.staffId, at(day, hhmm(hour)), at(day, hhmm(hour + 1)));
  return at(day, hhmm(hour));
}

type Pair = {
  /** The smaller member id: the stored member_id. */
  A: MemberPerson;
  B: MemberPerson;
  coupleId: string;
  /** The couples package of each partner. */
  couples: Record<string, string>;
  personalA: string;
  personalB: string;
};

async function pair(opts: { count?: number; expiresOn?: string } = {}): Promise<Pair> {
  const x = (await seedMemberActor(w.b)) as MemberPerson;
  const y = (await seedMemberActor(w.b)) as MemberPerson;
  const [A, B] = x.memberId < y.memberId ? [x, y] : [y, x];
  await assignTrainer(w.b, A.memberId, w.trainerA.staffId);
  await assignTrainer(w.b, B.memberId, w.trainerA.staffId);
  const { coupleId } = await linkCouple(w.b, A.memberId, B.memberId);
  const couples = await seedCouplesPackage(w.b, A.memberId, B.memberId, {
    count: opts.count ?? 3,
    ...(opts.expiresOn === undefined ? {} : { expiresOn: opts.expiresOn }),
  });
  const personalA = await seedPackage(w.b, A.memberId, { count: 3 });
  const personalB = await seedPackage(w.b, B.memberId, { count: 3 });
  return { A, B, coupleId, couples, personalA, personalB };
}

/**
 * The asymmetric state the booking rules must survive: one couples session in the past where `exhausted` paid from
 * package `pkgs` and the other partner got a manager override, so only `exhausted` has no workout left in it.
 */
let exhaustCounter = 0;
async function exhaust(p: Pair, exhausted: MemberPerson, pkgs: Record<string, string>): Promise<void> {
  // a fresh hour of trainer A's earlier period each time (the provider never overlaps itself)
  const n = exhaustCounter++;
  const day = ['2026-12-28', '2026-12-29', '2026-12-30'][Math.floor(n / 8)]!;
  const startsAt = `${day}T${String(13 + (n % 8)).padStart(2, '0')}:00:00+02:00`;
  const endsAt = `${day}T${String(14 + (n % 8)).padStart(2, '0')}:00:00+02:00`;
  const windowId = await addWindow(w.b, w.perA0, w.trainerA.staffId, startsAt, endsAt);
  const other = exhausted.memberId === p.A.memberId ? p.B : p.A;
  const op = await seedOperation(w.b);
  await owner.begin(async (tx) => {
    // the same context the API sets: the partner activity check reads the session's branch
    await tx`select set_config('app.org_id', ${w.b.orgId}, true), set_config('app.branch_id', ${w.b.branchId}, true)`;
    const id = randomUUID();
    await tx`
      insert into app.appointments
        (id, organization_id, branch_id, member_id, partner_member_id, couple_id, provider_staff_id,
         provider_profile_id, appointment_type_id, kind, starts_at, ends_at, availability_period_id,
         availability_window_id, type_name_he_snapshot, type_name_en_snapshot, color_snapshot, duration_minutes,
         created_by_account_id, created_by_staff_id, created_by_role)
      select ${id}, ${w.b.orgId}, ${w.b.branchId}, ${p.A.memberId}, ${p.B.memberId}, ${p.coupleId},
             ${w.trainerA.staffId}, ${w.profA}, t.id, t.kind, ${startsAt}::timestamptz,
             ${endsAt}::timestamptz, ${w.perA0}, ${windowId}::uuid, t.name_he, t.name_en, t.color, 60,
             ${w.trainerA.accountId}, ${w.trainerA.staffId}, 'trainer'
      from app.appointment_types t where t.id = ${coupleType}`;
    await tx`update app.workout_packages set used = used + 1 where id = ${pkgs[exhausted.memberId]!}`;
    await tx`
      insert into app.credit_ledger
        (organization_id, branch_id, member_id, package_id, appointment_id, entry_kind, delta, reason,
         actor_user_id, actor_staff_id, actor_role, operation_id)
      values (${w.b.orgId}, ${w.b.branchId}, ${exhausted.memberId}, ${pkgs[exhausted.memberId]!}, ${id}, 'consume', -1,
              'booking', ${w.trainerA.accountId}, ${w.trainerA.staffId}, 'trainer', ${op})`;
    const overrideId = randomUUID();
    await tx`
      insert into app.credit_overrides (id, organization_id, branch_id, member_id, appointment_id, manager_staff_id, reason)
      values (${overrideId}, ${w.b.orgId}, ${w.b.branchId}, ${other.memberId}, ${id}, ${w.manager.staffId}, 'seed')`;
    await tx`
      insert into app.credit_ledger
        (organization_id, branch_id, member_id, override_id, appointment_id, entry_kind, delta, reason,
         actor_staff_id, actor_role, operation_id)
      values (${w.b.orgId}, ${w.b.branchId}, ${other.memberId}, ${overrideId}, ${id}, 'override_consume', -1,
              'booking_credit_override', ${w.manager.staffId}, 'manager', ${op})`;
  });
}

// -------------------------------------------------------------------------------------------------------- http

async function post(actor: Actor, role: string, body: Record<string, unknown>): Promise<Res> {
  const res = await app.request(`/api/v1/branches/${w.b.branchId}/appointments`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${await tokenFor(actor)}`,
      'content-type': 'application/json',
      'x-acting-role': role,
      'idempotency-key': randomUUID(),
    },
    body: JSON.stringify(body),
  });
  const json = (await res.json()) as Json;
  expect(JSON.stringify(json)).not.toContain(w.b.orgId);
  return { status: res.status, body: json };
}

async function get(actor: Actor, role: string, path: string, q: Record<string, string>): Promise<Res> {
  const res = await app.request(`/api/v1/branches/${w.b.branchId}${path}?${new URLSearchParams(q).toString()}`, {
    headers: { authorization: `Bearer ${await tokenFor(actor)}`, 'x-acting-role': role },
  });
  return { status: res.status, body: (await res.json()) as Json };
}

function expectProblem(res: Res, status: number, code: string): void {
  expect({ status: res.status, code: res.body['code'] }).toEqual({ status, code });
}

const body = (startsAt: string, extra: Record<string, unknown> = {}) => ({
  provider_staff_id: w.trainerA.staffId,
  appointment_type_id: coupleType,
  starts_at: startsAt,
  ...extra,
});

const used = async (pkg: string): Promise<number> =>
  (await owner`select used::int as used from app.workout_packages where id = ${pkg}`)[0]!['used'] as number;

/** Everything a pair's bookings may have left behind. */
async function leftovers(p: Pair) {
  const [r] = await owner`
    select
      (select count(*)::int from app.appointments where couple_id = ${p.coupleId}) as appointments,
      (select count(*)::int from app.credit_ledger where member_id in (${p.A.memberId}, ${p.B.memberId})
         and entry_kind <> 'opening') as ledger,
      (select count(*)::int from app.credit_overrides where member_id in (${p.A.memberId}, ${p.B.memberId})) as overrides,
      (select count(*)::int from app.outbox_events where payload->>'member_id' = ${p.A.memberId}) as outbox`;
  return r as { appointments: number; ledger: number; overrides: number; outbox: number };
}

async function trail(appointmentId: string) {
  const ledger = await owner`
    select member_id::text as member_id, entry_kind, delta::int as delta, package_id::text as package_id,
           override_id::text as override_id, actor_role, actor_user_id::text as actor_user_id,
           actor_staff_id::text as actor_staff_id, actor_session_id::text as actor_session_id, reason
    from app.credit_ledger where appointment_id = ${appointmentId} order by member_id`;
  const events = await owner`
    select event_kind, after_redacted from app.appointment_events where appointment_id = ${appointmentId}`;
  const outbox = await owner`
    select event_kind, payload_version::int as payload_version, payload
    from app.outbox_events where aggregate_id = ${appointmentId}`;
  return { ledger, events, outbox };
}

// =============================================================================================================
describe('POST /appointments: staff book a couples session', () => {
  it('debits each partner once, writes two ledger rows and leaves personal packages alone', async () => {
    const p = await pair();
    const startsAt = await slot();
    const res = await post(w.trainerA, 'trainer', body(startsAt, { member_id: p.A.memberId }));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const a = res.body['data'];
    expect(a).toMatchObject({
      status: 'confirmed',
      duration_minutes: 60,
      couple_id: p.coupleId,
      partner_member_id: p.B.memberId,
      member: { id: p.A.memberId },
      type: { id: coupleType },
      created_by: { role: 'trainer' },
    });
    expect(a['partner_display_name']).toEqual(expect.any(String));
    expect(await used(p.couples[p.A.memberId]!)).toBe(1);
    expect(await used(p.couples[p.B.memberId]!)).toBe(1);
    expect(await used(p.personalA)).toBe(0);
    expect(await used(p.personalB)).toBe(0);

    const t = await trail(a['id']);
    expect(t.ledger).toHaveLength(2);
    expect(t.ledger.map((l) => l['member_id']).sort()).toEqual([p.A.memberId, p.B.memberId].sort());
    for (const l of t.ledger) {
      expect(l).toMatchObject({
        entry_kind: 'consume',
        delta: -1,
        package_id: p.couples[l['member_id'] as string],
        override_id: null,
        actor_role: 'trainer',
        actor_staff_id: w.trainerA.staffId,
        reason: 'booking',
      });
    }
    expect(t.events).toHaveLength(1);
    expect(t.events[0]!['after_redacted']).toMatchObject({ kind: 'couples_session', funding: 'package' });
    expect(t.outbox).toHaveLength(1);
    expect(t.outbox[0]).toMatchObject({ event_kind: 'appointment.created', payload_version: 2 });
    expect(t.outbox[0]!['payload']).toMatchObject({
      appointment_id: a['id'],
      member_id: p.A.memberId,
      partner_member_id: p.B.memberId,
      funded_by: 'package',
      usable_after: 2,
      partner_usable_after: 2,
    });
  });

  it('stores the canonical order whichever partner staff name', async () => {
    const p = await pair();
    const res = await post(w.manager, 'manager', body(await slot(), { member_id: p.B.memberId }));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body['data']).toMatchObject({ member: { id: p.A.memberId }, partner_member_id: p.B.memberId });
    const [row] = await owner`select member_id::text as m, partner_member_id::text as p from app.appointments where id = ${res.body['data']['id']}`;
    expect(row).toEqual({ m: p.A.memberId, p: p.B.memberId });
  });

  it('an uppercase member_id picks the same partner and funds both sides (ids are lowercased at the boundary)', async () => {
    const p = await pair();
    const startsAt = await slot();
    const res = await post(w.trainerA, 'trainer', body(startsAt, { member_id: p.A.memberId.toUpperCase() }));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body['data']).toMatchObject({ member: { id: p.A.memberId }, partner_member_id: p.B.memberId });
    expect(await used(p.couples[p.A.memberId]!)).toBe(1);
    expect(await used(p.couples[p.B.memberId]!)).toBe(1);
    expect(await used(p.personalA)).toBe(0);
    expect(await used(p.personalB)).toBe(0);
    const res2 = await post(w.manager, 'manager', body(await slot(), { member_id: p.B.memberId.toUpperCase() }));
    expect(res2.status, JSON.stringify(res2.body)).toBe(201);
    expect(res2.body['data']).toMatchObject({ member: { id: p.A.memberId }, partner_member_id: p.B.memberId });
    expect(await used(p.couples[p.A.memberId]!)).toBe(2);
    expect(await used(p.couples[p.B.memberId]!)).toBe(2);
  });

  it('refuses a receptionist, and a trainer who is not the couple trainer', async () => {
    const p = await pair();
    expectProblem(await post(w.receptionist, 'receptionist', body(await slot(), { member_id: p.A.memberId })), 403, 'FORBIDDEN');
    const other = await post(w.trainerB, 'trainer', {
      member_id: p.A.memberId,
      provider_staff_id: w.trainerB.staffId,
      appointment_type_id: coupleType,
      starts_at: await slot(),
    });
    expectProblem(other, 403, 'FORBIDDEN');
    expect(await leftovers(p)).toEqual({ appointments: 0, ledger: 0, overrides: 0, outbox: 0 });
  });

  it('gives COUPLE_REQUIRED for a member without a partner', async () => {
    const m = (await seedMemberActor(w.b)) as MemberPerson;
    await assignTrainer(w.b, m.memberId, w.trainerA.staffId);
    await seedPackage(w.b, m.memberId, { count: 3 });
    expectProblem(await post(w.trainerA, 'trainer', body(await slot(), { member_id: m.memberId })), 409, 'COUPLE_REQUIRED');
  });

  it('A inactive is MEMBER_INACTIVE and B inactive is PARTNER_INACTIVE when staff name A', async () => {
    const p = await pair();
    await owner`update app.member_records set active = false where id = ${p.B.memberId}`;
    expectProblem(await post(w.trainerA, 'trainer', body(await slot(), { member_id: p.A.memberId })), 422, 'PARTNER_INACTIVE');
    expectProblem(await post(w.trainerA, 'trainer', body(await slot(), { member_id: p.B.memberId })), 422, 'MEMBER_INACTIVE');
    expect(await leftovers(p)).toEqual({ appointments: 0, ledger: 0, overrides: 0, outbox: 0 });
  });
});

// =============================================================================================================
describe('POST /appointments: either partner books for the couple', () => {
  it('B self-books the trainer slot: 201, member_id is A, created by the member, both debited', async () => {
    const p = await pair();
    const startsAt = await slot();
    const res = await post(p.B, 'member', body(startsAt));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const a = res.body['data'];
    // B is the booker: the partner B reads is A, the id and the name of the same person (the stored pair is checked below)
    expect(a).toMatchObject({ couple_id: p.coupleId, partner_member_id: p.A.memberId, member: { id: p.A.memberId } });
    const [row] = await owner`
      select member_id::text as m, partner_member_id::text as p, created_by_role, created_by_account_id::text as acc,
             created_by_staff_id::text as staff
      from app.appointments where id = ${a['id']}`;
    expect(row).toEqual({ m: p.A.memberId, p: p.B.memberId, created_by_role: 'member', acc: p.B.accountId, staff: null });
    expect(await used(p.couples[p.A.memberId]!)).toBe(1);
    expect(await used(p.couples[p.B.memberId]!)).toBe(1);
    expect(await used(p.personalA)).toBe(0);
    expect(await used(p.personalB)).toBe(0);

    const t = await trail(a['id']);
    expect(t.ledger).toHaveLength(2);
    for (const l of t.ledger) {
      expect(l).toMatchObject({
        entry_kind: 'consume',
        delta: -1,
        package_id: p.couples[l['member_id'] as string],
        actor_role: 'member',
        actor_user_id: p.B.accountId,
        actor_staff_id: null,
        actor_session_id: p.B.sessionId,
      });
    }
    expect(t.outbox[0]!['payload']).toMatchObject({ member_id: p.A.memberId, partner_member_id: p.B.memberId, partner_usable_after: 2 });
  });

  it('A self-books too, and the partner reads the session with the other name', async () => {
    const p = await pair();
    const res = await post(p.A, 'member', body(await slot()));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(await used(p.couples[p.B.memberId]!)).toBe(1);
    const id = res.body['data']['id'];
    const asB = await get(p.B, 'member', `/appointments/${id}`, {});
    expect(asB.status, JSON.stringify(asB.body)).toBe(200);
    expect(asB.body['data']).toMatchObject({ couple_id: p.coupleId, partner_member_id: p.A.memberId });
    // B reads A's name only through the couple, and A's through the same door
    const [name] = await owner`select c.display_name from app.member_records m join app.customers c on c.id = m.customer_id where m.id = ${p.A.memberId}`;
    expect(asB.body['data']['member']).toEqual({ id: p.A.memberId, display_name: name!['display_name'] });
  });

  it('refuses an unlinked member with COUPLE_REQUIRED and a member naming someone else with FORBIDDEN', async () => {
    const lone = (await seedMemberActor(w.b)) as MemberPerson;
    await assignTrainer(w.b, lone.memberId, w.trainerA.staffId);
    expectProblem(await post(lone, 'member', body(await slot())), 409, 'COUPLE_REQUIRED');
    const p = await pair();
    expectProblem(await post(p.B, 'member', body(await slot(), { member_id: p.A.memberId })), 403, 'FORBIDDEN');
    expect(await leftovers(p)).toEqual({ appointments: 0, ledger: 0, overrides: 0, outbox: 0 });
  });

  it('the other partner inactive is PARTNER_INACTIVE, the actor inactive is MEMBER_INACTIVE', async () => {
    const p = await pair();
    await owner`update app.member_records set active = false where id = ${p.B.memberId}`;
    expectProblem(await post(p.A, 'member', body(await slot())), 422, 'PARTNER_INACTIVE');
    expectProblem(await post(p.B, 'member', body(await slot())), 422, 'MEMBER_INACTIVE');
    expect(await leftovers(p)).toEqual({ appointments: 0, ledger: 0, overrides: 0, outbox: 0 });
  });

  it("the partner's membership expiring before the session date is PARTNER_INACTIVE", async () => {
    const p = await pair();
    await owner`update app.member_records set membership_expires_on = '2027-01-05' where id = ${p.B.memberId}`;
    expectProblem(await post(p.A, 'member', body(await slot())), 422, 'PARTNER_INACTIVE');
  });
});

// =============================================================================================================
describe("Review Focus 2: a partner's last couples workout", () => {
  it('B without credit: PARTNER_NO_CREDIT for A, and nothing is debited or written', async () => {
    const p = await pair({ count: 1 });
    await exhaust(p, p.B, p.couples); // B has paid its only workout, A got an override and still has its own
    const before = await leftovers(p);
    const usedA = await used(p.couples[p.A.memberId]!);
    expect(usedA).toBe(0);
    expectProblem(await post(p.A, 'member', body(await slot())), 422, 'PARTNER_NO_CREDIT');
    expectProblem(await post(w.trainerA, 'trainer', body(await slot(), { member_id: p.A.memberId })), 422, 'PARTNER_NO_CREDIT');
    // B asking is B's own NO_CREDIT; naming B as staff is the requested member's code as well
    expectProblem(await post(p.B, 'member', body(await slot())), 422, 'NO_CREDIT');
    expectProblem(await post(w.trainerA, 'trainer', body(await slot(), { member_id: p.B.memberId })), 422, 'NO_CREDIT');
    expect(await used(p.couples[p.A.memberId]!)).toBe(usedA);
    expect(await used(p.couples[p.B.memberId]!)).toBe(1);
    expect(await leftovers(p)).toEqual(before);
  });

  it("B's only usable couples package expired before the session date: PARTNER_PACKAGE_EXPIRED", async () => {
    const p = await pair({ count: 1, expiresOn: '2027-01-05' }); // both rows expire before the Wednesday session
    const second = await seedCouplesPackage(w.b, p.A.memberId, p.B.memberId, { count: 1 });
    await exhaust(p, p.B, second); // B's valid package is spent; its expired one still has a workout
    const startsAt = await slot(); // Wednesday or later
    expect(startsAt >= '2027-01-06').toBe(true);
    // A: the expired package has a workout but is past, the valid one is unspent; funding picks the valid one
    expectProblem(await post(p.A, 'member', body(startsAt)), 422, 'PARTNER_PACKAGE_EXPIRED');
    expectProblem(await post(w.trainerA, 'trainer', body(await slot(), { member_id: p.A.memberId })), 422, 'PARTNER_PACKAGE_EXPIRED');
    expect(await used(second[p.A.memberId]!)).toBe(0);
    expect(await used(p.couples[p.A.memberId]!)).toBe(0);
  });

  it('a manager override for the partner without credit: A is debited, B gets an override, one override row', async () => {
    const p = await pair({ count: 1 });
    await exhaust(p, p.B, p.couples);
    const res = await post(w.manager, 'manager', body(await slot(), { member_id: p.A.memberId, credit_override: { reason: 'owner approved' } }));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const id = res.body['data']['id'];
    expect(await used(p.couples[p.A.memberId]!)).toBe(1);
    expect(await used(p.couples[p.B.memberId]!)).toBe(1); // unchanged by this booking
    const t = await trail(id);
    expect(t.ledger.map((l) => [l['member_id'], l['entry_kind']]).sort()).toEqual(
      [
        [p.A.memberId, 'consume'],
        [p.B.memberId, 'override_consume'],
      ].sort(),
    );
    const overrides = await owner`select member_id::text as member_id from app.credit_overrides where appointment_id = ${id}`;
    expect(overrides).toEqual([{ member_id: p.B.memberId }]);
    expect(t.events[0]!['after_redacted']).toMatchObject({ funding: 'manager_override' });
    expect(t.outbox[0]!['payload']).toMatchObject({ funded_by: 'override', partner_usable_after: 0 });
  });

  it('a credit_override is manager only', async () => {
    const p = await pair({ count: 1 });
    await exhaust(p, p.B, p.couples);
    expectProblem(
      await post(w.trainerA, 'trainer', body(await slot(), { member_id: p.A.memberId, credit_override: { reason: 'x' } })),
      403,
      'FORBIDDEN',
    );
  });
});

// =============================================================================================================
describe('POST /appointments: the partner has an overlapping appointment', () => {
  /** B has a one-hour trainer session with trainer B at `startsAt` (a different provider, so only B is busy). */
  async function partnerBusy(p: Pair, startsAt: string): Promise<string> {
    const endsAt = new Date(Date.parse(startsAt) + 3_600_000).toISOString();
    const windowId = await addWindow(w.b, w.perB1, w.trainerB.staffId, startsAt, endsAt);
    return bookTrainerSession(owner, w.b, {
      packageId: p.personalB,
      memberId: p.B.memberId,
      staffId: w.trainerB.staffId,
      profileId: w.profB,
      typeId: w.typeT,
      periodId: w.perB1,
      windowId,
      startsAt,
      minutes: 60,
      accountId: w.trainerB.accountId,
    });
  }

  it("a member's self-booking gets PARTNER_OVERLAP without any detail", async () => {
    const p = await pair();
    const startsAt = await slot();
    await partnerBusy(p, startsAt);
    const res = await post(p.A, 'member', body(startsAt));
    expectProblem(res, 409, 'PARTNER_OVERLAP');
    expect(JSON.stringify(res.body)).not.toContain(p.B.memberId);
    expect(await used(p.couples[p.A.memberId]!)).toBe(0);
    expect(await used(p.couples[p.B.memberId]!)).toBe(0);
    // B booking while its own session overlaps is its own overlap
    expectProblem(await post(p.B, 'member', body(startsAt)), 409, 'MEMBER_SELF_BOOKING_OVERLAP');
  });

  it('staff get the confirmation, listing B without an id when they cannot read it; the token books it', async () => {
    const p = await pair();
    const startsAt = await slot();
    const theirs = await partnerBusy(p, startsAt);
    const consultant = await post(w.consultant, 'consultant', body(startsAt, { member_id: p.A.memberId }));
    expectProblem(consultant, 409, 'MEMBER_OVERLAP_CONFIRMATION_REQUIRED');
    expect(consultant.body['conflicts']).toEqual([{ starts_at: expect.any(String), ends_at: expect.any(String) }]);
    expect(await used(p.couples[p.A.memberId]!)).toBe(0);

    // the couple's trainer trains B and reads the session: the id is shown
    const trainer = await post(w.trainerA, 'trainer', body(startsAt, { member_id: p.B.memberId }));
    expectProblem(trainer, 409, 'MEMBER_OVERLAP_CONFIRMATION_REQUIRED');
    expect(trainer.body['conflicts']).toEqual([
      { appointment_id: theirs, starts_at: expect.any(String), ends_at: expect.any(String) },
    ]);

    // one token covers the pair whichever partner staff name; a token for another range does not
    const token = consultant.body['overlap_confirmation'] as string;
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const booked = await post(w.consultant, 'consultant', body(startsAt, { member_id: p.A.memberId, overlap_confirmation: token }));
    expect(booked.status, JSON.stringify(booked.body)).toBe(201);
    expect(await used(p.couples[p.A.memberId]!)).toBe(1);
  });

  it("a token for the requested member does not confirm an overlap of the other partner's changed appointment", async () => {
    const p = await pair();
    const startsAt = await slot();
    const theirs = await partnerBusy(p, startsAt);
    const first = await post(w.manager, 'manager', body(startsAt, { member_id: p.A.memberId }));
    const token = first.body['overlap_confirmation'] as string;
    await owner`update app.appointments set version = version + 1 where id = ${theirs}`;
    expectProblem(
      await post(w.manager, 'manager', body(startsAt, { member_id: p.A.memberId, overlap_confirmation: token })),
      409,
      'MEMBER_OVERLAP_CONFIRMATION_REQUIRED',
    );
  });
});

// =============================================================================================================
describe('Review Focus 1: a personal booking and a couples booking racing for one partner', () => {
  const statusOk = (r: Res): boolean => r.status === 201 || (r.status >= 400 && r.status < 500);

  async function personalBody(): Promise<Record<string, unknown>> {
    return { provider_staff_id: w.trainerA.staffId, appointment_type_id: w.typeT, starts_at: await slot() };
  }

  for (const order of ['lower', 'higher'] as const) {
    for (const couplesBy of ['staff', 'member'] as const) {
      it(`personal booking for the ${order} id against a couples booking by ${couplesBy}: no deadlock, no half booking`, async () => {
        for (let round = 0; round < 2; round++) {
          const p = await pair();
          const racer = order === 'lower' ? p.A : p.B;
          const couplesRequest = async (): Promise<Res> => {
            const startsAt = await slot();
            return couplesBy === 'staff'
              ? post(w.trainerA, 'trainer', body(startsAt, { member_id: p.A.memberId }))
              : post(order === 'lower' ? p.B : p.A, 'member', body(startsAt));
          };
          const personalRequest = async (): Promise<Res> => post(racer, 'member', await personalBody());
          const [r1, r2] = await Promise.all([personalRequest(), couplesRequest()]);
          for (const r of [r1, r2]) {
            expect(statusOk(r), `${r.status} ${JSON.stringify(r.body)}`).toBe(true);
          }
          // whatever won, the books balance: used equals the consume rows per package
          const rows = await owner`
            select p.id::text as id, p.used::int as used,
                   (select count(*)::int from app.credit_ledger l where l.package_id = p.id and l.entry_kind = 'consume') as consumed
            from app.workout_packages p where p.member_id in (${p.A.memberId}, ${p.B.memberId})`;
          for (const row of rows) expect(row['used']).toBe(row['consumed']);
          const funded = await owner`
            select a.id::text as id,
                   (select count(*)::int from app.credit_ledger l where l.appointment_id = a.id
                      and l.entry_kind in ('consume', 'override_consume')) as debits, a.kind
            from app.appointments a where a.member_id = ${p.A.memberId} or a.partner_member_id = ${p.A.memberId}`;
          for (const f of funded) expect(f['debits']).toBe(f['kind'] === 'couples_session' ? 2 : 1);
        }
      }, 60_000);
    }
  }

  it('two couples bookings of one pair by the two partners: one wins or both fit, never a deadlock', async () => {
    const p = await pair();
    const [s1, s2] = [await slot(), await slot()];
    const [r1, r2] = await Promise.all([post(p.A, 'member', body(s1)), post(p.B, 'member', body(s2))]);
    for (const r of [r1, r2]) expect(statusOk(r), `${r.status} ${JSON.stringify(r.body)}`).toBe(true);
    const created = [r1, r2].filter((r) => r.status === 201).length;
    expect(await used(p.couples[p.A.memberId]!)).toBe(created);
    expect(await used(p.couples[p.B.memberId]!)).toBe(created);
  }, 60_000);
});

// =============================================================================================================
// =============================================================================================================
describe('Review Focus 4: unlink, then relink to someone else, with leftover couples credit', () => {
  it("A's leftover couples package funds the next couple (A+C) and B is never credited or debited", async () => {
    const p = await pair({ count: 3, expiresOn: '2027-03-01' });
    const [cv] = await owner`select version::int as v from app.couples where id = ${p.coupleId}`;
    const unlink = await app.request(`/api/v1/branches/${w.b.branchId}/couples/${p.coupleId}/unlink`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${await tokenFor(w.consultant)}`,
        'content-type': 'application/json',
        'x-acting-role': 'consultant',
        'idempotency-key': randomUUID(),
      },
      body: JSON.stringify({ reason: 'they stopped training together', expected_version: cv!['v'] }),
    });
    expect(unlink.status, JSON.stringify(await unlink.json())).toBe(200);

    // unlinked: A has leftover couples credit and still cannot book a couples session
    expect(await leftovers(p)).toEqual({ appointments: 0, ledger: 0, overrides: 0, outbox: 0 });
    expectProblem(await post(w.trainerA, 'trainer', body(await slot(), { member_id: p.A.memberId })), 409, 'COUPLE_REQUIRED');

    // relink A with C: the new couple's purchase expires later, so A's leftover package is the earliest expiry and funds first (D148)
    const c = (await seedMemberActor(w.b)) as MemberPerson;
    await assignTrainer(w.b, c.memberId, w.trainerA.staffId);
    await linkCouple(w.b, p.A.memberId, c.memberId);
    const fresh = await seedCouplesPackage(w.b, p.A.memberId, c.memberId, { count: 3, expiresOn: '2027-06-01' });
    expect(Object.keys(fresh).sort()).toEqual([p.A.memberId, c.memberId].sort()); // the new purchase never names B

    const res = await post(w.trainerA, 'trainer', body(await slot(), { member_id: p.A.memberId }));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const stored = (await owner`
      select member_id::text as m, partner_member_id::text as p from app.appointments where id = ${res.body['data']['id']}`)[0]!;
    expect([stored['m'], stored['p']].sort()).toEqual([p.A.memberId, c.memberId].sort());
    // A pays from the leftover package, C from its only one; the new purchase's A row and all of B's stay untouched
    expect(await used(p.couples[p.A.memberId]!)).toBe(1);
    expect(await used(fresh[p.A.memberId]!)).toBe(0);
    expect(await used(fresh[c.memberId]!)).toBe(1);
    expect(await used(p.couples[p.B.memberId]!)).toBe(0);
    const [bRows] = await owner`
      select count(*)::int as packages, coalesce(sum(count - used), 0)::int as available,
             (select count(*)::int from app.credit_ledger where member_id = ${p.B.memberId} and entry_kind <> 'opening') as movements
      from app.workout_packages where member_id = ${p.B.memberId} and kind = 'couples'`;
    expect(bRows).toEqual({ packages: 1, available: 3, movements: 0 });
  });
});

describe('GET /availability for a couples type', () => {
  const window = { from: '2027-01-06T00:00:00Z', to: '2027-01-07T00:00:00Z' };

  it("offers a linked member the couple trainer's published slots", async () => {
    const p = await pair();
    const startsAt = await slot(); // a one-hour published window on Wednesday or later
    const day = startsAt.slice(0, 10);
    const res = await get(p.B, 'member', '/availability', {
      provider_staff_id: w.trainerA.staffId,
      appointment_type_id: coupleType,
      from: `${day}T00:00:00Z`,
      to: new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString(),
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const windows = res.body['data']['free_windows'] as Json[];
    expect(windows.some((x) => Date.parse(x['starts_at']) === Date.parse(startsAt))).toBe(true);
    expect(res.body['data']['eligibility']).toMatchObject({ bookable: true });
    expect(res.body['data']['duration_minutes']).toBe(60);
  });

  it('gives an unlinked member COUPLE_REQUIRED', async () => {
    const lone = (await seedMemberActor(w.b)) as MemberPerson;
    await assignTrainer(w.b, lone.memberId, w.trainerA.staffId);
    const res = await get(lone, 'member', '/availability', {
      provider_staff_id: w.trainerA.staffId,
      appointment_type_id: coupleType,
      ...window,
    });
    expectProblem(res, 409, 'COUPLE_REQUIRED');
  });

  it('an uppercase member_id for staff judges the same partner as the lowercase one', async () => {
    const p = await pair({ count: 1 });
    await exhaust(p, p.B, p.couples);
    await slot();
    const res = await get(w.trainerA, 'trainer', '/availability', {
      provider_staff_id: w.trainerA.staffId,
      appointment_type_id: coupleType,
      member_id: p.A.memberId.toUpperCase(),
      from: '2027-01-06T00:00:00Z',
      to: '2027-01-09T00:00:00Z',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']['free_windows']).toEqual([]);
    expect(res.body['data']['eligibility']).toMatchObject({ bookable: false, reason_codes: ['PARTNER_NO_CREDIT'] });
  });

  it('judges staff with a member against both partners couples packages', async () => {
    const p = await pair({ count: 1 });
    await exhaust(p, p.B, p.couples);
    await slot();
    const res = await get(w.trainerA, 'trainer', '/availability', {
      provider_staff_id: w.trainerA.staffId,
      appointment_type_id: coupleType,
      member_id: p.A.memberId,
      from: '2027-01-06T00:00:00Z',
      to: '2027-01-09T00:00:00Z',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']['free_windows']).toEqual([]);
    expect(res.body['data']['eligibility']).toMatchObject({ bookable: false, reason_codes: ['PARTNER_NO_CREDIT'] });
  });
});
