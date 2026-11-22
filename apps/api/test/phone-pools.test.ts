import { randomUUID } from 'node:crypto';
import { Temporal } from 'temporal-polyfill';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner, roleUrl } from '../../../tests/integration/db/support/db.js';
import {
  bookTrainerSession,
  randomPhone,
  seedBranchIn,
  seedMember,
  seedMemberActor,
  seedPackage,
  type Actor,
} from '../../../tests/integration/db/support/fixtures.js';
import { createDb } from '../src/db/client.js';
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
  tueWindow = await addWindow(w.b, w.perA1, w.trainerA.staffId, at(TUE, '13:00'), at(TUE, '19:00'));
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
    let hour = 13;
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

    it('a new booking for a hidden member is refused', async () => {
      const hidden = await booked(true);
      const res = await asManager('POST', 'appointments', {
        member_id: hidden.m.memberId,
        provider_staff_id: w.trainerA.staffId,
        appointment_type_id: w.typeT,
        starts_at: at(TUE, '18:00'),
      });
      expect(res.status, JSON.stringify(res.body)).toBe(422);
      expect(res.body['code']).toBe('MEMBER_INACTIVE');
    });

    it('GET member, packages, photo and status for a hidden card answer NOT_FOUND', async () => {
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
  });

  describe('a couple whose partner card is hidden', () => {
    /** A live couple of two members with trainer A; the second member's phone then moves to staff. */
    async function hiddenPartner() {
      const a = (await seedMemberActor(w.b)) as MemberPerson;
      const b = (await seedMemberActor(w.b)) as MemberPerson;
      for (const m of [a, b]) await assignTrainer(w.b, m.memberId, w.trainerA.staffId);
      const { coupleId, couple } = await linkDirect(app, w.b.branchId, { actor: w.manager, role: 'manager' }, a, b);
      const [acct] = await owner`select verified_phone_e164 as p from app.app_accounts where id = ${b.accountId}`;
      const moved = await createStaff(acct!['p'] as string, { move_client: true });
      expect(moved.status, JSON.stringify(moved.body)).toBe(201);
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

  it('a client of another branch keeps their card when made staff here', async () => {
    const other = await seedBranchIn(w.b.orgId);
    const phone = randomPhone();
    const { memberId } = await seedMember(other, { phone });
    const res = await createStaff(phone);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(await card(memberId)).toMatchObject({ hidden_at: null, active: true });
  });
});
