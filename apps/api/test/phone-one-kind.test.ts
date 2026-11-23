import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import { randomPhone, seedBranch, seedMember, seedStaff, type Actor } from '../../../tests/integration/db/support/fixtures.js';
import { seedBookingWorld, type BookingWorld } from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';

// D473 as revised by D500: a phone is in a branch's member pool or its staff pool, never both. The database guard
// (app.guard_phone_one_kind) answers 409 PHONE_IS_STAFF over HTTP, and the refused request writes nothing. A staff create
// with a live client's phone asks for confirmation first (CLIENT_MOVE_CONFIRMATION_REQUIRED; phone-pools.test.ts moves it).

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

/** A fresh 5-digit client number per registration; the world's organization is private to this file. */
let numbers = 40000;
const num = (): string => String(numbers++);

const registerClient = (phone: string, clientNumber = num()) =>
  post(w.receptionist, 'receptionist', 'members', { display_name: 'New Client', client_number: clientNumber, phone_e164: phone });
const createStaff = (phone: string) =>
  post(w.manager, 'manager', 'staff', { display_name: 'New Person', phone_e164: phone, roles: ['trainer'] });

const count = async (query: PromiseLike<readonly Record<string, unknown>[]>): Promise<number> => Number((await query)[0]!['n']);

describe('phone one kind over HTTP (D473)', () => {
  it('a receptionist registering a client with a staff member\'s phone gets 409 PHONE_IS_STAFF, and nothing is written', async () => {
    const phone = randomPhone();
    const staffId = await seedStaff(w.b.orgId, phone);
    // in the branch's staff pool: a live grant here (a staff member with no grant in this branch is in no pool of it)
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${w.b.orgId}, ${w.b.branchId}, ${staffId}, 'trainer', true, true)`;
    const clientNumber = num();
    const customersBefore = await count(owner`select count(*)::int as n from app.customers where organization_id = ${w.b.orgId}`);

    const res = await registerClient(phone, clientNumber);
    expect(res.status, JSON.stringify(res.body)).toBe(409);
    expect(res.body['code']).toBe('PHONE_IS_STAFF');

    expect(await count(owner`select count(*)::int as n from app.customers where organization_id = ${w.b.orgId}`)).toBe(customersBefore);
    expect(
      await count(owner`select count(*)::int as n from app.customer_numbers where organization_id = ${w.b.orgId} and client_number = ${clientNumber}`),
    ).toBe(0);
    expect(await count(owner`select count(*)::int as n from app.member_records where organization_id = ${w.b.orgId} and phone_e164 = ${phone}`)).toBe(0);
    expect(await count(owner`select count(*)::int as n from app.phone_registry where organization_id = ${w.b.orgId} and phone_e164 = ${phone}`)).toBe(0);
  });

  it('a manager creating staff with a client\'s phone gets 409 CLIENT_MOVE_CONFIRMATION_REQUIRED, and no staff row or grant is written', async () => {
    const phone = randomPhone();
    await seedMember(w.b, { phone });
    const grantsBefore = await count(owner`select count(*)::int as n from app.staff_role_grants where organization_id = ${w.b.orgId}`);
    const staffBefore = await count(owner`select count(*)::int as n from app.staff_members where organization_id = ${w.b.orgId}`);

    const res = await createStaff(phone);
    expect(res.status, JSON.stringify(res.body)).toBe(409);
    expect(res.body['code']).toBe('CLIENT_MOVE_CONFIRMATION_REQUIRED');

    expect(await count(owner`select count(*)::int as n from app.staff_members where organization_id = ${w.b.orgId} and phone_e164 = ${phone}`)).toBe(0);
    expect(await count(owner`select count(*)::int as n from app.staff_members where organization_id = ${w.b.orgId}`)).toBe(staffBefore);
    expect(await count(owner`select count(*)::int as n from app.staff_role_grants where organization_id = ${w.b.orgId}`)).toBe(grantsBefore);
  });

  it('two concurrent requests, POST members and POST staff with one phone: one 201, one 409 with the other kind\'s code', async () => {
    const phone = randomPhone();
    const [client, staff] = await Promise.all([registerClient(phone), createStaff(phone)]);
    const detail = JSON.stringify([client.body, staff.body]);
    expect([client.status, staff.status].sort(), detail).toEqual([201, 409]);
    if (client.status === 201) {
      // the phone lock orders the two: the staff create then reads the committed client and asks for the move
      expect(staff.body['code'], detail).toBe('CLIENT_MOVE_CONFIRMATION_REQUIRED');
    } else {
      expect(client.body['code'], detail).toBe('PHONE_IS_STAFF');
    }
    const members = await count(owner`select count(*)::int as n from app.member_records where organization_id = ${w.b.orgId} and phone_e164 = ${phone}`);
    const staff2 = await count(owner`select count(*)::int as n from app.staff_members where organization_id = ${w.b.orgId} and phone_e164 = ${phone}`);
    expect(members + staff2).toBe(1);
  });

  it('a receptionist of organization A registers a phone that is staff in organization B: 201', async () => {
    const phone = randomPhone();
    const otherOrg = await seedBranch();
    await seedStaff(otherOrg.orgId, phone);
    const res = await registerClient(phone);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
  });
});
