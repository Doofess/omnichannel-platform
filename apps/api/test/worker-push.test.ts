import { randomBytes, randomUUID } from 'node:crypto';
import { render, type TemplateKey } from '@omni/booking-domain';
import { Temporal } from 'temporal-polyfill';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { owner, roleUrl } from '../../../tests/integration/db/support/db.js';
import { publishPeriod, seedAccount, seedBranchIn, seedSession, seedMemberActor, seedPackage, seedPeriod, seedStaffActor, type Actor } from '../../../tests/integration/db/support/fixtures.js';
import { createDb } from '../src/db/client.js';
import { ExpoPushTransport, type PushMessage, type PushReceipt, type PushTicket, type PushTransport } from '../src/notify/expo.js';
import { encryptToken, fingerprintToken } from '../src/notify/token-crypto.js';
import { processOutbox } from '../src/worker/outbox.js';
import { checkReceipts, dispatchPush } from '../src/worker/push.js';
import { emitDueReminders } from '../src/worker/reminders.js';
import { addProfile, addWindow, assignTrainer, at, seedBookingWorld, type BookingWorld, type MemberPerson, type Person } from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';

// Plan 4, Task 6: push dispatch through a fake transport, against the real database. Reminders come through the real
// pipeline (API booking, outbox worker, reminder emitter); other notices are inbox rows inserted directly. Everything
// runs as app_worker with an injected clock (`workerNow`). Passes are scoped to the world's branch (shared database).

const { app, db } = testApp({ now: () => new Date('2027-01-03T06:00:00Z') });
const wdb = createDb(roleUrl('app_worker_authenticator', 'local-only-worker'), { max: 8 });
const KEY = randomBytes(32);
const BASE = Temporal.Instant.from('2027-01-03T06:00:30Z');
const P0 = Temporal.Instant.from('2027-01-04T10:00:00Z');
let workerNow = P0;
const clock = async (): Promise<Temporal.Instant> => workerNow;

let w: BookingWorld;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const WED = '2027-01-06';
const THU = '2027-01-07';
const T = (s: string): Temporal.Instant => Temporal.Instant.from(s);
const justAfter = (start: string, hours: number): Temporal.Instant => T(start).subtract({ hours }).add({ seconds: 30 });

beforeAll(async () => {
  w = await seedBookingWorld();
  await owner`update app.outbox_events set state = 'processed', processed_at = now() where branch_id = ${w.b.branchId}::uuid`;
  for (const day of [WED, THU]) {
    await addWindow(w.b, w.perA1, w.trainerA.staffId, at(day, '08:00'), at(day, '22:00'));
  }
}, 180_000);

const devices: string[] = [];
// Each test starts clean: no live devices, no open attempts, no visible inbox rows, no scheduled jobs of earlier tests.
afterEach(async () => {
  workerNow = P0;
  await owner`
    update app.outbox_events set state = 'processed', processed_at = now()
    where branch_id = ${w.b.branchId}::uuid and state = 'pending'`;
  await owner`
    update app.push_attempts set provider_receipt_status = 'settled'
    where state = 'accepted' and provider_receipt_status is null
      and notification_id in (select id from app.notification_inbox where branch_id = ${w.b.branchId}::uuid)`;
  await owner`update app.reminder_jobs set state = 'obsolete', reason_code = 'superseded' where branch_id = ${w.b.branchId}::uuid and state = 'scheduled'`;
  await owner`update app.notification_inbox set visibility_state = 'withdrawn' where branch_id = ${w.b.branchId}::uuid`;
  await owner`
    update app.push_attempts set state = 'failed'
    where state in ('pending', 'leased') and notification_id in (select id from app.notification_inbox where branch_id = ${w.b.branchId}::uuid)`;
  if (devices.length > 0) {
    await owner`update app.device_push_tokens set state = 'revoked', revoked_at = now() where id = any(${devices}::uuid[])`;
    devices.length = 0;
  }
});
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
  await wdb.$client.end({ timeout: 1 });
});

// ------------------------------------------------------------------------------------------------------ fixtures

class FakeTransport implements PushTransport {
  sent: PushMessage[] = [];
  receiptMap: Record<string, PushReceipt> = {};
  receiptCalls: string[][] = [];
  private n = 0;
  respond: (m: PushMessage) => PushTicket | Error = () => ({ status: 'ok', id: `ticket-${++this.n}` });
  async send(msgs: PushMessage[]): Promise<PushTicket[]> {
    return msgs.map((m) => {
      this.sent.push(m);
      const r = this.respond(m);
      if (r instanceof Error) throw r;
      return r;
    });
  }
  async receipts(ids: string[]): Promise<Record<string, PushReceipt>> {
    this.receiptCalls.push(ids);
    return Object.fromEntries(ids.filter((id) => id in this.receiptMap).map((id) => [id, this.receiptMap[id]!]));
  }
}

/** A transport whose sends wait for the test to resolve them, one deferred per call. */
class GatedTransport implements PushTransport {
  calls: { msgs: PushMessage[]; resolve: (t: PushTicket[]) => void }[] = [];
  send(msgs: PushMessage[]): Promise<PushTicket[]> {
    return new Promise((resolve) => this.calls.push({ msgs, resolve }));
  }
  async receipts(): Promise<Record<string, PushReceipt>> {
    return {};
  }
}

const branchOpts = () => ({ branchId: w.b.branchId });
const go = (transport: PushTransport, runId = randomUUID()) => dispatchPush(wdb, transport, clock, runId, KEY, branchOpts());

async function device(
  accountId: string,
  o: { permission?: string; state?: string; transport?: 'expo' | 'fcm'; sessionId?: string } = {},
): Promise<{ id: string; token: string }> {
  const transport = o.transport ?? 'expo';
  const token = transport === 'fcm' ? `fcm-token-${randomUUID().replaceAll('-', '')}` : `ExponentPushToken[${randomUUID().replaceAll('-', '')}]`;
  const id = randomUUID();
  await owner`
    insert into app.device_push_tokens
      (id, account_id, installation_id, platform, transport, token_ciphertext, token_fingerprint, permission_state, state, session_id)
    values (${id}, ${accountId}, ${randomUUID()}, 'android', ${transport}, ${encryptToken(KEY, token)}, ${fingerprintToken(KEY, token)},
            ${o.permission ?? 'granted'}, ${o.state ?? 'active'}, ${o.sessionId ?? null})`;
  devices.push(id);
  return { id, token };
}

type Seeded = MemberPerson & { customerId: string };
async function newMember(o: { language?: string; form?: string } = {}): Promise<Seeded> {
  const m = (await seedMemberActor(w.b)) as MemberPerson;
  await assignTrainer(w.b, m.memberId, w.trainerA.staffId);
  await seedPackage(w.b, m.memberId, { count: 3 });
  if (o.language !== undefined || o.form !== undefined) {
    await owner`
      update app.app_accounts set preferred_language = ${o.language ?? 'he'}, form_of_address = ${o.form ?? null}
      where id = ${m.accountId}::uuid`;
  }
  const [c] = await owner`select customer_id::text as c from app.member_records where id = ${m.memberId}`;
  return Object.assign(m, { customerId: c!['c'] as string });
}
const memberName = (m: Seeded): string => `member-${m.customerId}`;
const staffName = (p: Person): string => `staff-${p.staffId}`;

type Notice = {
  member?: string;
  staff?: string;
  key: TemplateKey;
  args: Json;
  target?: { kind: 'appointment' | 'period' | 'member'; id: string };
  category?: string;
  created?: Temporal.Instant;
};
/** One inbox row with its own processed source event; `created_at` and `not_before` follow the injected clock. */
async function inbox(n: Notice): Promise<string> {
  const eventId = randomUUID();
  const target = n.target ?? { kind: 'appointment', id: randomUUID() };
  await owner`
    insert into app.outbox_events
      (id, organization_id, branch_id, aggregate_kind, aggregate_id, aggregate_version, event_kind, payload_version, payload,
       dedup_key, occurred_at, available_at, state, processed_at)
    values (${eventId}, ${w.b.orgId}, ${w.b.branchId}, 'appointment', ${target.id}, 1, 'test.notice', 1, '{}'::jsonb,
            ${'dedup-' + eventId}, ${workerNow.toString()}::timestamptz, ${workerNow.toString()}::timestamptz, 'processed',
            ${workerNow.toString()}::timestamptz)`;
  const [row] = await owner`
    insert into app.notification_inbox
      (organization_id, branch_id, recipient_member_id, recipient_staff_id, source_event_id, kind, template_key, template_args,
       target_kind, target_id, not_before, created_at)
    values (${w.b.orgId}, ${w.b.branchId}, ${n.member ?? null}, ${n.staff ?? null}, ${eventId}, ${n.category ?? 'credit'},
            ${n.key}, ${JSON.stringify(n.args)}::text::jsonb, ${target.kind}, ${target.id}, ${workerNow.toString()}::timestamptz,
            ${(n.created ?? workerNow).toString()}::timestamptz)
    returning id::text as id`;
  return row!['id'] as string;
}

const TS = `'YYYY-MM-DD"T"HH24:MI:SS"Z"'`;
async function attemptsOf(notificationId: string) {
  return owner.unsafe(
    `select id::text as id, device_id::text as device, state, attempt_no::int as attempt_no, provider_ticket, provider_receipt_status,
            last_error_code, lease_owner::text as lease_owner,
            to_char(retry_after at time zone 'UTC', ${TS}) as retry_after, to_char(lease_until at time zone 'UTC', ${TS}) as lease_until
     from app.push_attempts where notification_id = $1 order by created_at, id`,
    [notificationId],
  );
}
async function deviceState(id: string): Promise<string> {
  const [r] = await owner`select state from app.device_push_tokens where id = ${id}::uuid`;
  return r!['state'] as string;
}

// ---- appointments and reminders through the real pipeline

const slots = [...[9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21].map((h): [string, number] => [WED, h])];
let nextSlot = 0;
function slot(): string {
  const [day, hour] = slots[nextSlot++]!;
  return at(day, `${String(hour).padStart(2, '0')}:00`);
}
async function http(method: string, path: string, actor: Actor, role: string, body: Json): Promise<{ status: number; body: Json }> {
  const res = await app.request(`/api/v1/branches/${w.b.branchId}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${await tokenFor(actor)}`,
      'content-type': 'application/json',
      'x-acting-role': role,
      'idempotency-key': randomUUID(),
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Json };
}
async function book(m: Seeded, startsAt: string): Promise<string> {
  const res = await http('POST', '/appointments', w.manager, 'manager', {
    member_id: m.memberId,
    provider_staff_id: w.trainerA.staffId,
    appointment_type_id: w.typeT,
    starts_at: startsAt,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body['data']['id'] as string;
}
async function trainerCancel(id: string, version: number): Promise<void> {
  const res = await http('POST', `/appointments/${id}/cancel`, w.trainerA, 'trainer', {
    expected_version: version, confirmed: true, reason: 'member is ill', return_credit: false,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
}
const runOutbox = () => processOutbox(wdb, clock, randomUUID(), 50, branchOpts());
const emit = () => emitDueReminders(wdb, clock, randomUUID(), 50, branchOpts());
/** Books, plans the jobs, then emits the 24 h reminder; returns the appointment and the inbox rows. */
async function reminderPipeline(m: Seeded, start: string): Promise<{ id: string; notices: Json[] }> {
  const id = await book(m, start);
  workerNow = BASE;
  expect(await runOutbox()).toMatchObject({ failed: 0 });
  workerNow = justAfter(start, 24);
  expect(await emit()).toMatchObject({ emitted: 1 });
  expect(await runOutbox()).toMatchObject({ failed: 0 });
  // the booking notices of the same pipeline are not what these tests are about
  await owner.unsafe(
    `update app.notification_inbox set visibility_state = 'withdrawn'
     where target_id = $1 and template_key not in ('reminder_24h', 'reminder_2h')`,
    [id],
  );
  const notices = await owner.unsafe(
    `select id::text as id, recipient_member_id::text as member, recipient_staff_id::text as staff
     from app.notification_inbox where target_id = $1 and visibility_state = 'visible' order by id`,
    [id],
  );
  expect(notices).toHaveLength(2);
  return { id, notices };
}

// =============================================================================================================
describe('push dispatch', () => {
  it('one inbox row, two devices → two sends with the same notification_id in data', async () => {
    const m = await newMember();
    const d1 = await device(m.accountId);
    const d2 = await device(m.accountId);
    const nid = await inbox({ member: m.memberId, key: 'credit_low_1', args: { usable: 1 } });
    const t = new FakeTransport();
    expect(await go(t)).toMatchObject({ accepted: 2, suppressed: 0 });
    expect(t.sent).toHaveLength(2);
    expect(t.sent.map((s) => s.to).sort()).toEqual([d1.token, d2.token].sort());
    for (const s of t.sent) expect(s.data.notification_id).toBe(nid);
    const attempts = await attemptsOf(nid);
    expect(attempts.map((a) => [a['state'], a['attempt_no']])).toEqual([['accepted', 1], ['accepted', 1]]);
    expect(attempts.every((a) => typeof a['provider_ticket'] === 'string')).toBe(true);
    expect(await go(t)).toMatchObject({ accepted: 0 }); // a second pass sends nothing
    expect(t.sent).toHaveLength(2);
  });

  it('denied or revoked device → no send', async () => {
    const m = await newMember();
    await device(m.accountId, { permission: 'denied' });
    await device(m.accountId, { state: 'revoked' });
    const nid = await inbox({ member: m.memberId, key: 'credit_low_1', args: { usable: 1 } });
    const t = new FakeTransport();
    await go(t);
    expect(t.sent).toHaveLength(0);
    expect(await attemptsOf(nid)).toHaveLength(0);

    // a device that was usable when its attempt was made, and is not at send (X7)
    const live = await device(m.accountId);
    await owner`
      insert into app.push_attempts (notification_id, device_id, recipient_account_id, attempt_no, created_at)
      values (${nid}::uuid, ${live.id}::uuid, ${m.accountId}::uuid, 1, ${workerNow.toString()}::timestamptz)`;
    await owner`update app.device_push_tokens set permission_state = 'denied' where id = ${live.id}::uuid`;
    await go(t);
    expect(t.sent).toHaveLength(0);
    expect((await attemptsOf(nid))[0]).toMatchObject({ state: 'suppressed', last_error_code: 'device_unusable' });
  });

  it('device moved to another account before send → suppressed', async () => {
    const m = await newMember();
    const d = await device(m.accountId);
    const nid = await inbox({ member: m.memberId, key: 'credit_low_1', args: { usable: 1 } });
    await owner`
      insert into app.push_attempts (notification_id, device_id, recipient_account_id, attempt_no, created_at)
      values (${nid}::uuid, ${d.id}::uuid, ${m.accountId}::uuid, 1, ${workerNow.toString()}::timestamptz)`;
    // the member signs in on a new account: the old account no longer speaks for them
    const other = await seedAccount();
    await owner.begin(async (tx) => {
      await tx`
        update app.member_auth_bindings set revoked_at = now(), revocation_reason = 'rebound'
        where member_id = ${m.memberId}::uuid and revoked_at is null`;
      await tx`
        insert into app.member_auth_bindings
          (organization_id, branch_id, member_id, account_id, verified_phone_e164, phone_proof_revision, registry_revision, bound_at)
        select organization_id, branch_id, member_id, ${other}::uuid, verified_phone_e164, phone_proof_revision, registry_revision, now()
        from app.member_auth_bindings where member_id = ${m.memberId}::uuid and account_id = ${m.accountId}::uuid`;
    });
    const t = new FakeTransport();
    expect(await go(t)).toMatchObject({ suppressed: 1 });
    expect(t.sent).toHaveLength(0);
    expect((await attemptsOf(nid))[0]).toMatchObject({ state: 'suppressed', last_error_code: 'account_changed' });
  });

  it('a recipient with no usable account gets no attempts, and the inbox row stays', async () => {
    const m = await newMember();
    await device(m.accountId);
    await owner`update app.app_accounts set access_state = 'disabled' where id = ${m.accountId}::uuid`;
    const nid = await inbox({ member: m.memberId, key: 'credit_low_1', args: { usable: 1 } });
    const t = new FakeTransport();
    expect(await go(t)).toMatchObject({ planned: 0 });
    expect(t.sent).toHaveLength(0);
    expect(await attemptsOf(nid)).toHaveLength(0);
    const [row] = await owner`select visibility_state from app.notification_inbox where id = ${nid}::uuid`;
    expect(row!['visibility_state']).toBe('visible');
  });

  it('Hebrew feminine recipient gets feminine text; English account gets English', async () => {
    const fem = await newMember({ language: 'he', form: 'feminine' });
    const en = await newMember({ language: 'en' });
    const dFem = await device(fem.accountId);
    const dEn = await device(en.accountId);
    await inbox({ member: fem.memberId, key: 'credit_low_1', args: { usable: 1 } });
    await inbox({ member: en.memberId, key: 'credit_low_1', args: { usable: 1 } });
    const t = new FakeTransport();
    await go(t);
    const sentTo = (token: string) => t.sent.find((s) => s.to === token)!;
    const wantFem = render('credit_low_1', { usable: 1 }, { language: 'he', form: 'feminine' });
    const wantMasc = render('credit_low_1', { usable: 1 }, { language: 'he', form: 'masculine' });
    const wantEn = render('credit_low_1', { usable: 1 }, { language: 'en', form: 'slash' });
    expect(wantFem.body).not.toBe(wantMasc.body); // the copy really differs by form
    expect({ title: sentTo(dFem.token).title, body: sentTo(dFem.token).body }).toEqual(wantFem);
    expect({ title: sentTo(dEn.token).title, body: sentTo(dEn.token).body }).toEqual(wantEn);
  });

  it("a trainer's push about a member (target_kind member) uses the member's form for the Hebrew words about them", async () => {
    const m = await newMember({ language: 'he', form: 'feminine' }); // the member's account form
    const d = await device(w.trainerA.accountId);
    await inbox({
      staff: w.trainerA.staffId, key: 'trainee_assigned_to_you', category: 'assignment',
      args: { member_name: memberName(m) }, target: { kind: 'member', id: m.memberId },
    });
    const t = new FakeTransport();
    expect(await go(t)).toMatchObject({ accepted: 1 });
    const want = render('trainee_assigned_to_you', { member_name: memberName(m) }, { language: 'he', form: 'slash' }, 'feminine');
    expect(want.title).toBe('מתאמנת חדשה');
    const sent = t.sent.find((s) => s.to === d.token)!;
    expect({ title: sent.title, body: sent.body }).toEqual(want);
  });

  it('member push body never contains another member\'s name', async () => {
    const m = await newMember();
    const other = await newMember();
    const dm = await device(m.accountId);
    const dp = await device(w.trainerA.accountId);
    const start = slot();
    await reminderPipeline(m, start);
    const t = new FakeTransport();
    expect(await go(t)).toMatchObject({ accepted: 2 });
    const toMember = t.sent.find((s) => s.to === dm.token)!;
    const toProvider = t.sent.find((s) => s.to === dp.token)!;
    expect(`${toMember.title} ${toMember.body}`).not.toContain(memberName(other));
    expect(`${toMember.title} ${toMember.body}`).not.toMatch(/member-/);
    expect(toMember.body).toContain(staffName(w.trainerA));
    expect(toProvider.body).toContain(memberName(m)); // the provider is told who the session is with
  });

  it('data contains only notification_id, target_kind, target_id, branch_id', async () => {
    const m = await newMember();
    await device(m.accountId);
    const target = { kind: 'appointment' as const, id: randomUUID() };
    const nid = await inbox({ member: m.memberId, key: 'credit_low_1', args: { usable: 1 }, target });
    const t = new FakeTransport();
    await go(t);
    expect(t.sent).toHaveLength(1);
    expect(t.sent[0]!.data).toEqual({
      notification_id: nid,
      target_kind: 'appointment',
      target_id: target.id,
      branch_id: w.b.branchId,
    });
    expect(Object.keys(t.sent[0]!.data).sort()).toEqual(['branch_id', 'notification_id', 'target_id', 'target_kind']);
    // the text is never stored with the attempt
    const row = JSON.stringify(await attemptsOf(nid));
    expect(row).not.toContain(t.sent[0]!.title);
    expect(row).not.toContain(t.sent[0]!.to);
  });

  it('trainer reassigned away before send → staff notice about that trainee suppressed', async () => {
    const m = await newMember();
    const start = slot();
    const apptId = await book(m, start); // provider: trainer A
    const t2 = (await seedStaffActor(w.b, 'trainer', { write: true })) as Person;
    await addProfile(w.b, t2.staffId, 'trainer');
    // hand the trainee over to trainer 2, who hears about them as the current trainer (X8)
    await owner`update app.trainer_assignments set valid_until = now() where member_id = ${m.memberId}::uuid and valid_until is null`;
    await owner`
      insert into app.trainer_assignments (organization_id, branch_id, member_id, trainer_staff_id, valid_from, reason, actor_role)
      values (${w.b.orgId}, ${w.b.branchId}, ${m.memberId}, ${t2.staffId}, now(), 'hand-over', 'manager')`;
    const d2 = await device(t2.accountId);
    const target = { kind: 'appointment' as const, id: apptId };
    const args = { member_name: memberName(m), starts_at: T(start).toString() };

    const before = await inbox({ staff: t2.staffId, key: 'trainee_self_booked', args, target, category: 'appointment' });
    const t = new FakeTransport();
    expect(await go(t)).toMatchObject({ accepted: 1 });
    expect(t.sent.map((s) => s.to)).toEqual([d2.token]);
    expect((await attemptsOf(before))[0]).toMatchObject({ state: 'accepted' });

    // the trainee is reassigned away from trainer 2 before the next notice goes out
    await owner`update app.trainer_assignments set valid_until = now() where member_id = ${m.memberId}::uuid and trainer_staff_id = ${t2.staffId}::uuid`;
    const after = await inbox({ staff: t2.staffId, key: 'trainee_self_booked', args, target, category: 'appointment' });
    expect(await go(t)).toMatchObject({ accepted: 0, suppressed: 1 });
    expect(t.sent).toHaveLength(1);
    expect((await attemptsOf(after))[0]).toMatchObject({ state: 'suppressed', last_error_code: 'not_authorized' });
  });

  it('a substitute trainer who hands a session to another trainer is told (handed_over_from_you), and the push is sent', async () => {
    const m = await newMember(); // assigned to trainer A; trainer B substitutes for one session, then hands it back
    await addWindow(w.b, w.perB1, w.trainerB.staffId, at(THU, '08:00'), at(THU, '22:00'));
    const dB = await device(w.trainerB.accountId);
    const from = at(THU, '10:00');
    const to = slot();
    const booked = await http('POST', '/appointments', w.manager, 'manager', {
      member_id: m.memberId, provider_staff_id: w.trainerB.staffId, appointment_type_id: w.typeT, starts_at: from,
    });
    expect(booked.status, JSON.stringify(booked.body)).toBe(201);
    const apptId = booked.body['data']['id'] as string;
    workerNow = BASE;
    expect(await runOutbox()).toMatchObject({ failed: 0 });
    const moved = await http('POST', `/appointments/${apptId}/move`, w.manager, 'manager', {
      starts_at: to, expected_version: 1, confirmed: true, reason: 'rescheduled', provider_staff_id: w.trainerA.staffId,
    });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(await runOutbox()).toMatchObject({ failed: 0 });
    const [row] = await owner.unsafe(
      `select id::text as id from app.notification_inbox
       where target_id = $1 and template_key = 'appointment_handed_over_from_you' and recipient_staff_id = $2`,
      [apptId, w.trainerB.staffId],
    );
    expect(row).toBeDefined();
    // the pipeline stamps created_at with the real clock; the 24 h expiry reads the injected one
    await owner`update app.notification_inbox set created_at = ${workerNow.toString()}::timestamptz where id = ${row!['id']}::uuid`;
    const t = new FakeTransport();
    expect(await go(t)).toMatchObject({ accepted: 1, suppressed: 0 });
    expect(t.sent.map((x) => x.to)).toEqual([dB.token]);
    expect((await attemptsOf(row!['id'] as string))[0]).toMatchObject({ state: 'accepted' });
  });

  it('reminder whose appointment was cancelled before send → suppressed', async () => {
    const m = await newMember();
    await device(m.accountId);
    await device(w.trainerA.accountId);
    const start = slot();
    const { id, notices } = await reminderPipeline(m, start);
    await trainerCancel(id, 1);
    const t = new FakeTransport();
    expect(await go(t)).toMatchObject({ accepted: 0, suppressed: 2 });
    expect(t.sent).toHaveLength(0);
    for (const n of notices) {
      expect((await attemptsOf(n['id'] as string))[0]).toMatchObject({ state: 'suppressed', last_error_code: 'obsolete' });
    }
  });

  it('reminder at or after the appointment start → suppressed', async () => {
    const m = await newMember();
    await device(m.accountId);
    const start = slot();
    const { notices } = await reminderPipeline(m, start);
    workerNow = T(start); // equality is already too late
    const t = new FakeTransport();
    expect(await go(t)).toMatchObject({ accepted: 0 });
    expect(t.sent).toHaveLength(0);
    const mine = notices.find((n) => n['member'] === m.memberId)!;
    expect((await attemptsOf(mine['id'] as string))[0]).toMatchObject({ state: 'suppressed', last_error_code: 'late_at_start' });
  });

  it("an fcm device's push carries transport fcm and an expo device's carries expo", async () => {
    const m = await newMember();
    const e = await device(m.accountId);
    const f = await device(m.accountId, { transport: 'fcm' });
    await inbox({ member: m.memberId, key: 'credit_low_1', args: { usable: 1 } });
    const t = new FakeTransport();
    expect(await go(t)).toMatchObject({ accepted: 2 });
    expect(Object.fromEntries(t.sent.map((s) => [s.to, s.transport]))).toEqual({ [e.token]: 'expo', [f.token]: 'fcm' });
  });

  it("an fcm DeviceNotRegistered ticket invalidates the device like Expo's", async () => {
    const m = await newMember();
    const d = await device(m.accountId, { transport: 'fcm' });
    const nid = await inbox({ member: m.memberId, key: 'credit_low_1', args: { usable: 1 } });
    const t = new FakeTransport();
    t.respond = (msg) => (msg.transport === 'fcm' ? { status: 'error', code: 'DeviceNotRegistered' } : { status: 'ok', id: 'x' });
    expect(await go(t)).toMatchObject({ invalid: 1 });
    expect((await attemptsOf(nid))[0]).toMatchObject({ state: 'invalid', last_error_code: 'DeviceNotRegistered', retry_after: null });
    expect(await deviceState(d.id)).toBe('invalid');
  });

  it('DeviceNotRegistered ticket → token invalid, no retry', async () => {
    const m = await newMember();
    const d = await device(m.accountId);
    const nid = await inbox({ member: m.memberId, key: 'credit_low_1', args: { usable: 1 } });
    const t = new FakeTransport();
    t.respond = () => ({ status: 'error', code: 'DeviceNotRegistered' });
    expect(await go(t)).toMatchObject({ invalid: 1 });
    expect((await attemptsOf(nid))[0]).toMatchObject({ state: 'invalid', last_error_code: 'DeviceNotRegistered', retry_after: null });
    expect(await deviceState(d.id)).toBe('invalid');
    workerNow = workerNow.add({ hours: 1 });
    await go(t);
    expect(t.sent).toHaveLength(1);
  });

  it('transport 500 → retried at +1 min, then +5, then +15, then failed', async () => {
    const m = await newMember();
    await device(m.accountId);
    const nid = await inbox({ member: m.memberId, key: 'credit_low_1', args: { usable: 1 } });
    const t = new FakeTransport();
    t.respond = () => new Error('HTTP 500');

    expect(await go(t)).toMatchObject({ retried: 1 });
    expect((await attemptsOf(nid))[0]).toMatchObject({
      state: 'pending', attempt_no: 2, last_error_code: 'transport_error', retry_after: workerNow.add({ minutes: 1 }).toString(),
    });
    await go(t); // not due yet
    expect(t.sent).toHaveLength(1);

    for (const [attemptNo, minutes] of [[3, 5], [4, 15]] as const) {
      workerNow = workerNow.add({ minutes: attemptNo === 3 ? 1 : 5 });
      expect(await go(t)).toMatchObject({ retried: 1 });
      expect((await attemptsOf(nid))[0]).toMatchObject({
        state: 'pending', attempt_no: attemptNo, retry_after: workerNow.add({ minutes }).toString(),
      });
    }
    workerNow = workerNow.add({ minutes: 15 });
    expect(await go(t)).toMatchObject({ failed: 1 });
    expect((await attemptsOf(nid))[0]).toMatchObject({ state: 'failed', attempt_no: 4, last_error_code: 'transport_error', lease_owner: null });
    expect(t.sent).toHaveLength(4); // the initial try and three retries
    workerNow = workerNow.add({ hours: 1 });
    await go(t);
    expect(t.sent).toHaveLength(4);
  });

  it('non-reminder older than 24 h → suppressed expired', async () => {
    const m = await newMember();
    await device(m.accountId);
    const old = await inbox({ member: m.memberId, key: 'credit_low_1', args: { usable: 1 }, created: workerNow.subtract({ hours: 25 }) });
    const edge = await inbox({ member: m.memberId, key: 'credit_low_1', args: { usable: 1 }, created: workerNow.subtract({ hours: 24 }) });
    const t = new FakeTransport();
    expect(await go(t)).toMatchObject({ accepted: 1, suppressed: 1 });
    expect(t.sent.map((s) => s.data.notification_id)).toEqual([edge]);
    expect((await attemptsOf(old))[0]).toMatchObject({ state: 'suppressed', last_error_code: 'expired' });
  });

  it('device revoked while the dispatcher waits for the appointment lock → suppressed', async () => {
    const m = await newMember();
    const apptId = await book(m, slot()); // provider: trainer A, who gets a staff notice about it
    const d = await device(w.trainerA.accountId);
    const nid = await inbox({
      staff: w.trainerA.staffId, key: 'trainee_self_booked', category: 'appointment',
      args: { member_name: memberName(m), starts_at: P0.toString() }, target: { kind: 'appointment', id: apptId },
    });
    let release!: () => void;
    let locked!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const lockTaken = new Promise<void>((r) => (locked = r));
    const holder = owner.begin(async (tx) => {
      await tx`select 1 from app.appointments where id = ${apptId}::uuid for update`;
      locked();
      await held;
    });
    await lockTaken;
    const t = new FakeTransport();
    const pass = go(t);
    // the dispatcher is now blocked on its share lock; revoke the device from another connection meanwhile
    await vi.waitFor(async () => {
      const [r] = await owner`
        select count(*)::int as n from pg_stat_activity where wait_event_type = 'Lock' and query like '%worker_lock_appointment%'`;
      expect(r!['n']).toBeGreaterThan(0);
    });
    await owner`update app.device_push_tokens set state = 'revoked', revoked_at = now() where id = ${d.id}::uuid`;
    release();
    await holder;
    expect(await pass).toMatchObject({ accepted: 0, suppressed: 1 });
    expect(t.sent).toHaveLength(0);
    expect((await attemptsOf(nid))[0]).toMatchObject({ state: 'suppressed', last_error_code: 'device_unusable' });
  });

  it('member reassigned away from the published trainer before send → suppressed', async () => {
    const m = await newMember(); // assigned to trainer A
    const d = await device(m.accountId);
    const args = { trainer_name: staffName(w.trainerA), period_start: T('2027-01-03T00:00:00Z').toString() };
    const target = { kind: 'period' as const, id: w.perA1 };
    const before = await inbox({ member: m.memberId, key: 'slots_published_trainer', args, target, category: 'availability' });
    const t = new FakeTransport();
    expect(await go(t)).toMatchObject({ accepted: 1 });
    expect(t.sent.map((s) => s.to)).toEqual([d.token]);
    expect((await attemptsOf(before))[0]).toMatchObject({ state: 'accepted' });

    await owner`update app.trainer_assignments set valid_until = now() where member_id = ${m.memberId}::uuid and valid_until is null`;
    const after = await inbox({ member: m.memberId, key: 'slots_published_trainer', args, target, category: 'availability' });
    expect(await go(t)).toMatchObject({ accepted: 0, suppressed: 1 });
    expect(t.sent).toHaveLength(1);
    expect((await attemptsOf(after))[0]).toMatchObject({ state: 'suppressed', last_error_code: 'not_authorized' });
  });

  it('receptionist grant revoked before send → suppressed', async () => {
    const rec = (await seedStaffActor(w.b, 'receptionist', { write: true })) as Person;
    // another live grant keeps them a staff recipient; only the receptionist one goes
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${w.b.orgId}, ${w.b.branchId}, ${rec.staffId}, 'trainer', true, false)`;
    const d = await device(rec.accountId);
    const args = { consultant_name: staffName(w.consultant), period_start: T('2027-01-03T00:00:00Z').toString() };
    const target = { kind: 'period' as const, id: w.perC1 };
    const before = await inbox({ staff: rec.staffId, key: 'slots_published_consultant', args, target, category: 'availability' });
    const t = new FakeTransport();
    expect(await go(t)).toMatchObject({ accepted: 1 });
    expect(t.sent.map((s) => s.to)).toEqual([d.token]);
    expect((await attemptsOf(before))[0]).toMatchObject({ state: 'accepted' });

    await owner`
      update app.staff_role_grants set revoked_at = now()
      where staff_id = ${rec.staffId}::uuid and role = 'receptionist' and revoked_at is null`;
    const after = await inbox({ staff: rec.staffId, key: 'slots_published_consultant', args, target, category: 'availability' });
    expect(await go(t)).toMatchObject({ accepted: 0, suppressed: 1 });
    expect(t.sent).toHaveLength(1);
    expect((await attemptsOf(after))[0]).toMatchObject({ state: 'suppressed', last_error_code: 'not_authorized' });
  });

  // S03: a receptionist with a live grant in this branch and in a second branch of the organization
  async function twoBranchReceptionist() {
    const rec = (await seedStaffActor(w.b, 'receptionist', { write: true })) as Person;
    const other = await seedBranchIn(w.b.orgId);
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${other.orgId}, ${other.branchId}, ${rec.staffId}, 'receptionist', true, false)`;
    const d = await device(rec.accountId, { sessionId: rec.sessionId });
    const args = { consultant_name: staffName(w.consultant), period_start: T('2027-01-03T00:00:00Z').toString() };
    const target = { kind: 'period' as const, id: w.perC1 };
    const notice = () => inbox({ staff: rec.staffId, key: 'slots_published_consultant', args, target, category: 'availability' });
    const signOut = (branchId: string) => owner`
      insert into app.account_branch_signouts (account_id, organization_id, branch_id, signed_out_at)
      values (${rec.accountId}, ${w.b.orgId}, ${branchId}, clock_timestamp())`;
    return { rec, other, d, notice, signOut };
  }

  it('a notice of a signed-out branch is not pushed', async () => {
    const { notice, signOut } = await twoBranchReceptionist();
    await signOut(w.b.branchId);
    const nid = await notice();
    const t = new FakeTransport();
    expect(await go(t)).toMatchObject({ planned: 0, accepted: 0 });
    expect(t.sent).toHaveLength(0);
    expect(await attemptsOf(nid)).toHaveLength(0);
    const [row] = await owner`select visibility_state from app.notification_inbox where id = ${nid}::uuid`;
    expect(row!['visibility_state']).toBe('visible');
  });

  it("the same account's notice of its other branch is pushed", async () => {
    const { d, notice, signOut, other } = await twoBranchReceptionist();
    await signOut(other.branchId); // signed out of the second branch only
    const nid = await notice(); // a notice of this branch
    const t = new FakeTransport();
    expect(await go(t)).toMatchObject({ planned: 1, accepted: 1 });
    expect(t.sent.map((s) => s.to)).toEqual([d.token]);
    expect((await attemptsOf(nid))[0]).toMatchObject({ state: 'accepted' });
  });

  it('signed out between planning and sending: suppressed with branch_signed_out', async () => {
    const { rec, d, notice, signOut } = await twoBranchReceptionist();
    const nid = await notice();
    await owner`
      insert into app.push_attempts (notification_id, device_id, recipient_account_id, attempt_no, created_at)
      values (${nid}::uuid, ${d.id}::uuid, ${rec.accountId}::uuid, 1, ${workerNow.toString()}::timestamptz)`;
    await signOut(w.b.branchId);
    const t = new FakeTransport();
    expect(await go(t)).toMatchObject({ accepted: 0, suppressed: 1 });
    expect(t.sent).toHaveLength(0);
    expect((await attemptsOf(nid))[0]).toMatchObject({ state: 'suppressed', last_error_code: 'branch_signed_out' });
  });

  it("after a new code sign-in the branch's notices are pushed again", async () => {
    const { rec, d, notice, signOut } = await twoBranchReceptionist();
    await signOut(w.b.branchId);
    const nid = await notice();
    const t = new FakeTransport();
    expect(await go(t)).toMatchObject({ planned: 0, accepted: 0 });
    // a WhatsApp code proved on a valid session reopens the branch
    await owner`update app.session_access set code_proved_at = clock_timestamp() where account_id = ${rec.accountId}::uuid and state = 'valid'`;
    expect(await go(t)).toMatchObject({ planned: 1, accepted: 1 });
    expect(t.sent.map((s) => s.to)).toEqual([d.token]);
    expect((await attemptsOf(nid))[0]).toMatchObject({ state: 'accepted' });
  });

  // S03 part 2: push per device session (#186)
  it('a token without a session is not pushed at a marked branch', async () => {
    const { rec, notice, signOut } = await twoBranchReceptionist();
    const bare = await device(rec.accountId); // registered before the session column existed
    await signOut(w.b.branchId);
    // a fresh code on the account's own session does not open the branch for the token that has no session
    await owner`update app.session_access set code_proved_at = clock_timestamp() where id = ${rec.sessionId}::uuid`;
    const nid = await notice();
    const t = new FakeTransport();
    const out = await go(t);
    // the token on rec's session is signed in again and gets the notice; the sessionless one gets nothing
    expect(out).toMatchObject({ planned: 1, accepted: 1 });
    expect(t.sent.map((s) => s.to)).not.toContain(bare.token);
    expect((await attemptsOf(nid)).map((a) => a['device'])).not.toContain(bare.id);
  });

  it('a sessionless token alone at a marked branch gets nothing, even if another session has a newer code', async () => {
    const { rec, d, notice, signOut } = await twoBranchReceptionist();
    await owner`update app.device_push_tokens set session_id = null where id = ${d.id}::uuid`;
    await signOut(w.b.branchId);
    await owner`update app.session_access set code_proved_at = clock_timestamp() where id = ${rec.sessionId}::uuid`;
    const nid = await notice();
    const t = new FakeTransport();
    expect(await go(t)).toMatchObject({ planned: 0, accepted: 0 });
    expect(t.sent).toHaveLength(0);
    expect(await attemptsOf(nid)).toHaveLength(0);
  });

  it('only the token whose own session is signed in gets the notice', async () => {
    const { rec, d, notice, signOut } = await twoBranchReceptionist(); // d is on rec.sessionId
    const session2 = await seedSession(rec.accountId);
    const d2 = await device(rec.accountId, { sessionId: session2 });
    await signOut(w.b.branchId);
    await owner`update app.session_access set code_proved_at = clock_timestamp() where id = ${session2}::uuid`; // newer code on session 2
    const nid = await notice();
    const t = new FakeTransport();
    expect(await go(t)).toMatchObject({ planned: 1, accepted: 1 });
    expect(t.sent.map((s) => s.to)).toEqual([d2.token]);
    expect(t.sent.map((s) => s.to)).not.toContain(d.token);
    expect((await attemptsOf(nid)).map((a) => a['device'])).toEqual([d2.id]);
  });

  it('a notice no token may get does not take a plan slot', async () => {
    const { rec, notice, signOut } = await twoBranchReceptionist();
    const session2 = await seedSession(rec.accountId);
    await signOut(w.b.branchId);
    await owner`update app.session_access set code_proved_at = clock_timestamp() where id = ${session2}::uuid`;
    // rec's only token sits on the signed-out session, so the account is signed in (session 2) but this token is not
    workerNow = P0.subtract({ hours: 1 });
    const older = await notice();
    workerNow = P0;
    const other = (await seedStaffActor(w.b, 'receptionist', { write: true })) as Person;
    const dOther = await device(other.accountId, { sessionId: other.sessionId });
    const args = { consultant_name: staffName(w.consultant), period_start: T('2027-01-03T00:00:00Z').toString() };
    const newer = await inbox({ staff: other.staffId, key: 'slots_published_consultant', args, target: { kind: 'period', id: w.perC1 }, category: 'availability' });
    const t = new FakeTransport();
    const out = await dispatchPush(wdb, t, clock, randomUUID(), KEY, { ...branchOpts(), limit: 1 });
    expect(out).toMatchObject({ planned: 1, accepted: 1 });
    expect(t.sent.map((s) => s.to)).toEqual([dOther.token]);
    expect(await attemptsOf(older)).toHaveLength(0);
    expect(await attemptsOf(newer)).toHaveLength(1);
  });

  describe('title prefix', () => {
    const ARGS = () => ({ consultant_name: staffName(w.consultant), period_start: T('2027-01-03T00:00:00Z').toString() });
    const names = async () => {
      const [b] = await owner`select name_he, name_en from app.branches where id = ${w.b.branchId}::uuid`;
      return { he: b!['name_he'] as string, en: b!['name_en'] as string | null };
    };
    let originalEn: string | null = null;
    beforeAll(async () => {
      const [b] = await owner`select name_en from app.branches where id = ${w.b.branchId}::uuid`;
      originalEn = b!['name_en'] as string | null;
    });
    afterEach(async () => {
      await owner`update app.branches set name_en = ${originalEn} where id = ${w.b.branchId}::uuid`;
    });

    it('one-branch staff: title unchanged, body and data unchanged', async () => {
      const solo = (await seedStaffActor(w.b, 'receptionist', { write: true })) as Person;
      await owner`update app.app_accounts set preferred_language = 'en', form_of_address = null where id = ${solo.accountId}::uuid`;
      await device(solo.accountId, { sessionId: solo.sessionId });
      const args = ARGS();
      const nid = await inbox({ staff: solo.staffId, key: 'slots_published_consultant', args, target: { kind: 'period', id: w.perC1 }, category: 'availability' });
      const t = new FakeTransport();
      expect(await go(t)).toMatchObject({ accepted: 1 });
      const want = render('slots_published_consultant', { ...args, period_start: T(args.period_start) } as never, { language: 'en', form: 'slash' });
      expect(t.sent[0]!.title).toBe(want.title);
      expect(t.sent[0]!.body).toBe(want.body);
      expect(t.sent[0]!.data).toEqual({ notification_id: nid, target_kind: 'period', target_id: w.perC1, branch_id: w.b.branchId });
    });

    it('two-branch receptionist: "{name}: " in the recipient\'s language; the Hebrew name when there is no English one', async () => {
      const { rec, notice } = await twoBranchReceptionist();
      await owner`update app.branches set name_en = 'Prefix Branch EN' where id = ${w.b.branchId}::uuid`;
      const n = await names();
      expect(n.en).toBe('Prefix Branch EN');
      const args = ARGS();

      await owner`update app.app_accounts set preferred_language = 'en', form_of_address = null where id = ${rec.accountId}::uuid`;
      const nid = await notice();
      const t = new FakeTransport();
      expect(await go(t)).toMatchObject({ accepted: 1 });
      const wantEn = render('slots_published_consultant', { ...args, period_start: T(args.period_start) } as never, { language: 'en', form: 'slash' });
      expect(t.sent[0]!.title).toBe(`Prefix Branch EN: ${wantEn.title}`);
      expect(t.sent[0]!.body).toBe(wantEn.body);
      expect(t.sent[0]!.data).toEqual({ notification_id: nid, target_kind: 'period', target_id: w.perC1, branch_id: w.b.branchId });

      // Hebrew recipient: the Hebrew name
      await owner`update app.app_accounts set preferred_language = 'he', form_of_address = 'masculine' where id = ${rec.accountId}::uuid`;
      await notice();
      expect(await go(t)).toMatchObject({ accepted: 1 });
      const wantHe = render('slots_published_consultant', { ...args, period_start: T(args.period_start) } as never, { language: 'he', form: 'masculine' });
      expect(t.sent[1]!.title).toBe(`${n.he}: ${wantHe.title}`);
      expect(t.sent[1]!.body).toBe(wantHe.body);

      // English recipient of a branch with no English name: the Hebrew name
      await owner`update app.branches set name_en = null where id = ${w.b.branchId}::uuid`;
      await owner`update app.app_accounts set preferred_language = 'en', form_of_address = null where id = ${rec.accountId}::uuid`;
      await notice();
      expect(await go(t)).toMatchObject({ accepted: 1 });
      expect(t.sent[2]!.title).toBe(`${n.he}: ${wantEn.title}`);
    });
  });

  it('provider lock reminder is suppressed once the period is published (period_locked)', async () => {
    const trainer = (await seedStaffActor(w.b, 'trainer', { write: true })) as Person;
    const profile = await addProfile(w.b, trainer.staffId, 'trainer');
    const periodId = await seedPeriod(w.b, profile, '2027-02-07');
    await device(trainer.accountId);
    const args = { period_start: T('2027-02-06T22:00:00Z').toString(), locks_at: T('2027-02-05T10:00:00Z').toString() };
    const target = { kind: 'period' as const, id: periodId };
    workerNow = T('2027-02-03T16:00:30Z');
    const open = await inbox({ staff: trainer.staffId, key: 'provider_lock_reminder', args, target, category: 'availability' });
    const t = new FakeTransport();
    expect(await go(t)).toMatchObject({ accepted: 1 });
    expect((await attemptsOf(open))[0]).toMatchObject({ state: 'accepted' });

    await publishPeriod(w.b, periodId);
    const late = await inbox({ staff: trainer.staffId, key: 'provider_lock_reminder', args, target, category: 'availability' });
    expect(await go(t)).toMatchObject({ accepted: 0, suppressed: 1 });
    expect(t.sent).toHaveLength(1);
    expect((await attemptsOf(late))[0]).toMatchObject({ state: 'suppressed', last_error_code: 'period_locked' });
  });

  it('50+ notices for device-less recipients do not block a reachable recipient\'s push', async () => {
    workerNow = P0.subtract({ hours: 2 });
    for (let i = 0; i < 3; i++) {
      const gone = await newMember(); // bound and enabled, but no device
      await inbox({ member: gone.memberId, key: 'credit_low_1', args: { usable: 1 } });
    }
    workerNow = P0.subtract({ hours: 1 });
    const m = await newMember();
    const d = await device(m.accountId);
    const nid = await inbox({ member: m.memberId, key: 'credit_low_1', args: { usable: 1 } });
    workerNow = P0;
    const t = new FakeTransport();
    expect(await dispatchPush(wdb, t, clock, randomUUID(), KEY, { ...branchOpts(), limit: 2 })).toMatchObject({ planned: 1, accepted: 1 });
    expect(t.sent.map((s) => s.to)).toEqual([d.token]);
    expect((await attemptsOf(nid))[0]).toMatchObject({ state: 'accepted' });
  });

  it('notices for deactivated or grant-less staff with devices do not block a reachable recipient\'s push (security review)', async () => {
    workerNow = P0.subtract({ hours: 2 });
    for (const lose of ['deactivate', 'revoke', 'deactivate'] as const) {
      const s = (await seedStaffActor(w.b, 'receptionist', { write: true })) as Person;
      await device(s.accountId);
      await inbox({ staff: s.staffId, key: 'credit_low_1', args: { usable: 1 } });
      if (lose === 'deactivate') await owner`update app.staff_members set state = 'disabled' where id = ${s.staffId}::uuid`;
      else await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${s.staffId}::uuid`;
    }
    workerNow = P0.subtract({ hours: 1 });
    const m = await newMember();
    const d = await device(m.accountId);
    await inbox({ member: m.memberId, key: 'credit_low_1', args: { usable: 1 } });
    workerNow = P0;
    const t = new FakeTransport();
    expect(await dispatchPush(wdb, t, clock, randomUUID(), KEY, { ...branchOpts(), limit: 2 })).toMatchObject({ planned: 1, accepted: 1 });
    expect(t.sent.map((s) => s.to)).toEqual([d.token]);
  });

  it('an expired lease is reclaimed by a second run and the first run\'s late result is ignored', async () => {
    const m = await newMember();
    await device(m.accountId);
    const nid = await inbox({ member: m.memberId, key: 'credit_low_1', args: { usable: 1 } });
    const t = new GatedTransport();
    const run1 = randomUUID();
    const run2 = randomUUID();

    const first = go(t, run1);
    await vi.waitFor(() => expect(t.calls).toHaveLength(1));
    expect((await attemptsOf(nid))[0]).toMatchObject({ state: 'leased', lease_owner: run1, lease_until: P0.add({ seconds: 60 }).toString() });

    workerNow = P0.add({ minutes: 2 }); // run 1 is still stuck in its send; its lease ran out
    const second = go(t, run2);
    await vi.waitFor(() => expect(t.calls).toHaveLength(2));
    expect((await attemptsOf(nid))[0]).toMatchObject({ state: 'leased', lease_owner: run2 });

    t.calls[0]!.resolve([{ status: 'ok', id: 'ticket-run1' }]); // run 1's late result
    expect(await first).toMatchObject({ accepted: 0, stale: 1 });
    expect((await attemptsOf(nid))[0]).toMatchObject({ state: 'leased', lease_owner: run2, provider_ticket: null });

    t.calls[1]!.resolve([{ status: 'ok', id: 'ticket-run2' }]);
    expect(await second).toMatchObject({ accepted: 1, stale: 0 });
    expect((await attemptsOf(nid))[0]).toMatchObject({ state: 'accepted', provider_ticket: 'ticket-run2', lease_owner: null });
  });

  it('a slow transport stops the pass before the leases run out; the rest are released and sent by the next pass', async () => {
    const m = await newMember();
    const devs = await Promise.all([1, 2, 3, 4].map(() => device(m.accountId)));
    const nid = await inbox({ member: m.memberId, key: 'credit_low_1', args: { usable: 1 } });
    const slow = new FakeTransport();
    const original = slow.send.bind(slow);
    slow.send = async (msgs) => {
      workerNow = workerNow.add({ seconds: 30 }); // every call takes 30 s of the fake clock; the leases last 60 s
      return original(msgs);
    };
    const first = await go(slow);
    expect(first).toMatchObject({ planned: 4, accepted: 2, stale: 0 });
    expect(slow.sent).toHaveLength(2); // the third was not started: 15 s before the lease runs out is the cut-off
    const states = (await attemptsOf(nid)).map((a) => [a['state'], a['attempt_no'], a['lease_owner'], a['lease_until']]);
    expect(states.filter((s) => s[0] === 'accepted')).toHaveLength(2);
    expect(states.filter((s) => s[0] === 'pending')).toEqual([['pending', 1, null, null], ['pending', 1, null, null]]);

    workerNow = P0.add({ seconds: 1 }); // the next pass: a fast transport picks up exactly the released attempts
    const fast = new FakeTransport();
    expect(await go(fast)).toMatchObject({ planned: 0, accepted: 2 });
    expect([...slow.sent, ...fast.sent].map((x) => x.to).sort()).toEqual(devs.map((d) => d.token).sort());
    expect((await attemptsOf(nid)).every((a) => a['state'] === 'accepted')).toBe(true);
  });
});

// =============================================================================================================
describe('receipts', () => {
  it('stores the receipt status of accepted attempts older than 15 minutes', async () => {
    const m = await newMember();
    await device(m.accountId);
    const nid = await inbox({ member: m.memberId, key: 'credit_low_1', args: { usable: 1 } });
    const t = new FakeTransport();
    await go(t);
    const ticket = (await attemptsOf(nid))[0]!['provider_ticket'] as string;
    t.receiptMap[ticket] = { status: 'ok' };

    workerNow = workerNow.add({ minutes: 14 });
    expect(await checkReceipts(wdb, t, clock, branchOpts())).toMatchObject({ checked: 0 });
    expect(t.receiptCalls).toHaveLength(0);

    workerNow = workerNow.add({ minutes: 2 });
    expect(await checkReceipts(wdb, t, clock, branchOpts())).toMatchObject({ checked: 1, invalid: 0 });
    expect(t.receiptCalls).toEqual([[ticket]]);
    expect((await attemptsOf(nid))[0]).toMatchObject({ state: 'accepted', provider_receipt_status: 'ok' });

    await checkReceipts(wdb, t, clock, branchOpts()); // already recorded: not asked again
    expect(t.receiptCalls).toHaveLength(1);
  });

  it('receipts are asked only for expo attempts', async () => {
    const m = await newMember();
    await device(m.accountId, { transport: 'fcm' });
    const nid = await inbox({ member: m.memberId, key: 'credit_low_1', args: { usable: 1 } });
    const t = new FakeTransport();
    await go(t);
    const [attempt] = await attemptsOf(nid);
    expect(attempt).toMatchObject({ state: 'accepted' });
    const ticket = attempt!['provider_ticket'] as string;
    t.receiptMap[ticket] = { status: 'error', code: 'DeviceNotRegistered' };
    workerNow = workerNow.add({ minutes: 20 });
    expect(await checkReceipts(wdb, t, clock, branchOpts())).toMatchObject({ checked: 0, invalid: 0 });
    expect(t.receiptCalls.flat()).not.toContain(ticket);
    expect((await attemptsOf(nid))[0]).toMatchObject({ state: 'accepted', provider_receipt_status: null });
  });

  it('a DeviceNotRegistered receipt invalidates the token', async () => {
    const m = await newMember();
    const d = await device(m.accountId);
    const nid = await inbox({ member: m.memberId, key: 'credit_low_1', args: { usable: 1 } });
    const t = new FakeTransport();
    await go(t);
    const ticket = (await attemptsOf(nid))[0]!['provider_ticket'] as string;
    t.receiptMap[ticket] = { status: 'error', code: 'DeviceNotRegistered' };
    workerNow = workerNow.add({ minutes: 20 });
    expect(await checkReceipts(wdb, t, clock, branchOpts())).toMatchObject({ checked: 1, invalid: 1 });
    expect((await attemptsOf(nid))[0]).toMatchObject({
      state: 'invalid', provider_receipt_status: 'DeviceNotRegistered', last_error_code: 'DeviceNotRegistered',
    });
    expect(await deviceState(d.id)).toBe('invalid');
  });

  it('a late DeviceNotRegistered receipt for the old token does not invalidate a re-registered token', async () => {
    const m = await newMember();
    const d = await device(m.accountId);
    const nid = await inbox({ member: m.memberId, key: 'credit_low_1', args: { usable: 1 } });
    const t = new FakeTransport();
    await go(t);
    const ticket = (await attemptsOf(nid))[0]!['provider_ticket'] as string;
    // the same device row is re-registered with a fresh token before the receipt for the old one comes back
    const fresh = `ExponentPushToken[${randomUUID().replaceAll('-', '')}]`;
    await owner`
      update app.device_push_tokens set token_ciphertext = ${encryptToken(KEY, fresh)}, token_fingerprint = ${fingerprintToken(KEY, fresh)}
      where id = ${d.id}::uuid`;
    t.receiptMap[ticket] = { status: 'error', code: 'DeviceNotRegistered' };
    workerNow = workerNow.add({ minutes: 20 });
    expect(await checkReceipts(wdb, t, clock, branchOpts())).toMatchObject({ checked: 1, invalid: 1 }); // the attempt is invalid; the device is not
    expect((await attemptsOf(nid))[0]).toMatchObject({ state: 'invalid', provider_receipt_status: 'DeviceNotRegistered' });
    expect(await deviceState(d.id)).toBe('active');
  });
});

// =============================================================================================================
describe('ExpoPushTransport', () => {
  type Call = { url: string; init: RequestInit };
  function spy(reply: (call: Call, n: number) => unknown, status = 200) {
    const calls: Call[] = [];
    const fetchFn = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify(reply({ url, init }, calls.length)), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    }) as unknown as typeof fetch;
    return { calls, fetchFn };
  }
  const msg = (i: number): PushMessage => ({
    to: `ExponentPushToken[t${i}]`,
    transport: 'expo',
    title: `title ${i}`,
    body: `body ${i}`,
    data: { notification_id: `n${i}`, target_kind: 'appointment', target_id: `a${i}`, branch_id: 'b' },
  });
  const bodyOf = (c: Call): unknown => JSON.parse(c.init.body as string);

  it('posts the documented JSON shape to the documented URL', async () => {
    const s = spy(() => ({ data: [{ status: 'ok', id: 'ticket-1' }] }));
    const tickets = await new ExpoPushTransport(s.fetchFn).send([msg(1)]);
    expect(tickets).toEqual([{ status: 'ok', id: 'ticket-1' }]);
    expect(s.calls).toHaveLength(1);
    const [c] = s.calls;
    expect(c!.url).toBe('https://exp.host/--/api/v2/push/send');
    expect(c!.init.method).toBe('POST');
    const headers = new Headers(c!.init.headers);
    expect(headers.get('accept')).toBe('application/json');
    expect(headers.get('content-type')).toBe('application/json');
    expect(headers.has('authorization')).toBe(false);
    const { transport: _t, ...wire } = msg(1); // the routing field never goes to Expo
    expect(bodyOf(c!)).toEqual([wire]);
  });

  it('ExpoPushTransport aborts a request that does not answer within 10 s', async () => {
    // a fetch that never answers but honours its signal; the default timeout is 10 s, a short one is injected to keep the test fast
    const hanging = ((_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        const signal = init.signal;
        if (!signal) return; // no signal, no end: the test would time out
        signal.addEventListener('abort', () => reject(signal.reason));
      })) as unknown as typeof fetch;
    const started = Date.now();
    await expect(new ExpoPushTransport(hanging, undefined, 25).send([msg(1)])).rejects.toThrow();
    await expect(new ExpoPushTransport(hanging, undefined, 25).receipts(['ticket-1'])).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(5000);

    // the default is 10 s: the signal handed to fetch is armed and still open right after the call starts
    let seen: AbortSignal | null | undefined;
    const peek = (async (_url: string, init: RequestInit) => {
      seen = init.signal;
      return new Response(JSON.stringify({ data: [{ status: 'ok', id: 'x' }] }), { status: 200 });
    }) as unknown as typeof fetch;
    await new ExpoPushTransport(peek).send([msg(1)]);
    expect(seen).toBeInstanceOf(AbortSignal);
    expect(seen!.aborted).toBe(false);
  });

  it('sends the bearer token only when one is set', async () => {
    const s = spy(() => ({ data: [{ status: 'ok', id: 'x' }] }));
    await new ExpoPushTransport(s.fetchFn, 'access-secret').send([msg(1)]);
    expect(new Headers(s.calls[0]!.init.headers).get('authorization')).toBe('Bearer access-secret');
  });

  it('sends in chunks of at most 100 and maps tickets back by index', async () => {
    const s = spy((c) => ({
      data: (bodyOf(c) as PushMessage[]).map((m) =>
        m.to.endsWith('[t120]') ? { status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } } : { status: 'ok', id: `id-${m.to}` },
      ),
    }));
    const msgs = Array.from({ length: 250 }, (_, i) => msg(i));
    const tickets = await new ExpoPushTransport(s.fetchFn).send(msgs);
    expect(s.calls.map((c) => (bodyOf(c) as unknown[]).length)).toEqual([100, 100, 50]);
    expect(tickets).toHaveLength(250);
    expect(tickets[3]).toEqual({ status: 'ok', id: 'id-ExponentPushToken[t3]' });
    expect(tickets[120]).toEqual({ status: 'error', code: 'DeviceNotRegistered' });
    expect(tickets[249]).toEqual({ status: 'ok', id: 'id-ExponentPushToken[t249]' });
  });

  it('fetches receipts in chunks of at most 1000 and merges them', async () => {
    const s = spy((c) => ({
      data: Object.fromEntries(
        (bodyOf(c) as { ids: string[] }).ids.map((id) => [
          id,
          id === 'r1200' ? { status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } } : { status: 'ok' },
        ]),
      ),
    }));
    const ids = Array.from({ length: 1500 }, (_, i) => `r${i}`);
    const receipts = await new ExpoPushTransport(s.fetchFn).receipts(ids);
    expect(s.calls.map((c) => c.url)).toEqual(Array(2).fill('https://exp.host/--/api/v2/push/getReceipts'));
    expect(s.calls.map((c) => (bodyOf(c) as { ids: string[] }).ids.length)).toEqual([1000, 500]);
    expect(Object.keys(receipts)).toHaveLength(1500);
    expect(receipts['r5']).toEqual({ status: 'ok' });
    expect(receipts['r1200']).toEqual({ status: 'error', code: 'DeviceNotRegistered' });
  });

  it('a non-2xx answer rejects without echoing the token', async () => {
    const s = spy(() => ({ errors: [{ message: 'boom' }] }), 500);
    const err = await new ExpoPushTransport(s.fetchFn, 'access-secret').send([msg(1)]).then(
      () => null,
      (e: unknown) => e as Error,
    );
    expect(err).toBeInstanceOf(Error);
    expect(err!.message).toContain('500');
    expect(err!.message).not.toContain('ExponentPushToken');
    expect(err!.message).not.toContain('access-secret');
  });
});
