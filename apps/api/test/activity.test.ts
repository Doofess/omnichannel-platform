import { randomUUID } from 'node:crypto';
import { Temporal } from 'temporal-polyfill';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner, roleUrl } from '../../../tests/integration/db/support/db.js';
import {
  seedBranch,
  seedBranchIn,
  seedMemberActor,
  seedRegularHours,
  seedStaffActor,
  type Actor,
  type Branch,
} from '../../../tests/integration/db/support/fixtures.js';
import { createDb } from '../src/db/client.js';
import { processOutbox } from '../src/worker/outbox.js';
import { seedBookingWorld, type BookingWorld, type MemberPerson, type Person } from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';

// Plan 2026-11-27, Task 1 (S17, S34, D529): the Activity feed. One list of the reader's notices and the credit requests the
// acting role may see, newest first, with notices about a visible request folded into that request's row. Over HTTP against
// the real database; the outbox worker runs as app_worker so that the managers' request notices exist (the inbox only).
// The app clock is Sunday 2027-01-03 08:10 local, after the worker clock (08:00:30); request rows take the database's clock (2026), so seeded notices sit
// in the same year to interleave with them.

const { app, db } = testApp({ now: () => new Date('2027-01-03T06:10:00Z') });
const wdb = createDb(roleUrl('app_worker_authenticator', 'local-only-worker'), { max: 6 });
const clock = async (): Promise<Temporal.Instant> => Temporal.Instant.from('2027-01-03T06:00:30Z');

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };

let w: BookingWorld;
let alien: Branch;
let sibling: Branch;

beforeAll(async () => {
  w = await seedBookingWorld();
  alien = await seedBranch();
  await seedRegularHours(alien);
  sibling = await seedBranchIn(w.b.orgId);
  await owner`update app.outbox_events set state = 'processed', processed_at = now() where branch_id = ${w.b.branchId}::uuid`;
}, 180_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
  await wdb.$client.end({ timeout: 1 });
});

async function http(method: string, path: string, actor: Actor, role: string, body?: Record<string, unknown>, branch = w.b.branchId): Promise<Res> {
  const res = await app.request(`/api/v1/branches/${branch}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${await tokenFor(actor)}`,
      'content-type': 'application/json',
      'x-acting-role': role,
      'idempotency-key': randomUUID(),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as Json };
}
const run = () => processOutbox(wdb, clock, randomUUID(), 50, { branchId: w.b.branchId });

const feed = (a: Actor, role: string, query = '', branch = w.b.branchId) => http('GET', `/me/activity${query}`, a, role, undefined, branch);
const items = (r: Res): Json[] => r.body['data'] as Json[];
const idsOf = (r: Res): string[] => items(r).map((i) => i['id'] as string);
const countOf = async (a: Actor, role: string, branch = w.b.branchId): Promise<number> => {
  const r = await http('GET', '/me/activity/count', a, role, undefined, branch);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body['data']['count'] as number;
};
const rowOf = (r: Res, id: string): Json | undefined => items(r).find((i) => i['id'] === id);

const staff = async (role: Parameters<typeof seedStaffActor>[1]): Promise<Person> => (await seedStaffActor(w.b, role, { write: true })) as Person;
const member = async (): Promise<MemberPerson> => (await seedMemberActor(w.b)) as MemberPerson;

/** A free-workout request filed by `by` (a receptionist by default). */
async function freeRequest(m: MemberPerson, by: Actor, role = 'receptionist'): Promise<string> {
  const res = await http('POST', `/members/${m.memberId}/free-workout-requests`, by, role, { kind: 'personal', reason: 'make-good' });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body['data']['id'] as string;
}

type Put = { member?: string; staff?: string; created?: string; target?: { kind: string; id: string }; branch?: Branch; key?: string };
/** One inbox row (`not_before` is `created`); returns its id. */
async function put(o: Put): Promise<string> {
  const b = o.branch ?? w.b;
  const event = randomUUID();
  await owner`
    insert into app.outbox_events
      (id, organization_id, branch_id, aggregate_kind, aggregate_id, aggregate_version, event_kind,
       payload_version, payload, dedup_key, occurred_at, available_at, state, processed_at)
    values (${event}, ${b.orgId}, ${b.branchId}, 'test_aggregate', ${randomUUID()}, 1, 'test_event',
            1, '{}'::jsonb, ${'dedup-' + event}, now(), now(), 'processed', now())`;
  const created = o.created ?? '2026-12-01T05:00:00Z';
  const target = o.target ?? { kind: 'appointment', id: w.appts.aMine };
  const [row] = await owner`
    insert into app.notification_inbox
      (organization_id, branch_id, recipient_member_id, recipient_staff_id, source_event_id, kind, template_key,
       template_args, target_kind, target_id, not_before, created_at, visibility_state)
    values (${b.orgId}, ${b.branchId}, ${o.member ?? null}, ${o.staff ?? null}, ${event}, 'appointment',
            ${o.key ?? 'reminder_24h'},
            ${owner.json({ appointment_kind: 'trainer_session', counterpart_name: 'Dana', starts_at: '2027-01-04T08:00:00Z' })},
            ${target.kind}, ${target.id}, ${created}, ${created}, 'visible')
    returning id::text as id`;
  return row!['id'] as string;
}
const markRead = async (a: Actor, role: string, id: string): Promise<void> => {
  const r = await http('POST', `/me/notifications/${id}/read`, a, role);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
};

describe('a request and its notice are one row', () => {
  it("a manager's request row keeps its attention when the notice is read, and drops it when decided", async () => {
    const mgr = await staff('manager');
    const rec = await staff('receptionist');
    const id = await freeRequest(await member(), rec);
    expect(await run()).toMatchObject({ failed: 0 });

    const first = await feed(mgr, 'manager');
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    const row = rowOf(first, id)!;
    expect(row).toMatchObject({ type: 'request', id, attention: true, notice: null });
    expect(row['request']).toMatchObject({ id, state: 'open' });
    expect(row['at']).toBe(Temporal.Instant.from(row['request']['created_at']).toString());
    expect(row['notice_ids']).toHaveLength(1);
    // the manager's notice about it is not a row of its own
    expect(idsOf(first)).not.toContain(row['notice_ids'][0]);
    expect(first.body['page']).toMatchObject({ next_cursor: null, has_more: false });
    expect(typeof first.body['page']['as_of']).toBe('string');

    const before = await countOf(mgr, 'manager');
    expect(before).toBeGreaterThanOrEqual(1);
    await markRead(mgr, 'manager', row['notice_ids'][0]);
    const read = rowOf(await feed(mgr, 'manager'), id)!;
    expect(read).toMatchObject({ type: 'request', attention: true, notice_ids: [] });
    expect(await countOf(mgr, 'manager')).toBe(before);

    expect((await http('POST', `/credit-requests/${id}/approve`, mgr, 'manager', { expected_version: 1 })).status).toBe(200);
    const done = rowOf(await feed(mgr, 'manager'), id)!;
    expect(done).toMatchObject({ type: 'request', attention: false, notice_ids: [] });
    expect(done['request']).toMatchObject({ state: 'approved' });
    expect(done['at']).toBe(Temporal.Instant.from(done['request']['decided_at']).toString());
    expect(await countOf(mgr, 'manager')).toBe(before - 1);
  });

  it('the requester sees the approved request as one row carrying the approval notice, until it is read', async () => {
    const mgr = await staff('manager');
    const rec = await staff('receptionist');
    const id = await freeRequest(await member(), rec);
    // own open request: a row, nothing to decide, nothing unread
    expect(rowOf(await feed(rec, 'receptionist'), id)).toMatchObject({ type: 'request', attention: false, notice_ids: [] });
    expect(await countOf(rec, 'receptionist')).toBe(0);
    expect((await http('POST', `/credit-requests/${id}/approve`, mgr, 'manager', { expected_version: 1 })).status).toBe(200);
    expect(await run()).toMatchObject({ failed: 0 });

    const res = await feed(rec, 'receptionist');
    expect(idsOf(res)).toEqual([id]);
    const row = rowOf(res, id)!;
    expect(row).toMatchObject({ type: 'request', attention: true });
    expect(row['request']).toMatchObject({ state: 'approved' });
    expect(row['notice_ids']).toHaveLength(1);
    expect(await countOf(rec, 'receptionist')).toBe(1);

    await markRead(rec, 'receptionist', row['notice_ids'][0]);
    expect(rowOf(await feed(rec, 'receptionist'), id)).toMatchObject({ attention: false, notice_ids: [] });
    expect(await countOf(rec, 'receptionist')).toBe(0);
  });
});

describe('paging, filters and counts', () => {
  it('35 notices and 5 requests with interleaved times come back once each, newest first, over two pages', async () => {
    const pg = await staff('receptionist');
    const asked: { type: string; id: string; at: string }[] = [];
    for (let i = 0; i < 5; i++) {
      const id = await freeRequest(await member(), pg);
      // minutes 3, 5, 7, 9, 11 of one hour; the notices below share some of those minutes
      const created = `2026-12-02T10:${String(3 + i * 2).padStart(2, '0')}:00.000000Z`;
      await owner`update app.credit_requests set created_at = ${created}::timestamptz where id = ${id}::uuid`;
      asked.push({ type: 'request', id, at: Temporal.Instant.from(created).toString() });
    }
    const noticed: { type: string; id: string; at: string }[] = [];
    for (let k = 0; k < 35; k++) {
      const created = `2026-12-02T10:${String(k % 15).padStart(2, '0')}:00.000000Z`;
      const id = await put({ staff: pg.staffId, created });
      noticed.push({ type: 'notice', id, at: Temporal.Instant.from(created).toString() });
    }
    const expected = [...asked, ...noticed].sort((a, b) => (a.at === b.at ? (a.id < b.id ? 1 : -1) : a.at < b.at ? 1 : -1));
    expect(expected).toHaveLength(40);

    const one = await feed(pg, 'receptionist', '?limit=30');
    expect(one.status, JSON.stringify(one.body)).toBe(200);
    expect(items(one)).toHaveLength(30);
    expect(one.body['page']).toMatchObject({ has_more: true });
    const two = await feed(pg, 'receptionist', `?limit=30&cursor=${encodeURIComponent(one.body['page']['next_cursor'])}`);
    expect(two.status, JSON.stringify(two.body)).toBe(200);
    expect(items(two)).toHaveLength(10);
    expect(two.body['page']).toMatchObject({ next_cursor: null, has_more: false });
    const got = [...items(one), ...items(two)].map((i) => ({ type: i['type'], id: i['id'], at: i['at'] }));
    expect(got).toEqual(expected);
    expect(new Set(got.map((g) => g.id)).size).toBe(40);

    // unread: the notices only (the requests are the reader's own and open, so nothing to do on them)
    const unread = await feed(pg, 'receptionist', '?filter=unread&limit=100');
    expect(items(unread)).toHaveLength(35);
    expect(items(unread).every((i) => i['attention'] === true && i['type'] === 'notice')).toBe(true);
    // requests: the request rows only
    const requests = await feed(pg, 'receptionist', '?filter=requests');
    expect(items(requests).map((i) => i['type'])).toEqual(['request', 'request', 'request', 'request', 'request']);
    expect(await countOf(pg, 'receptionist')).toBe(35);
  });

  it("a member's feed is their notices only, and the Requests filter is empty", async () => {
    const m = await member();
    const other = await member();
    const a = await put({ member: m.memberId, created: '2026-12-03T01:00:00Z' });
    const b = await put({ member: m.memberId, created: '2026-12-03T02:00:00Z' });
    const theirs = await put({ member: other.memberId });
    await markRead(m, 'member', a);
    const res = await feed(m, 'member');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(idsOf(res)).toEqual([b, a]);
    expect(idsOf(res)).not.toContain(theirs);
    expect(items(res)[0]).toMatchObject({ type: 'notice', attention: true, request: null, notice_ids: [] });
    expect(items(res)[0]!['notice']).toMatchObject({ id: b, read_at: null });
    expect(items(res)[1]).toMatchObject({ type: 'notice', attention: false });
    expect(items(res)[1]!['at']).toBe('2026-12-03T01:00:00Z');
    const requests = await feed(m, 'member', '?filter=requests');
    expect(requests.status).toBe(200);
    expect(items(requests)).toEqual([]);
    expect(idsOf(await feed(m, 'member', '?filter=unread'))).toEqual([b]);
    expect(await countOf(m, 'member')).toBe(1);
  });

  it('the count stops at 100', async () => {
    const cap = await staff('receptionist');
    for (let i = 0; i < 101; i += 25) {
      await Promise.all(Array.from({ length: Math.min(25, 101 - i) }, () => put({ staff: cap.staffId })));
    }
    expect(await countOf(cap, 'receptionist')).toBe(100);
  });

  it('refuses a cursor that is not ours, a bad filter and an unknown parameter', async () => {
    const rec = await staff('receptionist');
    expect((await feed(rec, 'receptionist', '?cursor=nope')).status).toBe(400);
    expect((await feed(rec, 'receptionist', '?filter=everything')).status).toBe(400);
    expect((await feed(rec, 'receptionist', '?page=2')).status).toBe(400);
    expect((await feed(rec, 'receptionist', '?limit=0')).status).toBe(400);
  });
});

describe('who sees what', () => {
  it('one person acting as manager and as trainer: as trainer nothing is decidable, and the notice is a plain notice (D380)', async () => {
    const both = await staff('manager');
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${w.b.orgId}, ${w.b.branchId}, ${both.staffId}, 'trainer', true, true)`;
    const rec = await staff('receptionist');
    const id = await freeRequest(await member(), rec);
    expect(await run()).toMatchObject({ failed: 0 });
    // the worker also made notices of the earlier tests' requests that were still pending: only this request's stays unread
    await owner`
      update app.notification_inbox set read_at = now()
      where recipient_staff_id = ${both.staffId}::uuid and target_id <> ${id}::uuid`;

    const asManager = await feed(both, 'manager');
    const mrow = rowOf(asManager, id)!;
    expect(mrow).toMatchObject({ type: 'request', attention: true });
    const noticeId = mrow['notice_ids'][0] as string;

    // the same notice, for the trainer role, whose row policy hides the request: a notice row of its own
    const asTrainer = await feed(both, 'trainer');
    expect(asTrainer.status, JSON.stringify(asTrainer.body)).toBe(200);
    expect(items(asTrainer).some((i) => i['type'] === 'request')).toBe(false);
    expect(rowOf(asTrainer, noticeId)).toMatchObject({ type: 'notice', attention: true, request: null });
    expect(idsOf(asTrainer)).not.toContain(id);
    expect(items(await feed(both, 'trainer', '?filter=requests'))).toEqual([]);
    expect(await countOf(both, 'trainer')).toBe(1);

    await markRead(both, 'trainer', noticeId);
    // read: the trainer has nothing left, the manager still has every open request to decide
    expect(await countOf(both, 'trainer')).toBe(0);
    expect(await countOf(both, 'manager')).toBeGreaterThanOrEqual(1);
    expect(rowOf(await feed(both, 'manager'), id)).toMatchObject({ type: 'request', attention: true, notice_ids: [] });
  });

  it('a notice whose request was withdrawn stays a notice row', async () => {
    const mgr = await staff('manager');
    const rec = await staff('receptionist');
    const id = await freeRequest(await member(), rec);
    expect(await run()).toMatchObject({ failed: 0 });
    const noticeId = rowOf(await feed(mgr, 'manager'), id)!['notice_ids'][0] as string;
    expect((await http('POST', `/credit-requests/${id}/withdraw`, rec, 'receptionist', { expected_version: 1 })).status).toBe(200);

    const res = await feed(mgr, 'manager');
    expect(idsOf(res)).not.toContain(id);
    expect(rowOf(res, noticeId)).toMatchObject({ type: 'notice', attention: true, request: null });
    // the requester's own withdrawn request is no row either
    expect(idsOf(await feed(rec, 'receptionist'))).not.toContain(id);
  });

  it("a notice naming a request this branch does not hold stays a notice row; another branch's rows never appear", async () => {
    const mgr = await staff('manager');
    // a notice that names a request id this branch does not hold, and one from another branch of the same organization
    const ghost = await put({ staff: mgr.staffId, target: { kind: 'credit_request', id: randomUUID() }, created: '2026-12-04T01:00:00Z' });
    const elsewhere = await put({ staff: mgr.staffId, branch: sibling, created: '2026-12-04T02:00:00Z' });
    const res = await feed(mgr, 'manager');
    expect(rowOf(res, ghost)).toMatchObject({ type: 'notice' });
    expect(idsOf(res)).not.toContain(elsewhere);

    // an alien manager, in another organization, reads their own branch only
    const alienManager = (await seedStaffActor(alien, 'manager', { write: true })) as Person;
    const theirs = await feed(alienManager, 'manager', '', alien.branchId);
    expect(theirs.status, JSON.stringify(theirs.body)).toBe(200);
    expect(items(theirs)).toEqual([]);
    expect(await countOf(alienManager, 'manager', alien.branchId)).toBe(0);
    // and this branch's managers never see the alien branch's rows: its branch id in the path is refused
    const crossed = await feed(mgr, 'manager', '', alien.branchId);
    expect(crossed.status).toBeGreaterThanOrEqual(400);
  });
});
