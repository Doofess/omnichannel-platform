import { randomBytes, randomUUID } from 'node:crypto';
import { Temporal } from 'temporal-polyfill';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner, roleUrl } from '../../../tests/integration/db/support/db.js';
import {
  bookTrainerSession,
  randomPhone,
  seedCouplesPackage,
  seedBranchIn,
  seedMember,
  seedMemberActor,
  seedPackage,
  seedProvider,
  seedStaff,
  type Actor,
} from '../../../tests/integration/db/support/fixtures.js';
import { createDb, withActor } from '../src/db/client.js';
import { encryptToken, fingerprintToken } from '../src/notify/token-crypto.js';
import type { PushMessage, PushTicket, PushTransport } from '../src/notify/expo.js';
import { lockMemberPair } from '../src/members/packages.js';
import { dispatchPush } from '../src/worker/push.js';
import { processOutbox } from '../src/worker/outbox.js';
import { emitDueReminders } from '../src/worker/reminders.js';
import { addWindow, assignTrainer, at, seedBookingWorld, TUE, type BookingWorld, type MemberPerson } from './support/booking.js';
import { linkDirect } from './support/couples.js';
import { testApp, tokenFor } from './support/harness.js';
import { priceIdOf } from './support/prices.js';

// D500: each branch keeps a member pool and a staff pool of phone numbers. Moving a client's number to staff hides and
// freezes the card; the number coming back restores it. Over HTTP, against the real database. Pinned clock: Sunday
// 2027-01-03 08:00 local.

const { app, db } = testApp({ now: () => new Date('2027-01-03T06:00:00Z') });
const wdb = createDb(roleUrl('app_worker_authenticator', 'local-only-worker'), { max: 4 });
let w: BookingWorld;
let tueWindow = '';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };

beforeAll(async () => {
  w = await seedBookingWorld();
  tueWindow = await addWindow(w.b, w.perA1, w.trainerA.staffId, at(TUE, '12:00'), at(TUE, '23:00'));
  await owner`update app.outbox_events set state = 'processed', processed_at = now() where branch_id = ${w.b.branchId}::uuid`;
}, 120_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
  await wdb.$client.end({ timeout: 1 });
});

async function send(
  method: 'GET' | 'POST' | 'PUT',
  actor: Actor,
  role: string,
  path: string,
  body?: Record<string, unknown>,
  branchId = w.b.branchId,
): Promise<Res> {
  const headers: Record<string, string> = { authorization: `Bearer ${await tokenFor(actor)}`, 'x-acting-role': role };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET') headers['idempotency-key'] = randomUUID();
  const res = await app.request(`/api/v1/branches/${branchId}/${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as Json };
}
const asManager = (method: 'GET' | 'POST' | 'PUT', path: string, body?: Record<string, unknown>) =>
  send(method, w.manager, 'manager', path, body);
const createStaff = (phone: string, extra: Record<string, unknown> = {}) =>
  asManager('POST', 'staff', { phone_e164: phone, roles: ['trainer'], ...extra });
const setAccess = (staffId: string, access: 'on' | 'off', version: number, extra: Record<string, unknown> = {}) =>
  asManager('PUT', `staff/${staffId}/access`, { access, expected_version: version, ...extra });
const registerClient = (phone: string) =>
  send('POST', w.receptionist, 'receptionist', 'members', {
    display_name: 'Returning Client',
    client_number: String(50000 + Math.floor(Math.random() * 40_000)),
    phone_e164: phone,
  });

type Card = { hidden_at: string | null; hidden_staff_id: string | null; active: boolean; membership_expires_on: string | null };
async function card(memberId: string): Promise<Card> {
  const [row] = await owner`
    select hidden_at::text as hidden_at, hidden_staff_id::text as hidden_staff_id, active, membership_expires_on::text as membership_expires_on
    from app.member_records where id = ${memberId}`;
  return row as unknown as Card;
}
const count = async (query: PromiseLike<readonly Record<string, unknown>[]>): Promise<number> => Number((await query)[0]!['n']);
const staffRows = (phone: string) =>
  count(owner`select count(*)::int as n from app.staff_members where organization_id = ${w.b.orgId} and phone_e164 = ${phone}`);

/** A live client of the branch with a three-workout package, optionally with a membership end date. */
async function client(opts: { phone?: string; expiresOn?: string; packageExpiresOn?: string } = {}) {
  const phone = opts.phone ?? randomPhone();
  const { memberId, customerId } = await seedMember(w.b, { phone });
  await owner`update app.member_records set membership_expires_on = ${opts.expiresOn ?? null}::date where id = ${memberId}`;
  const pkg = await seedPackage(w.b, memberId, { count: 3, ...(opts.packageExpiresOn ? { expiresOn: opts.packageExpiresOn } : {}) });
  return { phone, memberId, customerId, pkg };
}

describe('a number moves between the pools (D500)', () => {
  it('staff create with a live client\'s phone answers CLIENT_MOVE_CONFIRMATION_REQUIRED with the client and writes nothing', async () => {
    const c = await client({ expiresOn: '2027-06-30' });
    const res = await createStaff(c.phone);
    expect(res.status, JSON.stringify(res.body)).toBe(409);
    expect(res.body['code']).toBe('CLIENT_MOVE_CONFIRMATION_REQUIRED');
    expect(res.body['client']).toEqual({ member_id: c.memberId, name: `member-${c.customerId}`, workouts_left: 3 });
    expect(await staffRows(c.phone)).toBe(0);
    expect(await card(c.memberId)).toMatchObject({ hidden_at: null, active: true, membership_expires_on: '2027-06-30' });
  });

  it('with move_client the staff member is created and the client card is hidden, inactive and missing from member search', async () => {
    const c = await client({ expiresOn: '2027-06-30' });
    const res = await createStaff(c.phone, { move_client: true });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const staffId = res.body['data']['staff_id'] as string;
    const hidden = await card(c.memberId);
    expect(hidden).toMatchObject({ hidden_staff_id: staffId, active: false, membership_expires_on: '2027-06-30' });
    expect(hidden.hidden_at).not.toBeNull();
    expect(await count(owner`select count(*)::int as n from app.audit_log where subject_id = ${c.memberId} and action = 'member.hidden_for_staff'`)).toBe(1);

    const found = await asManager('GET', `members?phone_e164=${encodeURIComponent(c.phone)}`);
    expect(found.status, JSON.stringify(found.body)).toBe(200);
    expect(found.body['data']).toEqual([]);
    const typed = await asManager('GET', `members?search=${encodeURIComponent(c.phone)}`);
    expect(typed.body['data']).toEqual([]);
  });

  it('the confirmation counts workouts only: a counselling package is not one', async () => {
    const c = await client();
    await seedPackage(w.b, c.memberId, { count: 2, kind: 'counselling' });
    const res = await createStaff(c.phone);
    expect(res.status, JSON.stringify(res.body)).toBe(409);
    expect(res.body['client']).toMatchObject({ member_id: c.memberId, workouts_left: 3 });
  });

  it('access on for a staff member whose phone is a live client again needs move_client, then hides the card', async () => {
    const phone = randomPhone();
    const created = await createStaff(phone);
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const staffId = created.body['data']['staff_id'] as string;
    const off = await setAccess(staffId, 'off', created.body['data']['version']);
    expect(off.status, JSON.stringify(off.body)).toBe(200);
    const c = await client({ phone });

    const refused = await setAccess(staffId, 'on', off.body['data']['version']);
    expect(refused.status, JSON.stringify(refused.body)).toBe(409);
    expect(refused.body['code']).toBe('CLIENT_MOVE_CONFIRMATION_REQUIRED');
    expect(refused.body['client']).toMatchObject({ member_id: c.memberId, workouts_left: 3 });
    expect(await count(owner`select count(*)::int as n from app.staff_branch_access_off where staff_id = ${staffId}`)).toBe(1);
    expect((await card(c.memberId)).hidden_at).toBeNull();

    const moved = await setAccess(staffId, 'on', off.body['data']['version'], { move_client: true });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(moved.body['data']['access']).toBe('on');
    expect(await card(c.memberId)).toMatchObject({ hidden_staff_id: staffId, active: false });
  });

  it('adding the first live role again needs move_client too, then hides the client card', async () => {
    const phone = randomPhone();
    const created = await createStaff(phone);
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const staffId = created.body['data']['staff_id'] as string;
    const removed = await asManager('POST', `staff/${staffId}/roles`, {
      add: [], remove: ['trainer'], reason: 'left', expected_version: created.body['data']['version'],
    });
    expect(removed.status, JSON.stringify(removed.body)).toBe(200);
    const back = await registerClient(phone);
    expect(back.status, JSON.stringify(back.body)).toBe(201);
    const memberId = back.body['data']['id'] as string;

    const body = { add: ['trainer'], remove: [], reason: 'returns', expected_version: removed.body['data']['version'] };
    const refused = await asManager('POST', `staff/${staffId}/roles`, body);
    expect(refused.status, JSON.stringify(refused.body)).toBe(409);
    expect(refused.body['code']).toBe('CLIENT_MOVE_CONFIRMATION_REQUIRED');
    expect(refused.body['client']).toMatchObject({ member_id: memberId, workouts_left: 0 });
    expect((await card(memberId)).hidden_at).toBeNull();

    const moved = await asManager('POST', `staff/${staffId}/roles`, { ...body, move_client: true });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(await card(memberId)).toMatchObject({ hidden_staff_id: staffId, active: false });
  });

  it('registering a staff member\'s phone while access is on answers PHONE_IS_STAFF; after access off it restores the hidden card with restored true and shifted expiry', async () => {
    // the package ends in five days (the day in Israel, as the database counts it)
    const c = await client({ packageExpiresOn: Temporal.Now.plainDateISO('Asia/Jerusalem').add({ days: 5 }).toString() });
    const moved = await createStaff(c.phone, { move_client: true });
    expect(moved.status, JSON.stringify(moved.body)).toBe(201);
    const staffId = moved.body['data']['staff_id'] as string;
    // the pause began ten days ago, so the package ends ten days later than it did
    await owner`update app.member_records set hidden_at = now() - interval '10 days' where id = ${c.memberId}`;
    const [before] = await owner`select expires_on::text as d from app.workout_packages where id = ${c.pkg}`;

    const refused = await registerClient(c.phone);
    expect(refused.status, JSON.stringify(refused.body)).toBe(409);
    expect(refused.body['code']).toBe('PHONE_IS_STAFF');
    expect((await card(c.memberId)).hidden_at).not.toBeNull();

    const off = await setAccess(staffId, 'off', moved.body['data']['version']);
    expect(off.status, JSON.stringify(off.body)).toBe(200);
    const back = await registerClient(c.phone);
    expect(back.status, JSON.stringify(back.body)).toBe(200);
    expect(back.body['data']).toMatchObject({ id: c.memberId, restored: true, active: false });
    expect(await card(c.memberId)).toMatchObject({ hidden_at: null, hidden_staff_id: null, active: false });
    const [after] = await owner`select expires_on::text as d from app.workout_packages where id = ${c.pkg}`;
    expect(after!['d']).toBe(Temporal.PlainDate.from(before!['d'] as string).add({ days: 10 }).toString());
    expect(await count(owner`select count(*)::int as n from app.audit_log where subject_id = ${c.memberId} and action = 'member.restored'`)).toBe(1);
  });

  it('a brand-new number registers with 201 and restored false', async () => {
    const res = await registerClient(randomPhone());
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body['data']['restored']).toBe(false);
  });

  it('a hidden client\'s own request answers MEMBER_NOW_STAFF', async () => {
    const m = await seedMemberActor(w.b);
    const [acct] = await owner`select verified_phone_e164 as p from app.app_accounts where id = ${m.accountId}`;
    const before = await send('GET', m, 'member', 'me/notifications');
    expect(before.status, JSON.stringify(before.body)).toBe(200);
    const moved = await createStaff(acct!['p'] as string, { move_client: true });
    expect(moved.status, JSON.stringify(moved.body)).toBe(201);
    const after = await send('GET', m, 'member', 'me/notifications');
    expect(after.status, JSON.stringify(after.body)).toBe(403);
    expect(after.body['code']).toBe('MEMBER_NOW_STAFF');
  });

  describe('a hidden card\'s kept appointment and its reads', () => {
    let hour = 12;
    async function booked(hide: boolean) {
      const m = (await seedMemberActor(w.b)) as MemberPerson;
      await assignTrainer(w.b, m.memberId, w.trainerA.staffId);
      const pkg = await seedPackage(w.b, m.memberId, { count: 3 });
      const id = await bookTrainerSession(owner, w.b, {
        packageId: pkg, memberId: m.memberId, staffId: w.trainerA.staffId, profileId: w.profA, typeId: w.typeT,
        periodId: w.perA1, startsAt: at(TUE, `${hour++}:00`), minutes: 60, accountId: w.trainerA.accountId, windowId: tueWindow,
      });
      if (hide) {
        const [acct] = await owner`select verified_phone_e164 as p from app.app_accounts where id = ${m.accountId}`;
        const moved = await createStaff(acct!['p'] as string, { move_client: true });
        expect(moved.status, JSON.stringify(moved.body)).toBe(201);
      }
      return { m, pkg, id };
    }
    const cancel = async (id: string) => {
      const [a] = await owner`select version::int as v from app.appointments where id = ${id}`;
      return asManager('POST', `appointments/${id}/cancel`, { expected_version: a!['v'], confirmed: true, reason: 'moved to staff', return_credit: true });
    };
    const drain = () =>
      processOutbox(wdb, async () => Temporal.Instant.from('2027-01-03T06:00:30Z'), randomUUID(), 50, { branchId: w.b.branchId });
    const noticesOf = (memberId: string) =>
      count(owner`select count(*)::int as n from app.notification_inbox where recipient_member_id = ${memberId}`);

    it('can be cancelled by staff, the workout returns to its package and no member notice is queued', async () => {
      const hidden = await booked(true);
      const control = await booked(false);

      // the trainer's manual WhatsApp reminder must not open a chat with the number that now belongs to staff
      const reminder = (id: string) => send('GET', w.trainerA, 'trainer', `appointments/${id}/prepared-whatsapp-reminder`);
      expect((await reminder(control.id)).status).toBe(200);
      const refused = await reminder(hidden.id);
      expect([refused.status, refused.body['code']]).toEqual([422, 'CONTACT_UNAVAILABLE']);

      for (const x of [hidden, control]) {
        const res = await cancel(x.id);
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        expect(await count(owner`select used::int as n from app.workout_packages where id = ${x.pkg}`)).toBe(0);
      }
      const ran = await drain();
      expect(ran).toMatchObject({ failed: 0 });
      expect(await noticesOf(control.m.memberId)).toBeGreaterThan(0);
      expect(await noticesOf(hidden.m.memberId)).toBe(0);
    });

    describe('and its no-charge request', () => {
      const lateCancel = async (id: string) => {
        const [a] = await owner`select version::int as v from app.appointments where id = ${id}`;
        return send('POST', w.trainerA, 'trainer', `appointments/${id}/cancel`, {
          expected_version: a!['v'], confirmed: true, reason: 'the member is ill', return_credit: false,
          no_charge_request: { reason: 'the member is ill' },
        });
      };
      const requestOf = async (appointmentId: string) =>
        (await owner`select id::text as id, version::int as version from app.credit_requests where appointment_id = ${appointmentId}`)[0]!;
      const usedOf = (pkg: string) => count(owner`select used::int as n from app.workout_packages where id = ${pkg}`);

      it('a manager approving a trainer\'s no-charge request returns the workout to the frozen package, with no member notice', async () => {
        const hidden = await booked(true);
        expect((await lateCancel(hidden.id)).status).toBe(200);
        expect(await usedOf(hidden.pkg)).toBe(1);
        const req = await requestOf(hidden.id);

        const res = await asManager('POST', `credit-requests/${req['id']}/approve`, { expected_version: req['version'] });
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        expect(await usedOf(hidden.pkg)).toBe(0);
        expect(
          await count(owner`select count(*)::int as n from app.credit_ledger where appointment_id = ${hidden.id} and entry_kind = 'return' and member_id = ${hidden.m.memberId}`),
        ).toBe(1);
        expect(await drain()).toMatchObject({ failed: 0 });
        expect(await noticesOf(hidden.m.memberId)).toBe(0);
      });

      it('rejecting it still works for a hidden card', async () => {
        const hidden = await booked(true);
        expect((await lateCancel(hidden.id)).status).toBe(200);
        const req = await requestOf(hidden.id);
        const res = await asManager('POST', `credit-requests/${req['id']}/reject`, { expected_version: req['version'] });
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        expect(await usedOf(hidden.pkg)).toBe(1);
      });

      it('the trainer withdraws their own request for a hidden card\'s cancelled session', async () => {
        const hidden = await booked(true);
        expect((await lateCancel(hidden.id)).status).toBe(200);
        const req = await requestOf(hidden.id);
        const res = await send('POST', w.trainerA, 'trainer', `credit-requests/${req['id']}/withdraw`, { expected_version: req['version'] });
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        expect(await count(owner`select count(*)::int as n from app.credit_requests where id = ${req['id'] as string}::uuid and state = 'withdrawn'`)).toBe(1);
        expect(await usedOf(hidden.pkg)).toBe(1);
      });

      it('a free-workout request approved after the card was hidden is refused: no new credit to a frozen card', async () => {
        const c = await client();
        const asked = await send('POST', w.receptionist, 'receptionist', `members/${c.memberId}/free-workout-requests`, {
          kind: 'personal', reason: 'make-good',
        });
        expect(asked.status, JSON.stringify(asked.body)).toBe(201);
        expect((await createStaff(c.phone, { move_client: true })).status).toBe(201);
        const res = await asManager('POST', `credit-requests/${asked.body['data']['id']}/approve`, { expected_version: 1 });
        expect([res.status, res.body['code']]).toEqual([404, 'NOT_FOUND']);
        expect(await count(owner`select count(*)::int as n from app.workout_packages where member_id = ${c.memberId}`)).toBe(1);
      });
    });

    describe('and the staff side of it', () => {
      let bHour = 13;
      let workerNow = Temporal.Instant.from('2027-01-03T06:00:30Z');
      const run = () => processOutbox(wdb, async () => workerNow, randomUUID(), 50, { branchId: w.b.branchId });
      const emit = () => emitDueReminders(wdb, async () => workerNow, randomUUID(), 50, { branchId: w.b.branchId });
      const inbox = (appointmentId: string, key: string) =>
        owner`select recipient_member_id::text as member, recipient_staff_id::text as staff, template_args
              from app.notification_inbox where target_id = ${appointmentId} and template_key = ${key}`;

      /** A manager books through the API; then the member's phone moves to staff and the worker plans the booking's jobs. */
      async function bookedByApi(startsAt: string) {
        const m = (await seedMemberActor(w.b)) as MemberPerson;
        await assignTrainer(w.b, m.memberId, w.trainerA.staffId);
        await seedPackage(w.b, m.memberId, { count: 3 });
        const res = await asManager('POST', 'appointments', {
          member_id: m.memberId, provider_staff_id: w.trainerA.staffId, appointment_type_id: w.typeT, starts_at: startsAt,
        });
        expect(res.status, JSON.stringify(res.body)).toBe(201);
        const [acct] = await owner`select verified_phone_e164 as p from app.app_accounts where id = ${m.accountId}`;
        const moved = await createStaff(acct!['p'] as string, { move_client: true });
        expect(moved.status, JSON.stringify(moved.body)).toBe(201);
        workerNow = Temporal.Instant.from('2027-01-03T06:00:30Z');
        expect(await run()).toMatchObject({ failed: 0 });
        return { m, id: res.body['data']['id'] as string };
      }

      it('the provider still gets the 24 h reminder of a kept session; the hidden member gets none', async () => {
        const start = at(TUE, `${hour++}:00`);
        const { m, id } = await bookedByApi(start);
        workerNow = Temporal.Instant.from(start).subtract({ hours: 24 }).add({ seconds: 30 });
        expect(await emit()).toMatchObject({ failed: 0 });
        expect(await run()).toMatchObject({ failed: 0 });
        const rows = await inbox(id, 'reminder_24h');
        expect(rows.map((r) => [r['member'], r['staff']])).toEqual([[null, w.trainerA.staffId]]);
        expect(rows[0]!['template_args']['counterpart_name']).toBeDefined();
        expect(await noticesOf(m.memberId)).toBe(0);
      });

      it('a 24 h reminder queued before the card was hidden: no inbox row or push for the hidden member, the provider still gets both', async () => {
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
        const device = async (accountId: string): Promise<string> => {
          const token = `ExponentPushToken[${randomUUID().replaceAll('-', '')}]`;
          await owner`
            insert into app.device_push_tokens
              (id, account_id, installation_id, platform, transport, token_ciphertext, token_fingerprint, permission_state, state)
            values (${randomUUID()}, ${accountId}, ${randomUUID()}, 'android', 'expo', ${encryptToken(KEY, token)},
                    ${fingerprintToken(KEY, token)}, 'granted', 'active')`;
          return token;
        };

        const start = at(TUE, `${hour++}:00`);
        const m = (await seedMemberActor(w.b)) as MemberPerson;
        await assignTrainer(w.b, m.memberId, w.trainerA.staffId);
        await seedPackage(w.b, m.memberId, { count: 3 });
        const res = await asManager('POST', 'appointments', {
          member_id: m.memberId, provider_staff_id: w.trainerA.staffId, appointment_type_id: w.typeT, starts_at: start,
        });
        expect(res.status, JSON.stringify(res.body)).toBe(201);
        const id = res.body['data']['id'] as string;
        // the booking's jobs are planned while the card is still live: the member's reminder is queued
        workerNow = Temporal.Instant.from('2027-01-03T06:00:30Z');
        expect(await run()).toMatchObject({ failed: 0 });
        const [acct] = await owner`select verified_phone_e164 as p from app.app_accounts where id = ${m.accountId}`;
        const moved = await createStaff(acct!['p'] as string, { move_client: true });
        expect(moved.status, JSON.stringify(moved.body)).toBe(201);
        const [memberToken, providerToken] = [await device(m.accountId), await device(w.trainerA.accountId)];

        workerNow = Temporal.Instant.from(start).subtract({ hours: 24 }).add({ seconds: 30 });
        expect(await emit()).toMatchObject({ failed: 0 });
        expect(await run()).toMatchObject({ failed: 0 });
        const rows = await inbox(id, 'reminder_24h');
        expect(rows.map((r) => [r['member'], r['staff']])).toEqual([[null, w.trainerA.staffId]]);

        // the inbox rows carry the database's real clock; the push expiry reads the worker's
        await owner`update app.notification_inbox set created_at = ${workerNow.toString()}::timestamptz where branch_id = ${w.b.branchId}::uuid`;
        const transport = new FakeTransport();
        expect(await dispatchPush(wdb, transport, async () => workerNow, randomUUID(), KEY, { branchId: w.b.branchId })).toMatchObject({ failed: 0 });
        expect(transport.sent.filter((s) => s.to === memberToken)).toEqual([]);
        expect(transport.sent.some((s) => s.to === providerToken)).toBe(true);
      });

      it('a hand-off of a kept session still tells both trainers', async () => {
        await addWindow(w.b, w.perB1, w.trainerB.staffId, at(TUE, '13:00'), at(TUE, '19:00'));
        const { id } = await bookedByApi(at(TUE, `${hour++}:00`));
        const moved = await asManager('POST', `appointments/${id}/move`, {
          starts_at: at(TUE, `${bHour++}:00`), expected_version: 1, confirmed: true, reason: 'cover', provider_staff_id: w.trainerB.staffId,
        });
        expect(moved.status, JSON.stringify(moved.body)).toBe(200);
        expect(await run()).toMatchObject({ failed: 0 });
        expect((await inbox(id, 'appointment_handed_over_from_you')).map((r) => r['staff'])).toEqual([w.trainerA.staffId]);
        expect((await inbox(id, 'appointment_handed_over_to_you')).map((r) => r['staff'])).toEqual([w.trainerB.staffId]);
      });
    });

    it('a new booking for a hidden member is refused as MEMBER_INACTIVE, because a hidden card is always inactive', async () => {
      const c = await client();
      await assignTrainer(w.b, c.memberId, w.trainerA.staffId);
      expect((await createStaff(c.phone, { move_client: true })).status).toBe(201);
      const res = await asManager('POST', 'appointments', {
        member_id: c.memberId,
        provider_staff_id: w.trainerA.staffId,
        appointment_type_id: w.typeT,
        starts_at: at(TUE, '18:00'),
      });
      expect(res.status, JSON.stringify(res.body)).toBe(422);
      expect(res.body['code']).toBe('MEMBER_INACTIVE');
    });

    it('GET member, GET packages and the activity POST for a hidden card answer NOT_FOUND; the photo list leaves it out', async () => {
      const hidden = await booked(true);
      const id = hidden.m.memberId;
      const one = await asManager('GET', `members/${id}`);
      expect([one.status, one.body['code']]).toEqual([404, 'NOT_FOUND']);
      const packages = await asManager('GET', `members/${id}/packages`);
      expect([packages.status, packages.body['code']]).toEqual([404, 'NOT_FOUND']);
      const status = await asManager('POST', `members/${id}/activity`, { active: true, reason: 'x', expected_version: 1 });
      expect([status.status, status.body['code']]).toEqual([404, 'NOT_FOUND']);
      const photos = await asManager('GET', `members/photos?ids=${id}`);
      expect(photos.status, JSON.stringify(photos.body)).toBe(200);
      expect(photos.body['data']).toEqual([]);
    });

    // A hidden card without a booking, so the shared Tuesday hours are not used up.
    async function hiddenClient() {
      const c = await client();
      const moved = await createStaff(c.phone, { move_client: true });
      expect(moved.status, JSON.stringify(moved.body)).toBe(201);
      return c.memberId;
    }

    it('staff GET providers with a hidden card as member_id answers NOT_FOUND', async () => {
      const providers = await asManager('GET', `providers?member_id=${await hiddenClient()}`);
      expect([providers.status, providers.body['code']]).toEqual([404, 'NOT_FOUND']);
    });

    it('staff GET availability with a hidden card as member_id answers NOT_FOUND', async () => {
      const id = await hiddenClient();
      const qs = new URLSearchParams({
        provider_staff_id: w.trainerA.staffId,
        appointment_type_id: w.typeT,
        member_id: id,
        from: '2027-01-06T00:00:00Z',
        to: '2027-01-09T00:00:00Z',
      });
      const availability = await asManager('GET', `availability?${qs.toString()}`);
      expect([availability.status, availability.body['code']]).toEqual([404, 'NOT_FOUND']);
    });

    it('the assignment lists, the session revoke and the trainer colour answer NOT_FOUND for a hidden card and work for a visible one', async () => {
      const hidden = await booked(true);
      const control = await booked(false);
      const calls = (id: string) => ({
        trainers: () => asManager('GET', `members/${id}/trainer-assignments`),
        consultants: () => send('GET', w.consultant, 'consultant', `members/${id}/consultant-assignments`),
        revoke: () => asManager('POST', `members/${id}/sessions/revoke`, { reason: 'lost phone' }),
        colour: async () => {
          const res = await app.request(`/api/v1/branches/${w.b.branchId}/members/${id}/my-colour`, {
            method: 'PUT',
            headers: { authorization: `Bearer ${await tokenFor(w.trainerA)}`, 'x-acting-role': 'trainer', 'content-type': 'application/json', 'idempotency-key': randomUUID() },
            body: JSON.stringify({ colour_key: 'blue' }),
          });
          const text = await res.text();
          return { status: res.status, body: (text === '' ? {} : JSON.parse(text)) as Json };
        },
      });
      const asked = async (id: string) => {
        const c = calls(id);
        return {
          trainers: (await c.trainers()).status,
          consultants: (await c.consultants()).status,
          revoke: (await c.revoke()).status,
        };
      };
      expect(await asked(control.m.memberId)).toEqual({ trainers: 200, consultants: 200, revoke: 200 });
      expect(await asked(hidden.m.memberId)).toEqual({ trainers: 404, consultants: 404, revoke: 404 });
      expect((await calls(control.m.memberId).colour()).status).toBe(204);
      const hiddenColour = await calls(hidden.m.memberId).colour();
      expect([hiddenColour.status, hiddenColour.body['code']]).toEqual([404, 'NOT_FOUND']);
      expect(await count(owner`select count(*)::int as n from app.user_member_colours where member_id = ${hidden.m.memberId}`)).toBe(0);
      expect(await count(owner`select count(*)::int as n from app.user_member_colours where member_id = ${control.m.memberId}`)).toBe(1);
    });
  });

  /** D501: the API no longer moves a linked client, so the backstop tests hide the linked card as the owner (the guard
   * refuses only app_api) for a staff row that owns the phone, then give that staff member their grant through the API,
   * which finds no live client and answers 200 for the existing staff row. */
  async function hideLinkedForStaff(memberId: string, phone: string): Promise<{ staffId: string; status: number; body: Json }> {
    const staffId = await seedStaff(w.b.orgId, phone);
    await owner`update app.member_records set hidden_at = now(), hidden_staff_id = ${staffId}, active = false, activity_changed_at = now()
                where id = ${memberId}`;
    const res = await createStaff(phone);
    return { staffId, status: res.status, body: res.body };
  }

  describe('a couple whose partner card is hidden', () => {
    /** A live couple of two members with trainer A; the second member's phone then moves to staff. */
    async function hiddenPartner() {
      const a = (await seedMemberActor(w.b)) as MemberPerson;
      const b = (await seedMemberActor(w.b)) as MemberPerson;
      for (const m of [a, b]) await assignTrainer(w.b, m.memberId, w.trainerA.staffId);
      const { coupleId, couple } = await linkDirect(app, w.b.branchId, { actor: w.manager, role: 'manager' }, a, b);
      const [acct] = await owner`select verified_phone_e164 as p from app.app_accounts where id = ${b.accountId}`;
      const moved = await hideLinkedForStaff(b.memberId, acct!['p'] as string);
      expect(moved.status, JSON.stringify(moved.body)).toBe(200);
      return { a, b, coupleId, couple };
    }
    const versionOf = async (memberId: string) =>
      ((await asManager('GET', `members/${memberId}`)).body['data']['version'] as number);
    const trainerOf = async (memberId: string) =>
      (await owner`select trainer_staff_id::text as t from app.trainer_assignments where member_id = ${memberId} and valid_until is null`)[0]!['t'];

    it('the visible partner card does not name the hidden partner', async () => {
      const { a } = await hiddenPartner();
      const res = await asManager('GET', `members/${a.memberId}`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body['data']['partner']).toBeNull();
    });

    it('the trainer of the visible partner can be reassigned; the couple keeps one trainer', async () => {
      const { a, b } = await hiddenPartner();
      const res = await send('POST', w.consultant, 'consultant', `members/${a.memberId}/trainer-assignments`, {
        trainer_staff_id: w.trainerB.staffId, expected_member_version: await versionOf(a.memberId), reason: 'evenings',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(await trainerOf(a.memberId)).toBe(w.trainerB.staffId);
      expect(await trainerOf(b.memberId)).toBe(w.trainerB.staffId);
    });

    it('the couple can be unlinked', async () => {
      const { a, b, coupleId, couple } = await hiddenPartner();
      const res = await asManager('POST', `couples/${coupleId}/unlink`, { reason: 'one is staff now', expected_version: couple['version'] });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(await count(owner`select count(*)::int as n from app.couples where id = ${coupleId} and unlinked_at is not null`)).toBe(1);
      expect(await count(owner`select count(*)::int as n from app.member_records where id in (${a.memberId}, ${b.memberId}) and couple_id is not null`)).toBe(0);
      // the answer lists the visible card only, never the hidden partner's
      expect((res.body['data']['members'] as { id: string }[]).map((m) => m.id)).toEqual([a.memberId]);
      expect(JSON.stringify(res.body['data']['members'])).not.toContain(b.memberId);
      // a repeat of the unlink answers the same way
      const again = await asManager('POST', `couples/${coupleId}/unlink`, { reason: 'again', expected_version: couple['version'] });
      expect(again.status, JSON.stringify(again.body)).toBe(200);
      expect((again.body['data']['members'] as { id: string }[]).map((m) => m.id)).toEqual([a.memberId]);
    });

    it('a couple whose two cards are both hidden cannot be unlinked: NOT_FOUND', async () => {
      const { a, coupleId, couple } = await hiddenPartner();
      const [acct] = await owner`select verified_phone_e164 as p from app.app_accounts where id = ${a.accountId}`;
      expect((await hideLinkedForStaff(a.memberId, acct!['p'] as string)).status).toBe(200);
      const res = await asManager('POST', `couples/${coupleId}/unlink`, { reason: 'both are staff', expected_version: couple['version'] });
      expect([res.status, res.body['code']]).toEqual([404, 'NOT_FOUND']);
      expect(await count(owner`select count(*)::int as n from app.couples where id = ${coupleId} and unlinked_at is null`)).toBe(1);
    });

    it('a staff read of the couple is NOT_FOUND with both cards hidden, and 200 with one hidden', async () => {
      const { a, coupleId } = await hiddenPartner();
      const one = await asManager('GET', `couples/${coupleId}`);
      expect(one.status, JSON.stringify(one.body)).toBe(200);
      const [acct] = await owner`select verified_phone_e164 as p from app.app_accounts where id = ${a.accountId}`;
      expect((await hideLinkedForStaff(a.memberId, acct!['p'] as string)).status).toBe(200);
      const both = await asManager('GET', `couples/${coupleId}`);
      expect([both.status, both.body['code']]).toEqual([404, 'NOT_FOUND']);
    });

    it('with_workouts leaves a hidden partner out of the count of a couples package', async () => {
      const x = (await seedMemberActor(w.b)) as MemberPerson;
      const y = (await seedMemberActor(w.b)) as MemberPerson;
      for (const m of [x, y]) await assignTrainer(w.b, m.memberId, w.trainerA.staffId);
      await linkDirect(app, w.b.branchId, { actor: w.manager, role: 'manager' }, x, y);
      await seedCouplesPackage(w.b, x.memberId, y.memberId, { count: 3 });
      const [xRow] = await owner`select phone_e164 as p from app.member_records where id = ${x.memberId}`;
      const control = await asManager('GET', `members?phone_e164=${encodeURIComponent(xRow!['p'] as string)}&with_workouts=true`);
      expect((control.body['data'] as { id: string }[]).map((m) => m.id)).toEqual([x.memberId]);

      const { a, b } = await hiddenPartner();
      // the pair was hidden after linking; give both a couples package now (the owner writes past the hidden card)
      await seedCouplesPackage(w.b, a.memberId, b.memberId, { count: 3 });
      const [row] = await owner`select phone_e164 as p from app.member_records where id = ${a.memberId}`;
      const listed = await asManager('GET', `members?phone_e164=${encodeURIComponent(row!['p'] as string)}&with_workouts=true`);
      expect(listed.status, JSON.stringify(listed.body)).toBe(200);
      expect(listed.body['data']).toEqual([]);
    });

    it('a restored card\'s couples purchase moves as a whole, so extending the partner\'s expiry works', async () => {
      const a = (await seedMemberActor(w.b)) as MemberPerson;
      const b = (await seedMemberActor(w.b)) as MemberPerson;
      for (const m of [a, b]) await assignTrainer(w.b, m.memberId, w.trainerA.staffId);
      await linkDirect(app, w.b.branchId, { actor: w.manager, role: 'manager' }, a, b);
      const today = Temporal.Now.plainDateISO('Asia/Jerusalem');
      const ids = await seedCouplesPackage(w.b, a.memberId, b.memberId, { count: 3, expiresOn: today.add({ days: 5 }).toString() });
      const [acct] = await owner`select verified_phone_e164 as p from app.app_accounts where id = ${b.accountId}`;
      const phone = acct!['p'] as string;
      const moved = await hideLinkedForStaff(b.memberId, phone);
      expect(moved.status, JSON.stringify(moved.body)).toBe(200);
      await owner`update app.member_records set hidden_at = now() - interval '10 days' where id = ${b.memberId}`;
      expect((await setAccess(moved.body['data']['staff_id'], 'off', moved.body['data']['version'])).status).toBe(200);
      expect((await registerClient(phone)).status).toBe(200);

      const dates = await owner`select expires_on::text as d from app.workout_packages where id in (${ids[a.memberId]!}, ${ids[b.memberId]!})`;
      expect(dates.map((r) => r['d'])).toEqual([today.add({ days: 15 }).toString(), today.add({ days: 15 }).toString()]);
      const [pkg] = await owner`select version::int as v from app.workout_packages where id = ${ids[a.memberId]!}`;
      const res = await asManager('POST', `members/${a.memberId}/packages/${ids[a.memberId]}/extend-expiry`, {
        expires_on: today.add({ days: 60 }).toString(), expected_version: pkg!['v'], reason: 'goodwill',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
    });

    it('lockMemberPair is strict unless the caller allows a hidden partner', async () => {
      const { a, b } = await hiddenPartner();
      const ctx = { accountId: w.manager.accountId, sessionId: w.manager.sessionId, role: 'manager' as const, orgId: w.b.orgId, branchId: w.b.branchId };
      await expect(withActor(db, ctx, (tx) => lockMemberPair(tx, [a.memberId, b.memberId]))).rejects.toMatchObject({ code: 'NOT_FOUND' });
      await expect(withActor(db, ctx, (tx) => lockMemberPair(tx, [a.memberId, b.memberId], true))).resolves.toBeDefined();
      // the first id is the member the actor acts on: hidden, it is refused even when a hidden partner is allowed
      await expect(withActor(db, ctx, (tx) => lockMemberPair(tx, [b.memberId, a.memberId], true))).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('a couples sale to the visible partner is COUPLE_REQUIRED and credits no hidden card', async () => {
      const { a, b } = await hiddenPartner();
      const res = await asManager('POST', `members/${a.memberId}/packages`, {
        kind: 'couples', price_id: await priceIdOf(w.b.branchId, 'couples', 6, 1), expected_member_version: await versionOf(a.memberId),
      });
      expect([res.status, res.body['code']]).toEqual([409, 'COUPLE_REQUIRED']);
      expect(await count(owner`select count(*)::int as n from app.workout_packages where member_id = ${b.memberId}`)).toBe(0);
    });
  });

  describe('D501: a linked client is not moved to staff', () => {
    /** A client of this branch whose card is linked to a partner (the partner is a second member with the same trainer). */
    async function linkedClient(phone?: string) {
      const c = await client(phone === undefined ? {} : { phone });
      return linkTo(c.memberId, c);
    }
    async function linkTo<T extends { memberId: string }>(memberId: string, c: T) {
      const partner = (await seedMemberActor(w.b)) as MemberPerson;
      for (const id of [memberId, partner.memberId]) await assignTrainer(w.b, id, w.trainerA.staffId);
      const link = await linkDirect(app, w.b.branchId, { actor: w.manager, role: 'manager' }, { ...w.manager, memberId }, partner);
      return { ...c, partner, ...link };
    }

    it('a new staff member with a linked client\'s number: CLIENT_LINKED_TO_PARTNER, with and without move_client', async () => {
      const c = await linkedClient();
      for (const extra of [{}, { move_client: true }]) {
        const res = await createStaff(c.phone, extra);
        expect([res.status, res.body['code']], JSON.stringify(res.body)).toEqual([409, 'CLIENT_LINKED_TO_PARTNER']);
        expect(res.body['client']).toBeUndefined();
      }
      expect(await staffRows(c.phone)).toBe(0);
      expect(await card(c.memberId)).toMatchObject({ hidden_at: null, active: true });
    });

    it('an existing staff member of the organization getting a first grant here is refused the same way', async () => {
      const phone = randomPhone();
      const c = await linkedClient(phone);
      const staffId = await seedStaff(w.b.orgId, phone);
      for (const extra of [{}, { move_client: true }]) {
        const res = await createStaff(phone, extra);
        expect([res.status, res.body['code']], JSON.stringify(res.body)).toEqual([409, 'CLIENT_LINKED_TO_PARTNER']);
      }
      expect(await count(owner`select count(*)::int as n from app.staff_role_grants where staff_id = ${staffId}`)).toBe(0);
      expect(await card(c.memberId)).toMatchObject({ hidden_at: null, active: true });
    });

    it('the roles change that brings the phone into this branch\'s pool is refused', async () => {
      const phone = randomPhone();
      const created = await createStaff(phone);
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      const staffId = created.body['data']['staff_id'] as string;
      const removed = await asManager('POST', `staff/${staffId}/roles`, {
        add: [], remove: ['trainer'], reason: 'left', expected_version: created.body['data']['version'],
      });
      expect(removed.status, JSON.stringify(removed.body)).toBe(200);
      const back = await registerClient(phone);
      expect(back.status, JSON.stringify(back.body)).toBe(201);
      const memberId = back.body['data']['id'] as string;
      await owner`update app.member_records set active = true where id = ${memberId}`; // a new registration starts inactive; a couple needs active members
      await linkTo(memberId, { memberId });

      const body = { add: ['trainer'], remove: [], reason: 'returns', expected_version: removed.body['data']['version'] };
      for (const extra of [{}, { move_client: true }]) {
        const res = await asManager('POST', `staff/${staffId}/roles`, { ...body, ...extra });
        expect([res.status, res.body['code']], JSON.stringify(res.body)).toEqual([409, 'CLIENT_LINKED_TO_PARTNER']);
      }
      expect((await card(memberId)).hidden_at).toBeNull();
      expect(await count(owner`select count(*)::int as n from app.staff_role_grants where staff_id = ${staffId} and revoked_at is null`)).toBe(0);
    });

    it('switching access on is refused', async () => {
      const phone = randomPhone();
      const created = await createStaff(phone);
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      const staffId = created.body['data']['staff_id'] as string;
      const off = await setAccess(staffId, 'off', created.body['data']['version']);
      expect(off.status, JSON.stringify(off.body)).toBe(200);
      const c = await linkedClient(phone);

      for (const extra of [{}, { move_client: true }]) {
        const res = await setAccess(staffId, 'on', off.body['data']['version'], extra);
        expect([res.status, res.body['code']], JSON.stringify(res.body)).toEqual([409, 'CLIENT_LINKED_TO_PARTNER']);
      }
      expect(await count(owner`select count(*)::int as n from app.staff_branch_access_off where staff_id = ${staffId}`)).toBe(1);
      expect((await card(c.memberId)).hidden_at).toBeNull();
    });

    it('after the link is removed the move asks for the confirmation and then hides the card', async () => {
      const c = await linkedClient();
      const unlinked = await asManager('POST', `couples/${c.coupleId}/unlink`, { reason: 'moving to staff', expected_version: c.couple['version'] });
      expect(unlinked.status, JSON.stringify(unlinked.body)).toBe(200);
      const asked = await createStaff(c.phone);
      expect([asked.status, asked.body['code']], JSON.stringify(asked.body)).toEqual([409, 'CLIENT_MOVE_CONFIRMATION_REQUIRED']);
      expect(asked.body['client']).toEqual({ member_id: c.memberId, name: `member-${c.customerId}`, workouts_left: 3 });
      const moved = await createStaff(c.phone, { move_client: true });
      expect(moved.status, JSON.stringify(moved.body)).toBe(201);
      expect(await card(c.memberId)).toMatchObject({ hidden_staff_id: moved.body['data']['staff_id'], active: false });
    });

    it('the other way round: a hidden card cannot be linked to a partner (NOT_FOUND)', async () => {
      const c = await client();
      expect((await createStaff(c.phone, { move_client: true })).status).toBe(201);
      const partner = (await seedMemberActor(w.b)) as MemberPerson;
      await assignTrainer(w.b, partner.memberId, w.trainerA.staffId);
      const [hidden] = await owner`select version::int as v from app.member_records where id = ${c.memberId}`;
      const partnerVersion = (await asManager('GET', `members/${partner.memberId}`)).body['data']['version'] as number;
      const res = await asManager('POST', 'couples', {
        member_ids: [c.memberId, partner.memberId],
        expected_member_versions: [hidden!['v'], partnerVersion],
      });
      expect([res.status, res.body['code']], JSON.stringify(res.body)).toEqual([404, 'NOT_FOUND']);
      expect(await count(owner`select count(*)::int as n from app.member_records where id in (${c.memberId}, ${partner.memberId}) and couple_id is not null`)).toBe(0);
    });

    it('a linked client of another branch is untouched', async () => {
      const other = await seedBranchIn(w.b.orgId);
      const phone = randomPhone();
      const { memberId } = await seedMember(other, { phone });
      const partner = await seedMember(other);
      const [lo, hi] = memberId < partner.memberId ? [memberId, partner.memberId] : [partner.memberId, memberId];
      const trainer = await seedProvider(other, 'trainer');
      for (const id of [memberId, partner.memberId]) await assignTrainer(other, id, trainer.staffId);
      const linkedBy = await seedStaff(w.b.orgId);
      await owner.begin(async (tx) => {
        const [couple] = await tx`
          insert into app.couples (organization_id, branch_id, member_a, member_b, linked_by_staff_id)
          values (${other.orgId}, ${other.branchId}, ${lo}, ${hi}, ${linkedBy}) returning id`;
        await tx`update app.member_records set couple_id = ${couple!['id']} where id in (${memberId}, ${partner.memberId})`;
      });
      const res = await createStaff(phone);
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(await card(memberId)).toMatchObject({ hidden_at: null, active: true });
    });
  });

  it('a client of another branch keeps their card when made staff here', async () => {
    const other = await seedBranchIn(w.b.orgId);
    const phone = randomPhone();
    const { memberId } = await seedMember(other, { phone });
    const res = await createStaff(phone);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(await card(memberId)).toMatchObject({ hidden_at: null, active: true });
  });
});
