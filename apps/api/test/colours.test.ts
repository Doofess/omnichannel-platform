import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import { randomPhone, seedMemberActor, type Actor } from '../../../tests/integration/db/support/fixtures.js';
import { seedBookingWorld, at, TUE, type BookingWorld } from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';

// Plan 22, Task 4: personal appointment colours over HTTP against the real database (D210, D246). The colour is the
// viewer's own: two viewers of one appointment each see their own override, a colour write changes nothing else, and
// the colour never reaches a notification payload. Time is pinned (Sunday 2027-01-03 08:00 local).

const nowIso = '2027-01-03T06:00:00Z';
const { app, db } = testApp({ now: () => new Date(nowIso) });
let w: BookingWorld;

beforeAll(async () => {
  w = await seedBookingWorld();
}, 120_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };

async function call(actor: Actor, role: string | null, method: string, path: string, body?: unknown, extra: Record<string, string> = {}): Promise<Res> {
  const headers: Record<string, string> = { authorization: `Bearer ${await tokenFor(actor)}`, ...extra };
  if (role !== null) headers['x-acting-role'] = role;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await app.request(`/api/v1${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await res.text();
  return { status: res.status, body: text === '' ? {} : (JSON.parse(text) as Json) };
}
const base = () => `/branches/${w.b.branchId}`;
const get = (actor: Actor, role: string, path: string) => call(actor, role, 'GET', `${base()}${path}`);
const putType = (actor: Actor, typeId: string, colour_key: string | null) =>
  call(actor, null, 'PUT', `/me/colours/types/${typeId}`, { colour_key });
const putAppt = (actor: Actor, id: string, colour_key: string | null) =>
  call(actor, null, 'PUT', `/appointments/${id}/my-colour`, { colour_key });

/** The colour a viewer sees for one appointment, in the list and in the detail. */
async function seen(actor: Actor, role: string, id: string): Promise<{ list: Json; detail: Json }> {
  const list = await get(actor, role, '/appointments?view=all&limit=100');
  expect(list.status).toBe(200);
  const row = (list.body['data'] as Json[]).find((r) => r['id'] === id);
  expect(row, 'appointment missing from the list').toBeDefined();
  const detail = await get(actor, role, `/appointments/${id}`);
  expect(detail.status).toBe(200);
  return { list: row!['colour'], detail: detail.body['data']['colour'] };
}

const BLUE = { key: 'blue', source: 'default' }; // a type's colour in GET /me/colours: no `inherited`
// an appointment's colour carries `inherited` (L26): what it would be without the viewer's override on that appointment
const BLUE_A = { ...BLUE, inherited: 'blue' };
const BERRY_A = { key: 'berry', source: 'default', inherited: 'berry' };
const VIOLET_T = { key: 'violet', source: 'type', inherited: 'violet' };
const ORANGE_A = { key: 'orange', source: 'appointment', inherited: 'blue' }; // the member has no type colour

describe('personal colours over HTTP', () => {
  it('1. a new appointment is blue by default and a counselling one is berry', async () => {
    const t = await seen(w.trainerA, 'trainer', w.appts.aMine);
    expect(t).toEqual({ list: BLUE_A, detail: BLUE_A });
    const m = await seen(w.mA, 'member', w.appts.aMine);
    expect(m).toEqual({ list: BLUE_A, detail: BLUE_A });
    const c = await seen(w.consultant, 'consultant', w.appts.cOne);
    expect(c).toEqual({ list: BERRY_A, detail: BERRY_A });
  });

  it('2. a type colour shows for the one who set it and not for the other viewer', async () => {
    const res = await putType(w.trainerA, w.typeT, 'violet');
    expect(res.status).toBe(204);
    const trainer = await seen(w.trainerA, 'trainer', w.appts.aMine);
    expect(trainer).toEqual({ list: VIOLET_T, detail: VIOLET_T });
    const member = await seen(w.mA, 'member', w.appts.aMine);
    expect(member).toEqual({ list: BLUE_A, detail: BLUE_A });
  });

  it('3. an appointment colour beats the type colour, for its viewer only', async () => {
    const res = await putAppt(w.mA, w.appts.aMine, 'orange');
    expect(res.status).toBe(204);
    const member = await seen(w.mA, 'member', w.appts.aMine);
    expect(member).toEqual({ list: ORANGE_A, detail: ORANGE_A });
    const trainer = await seen(w.trainerA, 'trainer', w.appts.aMine);
    expect(trainer).toEqual({ list: VIOLET_T, detail: VIOLET_T });
  });

  it('4. null removes the override and the default comes back', async () => {
    expect((await putAppt(w.mA, w.appts.aMine, null)).status).toBe(204);
    expect(await seen(w.mA, 'member', w.appts.aMine)).toEqual({ list: BLUE_A, detail: BLUE_A });
    expect((await putType(w.trainerA, w.typeT, null)).status).toBe(204);
    expect(await seen(w.trainerA, 'trainer', w.appts.aMine)).toEqual({ list: BLUE_A, detail: BLUE_A });
    const rows = await owner`
      select (select count(*)::int from app.user_appointment_colours where account_id = ${w.mA.accountId}) as a,
             (select count(*)::int from app.user_type_colours where account_id = ${w.trainerA.accountId}) as t`;
    expect(rows[0]).toEqual({ a: 0, t: 0 });
    // clearing a colour that was never set is fine too
    expect((await putAppt(w.mA, w.appts.aMine, null)).status).toBe(204);
  });

  it('5. a colour write changes no version, writes no outbox event and no notice', async () => {
    const snapshot = async () => {
      const [r] = await owner`
        select (select version::int from app.appointments where id = ${w.appts.aMine}) as version,
               (select count(*)::int from app.outbox_events where organization_id = ${w.b.orgId}) as outbox,
               (select count(*)::int from app.notification_inbox where organization_id = ${w.b.orgId}) as notices,
               (select count(*)::int from app.appointment_events where appointment_id = ${w.appts.aMine}) as events`;
      return r;
    };
    const before = await snapshot();
    expect((await putAppt(w.mA, w.appts.aMine, 'teal')).status).toBe(204);
    expect(await snapshot()).toEqual(before);
    expect((await putAppt(w.mA, w.appts.aMine, 'berry')).status).toBe(204);
    expect((await putType(w.trainerA, w.typeT, 'graphite')).status).toBe(204);
    expect(await snapshot()).toEqual(before);
    expect((await putAppt(w.mA, w.appts.aMine, null)).status).toBe(204);
    expect((await putType(w.trainerA, w.typeT, null)).status).toBe(204);
    expect(await snapshot()).toEqual(before);
  });

  it('6. a member cannot colour another member\'s appointment, or an unknown one', async () => {
    const other = await putAppt(w.mA, w.appts.aOther, 'orange');
    expect(other.status).toBe(404);
    expect(other.body['code']).toBe('NOT_FOUND');
    const unknown = await putAppt(w.mA, '00000000-0000-4000-8000-000000000000', 'orange');
    expect(unknown.status).toBe(404);
    const malformed = await putAppt(w.mA, 'not-a-uuid', 'orange');
    expect(malformed.status).toBe(404);
    const type = await putType(w.mA, '00000000-0000-4000-8000-000000000000', 'orange');
    expect(type.status).toBe(404);
    expect(type.body['code']).toBe('NOT_FOUND');
    const [r] = await owner`select count(*)::int as n from app.user_appointment_colours where appointment_id = ${w.appts.aOther}`;
    expect(r!['n']).toBe(0);
  });

  it('7. a key outside the palette is INVALID_REQUEST', async () => {
    for (const body of [{ colour_key: 'red' }, {}, { colour_key: 'blue', extra: 1 }, { colour_key: 3 }]) {
      const a = await call(w.mA, null, 'PUT', `/appointments/${w.appts.aMine}/my-colour`, body);
      expect([a.status, a.body['code']]).toEqual([400, 'INVALID_REQUEST']);
      const t = await call(w.trainerA, null, 'PUT', `/me/colours/types/${w.typeT}`, body);
      expect([t.status, t.body['code']]).toEqual([400, 'INVALID_REQUEST']);
    }
  });

  it("8. moving the appointment keeps the member's override", async () => {
    expect((await putAppt(w.mA, w.appts.aMine, 'orange')).status).toBe(204);
    const [v] = await owner`select version::int as v from app.appointments where id = ${w.appts.aMine}`;
    const moved = await call(
      w.trainerA,
      'trainer',
      'POST',
      `${base()}/appointments/${w.appts.aMine}/move`,
      { starts_at: at(TUE, '09:00'), expected_version: v!['v'], confirmed: false, reason: 'rescheduled' },
      { 'idempotency-key': randomUUID() },
    );
    expect(moved.status).toBe(200);
    expect(moved.body['data']['starts_at']).toBe('2027-01-05T07:00:00Z');
    expect(moved.body['data']['colour']).toEqual(BLUE_A); // the trainer has no override
    expect(await seen(w.mA, 'member', w.appts.aMine)).toEqual({
      list: ORANGE_A,
      detail: ORANGE_A,
    });
  });

  it('10. the move event that feeds the member notice carries no colour', async () => {
    const rows = await owner`
      select event_kind, payload from app.outbox_events
      where aggregate_id = ${w.appts.aMine} and event_kind = 'appointment.moved'`;
    expect(rows.length).toBe(1);
    expect(JSON.stringify(rows[0]!['payload'])).not.toMatch(/colou?r/i);
    const notices = await owner`
      select template_args from app.notification_inbox where target_id = ${w.appts.aMine}`;
    expect(JSON.stringify(notices)).not.toMatch(/colou?r/i);
  });

  it('9. GET /me/colours lists the branch types and is not changed by another account', async () => {
    const before = await call(w.trainerA, null, 'GET', '/me/colours');
    expect(before.status).toBe(200);
    const types = before.body['data']['types'] as Json[];
    const mine = types.filter((t) => [w.typeT, w.typeC].includes(t['appointment_type_id']));
    expect(mine.map((t) => t['appointment_type_id']).sort()).toEqual([w.typeT, w.typeC].sort());
    expect(types.find((t) => t['appointment_type_id'] === w.typeOff)).toBeUndefined(); // disabled types are not offered
    const t = types.find((x) => x['appointment_type_id'] === w.typeT)!;
    expect(t).toMatchObject({ kind: 'trainer_session', name_he: expect.any(String), name_en: expect.any(String), colour: BLUE });
    expect(types.find((x) => x['appointment_type_id'] === w.typeC)!.colour).toEqual({ key: 'berry', source: 'default' });
    // the colour is private: another account's override changes nothing here
    expect((await putType(w.consultant, w.typeT, 'teal')).status).toBe(204);
    expect((await putType(w.mA, w.typeT, 'orange')).status).toBe(204);
    const after = await call(w.trainerA, null, 'GET', '/me/colours');
    expect(after.body).toEqual({ ...before.body, request_id: after.body['request_id'] });
    // and each of them reads their own
    const own = await call(w.consultant, null, 'GET', '/me/colours');
    expect((own.body['data']['types'] as Json[]).find((x) => x['appointment_type_id'] === w.typeT)!['colour']).toEqual({ key: 'teal', source: 'type' });
    const member = await call(w.mA, null, 'GET', '/me/colours');
    expect((member.body['data']['types'] as Json[]).find((x) => x['appointment_type_id'] === w.typeT)!['colour']).toEqual({ key: 'orange', source: 'type' });
  });

  it('11. GET /me/colours still lists the branch types when the first role of the caller fails row security', async () => {
    // A member who also holds a trainer grant whose staff row records another phone (D167/D202): the staff role is
    // refused by row security, the member role reads the types. The list must not depend on which role comes first.
    const both = await seedMemberActor(w.b);
    const staffId = randomUUID();
    await owner.begin(async (tx) => {
      await tx`
        insert into app.staff_members (id, organization_id, account_id, display_name, state, phone_e164)
        values (${staffId}, ${w.b.orgId}, ${both.accountId}, ${'staff-' + staffId}, 'active', ${randomPhone()})`;
      await tx`
        insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
        values (${w.b.orgId}, ${w.b.branchId}, ${staffId}, 'trainer', true, false)`;
    });
    const asStaff = await get(both, 'trainer', '/appointments?view=all&limit=1');
    expect(asStaff.status).toBe(403); // the staff role really is refused for this account
    const res = await call(both, null, 'GET', '/me/colours');
    expect(res.status).toBe(200);
    const ids = (res.body['data']['types'] as Json[]).map((t) => t['appointment_type_id']);
    expect(ids).toEqual(expect.arrayContaining([w.typeT, w.typeC]));
  });
});
