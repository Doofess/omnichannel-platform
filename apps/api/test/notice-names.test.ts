import { randomBytes, randomUUID } from 'node:crypto';
import { render, type TemplateKey } from '@omni/booking-domain';
import { Temporal } from 'temporal-polyfill';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { owner, roleUrl } from '../../../tests/integration/db/support/db.js';
import {
  linkCouple,
  seedCouplesPackage,
  seedMemberActor,
  seedPackage,
  seedType,
  type Actor,
} from '../../../tests/integration/db/support/fixtures.js';
import { createDb } from '../src/db/client.js';
import type { PushMessage, PushTicket, PushTransport } from '../src/notify/expo.js';
import { encryptToken, fingerprintToken } from '../src/notify/token-crypto.js';
import { processOutbox } from '../src/worker/outbox.js';
import { dispatchPush } from '../src/worker/push.js';
import { emitDueReminders } from '../src/worker/reminders.js';
import { addWindow, assignTrainer, at, seedBookingWorld, type BookingWorld, type MemberPerson } from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';

// L16, Task 6: the notice worker stores both orderings of every person name in a notice (the Hebrew-first name in the
// `*_name` argument and the English-first one in `en_names`), so each reader sees the names in their own language, also
// after they switch language. Bookings go through the API, the worker runs as app_worker with an injected clock, and the
// inbox is read through the API. Push goes through a fake transport: nothing is sent to anyone. Synthetic names only.

let apiNow = '2027-01-03T06:30:00Z';
const { app, db } = testApp({ now: () => new Date(apiNow) });
const wdb = createDb(roleUrl('app_worker_authenticator', 'local-only-worker'), { max: 6 });
const BASE = Temporal.Instant.from('2027-01-03T06:40:00Z');
let workerNow = BASE;
const clock = async (): Promise<Temporal.Instant> => workerNow;

let w: BookingWorld;
let coupleType: string;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };
type Name = { he: string | null; en: string | null };
const WED = '2027-01-06';
const THU = '2027-01-07';
const T = (s: string): Temporal.Instant => Temporal.Instant.from(s);
const HEBREW = /[֐-׿]/;

const DANA: Name = { he: 'דנה לוי', en: 'Dana Levi' };

beforeAll(async () => {
  w = await seedBookingWorld();
  coupleType = await seedType(w.b, 'couples_session', 60);
  await owner`update app.outbox_events set state = 'processed', processed_at = now() where branch_id = ${w.b.branchId}::uuid`;
  for (const day of [WED, THU]) await addWindow(w.b, w.perA1, w.trainerA.staffId, at(day, '08:00'), at(day, '22:00'));
}, 180_000);
afterEach(async () => {
  workerNow = BASE;
  apiNow = '2027-01-03T06:30:00Z';
  await owner`
    update app.reminder_jobs set state = 'obsolete', reason_code = 'superseded'
    where branch_id = ${w.b.branchId}::uuid and state = 'scheduled'`;
  await owner`update app.app_accounts set preferred_language = 'he' where id = ${w.trainerA.accountId}::uuid`;
});
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
  await wdb.$client.end({ timeout: 1 });
});

// ------------------------------------------------------------------------------------------------------ fixtures

const SLOTS: [string, number][] = [
  ...[9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21].map((h): [string, number] => [WED, h]),
  ...[9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21].map((h): [string, number] => [THU, h]),
];
let slotCounter = 0;
/** A fresh one-hour start of trainer A in the big published windows. */
function slot(): string {
  const [day, hour] = SLOTS[slotCounter++]!;
  return at(day, `${String(hour).padStart(2, '0')}:00`);
}

async function setStaffName(staffId: string, n: Name): Promise<void> {
  await owner`update app.staff_members set name_he = ${n.he}, name_en = ${n.en} where id = ${staffId}::uuid`;
}
async function setMemberName(memberId: string, n: Name): Promise<void> {
  await owner`
    update app.customers set name_he = ${n.he}, name_en = ${n.en}
    where id = (select customer_id from app.member_records where id = ${memberId}::uuid)`;
}
const setLanguage = (accountId: string, language: 'he' | 'en') =>
  owner`update app.app_accounts set preferred_language = ${language} where id = ${accountId}::uuid`;

async function newMember(language: 'he' | 'en', name?: Name): Promise<MemberPerson> {
  const m = (await seedMemberActor(w.b)) as MemberPerson;
  await assignTrainer(w.b, m.memberId, w.trainerA.staffId);
  await seedPackage(w.b, m.memberId, { count: 3 });
  await setLanguage(m.accountId, language);
  if (name !== undefined) await setMemberName(m.memberId, name);
  return m;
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

/** A manager books a package-funded session for the member; returns the appointment id. */
async function book(m: MemberPerson, startsAt = slot()): Promise<string> {
  apiNow = '2027-01-03T06:30:00Z'; // before the worker's clock, so the event is available to it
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
async function drain(): Promise<void> {
  for (let i = 0; i < 3; i++) expect(await run()).toMatchObject({ failed: 0 });
}
const emit = () => emitDueReminders(wdb, clock, randomUUID(), 50, { branchId: w.b.branchId });

async function inboxRows(targetId: string, template: string) {
  return owner`
    select recipient_member_id::text as member, recipient_staff_id::text as staff, template_args
    from app.notification_inbox where target_id = ${targetId}::uuid and template_key = ${template}
    order by recipient_member_id, recipient_staff_id`;
}
/** The reader's own inbox, rendered by the API (the notices are stamped at the worker's 06:40). */
async function noticesOf(actor: Actor, role: string, target: string): Promise<Json[]> {
  apiNow = '2027-01-03T06:50:00Z';
  return ((await http('GET', '/me/notifications?limit=50', actor, role)).body['data'] as Json[]).filter((n) => n['target']?.id === target);
}

// =============================================================================================================
describe('notices name people in the reader language (L16)', () => {
  it('english_recipient_reads_english_provider_name', async () => {
    await setStaffName(w.trainerA.staffId, DANA);
    const m = await newMember('en');
    const id = await book(m);
    await drain();
    const [row] = await inboxRows(id, 'appointment_booked_by_staff');
    expect(row!['template_args']).toMatchObject({ provider_name: 'דנה לוי', en_names: { provider_name: 'Dana Levi' } });
    const [notice] = await noticesOf(m, 'member', id);
    expect(notice!['body']).toContain('Dana Levi');
    expect(notice!['body']).not.toMatch(HEBREW);
  });

  it('hebrew_recipient_reads_hebrew_name', async () => {
    await setStaffName(w.trainerA.staffId, DANA);
    const m = await newMember('he');
    const id = await book(m);
    await drain();
    const [notice] = await noticesOf(m, 'member', id);
    expect(notice!['body']).toContain('דנה לוי');
    expect(notice!['body']).not.toContain('Dana Levi');
  });

  it('falls_back_when_one_language_missing', async () => {
    // only a Hebrew name: both readers get it, and nothing is stored for English
    await setStaffName(w.trainerA.staffId, { he: 'משה כהן', en: null });
    const en = await newMember('en');
    const idOnlyHe = await book(en);
    await drain();
    const [rowHe] = await inboxRows(idOnlyHe, 'appointment_booked_by_staff');
    expect(rowHe!['template_args']).toMatchObject({ provider_name: 'משה כהן' });
    expect(rowHe!['template_args']).not.toHaveProperty('en_names');
    expect((await noticesOf(en, 'member', idOnlyHe))[0]!['body']).toContain('משה כהן');

    // only an English name: a Hebrew reader gets it
    await setStaffName(w.trainerA.staffId, { he: null, en: 'Moshe Cohen' });
    const he = await newMember('he');
    const idOnlyEn = await book(he);
    await drain();
    const [rowEn] = await inboxRows(idOnlyEn, 'appointment_booked_by_staff');
    expect(rowEn!['template_args']).toMatchObject({ provider_name: 'Moshe Cohen' });
    expect(rowEn!['template_args']).not.toHaveProperty('en_names');
    expect((await noticesOf(he, 'member', idOnlyEn))[0]!['body']).toContain('Moshe Cohen');
  });

  it('couple_names_follow_reader_language', async () => {
    await setStaffName(w.trainerA.staffId, DANA);
    const x = (await seedMemberActor(w.b)) as MemberPerson;
    const y = (await seedMemberActor(w.b)) as MemberPerson;
    const [A, B] = x.memberId < y.memberId ? [x, y] : [y, x];
    for (const m of [A, B]) {
      await assignTrainer(w.b, m.memberId, w.trainerA.staffId);
      await seedPackage(w.b, m.memberId, { count: 4 });
    }
    await linkCouple(w.b, A.memberId, B.memberId);
    await seedCouplesPackage(w.b, A.memberId, B.memberId, { count: 4 });
    await setMemberName(A.memberId, { he: 'אבי כהן', en: 'Avi Cohen' });
    await setMemberName(B.memberId, { he: 'רותי לוי', en: 'Ruti Levi' });

    const start = slot();
    const id = ok(
      await http('POST', '/appointments', w.manager, 'manager', {
        member_id: A.memberId,
        provider_staff_id: w.trainerA.staffId,
        appointment_type_id: coupleType,
        starts_at: start,
      }),
      201,
    )['id'] as string;
    await drain();
    workerNow = T(start).subtract({ hours: 24 }).add({ seconds: 30 });
    expect(await emit()).toMatchObject({ emitted: 1, failed: 0 });
    await drain();

    const rows = await inboxRows(id, 'reminder_24h');
    const trainerRow = rows.find((r) => r['staff'] !== null)!;
    expect(trainerRow['template_args']).toMatchObject({
      counterpart_name: 'אבי כהן & רותי לוי',
      en_names: { counterpart_name: 'Avi Cohen & Ruti Levi' },
    });
    const stored = trainerRow['template_args'] as Json;
    const args = { ...stored, starts_at: T(stored['starts_at'] as string) } as never; // the inbox revives instants the same way
    const forTrainer = (language: 'he' | 'en') => render('reminder_24h' as TemplateKey, args, { language, form: 'masculine' }).body;
    expect(forTrainer('en')).toContain('Avi Cohen & Ruti Levi');
    expect(forTrainer('he')).toContain('אבי כהן & רותי לוי');
    // each partner's reminder names the trainer in both languages
    for (const m of [A, B]) {
      expect(rows.find((r) => r['member'] === m.memberId)!['template_args']).toMatchObject({
        counterpart_name: 'דנה לוי',
        en_names: { counterpart_name: 'Dana Levi' },
      });
    }
  });

  it('reader_language_switch_changes_inbox_names', async () => {
    await setStaffName(w.trainerA.staffId, DANA);
    const m = await newMember('he');
    const id = await book(m);
    await drain();
    expect((await noticesOf(m, 'member', id))[0]!['body']).toContain('דנה לוי');
    await setLanguage(m.accountId, 'en');
    const after = (await noticesOf(m, 'member', id))[0]!;
    expect(after['body']).toContain('Dana Levi');
    expect(after['body']).not.toContain('דנה לוי');
    await setLanguage(m.accountId, 'he');
    expect((await noticesOf(m, 'member', id))[0]!['body']).toContain('דנה לוי');
  });

  it('a notice stored without en_names still renders, Hebrew-first for every reader', async () => {
    await setStaffName(w.trainerA.staffId, DANA);
    const m = await newMember('en');
    const id = await book(m);
    await drain();
    const gone = await owner`
      update app.notification_inbox set template_args = template_args - 'en_names'
      where target_id = ${id}::uuid and template_key = 'appointment_booked_by_staff' returning id`;
    expect(gone).toHaveLength(1);
    const [notice] = await noticesOf(m, 'member', id);
    expect(notice!['body']).toContain('דנה לוי');
  });

  it('push_title_uses_recipient_language', async () => {
    await setStaffName(w.trainerA.staffId, DANA);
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
    const en = await newMember('en');
    const he = await newMember('he');
    const [enToken, heToken] = [await device(en.accountId), await device(he.accountId)];
    await book(en);
    await book(he);
    await drain();
    workerNow = BASE.add({ minutes: 5 });
    // the inbox rows carry the database's real clock; the push expiry reads the worker's
    await owner`update app.notification_inbox set created_at = ${workerNow.toString()}::timestamptz where branch_id = ${w.b.branchId}::uuid`;
    const t = new FakeTransport();
    expect(await dispatchPush(wdb, t, clock, randomUUID(), KEY, { branchId: w.b.branchId })).toMatchObject({ failed: 0 });
    const toEn = t.sent.find((s) => s.to === enToken)!;
    const toHe = t.sent.find((s) => s.to === heToken)!;
    expect(toEn.title).not.toMatch(HEBREW);
    expect(toEn.body).toContain('Dana Levi');
    expect(toEn.body).not.toMatch(HEBREW);
    expect(toHe.title).toMatch(HEBREW);
    expect(toHe.body).toContain('דנה לוי');
    expect(toHe.body).not.toContain('Dana Levi');
  });
});
