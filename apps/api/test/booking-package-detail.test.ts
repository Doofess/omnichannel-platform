import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  fundByOverride,
  insertAppointment,
  linkCouple,
  seedCouplesPackage,
  seedImportBatch,
  seedImportRow,
  seedMemberActor,
  seedOperation,
  seedPackage,
  seedPeriod,
  seedStaff,
  seedType,
  type Actor,
} from '../../../tests/integration/db/support/fixtures.js';
import { addWindow, assignTrainer, at, seedBookingWorld, type BookingWorld, type MemberPerson } from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';

// S19 (D532), Task 1: the staff-only `credit.package_detail` / `partner_credit.package_detail` of an appointment: which
// session of the package it is (counted in booking order, imported use included), the package's count, use and expiry,
// and whether it is a free session. Over HTTP against the real database; row security decides who can read the package.

const nowIso = '2027-01-03T06:00:00Z'; // Sunday 08:00 local
const { app, db } = testApp({ now: () => new Date(nowIso) });
let w: BookingWorld;
let coupleType: string;
let futurePeriod = '';
const futureWindows: string[] = [];

beforeAll(async () => {
  w = await seedBookingWorld();
  coupleType = await seedType(w.b, 'couples_session', 60);
  futurePeriod = await seedPeriod(w.b, w.profA, '2027-01-17', { state: 'published_locked' });
  for (const d of [18, 19, 20, 21]) {
    futureWindows.push(await addWindow(w.b, futurePeriod, w.trainerA.staffId, at(`2027-01-${d}`, '08:00'), at(`2027-01-${d}`, '20:00')));
  }
  // move targets: Wed/Thu of the current published period
  await addWindow(w.b, w.perA1, w.trainerA.staffId, at('2027-01-06', '08:00'), at('2027-01-06', '20:00'));
}, 120_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };

const EXPIRES = '2027-06-30';
const hh = (h: number): string => `${String(h).padStart(2, '0')}:00`;
let slot = 0;
/** A fresh hour of trainer A in the extra published period (Mon-Thu 2027-01-18..21, 08:00-19:00). */
function nextSlot(): string {
  const i = slot++;
  return at(`2027-01-${18 + Math.floor(i / 11)}`, hh(8 + (i % 11)));
}
let moveSlot = 0;
const moveTarget = (): string => at('2027-01-06', hh(8 + moveSlot++));

async function http(method: string, path: string, actor: Actor, role: string, body?: Record<string, unknown>): Promise<Res> {
  const headers: Record<string, string> = { authorization: `Bearer ${await tokenFor(actor)}`, 'x-acting-role': role };
  if (body !== undefined) {
    headers['content-type'] = 'application/json';
    headers['idempotency-key'] = randomUUID();
  }
  const res = await app.request(`/api/v1/branches/${w.b.branchId}${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as Json };
}

async function newMember(count: number | null = 48): Promise<MemberPerson & { pkg: string }> {
  const m = (await seedMemberActor(w.b)) as MemberPerson;
  await assignTrainer(w.b, m.memberId, w.trainerA.staffId);
  const pkg = count === null ? '' : await seedPackage(w.b, m.memberId, { count, expiresOn: EXPIRES });
  return Object.assign(m, { pkg });
}

/** Books a trainer-A session through the API as a manager and returns the 201 answer. */
async function bookAnswer(memberId: string, startsAt: string = nextSlot(), typeId: string = w.typeT): Promise<Json> {
  const res = await http('POST', '/appointments', w.manager, 'manager', {
    member_id: memberId,
    provider_staff_id: w.trainerA.staffId,
    appointment_type_id: typeId,
    starts_at: startsAt,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body['data'] as Json;
}
const book = async (memberId: string, startsAt?: string): Promise<string> => (await bookAnswer(memberId, startsAt))['id'] as string;

async function read(id: string, actor: Actor = w.manager, role = 'manager'): Promise<Res> {
  return http('GET', `/appointments/${id}`, actor, role);
}
async function readData(id: string, actor: Actor = w.manager, role = 'manager'): Promise<Json> {
  const res = await read(id, actor, role);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body['data'] as Json;
}

/** An imported package (source import, the importer's `import_used` entry) with `usedAtImport` sessions already used. */
async function importedPackage(memberId: string, count: number, usedAtImport: number): Promise<string> {
  const batch = await seedImportBatch(w.b);
  const row = await seedImportRow(w.b, batch);
  const staffId = await seedStaff(w.b.orgId);
  const operationId = await seedOperation(w.b);
  const id = randomUUID();
  await owner.begin(async (tx) => {
    await tx`
      insert into app.workout_packages
        (id, organization_id, branch_id, member_id, count, used, expires_on, source, import_row_id, kind)
      values (${id}, ${w.b.orgId}, ${w.b.branchId}, ${memberId}, ${count}, ${usedAtImport}, ${EXPIRES}, 'import', ${row},
              'personal')`;
    await tx`
      insert into app.credit_ledger
        (organization_id, branch_id, member_id, package_id, entry_kind, delta, reason, actor_staff_id, actor_role, operation_id)
      values (${w.b.orgId}, ${w.b.branchId}, ${memberId}, ${id}, 'opening', ${count}, 'opening balance', ${staffId}, 'consultant',
              ${operationId})`;
    await tx`
      insert into app.credit_ledger
        (organization_id, branch_id, member_id, package_id, entry_kind, delta, reason, actor_staff_id, actor_role, operation_id)
      values (${w.b.orgId}, ${w.b.branchId}, ${memberId}, ${id}, 'import_used', ${-usedAtImport}, 'used before the import',
              ${staffId}, 'consultant', ${operationId})`;
  });
  return id;
}

/** A free-session package: a `free_workout` sale of size 1 and the package it credits. */
async function freePackage(memberId: string): Promise<string> {
  const staffId = await seedStaff(w.b.orgId);
  const operationId = await seedOperation(w.b);
  const saleId = randomUUID();
  const id = randomUUID();
  await owner.begin(async (tx) => {
    await tx`
      insert into app.package_sales
        (id, organization_id, branch_id, source, kind, size, level, price_minor, price_id, sold_on, member_id, sold_by_staff_id, reason)
      values (${saleId}, ${w.b.orgId}, ${w.b.branchId}, 'free_workout', 'personal', 1, null, 0, null, '2027-01-03', ${memberId},
              ${staffId}, 'goodwill')`;
    await tx`
      insert into app.workout_packages
        (id, organization_id, branch_id, member_id, count, used, expires_on, source, entered_by_staff_id, kind, sale_id)
      values (${id}, ${w.b.orgId}, ${w.b.branchId}, ${memberId}, 1, 0, ${EXPIRES}, 'consultant_entry', ${staffId}, 'personal',
              ${saleId})`;
    await tx`
      insert into app.credit_ledger
        (organization_id, branch_id, member_id, package_id, entry_kind, delta, reason, actor_staff_id, actor_role, operation_id)
      values (${w.b.orgId}, ${w.b.branchId}, ${memberId}, ${id}, 'opening', 1, 'opening balance', ${staffId}, 'consultant',
              ${operationId})`;
  });
  return id;
}

const detail = (n: number, count: number, used: number, free = false) => ({ number: n, count, used, expires_on: EXPIRES, free });

// =============================================================================================================
describe('credit.package_detail on the single read', () => {
  it('a manager reads the 3rd of 3 sessions booked from a 48-session package as number 3, used 3', async () => {
    const m = await newMember();
    const [a, b, c] = [await book(m.memberId), await book(m.memberId), await book(m.memberId)];
    const third = await readData(c);
    expect(third['credit']).toMatchObject({ source: 'package', package_id: m.pkg, returned: false, package_detail: detail(3, 48, 3) });
    expect((await readData(a))['credit']['package_detail']).toEqual(detail(1, 48, 3));
    expect((await readData(b))['credit']['package_detail']).toEqual(detail(2, 48, 3));
    expect(third['partner_credit']).toBeUndefined();
  });

  it('a session whose workout came back frees its place: the later one reads one lower, the returned one has no detail', async () => {
    const m = await newMember();
    const [a, b, c] = [await book(m.memberId), await book(m.memberId), await book(m.memberId)];
    const cancel = await http('POST', `/appointments/${b}/cancel`, w.manager, 'manager', {
      expected_version: 1, confirmed: true, reason: 'member is ill', return_credit: true,
    });
    expect(cancel.status, JSON.stringify(cancel.body)).toBe(200);
    // the cancel answer: the workout came back, so no detail
    expect(cancel.body['data']['credit']).toEqual({ source: 'package', package_id: m.pkg, package_expired_now: false, returned: true });
    expect((await readData(c))['credit']['package_detail']).toEqual(detail(2, 48, 2));
    expect((await readData(a))['credit']['package_detail']).toEqual(detail(1, 48, 2));
    const returned = (await readData(b))['credit'];
    expect(returned.returned).toBe(true);
    expect(returned.package_detail).toBeUndefined();
  });

  it('a package imported with 20 used numbers its first booked session 21', async () => {
    const m = await newMember(null);
    const pkg = await importedPackage(m.memberId, 48, 20);
    const first = await book(m.memberId);
    const second = await book(m.memberId);
    expect((await readData(first))['credit']).toMatchObject({ package_id: pkg, package_detail: detail(21, 48, 22) });
    expect((await readData(second))['credit']['package_detail']).toEqual(detail(22, 48, 22));
  });

  it('a free-session package reads free: true with count 1', async () => {
    const m = await newMember(null);
    await freePackage(m.memberId);
    const id = await book(m.memberId);
    expect((await readData(id))['credit']['package_detail']).toEqual(detail(1, 1, 1, true));
  });

  it('a couples session carries a detail on each partner side, and the couple\'s member gets none', async () => {
    const x = (await seedMemberActor(w.b)) as MemberPerson;
    const y = (await seedMemberActor(w.b)) as MemberPerson;
    const [A, B] = x.memberId < y.memberId ? [x, y] : [y, x];
    await assignTrainer(w.b, A.memberId, w.trainerA.staffId);
    await assignTrainer(w.b, B.memberId, w.trainerA.staffId);
    await linkCouple(w.b, A.memberId, B.memberId);
    const pkgs = await seedCouplesPackage(w.b, A.memberId, B.memberId, { count: 3, expiresOn: EXPIRES });
    const answer = await bookAnswer(A.memberId, nextSlot(), coupleType);
    const id = answer['id'] as string;
    // the book answer and the single read agree, and each side has its own package and numbers
    for (const data of [answer, await readData(id)]) {
      expect(data['credit']).toMatchObject({ source: 'package', package_id: pkgs[A.memberId], package_detail: detail(1, 3, 1) });
      expect(data['partner_credit']).toMatchObject({ source: 'package', package_id: pkgs[B.memberId], package_detail: detail(1, 3, 1) });
    }
    // the second session of the couple is the 2nd of each side's package
    const id2 = (await bookAnswer(A.memberId, nextSlot(), coupleType))['id'] as string;
    const d2 = await readData(id2);
    expect(d2['credit']['package_detail']).toEqual(detail(2, 3, 2));
    expect(d2['partner_credit']['package_detail']).toEqual(detail(2, 3, 2));
    // the member of the couple reads only their own side, without the staff detail
    const own = await readData(id, B as Actor, 'member');
    expect(own['credit']).toBeDefined();
    expect(JSON.stringify(own)).not.toContain('package_detail');
    expect(own['partner_credit']).toBeUndefined();
  });

  it('a member reads their own session without a package_detail', async () => {
    const m = await newMember();
    const id = await book(m.memberId);
    const own = await readData(id, m, 'member');
    expect(own['credit']).toMatchObject({ source: 'package', returned: false });
    expect(JSON.stringify(own)).not.toContain('package_detail');
  });

  it('a trainer reads the package of the partner they train and not the one they no longer train (row security decides)', async () => {
    const x = (await seedMemberActor(w.b)) as MemberPerson;
    const y = (await seedMemberActor(w.b)) as MemberPerson;
    const [A, B] = x.memberId < y.memberId ? [x, y] : [y, x];
    await assignTrainer(w.b, A.memberId, w.trainerA.staffId);
    await assignTrainer(w.b, B.memberId, w.trainerA.staffId);
    await linkCouple(w.b, A.memberId, B.memberId);
    await seedCouplesPackage(w.b, A.memberId, B.memberId, { count: 3, expiresOn: EXPIRES });
    const id = (await bookAnswer(A.memberId, nextSlot(), coupleType))['id'] as string;
    // trainer A stops training B but still trains A, so the session stays theirs and live, not history
    // (the couple is unlinked first: a linked couple must share a trainer)
    await owner.begin(async (tx) => {
      await tx`
        update app.couples set unlinked_at = now(), unlinked_by_staff_id = ${w.manager.staffId}, unlink_reason = 'test'
        where member_a = ${A.memberId} and member_b = ${B.memberId}`;
      await tx`update app.member_records set couple_id = null where id in (${A.memberId}, ${B.memberId})`;
      await tx`update app.trainer_assignments set valid_until = now() where member_id = ${B.memberId} and valid_until is null`;
    });
    const data = await readData(id, w.trainerA, 'trainer');
    expect(data['history']).toBe(false);
    expect(data['credit']['package_detail']).toEqual(detail(1, 3, 1));
    // B's ledger is no longer readable by trainer A, so no partner side (and no detail) comes back at all
    expect(data['partner_credit']?.['package_detail']).toBeUndefined();
  });

  it('a former trainer of a couples partner gets no detail on that side, even after a personal session with them (D133)', async () => {
    const x = (await seedMemberActor(w.b)) as MemberPerson;
    const y = (await seedMemberActor(w.b)) as MemberPerson;
    const [A, B] = x.memberId < y.memberId ? [x, y] : [y, x];
    await assignTrainer(w.b, A.memberId, w.trainerA.staffId);
    await assignTrainer(w.b, B.memberId, w.trainerA.staffId);
    // B once had a personal session with trainer A, so B's ledger stays readable to A after the hand-off (D380)
    await seedPackage(w.b, B.memberId, { count: 10, expiresOn: EXPIRES });
    await book(B.memberId);
    await linkCouple(w.b, A.memberId, B.memberId);
    await seedCouplesPackage(w.b, A.memberId, B.memberId, { count: 3, expiresOn: EXPIRES });
    const id = (await bookAnswer(A.memberId, nextSlot(), coupleType))['id'] as string;
    await owner.begin(async (tx) => {
      await tx`
        update app.couples set unlinked_at = now(), unlinked_by_staff_id = ${w.manager.staffId}, unlink_reason = 'test'
        where member_a = ${A.memberId} and member_b = ${B.memberId}`;
      await tx`update app.member_records set couple_id = null where id in (${A.memberId}, ${B.memberId})`;
      await tx`update app.trainer_assignments set valid_until = now() where member_id = ${B.memberId} and valid_until is null`;
    });
    const data = await readData(id, w.trainerA, 'trainer');
    expect(data['history']).toBe(false);
    expect(data['credit']['package_detail']).toEqual(detail(1, 3, 1));
    // B's package details belong to B's new trainer (D133)
    expect(data['partner_credit']).toBeDefined();
    expect(data['partner_credit']['package_detail']).toBeUndefined();
    // a manager still reads both sides
    expect((await readData(id))['partner_credit']['package_detail']).toEqual(detail(1, 3, 1));
  });

  it('a trainer reads a current trainee session with the detail, and a session of a member they no longer train without it (D133)', async () => {
    const m = await newMember();
    const id = await book(m.memberId);
    expect((await readData(id, w.trainerA, 'trainer'))['credit']['package_detail']).toEqual(detail(1, 48, 1));
    await owner`update app.trainer_assignments set valid_until = now() where member_id = ${m.memberId} and valid_until is null`;
    const history = await readData(id, w.trainerA, 'trainer');
    expect(history['history']).toBe(true);
    expect(history['credit']).toEqual({ source: 'package', returned: false });
  });

  it('a manager-override credit has no package_detail', async () => {
    const m = await newMember(null);
    const startsAt = at('2027-01-18', '19:00'); // inside the day's window, and an hour nextSlot never hands out
    const id = (await owner.begin(async (tx) => {
      const apptId = await insertAppointment(tx, w.b, {
        memberId: m.memberId, staffId: w.trainerA.staffId, profileId: w.profA, typeId: w.typeT, periodId: futurePeriod,
        startsAt, windowId: futureWindows[0]!, minutes: 60, accountId: w.trainerA.accountId, role: 'trainer',
      });
      await fundByOverride(tx, w.b, m.memberId, apptId, w.manager);
      return apptId;
    })) as string;
    const credit = (await readData(id))['credit'];
    expect(credit).toMatchObject({ source: 'manager_override', returned: false });
    expect(credit.package_detail).toBeUndefined();
  });
});

describe('package_detail on the answers of the writes', () => {
  it('the duration answer carries the same package_detail as the single read', async () => {
    const m = await newMember();
    await book(m.memberId);
    const id = await book(m.memberId);
    const res = await http('PATCH', `/appointments/${id}/duration`, w.manager, 'manager', {
      duration_minutes: 45, expected_version: 1, confirmed: true, reason: 'shorter',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']['duration_minutes']).toBe(45);
    expect(res.body['data']['credit']['package_detail']).toEqual(detail(2, 48, 2));
    expect(res.body['data']['credit']).toEqual((await readData(id))['credit']);
  });

  it('the move answer carries the same package_detail as the single read, and the number does not change', async () => {
    const m = await newMember();
    await book(m.memberId);
    const id = await book(m.memberId);
    const res = await http('POST', `/appointments/${id}/move`, w.manager, 'manager', {
      starts_at: moveTarget(), expected_version: 1, confirmed: true, reason: 'moved',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']['credit']['package_detail']).toEqual(detail(2, 48, 2));
    expect(res.body['data']['credit']).toEqual((await readData(id))['credit']);
  });

  it('the book answer carries the detail', async () => {
    const m = await newMember();
    expect((await bookAnswer(m.memberId))['credit']['package_detail']).toEqual(detail(1, 48, 1));
  });
});

describe('package_detail stays out of lists', () => {
  it('the appointment list and the calendar carry none', async () => {
    const m = await newMember();
    const id = await book(m.memberId);
    const list = await http('GET', `/appointments?member_id=${m.memberId}`, w.manager, 'manager');
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    expect((list.body['data'] as Json[]).map((a) => a['id'])).toContain(id);
    expect(JSON.stringify(list.body)).not.toContain('package_detail');
    const cal = await http('GET', `/calendar?from=2027-01-17T22:00:00Z&to=2027-01-22T22:00:00Z`, w.manager, 'manager');
    expect(cal.status, JSON.stringify(cal.body)).toBe(200);
    expect(JSON.stringify(cal.body)).toContain(id);
    expect(JSON.stringify(cal.body)).not.toContain('package_detail');
  });
});
