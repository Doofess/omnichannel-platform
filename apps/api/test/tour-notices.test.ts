import { randomUUID } from 'node:crypto';
import { Temporal } from 'temporal-polyfill';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner, roleUrl } from '../../../tests/integration/db/support/db.js';
import {
  randomPhone,
  seedBranch,
  seedRegularHours,
  seedStaffActor,
  type Actor,
  type Branch,
} from '../../../tests/integration/db/support/fixtures.js';
import { createDb } from '../src/db/client.js';
import { processOutbox } from '../src/worker/outbox.js';
import { runSweeps } from '../src/worker/sweeps.js';
import { at } from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';

// Plan "receptionist tours", Task 5: the worker's tour notices (D400) and the guest erase sweep, against the real
// database. Tours are made through the API; the worker runs as app_worker. Synthetic guests only.

const { app, db } = testApp({ now: () => new Date() });
const wdb = createDb(roleUrl('app_worker_authenticator', 'local-only-worker'), { max: 2 });
const clock = async (): Promise<Temporal.Instant> => Temporal.Now.instant();

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };
type Person = Actor & { staffId: string };

let b: Branch;
let recA: Person;
let recB: Person;
let recC: Person;
let manager: Person;

beforeAll(async () => {
  b = await seedBranch();
  await seedRegularHours(b);
  const staff = async (role: Parameters<typeof seedStaffActor>[1]): Promise<Person> => (await seedStaffActor(b, role, { write: true })) as Person;
  [recA, recB, recC, manager] = await Promise.all([staff('receptionist'), staff('receptionist'), staff('receptionist'), staff('manager')]);
  await owner`update app.outbox_events set state = 'processed', processed_at = now() where branch_id = ${b.branchId}::uuid`;
}, 180_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
  await wdb.$client.end({ timeout: 1 });
});

async function call(actor: Actor, role: string, method: 'GET' | 'POST', path: string, body?: Record<string, unknown>): Promise<Res> {
  const headers: Record<string, string> = { authorization: `Bearer ${await tokenFor(actor)}`, 'x-acting-role': role };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (method === 'POST') headers['idempotency-key'] = randomUUID();
  const res = await app.request(`/api/v1/branches/${b.branchId}${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, body: (await res.json()) as Json };
}

let n = 0;
/** A never-reused 10-minute start on a Tuesday two weeks or more ahead of the real clock, inside regular hours. */
function freshStart(): string {
  const base = Temporal.Now.plainDateISO('Asia/Jerusalem').add({ days: 14 });
  const day = base.add({ days: (2 - base.dayOfWeek + 7) % 7 });
  const i = n++;
  const d = day.add({ days: 7 * Math.floor(i / 90) });
  const minutes = 6 * 60 + (i % 90) * 10;
  return at(d.toString(), `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`);
}

const guest = (): { guest_name: string; guest_phone_e164: string } => ({
  guest_name: `Gwen Synthetic ${randomUUID().slice(0, 8)}`,
  guest_phone_e164: randomPhone(),
});

async function book(actor: Person, role: string, giver: Person, g = guest()): Promise<{ tour: Json; guest: ReturnType<typeof guest> }> {
  const r = await call(actor, role, 'POST', '/tours', { giver_staff_id: giver.staffId, starts_at: freshStart(), ...g });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return { tour: r.body['data'] as Json, guest: g };
}

const drain = () => processOutbox(wdb, clock, randomUUID(), 200, { branchId: b.branchId });
async function inboxOf(tourId: string) {
  return owner`
    select recipient_staff_id::text as staff, recipient_member_id::text as member, template_key, template_args, target_kind,
           target_id::text as target, kind
    from app.notification_inbox where target_id = ${tourId}::uuid order by template_key, recipient_staff_id`;
}

describe('tour notices (D400)', () => {
  it('a manager books, moves and cancels a receptionist tour: one notice per action to that receptionist, targeting the tour', async () => {
    const { tour } = await book(manager, 'manager', recA);
    const to = freshStart();
    expect((await call(manager, 'manager', 'POST', `/tours/${tour['id']}/move`, { starts_at: to, expected_version: 1 })).status).toBe(200);
    expect(
      (await call(manager, 'manager', 'POST', `/tours/${tour['id']}/cancel`, { expected_version: 2, reason: 'guest_cancelled' })).status,
    ).toBe(200);
    const r = await drain();
    expect(r.failed).toBe(0);
    const rows = await inboxOf(tour['id']);
    expect(rows.map((x) => x['template_key'])).toEqual(['tour_booked_for_you', 'tour_cancelled_for_you', 'tour_moved_for_you']);
    for (const row of rows) {
      expect(row).toMatchObject({ staff: recA.staffId, member: null, target_kind: 'tour', target: tour['id'], kind: 'appointment' });
      expect(row['template_args']['actor_name']).toEqual(expect.any(String));
    }
    expect(rows[2]!['template_args']).toMatchObject({ from: tour['starts_at'] });
  });

  it('the receptionist own book, move and cancel notify nobody', async () => {
    const { tour } = await book(recA, 'receptionist', recA);
    await call(recA, 'receptionist', 'POST', `/tours/${tour['id']}/move`, { starts_at: freshStart(), expected_version: 1 });
    await call(recA, 'receptionist', 'POST', `/tours/${tour['id']}/cancel`, { expected_version: 2, reason: 'guest_no_answer' });
    const r = await drain();
    expect(r.failed).toBe(0);
    expect(await inboxOf(tour['id'])).toHaveLength(0);
  });

  it('a manager guest correction and marks create no notice', async () => {
    const { tour } = await book(recB, 'receptionist', recB);
    await drain();
    await call(manager, 'manager', 'POST', `/tours/${tour['id']}/guest`, { ...guest(), expected_version: 1 });
    await drain();
    expect(await inboxOf(tour['id'])).toHaveLength(0);
  });

  it('a giver change tells the old giver "taken from you" and the new giver "booked for you"', async () => {
    const { tour } = await book(recA, 'receptionist', recA);
    const r = await call(manager, 'manager', 'POST', `/tours/${tour['id']}/move`, {
      starts_at: tour['starts_at'],
      giver_staff_id: recB.staffId,
      expected_version: 1,
    });
    expect(r.status).toBe(200);
    await drain();
    const rows = await inboxOf(tour['id']);
    expect(rows.map((x) => [x['template_key'], x['staff']])).toEqual([
      ['tour_booked_for_you', recB.staffId],
      ['tour_taken_from_you', recA.staffId],
    ]);
  });

  it('a hand-off combined with a move tells the old giver the start they had and the new giver the new start', async () => {
    const { tour } = await book(recA, 'receptionist', recA);
    const oldStart = tour['starts_at'] as string;
    const newStart = new Date(Date.parse(oldStart) + 60 * 60_000).toISOString();
    const r = await call(manager, 'manager', 'POST', `/tours/${tour['id']}/move`, {
      starts_at: newStart,
      giver_staff_id: recB.staffId,
      expected_version: 1,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    await drain();
    const rows = await inboxOf(tour['id']);
    const argsOf = (staff: string, key: string) => rows.find((x) => x['staff'] === staff && x['template_key'] === key)?.['template_args'] as Json;
    const taken = argsOf(recA.staffId, 'tour_taken_from_you');
    const booked = argsOf(recB.staffId, 'tour_booked_for_you');
    expect(Date.parse(taken['starts_at'])).toBe(Date.parse(oldStart));
    expect(Date.parse(booked['starts_at'])).toBe(Date.parse(newStart));
  });

  it('a giver who lost the receptionist grant gets nothing', async () => {
    const { tour } = await book(manager, 'manager', recC);
    await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${recC.staffId}::uuid and role = 'receptionist'`;
    const r = await drain();
    expect(r.failed).toBe(0);
    expect(await inboxOf(tour['id'])).toHaveLength(0);
  });

  it('a disabled giver with an open grant, and a giver whose grant lost can_write, get no cancel notice', async () => {
    const gone = (await seedStaffActor(b, 'receptionist', { write: true })) as Person;
    const readOnly = (await seedStaffActor(b, 'receptionist', { write: true })) as Person;
    const a = await book(manager, 'manager', gone);
    const c = await book(manager, 'manager', readOnly);
    await drain();
    await owner`update app.staff_members set state = 'disabled' where id = ${gone.staffId}::uuid`;
    await owner`update app.staff_role_grants set can_write = false where staff_id = ${readOnly.staffId}::uuid and role = 'receptionist'`;
    for (const t of [a.tour, c.tour]) {
      const r = await call(manager, 'manager', 'POST', `/tours/${t['id']}/cancel`, { expected_version: 1, reason: 'guest_cancelled' });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
    }
    expect((await drain()).failed).toBe(0);
    for (const t of [a.tour, c.tour]) {
      expect((await inboxOf(t['id'])).map((x) => x['template_key'])).not.toContain('tour_cancelled_for_you');
    }
  });

  it('notice arguments carry no guest name or phone', async () => {
    const { tour, guest: g } = await book(manager, 'manager', recA);
    await call(manager, 'manager', 'POST', `/tours/${tour['id']}/move`, { starts_at: freshStart(), expected_version: 1 });
    await call(manager, 'manager', 'POST', `/tours/${tour['id']}/cancel`, { expected_version: 2, reason: 'other', note: `Called ${g.guest_name}` });
    await drain();
    const rows = await inboxOf(tour['id']);
    expect(rows).toHaveLength(3);
    const text = JSON.stringify(rows);
    expect(text).not.toContain(g.guest_name);
    expect(text).not.toContain(g.guest_phone_e164);
    expect(text).not.toContain(g.guest_phone_e164.slice(-7));
  });
});

describe('guest erase sweep', () => {
  it('runSweeps reports tourGuestsErased; a tour ended 90+ days ago lists without its guest, keeps marks and reason, and a 89-day one keeps its guest', async () => {
    const mk = async (daysAgo: number, over: Record<string, unknown> = {}): Promise<string> => {
      // 12:00 local that many days ago (inside regular hours on every weekday), so the tour triggers accept the row;
      // a fixed 10:00Z was 13:00 under summer time, when Saturday's morning hours have just closed
      const day = Temporal.Now.plainDateISO('Asia/Jerusalem').subtract({ days: daysAgo });
      const starts = new Date(day.toZonedDateTime({ timeZone: 'Asia/Jerusalem', plainTime: '12:00' }).epochMilliseconds);
      const ends = new Date(starts.getTime() + 600_000);
      const id = randomUUID();
      await owner`insert into app.tours ${owner({
        id,
        organization_id: b.orgId,
        branch_id: b.branchId,
        giver_staff_id: recA.staffId,
        starts_at: starts.toISOString(),
        ends_at: ends.toISOString(),
        guest_name: 'Old Synthetic Guest',
        guest_phone_e164: randomPhone(),
        created_by_account_id: recA.accountId,
        created_by_staff_id: recA.staffId,
        created_by_role: 'receptionist',
        ...over,
      })}`;
      return id;
    };
    const old = await mk(91, {
      status: 'cancelled',
      cancelled_at: new Date(Date.now() - 92 * 86_400_000).toISOString(),
      cancelled_by_staff_id: recA.staffId,
      cancel_reason: 'other',
      cancel_note: 'old note',
    });
    const marked = await mk(95, { attended: false, joined: true, joined_source: 'auto', joined_at: new Date(Date.now() - 94 * 86_400_000).toISOString() });
    const recent = await mk(89, { attended: true });
    const counts = await runSweeps(wdb);
    expect(counts.tourGuestsErased).toBeGreaterThanOrEqual(2);
    const [row] = await owner`select guest_name, guest_phone_e164, cancel_note, guest_erased_at is not null as erased from app.tours where id = ${old}::uuid`;
    expect(row).toMatchObject({ guest_name: null, guest_phone_e164: null, cancel_note: null, erased: true });

    const o = await call(manager, 'manager', 'GET', `/tours/${old}`);
    expect(o.body['data']).toMatchObject({ guest: null, guest_erased: true, cancel_reason: 'other', cancel_note: null });
    expect(o.body['data']['allowed_actions']).not.toContain('prepared_whatsapp');
    expect(o.body['data']['allowed_actions']).not.toContain('edit_guest');
    const m = await call(manager, 'manager', 'GET', `/tours/${marked}`);
    expect(m.body['data']).toMatchObject({ guest: null, guest_erased: true, attended: false, joined: true, joined_source: 'auto' });
    expect(m.body['data']['allowed_actions']).not.toContain('prepared_whatsapp');
    expect(m.body['data']['allowed_actions']).not.toContain('edit_guest');
    // a confirmed erased tour has no contact to prepare for (a cancelled one is refused as cancelled first)
    const w = await call(manager, 'manager', 'GET', `/tours/${marked}/prepared-whatsapp`);
    expect({ status: w.status, code: w.body['code'] }).toEqual({ status: 422, code: 'CONTACT_UNAVAILABLE' });
    const r = await call(manager, 'manager', 'GET', `/tours/${recent}`);
    expect(r.body['data']).toMatchObject({ guest_erased: false, attended: true });
    expect(r.body['data']['guest']).toMatchObject({ name: 'Old Synthetic Guest' });
    expect(r.body['data']['allowed_actions']).toContain('edit_guest');
    expect((await call(manager, 'manager', 'GET', `/tours/${recent}/prepared-whatsapp`)).status).toBe(200);
    const [kept] = await owner`select guest_name from app.tours where id = ${recent}::uuid`;
    expect(kept!['guest_name']).toBe('Old Synthetic Guest');
  });
});
