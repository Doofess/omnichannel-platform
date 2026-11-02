import { randomBytes, randomUUID } from 'node:crypto';
import { Temporal } from 'temporal-polyfill';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { owner, roleUrl } from '../../../tests/integration/db/support/db.js';
import {
  linkCouple,
  seedCouplesPackage,
  seedMemberActor,
  seedOperation,
  seedPackage,
  seedType,
  type Actor,
} from '../../../tests/integration/db/support/fixtures.js';
import { createDb } from '../src/db/client.js';
import type { PushMessage, PushTicket, PushTransport } from '../src/notify/expo.js';
import { encryptToken, fingerprintToken } from '../src/notify/token-crypto.js';
import { withWorker } from '../src/worker/db.js';
import { dispatchPush } from '../src/worker/push.js';
import { processOutbox } from '../src/worker/outbox.js';
import { staffMayHear } from '../src/worker/recipients.js';
import { emitDueReminders } from '../src/worker/reminders.js';
import { addWindow, assignTrainer, at, seedBookingWorld, type BookingWorld, type MemberPerson } from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';

// Plan 15, Task 7: notices, reminders and appointment reads for both partners of a couples session, against the real
// database. Bookings, moves and cancels go through the API (pinned clock: Sunday 2027-01-03 08:30 local); the outbox worker
// and the reminder emitter run as app_worker with their own injected clock (06:40:00Z at first, after the API's 06:30 so its events are available); a test that reads the inbox through the API
// moves `apiNow` past the worker's clock first. Every pass is scoped to the world's branch.

let apiNow = '2027-01-03T06:30:00Z';
const { app, db } = testApp({ now: () => new Date(apiNow) });
const wdb = createDb(roleUrl('app_worker_authenticator', 'local-only-worker'), { max: 6 });
const BASE = Temporal.Instant.from('2027-01-03T06:40:00Z');
let workerNow = BASE;
const clock = async (): Promise<Temporal.Instant> => workerNow;

let w: BookingWorld;
let coupleType: string;
const windowOfDay: Record<string, string> = {};

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };
const WED = '2027-01-06';
const THU = '2027-01-07';
const T = (s: string): Temporal.Instant => Temporal.Instant.from(s);
const iso = (s: string): string => T(s).toString();

beforeAll(async () => {
  w = await seedBookingWorld();
  coupleType = await seedType(w.b, 'couples_session', 60);
  await owner`update app.outbox_events set state = 'processed', processed_at = now() where branch_id = ${w.b.branchId}::uuid`;
  for (const day of [WED, THU]) windowOfDay[day] = await addWindow(w.b, w.perA1, w.trainerA.staffId, at(day, '08:00'), at(day, '22:00'));
  await addWindow(w.b, w.perB1, w.trainerB.staffId, at(WED, '08:00'), at(WED, '22:00'));
}, 180_000);
// Each test starts with no live jobs: a later worker clock would otherwise settle the earlier tests' leftover reminders.
afterEach(async () => {
  workerNow = BASE;
  apiNow = '2027-01-03T06:30:00Z';
  await owner`
    update app.reminder_jobs set state = 'obsolete', reason_code = 'superseded'
    where branch_id = ${w.b.branchId}::uuid and state = 'scheduled'`;
});
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
  await wdb.$client.end({ timeout: 1 });
});

// ------------------------------------------------------------------------------------------------------ fixtures

const SLOTS: [string, number][] = [
  ...[9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21].map((h): [string, number] => [THU, h]),
  ...[10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21].map((h): [string, number] => [WED, h]),
];
let slotCounter = 0;
const hh = (h: number): string => `${String(h).padStart(2, '0')}:00`;
/** A fresh one-hour start of trainer A in the big published windows. */
function slot(): string {
  const [day, hour] = SLOTS[slotCounter++]!;
  return at(day, hh(hour));
}
let bHour = 8;
/** A fresh start of trainer B in the Wednesday window (hand-off targets). */
const slotB = (): string => at(WED, hh(bHour++));

type Pair = { A: MemberPerson; B: MemberPerson; coupleId: string; couples: Record<string, string>; nameA: string; nameB: string };
const nameOf = async (memberId: string): Promise<string> =>
  (await owner`select c.display_name from app.member_records m join app.customers c on c.id = m.customer_id where m.id = ${memberId}`)[0]![
    'display_name'
  ] as string;

/** A linked couple with a couples package of `count` each and a personal package of `personal` each. A is the smaller id. */
async function pair(opts: { count?: number; personal?: number } = {}): Promise<Pair> {
  const x = (await seedMemberActor(w.b)) as MemberPerson;
  const y = (await seedMemberActor(w.b)) as MemberPerson;
  const [A, B] = x.memberId < y.memberId ? [x, y] : [y, x];
  await assignTrainer(w.b, A.memberId, w.trainerA.staffId);
  await assignTrainer(w.b, B.memberId, w.trainerA.staffId);
  const { coupleId } = await linkCouple(w.b, A.memberId, B.memberId);
  const couples = await seedCouplesPackage(w.b, A.memberId, B.memberId, { count: opts.count ?? 4 });
  for (const m of [A, B]) await seedPackage(w.b, m.memberId, { count: opts.personal ?? 4 });
  return { A, B, coupleId, couples, nameA: await nameOf(A.memberId), nameB: await nameOf(B.memberId) };
}

async function http(method: string, path: string, actor: Actor, role: string, body?: Json): Promise<Res> {
  const res = await app.request(`/api/v1/branches/${w.b.branchId}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${await tokenFor(actor)}`,
      'x-acting-role': role,
      ...(body === undefined ? {} : { 'content-type': 'application/json', 'idempotency-key': randomUUID() }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as Json };
}
const ok = (res: Res, status: number): Json => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body['data'] as Json;
};

const coupleBody = (startsAt: string, extra: Json = {}): Json => ({
  provider_staff_id: w.trainerA.staffId,
  appointment_type_id: coupleType,
  starts_at: startsAt,
  ...extra,
});
/** A manager books a couples session for the pair. */
async function staffBook(p: Pair, startsAt = slot(), extra: Json = {}): Promise<string> {
  return ok(await http('POST', '/appointments', w.manager, 'manager', coupleBody(startsAt, { member_id: p.A.memberId, ...extra })), 201)['id'] as string;
}
async function selfBook(who: MemberPerson, startsAt = slot()): Promise<string> {
  return ok(await http('POST', '/appointments', who, 'member', coupleBody(startsAt)), 201)['id'] as string;
}
async function personalBook(m: MemberPerson, startsAt = slot()): Promise<string> {
  return ok(
    await http('POST', '/appointments', w.manager, 'manager', {
      member_id: m.memberId,
      provider_staff_id: w.trainerA.staffId,
      appointment_type_id: w.typeT,
      starts_at: startsAt,
    }),
    201,
  )['id'] as string;
}

const run = () => processOutbox(wdb, clock, randomUUID(), 50, { branchId: w.b.branchId });
/** Runs the worker until it has nothing left (a derived credit.threshold event is picked up by the second pass). */
async function drain(): Promise<void> {
  for (let i = 0; i < 3; i++) expect(await run()).toMatchObject({ failed: 0 });
}
const emit = () => emitDueReminders(wdb, clock, randomUUID(), 50, { branchId: w.b.branchId });

const TS = `'YYYY-MM-DD"T"HH24:MI:SS"Z"'`;
async function inboxOf(targetId: string) {
  return owner.unsafe(
    `select recipient_member_id::text as member, recipient_staff_id::text as staff, template_key, template_args, target_kind,
            kind, to_char(not_before at time zone 'UTC', ${TS}) as not_before
     from app.notification_inbox where target_id = $1 order by template_key, recipient_member_id, recipient_staff_id`,
    [targetId],
  );
}
/** [recipient, template] pairs of an appointment's inbox, with `who` mapping an id to a label. */
const brief = (rows: Json[], label: Record<string, string>): string[] =>
  rows.map((r) => `${label[(r['member'] ?? r['staff']) as string] ?? r['member'] ?? r['staff']}:${r['template_key']}`).sort();
const labels = (p: Pair): Record<string, string> => ({
  [p.A.memberId]: 'A',
  [p.B.memberId]: 'B',
  [w.trainerA.staffId]: 'trainer',
  [w.trainerB.staffId]: 'trainerB',
});

// =============================================================================================================
describe('couples session: staff book, move, resize and cancel', () => {
  it('a manager booking tells both partners, with the couples kind, and plans one reminder pair', async () => {
    const p = await pair();
    const start = slot();
    const id = await staffBook(p, start);
    await drain();
    const inbox = await inboxOf(id);
    expect(brief(inbox, labels(p))).toEqual(['A:appointment_booked_by_staff', 'B:appointment_booked_by_staff']);
    for (const r of inbox) {
      expect(r['template_args']).toEqual({
        appointment_kind: 'couples_session',
        provider_name: `staff-${w.trainerA.staffId}`,
        starts_at: iso(start),
      });
    }
    const jobs = await owner`select kind, state from app.reminder_jobs where appointment_id = ${id} order by kind`;
    expect(jobs.map((j) => [j['kind'], j['state']])).toEqual([['member_24h', 'scheduled'], ['member_2h', 'scheduled']]);
  });

  it('a trainer move and a duration change tell both partners', async () => {
    const p = await pair();
    const from = slot();
    const to = slot();
    const id = await staffBook(p, from);
    await drain();
    ok(await http('POST', `/appointments/${id}/move`, w.trainerA, 'trainer', { starts_at: to, expected_version: 1, confirmed: false, reason: 'rescheduled' }), 200);
    ok(await http('PATCH', `/appointments/${id}/duration`, w.trainerA, 'trainer', { duration_minutes: 30, expected_version: 2, confirmed: true, reason: 'shorter' }), 200);
    await drain();
    const inbox = await inboxOf(id);
    expect(brief(inbox, labels(p))).toEqual([
      'A:appointment_booked_by_staff',
      'A:appointment_duration_changed',
      'A:appointment_moved',
      'B:appointment_booked_by_staff',
      'B:appointment_duration_changed',
      'B:appointment_moved',
    ]);
    for (const r of inbox.filter((x) => x['template_key'] === 'appointment_moved')) {
      expect(r['template_args']).toMatchObject({ appointment_kind: 'couples_session', from: iso(from), to: iso(to) });
    }
    for (const r of inbox.filter((x) => x['template_key'] === 'appointment_duration_changed')) {
      expect(r['template_args']).toMatchObject({ appointment_kind: 'couples_session', duration_minutes: 30 });
    }
  });

  it('a hand-off names the couple to both trainers', async () => {
    const p = await pair();
    const id = await staffBook(p);
    await drain();
    ok(
      await http('POST', `/appointments/${id}/move`, w.trainerA, 'trainer', {
        starts_at: slotB(), expected_version: 1, confirmed: true, reason: 'cover', provider_staff_id: w.trainerB.staffId,
      }),
      200,
    );
    await drain();
    const from = (await inboxOf(id)).find((r) => r['template_key'] === 'appointment_handed_over_from_you')!;
    expect(from).toMatchObject({ staff: w.trainerA.staffId });
    expect(from['template_args']['member_name']).toBe(`${p.nameA} & ${p.nameB}`);
  });

  it("cancelling with a return tells each partner their own credit outcome", async () => {
    const p = await pair();
    const id = await staffBook(p);
    await drain();
    ok(await http('POST', `/appointments/${id}/cancel`, w.manager, 'manager', { expected_version: 1, confirmed: true, reason: 'ill', return_credit: true }), 200);
    await drain();
    const cancelled = (await inboxOf(id)).filter((r) => r['template_key'] === 'appointment_cancelled');
    expect(brief(cancelled, labels(p))).toEqual(['A:appointment_cancelled', 'B:appointment_cancelled']);
    for (const r of cancelled) expect(r['template_args']).toMatchObject({ appointment_kind: 'couples_session', credit_outcome: 'returned' });
  });

  it("B's side was a manager override: A keeps the workout, B's override is reversed, and each hears their own outcome", async () => {
    const p = await overridePair();
    const id = await overrideBooking(p);
    await drain();
    ok(await http('POST', `/appointments/${id}/cancel`, w.trainerA, 'trainer', { expected_version: 1, confirmed: true, reason: 'ill', return_credit: false }), 200);
    await drain();
    const cancelled = (await inboxOf(id)).filter((r) => r['template_key'] === 'appointment_cancelled');
    const outcome = (m: MemberPerson): unknown => cancelled.find((r) => r['member'] === m.memberId)!['template_args']['credit_outcome'];
    expect(outcome(p.A)).toBe('kept');
    expect(outcome(p.B)).toBe('override_reversed');
  });
});

// =============================================================================================================
describe('couples session: a partner books', () => {
  it.each([
    ['the smaller id (A)', true],
    ['the larger id (B)', false],
  ])('%s self-books: the trainer hears of it, the other partner gets couples_booked_by_partner, the booker nothing', async (_n, bookerIsA) => {
    const p = await pair();
    const [booker, other, bookerName] = bookerIsA ? [p.A, p.B, p.nameA] : [p.B, p.A, p.nameB];
    const start = slot();
    const id = await selfBook(booker, start);
    await drain();
    const inbox = await inboxOf(id);
    const rows = inbox.filter((r) => !r['template_key'].startsWith('couples_workouts_low') && !r['template_key'].startsWith('credit_low'));
    expect(brief(rows, labels(p))).toEqual([`${bookerIsA ? 'B' : 'A'}:couples_booked_by_partner`, 'trainer:trainee_self_booked']);
    expect(inbox.filter((r) => r['member'] === booker.memberId && r['template_key'] !== 'couples_workouts_low')).toHaveLength(0);
    expect(rows.find((r) => r['member'] === other.memberId)!['template_args']).toEqual({ partner_name: bookerName, starts_at: iso(start) });
    expect(rows.find((r) => r['staff'] === w.trainerA.staffId)!['template_args']).toEqual({ member_name: bookerName, starts_at: iso(start) });
  });
});

// =============================================================================================================
describe('couples workouts left', () => {
  const lows = (rows: Json[]) => rows.filter((r) => /^(couples_workouts_low|credit_low_[01])$/.test(r['template_key']));

  it('a booking that leaves each partner 1 couples workout sends couples_workouts_low (1), then 0', async () => {
    const p = await pair({ count: 2 });
    const first = await staffBook(p);
    await drain();
    expect(brief(lows(await inboxOf(first)), labels(p))).toEqual(['A:couples_workouts_low', 'B:couples_workouts_low']);
    for (const r of lows(await inboxOf(first))) expect(r).toMatchObject({ kind: 'credit', target_kind: 'appointment', template_args: { usable: 1 } });

    const second = await staffBook(p);
    await drain();
    const rows = lows(await inboxOf(second));
    expect(brief(rows, labels(p))).toEqual(['A:couples_workouts_low', 'B:couples_workouts_low']);
    for (const r of rows) expect(r['template_args']).toEqual({ usable: 0 });
  });

  it('a partner booking for the couple tells each partner their own count', async () => {
    const p = await pair({ count: 2 });
    const id = await selfBook(p.B);
    await drain();
    expect(brief(lows(await inboxOf(id)), labels(p))).toEqual(['A:couples_workouts_low', 'B:couples_workouts_low']);
  });

  it('personal low-workout notices are unchanged: a personal booking counts personal packages only', async () => {
    const p = await pair({ count: 4, personal: 2 });
    const id = await personalBook(p.A);
    await drain();
    const rows = lows(await inboxOf(id));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ member: p.A.memberId, template_key: 'credit_low_1', template_args: { usable: 1 } });
    // and the couples count (4 -> 3 after a couples booking) is no notice
    const couple = await staffBook(p);
    await drain();
    expect(lows(await inboxOf(couple))).toHaveLength(0);
  });
});

// =============================================================================================================
describe('couples session: reminders', () => {
  const reminders = async (id: string) =>
    (await inboxOf(id)).filter((r) => r['template_key'] === 'reminder_24h' || r['template_key'] === 'reminder_2h');

  it('the 24 h reminder reaches both partners and the trainer; the trainer sees both names', async () => {
    const p = await pair();
    const start = slot();
    const id = await staffBook(p, start);
    await drain();
    workerNow = T(start).subtract({ hours: 24 }).add({ seconds: 30 });
    expect(await emit()).toMatchObject({ emitted: 1, failed: 0 });
    await drain();
    const rows = await reminders(id);
    expect(brief(rows, labels(p))).toEqual(['A:reminder_24h', 'B:reminder_24h', 'trainer:reminder_24h']);
    for (const m of [p.A, p.B]) {
      expect(rows.find((r) => r['member'] === m.memberId)!['template_args']).toEqual({
        appointment_kind: 'couples_session',
        counterpart_name: `staff-${w.trainerA.staffId}`,
        starts_at: iso(start),
      });
    }
    expect(rows.find((r) => r['staff'] !== null)!['template_args']['counterpart_name']).toBe(`${p.nameA} & ${p.nameB}`);
  });

  it('the 2 h reminder inside quiet hours is held to 07:00 for both partners (D127)', async () => {
    const p = await pair();
    const start = at(WED, '08:00'); // the 2 h reminder is nominally due at 06:00
    const id = await staffBook(p, start);
    await drain();
    workerNow = T('2027-01-06T04:59:00Z'); // 06:59 local
    await emit();
    await drain();
    expect((await reminders(id)).filter((r) => r['template_key'] === 'reminder_2h')).toHaveLength(0);
    workerNow = T('2027-01-06T05:00:00Z'); // 07:00 local
    expect(await emit()).toMatchObject({ emitted: 1 });
    await drain();
    const rows = (await reminders(id)).filter((r) => r['template_key'] === 'reminder_2h');
    expect(brief(rows, labels(p))).toEqual(['A:reminder_2h', 'B:reminder_2h', 'trainer:reminder_2h']);
    for (const r of rows) expect(r['not_before']).toBe('2027-01-06T05:00:00Z');
  });
});

// =============================================================================================================
describe('couples session: who hears and who reads', () => {
  it('staffMayHear is true for the trainer of either partner', async () => {
    const x = (await seedMemberActor(w.b)) as MemberPerson;
    const y = (await seedMemberActor(w.b)) as MemberPerson;
    await assignTrainer(w.b, x.memberId, w.trainerA.staffId);
    await assignTrainer(w.b, y.memberId, w.trainerB.staffId);
    const other = randomUUID();
    const hears = (staffId: string, partner: string | null) =>
      withWorker(wdb, (tx) =>
        staffMayHear(tx, staffId, w.b.branchId, { memberId: x.memberId, partnerMemberId: partner, providerStaffId: other }, workerNow),
      );
    expect(await hears(w.trainerA.staffId, y.memberId)).not.toBeNull();
    expect(await hears(w.trainerB.staffId, y.memberId)).not.toBeNull(); // trains only the partner
    expect(await hears(w.trainerB.staffId, null)).toBeNull(); // a personal session of x
  });

  it("B reads the couples session with A's name and never A's personal sessions (Review Focus 5)", async () => {
    const p = await pair();
    const couple = await staffBook(p);
    const personal = await personalBook(p.A);
    const personalB = await personalBook(p.B);

    const list = (await http('GET', '/appointments?limit=50', p.B, 'member')).body['data'] as Json[];
    const ids = list.map((a) => a['id']);
    expect(ids).toContain(couple);
    expect(ids).toContain(personalB);
    expect(ids).not.toContain(personal);
    const mine = list.find((a) => a['id'] === couple)!;
    expect(mine).toMatchObject({ couple_id: p.coupleId, partner_display_name: p.nameA });
    expect(mine['member']).toEqual({ id: p.A.memberId, display_name: p.nameA });
    const asA = (await http('GET', '/appointments?limit=50', p.A, 'member')).body['data'] as Json[];
    expect(asA.find((a) => a['id'] === couple)).toMatchObject({ partner_display_name: p.nameB });

    ok(await http('GET', `/appointments/${couple}`, p.B, 'member'), 200);
    expect((await http('GET', `/appointments/${couple}`, p.B, 'member')).body['data']).toMatchObject({ partner_display_name: p.nameA });
    const gone = await http('GET', `/appointments/${personal}`, p.B, 'member');
    expect({ status: gone.status, code: gone.body['code'] }).toEqual({ status: 404, code: 'NOT_FOUND' });
    // the partner's record and packages stay hidden as well
    expect((await http('GET', `/members/${p.A.memberId}`, p.B, 'member')).status).not.toBe(200);
  });

  it('B has the contact action on a couples session', async () => {
    const p = await pair();
    const id = await staffBook(p);
    for (const m of [p.A, p.B]) {
      expect((await http('GET', `/appointments/${id}`, m, 'member')).body['data']['allowed_actions']).toEqual(['contact']);
    }
  });

  it('staff can filter the appointments by either partner', async () => {
    const p = await pair();
    const id = await staffBook(p);
    for (const m of [p.A, p.B]) {
      const list = (await http('GET', `/appointments?member_id=${m.memberId}&limit=50`, w.manager, 'manager')).body['data'] as Json[];
      expect(list.map((a) => a['id'])).toContain(id);
    }
  });

  it('the calendar shows the couples session to its provider and to a manager, not to another trainer', async () => {
    const p = await pair();
    const start = slot();
    const id = await staffBook(p, start);
    const q = `/calendar?from=${encodeURIComponent(T(start).subtract({ hours: 1 }).toString())}&to=${encodeURIComponent(T(start).add({ hours: 2 }).toString())}`;
    const idsFor = async (actor: Actor, role: string): Promise<unknown[]> =>
      ((await http('GET', q, actor, role)).body['data'] as Json[]).map((a) => a['id']);
    expect(await idsFor(w.trainerA, 'trainer')).toContain(id);
    expect(await idsFor(w.manager, 'manager')).toContain(id);
    expect(await idsFor(w.trainerB, 'trainer')).not.toContain(id);
  });

  it("the inbox shows B the partner notice in A's form of address, and A the booker's name", async () => {
    const p = await pair();
    await owner`update app.app_accounts set form_of_address = 'feminine' where id = ${p.A.accountId}::uuid`;
    await owner`update app.app_accounts set form_of_address = 'masculine' where id = ${p.B.accountId}::uuid`;
    const id = await selfBook(p.A);
    const idB = await selfBook(p.B);
    await drain();
    apiNow = '2027-01-03T06:50:00Z'; // the notices were stamped at the worker's 06:40
    const noticesOf = async (actor: Actor, role: string, target: string): Promise<Json[]> =>
      ((await http('GET', '/me/notifications?limit=50', actor, role)).body['data'] as Json[]).filter((n) => n['target']?.id === target);
    const notice = (await noticesOf(p.B, 'member', id)).find((n) => (n['body'] as string).includes(p.nameA))!;
    expect(notice).toBeDefined();
    expect(notice['body']).toContain(`${p.nameA} קבעה`); // A's form, not B's
    // the trainer's notice about the booker follows the booker's form too (B booked: masculine)
    const trainerNotice = (await noticesOf(w.trainerA, 'trainer', idB)).find((n) => (n['body'] as string).includes(p.nameB))!;
    expect(trainerNotice['body']).toContain(`${p.nameB} קבע `);
    apiNow = '2027-01-03T06:30:00Z';
  });
});

// =============================================================================================================
describe('couples session: push', () => {
  const KEY = randomBytes(32);
  class FakeTransport implements PushTransport {
    sent: PushMessage[] = [];
    async send(msgs: PushMessage[]): Promise<PushTicket[]> {
      this.sent.push(...msgs);
      return msgs.map((_m, i) => ({ status: 'ok', id: `ticket-${this.sent.length}-${i}` }));
    }
    async receipts(): Promise<Record<string, never>> {
      return {};
    }
  }
  async function device(accountId: string): Promise<string> {
    const token = `ExponentPushToken[${randomUUID().replaceAll('-', '')}]`;
    await owner`
      insert into app.device_push_tokens
        (id, account_id, installation_id, platform, transport, token_ciphertext, token_fingerprint, permission_state, state)
      values (${randomUUID()}, ${accountId}, ${randomUUID()}, 'android', 'expo', ${encryptToken(KEY, token)},
              ${fingerprintToken(KEY, token)}, 'granted', 'active')`;
    return token;
  }

  it("the partner's push and the trainer's push speak of the booking partner in that partner's form", async () => {
    const p = await pair();
    // A (the stored member) is feminine, B (the booker) masculine: the words must follow B, not the appointment's member
    await owner`update app.app_accounts set preferred_language = 'he', form_of_address = 'feminine' where id = ${p.A.accountId}::uuid`;
    await owner`update app.app_accounts set preferred_language = 'he', form_of_address = 'masculine' where id = ${p.B.accountId}::uuid`;
    await owner`update app.app_accounts set preferred_language = 'he' where id = ${w.trainerA.accountId}::uuid`;
    const [toA, toTrainer] = [await device(p.A.accountId), await device(w.trainerA.accountId)];
    await selfBook(p.B);
    await drain();
    workerNow = BASE.add({ minutes: 5 });
    // the inbox rows carry the database's real clock; the push expiry reads the worker's
    await owner`update app.notification_inbox set created_at = ${workerNow.toString()}::timestamptz where branch_id = ${w.b.branchId}::uuid`;
    const t = new FakeTransport();
    expect(await dispatchPush(wdb, t, clock, randomUUID(), KEY, { branchId: w.b.branchId })).toMatchObject({ failed: 0 });
    // the trainer's device also gets the other tests' notices of this branch: pick this pair's
    const bodyOf = (token: string): string => t.sent.find((s) => s.to === token && s.body.includes(p.nameB))!.body;
    expect(bodyOf(toA)).toContain(`${p.nameB} קבע `);
    expect(bodyOf(toTrainer)).toContain(`${p.nameB} קבע `);
    expect(bodyOf(toTrainer)).not.toContain('קבעה');
  });
});

// =============================================================================================================
/**
 * A pair whose B has no couples workout left while A still has its one: a past couples session where B paid its only
 * workout and A got a manager override (the booking rules cannot make this state through the API).
 */
let pastCounter = 0;
async function overridePair(): Promise<Pair> {
  const p = await pair({ count: 1 });
  const n = pastCounter++;
  const startsAt = `2026-12-28T${String(13 + n).padStart(2, '0')}:00:00+02:00`;
  const endsAt = `2026-12-28T${String(14 + n).padStart(2, '0')}:00:00+02:00`;
  const windowId = await addWindow(w.b, w.perA0, w.trainerA.staffId, startsAt, endsAt);
  const op = await seedOperation(w.b);
  await owner.begin(async (tx) => {
    await tx`select set_config('app.org_id', ${w.b.orgId}, true), set_config('app.branch_id', ${w.b.branchId}, true)`;
    const id = randomUUID();
    await tx`
      insert into app.appointments
        (id, organization_id, branch_id, member_id, partner_member_id, couple_id, provider_staff_id,
         provider_profile_id, appointment_type_id, kind, starts_at, ends_at, availability_period_id,
         availability_window_id, type_name_he_snapshot, type_name_en_snapshot, color_snapshot, duration_minutes,
         created_by_account_id, created_by_staff_id, created_by_role)
      select ${id}, ${w.b.orgId}, ${w.b.branchId}, ${p.A.memberId}, ${p.B.memberId}, ${p.coupleId},
             ${w.trainerA.staffId}, ${w.profA}, t.id, t.kind, ${startsAt}::timestamptz,
             ${endsAt}::timestamptz, ${w.perA0}, ${windowId}::uuid, t.name_he, t.name_en, t.color, 60,
             ${w.trainerA.accountId}, ${w.trainerA.staffId}, 'trainer'
      from app.appointment_types t where t.id = ${coupleType}`;
    await tx`update app.workout_packages set used = used + 1 where id = ${p.couples[p.B.memberId]!}`;
    await tx`
      insert into app.credit_ledger
        (organization_id, branch_id, member_id, package_id, appointment_id, entry_kind, delta, reason,
         actor_user_id, actor_staff_id, actor_role, operation_id)
      values (${w.b.orgId}, ${w.b.branchId}, ${p.B.memberId}, ${p.couples[p.B.memberId]!}, ${id}, 'consume', -1,
              'booking', ${w.trainerA.accountId}, ${w.trainerA.staffId}, 'trainer', ${op})`;
    const overrideId = randomUUID();
    await tx`
      insert into app.credit_overrides (id, organization_id, branch_id, member_id, appointment_id, manager_staff_id, reason)
      values (${overrideId}, ${w.b.orgId}, ${w.b.branchId}, ${p.A.memberId}, ${id}, ${w.manager.staffId}, 'seed')`;
    await tx`
      insert into app.credit_ledger
        (organization_id, branch_id, member_id, override_id, appointment_id, entry_kind, delta, reason,
         actor_staff_id, actor_role, operation_id)
      values (${w.b.orgId}, ${w.b.branchId}, ${p.A.memberId}, ${overrideId}, ${id}, 'override_consume', -1,
              'booking_credit_override', ${w.manager.staffId}, 'manager', ${op})`;
  });
  return p;
}

/**
 * A future couples session of an overridePair as the API no longer books one (D303): A funded by their couples package,
 * B by a manager override. Seeded as the db owner, in the big published window of its day.
 */
async function overrideBooking(p: Pair): Promise<string> {
  const startsAt = slot();
  const op = await seedOperation(w.b);
  return (await owner.begin(async (tx) => {
    const id = randomUUID();
    await tx`
      insert into app.appointments
        (id, organization_id, branch_id, member_id, partner_member_id, couple_id, provider_staff_id,
         provider_profile_id, appointment_type_id, kind, starts_at, ends_at, availability_period_id,
         availability_window_id, type_name_he_snapshot, type_name_en_snapshot, color_snapshot, duration_minutes,
         created_by_account_id, created_by_staff_id, created_by_role)
      select ${id}, ${w.b.orgId}, ${w.b.branchId}, ${p.A.memberId}, ${p.B.memberId}, ${p.coupleId},
             ${w.trainerA.staffId}, ${w.profA}, t.id, t.kind, ${startsAt}::timestamptz,
             ${startsAt}::timestamptz + interval '60 minutes', ${w.perA1}, ${windowOfDay[startsAt.slice(0, 10)]!}::uuid,
             t.name_he, t.name_en, t.color, 60, ${w.manager.accountId}, ${w.manager.staffId}, 'manager'
      from app.appointment_types t where t.id = ${coupleType}`;
    await tx`update app.workout_packages set used = used + 1 where id = ${p.couples[p.A.memberId]!}`;
    await tx`
      insert into app.credit_ledger
        (organization_id, branch_id, member_id, package_id, appointment_id, entry_kind, delta, reason,
         actor_user_id, actor_staff_id, actor_role, operation_id)
      values (${w.b.orgId}, ${w.b.branchId}, ${p.A.memberId}, ${p.couples[p.A.memberId]!}, ${id}, 'consume', -1,
              'booking', ${w.manager.accountId}, ${w.manager.staffId}, 'manager', ${op})`;
    const overrideId = randomUUID();
    await tx`
      insert into app.credit_overrides (id, organization_id, branch_id, member_id, appointment_id, manager_staff_id, reason)
      values (${overrideId}, ${w.b.orgId}, ${w.b.branchId}, ${p.B.memberId}, ${id}, ${w.manager.staffId}, 'seed')`;
    await tx`
      insert into app.credit_ledger
        (organization_id, branch_id, member_id, override_id, appointment_id, entry_kind, delta, reason,
         actor_staff_id, actor_role, operation_id)
      values (${w.b.orgId}, ${w.b.branchId}, ${p.B.memberId}, ${overrideId}, ${id}, 'override_consume', -1,
              'booking_credit_override', ${w.manager.staffId}, 'manager', ${op})`;
    return id;
  })) as string;
}

// =============================================================================================================
describe('final review: the prepared WhatsApp reminder and the partner fields', () => {
  const FRI = '2027-01-08';
  let friHour = 8;
  beforeAll(async () => {
    await addWindow(w.b, w.perA1, w.trainerA.staffId, at(FRI, '08:00'), at(FRI, '17:00'));
  }, 60_000);
  const friSlot = (): string => at(FRI, hh(friHour++));

  const phoneOf = async (memberId: string): Promise<string> =>
    ((await owner`select phone_e164 as p from app.member_records where id = ${memberId}`)[0]!['p'] as string).replace(/\D/g, '');
  const reminder = (id: string, query = ''): Promise<Res> =>
    http('GET', `/appointments/${id}/prepared-whatsapp-reminder${query}`, w.trainerA, 'trainer');
  const problem = (res: Res, code: string, field?: string): void => {
    expect({ status: res.status, code: res.body['code'] }).toEqual({ status: 400, code });
    if (field !== undefined) expect(JSON.stringify(res.body['field_errors'])).toContain(field);
  };

  it('the trainer gets the partner phone each partner of a couples session (D116)', async () => {
    const p = await pair();
    const id = await staffBook(p, friSlot());
    for (const m of [p.A, p.B]) {
      const res = await reminder(id, `?member_id=${m.memberId}`);
      const d = ok(res, 200);
      expect(d['whatsapp_url'].startsWith(`https://wa.me/${await phoneOf(m.memberId)}?text=`)).toBe(true);
    }
    // the id may be given in uppercase
    const up = ok(await reminder(id, `?member_id=${p.B.memberId.toUpperCase()}`), 200);
    expect(up['whatsapp_url'].startsWith(`https://wa.me/${await phoneOf(p.B.memberId)}?text=`)).toBe(true);
  });

  it('a couples session needs member_id: missing or a stranger is INVALID_REQUEST', async () => {
    const p = await pair();
    const id = await staffBook(p, friSlot());
    problem(await reminder(id), 'INVALID_REQUEST', 'member_id');
    problem(await reminder(id, `?member_id=${randomUUID()}`), 'INVALID_REQUEST', 'member_id');
    const stranger = (await seedMemberActor(w.b)) as MemberPerson;
    problem(await reminder(id, `?member_id=${stranger.memberId}`), 'INVALID_REQUEST', 'member_id');
    problem(await reminder(id, '?member_id=not-a-uuid'), 'INVALID_REQUEST', 'member_id');
  });

  it('a personal session is unchanged: no member_id works, its own member_id works, another is INVALID_REQUEST', async () => {
    const p = await pair();
    const id = await personalBook(p.A, friSlot());
    const plain = ok(await reminder(id), 200);
    expect(plain['whatsapp_url'].startsWith(`https://wa.me/${await phoneOf(p.A.memberId)}?text=`)).toBe(true);
    ok(await reminder(id, `?member_id=${p.A.memberId}`), 200);
    problem(await reminder(id, `?member_id=${p.B.memberId}`), 'INVALID_REQUEST', 'member_id');
  });

  it("Review Focus 5: B cannot read A's card, packages or credits, and nothing of A leaks", async () => {
    const p = await pair();
    await staffBook(p, friSlot());
    const [a] = await owner`
      select c.display_name as n, m.phone_e164 as phone from app.member_records m join app.customers c on c.id = m.customer_id
      where m.id = ${p.A.memberId}`;
    const aPackageIds = (await owner`select id::text as id from app.workout_packages where member_id = ${p.A.memberId}`).map((r) => r['id'] as string);
    expect(aPackageIds.length).toBeGreaterThan(0);
    for (const path of [`/members/${p.A.memberId}`, `/members/${p.A.memberId}/packages`, `/members/${p.A.memberId}/credits`]) {
      const res = await http('GET', path, p.B, 'member');
      expect([403, 404], `${path}: ${JSON.stringify(res.body)}`).toContain(res.status);
      const text = JSON.stringify(res.body);
      expect(text).not.toContain(a!['n'] as string);
      expect(text).not.toContain(a!['phone'] as string);
      for (const id of aPackageIds) expect(text).not.toContain(id);
      expect(res.body['data']).toBeUndefined();
    }
  });

  it("each partner reads the other's id beside the other's name; staff keep the stored pair", async () => {
    const p = await pair();
    const id = await staffBook(p, friSlot());
    const asA = ok(await http('GET', `/appointments/${id}`, p.A, 'member'), 200);
    const asB = ok(await http('GET', `/appointments/${id}`, p.B, 'member'), 200);
    expect(asA).toMatchObject({ partner_member_id: p.B.memberId, partner_display_name: p.nameB });
    expect(asB).toMatchObject({ partner_member_id: p.A.memberId, partner_display_name: p.nameA });
    const listA = (await http('GET', '/appointments?limit=50', p.A, 'member')).body['data'] as Json[];
    const listB = (await http('GET', '/appointments?limit=50', p.B, 'member')).body['data'] as Json[];
    expect(listA.find((a) => a['id'] === id)).toMatchObject({ partner_member_id: p.B.memberId, partner_display_name: p.nameB });
    expect(listB.find((a) => a['id'] === id)).toMatchObject({ partner_member_id: p.A.memberId, partner_display_name: p.nameA });
    for (const [actor, role] of [[w.manager, 'manager'], [w.trainerA, 'trainer']] as const) {
      const staff = ok(await http('GET', `/appointments/${id}`, actor, role), 200);
      expect(staff).toMatchObject({ member: { id: p.A.memberId }, partner_member_id: p.B.memberId, partner_display_name: p.nameB });
    }
    // the id a member reads is the one the member card gives (D225)
    const card = ok(await http('GET', `/members/${p.B.memberId}`, p.B, 'member'), 200);
    expect(card['partner']).toEqual({ member_id: asB['partner_member_id'], display_name: asB['partner_display_name'] });
  });
});
