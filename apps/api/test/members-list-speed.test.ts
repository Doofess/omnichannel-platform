import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  assignTrainer,
  fundByOverride,
  linkCouple,
  seedBranchIn,
  seedCouplesPackage,
  seedMember,
  seedPackage,
  type Actor,
  type Branch,
} from '../../../tests/integration/db/support/fixtures.js';
import { createDb } from '../src/db/client.js';
import { API_DATABASE_URL, testApp, tokenFor } from './support/harness.js';
import { addProfile, at, seedBookingWorld, type BookingWorld } from './support/booking.js';

// L28 Task 4 (D470): a lighter list transaction. The behaviour tests guard today's results; the statement test is the
// failing-first one. Synthetic data only.

// The clock moves for the expiry test; every other test runs on a winter day.
let clock = new Date('2027-01-04T10:00:00Z');
const { app, db } = testApp({ now: () => clock });

// Statements per transaction, counted by postgres-js's debug callback (BEGIN and COMMIT included): [0] is the
// pre-route, [1] the list transaction.
let perTx: number[] = [];
const counted = createDb(API_DATABASE_URL, { max: 4, onQuery: () => (perTx[perTx.length - 1] = (perTx[perTx.length - 1] ?? 0) + 1) });
const innerTransaction = counted.transaction.bind(counted);
counted.transaction = ((...args: Parameters<typeof innerTransaction>) => {
  perTx.push(0);
  return innerTransaction(...args);
}) as typeof counted.transaction;
const countedApp = testApp({ db: counted, now: () => clock });

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

let w: BookingWorld;
let other: Branch; // a second branch of the same organization

beforeAll(async () => {
  w = await seedBookingWorld();
  other = await seedBranchIn(w.b.orgId);
}, 180_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
  await counted.$client.end({ timeout: 1 });
  await countedApp.db.$client.end({ timeout: 1 });
});

async function list(actor: Actor, role: string, query = '', target = app): Promise<Json[]> {
  const res = await target.request(`/api/v1/branches/${w.b.branchId}/members${query}`, {
    headers: { authorization: `Bearer ${await tokenFor(actor)}`, 'x-acting-role': role },
  });
  const body = (await res.json()) as Json;
  expect(res.status, JSON.stringify(body)).toBe(200);
  return body['data'] as Json[];
}
const idsOf = (rows: Json[]): string[] => rows.map((r) => r['id'] as string);

/** An assignment over a closed or open interval, in days before now. */
async function assignOver(b: Branch, memberId: string, trainerStaffId: string, fromDaysAgo: number, untilDaysAgo: number | null): Promise<void> {
  await owner`
    insert into app.trainer_assignments
      (organization_id, branch_id, member_id, trainer_staff_id, valid_from, valid_until, reason, actor_role)
    values (${b.orgId}, ${b.branchId}, ${memberId}, ${trainerStaffId},
            now() - make_interval(days => ${fromDaysAgo}),
            case when ${untilDaysAgo}::int is null then null else now() - make_interval(days => ${untilDaysAgo}::int) end,
            'test assignment', 'manager')`;
}

describe('the list transaction', () => {
  it('the trainer list route transaction sends at most 7 statements', async () => {
    // A trainer with trainees and no linked couple: BEGIN, set role, set_config, main, credit, COMMIT (partners only when linked).
    await list(w.trainerA, 'trainer', '', countedApp.app); // warm the pool and the type fetch
    perTx = [];
    const rows = await list(w.trainerA, 'trainer', '', countedApp.app);
    expect(rows.length).toBeGreaterThan(0);
    expect(perTx.length, `transactions: ${perTx.join(',')}`).toBe(2);
    console.log(`list transaction statements: ${perTx[1]}`);
    expect(perTx[1]).toBeLessThanOrEqual(7);
  });
});

describe('who is in a trainer filter', () => {
  it('a member with an ended assignment to the trainer and a current one to another trainer is not in the trainer\'s list', async () => {
    const m = await seedMember(w.b);
    await assignOver(w.b, m.memberId, w.trainerA.staffId, 20, 10);
    await assignOver(w.b, m.memberId, w.trainerB.staffId, 10, null);
    // As the trainer: no current assignment, no appointment with them.
    expect(idsOf(await list(w.trainerA, 'trainer', '?limit=100'))).not.toContain(m.memberId);
    // As a manager with the trainer filter.
    expect(idsOf(await list(w.manager, 'manager', `?assigned_trainer_id=${w.trainerA.staffId}&limit=100`))).not.toContain(m.memberId);
    expect(idsOf(await list(w.manager, 'manager', `?assigned_trainer_id=${w.trainerB.staffId}&limit=100`))).toContain(m.memberId);
  });

  it('a member with two assignments over time shows under the current trainer only', async () => {
    const m = await seedMember(w.b);
    await assignOver(w.b, m.memberId, w.trainerB.staffId, 30, 15);
    await assignOver(w.b, m.memberId, w.trainerA.staffId, 15, null);
    const forA = await list(w.manager, 'manager', `?assigned_trainer_id=${w.trainerA.staffId}&limit=100`);
    const forB = await list(w.manager, 'manager', `?assigned_trainer_id=${w.trainerB.staffId}&limit=100`);
    expect(idsOf(forA)).toContain(m.memberId);
    expect(idsOf(forB)).not.toContain(m.memberId);
    expect(forA.find((r) => r['id'] === m.memberId)!['assigned_trainer']).toMatchObject({ staff_id: w.trainerA.staffId });
  });

  it('another branch\'s trainee of the same staff member is not in the list', async () => {
    await addProfile(other, w.trainerA.staffId, 'trainer'); // the trainer also works in the other branch
    const m = await seedMember(other);
    await assignTrainer(other, m.memberId, w.trainerA.staffId);
    const filtered = await list(w.manager, 'manager', `?assigned_trainer_id=${w.trainerA.staffId}&limit=100`);
    expect(idsOf(filtered)).not.toContain(m.memberId);
    expect(filtered.every((r) => r['branch_id'] === w.b.branchId)).toBe(true);
    expect(idsOf(await list(w.manager, 'manager', '?limit=100'))).not.toContain(m.memberId);
    expect(idsOf(await list(w.trainerA, 'trainer', '?limit=100'))).not.toContain(m.memberId);
  });
});

describe('credit figures', () => {
  /** An appointment funded by a manager override, seeded as the db owner (as counselling.test.ts does). */
  async function overrideAppointment(memberId: string, kind: 'trainer' | 'consultant', startsAt: string): Promise<void> {
    const id = randomUUID();
    const t = kind === 'trainer' ? { type: w.typeT, staff: w.trainerA.staffId, profile: w.profA, period: w.perA2 } : { type: w.typeC, staff: w.consultant.staffId, profile: w.profC, period: w.perC1 };
    await owner.begin(async (tx) => {
      await tx`
        insert into app.appointments
          (id, organization_id, branch_id, member_id, provider_staff_id, provider_profile_id, appointment_type_id, kind,
           starts_at, ends_at, availability_period_id, type_name_he_snapshot, type_name_en_snapshot, color_snapshot,
           duration_minutes, created_by_account_id, created_by_staff_id, created_by_role, unfunded_legacy)
        select ${id}, ${w.b.orgId}, ${w.b.branchId}, ${memberId}, ${t.staff}, ${t.profile}, t.id, t.kind,
               ${startsAt}::timestamptz, ${startsAt}::timestamptz + interval '30 minutes', ${t.period}, t.name_he, t.name_en, t.color,
               30, ${w.manager.accountId}, ${w.manager.staffId}, 'manager', false
        from app.appointment_types t where t.id = ${t.type}`;
      await fundByOverride(tx, w.b, memberId, id, w.manager);
    });
  }

  it('credit figures equal the previous two-query result', async () => {
    const x = await seedMember(w.b);
    const y = await seedMember(w.b);
    await assignTrainer(w.b, x.memberId, w.trainerA.staffId);
    await assignTrainer(w.b, y.memberId, w.trainerA.staffId);
    await seedPackage(w.b, x.memberId, { count: 3 });
    await seedPackage(w.b, x.memberId, { count: 2, expiresOn: '2027-01-01' }); // expired on the pinned day
    await seedPackage(w.b, x.memberId, { count: 4, kind: 'counselling' });
    await linkCouple(w.b, x.memberId, y.memberId);
    await seedCouplesPackage(w.b, x.memberId, y.memberId, { count: 5 });
    await overrideAppointment(x.memberId, 'trainer', at('2027-01-11', '09:00'));
    await overrideAppointment(x.memberId, 'trainer', at('2027-01-11', '10:00'));
    await overrideAppointment(x.memberId, 'consultant', at('2027-01-06', '10:00'));

    const rows = await list(w.manager, 'manager', '?limit=100');
    const row = rows.find((r) => r['id'] === x.memberId)!;
    expect(row['credit']).toEqual({ available: 3, expired_unused: 2, override_consumptions: 2, bought: true });
    expect(row['couples_credit']).toEqual({ available: 5, expired_unused: 0, override_consumptions: 0, bought: true });
    expect(row['counselling_credit']).toEqual({ available: 4, expired_unused: 0, override_consumptions: 1, bought: true });
    expect(row['partner']).toMatchObject({ member_id: y.memberId, couples_available: 5 });
    const partnerRow = rows.find((r) => r['id'] === y.memberId)!;
    expect(partnerRow['credit']).toEqual({ available: 0, expired_unused: 0, override_consumptions: 0, bought: false });
    expect(partnerRow['couples_credit']).toEqual({ available: 5, expired_unused: 0, override_consumptions: 0, bought: true });

    // A receptionist sees counselling only; the trainer sees personal and couples for their own trainee, no counselling.
    const asReceptionist = (await list(w.receptionist, 'receptionist', '?limit=100')).find((r) => r['id'] === x.memberId)!;
    expect(asReceptionist['credit']).toBeNull();
    expect(asReceptionist['counselling_credit']).toEqual({ available: 4, expired_unused: 0, override_consumptions: 1, bought: true });
    const asTrainer = (await list(w.trainerA, 'trainer', '?limit=100')).find((r) => r['id'] === x.memberId)!;
    expect(asTrainer['credit']).toEqual({ available: 3, expired_unused: 2, override_consumptions: 2, bought: true });
    expect(asTrainer['counselling_credit']).toBeNull();
  });

  it('package expiry follows the Asia/Jerusalem date', async () => {
    // D115/D128: expiry is inclusive for the local date. 2027-07-15 is summer time (UTC+3).
    const m = await seedMember(w.b);
    await assignTrainer(w.b, m.memberId, w.trainerA.staffId);
    await seedPackage(w.b, m.memberId, { count: 3, expiresOn: '2027-07-15' });
    const figures = async (now: string): Promise<unknown> => {
      clock = new Date(now);
      try {
        return (await list(w.manager, 'manager', '?limit=100')).find((r) => r['id'] === m.memberId)!['credit'];
      } finally {
        clock = new Date('2027-01-04T10:00:00Z');
      }
    };
    expect(await figures('2027-07-15T20:30:00Z')).toEqual({ available: 3, expired_unused: 0, override_consumptions: 0, bought: true }); // 23:30 local, the expiry day
    expect(await figures('2027-07-15T22:30:00Z')).toEqual({ available: 0, expired_unused: 3, override_consumptions: 0, bought: true }); // 01:30 the next local day
  });
});
