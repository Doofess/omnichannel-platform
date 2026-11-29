import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import { randomPhone, seedStaffActor, type Actor } from '../../../tests/integration/db/support/fixtures.js';
import { seedBookingWorld, type BookingWorld, type Person } from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';

// Plan 30, Task 6 (D286, D305): the client ID number over HTTP, against the real database. Staff type it in when they
// register a member; changing it later needs members.edit_client_number, a reason and an audit row.

const { app, db } = testApp({ now: () => new Date('2027-01-04T10:00:00Z') });
let w: BookingWorld;
let vice: Person;
let fitness: Person;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };

beforeAll(async () => {
  w = await seedBookingWorld();
  vice = (await seedStaffActor(w.b, 'vice_manager', { write: true })) as Person;
  fitness = (await seedStaffActor(w.b, 'fitness_manager', { write: true })) as Person;
}, 120_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

async function send(
  method: 'GET' | 'POST' | 'PATCH',
  actor: Actor,
  role: string,
  path: string,
  body?: Record<string, unknown>,
  query = '',
): Promise<Res> {
  const headers: Record<string, string> = { authorization: `Bearer ${await tokenFor(actor)}`, 'x-acting-role': role };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET') headers['idempotency-key'] = randomUUID();
  const res = await app.request(`/api/v1/branches/${w.b.branchId}/${path}${query}`, {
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

/** Four or five digits, unique per call within this file's organization. */
let counter = 0;
const freshNumber = (): string => String(20000 + counter++);

const register = (actor: Actor, role: string, body: Record<string, unknown>): Promise<Res> =>
  send('POST', actor, role, 'members', body);
const patchNumber = (actor: Actor, role: string, id: string, body: Record<string, unknown>): Promise<Res> =>
  send('PATCH', actor, role, `members/${id}/client-number`, body);

async function registered(clientNumber = freshNumber()): Promise<{ id: string; number: string; version: number; phone: string }> {
  const phone = randomPhone();
  const res = await register(w.receptionist, 'receptionist', { display_name: 'Num Test', phone_e164: phone, client_number: clientNumber });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { id: res.body['data']['id'], number: clientNumber, version: res.body['data']['version'], phone };
}

const numberRows = async (clientNumber: string): Promise<number> =>
  (await owner`select count(*)::int as n from app.customer_numbers where organization_id = ${w.b.orgId} and client_number = ${clientNumber}`)[0]![
    'n'
  ] as number;

describe('registering with a client number', () => {
  it('returns client_number to staff, for every staff role that registers (D466)', async () => {
    const staff: [string, Actor][] = [
      ['receptionist', w.receptionist],
      ['manager', w.manager],
      ['vice_manager', vice],
    ];
    for (const [role, actor] of staff) {
      const number = freshNumber();
      const res = await register(actor, role, { display_name: `Reg ${role}`, phone_e164: randomPhone(), client_number: number });
      expect(res.status, `${role}: ${JSON.stringify(res.body)}`).toBe(201);
      expect(res.body['data']['client_number'], role).toBe(number);
      expect(await numberRows(number), role).toBe(1);
    }
  });

  it('a trainer, a consultant and the fitness manager are refused with STAFF_GRANT_REQUIRED and nothing is written (D466)', async () => {
    const staff: [string, Actor][] = [
      ['trainer', w.trainerA],
      ['consultant', w.consultant],
      ['fitness_manager', fitness],
    ];
    for (const [role, actor] of staff) {
      const number = freshNumber();
      const phone = randomPhone();
      expectProblem(await register(actor, role, { display_name: `Reg ${role}`, phone_e164: phone, client_number: number }), 403, 'STAFF_GRANT_REQUIRED');
      expect(await numberRows(number), role).toBe(0);
      const [row] = await owner`select count(*)::int as n from app.member_records where organization_id = ${w.b.orgId} and phone_e164 = ${phone}`;
      expect(row?.['n'], role).toBe(0);
    }
  });

  it('keeps leading zeros', async () => {
    const res = await register(w.receptionist, 'receptionist', {
      display_name: 'Zero Lead',
      phone_e164: randomPhone(),
      client_number: '00042',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body['data']['client_number']).toBe('00042');
    const read = await send('GET', w.manager, 'manager', `members/${res.body['data']['id']}`);
    expect(read.body['data']['client_number']).toBe('00042');
  });

  it('a duplicate number answers 409 CLIENT_NUMBER_TAKEN and writes nothing', async () => {
    const first = await registered();
    const phone = randomPhone();
    expectProblem(
      await register(w.manager, 'manager', { display_name: 'Dup number', phone_e164: phone, client_number: first.number }),
      409,
      'CLIENT_NUMBER_TAKEN',
    );
    const [row] = await owner`select count(*)::int as n from app.member_records where organization_id = ${w.b.orgId} and phone_e164 = ${phone}`;
    expect(row?.['n']).toBe(0);
    expect(await numberRows(first.number)).toBe(1);
  });

  // Before D466 this case was a trainer who cannot see the first member and still gets CLIENT_NUMBER_TAKEN. Only trainers
  // have a narrowed view of members and a trainer can no longer register, so no registrar is left who cannot see the first
  // member. What the case covers now: a refused role cannot probe whether a number is taken (the answer is the grant
  // refusal, not CLIENT_NUMBER_TAKEN), and a registrar who is not the first one's registrar gets the taken answer.
  it('a trainer is refused rather than told the number is taken; another registrar is told it is taken', async () => {
    const first = await registered();
    expectProblem(
      await register(w.trainerB, 'trainer', { display_name: 'Dup number', phone_e164: randomPhone(), client_number: first.number }),
      403,
      'STAFF_GRANT_REQUIRED',
    );
    expectProblem(
      await register(vice, 'vice_manager', { display_name: 'Dup number', phone_e164: randomPhone(), client_number: first.number }),
      409,
      'CLIENT_NUMBER_TAKEN',
    );
  });

  it('a duplicate phone with a fresh number still answers PHONE_ALREADY_REGISTERED, and the number is not kept', async () => {
    const first = await registered();
    const number = freshNumber();
    expectProblem(
      await register(w.manager, 'manager', { display_name: 'Dup phone', phone_e164: first.phone, client_number: number }),
      409,
      'PHONE_ALREADY_REGISTERED',
    );
    expect(await numberRows(number)).toBe(0);
  });

  it('a duplicate of both answers one of the two codes and writes nothing', async () => {
    const first = await registered();
    const before = await owner`select count(*)::int as n from app.customers where organization_id = ${w.b.orgId}`;
    const res = await register(w.manager, 'manager', { display_name: 'Dup both', phone_e164: first.phone, client_number: first.number });
    expect(res.status).toBe(409);
    expect(['PHONE_ALREADY_REGISTERED', 'CLIENT_NUMBER_TAKEN']).toContain(res.body['code']);
    const after = await owner`select count(*)::int as n from app.customers where organization_id = ${w.b.orgId}`;
    expect(after[0]?.['n']).toBe(before[0]?.['n']);
    expect(await numberRows(first.number)).toBe(1);
  });

  it('a missing number answers 400', async () => {
    expectProblem(await register(w.receptionist, 'receptionist', { display_name: 'No number', phone_e164: randomPhone() }), 400, 'INVALID_REQUEST');
  });

  it('a malformed number answers 400 CLIENT_NUMBER_INVALID', async () => {
    for (const bad of ['123', '123456', '12a4', '', ' 1234', '12 34']) {
      expectProblem(
        await register(w.receptionist, 'receptionist', { display_name: 'Bad Number', phone_e164: randomPhone(), client_number: bad }),
        400,
        'CLIENT_NUMBER_INVALID',
      );
    }
  });

  it('a number sent as a JSON number answers 400 INVALID_REQUEST', async () => {
    expectProblem(
      await register(w.receptionist, 'receptionist', { display_name: 'Typed Number', phone_e164: randomPhone(), client_number: 12345 }),
      400,
      'INVALID_REQUEST',
    );
  });
});

describe('searching by client number', () => {
  it('search=0123 finds the member whose number is 01234 (digit prefix)', async () => {
    const m = await registered('01234');
    const res = await send('GET', w.manager, 'manager', 'members', undefined, '?search=0123');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const hit = (res.body['data'] as Json[]).find((r) => r['id'] === m.id);
    expect(hit?.['client_number']).toBe('01234');
  });

  it('a prefix does not match in the middle of a number', async () => {
    const m = await registered('51234');
    const res = await send('GET', w.manager, 'manager', 'members', undefined, '?search=1234');
    expect((res.body['data'] as Json[]).some((r) => r['id'] === m.id)).toBe(false);
  });

  it('a non-digit term does not search numbers', async () => {
    const m = await registered('61234');
    const res = await send('GET', w.manager, 'manager', 'members', undefined, '?search=6123x');
    expect(res.status).toBe(200);
    expect((res.body['data'] as Json[]).some((r) => r['id'] === m.id)).toBe(false);
  });
});

describe('PATCH members/:id/client-number', () => {
  it('vice_manager changes the number and an audit_log row records the reason', async () => {
    const m = await registered();
    const next = freshNumber();
    const res = await patchNumber(vice, 'vice_manager', m.id, {
      client_number: next,
      reason: 'typo at the desk',
      expected_member_version: m.version,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']['client_number']).toBe(next);
    expect(res.body['data']['version']).toBeGreaterThan(m.version);
    const [row] = await owner`select client_number from app.customer_numbers cn
      join app.member_records r on r.customer_id = cn.customer_id where r.id = ${m.id}`;
    expect(row?.['client_number']).toBe(next);
    const audit = await owner`
      select action, reason, actor_role, actor_staff_id::text as staff, before_redacted, after_redacted
      from app.audit_log where subject_id = ${m.id} and action = 'member.client_number'`;
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      reason: 'typo at the desk',
      actor_role: 'vice_manager',
      staff: vice.staffId,
      before_redacted: { client_number: m.number },
      after_redacted: { client_number: next },
    });
  });

  it('manager can change it too', async () => {
    const m = await registered();
    const res = await patchNumber(w.manager, 'manager', m.id, {
      client_number: freshNumber(),
      reason: 'renumbered',
      expected_member_version: m.version,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  });

  it('trainer answers 403, and so do consultant, receptionist and fitness_manager', async () => {
    const m = await registered();
    const body = { client_number: freshNumber(), reason: 'not allowed', expected_member_version: m.version };
    const who: [string, Actor][] = [
      ['trainer', w.trainerA],
      ['consultant', w.consultant],
      ['receptionist', w.receptionist],
      ['fitness_manager', fitness],
    ];
    for (const [role, actor] of who) expectProblem(await patchNumber(actor, role, m.id, body), 403, 'FORBIDDEN');
    expect(await numberRows(m.number)).toBe(1);
    expect(await numberRows(body.client_number)).toBe(0);
  });

  it('a member answers 403', async () => {
    const m = await registered();
    const res = await patchNumber(w.mA, 'member', m.id, { client_number: freshNumber(), reason: 'x', expected_member_version: m.version });
    expect(res.status).toBe(403);
  });

  it('a stale expected_member_version answers 409 VERSION_CONFLICT', async () => {
    const m = await registered();
    const next = freshNumber();
    expectProblem(
      await patchNumber(vice, 'vice_manager', m.id, { client_number: next, reason: 'stale', expected_member_version: m.version + 5 }),
      409,
      'VERSION_CONFLICT',
    );
    expect(await numberRows(next)).toBe(0);
  });

  it('a number already in use answers 409 CLIENT_NUMBER_TAKEN', async () => {
    const a = await registered();
    const b = await registered();
    expectProblem(
      await patchNumber(vice, 'vice_manager', b.id, { client_number: a.number, reason: 'clash', expected_member_version: b.version }),
      409,
      'CLIENT_NUMBER_TAKEN',
    );
  });

  it('a malformed number answers 400 CLIENT_NUMBER_INVALID; a missing reason answers 400', async () => {
    const m = await registered();
    expectProblem(
      await patchNumber(vice, 'vice_manager', m.id, { client_number: '12', reason: 'short', expected_member_version: m.version }),
      400,
      'CLIENT_NUMBER_INVALID',
    );
    expectProblem(
      await patchNumber(vice, 'vice_manager', m.id, { client_number: freshNumber(), expected_member_version: m.version }),
      400,
      'INVALID_REQUEST',
    );
  });

  it('an unknown member answers 404', async () => {
    expectProblem(
      await patchNumber(vice, 'vice_manager', randomUUID(), { client_number: freshNumber(), reason: 'x', expected_member_version: 1 }),
      404,
      'NOT_FOUND',
    );
  });

  it('setting the number it already has changes nothing and writes no audit row', async () => {
    const m = await registered();
    const res = await patchNumber(vice, 'vice_manager', m.id, { client_number: m.number, reason: 'same', expected_member_version: m.version });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']['version']).toBe(m.version);
    expect(await owner`select 1 from app.audit_log where subject_id = ${m.id} and action = 'member.client_number'`).toHaveLength(0);
  });
});
