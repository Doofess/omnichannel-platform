import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  assignTrainer,
  bookTrainerSession,
  linkCouple,
  seedBranch,
  seedBranchIn,
  seedCouplesPackage,
  seedMember,
  seedPackage,
  seedStaff,
  seedStaffActor,
  type Actor,
  type Branch,
} from '../../../tests/integration/db/support/fixtures.js';
import { testApp, tokenFor } from './support/harness.js';
import { addProfile, addWindow, assignTrainer as assignTrainerPlain, at, seedBookingWorld, type BookingWorld } from './support/booking.js';

// D472: GET members?with_workouts=true lists the trainees a trainer can book (usable personal workouts, or a linked
// trainee whose partner and they both hold usable couples workouts), and every staff member body carries the partner's
// couples count. The clock is 00:30 on 4 January in Asia/Jerusalem, still 3 January in UTC, so a UTC-date bug shows.

const { app, db } = testApp({ now: () => new Date('2027-01-03T22:30:00Z') });

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };

const KEYS = [
  'personal', 'expToday', 'expYesterday', 'none', 'usedUp', 'coupleA', 'coupleB', 'linkedNoCouples', 'partnerNC',
  'ownCouples', 'partnerZero', 'relinked', 'former', 'partnerExpired', 'inactiveWith', 'other',
] as const;
type Key = (typeof KEYS)[number];

let b: Branch;
let T: Actor & { staffId: string };
let U: Actor & { staffId: string };
let manager: Actor;
let consultant: Actor;
let receptionist: Actor;
const id = {} as Record<Key, string>;

async function setUsedUp(memberId: string, kind: 'personal' | 'couples'): Promise<void> {
  // The deferred ledger check (workout_packages_ledger_check) wants a consume entry per used workout; the filter reads
  // only the package row, so the check is skipped for this synthetic write (as other integration tests do).
  await owner.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`update app.workout_packages set used = count where member_id = ${memberId} and kind = ${kind}`;
  });
}

beforeAll(async () => {
  b = await seedBranch();
  T = (await seedStaffActor(b, 'trainer', { write: true })) as typeof T;
  U = (await seedStaffActor(b, 'trainer', { write: true })) as typeof U;
  await addProfile(b, T.staffId, 'trainer');
  await addProfile(b, U.staffId, 'trainer');
  manager = await seedStaffActor(b, 'manager', { write: true });
  consultant = await seedStaffActor(b, 'consultant', { write: true });
  receptionist = await seedStaffActor(b, 'receptionist', { write: true });

  for (const [i, key] of KEYS.entries()) {
    const m = await seedMember(b, key === 'inactiveWith' ? { active: false } : {});
    id[key] = m.memberId;
    // names in a fixed order, so the cursor test knows it
    await owner`update app.customers set name_en = ${'n' + String(i).padStart(2, '0') + key} where id = ${m.customerId}`;
    await assignTrainer(b, m.memberId, key === 'other' ? U.staffId : T.staffId);
  }

  await seedPackage(b, id.personal, { count: 3 });
  await seedPackage(b, id.expToday, { count: 1, expiresOn: '2027-01-04' });
  await seedPackage(b, id.expYesterday, { count: 1, expiresOn: '2027-01-03' });
  await seedPackage(b, id.usedUp, { count: 2 });
  await setUsedUp(id.usedUp, 'personal');
  await seedPackage(b, id.inactiveWith, { count: 2 });
  await seedPackage(b, id.other, { count: 3 });

  // coupleA and coupleB: a couples package expiring today in Jerusalem, so both sides count
  await linkCouple(b, id.coupleA, id.coupleB);
  await seedCouplesPackage(b, id.coupleA, id.coupleB, { count: 2, expiresOn: '2027-01-04' });

  // linkedNoCouples and partnerNC: one workout each, both used up
  await linkCouple(b, id.linkedNoCouples, id.partnerNC);
  await seedCouplesPackage(b, id.linkedNoCouples, id.partnerNC, { count: 1 });
  await setUsedUp(id.linkedNoCouples, 'couples');
  await setUsedUp(id.partnerNC, 'couples');

  // ownCouples has 2, partnerZero has none left
  await linkCouple(b, id.ownCouples, id.partnerZero);
  await seedCouplesPackage(b, id.ownCouples, id.partnerZero, { count: 2 });
  await setUsedUp(id.partnerZero, 'couples');

  // relinked: 2 usable from the old purchase with `former`; the new purchase with partnerExpired expired yesterday
  const old = await linkCouple(b, id.relinked, id.former);
  await seedCouplesPackage(b, id.relinked, id.former, { count: 2 });
  const staffId = await seedStaff(b.orgId);
  await owner.begin(async (tx) => {
    await tx`
      update app.couples set unlinked_at = now(), unlinked_by_staff_id = ${staffId}, unlink_reason = 'test'
      where id = ${old.coupleId}`;
    await tx`update app.member_records set couple_id = null where couple_id = ${old.coupleId}`;
  });
  await linkCouple(b, id.relinked, id.partnerExpired);
  await seedCouplesPackage(b, id.relinked, id.partnerExpired, { count: 1, expiresOn: '2027-01-03' });
}, 180_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

async function get(actor: Actor, role: string, branchId: string, path: string): Promise<Res> {
  const res = await app.request(`/api/v1/branches/${branchId}/${path}`, {
    headers: { authorization: `Bearer ${await tokenFor(actor)}`, 'x-acting-role': role },
  });
  return { status: res.status, body: (await res.json()) as Json };
}
async function list(actor: Actor, role: string, query: string, branchId = b.branchId): Promise<Json[]> {
  const res = await get(actor, role, branchId, `members${query}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body['data'] as Json[];
}
const idsOf = (rows: Json[]): Set<string> => new Set(rows.map((r) => r['id'] as string));
const rowOf = (rows: Json[], memberId: string): Json | undefined => rows.find((r) => r['id'] === memberId);
function expectProblem(res: Res, status: number, code: string): void {
  expect({ status: res.status, code: res.body['code'] }).toEqual({ status, code });
}
const T_SET = (): Key[] => ['personal', 'expToday', 'coupleA', 'coupleB', 'inactiveWith'];
const LEFT_OUT: Key[] = ['ownCouples', 'partnerZero', 'relinked', 'former', 'partnerExpired'];

describe('member list filter with_workouts (D472)', () => {
  it('trainer_filter_lists_only_trainees_who_can_book', async () => {
    const rows = await list(T, 'trainer', '?with_workouts=true&limit=100');
    expect(idsOf(rows)).toEqual(new Set(T_SET().map((k) => id[k])));
    expect(rowOf(rows, id.inactiveWith)!['bookable']).toBe(false);
    for (const k of LEFT_OUT) expect(idsOf(rows).has(id[k]), k).toBe(false);
  });

  it('partner_at_zero_couples_makes_the_trainee_not_bookable_for_couples', async () => {
    const plain = await list(T, 'trainer', '?limit=100');
    expect(rowOf(plain, id.ownCouples)!['couples_credit']).toMatchObject({ available: 2 });
    const rows = await list(T, 'trainer', '?with_workouts=true&limit=100');
    expect(idsOf(rows).has(id.ownCouples)).toBe(false);
    expect(idsOf(rows).has(id.partnerZero)).toBe(false);
  });

  it('partner_package_expired_by_jerusalem_date_leaves_the_trainee_out', async () => {
    const ids = idsOf(await list(T, 'trainer', '?with_workouts=true&limit=100'));
    expect(ids.has(id.relinked)).toBe(false);
    expect(ids.has(id.partnerExpired)).toBe(false);
    expect(ids.has(id.coupleA)).toBe(true);
    expect(ids.has(id.coupleB)).toBe(true);
  });

  it('staff_member_body_carries_the_partners_couples_count', async () => {
    const one = async (actor: Actor, role: string, k: Key): Promise<Json> => {
      const res = await get(actor, role, b.branchId, `members/${id[k]}`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return res.body['data'] as Json;
    };
    const own = await one(T, 'trainer', 'ownCouples');
    expect(own['partner'].couples_available).toBe(0);
    expect(own['couples_credit'].available).toBe(2);
    expect((await one(T, 'trainer', 'relinked'))['partner'].couples_available).toBe(0);
    expect((await one(T, 'trainer', 'coupleA'))['partner'].couples_available).toBe(2);
    expect((await one(manager, 'manager', 'ownCouples'))['partner'].couples_available).toBe(0);
    const rows = await list(T, 'trainer', '?limit=100');
    expect(rowOf(rows, id.ownCouples)!['partner'].couples_available).toBe(0);
    expect(rowOf(rows, id.relinked)!['partner'].couples_available).toBe(0);
    expect(rowOf(rows, id.coupleA)!['partner'].couples_available).toBe(2);
    // the partner's own count is the partner's, not the member's: partnerZero sees ownCouples' 2
    expect(rowOf(rows, id.partnerZero)!['partner'].couples_available).toBe(2);
  });

  it('partner_count_is_null_where_credit_is_hidden', async () => {
    const res = await get(receptionist, 'receptionist', b.branchId, `members/${id.coupleA}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']['couples_credit']).toBeNull();
    expect(res.body['data']['partner']).toHaveProperty('couples_available', null);
  });

  it('manager_and_consultant_may_use_the_filter', async () => {
    for (const [actor, role] of [[manager, 'manager'], [consultant, 'consultant']] as const) {
      const ids = idsOf(await list(actor, role, '?with_workouts=true&limit=100'));
      for (const k of [...T_SET(), 'other' as Key]) expect(ids.has(id[k]), `${role} ${k}`).toBe(true);
      for (const k of LEFT_OUT) expect(ids.has(id[k]), `${role} ${k}`).toBe(false);
    }
  });

  it('receptionist_filter_is_forbidden', async () => {
    expectProblem(await get(receptionist, 'receptionist', b.branchId, 'members?with_workouts=true'), 403, 'FORBIDDEN');
  });

  it('bad_value_is_invalid_request', async () => {
    expectProblem(await get(T, 'trainer', b.branchId, 'members?with_workouts=yes'), 400, 'INVALID_REQUEST');
  });

  it('filter_pages_with_the_cursor', async () => {
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 10; i++) {
      const res: Res = await get(T, 'trainer', b.branchId, `members?with_workouts=true&limit=1${cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`}`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      for (const r of res.body['data'] as Json[]) seen.push(r['id']);
      cursor = res.body['page'].next_cursor;
      if (!res.body['page'].has_more) break;
    }
    // in name order: the names carry the seed order of KEYS
    const expected = KEYS.filter((k) => T_SET().includes(k)).map((k) => id[k]);
    expect(seen).toEqual(expected);
  });

  it('filter_combines_with_search', async () => {
    const rows = await list(T, 'trainer', '?with_workouts=true&search=personal');
    expect(rows.map((r) => r['id'])).toEqual([id.personal]);
  });

  it('tenant_isolation', async () => {
    const second = await seedBranchIn(b.orgId);
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${second.orgId}, ${second.branchId}, ${T.staffId}, 'trainer', true, true)`;
    const rows = await list(T, 'trainer', '?with_workouts=true&limit=100', second.branchId);
    const seen = idsOf(rows);
    for (const k of KEYS) expect(seen.has(id[k]), k).toBe(false);
    expect(rows).toEqual([]);

    const otherOrg = await seedBranch();
    const stranger = await seedStaffActor(otherOrg, 'trainer');
    expectProblem(await get(stranger, 'trainer', b.branchId, 'members?with_workouts=true'), 403, 'STAFF_GRANT_REQUIRED');
  });
});

describe('member list filter: a trainer never sees another trainers trainee (D472)', () => {
  let w: BookingWorld;
  let hidden: string;
  beforeAll(async () => {
    w = await seedBookingWorld();
    const m = await seedMember(w.b);
    hidden = m.memberId;
    await assignTrainerPlain(w.b, hidden, w.trainerB.staffId);
    const pkg = await seedPackage(w.b, hidden, { count: 3 });
    const start = at('2027-01-07', '09:00');
    const windowId = await addWindow(w.b, w.perA1, w.trainerA.staffId, start, at('2027-01-07', '10:00'));
    await bookTrainerSession(owner, w.b, {
      packageId: pkg, memberId: hidden, staffId: w.trainerA.staffId, profileId: w.profA, typeId: w.typeT,
      periodId: w.perA1, startsAt: start, minutes: 60, accountId: w.trainerA.accountId, windowId,
    });
  }, 180_000);

  it('trainer_filter_never_shows_another_trainers_trainee', async () => {
    const plain = await list(w.trainerA, 'trainer', '?limit=100', w.b.branchId);
    expect(idsOf(plain).has(hidden)).toBe(true); // RLS shows a member with an appointment with the trainer
    const filtered = await list(w.trainerA, 'trainer', '?with_workouts=true&limit=100', w.b.branchId);
    expect(idsOf(filtered).has(hidden)).toBe(false);
    expect(idsOf(filtered).has(w.mA.memberId)).toBe(true);
  });
});
