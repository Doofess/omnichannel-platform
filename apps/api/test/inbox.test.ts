import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import { seedMemberActor, type Actor } from '../../../tests/integration/db/support/fixtures.js';
import { assignTrainer, seedBookingWorld, type BookingWorld, type MemberPerson } from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';

// Plan 4, Task 7: the notification inbox. Rows are inserted directly (the worker tests cover how they are made);
// the API renders them at read time in the reader's current language and form of address.

const NOW = '2027-01-03T06:00:00Z';
const { app, db } = testApp({ now: () => new Date(NOW) });
let w: BookingWorld;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const HEBREW = /[֐-׿]/;

beforeAll(async () => {
  w = await seedBookingWorld();
}, 180_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

async function call(
  method: string,
  path: string,
  actor: Actor,
  role: string,
  opts: { key?: string | null; branch?: string } = {},
): Promise<{ status: number; body: Json }> {
  const headers: Record<string, string> = { authorization: `Bearer ${await tokenFor(actor)}`, 'x-acting-role': role };
  if (method !== 'GET' && opts.key !== null) headers['idempotency-key'] = opts.key ?? randomUUID();
  const res = await app.request(`/api/v1/branches/${opts.branch ?? w.b.branchId}${path}`, { method, headers });
  return { status: res.status, body: (await res.json()) as Json };
}
const list = (a: Actor, role: string, query = '') => call('GET', `/me/notifications${query}`, a, role);

type Put = {
  member?: string;
  staff?: string;
  key?: string;
  args?: Record<string, unknown>;
  created?: string;
  notBefore?: string;
  target?: { kind: string; id: string };
  state?: string;
};
const REMINDER = { appointment_kind: 'trainer_session', counterpart_name: 'Dana', starts_at: '2027-01-04T08:00:00Z' };
/** One inbox row; `created` defaults to 05:00 and `not_before` to `created`. Returns the row id. */
async function put(o: Put): Promise<string> {
  const event = randomUUID();
  await owner`
    insert into app.outbox_events
      (id, organization_id, branch_id, aggregate_kind, aggregate_id, aggregate_version, event_kind,
       payload_version, payload, dedup_key, occurred_at, available_at)
    values (${event}, ${w.b.orgId}, ${w.b.branchId}, 'test_aggregate', ${randomUUID()}, 1, 'test_event',
            1, '{}'::jsonb, ${'dedup-' + event}, now(), now())`;
  const created = o.created ?? '2027-01-03T05:00:00Z';
  const target = o.target ?? { kind: 'appointment', id: w.appts.aMine };
  const [row] = await owner`
    insert into app.notification_inbox
      (organization_id, branch_id, recipient_member_id, recipient_staff_id, source_event_id, kind, template_key,
       template_args, target_kind, target_id, not_before, created_at, visibility_state)
    values (${w.b.orgId}, ${w.b.branchId}, ${o.member ?? null}, ${o.staff ?? null}, ${event}, 'appointment',
            ${o.key ?? 'reminder_24h'}, ${owner.json((o.args ?? REMINDER) as never)}, ${target.kind}, ${target.id},
            ${o.notBefore ?? created}, ${created}, ${o.state ?? 'visible'})
    returning id::text as id`;
  return row!['id'] as string;
}
async function newMember(): Promise<MemberPerson> {
  const m = (await seedMemberActor(w.b)) as MemberPerson;
  await assignTrainer(w.b, m.memberId, w.trainerA.staffId);
  return m;
}
const ids = (res: { body: Json }): string[] => (res.body['data'] as Json[]).map((r) => r['id'] as string);

describe('GET /branches/:branch_id/me/notifications', () => {
  it("member lists own notices newest first; another member's never appear", async () => {
    const m = await newMember();
    const other = await newMember();
    const first = await put({ member: m.memberId, created: '2027-01-03T01:00:00Z' });
    const second = await put({ member: m.memberId, created: '2027-01-03T03:00:00Z', key: 'reminder_2h' });
    const third = await put({ member: m.memberId, created: '2027-01-03T02:00:00Z' });
    const theirs = await put({ member: other.memberId });

    const res = await list(m, 'member');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(ids(res)).toEqual([second, third, first]);
    expect(ids(res)).not.toContain(theirs);
    expect(Object.keys(res.body['data'][0]).sort()).toEqual(['body', 'created_at', 'id', 'kind', 'read_at', 'target', 'title']);
    expect(res.body['data'][0]).toMatchObject({
      id: second,
      kind: 'appointment',
      target: { kind: 'appointment', id: w.appts.aMine },
      created_at: '2027-01-03T03:00:00Z',
      read_at: null,
    });
    expect(res.body['data'][0]['title']).toMatch(HEBREW);
    expect(res.body['page']).toMatchObject({ next_cursor: null, has_more: false });
    // the other member's id answers 404
    expect((await call('GET', `/me/notifications/${theirs}`, m, 'member')).status).toBe(404);
  });

  it('held reminder (not_before in the future) is not listed yet', async () => {
    const m = await newMember();
    const held = await put({ member: m.memberId, created: '2027-01-03T04:00:00Z', notBefore: '2027-01-03T06:00:01Z' });
    const released = await put({ member: m.memberId, created: '2027-01-03T04:00:00Z', notBefore: '2027-01-03T06:00:00Z' });
    const withdrawn = await put({ member: m.memberId, state: 'withdrawn' });
    const res = await list(m, 'member');
    expect(ids(res)).toEqual([released]);
    expect(ids(res)).not.toContain(held);
    expect(ids(res)).not.toContain(withdrawn);
    expect((await call('GET', `/me/notifications/${held}`, m, 'member')).status).toBe(404);
  });

  it('unread_only and since filter', async () => {
    const m = await newMember();
    const a = await put({ member: m.memberId, created: '2027-01-03T01:00:00Z' });
    const b = await put({ member: m.memberId, created: '2027-01-03T02:00:00Z' });
    const c = await put({ member: m.memberId, created: '2027-01-03T03:00:00Z' });
    expect((await call('POST', `/me/notifications/${b}/read`, m, 'member')).status).toBe(200);

    expect(ids(await list(m, 'member', '?unread_only=true'))).toEqual([c, a]);
    expect(ids(await list(m, 'member', '?unread_only=false'))).toEqual([c, b, a]);
    expect(ids(await list(m, 'member', `?since=${encodeURIComponent('2027-01-03T02:00:00Z')}`))).toEqual([c]); // strictly after
    expect(ids(await list(m, 'member', `?since=${encodeURIComponent('2027-01-03T01:30:00+00:00')}&unread_only=true`))).toEqual([c]);
    expect((await list(m, 'member', '?since=2027-01-03T02:00:00')).status).toBe(400); // no offset
    expect((await list(m, 'member', '?unread_only=yes')).status).toBe(400);
    expect((await list(m, 'member', '?bogus=1')).status).toBe(400);
    expect((await list(m, 'member', '?limit=0')).status).toBe(400);
    expect((await list(m, 'member', '?cursor=nope')).body['code']).toBe('INVALID_CURSOR');
  });

  it('a notice committed after a poll but stamped before it is returned by the next poll from next_since (Codex T7)', async () => {
    const m = await newMember();
    const first = await list(m, 'member');
    const nextSince = first.body['page']['next_since'] as string;
    expect(nextSince).toBe('2027-01-03T05:58:00Z'); // two minutes before the read: covers a worker transaction (≤ 60 s) and skew
    // a worker transaction that began 30 s before the poll commits only after it
    const late = await put({ member: m.memberId, created: '2027-01-03T05:59:30Z' });
    expect(ids(await list(m, 'member', `?since=${encodeURIComponent(nextSince)}`))).toContain(late);
  });

  it("a held reminder released after the client's last poll appears in the next since poll", async () => {
    const m = await newMember();
    const lastPoll = '2027-01-03T04:00:00Z';
    // created before the last poll, released after it
    const held = await put({ member: m.memberId, created: '2027-01-03T03:00:00Z', notBefore: '2027-01-03T05:00:00Z' });
    const old = await put({ member: m.memberId, created: '2027-01-03T03:30:00Z' });
    const res = await list(m, 'member', `?since=${encodeURIComponent(lastPoll)}`);
    expect(ids(res)).toEqual([held]);
    expect(ids(res)).not.toContain(old);
    expect(res.body['data'][0]['created_at']).toBe('2027-01-03T05:00:00Z'); // the visible time
  });

  it('pages by (visible time, id) with a cursor', async () => {
    const m = await newMember();
    const rows = [
      await put({ member: m.memberId, created: '2027-01-03T01:00:00Z' }),
      await put({ member: m.memberId, created: '2027-01-03T02:00:00Z', notBefore: '2027-01-03T05:30:00Z' }),
      await put({ member: m.memberId, created: '2027-01-03T03:00:00Z' }),
    ];
    const p1 = await list(m, 'member', '?limit=2');
    expect(ids(p1)).toEqual([rows[1], rows[2]]);
    expect(p1.body['page']).toMatchObject({ has_more: true });
    const p2 = await list(m, 'member', `?limit=2&cursor=${p1.body['page']['next_cursor']}`);
    expect(ids(p2)).toEqual([rows[0]]);
    expect(p2.body['page']).toMatchObject({ has_more: false, next_cursor: null });
  });

  it('switching the account language to en re-renders the list in English', async () => {
    const m = await newMember();
    await put({ member: m.memberId });
    expect((await list(m, 'member')).body['data'][0]['title']).toMatch(HEBREW);
    await owner`update app.app_accounts set preferred_language = 'en' where id = ${m.accountId}`;
    const en = (await list(m, 'member')).body['data'][0];
    expect(en['title']).not.toMatch(HEBREW);
    expect(en['body']).not.toMatch(HEBREW);
    expect(en['body']).toContain('Dana');
  });

  it("uses the reader's form of address, and the member's form for a trainer's third-person words", async () => {
    const m = await newMember();
    const sub = await put({ member: m.memberId, key: 'reminder_2h' });
    await owner`update app.app_accounts set form_of_address = 'feminine' where id = ${m.accountId}`;
    const fem = (await call('GET', `/me/notifications/${sub}`, m, 'member')).body['data'];
    await owner`update app.app_accounts set form_of_address = 'masculine' where id = ${m.accountId}`;
    const masc = (await call('GET', `/me/notifications/${sub}`, m, 'member')).body['data'];
    expect(fem['body']).toContain('מוכנה?');
    expect(masc['body']).toContain('מוכן?');

    // staff text about a member: the member's account form decides (D149), the customer's form is the fallback
    const self = await put({
      staff: w.trainerA.staffId,
      key: 'trainee_self_booked',
      args: { member_name: 'Noa', starts_at: '2027-01-04T08:00:00Z' },
      target: { kind: 'appointment', id: w.appts.aOther },
    });
    // aOther belongs to mOther
    const [found] = (await owner`select customer_id::text as other from app.member_records where id = ${w.mOther.memberId}`) as unknown as { other: string }[];
    const other = found!.other;
    await owner`update app.customers set form_of_address = 'feminine' where id = ${other}`;
    await owner`update app.app_accounts set form_of_address = null where id = ${w.mOther.accountId}`;
    const f = (await call('GET', `/me/notifications/${self}`, w.trainerA, 'trainer')).body['data'];
    expect(f['body']).toContain('קבעה');
    await owner`update app.app_accounts set form_of_address = 'masculine' where id = ${w.mOther.accountId}`;
    const mm = (await call('GET', `/me/notifications/${self}`, w.trainerA, 'trainer')).body['data'];
    expect(mm['body']).toMatch(/קבע /);
    expect(mm['body']).not.toContain('קבעה');
    await owner`update app.customers set form_of_address = null where id = ${other}`;
    await owner`update app.app_accounts set form_of_address = null where id = ${w.mOther.accountId}`;
    const slash = (await call('GET', `/me/notifications/${self}`, w.trainerA, 'trainer')).body['data'];
    expect(slash['body']).toContain('קבע/ה');
  });

  it("a trainer's notice about a member (target_kind member) uses the member's form for the Hebrew words about them", async () => {
    const m = await newMember();
    const [found] = (await owner`select customer_id::text as c from app.member_records where id = ${m.memberId}`) as unknown as { c: string }[];
    await owner`update app.customers set form_of_address = null where id = ${found!.c}`;
    await owner`update app.app_accounts set form_of_address = 'feminine' where id = ${m.accountId}`;
    const n = await put({
      staff: w.trainerA.staffId,
      key: 'trainee_assigned_to_you',
      args: { member_name: 'Noa' },
      target: { kind: 'member', id: m.memberId },
    });
    const fem = (await call('GET', `/me/notifications/${n}`, w.trainerA, 'trainer')).body['data'];
    expect(fem['title']).toBe('מתאמנת חדשה');
    expect(fem['body']).toBe('Noa שובצה אליך לאימונים אישיים.');
    expect(fem['target']).toEqual({ kind: 'member', id: m.memberId });
    // the list renders it the same way
    const listed = (await list(w.trainerA, 'trainer')).body['data'] as Json[];
    expect(listed.find((r) => r['id'] === n)!['body']).toBe('Noa שובצה אליך לאימונים אישיים.');
    await owner`update app.app_accounts set form_of_address = 'masculine' where id = ${m.accountId}`;
    expect((await call('GET', `/me/notifications/${n}`, w.trainerA, 'trainer')).body['data']['title']).toBe('מתאמן חדש');
    await owner`update app.app_accounts set form_of_address = null where id = ${m.accountId}`;
    expect((await call('GET', `/me/notifications/${n}`, w.trainerA, 'trainer')).body['data']['title']).toBe('מתאמן/ת חדש/ה');
    // a trainer who cannot see the member gets the slash form and learns nothing
    const lost = await put({
      staff: w.trainerB.staffId,
      key: 'trainee_assigned_to_you',
      args: { member_name: 'Noa' },
      target: { kind: 'member', id: m.memberId },
    });
    await owner`update app.app_accounts set form_of_address = 'feminine' where id = ${m.accountId}`;
    expect((await call('GET', `/me/notifications/${lost}`, w.trainerB, 'trainer')).body['data']['title']).toBe('מתאמן/ת חדש/ה');
  });

  it('inactive member can list', async () => {
    const m = await newMember();
    await owner`update app.member_records set active = false where id = ${m.memberId}`;
    const n = await put({ member: m.memberId });
    const res = await list(m, 'member');
    expect(res.status).toBe(200);
    expect(ids(res)).toEqual([n]);
  });

  it('a staff member lists their own notices, never a member\'s', async () => {
    const m = await newMember();
    const mine = await put({ staff: w.trainerB.staffId, key: 'trainee_self_booked', args: { member_name: 'Noa', starts_at: '2027-01-04T08:00:00Z' } });
    const theirs = await put({ member: m.memberId });
    const res = await list(w.trainerB, 'trainer');
    expect(ids(res)).toContain(mine);
    expect(ids(res)).not.toContain(theirs);
    expect((await list(w.trainerA, 'trainer')).body['data'].map((r: Json) => r['id'])).not.toContain(mine);
  });

  it('a notice about an appointment the trainer can no longer see lists, but GET /appointments/:id for its target is 404', async () => {
    // trainer A holds a notice about trainer B's appointment (the member was reassigned away)
    const n = await put({
      staff: w.trainerA.staffId,
      key: 'trainee_self_booked',
      args: { member_name: 'Noa', starts_at: '2027-01-04T08:00:00Z' },
      target: { kind: 'appointment', id: w.appts.bOne },
    });
    const res = await list(w.trainerA, 'trainer');
    expect(ids(res)).toContain(n);
    const item = (res.body['data'] as Json[]).find((r) => r['id'] === n)!;
    expect(item['target']).toEqual({ kind: 'appointment', id: w.appts.bOne });
    expect(item['body']).toContain('קבע/ה'); // cannot see the member: slash form, no leak
    expect(JSON.stringify(item)).not.toContain(w.mB.memberId);
    const target = await call('GET', `/appointments/${item['target']['id']}`, w.trainerA, 'trainer');
    expect(target.status).toBe(404);
  });

  it('the path branch must be the actor\'s branch', async () => {
    const m = await newMember();
    const res = await call('GET', '/me/notifications', m, 'member', { branch: randomUUID() });
    expect([403, 404]).toContain(res.status);
  });
});

describe('POST /branches/:branch_id/me/notifications/:id/read', () => {
  it('read twice returns the same read_at', async () => {
    const m = await newMember();
    const n = await put({ member: m.memberId });
    const first = await call('POST', `/me/notifications/${n}/read`, m, 'member');
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(Object.keys(first.body['data']).sort()).toEqual(['id', 'read_at']);
    expect(first.body['data']['id']).toBe(n);
    expect(first.body['data']['read_at']).toBe(NOW);

    const second = await call('POST', `/me/notifications/${n}/read`, m, 'member'); // a fresh key, a later call
    expect(second.status).toBe(200);
    expect(second.body['data']['read_at']).toBe(first.body['data']['read_at']);
    const detail = await call('GET', `/me/notifications/${n}`, m, 'member');
    expect(detail.body['data']['read_at']).toBe(first.body['data']['read_at']);
  });

  it('requires an Idempotency-Key and replays the same key', async () => {
    const m = await newMember();
    const n = await put({ member: m.memberId });
    const none = await call('POST', `/me/notifications/${n}/read`, m, 'member', { key: null });
    expect(none.status).toBe(400);
    expect(none.body['code']).toBe('IDEMPOTENCY_KEY_REQUIRED');
    const key = randomUUID();
    const a = await call('POST', `/me/notifications/${n}/read`, m, 'member', { key });
    const b = await call('POST', `/me/notifications/${n}/read`, m, 'member', { key });
    expect(b.status).toBe(200);
    expect(b.body['data']).toEqual(a.body['data']);
  });

  it("another reader's id is 404 and stays unread; a held row cannot be read", async () => {
    const m = await newMember();
    const other = await newMember();
    const n = await put({ member: other.memberId });
    expect((await call('POST', `/me/notifications/${n}/read`, m, 'member')).status).toBe(404);
    const [row] = await owner`select read_at from app.notification_inbox where id = ${n}`;
    expect(row!['read_at']).toBeNull();
    const held = await put({ member: m.memberId, notBefore: '2027-01-03T07:00:00Z' });
    expect((await call('POST', `/me/notifications/${held}/read`, m, 'member')).status).toBe(404);
    expect((await call('POST', `/me/notifications/not-a-uuid/read`, m, 'member')).status).toBe(404);
  });
});
