import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import { randomPhone, seedPackage, type Actor } from '../../../tests/integration/db/support/fixtures.js';
import { seedBookingWorld, type BookingWorld } from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';

// Plan 14, Task 4: the member list, the member card and phone registration over HTTP, against the real database.
// Time is pinned to Monday 2027-01-04 (local date) so the membership expiry decides `bookable` deterministically.

const { app, db } = testApp({ now: () => new Date('2027-01-04T10:00:00Z') });
let w: BookingWorld;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };

beforeAll(async () => {
  w = await seedBookingWorld();
}, 120_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

async function send(
  world: BookingWorld,
  method: 'GET' | 'POST',
  actor: Actor,
  role: string,
  path: string,
  body?: Record<string, unknown>,
  query = '',
): Promise<Res> {
  const headers: Record<string, string> = { authorization: `Bearer ${await tokenFor(actor)}`, 'x-acting-role': role };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET') headers['idempotency-key'] = randomUUID();
  const res = await app.request(`/api/v1/branches/${world.b.branchId}/${path}${query}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as Json };
}

function expectProblem(res: Res, status: number, code: string): void {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  expect(res.body['code']).toBe(code);
}

/** A fresh 5-digit client number for each registration (D286); the world's organization is private to this file. */
let numbers = 30000;
const num = (): string => String(numbers++);

const register = (world: BookingWorld, actor: Actor, role: string, body: Record<string, unknown>) =>
  send(world, 'POST', actor, role, 'members', body);
const list = (world: BookingWorld, actor: Actor, role: string, query = '') =>
  send(world, 'GET', actor, role, 'members', undefined, query);
const read = (world: BookingWorld, actor: Actor, role: string, id: string) =>
  send(world, 'GET', actor, role, `members/${id}`);

describe('register', () => {
  const staff = (): [string, Actor][] => [
    ['receptionist', w.receptionist],
    ['manager', w.manager],
  ];

  it('a trainer and a consultant are refused with STAFF_GRANT_REQUIRED and no member is created (D466)', async () => {
    for (const [role, actor] of [['trainer', w.trainerA], ['consultant', w.consultant]] as [string, Actor][]) {
      const phone = randomPhone();
      expectProblem(await register(w, actor, role, { display_name: `New ${role}`, client_number: num(), phone_e164: phone }), 403, 'STAFF_GRANT_REQUIRED');
      const n = (await owner`select count(*)::int as n from app.member_records where branch_id = ${w.b.branchId} and phone_e164 = ${phone}`)[0]!['n'];
      expect(n, role).toBe(0);
    }
  });

  it('form_of_address in the body is 400 INVALID_REQUEST (D464) and no member is created', async () => {
    const phone = randomPhone();
    expectProblem(await register(w, w.receptionist, 'receptionist', { display_name: 'New Member', client_number: num(), phone_e164: phone, form_of_address: 'feminine' }), 400, 'INVALID_REQUEST');
    const n = (await owner`select count(*)::int as n from app.member_records where branch_id = ${w.b.branchId} and phone_e164 = ${phone}`)[0]!['n'];
    expect(n).toBe(0);
  });

  it('each registering staff role (receptionist, manager) registers a phone: 201, inactive, not bookable, registered (D094, D220, D466)', async () => {
    for (const [role, actor] of staff()) {
      const phone = randomPhone();
      const res = await register(w, actor, role, { display_name: `  New ${role}  `, client_number: num(), phone_e164: phone });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      const m = res.body['data'];
      expect(m).toMatchObject({
        branch_id: w.b.branchId,
        display_name: `New ${role}`,
        form_of_address: null,
        phone_e164: phone,
        active: false,
        bookable: false,
        membership_expires_on: null,
        membership_current: true,
        admission_state: 'registered',
        assigned_trainer: null,
        version: 1,
      });
      const [row] = await owner`
        select m.id::text as id, m.active, m.workout_history_state, c.display_name, c.form_of_address
        from app.member_records m join app.customers c on c.id = m.customer_id
        where m.organization_id = ${w.b.orgId} and m.branch_id = ${w.b.branchId} and m.phone_e164 = ${phone}`;
      expect(row).toMatchObject({ id: m.id, active: false, workout_history_state: 'none', display_name: `New ${role}` });
      const [reg] = await owner`
        select registered_by_staff_id::text as staff, id::text as id from app.phone_registry
        where organization_id = ${w.b.orgId} and branch_id = ${w.b.branchId} and phone_e164 = ${phone}`;
      expect(reg?.['staff']).toBe(actor.staffId);
      const events = await owner`
        select actor_role, actor_staff_id::text as staff, registry_id::text as registry from app.admission_events
        where member_id = ${m.id} and event_kind = 'register'`;
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ actor_role: role, staff: actor.staffId, registry: reg?.['id'] });
    }
  });

  it('a member acting role is refused', async () => {
    const res = await register(w, w.mA, 'member', { display_name: 'Nope', client_number: num(), phone_e164: randomPhone() });
    expect(res.status).toBe(403);
    expect(['STAFF_GRANT_REQUIRED', 'FORBIDDEN']).toContain(res.body['code']);
  });

  it('a malformed phone is PHONE_INVALID', async () => {
    for (const phone of ['0501234567', '+0123456789', 'abc', '+972']) {
      expectProblem(await register(w, w.receptionist, 'receptionist', { display_name: 'X', client_number: num(), phone_e164: phone }), 400, 'PHONE_INVALID');
    }
  });

  it('a blank name or an unknown field is INVALID_REQUEST', async () => {
    expectProblem(await register(w, w.receptionist, 'receptionist', { display_name: '   ', client_number: num(), phone_e164: randomPhone() }), 400, 'INVALID_REQUEST');
    expectProblem(
      await register(w, w.receptionist, 'receptionist', { display_name: 'X Y', client_number: num(), phone_e164: randomPhone(), active: true }),
      400,
      'INVALID_REQUEST',
    );
  });

  // Before D466 a trainer, who cannot see the first member, also got PHONE_ALREADY_REGISTERED. A trainer no longer registers
  // (the refusal is the grant answer, so a refused role cannot probe for a registered phone), and every registrar sees
  // all members, so the case now covers a second registrar and the refused trainer.
  it('the same phone twice is PHONE_ALREADY_REGISTERED; a trainer is refused, not told the phone is taken', async () => {
    const phone = randomPhone();
    expect((await register(w, w.receptionist, 'receptionist', { display_name: 'First One', client_number: num(), phone_e164: phone })).status).toBe(201);
    expectProblem(await register(w, w.manager, 'manager', { display_name: 'Second dup', client_number: num(), phone_e164: phone }), 409, 'PHONE_ALREADY_REGISTERED');
    expectProblem(await register(w, w.trainerB, 'trainer', { display_name: 'Third dup', client_number: num(), phone_e164: phone }), 403, 'STAFF_GRANT_REQUIRED');
    const n = (await owner`select count(*)::int as n from app.member_records where branch_id = ${w.b.branchId} and phone_e164 = ${phone}`)[0]!['n'];
    expect(n).toBe(1);
    // the losing attempts left no customer behind
    const c = (await owner`select count(*)::int as c from app.customers where organization_id = ${w.b.orgId} and display_name in ('Second dup', 'Third dup')`)[0]!['c'];
    expect(c).toBe(0);
  });

  it('two concurrent registrations of one phone give one 201 and one PHONE_ALREADY_REGISTERED', async () => {
    for (let i = 0; i < 3; i++) {
      const phone = randomPhone();
      const [a, b] = await Promise.all([
        register(w, w.receptionist, 'receptionist', { display_name: 'Race A', client_number: num(), phone_e164: phone }),
        register(w, w.manager, 'manager', { display_name: 'Race B', client_number: num(), phone_e164: phone }),
      ]);
      const statuses = [a.status, b.status].sort();
      expect(statuses, JSON.stringify([a.body, b.body])).toEqual([201, 409]);
      expect([a, b].find((r) => r.status === 409)?.body['code']).toBe('PHONE_ALREADY_REGISTERED');
    }
  });

  it('replaying one Idempotency-Key returns the stored 201 without a second member', async () => {
    const phone = randomPhone();
    const key = randomUUID();
    const replayNumber = num();
    const go = async () =>
      app.request(`/api/v1/branches/${w.b.branchId}/members`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${await tokenFor(w.receptionist)}`,
          'x-acting-role': 'receptionist',
          'content-type': 'application/json',
          'idempotency-key': key,
        },
        body: JSON.stringify({ display_name: 'Replay Name', client_number: replayNumber, phone_e164: phone }),
      });
    const first = await go();
    const second = await go();
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(((await second.json()) as Json)['data']['id']).toBe(((await first.json()) as Json)['data']['id']);
    const n = (await owner`select count(*)::int as n from app.member_records where branch_id = ${w.b.branchId} and phone_e164 = ${phone}`)[0]!['n'];
    expect(n).toBe(1);
  });
});

describe('list', () => {
  const ids = (res: Res): string[] => (res.body['data'] as Json[]).map((m) => m['id']);

  it('a trainer sees only trainees and members with appointments with them; a receptionist sees all', async () => {
    const a = await list(w, w.trainerA, 'trainer', '?limit=100');
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    const mine = [w.mA, w.mOther, w.mNoCredit, w.mInactive].map((m) => m.memberId).sort();
    expect(ids(a).sort()).toEqual(mine);
    expect(ids(a)).not.toContain(w.mB.memberId);
    expect(ids(a)).not.toContain(w.mNone.memberId);

    const b = await list(w, w.trainerB, 'trainer', '?limit=100');
    expect(ids(b)).toEqual([w.mB.memberId]);

    const r = await list(w, w.receptionist, 'receptionist', '?limit=100');
    expect(r.status).toBe(200);
    for (const m of [w.mA, w.mOther, w.mB, w.mNone, w.mNoCredit, w.mInactive]) expect(ids(r)).toContain(m.memberId);
    expect(r.body['page']).toMatchObject({ has_more: false, next_cursor: null });
    expect(r.body['data'].every((m: Json) => m['credit'] === null)).toBe(true);
  });

  it('a member may not list', async () => {
    expectProblem(await list(w, w.mA, 'member'), 403, 'STAFF_GRANT_REQUIRED');
  });

  it('search matches a name substring and a phone prefix; % and _ in search are literal', async () => {
    // L16: display_name follows name_he and name_en, so the fixture sets the English name.
    await owner`update app.customers set name_en = 'Dana Percent 50%off'
      where id = (select customer_id from app.member_records where id = ${w.mA.memberId})`;
    await owner`update app.customers set name_en = 'Dana Under_score'
      where id = (select customer_id from app.member_records where id = ${w.mOther.memberId})`;
    await owner`update app.customers set name_en = 'Dana Plain 50Xoff'
      where id = (select customer_id from app.member_records where id = ${w.mB.memberId})`;
    const found = async (q: string) => ids(await list(w, w.manager, 'manager', `?search=${encodeURIComponent(q)}&limit=100`));
    // names of the other seeded members are 'member-<uuid>' and may contain neither '%' nor '_'
    expect((await found('percent')).sort()).toEqual([w.mA.memberId]);
    expect((await found('dana')).sort()).toEqual([w.mA.memberId, w.mOther.memberId, w.mB.memberId].sort());
    expect(await found('50%off')).toEqual([w.mA.memberId]);
    expect(await found('%')).toEqual([w.mA.memberId]);
    expect(await found('_')).toEqual([w.mOther.memberId]);
    expect(await found('n_d')).toEqual([]);

    const phone = (await owner`select phone_e164 as phone from app.member_records where id = ${w.mNone.memberId}`)[0]!['phone'];
    expect(await found(phone)).toEqual([w.mNone.memberId]);
    expect(await found(phone.slice(0, -2))).toContain(w.mNone.memberId);
    // a phone fragment from the middle is not a prefix
    expect(await found(phone.slice(4, -2))).not.toContain(w.mNone.memberId);
  });

  it('a phone typed in the local form (0...) also finds the +972 number; the other arms are unchanged (#142)', async () => {
    const found = async (q: string) => ids(await list(w, w.manager, 'manager', `?search=${encodeURIComponent(q)}&limit=100`));
    const phone = String((await owner`select phone_e164 as phone from app.member_records where id = ${w.mNone.memberId}`)[0]!['phone']);
    expect(phone.startsWith('+972')).toBe(true);
    const local = '0' + phone.slice(4);
    // the whole number, and a prefix of it, typed locally
    expect(await found(local)).toEqual([w.mNone.memberId]);
    expect(await found(local.slice(0, -2))).toContain(w.mNone.memberId);
    // with a hyphen and a space, as people type it
    const spaced = `${local.slice(0, 3)}-${local.slice(3, 6)} ${local.slice(6)}`;
    expect(await found(spaced)).toEqual([w.mNone.memberId]);
    // pasted forms: brackets and a dot, and the direction marks WhatsApp and contact apps put around a copied number
    expect(await found(`(${local.slice(0, 3)}) ${local.slice(3, 6)}.${local.slice(6)}`)).toEqual([w.mNone.memberId]);
    expect(await found(`\u202a${spaced}\u202c`)).toEqual([w.mNone.memberId]);
    // the +972 form with separators, as WhatsApp shows it
    expect(await found(`${phone.slice(0, 4)} ${phone.slice(4, 6)}-${phone.slice(6)}`)).toEqual([w.mNone.memberId]);
    // digits that match no stored phone find nobody by phone
    expect(await found('0509999999')).toEqual([]);
    // the +972 form still works, and the raw form is not a substring match
    expect(await found(phone)).toEqual([w.mNone.memberId]);
    expect(await found(phone.slice(0, -2))).toContain(w.mNone.memberId);
    expect(await found(phone.slice(4, -2))).not.toContain(w.mNone.memberId);
    // a non-digit term is not turned into a phone
    expect(await found('dana-0')).toEqual([]);
    // a client number that starts with 0 is still found by the client-number arm, with the term as typed
    await owner`update app.customer_numbers set client_number = '07123'
      where customer_id = (select customer_id from app.member_records where id = ${w.mB.memberId})`;
    expect(await found('0712')).toEqual([w.mB.memberId]);
    expect(await found('07123')).toEqual([w.mB.memberId]);
  });

  it('a phone with +972 (0), with 00 or with rarer marks between the digits finds the member; marks are dropped from names too (#150)', async () => {
    const found = async (q: string) => ids(await list(w, w.manager, 'manager', `?search=${encodeURIComponent(q)}&limit=100`));
    const phone = String((await owner`select phone_e164 as phone from app.member_records where id = ${w.mNone.memberId}`)[0]!['phone']);
    const national = phone.slice(4);
    // the trunk zero in brackets after the country code, and the 00 international prefix
    expect(await found(`+972 (0)${national.slice(0, 2)}-${national.slice(2)}`)).toEqual([w.mNone.memberId]);
    expect(await found(`00972-${national.slice(0, 2)}-${national.slice(2)}`)).toEqual([w.mNone.memberId]);
    expect(await found(`00972 (0)${national.slice(0, -2)}`)).toContain(w.mNone.memberId);
    // a zero-width space, a word joiner, an Arabic letter mark and the Hebrew maqaf between the digits
    expect(await found(`0${national.slice(0, 2)}\u200b${national.slice(2, 5)}\u2060${national.slice(5)}`)).toEqual([w.mNone.memberId]);
    expect(await found(`\u061c0${national.slice(0, 2)}\u05be${national.slice(2)}`)).toEqual([w.mNone.memberId]);
    // a 00 number that matches no stored phone finds nobody by phone
    expect(await found('00972509999999')).toEqual([]);

    // names: an invisible or direction mark in the term no longer hides the name; the maqaf in a name is kept
    await owner`update app.customers set name_en = 'Dana Marks'
      where id = (select customer_id from app.member_records where id = ${w.mA.memberId})`;
    await owner`update app.customers set name_he = ${'בן\u05beדוד'}
      where id = (select customer_id from app.member_records where id = ${w.mOther.memberId})`;
    expect(await found('\u200fDana Ma\u200brks\u200e')).toEqual([w.mA.memberId]);
    expect(await found('\u2067בן\u05beדוד\u2069')).toEqual([w.mOther.memberId]);
    expect(await found('בןדוד')).toEqual([]);
    // a name stored with a mark (pasted that way) is found typed plainly, and pasted with the mark
    await owner`update app.customers set name_en = ${'Noa\u200e Marked'}
      where id = (select customer_id from app.member_records where id = ${w.mB.memberId})`;
    expect(await found('Noa Marked')).toEqual([w.mB.memberId]);
    expect(await found('Noa\u200e Marked')).toEqual([w.mB.memberId]);
    // a term of marks only, or of marks and spaces, is no search: the list is the same as without one
    expect((await found('\u200e \u200f')).sort()).toEqual(ids(await list(w, w.manager, 'manager', '?limit=100')).sort());
    expect((await found('\u200e\u200f')).sort()).toEqual(ids(await list(w, w.manager, 'manager', '?limit=100')).sort());
  });

  it('filters by exact phone, assigned trainer and active; pages with a cursor', async () => {
    const phone = (await owner`select phone_e164 as phone from app.member_records where id = ${w.mB.memberId}`)[0]!['phone'];
    expect(ids(await list(w, w.manager, 'manager', `?phone_e164=${encodeURIComponent(phone)}`))).toEqual([w.mB.memberId]);
    expect(ids(await list(w, w.manager, 'manager', `?assigned_trainer_id=${w.trainerB.staffId}`))).toEqual([w.mB.memberId]);
    const inactive = ids(await list(w, w.manager, 'manager', '?active=false&limit=100'));
    expect(inactive).toContain(w.mInactive.memberId);
    expect(inactive).not.toContain(w.mA.memberId);

    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const res: Res = await list(w, w.manager, 'manager', `?limit=2${cursor === null ? '' : `&cursor=${cursor}`}`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      seen.push(...ids(res));
      cursor = res.body['page']['next_cursor'];
      pages++;
    } while (cursor !== null && pages < 100);
    const all = ids(await list(w, w.manager, 'manager', '?limit=100'));
    expect(seen).toEqual(all);
    expect(new Set(seen).size).toBe(seen.length);
    expect(pages).toBeGreaterThan(1);
  });

  it('bad query values are INVALID_REQUEST or INVALID_CURSOR', async () => {
    for (const q of ['?limit=0', '?limit=101', '?active=maybe', '?assigned_trainer_id=nope', '?phone_e164=123', '?bogus=1']) {
      expectProblem(await list(w, w.manager, 'manager', q), 400, 'INVALID_REQUEST');
    }
    expectProblem(await list(w, w.manager, 'manager', '?cursor=zzz'), 400, 'INVALID_CURSOR');
  });
});

describe('read', () => {
  it('a member reads their own Member; another member id is NOT_FOUND', async () => {
    const own = await read(w, w.mA, 'member', w.mA.memberId);
    expect(own.status, JSON.stringify(own.body)).toBe(200);
    const left = (await owner`
      select coalesce(sum(count - used), 0)::int as left from app.workout_packages where member_id = ${w.mA.memberId}`)[0]!['left'];
    // the member cannot read staff rows, so the name comes through the member's provider directory
    const trainerName = (await owner`select display_name from app.staff_members where id = ${w.trainerA.staffId}`)[0]!['display_name'];
    expect(trainerName).toBeTruthy();
    expect(own.body['data']).toMatchObject({
      id: w.mA.memberId,
      branch_id: w.b.branchId,
      active: true,
      bookable: true,
      membership_current: true,
      membership_expires_on: null,
      admission_state: 'registered',
      assigned_trainer: { staff_id: w.trainerA.staffId, display_name: trainerName },
      credit: { available: left, expired_unused: 0, override_consumptions: 0, bought: true },
      // plan 15: no partner, and the couples credit is a separate (empty) figure
      couple_id: null,
      partner: null,
      couples_credit: { available: 0, expired_unused: 0, override_consumptions: 0, bought: false },
    });
    expectProblem(await read(w, w.mA, 'member', w.mOther.memberId), 404, 'NOT_FOUND');
    expectProblem(await read(w, w.mA, 'member', randomUUID()), 404, 'NOT_FOUND');
    expectProblem(await read(w, w.mA, 'member', 'not-a-uuid'), 404, 'NOT_FOUND');
  });

  it('a receptionist sees credit null; a consultant and a manager see credit', async () => {
    const r = await read(w, w.receptionist, 'receptionist', w.mA.memberId);
    expect(r.status).toBe(200);
    expect(r.body['data']['credit']).toBeNull();
    expect(r.body['data']['couples_credit']).toBeNull();
    expect(r.body['data']['phone_e164']).toMatch(/^\+/);
    for (const [role, actor] of [['consultant', w.consultant], ['manager', w.manager]] as const) {
      const res = await read(w, actor, role, w.mA.memberId);
      expect(res.body['data']['credit']).toMatchObject({ available: expect.any(Number), expired_unused: 0 });
    }
  });

  it('a trainer sees credit only for their current trainee (D133) and cannot read other members', async () => {
    const mine = await read(w, w.trainerA, 'trainer', w.mA.memberId);
    expect(mine.body['data']['credit']).not.toBeNull();
    expect(mine.body['data']['assigned_trainer']).toMatchObject({ staff_id: w.trainerA.staffId });
    expectProblem(await read(w, w.trainerB, 'trainer', w.mA.memberId), 404, 'NOT_FOUND');
    expectProblem(await read(w, w.trainerA, 'trainer', w.mB.memberId), 404, 'NOT_FOUND');

    // End mOther's assignment: trainer A still has an appointment with them, so the member stays visible, without credit.
    await owner`update app.trainer_assignments set valid_until = now() where member_id = ${w.mOther.memberId} and valid_until is null`;
    const former = await read(w, w.trainerA, 'trainer', w.mOther.memberId);
    expect(former.status, JSON.stringify(former.body)).toBe(200);
    expect(former.body['data']['credit']).toBeNull();
    expect(former.body['data']['assigned_trainer']).toBeNull();
  });

  it('bookable follows the switch and the membership expiry (inclusive, local date)', async () => {
    await owner`update app.member_records set membership_expires_on = '2027-01-04' where id = ${w.mNoCredit.memberId}`;
    let res = await read(w, w.manager, 'manager', w.mNoCredit.memberId);
    expect(res.body['data']).toMatchObject({ membership_expires_on: '2027-01-04', membership_current: true, bookable: true });
    await owner`update app.member_records set membership_expires_on = '2027-01-03' where id = ${w.mNoCredit.memberId}`;
    res = await read(w, w.manager, 'manager', w.mNoCredit.memberId);
    expect(res.body['data']).toMatchObject({ active: true, membership_current: false, bookable: false });
    const off = await read(w, w.manager, 'manager', w.mInactive.memberId);
    expect(off.body['data']).toMatchObject({ active: false, membership_current: true, bookable: false });
  });

  it('credit splits usable and expired-unused workouts (expiry day inclusive)', async () => {
    await seedPackage(w.b, w.mNone.memberId, { count: 3, expiresOn: '2027-01-03' });
    await seedPackage(w.b, w.mNone.memberId, { count: 4, expiresOn: '2027-01-04' });
    const res = await read(w, w.manager, 'manager', w.mNone.memberId);
    expect(res.status).toBe(200);
    expect(res.body['data']['credit']).toEqual({ available: 4, expired_unused: 3, override_consumptions: 0, bought: true });
  });
});
