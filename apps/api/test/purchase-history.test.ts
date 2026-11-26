import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  linkCouple,
  seedBranch,
  seedBranchIn,
  seedImportBatch,
  seedImportRow,
  seedMember,
  seedMemberActor,
  seedOperation,
  seedPackage,
  seedStaffActor,
  type Actor,
  type Branch,
} from '../../../tests/integration/db/support/fixtures.js';
import { addProfile, assignTrainer, type MemberPerson, type Person } from './support/booking.js';
import { priceIdOf } from './support/prices.js';
import { callApi } from './support/couples.js';
import { testApp } from './support/harness.js';

// Plan 31, Task 6: a member's purchase history (history.read_counts, amounts only with history.read_amounts) and the
// monthly branch totals (reports.branch_totals). Sales are seeded with explicit sold_on dates; one test goes through
// the sale API. The API clock is pinned to Sunday 2027-01-03 08:00 Jerusalem.

const { app, db } = testApp({ now: () => new Date('2027-01-03T06:00:00Z') });

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };

let b: Branch;
let manager: Person;
let consultant: Person;
let receptionist: Person;
let trainerA: Person;
let trainerB: Person;

beforeAll(async () => {
  b = await seedBranch();
  manager = (await seedStaffActor(b, 'manager', { write: true })) as Person;
  consultant = (await seedStaffActor(b, 'consultant', { write: true })) as Person;
  receptionist = (await seedStaffActor(b, 'receptionist', { write: true })) as Person;
  trainerA = (await seedStaffActor(b, 'trainer', { write: true })) as Person;
  trainerB = (await seedStaffActor(b, 'trainer', { write: true })) as Person;
  await addProfile(b, trainerA.staffId!, 'trainer');
  await addProfile(b, trainerB.staffId!, 'trainer');
}, 120_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

const get = (branch: Branch, actor: Actor, role: string, path: string): Promise<Res> =>
  callApi(app, branch.branchId, actor, role, 'GET', path);
const history = (actor: Actor, role: string, memberId: string, branch: Branch = b): Promise<Res> =>
  get(branch, actor, role, `members/${memberId}/purchases`);
const monthly = (actor: Actor, role: string, query: string, branch: Branch = b): Promise<Res> =>
  get(branch, actor, role, `reports/monthly?${query}`);
function expectProblem(res: Res, status: number, code: string): void {
  expect({ status: res.status, code: res.body['code'] }).toEqual({ status, code });
}

type SaleSpec = {
  branch?: Branch;
  source?: 'sale' | 'import' | 'free_workout';
  kind?: 'personal' | 'couples';
  size?: number;
  level?: number | null;
  priceMinor?: number;
  soldOn: string;
  /** The member the sale row names. */
  memberId: string;
  /** Every member credited: one for a personal sale, both partners for a couples sale. */
  credited?: string[];
  coupleId?: string | null;
  /** A staff member of the sale's organization: the seller (null on an import) and the one who entered the packages. */
  staff?: string;
  reason?: string | null;
};

/** A sale row with its package rows, in one transaction so the deferred checks run at COMMIT. */
async function seedSale(s: SaleSpec): Promise<string> {
  const br = s.branch ?? b;
  const source = s.source ?? 'sale';
  const kind = s.kind ?? 'personal';
  const size = s.size ?? (source === 'free_workout' ? 1 : 6);
  const level = s.level === undefined ? (source === 'free_workout' ? null : 1) : s.level;
  const price = s.priceMinor ?? (source === 'free_workout' ? 0 : 108000);
  const priceId = source === 'sale' ? await priceIdOf(br.branchId, kind, size, level ?? 1) : null;
  const staff = s.staff ?? manager.staffId!;
  const soldBy = source === 'import' ? null : staff;
  const reason = s.reason === undefined ? (source === 'free_workout' ? 'goodwill' : null) : s.reason;
  const importRow = source === 'import' ? await seedImportRow(br, await seedImportBatch(br)) : null;
  const id = randomUUID();
  const purchase = kind === 'couples' ? randomUUID() : null;
  const operationId = await seedOperation(br);
  await owner.begin(async (tx) => {
    await tx`
      insert into app.package_sales
        (id, organization_id, branch_id, source, kind, size, level, price_minor, price_id, sold_on, member_id, couple_id,
         sold_by_staff_id, reason, import_row_id)
      values (${id}, ${br.orgId}, ${br.branchId}, ${source}, ${kind}, ${size}, ${level}, ${price}, ${priceId},
              ${s.soldOn}, ${s.memberId}, ${s.coupleId ?? null}, ${soldBy}, ${reason}, ${importRow})`;
    for (const memberId of s.credited ?? [s.memberId]) {
      const packageId = randomUUID();
      await tx`
        insert into app.workout_packages
          (id, organization_id, branch_id, member_id, count, used, source, entered_by_staff_id, kind, couple_purchase_id, sale_id)
        values (${packageId}, ${br.orgId}, ${br.branchId}, ${memberId}, ${size}, 0, 'consultant_entry',
                ${staff}, ${kind}, ${purchase}, ${id})`;
      await tx`
        insert into app.credit_ledger
          (organization_id, branch_id, member_id, package_id, entry_kind, delta, reason, actor_staff_id, actor_role, operation_id)
        values (${br.orgId}, ${br.branchId}, ${memberId}, ${packageId}, 'opening', ${size}, 'opening balance', ${staff},
                'consultant', ${operationId})`;
    }
  });
  return id;
}

const newMember = async (trainer?: Person, branch: Branch = b): Promise<MemberPerson> => {
  const m = (await seedMemberActor(branch)) as MemberPerson;
  if (trainer !== undefined) await assignTrainer(branch, m.memberId, trainer.staffId!);
  return m;
};
const nameOf = async (memberId: string): Promise<string> =>
  (await owner`select c.display_name as n from app.member_records m join app.customers c on c.id = m.customer_id where m.id = ${memberId}`)[0]![
    'n'
  ] as string;

/** Every key anywhere in a parsed JSON value. */
function keysOf(value: unknown, out: Set<string> = new Set()): Set<string> {
  if (Array.isArray(value)) for (const v of value) keysOf(v, out);
  else if (value !== null && typeof value === 'object')
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out.add(k);
      keysOf(v, out);
    }
  return out;
}

describe('purchase history: personal sales and who reads what', () => {
  let m: MemberPerson;
  beforeAll(async () => {
    m = await newMember(trainerA);
    await seedSale({ memberId: m.memberId, soldOn: '2026-10-15', size: 12, level: 2, priceMinor: 210000 });
    await seedSale({ memberId: m.memberId, soldOn: '2026-11-02', size: 6, level: 1, priceMinor: 108000 });
    await seedSale({ memberId: m.memberId, soldOn: '2026-11-02', size: 1, level: 1, priceMinor: 20000 });
  });

  it('a consultant sees every row with price_minor, newest first (sold_on, then created_at), and totals with total_minor', async () => {
    const res = await history(consultant, 'consultant', m.memberId);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const { sales, totals } = res.body['data'];
    expect(sales.map((s: Json) => [s['sold_on'], s['size']])).toEqual([
      ['2026-11-02', 1],
      ['2026-11-02', 6],
      ['2026-10-15', 12],
    ]);
    expect(sales[2]).toEqual({
      sale_id: expect.any(String),
      source: 'sale',
      kind: 'personal',
      size: 12,
      level: 2,
      price_minor: 210000,
      sold_on: '2026-10-15',
      sold_by: { staff_id: manager.staffId, display_name: `staff-${manager.staffId}` },
      reason: null,
      partner: null,
    });
    expect(totals).toEqual({
      personal: { packages: 3, workouts: 19, total_minor: 338000 },
      couples: { packages: 0, workouts: 0, total_minor: 0 },
      free_workouts: { personal: 0, couples: 0 },
    });
  });

  it('a receptionist and a manager read it the same way, amounts included', async () => {
    for (const [actor, role] of [
      [receptionist, 'receptionist'],
      [manager, 'manager'],
    ] as const) {
      const res = await history(actor, role, m.memberId);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body['data']['sales']).toHaveLength(3);
      expect(res.body['data']['sales'][0]['price_minor']).toBe(20000);
      expect(res.body['data']['totals']['personal']['total_minor']).toBe(338000);
    }
  });

  it('a trainer reads a current trainee; no price_minor or total_minor key appears anywhere in the raw JSON', async () => {
    const res = await history(trainerA, 'trainer', m.memberId);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const keys = keysOf(res.body);
    expect(keys.has('price_minor')).toBe(false);
    expect(keys.has('total_minor')).toBe(false);
    const { sales, totals } = res.body['data'];
    expect(sales).toHaveLength(3);
    expect(sales[0]).toMatchObject({ kind: 'personal', size: 1, level: 1, sold_on: '2026-11-02' });
    expect(totals).toEqual({
      personal: { packages: 3, workouts: 19 },
      couples: { packages: 0, workouts: 0 },
      free_workouts: { personal: 0, couples: 0 },
    });
  });

  it('a trainer who is not the current trainee trainer is FORBIDDEN, whether the member exists in their view or not', async () => {
    expectProblem(await history(trainerB, 'trainer', m.memberId), 403, 'FORBIDDEN');
    expectProblem(await history(trainerB, 'trainer', randomUUID()), 403, 'FORBIDDEN');
  });

  it('a former trainer is FORBIDDEN (the rule is the current trainee)', async () => {
    const former = await newMember(trainerA);
    await seedSale({ memberId: former.memberId, soldOn: '2026-10-01' });
    expect((await history(trainerA, 'trainer', former.memberId)).status).toBe(200);
    await owner`update app.trainer_assignments set valid_until = now() - interval '1 minute'
                where member_id = ${former.memberId}`;
    expectProblem(await history(trainerA, 'trainer', former.memberId), 403, 'FORBIDDEN');
  });

  it('a member is FORBIDDEN, for their own history and for another member', async () => {
    const other = await newMember();
    expectProblem(await history(m, 'member', m.memberId), 403, 'FORBIDDEN');
    expectProblem(await history(other, 'member', m.memberId), 403, 'FORBIDDEN');
  });

  it('a member id that does not exist is NOT_FOUND for staff who may read', async () => {
    expectProblem(await history(consultant, 'consultant', randomUUID()), 404, 'NOT_FOUND');
    expectProblem(await history(manager, 'manager', randomUUID()), 404, 'NOT_FOUND');
  });

  it('a member with no sales gets empty rows and zero totals', async () => {
    const none = await newMember();
    const res = await history(consultant, 'consultant', none.memberId);
    expect(res.status).toBe(200);
    expect(res.body['data']).toEqual({
      sales: [],
      totals: {
        personal: { packages: 0, workouts: 0, total_minor: 0 },
        couples: { packages: 0, workouts: 0, total_minor: 0 },
        free_workouts: { personal: 0, couples: 0 },
      },
    });
  });

  it('a package without a sale (legacy) does not appear', async () => {
    const legacy = await newMember();
    await seedPackage(b, legacy.memberId, { count: 5 });
    const res = await history(consultant, 'consultant', legacy.memberId);
    expect(res.body['data']['sales']).toEqual([]);
  });
});

describe('purchase history: couples, free workouts and imports', () => {
  it('a couples 6x L1 sale shows in both partners histories with the other as partner; 1 package, 6 workouts, 162000 to each', async () => {
    const a = await newMember(trainerA);
    const c = await newMember(trainerA);
    const link = await linkCouple(b, a.memberId, c.memberId, manager.staffId!);
    await seedSale({
      kind: 'couples', size: 6, level: 1, priceMinor: 162000, soldOn: '2026-10-20', memberId: a.memberId,
      credited: [a.memberId, c.memberId], coupleId: link.coupleId,
    });
    const nameA = await nameOf(a.memberId);
    const nameC = await nameOf(c.memberId);
    for (const [me, other, otherName] of [
      [a, c, nameC],
      [c, a, nameA],
    ] as const) {
      const res = await history(consultant, 'consultant', me.memberId);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const { sales, totals } = res.body['data'];
      expect(sales).toHaveLength(1);
      expect(sales[0]).toMatchObject({
        kind: 'couples', size: 6, level: 1, price_minor: 162000, partner: { member_id: other.memberId, display_name: otherName },
      });
      expect(totals).toEqual({
        personal: { packages: 0, workouts: 0, total_minor: 0 },
        couples: { packages: 1, workouts: 6, total_minor: 162000 },
        free_workouts: { personal: 0, couples: 0 },
      });
    }
    // a trainer of the couple sees it too, without amounts; a receptionist sees it with them
    const asTrainer = await history(trainerA, 'trainer', c.memberId);
    expect(asTrainer.status).toBe(200);
    expect(asTrainer.body['data']['sales'][0]['partner']).toMatchObject({ member_id: a.memberId });
    expect(keysOf(asTrainer.body).has('price_minor')).toBe(false);
    const asReception = await history(receptionist, 'receptionist', c.memberId);
    expect(asReception.status).toBe(200);
    expect(asReception.body['data']['sales']).toHaveLength(1);
  });

  it('free workouts list the giver, date and reason, and count only under free_workouts', async () => {
    const m = await newMember(trainerA);
    await seedSale({ source: 'free_workout', kind: 'personal', memberId: m.memberId, soldOn: '2026-10-05', reason: 'make-good' });
    const a = await newMember(trainerA);
    const c = await newMember(trainerA);
    const link = await linkCouple(b, a.memberId, c.memberId, manager.staffId!);
    await seedSale({
      source: 'free_workout', kind: 'couples', memberId: a.memberId, credited: [a.memberId, c.memberId], coupleId: link.coupleId,
      soldOn: '2026-10-06', reason: 'anniversary',
    });

    const res = await history(manager, 'manager', m.memberId);
    expect(res.status).toBe(200);
    expect(res.body['data']['sales']).toEqual([
      {
        sale_id: expect.any(String), source: 'free_workout', kind: 'personal', size: 1, level: null, price_minor: 0,
        sold_on: '2026-10-05', sold_by: { staff_id: manager.staffId, display_name: `staff-${manager.staffId}` },
        reason: 'make-good', partner: null,
      },
    ]);
    expect(res.body['data']['totals']).toEqual({
      personal: { packages: 0, workouts: 0, total_minor: 0 },
      couples: { packages: 0, workouts: 0, total_minor: 0 },
      free_workouts: { personal: 1, couples: 0 },
    });
    const pair = await history(manager, 'manager', c.memberId);
    expect(pair.body['data']['sales'][0]).toMatchObject({ source: 'free_workout', kind: 'couples', reason: 'anniversary', partner: { member_id: a.memberId } });
    expect(pair.body['data']['totals']).toMatchObject({ couples: { packages: 0, workouts: 0 }, free_workouts: { personal: 0, couples: 1 } });
  });

  it('an import counts in the totals by its kind, with sold_by null', async () => {
    const m = await newMember();
    await seedSale({ source: 'import', size: 24, level: 2, priceMinor: 408000, soldOn: '2026-09-01', memberId: m.memberId });
    const res = await history(consultant, 'consultant', m.memberId);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']['sales']).toEqual([
      expect.objectContaining({ source: 'import', size: 24, level: 2, price_minor: 408000, sold_by: null, partner: null }),
    ]);
    expect(res.body['data']['totals']['personal']).toEqual({ packages: 1, workouts: 24, total_minor: 408000 });
  });

  it('a sale made through the API appears in the history with the seller (end to end)', async () => {
    const m = await newMember();
    const price = await priceIdOf(b.branchId, 'personal', 6, 1);
    const version = (await owner`select version::int as v from app.member_records where id = ${m.memberId}`)[0]!['v'] as number;
    const sold = await callApi(app, b.branchId, consultant, 'consultant', 'POST', `members/${m.memberId}/packages`, {
      price_id: price, first_trainer_staff_id: trainerA.staffId, expected_member_version: version,
    });
    expect(sold.status, JSON.stringify(sold.body)).toBe(201);
    const res = await history(consultant, 'consultant', m.memberId);
    expect(res.body['data']['sales']).toEqual([
      expect.objectContaining({
        source: 'sale', kind: 'personal', size: 6, level: 1, price_minor: 108000, sold_on: '2027-01-03',
        sold_by: { staff_id: consultant.staffId, display_name: `staff-${consultant.staffId}` },
      }),
    ]);
  });
});

describe('monthly branch totals', () => {
  let mb: Branch;
  let mgr: Person;
  let mgrOther: Person;
  let other: Branch;

  beforeAll(async () => {
    mb = await seedBranch();
    mgr = (await seedStaffActor(mb, 'manager', { write: true })) as Person;
    other = await seedBranchIn(mb.orgId);
    await owner`select app.seed_default_prices(${other.branchId}::uuid)`;
    mgrOther = (await seedStaffActor(other, 'manager', { write: true })) as Person;
    const mem = async (br: Branch): Promise<string> => (await seedMember(br)).memberId;
    const sell = (s: SaleSpec) => seedSale({ ...s, staff: (s.branch === other ? mgrOther : mgr).staffId! });
    const x = await mem(mb);
    const y = await mem(mb);
    const z = await mem(mb);
    const trainerM = (await seedStaffActor(mb, 'trainer', { write: true })) as Person;
    await addProfile(mb, trainerM.staffId!, 'trainer');
    await assignTrainer(mb, y, trainerM.staffId!);
    await assignTrainer(mb, z, trainerM.staffId!);
    const link = await linkCouple(mb, y, z, mgr.staffId!);
    // October: the last day (2026-10-31) and an earlier one; November: the first day (2026-11-01)
    await sell({ branch: mb, memberId: x, soldOn: '2026-10-31', size: 6, level: 1, priceMinor: 108000 });
    await sell({ branch: mb, memberId: x, soldOn: '2026-10-02', size: 1, level: 1, priceMinor: 20000 });
    await sell({ branch: mb, memberId: x, soldOn: '2026-11-01', size: 12, level: 2, priceMinor: 210000 });
    // a couples sale counts once in the month, not once per partner
    await sell({
      branch: mb, kind: 'couples', size: 6, level: 1, priceMinor: 162000, soldOn: '2026-11-01', memberId: y,
      credited: [y, z], coupleId: link.coupleId,
    });
    await sell({ branch: mb, source: 'free_workout', kind: 'personal', soldOn: '2026-11-01', memberId: x, reason: 'gift' });
    await sell({
      branch: mb, source: 'free_workout', kind: 'couples', soldOn: '2026-10-31', memberId: y, credited: [y, z],
      coupleId: link.coupleId, reason: 'gift',
    });
    await sell({ branch: mb, source: 'import', size: 24, level: 2, priceMinor: 408000, soldOn: '2026-11-15', memberId: x });
    // another branch of the same organization sells in the same months: not counted here
    const o = await mem(other);
    await sell({ branch: other, memberId: o, soldOn: '2026-10-31', size: 48, level: 3, priceMinor: 840000 });
    await sell({ branch: other, memberId: o, soldOn: '2026-11-01', size: 48, level: 3, priceMinor: 840000 });
  });

  it('sales on 2026-10-31 and 2026-11-01 land in 2026-10 and 2026-11; September has no sales and still appears with zeros', async () => {
    const res = await monthly(mgr, 'manager', 'from=2026-09&to=2026-11', mb);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']['months']).toEqual([
      {
        month: '2026-09',
        personal: { packages: 0, total_minor: 0 },
        couples: { packages: 0, total_minor: 0 },
        free_workouts: { personal: 0, couples: 0 },
      },
      {
        month: '2026-10',
        personal: { packages: 2, total_minor: 128000 },
        couples: { packages: 0, total_minor: 0 },
        free_workouts: { personal: 0, couples: 1 },
      },
      {
        month: '2026-11',
        personal: { packages: 2, total_minor: 618000 },
        couples: { packages: 1, total_minor: 162000 },
        free_workouts: { personal: 1, couples: 0 },
      },
    ]);
  });

  it('a single month, and a span of exactly 24 months, are accepted', async () => {
    const one = await monthly(mgr, 'manager', 'from=2026-10&to=2026-10', mb);
    expect(one.status).toBe(200);
    expect(one.body['data']['months']).toHaveLength(1);
    const span = await monthly(mgr, 'manager', 'from=2024-12&to=2026-11', mb);
    expect(span.status, JSON.stringify(span.body)).toBe(200);
    expect(span.body['data']['months']).toHaveLength(24);
    expect(span.body['data']['months'][0]['month']).toBe('2024-12');
    expect(span.body['data']['months'][23]['month']).toBe('2026-11');
    // a day as from with a month as to is accepted since S10 (it was refused before)
    const mixed = await monthly(mgr, 'manager', 'from=2026-09-01&to=2026-11', mb);
    expect(mixed.status, JSON.stringify(mixed.body)).toBe(200);
    expect(mixed.body['data']['months'].map((m: Json) => m['month'])).toEqual(['2026-09', '2026-10', '2026-11']);
  });

  it('to before from, a span of 25 months, a malformed or missing month and an unknown parameter are INVALID_REQUEST', async () => {
    for (const q of [
      'from=2026-11&to=2026-10',
      'from=2024-11&to=2026-11',
      'from=2026-13&to=2026-13',
      'from=2026-1&to=2026-11',
      'from=2026-09',
      'to=2026-11',
      '',
      'from=2026-09&to=2026-11&extra=1',
      'from=0000-01&to=0000-02', // the date type has no year 0: a 400, never a database error
    ]) {
      expectProblem(await monthly(mgr, 'manager', q, mb), 400, 'INVALID_REQUEST');
    }
  });

  it('every manager-family role reads it; a receptionist, consultant, trainer and member are FORBIDDEN', async () => {
    for (const role of ['vice_manager', 'fitness_manager', 'area_manager', 'chain_admin'] as const) {
      const actor = await seedStaffActor(mb, role, { write: true });
      const res = await monthly(actor, role, 'from=2026-10&to=2026-10', mb);
      expect(res.status, `${role}: ${JSON.stringify(res.body)}`).toBe(200);
    }
    const mm = (await seedMemberActor(mb)) as MemberPerson;
    expectProblem(await monthly(mm, 'member', 'from=2026-10&to=2026-10', mb), 403, 'FORBIDDEN');
    for (const role of ['receptionist', 'consultant', 'trainer'] as const) {
      const actor = await seedStaffActor(mb, role, { write: true });
      expectProblem(await monthly(actor, role, 'from=2026-10&to=2026-10', mb), 403, 'FORBIDDEN');
    }
  });

  it('the other branch of the organization is not counted, and sees only its own sales', async () => {
    const res = await monthly(mgrOther, 'manager', 'from=2026-10&to=2026-11', other);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']['months'].map((m: Json) => [m['month'], m['personal']])).toEqual([
      ['2026-10', { packages: 1, total_minor: 840000 }],
      ['2026-11', { packages: 1, total_minor: 840000 }],
    ]);
  });
  it('another organization selling in the same months is never counted', async () => {
    const before = await monthly(mgr, 'manager', 'from=2026-10&to=2026-11', mb);
    const foreign = await seedBranch();
    const foreignMgr = (await seedStaffActor(foreign, 'manager', { write: true })) as Person;
    const fm = (await seedMember(foreign)).memberId;
    await seedSale({ branch: foreign, staff: foreignMgr.staffId!, memberId: fm, soldOn: '2026-10-31', size: 48, level: 3, priceMinor: 840000 });
    await seedSale({ branch: foreign, staff: foreignMgr.staffId!, memberId: fm, soldOn: '2026-11-01', size: 48, level: 3, priceMinor: 840000 });
    const after = await monthly(mgr, 'manager', 'from=2026-10&to=2026-11', mb);
    expect(after.status, JSON.stringify(after.body)).toBe(200);
    expect(after.body['data']).toEqual(before.body['data']);
    const theirs = await monthly(foreignMgr, 'manager', 'from=2026-10&to=2026-11', foreign);
    expect(theirs.body['data']['months'].map((m: Json) => m['personal'])).toEqual([
      { packages: 1, total_minor: 840000 },
      { packages: 1, total_minor: 840000 },
    ]);
  });
});

// S10 (D518): `from` and `to` each take a day or a month; the first and last month count only the chosen days.
describe('monthly branch totals by days', () => {
  let db: Branch;
  let dm: Person;

  const counts = (res: Res): Array<[string, number]> =>
    res.body['data']['months'].map((m: Json) => [m['month'], m['personal']['packages']]);

  beforeAll(async () => {
    db = await seedBranch();
    dm = (await seedStaffActor(db, 'manager', { write: true })) as Person;
    const x = (await seedMember(db)).memberId;
    for (const soldOn of ['2026-10-14', '2026-10-15', '2026-11-10', '2026-11-11']) {
      await seedSale({ branch: db, staff: dm.staffId!, memberId: x, soldOn, size: 1, level: 1, priceMinor: 20000 });
    }
  });

  it('a day range counts only the chosen days of its first and last month', async () => {
    const res = await monthly(dm, 'manager', 'from=2026-10-15&to=2026-11-10', db);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(counts(res)).toEqual([['2026-10', 1], ['2026-11', 1]]);
    expect(res.body['data']['months'][0]['personal']['total_minor']).toBe(20000);
  });

  it('a range inside one month gives that one month', async () => {
    const res = await monthly(dm, 'manager', 'from=2026-10-15&to=2026-10-15', db);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(counts(res)).toEqual([['2026-10', 1]]);
  });

  it('a month and a day may be mixed', async () => {
    const a = await monthly(dm, 'manager', 'from=2026-10&to=2026-11-10', db);
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    expect(counts(a)).toEqual([['2026-10', 2], ['2026-11', 1]]);
    const b = await monthly(dm, 'manager', 'from=2026-10-15&to=2026-11', db);
    expect(b.status, JSON.stringify(b.body)).toBe(200);
    expect(counts(b)).toEqual([['2026-10', 1], ['2026-11', 2]]);
  });

  it('a day range may touch 24 months and not 25', async () => {
    const ok = await monthly(dm, 'manager', 'from=2024-12-15&to=2026-11-10', db);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body['data']['months']).toHaveLength(24);
    expect(ok.body['data']['months'][0]['month']).toBe('2024-12');
    expect(ok.body['data']['months'][23]['month']).toBe('2026-11');
    expectProblem(await monthly(dm, 'manager', 'from=2024-11-30&to=2026-11-01', db), 400, 'INVALID_REQUEST');
  });

  it('to before from by a day, and days that do not exist, are INVALID_REQUEST', async () => {
    for (const q of [
      'from=2026-11-11&to=2026-11-10',
      'from=2026-02-30&to=2026-03-01',
      'from=2026-13-01&to=2026-12-01',
      'from=0000-01-01&to=0000-01-02',
      'from=2026-11-1&to=2026-11-10',
      'from=2027-02-29&to=2027-03-01',
    ]) {
      expectProblem(await monthly(dm, 'manager', q, db), 400, 'INVALID_REQUEST');
    }
  });

  it('29 February 2028 is accepted as from', async () => {
    const res = await monthly(dm, 'manager', 'from=2028-02-29&to=2028-03-01', db);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(counts(res)).toEqual([['2028-02', 0], ['2028-03', 0]]);
  });

  it('a sale the day before from or the day after to is not counted; the days themselves are', async () => {
    const res = await monthly(dm, 'manager', 'from=2026-10-15&to=2026-11-10', db);
    // 10-14 and 11-11 are outside, 10-15 and 11-10 are on the edges
    expect(counts(res)).toEqual([['2026-10', 1], ['2026-11', 1]]);
    const edges = await monthly(dm, 'manager', 'from=2026-10-14&to=2026-11-11', db);
    expect(counts(edges)).toEqual([['2026-10', 2], ['2026-11', 2]]);
  });
});

describe('purchase history: branch and organization isolation', () => {
  let sibling: Branch;
  let foreign: Branch;
  let siblingMember: MemberPerson;
  let foreignMember: MemberPerson;
  let siblingConsultant: Person;
  let foreignConsultant: Person;

  beforeAll(async () => {
    sibling = await seedBranchIn(b.orgId);
    await owner`select app.seed_default_prices(${sibling.branchId}::uuid)`;
    siblingConsultant = (await seedStaffActor(sibling, 'consultant', { write: true })) as Person;
    siblingMember = (await seedMemberActor(sibling)) as MemberPerson;
    await seedSale({ branch: sibling, staff: siblingConsultant.staffId!, memberId: siblingMember.memberId, soldOn: '2026-10-10' });
    foreign = await seedBranch();
    foreignConsultant = (await seedStaffActor(foreign, 'consultant', { write: true })) as Person;
    foreignMember = (await seedMemberActor(foreign)) as MemberPerson;
    await seedSale({ branch: foreign, staff: foreignConsultant.staffId!, memberId: foreignMember.memberId, soldOn: '2026-10-10' });
  });

  it('a consultant of branch A asking for a member of sibling branch B (same organization) gets NOT_FOUND', async () => {
    const res = await history(consultant, 'consultant', siblingMember.memberId);
    expectProblem(res, 404, 'NOT_FOUND');
    expect(JSON.stringify(res.body)).not.toContain('2026-10-10');
  });

  it("the URL's branch B with branch A's acting context leaks nothing", async () => {
    const res = await history(consultant, 'consultant', siblingMember.memberId, sibling);
    expectProblem(res, 403, 'STAFF_GRANT_REQUIRED');
    expect(JSON.stringify(res.body)).not.toContain('2026-10-10');
    // and the same for a member of branch A under URL branch B
    const mine = await newMember();
    await seedSale({ memberId: mine.memberId, soldOn: '2026-10-11' });
    const mixed = await history(consultant, 'consultant', mine.memberId, sibling);
    expectProblem(mixed, 403, 'STAFF_GRANT_REQUIRED');
  });

  it('a consultant of another organization asking for a member of this one, and the reverse, gets NOT_FOUND', async () => {
    const m = await newMember();
    await seedSale({ memberId: m.memberId, soldOn: '2026-10-12' });
    expectProblem(await history(foreignConsultant, 'consultant', m.memberId, foreign), 404, 'NOT_FOUND');
    expectProblem(await history(consultant, 'consultant', foreignMember.memberId), 404, 'NOT_FOUND');
  });

  it("another organization's branch in the URL with this organization's actor leaks nothing", async () => {
    const res = await history(consultant, 'consultant', foreignMember.memberId, foreign);
    expectProblem(res, 403, 'STAFF_GRANT_REQUIRED');
    expect(JSON.stringify(res.body)).not.toContain('2026-10-10');
  });
});

describe('purchase history: the partner is hidden from a reader who may not see them', () => {
  it('a trainer who never trained the unlinked partner sees the couples sale with partner null; a consultant still sees the partner', async () => {
    const t = (await seedStaffActor(b, 'trainer', { write: true })) as Person;
    await addProfile(b, t.staffId!, 'trainer');
    const a = await newMember(trainerA);
    const partner = await newMember(trainerA);
    const link = await linkCouple(b, a.memberId, partner.memberId, manager.staffId!);
    await seedSale({
      kind: 'couples', size: 6, level: 1, priceMinor: 162000, soldOn: '2026-10-20', memberId: a.memberId,
      credited: [a.memberId, partner.memberId], coupleId: link.coupleId,
    });
    const version = (await owner`select version::int as v from app.couples where id = ${link.coupleId}`)[0]!['v'] as number;
    const unlinked = await callApi(app, b.branchId, manager, 'manager', 'POST', `couples/${link.coupleId}/unlink`, {
      expected_version: version, reason: 'ended',
    });
    expect(unlinked.status, JSON.stringify(unlinked.body)).toBe(200);
    // A moves from trainerA to t; the partner never has an appointment or assignment with t
    await owner`update app.trainer_assignments set valid_until = now() - interval '1 minute' where member_id = ${a.memberId}`;
    await owner`
      insert into app.trainer_assignments
        (organization_id, branch_id, member_id, trainer_staff_id, valid_from, reason, actor_role)
      values (${b.orgId}, ${b.branchId}, ${a.memberId}, ${t.staffId}, now() - interval '30 seconds', 'test assignment', 'manager')`;

    const asTrainer = await history(t, 'trainer', a.memberId);
    expect(asTrainer.status, JSON.stringify(asTrainer.body)).toBe(200);
    expect(asTrainer.body['data']['sales']).toHaveLength(1);
    expect(asTrainer.body['data']['sales'][0]).toMatchObject({ kind: 'couples', size: 6, partner: null });
    expect(JSON.stringify(asTrainer.body)).not.toContain(partner.memberId);

    const asConsultant = await history(consultant, 'consultant', a.memberId);
    expect(asConsultant.status, JSON.stringify(asConsultant.body)).toBe(200);
    expect(asConsultant.body['data']['sales'][0]['partner']).toMatchObject({
      member_id: partner.memberId, display_name: await nameOf(partner.memberId),
    });
  });
});
