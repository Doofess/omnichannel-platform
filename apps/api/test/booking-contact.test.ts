import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import { seedSpecialHours, type Actor } from '../../../tests/integration/db/support/fixtures.js';
import { bookTrainerSession } from '../../../tests/integration/db/support/fixtures.js';
import { MON, TUE, addWindow, at, seedBookingWorld, type BookingWorld } from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';

// Plan 3, Task 8: appointment contact links, the prepared WhatsApp reminder and the outside-branch-hours list, over
// HTTP against the real database. Time is pinned through deps.now (Sunday 2027-01-03 08:00 local).

const nowIso = '2027-01-03T06:00:00Z';
const { app, db } = testApp({ now: () => new Date(nowIso) });
let w: BookingWorld;
let w2: BookingWorld; // a second world for the reassignment test

const TRAINER_B_PHONE = '+972501112233';
const CONSULTANT_PHONE = '+972502223344';

beforeAll(async () => {
  w = await seedBookingWorld();
  w2 = await seedBookingWorld();
}, 120_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };

async function call(world: BookingWorld, actor: Actor, role: string, path: string, query: Record<string, string> = {}): Promise<Res> {
  const headers: Record<string, string> = { authorization: `Bearer ${await tokenFor(actor)}`, 'x-acting-role': role };
  const qs = new URLSearchParams(query).toString();
  const res = await app.request(`/api/v1/branches/${world.b.branchId}${path}${qs === '' ? '' : `?${qs}`}`, { headers });
  const body = (await res.json()) as Json;
  if (res.status === 200) {
    const text = JSON.stringify(body);
    expect(text).not.toContain(world.b.orgId);
    expect(text).not.toContain('organization_id');
  }
  return { status: res.status, body };
}
const get = (actor: Actor, role: string, path: string, query: Record<string, string> = {}, world = w) =>
  call(world, actor, role, path, query);

function expectProblem(res: Res, status: number, code: string): void {
  expect(res.status).toBe(status);
  expect(res.body['code']).toBe(code);
}

const digits = (e164: string): string => e164.replace(/\D/g, '');
async function branchPhone(world: BookingWorld): Promise<string> {
  const [row] = await owner`select whatsapp_phone_e164 as p from app.branches where id = ${world.b.branchId}`;
  return row!['p'] as string;
}
async function optIn(world: BookingWorld, staffId: string, phone: string | null, optedIn = true): Promise<void> {
  await owner`
    update app.provider_profiles set whatsapp_opt_in = ${optedIn}, whatsapp_phone_e164 = ${phone}
    where branch_id = ${world.b.branchId} and staff_id = ${staffId}`;
}

describe('GET /appointments/:id/contact', () => {
  it('member contact for an own trainer session: the trainer only once the trainer has opted in (D104)', async () => {
    // not opted in: the branch number
    const before = await get(w.mB, 'member', `/appointments/${w.appts.bOne}/contact`);
    expect(before.status).toBe(200);
    expect(before.body['data']).toEqual({
      destination: 'branch',
      whatsapp_url: `https://wa.me/${digits(await branchPhone(w))}`,
    });
    await optIn(w, w.trainerB.staffId, TRAINER_B_PHONE);
    const after = await get(w.mB, 'member', `/appointments/${w.appts.bOne}/contact`);
    expect(after.body['data']).toEqual({ destination: 'trainer', whatsapp_url: `https://wa.me/${digits(TRAINER_B_PHONE)}` });
    expect(typeof after.body['request_id']).toBe('string');
    // opting out again returns the branch
    await optIn(w, w.trainerB.staffId, TRAINER_B_PHONE, false);
    expect((await get(w.mB, 'member', `/appointments/${w.appts.bOne}/contact`)).body['data']).toMatchObject({ destination: 'branch' });
    await optIn(w, w.trainerB.staffId, TRAINER_B_PHONE);
  });

  it('opt-in of another trainer does not leak to a member of a different trainer', async () => {
    // mA is trained by trainer A, who has not opted in, even though trainer B has
    const res = await get(w.mA, 'member', `/appointments/${w.appts.aMine}/contact`);
    expect(res.body['data']).toMatchObject({ destination: 'branch' });
    expect(JSON.stringify(res.body)).not.toContain(digits(TRAINER_B_PHONE));
  });

  it('a consultant meeting always goes to the branch, even if the consultant opted in', async () => {
    await optIn(w, w.consultant.staffId, CONSULTANT_PHONE);
    const res = await get(w.mNone, 'member', `/appointments/${w.appts.cOne}/contact`);
    expect(res.body['data']).toEqual({ destination: 'branch', whatsapp_url: `https://wa.me/${digits(await branchPhone(w))}` });
    expect(JSON.stringify(res.body)).not.toContain(digits(CONSULTANT_PHONE));
  });

  it("another member's appointment, an unknown id and a non-UUID are all 404", async () => {
    expectProblem(await get(w.mA, 'member', `/appointments/${w.appts.aOther}/contact`), 404, 'NOT_FOUND');
    expectProblem(await get(w.mA, 'member', `/appointments/${randomUUID()}/contact`), 404, 'NOT_FOUND');
    expectProblem(await get(w.mA, 'member', '/appointments/not-a-uuid/contact'), 404, 'NOT_FOUND');
  });

  it('staff (visible row, no contact action) → FORBIDDEN; a cancelled appointment → APPOINTMENT_CANCELLED', async () => {
    expectProblem(await get(w.manager, 'manager', `/appointments/${w.appts.aMine}/contact`), 403, 'FORBIDDEN');
    expectProblem(await get(w.trainerA, 'trainer', `/appointments/${w.appts.aMine}/contact`), 403, 'FORBIDDEN');
    expectProblem(await get(w.mA, 'member', `/appointments/${w.appts.aCancelled}/contact`), 409, 'APPOINTMENT_CANCELLED');
  });
});

describe('GET /appointments/:id/prepared-whatsapp-reminder', () => {
  async function memberPhone(memberId: string): Promise<string> {
    const [row] = await owner`select phone_e164 as p from app.member_records where id = ${memberId}`;
    return row!['p'] as string;
  }

  it('own trainee: Hebrew text with the local date and time, a wa.me link to the member, nothing sent', async () => {
    const res = await get(w.trainerA, 'trainer', `/appointments/${w.appts.aMine}/prepared-whatsapp-reminder`);
    expect(res.status).toBe(200);
    const d = res.body['data'] as Json;
    expect(Object.keys(d).sort()).toEqual(['delivery_status', 'prepared_text', 'whatsapp_url']);
    expect(d['delivery_status']).toBe('not_tracked');
    // 2027-01-05 10:00 +02:00 local
    expect(d['prepared_text']).toContain('10:00');
    expect(d['prepared_text']).toContain('05/01/2027');
    expect(d['prepared_text']).toMatch(/[֐-׿]/);
    const phone = digits(await memberPhone(w.mA.memberId));
    expect(d['whatsapp_url'].startsWith(`https://wa.me/${phone}?text=`)).toBe(true);
    expect(decodeURIComponent(d['whatsapp_url'].split('?text=')[1])).toBe(d['prepared_text']);
    expect(d['whatsapp_url']).not.toContain(' ');
    // no other member's name or phone
    const [other] = await owner`
      select c.display_name as n, m.phone_e164 as p from app.member_records m join app.customers c on c.id = m.customer_id
      where m.id = ${w.mOther.memberId}`;
    expect(JSON.stringify(res.body)).not.toContain(other!['n'] as string);
    expect(JSON.stringify(res.body)).not.toContain(digits(other!['p'] as string));
  });

  it('language=he is the default, language=en gives English; anything else is INVALID_REQUEST', async () => {
    const path = `/appointments/${w.appts.aMine}/prepared-whatsapp-reminder`;
    const he = await get(w.trainerA, 'trainer', path, { language: 'he' });
    const def = await get(w.trainerA, 'trainer', path);
    expect(he.body['data']).toEqual(def.body['data']);
    const en = await get(w.trainerA, 'trainer', path, { language: 'en' });
    expect(en.body['data']['prepared_text']).toContain('10:00');
    expect(en.body['data']['prepared_text']).not.toMatch(/[֐-׿]/);
    expectProblem(await get(w.trainerA, 'trainer', path, { language: 'fr' }), 400, 'INVALID_REQUEST');
  });

  it('a consultant (own meeting), the manager, the member and the receptionist → FORBIDDEN', async () => {
    const meeting = `/appointments/${w.appts.cOne}/prepared-whatsapp-reminder`;
    expectProblem(await get(w.consultant, 'consultant', meeting), 403, 'FORBIDDEN');
    expectProblem(await get(w.manager, 'manager', meeting), 403, 'FORBIDDEN');
    expectProblem(await get(w.receptionist, 'receptionist', meeting), 403, 'FORBIDDEN');
    const session = `/appointments/${w.appts.aMine}/prepared-whatsapp-reminder`;
    expectProblem(await get(w.manager, 'manager', session), 403, 'FORBIDDEN');
    expectProblem(await get(w.mA, 'member', session), 403, 'FORBIDDEN');
  });

  it("another trainer's session, an unknown id → 404", async () => {
    expectProblem(await get(w.trainerB, 'trainer', `/appointments/${w.appts.aMine}/prepared-whatsapp-reminder`), 404, 'NOT_FOUND');
    expectProblem(await get(w.trainerA, 'trainer', `/appointments/${randomUUID()}/prepared-whatsapp-reminder`), 404, 'NOT_FOUND');
  });

  it('a cancelled session → APPOINTMENT_CANCELLED', async () => {
    expectProblem(
      await get(w.trainerA, 'trainer', `/appointments/${w.appts.aCancelled}/prepared-whatsapp-reminder`),
      409,
      'APPOINTMENT_CANCELLED',
    );
  });

  it('a trainer reassigned away from the member is FORBIDDEN (D133 retained read)', async () => {
    const path = `/appointments/${w2.appts.aMine}/prepared-whatsapp-reminder`;
    expect((await get(w2.trainerA, 'trainer', path, {}, w2)).status).toBe(200);
    await owner`
      update app.trainer_assignments set valid_until = now() - interval '1 hour'
      where member_id = ${w2.mA.memberId} and valid_until is null`;
    await owner`
      insert into app.trainer_assignments
        (organization_id, branch_id, member_id, trainer_staff_id, valid_from, reason, actor_role)
      values (${w2.b.orgId}, ${w2.b.branchId}, ${w2.mA.memberId}, ${w2.trainerB.staffId},
              now() - interval '1 hour', 'reassigned', 'manager')`;
    expectProblem(await get(w2.trainerA, 'trainer', path, {}, w2), 403, 'FORBIDDEN');
  });
});

describe('GET /appointments/outside-branch-hours', () => {
  const RANGE = { from: '2027-01-03T22:00:00Z', to: '2027-01-10T22:00:00Z' }; // Mon 2027-01-04 .. Sun 2027-01-10 local
  const ids = (res: Res): string[] => (res.body['data'] as Json[]).map((r) => r['id'] as string);
  const list = (actor: Actor, role: string, q: Record<string, string> = {}) =>
    get(actor, role, '/appointments/outside-branch-hours', { ...RANGE, ...q });

  it('after a special-hours change it shows the affected appointment to its provider and the manager, not to others', async () => {
    // Tuesday 2027-01-05 is now open 12:00-14:00 only; aMine (trainer A, 10:00-11:00) is outside
    await seedSpecialHours(w.b, { date: TUE, closed: false, windows: [['12:00', '14:00']] });
    const mgr = await list(w.manager, 'manager');
    expect(mgr.status).toBe(200);
    expect(ids(mgr)).toEqual([w.appts.aMine]);
    expect(mgr.body['data'][0]).toMatchObject({
      id: w.appts.aMine,
      status: 'confirmed',
      outside_branch_hours: true,
      local_date: '2027-01-05',
      effective_windows: [{ start: '12:00', end: '14:00' }],
      hours_revision: expect.any(Number),
    });
    expect(mgr.body['page']).toMatchObject({ next_cursor: null, has_more: false });
    expect(ids(await list(w.trainerA, 'trainer'))).toEqual([w.appts.aMine]);
    expect(ids(await list(w.trainerB, 'trainer'))).toEqual([]);
    expect(ids(await list(w.consultant, 'consultant'))).toEqual([]);
    // a provider filter cannot widen the caller's own scope
    expect(ids(await list(w.trainerB, 'trainer', { provider_staff_id: w.trainerA.staffId }))).toEqual([]);
    expect(ids(await list(w.trainerA, 'trainer', { provider_staff_id: w.trainerB.staffId }))).toEqual([]);
    expect(ids(await list(w.manager, 'manager', { provider_staff_id: w.trainerA.staffId }))).toEqual([w.appts.aMine]);
    expect(ids(await list(w.manager, 'manager', { provider_staff_id: w.trainerB.staffId }))).toEqual([]);
    // members and the receptionist have no access
    expectProblem(await list(w.mA, 'member'), 403, 'STAFF_GRANT_REQUIRED');
    expectProblem(await list(w.receptionist, 'receptionist'), 403, 'STAFF_GRANT_REQUIRED');
  });

  it('a closed day lists confirmed appointments only, scoped per provider, paged by cursor', async () => {
    await seedSpecialHours(w.b, { date: MON, closed: true, windows: [] });
    const mgr = await list(w.manager, 'manager');
    const all = ids(mgr);
    expect(new Set(all)).toEqual(new Set([w.appts.aOther, w.appts.bOne, w.appts.cOne, w.appts.aMine]));
    expect(all).not.toContain(w.appts.aCancelled);
    const closed = (mgr.body['data'] as Json[]).find((r) => r['id'] === w.appts.aOther)!;
    expect(closed).toMatchObject({ local_date: '2027-01-04', effective_windows: [] });
    // start order, ties by id
    expect(all[all.length - 1]).toBe(w.appts.aMine);

    const seen: string[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 5; i += 1) {
      const page = await list(w.manager, 'manager', { limit: '2', ...(cursor === undefined ? {} : { cursor }) });
      seen.push(...ids(page));
      cursor = page.body['page'].next_cursor ?? undefined;
      if (cursor === undefined) break;
    }
    expect(seen).toEqual(all);

    expect(new Set(ids(await list(w.trainerA, 'trainer')))).toEqual(new Set([w.appts.aOther, w.appts.aMine]));
    expect(ids(await list(w.trainerB, 'trainer'))).toEqual([w.appts.bOne]);
    expect(ids(await list(w.consultant, 'consultant'))).toEqual([w.appts.cOne]);
  });

  it('appointments that fit the hours, or fall outside the range, are not listed', async () => {
    const empty = await list(w.manager, 'manager', { from: '2027-01-05T22:00:00Z', to: '2027-01-08T22:00:00Z' });
    expect(ids(empty)).toEqual([]);
    const justAMine = await list(w.manager, 'manager', { from: '2027-01-05T07:00:00Z', to: '2027-01-05T09:00:00Z' });
    expect(ids(justAMine)).toEqual([w.appts.aMine]);
  });

  it('range rules: from/to required, from < to, at most 31 days, real instants', async () => {
    const p = '/appointments/outside-branch-hours';
    expectProblem(await get(w.manager, 'manager', p, { to: RANGE.to }), 400, 'INVALID_REQUEST');
    expectProblem(await get(w.manager, 'manager', p, { from: RANGE.from }), 400, 'INVALID_REQUEST');
    expectProblem(await get(w.manager, 'manager', p, { from: RANGE.to, to: RANGE.from }), 400, 'TIME_RANGE_INVALID');
    expectProblem(await get(w.manager, 'manager', p, { from: RANGE.from, to: RANGE.from }), 400, 'TIME_RANGE_INVALID');
    expectProblem(
      await get(w.manager, 'manager', p, { from: '2027-01-01T00:00:00Z', to: '2027-02-02T00:00:00Z' }),
      400,
      'TIME_RANGE_INVALID',
    );
    expect((await get(w.manager, 'manager', p, { from: '2027-01-01T00:00:00Z', to: '2027-02-01T00:00:00Z' })).status).toBe(200);
    expectProblem(await get(w.manager, 'manager', p, { from: '2027-02-30T00:00:00Z', to: '2027-03-01T00:00:00Z' }), 400, 'INVALID_REQUEST');
    expectProblem(await get(w.manager, 'manager', p, { from: '2027-01-04T00:00:00', to: RANGE.to }), 400, 'INVALID_REQUEST');
    expectProblem(await list(w.manager, 'manager', { limit: '0' }), 400, 'INVALID_REQUEST');
    expectProblem(await list(w.manager, 'manager', { cursor: 'nope' }), 400, 'INVALID_CURSOR');
    expectProblem(await list(w.manager, 'manager', { provider_staff_id: 'x' }), 400, 'INVALID_REQUEST');
  });

  it("a trainee's session with another provider (hand-off) is not in the trainer's own list", async () => {
    const w3 = await seedBookingWorld();
    // trainer B holds a session of trainer A's trainee mA (Tuesday 08:00-09:00), and Tuesday is then open 12:00-14:00 only
    const win = await addWindow(w3.b, w3.perB1, w3.trainerB.staffId, at(TUE, '08:00'), at(TUE, '12:00'));
    const [pkg] = await owner`select id::text as id from app.workout_packages where member_id = ${w3.mA.memberId} limit 1`;
    const handedOff = await bookTrainerSession(owner, w3.b, {
      packageId: pkg!['id'] as string, memberId: w3.mA.memberId, staffId: w3.trainerB.staffId, profileId: w3.profB,
      typeId: w3.typeT, periodId: w3.perB1, startsAt: at(TUE, '08:00'), minutes: 60, accountId: w3.trainerB.accountId,
      windowId: win,
    });
    await seedSpecialHours(w3.b, { date: TUE, closed: false, windows: [['12:00', '14:00']] });
    const q = { from: '2027-01-03T22:00:00Z', to: '2027-01-10T22:00:00Z' };
    const path = '/appointments/outside-branch-hours';
    const idsOf = (r: Res): string[] => (r.body['data'] as Json[]).map((x) => x['id'] as string);
    expect(idsOf(await get(w3.trainerB, 'trainer', path, q, w3))).toEqual([handedOff]);
    expect(idsOf(await get(w3.trainerA, 'trainer', path, q, w3))).toEqual([w3.appts.aMine]);
    expect(new Set(idsOf(await get(w3.manager, 'manager', path, q, w3)))).toEqual(new Set([handedOff, w3.appts.aMine]));
  }, 60_000);
});
