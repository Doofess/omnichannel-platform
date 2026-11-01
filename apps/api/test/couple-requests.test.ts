import { randomUUID } from 'node:crypto';
import { Temporal } from 'temporal-polyfill';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner, roleUrl } from '../../../tests/integration/db/support/db.js';
import { seedCouplesPackage, seedMemberActor, seedType, type Actor } from '../../../tests/integration/db/support/fixtures.js';
import { createDb } from '../src/db/client.js';
import { processOutbox } from '../src/worker/outbox.js';
import { addWindow, assignTrainer, at, seedBookingWorld, type BookingWorld, type MemberPerson } from './support/booking.js';
import { callApi, linkViaRequest } from './support/couples.js';
import { testApp } from './support/harness.js';

// Plan 21, Task 7: couple link requests over HTTP against the real database (rulings 7-10, D201, D224). The API clock is
// pinned to Sunday 2027-01-03 08:00 local; request lifetimes use the database clock. The outbox worker runs as app_worker
// with its own clock, scoped to the world's branch.

const { app, db } = testApp({ now: () => new Date('2027-01-03T06:00:00Z') });
const wdb = createDb(roleUrl('app_worker_authenticator', 'local-only-worker'), { max: 6 });
const clock = async (): Promise<Temporal.Instant> => Temporal.Instant.from('2027-01-03T06:00:30Z');
let w: BookingWorld;
let coupleType: string;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };

beforeAll(async () => {
  w = await seedBookingWorld();
  coupleType = await seedType(w.b, 'couples_session', 60);
  await owner`update app.outbox_events set state = 'processed', processed_at = now() where branch_id = ${w.b.branchId}::uuid`;
}, 120_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
  await wdb.$client.end({ timeout: 1 });
});

const send = (actor: Actor, role: string, method: 'GET' | 'POST', path: string, body?: Record<string, unknown>): Promise<Res> =>
  callApi(app, w.b.branchId, actor, role, method, path, body);
const asConsultant = (): { actor: Actor; role: 'consultant' } => ({ actor: w.consultant, role: 'consultant' });

function expectProblem(res: Res, status: number, code: string): void {
  expect({ status: res.status, code: res.body['code'], body: res.status >= 400 ? undefined : res.body }).toEqual({
    status,
    code,
    body: undefined,
  });
}

/** A member of trainer A (default), trainer B, or none. */
async function newMember(trainer: string | null = w.trainerA.staffId): Promise<MemberPerson> {
  const m = (await seedMemberActor(w.b)) as MemberPerson;
  if (trainer !== null) await assignTrainer(w.b, m.memberId, trainer);
  return m;
}
const nameOf = async (memberId: string): Promise<string> =>
  (await owner`select c.display_name from app.member_records m join app.customers c on c.id = m.customer_id where m.id = ${memberId}`)[0]![
    'display_name'
  ] as string;

const ask = (a: MemberPerson, b: MemberPerson, actor: Actor = w.consultant, role = 'consultant'): Promise<Res> =>
  send(actor, role, 'POST', 'couple-requests', { member_ids: [a.memberId, b.memberId] });
const confirm = (requestId: string, m: MemberPerson): Promise<Res> => send(m, 'member', 'POST', `me/couple-requests/${requestId}/confirm`);
const decline = (requestId: string, m: MemberPerson): Promise<Res> => send(m, 'member', 'POST', `me/couple-requests/${requestId}/decline`);
const rowOf = async (id: string): Promise<Json> => (await owner`select * from app.couple_link_requests where id = ${id}`)[0] as Json;
const run = () => processOutbox(wdb, clock, randomUUID(), 50, { branchId: w.b.branchId });

/** The inbox rows an event of this request (or of the couple it linked) produced. */
const noticesOf = (requestId: string) =>
  owner`
    select n.template_key, n.template_args, n.recipient_member_id::text as member, n.recipient_staff_id::text as staff
    from app.notification_inbox n join app.outbox_events e on e.id = n.source_event_id
    where e.payload ->> 'request_id' = ${requestId} order by n.template_key, n.recipient_member_id, n.recipient_staff_id`;

describe('couple requests', () => {
  it('the staff card carries the other member form of address, null when unset', async () => {
    const a = await newMember();
    const b = await newMember();
    const setForm = (m: MemberPerson, form: string | null) =>
      owner`
        update app.customers set form_of_address = ${form}
        where id = (select customer_id from app.member_records where id = ${m.memberId})`;
    await setForm(a, null);
    await setForm(b, 'feminine');
    expect((await ask(a, b)).status).toBe(201);
    const card = await send(w.consultant, 'consultant', 'GET', `members/${a.memberId}`);
    expect(card.body['data']['open_couple_request']).toMatchObject({ other_member_id: b.memberId, other_form_of_address: 'feminine' });
    const back = await send(w.consultant, 'consultant', 'GET', `members/${b.memberId}`);
    expect(back.body['data']['open_couple_request']).toMatchObject({ other_member_id: a.memberId, other_form_of_address: null });
  });

  it('consultant creates request, both members notified', async () => {
    const a = await newMember();
    const b = await newMember();
    const res = await ask(a, b);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const data = res.body['data'];
    const [lo, hi] = a.memberId < b.memberId ? [a, b] : [b, a];
    expect(data).toMatchObject({
      state: 'open',
      member_a: { member_id: lo.memberId, answer: null },
      member_b: { member_id: hi.memberId, answer: null },
      requested_by_staff_id: w.consultant.staffId,
      couple_id: null,
      version: 1,
    });
    const row = await rowOf(data['id']);
    expect(row['state']).toBe('open');
    expect(new Date(row['expires_at']).getTime() - new Date(row['requested_at']).getTime()).toBe(7 * 86_400_000);

    // the staff card shows the open request, the members' cards do not (staff projection only)
    const card = await send(w.consultant, 'consultant', 'GET', `members/${a.memberId}`);
    expect(card.body['data']['open_couple_request']).toMatchObject({
      id: data['id'],
      other_member_id: b.memberId,
      other_display_name: await nameOf(b.memberId),
      this_answer: null,
      other_answer: null,
      version: 1,
    });
    const own = await send(a, 'member', 'GET', `members/${a.memberId}`);
    expect(own.body['data']['open_couple_request']).toBeNull();

    // both members hear of it: one notice each
    expect(await run()).toMatchObject({ failed: 0 });
    const notices = await noticesOf(data['id']);
    expect(notices.map((n) => [n['template_key'], n['member'], n['template_args']])).toEqual(
      [
        ['couple_link_request', a.memberId, { partner_name: await nameOf(b.memberId) }],
        ['couple_link_request', b.memberId, { partner_name: await nameOf(a.memberId) }],
      ].sort((x, y) => (String(x[1]) < String(y[1]) ? -1 : 1)),
    );
  });

  it('second open request refused', async () => {
    const a = await newMember();
    const b = await newMember();
    const c = await newMember();
    expect((await ask(a, b)).status).toBe(201);
    expectProblem(await ask(a, c), 409, 'COUPLE_REQUEST_OPEN');
    expectProblem(await ask(c, b), 409, 'COUPLE_REQUEST_OPEN');
    // a manager may ask too, but not for a member who already has an open request
    expectProblem(await ask(b, c, w.manager, 'manager'), 409, 'COUPLE_REQUEST_OPEN');
    const d = await newMember();
    expect((await ask(c, d, w.manager, 'manager')).status).toBe(201);
  });

  it('trainer mismatch at request time', async () => {
    const a = await newMember();
    const other = await newMember(w.trainerB.staffId);
    const none = await newMember(null);
    expectProblem(await ask(a, other), 409, 'COUPLE_TRAINER_MISMATCH');
    expectProblem(await ask(a, none), 409, 'COUPLE_TRAINER_MISMATCH');
    const [row] = await owner`
      select count(*)::int as n from app.couple_link_requests
      where member_a in (${a.memberId}, ${other.memberId}, ${none.memberId}) or member_b in (${a.memberId}, ${other.memberId}, ${none.memberId})`;
    expect(row?.['n']).toBe(0);
  });

  it('request time refusals: same member twice, unknown member, linked member, revoked member, wrong roles', async () => {
    const a = await newMember();
    const b = await newMember();
    const c = await newMember();
    expectProblem(await ask(a, a), 400, 'INVALID_REQUEST');
    expectProblem(await send(w.consultant, 'consultant', 'POST', 'couple-requests', { member_ids: [a.memberId] }), 400, 'INVALID_REQUEST');
    expectProblem(await send(w.consultant, 'consultant', 'POST', 'couple-requests', { member_ids: [a.memberId, randomUUID()] }), 404, 'NOT_FOUND');
    await linkViaRequest(app, w.b.branchId, asConsultant(), a, b);
    expectProblem(await ask(a, c), 409, 'MEMBER_ALREADY_LINKED');
    const d = await newMember();
    await owner`update app.member_records set admission_state = 'revoked' where id = ${d.memberId}`;
    expectProblem(await ask(c, d), 400, 'INVALID_REQUEST');
    const e = await newMember();
    expectProblem(await ask(c, e, w.trainerA, 'trainer'), 403, 'FORBIDDEN');
    expectProblem(await ask(c, e, w.receptionist, 'receptionist'), 403, 'FORBIDDEN');
    expectProblem(await ask(c, e, c, 'member'), 403, 'FORBIDDEN');
  });

  it('both confirm links and books couples', async () => {
    const a = await newMember();
    const b = await newMember();
    const created = await ask(a, b);
    const id = created.body['data']['id'] as string;
    await run(); // the request's own notices first

    const first = await confirm(id, a);
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body['data']).toMatchObject({ id, state: 'open', couple_id: null });
    expect(await rowOf(id)).toMatchObject({ state: 'open', a_answer: a.memberId < b.memberId ? 'confirmed' : null });
    // a second answer from the same member is refused
    expectProblem(await confirm(id, a), 409, 'COUPLE_REQUEST_ANSWERED');

    const second = await confirm(id, b);
    expect(second.status, JSON.stringify(second.body)).toBe(200);
    expect(second.body['data']).toMatchObject({ id, state: 'linked', couple_id: expect.any(String) });
    const coupleId = second.body['data']['couple_id'] as string;
    expect(await rowOf(id)).toMatchObject({ state: 'linked', couple_id: coupleId });
    const card = await send(w.consultant, 'consultant', 'GET', `members/${a.memberId}`);
    expect(card.body['data']).toMatchObject({ couple_id: coupleId, partner: { member_id: b.memberId }, open_couple_request: null });
    const [audit] = await owner`select count(*)::int as n from app.audit_log where action = 'couple.link' and subject_id in (${a.memberId}, ${b.memberId})`;
    expect(audit?.['n']).toBe(2);

    // the link notifies both members and the requester
    expect(await run()).toMatchObject({ failed: 0 });
    const notices = await noticesOf(id);
    const linked = notices.filter((n) => n['template_key'] !== 'couple_link_request');
    expect(linked.map((n) => n['template_key']).sort()).toEqual(['couple_link_done', 'couple_linked', 'couple_linked']);
    const [lo, hi] = a.memberId < b.memberId ? [a, b] : [b, a];
    expect(linked.find((n) => n['staff'] === w.consultant.staffId)!['template_args']).toEqual({
      member_a_name: await nameOf(lo.memberId),
      member_b_name: await nameOf(hi.memberId),
    });
    expect(linked.find((n) => n['member'] === a.memberId)!['template_args']).toEqual({ partner_name: await nameOf(b.memberId) });

    // a couples booking now succeeds
    await seedCouplesPackage(w.b, a.memberId, b.memberId, { count: 3 });
    await addWindow(w.b, w.perA1, w.trainerA.staffId, at('2027-01-07', '10:00'), at('2027-01-07', '11:00'));
    const booked = await send(w.trainerA, 'trainer', 'POST', 'appointments', {
      member_id: a.memberId,
      provider_staff_id: w.trainerA.staffId,
      appointment_type_id: coupleType,
      starts_at: at('2027-01-07', '10:00'),
    });
    expect(booked.status, JSON.stringify(booked.body)).toBe(201);
    expect(booked.body['data']).toMatchObject({ couple_id: coupleId });
  });

  it('decline notifies the other member and requester', async () => {
    const a = await newMember();
    const b = await newMember();
    const id = (await ask(a, b)).body['data']['id'] as string;
    const res = await decline(id, b);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({ id, state: 'declined', couple_id: null });
    expect(await rowOf(id)).toMatchObject({ state: 'declined' });
    // closed: nobody answers again, and the pair may be asked about again
    expectProblem(await confirm(id, a), 409, 'COUPLE_REQUEST_CLOSED');
    expect((await ask(a, b)).status).toBe(201);

    expect(await run()).toMatchObject({ failed: 0 });
    const declined = (await noticesOf(id)).filter((n) => n['template_key'] === 'couple_link_declined');
    expect(declined.map((n) => [n['member'], n['staff']])).toEqual(
      expect.arrayContaining([
        [a.memberId, null],
        [null, w.consultant.staffId],
      ]),
    );
    expect(declined).toHaveLength(2);
    for (const n of declined) expect(n['template_args']).toEqual({ member_name: await nameOf(b.memberId) });
  });

  it('expired request: confirm gives COUPLE_REQUEST_CLOSED and a new request is allowed', async () => {
    const a = await newMember();
    const b = await newMember();
    const id = (await ask(a, b)).body['data']['id'] as string;
    await owner`
      update app.couple_link_requests set requested_at = now() - interval '8 days', expires_at = now() - interval '1 day'
      where id = ${id}`;
    expectProblem(await confirm(id, a), 409, 'COUPLE_REQUEST_CLOSED');
    // an expired request is not listed, and not shown as open on the staff card
    expect((await send(a, 'member', 'GET', 'me/couple-requests')).body['data']).toEqual([]);
    const card = await send(w.consultant, 'consultant', 'GET', `members/${a.memberId}`);
    expect(card.body['data']['open_couple_request']).toBeNull();
    // creating a new one first marks the past-due row expired
    const again = await ask(a, b);
    expect(again.status, JSON.stringify(again.body)).toBe(201);
    expect(await rowOf(id)).toMatchObject({ state: 'expired' });
    expect((await rowOf(id))['closed_at']).not.toBeNull();
  });

  it('withdraw then confirm gives COUPLE_REQUEST_CLOSED', async () => {
    const a = await newMember();
    const b = await newMember();
    const created = await ask(a, b);
    const id = created.body['data']['id'] as string;
    const path = `couple-requests/${id}/withdraw`;
    expectProblem(await send(w.consultant, 'consultant', 'POST', path, { expected_version: 99 }), 409, 'VERSION_CONFLICT');
    expectProblem(await send(w.receptionist, 'receptionist', 'POST', path, { expected_version: 1 }), 403, 'FORBIDDEN');
    expectProblem(await send(w.trainerA, 'trainer', 'POST', path, { expected_version: 1 }), 403, 'FORBIDDEN');
    const res = await send(w.manager, 'manager', 'POST', path, { expected_version: created.body['data']['version'] });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({ id, state: 'withdrawn' });
    expect(await rowOf(id)).toMatchObject({ state: 'withdrawn', withdrawn_by_staff_id: w.manager.staffId });
    expectProblem(await confirm(id, a), 409, 'COUPLE_REQUEST_CLOSED');
    expectProblem(await send(w.consultant, 'consultant', 'POST', path, { expected_version: 1 }), 409, 'COUPLE_REQUEST_CLOSED');
    // withdrawal sends nothing
    expect(await run()).toMatchObject({ failed: 0 });
    expect((await noticesOf(id)).map((n) => n['template_key'])).toEqual(['couple_link_request', 'couple_link_request']);
    expect((await ask(a, b)).status).toBe(201);
  });

  it('desk answer by receptionist', async () => {
    const a = await newMember();
    const b = await newMember();
    const id = (await ask(a, b)).body['data']['id'] as string;
    const path = `couple-requests/${id}/desk-answer`;
    expectProblem(await send(w.trainerA, 'trainer', 'POST', path, { member_id: a.memberId, answer: 'confirm' }), 403, 'FORBIDDEN');
    expectProblem(await send(w.consultant, 'consultant', 'POST', path, { member_id: a.memberId, answer: 'confirm' }), 403, 'FORBIDDEN');
    expectProblem(await send(w.receptionist, 'receptionist', 'POST', path, { member_id: a.memberId, answer: 'maybe' }), 400, 'INVALID_REQUEST');
    expectProblem(await send(w.receptionist, 'receptionist', 'POST', path, { member_id: randomUUID(), answer: 'confirm' }), 404, 'NOT_FOUND');
    const first = await send(w.receptionist, 'receptionist', 'POST', path, { member_id: a.memberId, answer: 'confirm' });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body['data']).toMatchObject({ id, state: 'open' });
    const [lo] = a.memberId < b.memberId ? [a] : [b];
    const side = lo.memberId === a.memberId ? 'a' : 'b';
    expect(await rowOf(id)).toMatchObject({ [`${side}_answer`]: 'confirmed', [`${side}_via`]: 'desk', [`${side}_desk_staff_id`]: w.receptionist.staffId });
    // the manager records the other member's answer at the desk: that links them
    const second = await send(w.manager, 'manager', 'POST', path, { member_id: b.memberId, answer: 'confirm' });
    expect(second.status, JSON.stringify(second.body)).toBe(200);
    expect(second.body['data']).toMatchObject({ id, state: 'linked', couple_id: expect.any(String) });
  });

  it('desk decline closes the request', async () => {
    const a = await newMember();
    const b = await newMember();
    const id = (await ask(a, b)).body['data']['id'] as string;
    const res = await send(w.receptionist, 'receptionist', 'POST', `couple-requests/${id}/desk-answer`, { member_id: b.memberId, answer: 'decline' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({ id, state: 'declined' });
  });

  it('trainer reassigned while open: final confirm COUPLE_TRAINER_MISMATCH, request still open', async () => {
    const a = await newMember();
    const b = await newMember();
    const id = (await ask(a, b)).body['data']['id'] as string;
    expect((await confirm(id, a)).status).toBe(200);
    const version = (await send(w.consultant, 'consultant', 'GET', `members/${b.memberId}`)).body['data']['version'];
    const moved = await send(w.consultant, 'consultant', 'POST', `members/${b.memberId}/trainer-assignments`, {
      trainer_staff_id: w.trainerB.staffId,
      expected_member_version: version,
      reason: 'moved while the request was open',
    });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expectProblem(await confirm(id, b), 409, 'COUPLE_TRAINER_MISMATCH');
    const row = await rowOf(id);
    expect(row['state']).toBe('open');
    expect([row['a_answer'], row['b_answer']].filter((x) => x !== null)).toEqual(['confirmed']);
    const [couples] = await owner`select count(*)::int as n from app.couples where member_a in (${a.memberId}, ${b.memberId}) or member_b in (${a.memberId}, ${b.memberId})`;
    expect(couples?.['n']).toBe(0);
    // staff fix it (the same trainer again) and the member confirms again
    const v2 = (await send(w.consultant, 'consultant', 'GET', `members/${b.memberId}`)).body['data']['version'];
    const back = await send(w.consultant, 'consultant', 'POST', `members/${b.memberId}/trainer-assignments`, {
      trainer_staff_id: w.trainerA.staffId,
      expected_member_version: v2,
      reason: 'back with the partner trainer',
    });
    expect(back.status, JSON.stringify(back.body)).toBe(200);
    const done = await confirm(id, b);
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body['data']['state']).toBe('linked');
  });

  it('member sees only own requests', async () => {
    const a = await newMember();
    const b = await newMember();
    const stranger = await newMember();
    const id = (await ask(a, b)).body['data']['id'] as string;
    const mine = await send(a, 'member', 'GET', 'me/couple-requests');
    expect(mine.status, JSON.stringify(mine.body)).toBe(200);
    expect(mine.body['data']).toEqual([{ id, partner_name: await nameOf(b.memberId), expires_at: expect.any(String) }]);
    expect((await send(b, 'member', 'GET', 'me/couple-requests')).body['data']).toEqual([
      { id, partner_name: await nameOf(a.memberId), expires_at: expect.any(String) },
    ]);
    expect((await send(stranger, 'member', 'GET', 'me/couple-requests')).body['data']).toEqual([]);
    // a stranger cannot answer it, and staff have no member list
    expectProblem(await confirm(id, stranger), 404, 'NOT_FOUND');
    expectProblem(await send(w.consultant, 'consultant', 'GET', 'me/couple-requests'), 403, 'FORBIDDEN');
    // once answered, the request leaves that member's list but stays on the other's
    expect((await confirm(id, a)).status).toBe(200);
    expect((await send(a, 'member', 'GET', 'me/couple-requests')).body['data']).toEqual([]);
    expect((await send(b, 'member', 'GET', 'me/couple-requests')).body['data']).toHaveLength(1);
    // staff acting roles cannot use the member routes
    expectProblem(await send(w.consultant, 'consultant', 'POST', `me/couple-requests/${id}/confirm`), 403, 'FORBIDDEN');
  });

  it('replaying one Idempotency-Key creates one request', async () => {
    const a = await newMember();
    const b = await newMember();
    const key = randomUUID();
    const body = { member_ids: [a.memberId, b.memberId] };
    const first = await callApi(app, w.b.branchId, w.consultant, 'consultant', 'POST', 'couple-requests', body, key);
    const again = await callApi(app, w.b.branchId, w.consultant, 'consultant', 'POST', 'couple-requests', body, key);
    expect([first.status, again.status]).toEqual([201, 201]);
    expect(again.body['data']).toEqual(first.body['data']);
    const [row] = await owner`select count(*)::int as n from app.couple_link_requests where member_a in (${a.memberId}, ${b.memberId})`;
    expect(row?.['n']).toBe(1);
  });

  it('POST /couples is gone (404)', async () => {
    const a = await newMember();
    const b = await newMember();
    const res = await send(w.consultant, 'consultant', 'POST', 'couples', {
      member_ids: [a.memberId, b.memberId],
      expected_member_versions: [1, 1],
    });
    expectProblem(res, 404, 'NOT_FOUND');
  });
});
