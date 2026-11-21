import { randomUUID } from 'node:crypto';
import { Temporal } from 'temporal-polyfill';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { owner, roleUrl } from '../../../tests/integration/db/support/db.js';
import { nextClientNumber, seedMemberActor, seedPackage, type Actor } from '../../../tests/integration/db/support/fixtures.js';
import { en as enCatalog } from '../../../packages/strings/src/catalog.en.js';
import { he as heCatalog } from '../../../packages/strings/src/catalog.he.js';
import { createDb } from '../src/db/client.js';
import { processOutbox } from '../src/worker/outbox.js';
import { emitDueReminders } from '../src/worker/reminders.js';
import { addWindow, assignTrainer, at, seedBookingWorld, type BookingWorld, type MemberPerson } from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';

// D466, Task 4: a person with no name (registered by reception without one) reads as the catalog fallback everywhere, never
// as an empty row or a crash, and an ABSENT person (a session without a partner) stays null. The nameless member is seeded as
// the database owner: the API still asks for a name until the details form lands. Synthetic data only.

let apiNow = '2027-01-03T06:30:00Z';
const { app, db } = testApp({ now: () => new Date(apiNow) });
const wdb = createDb(roleUrl('app_worker_authenticator', 'local-only-worker'), { max: 6 });
const BASE = Temporal.Instant.from('2027-01-03T06:40:00Z');
let workerNow = BASE;
const clock = async (): Promise<Temporal.Instant> => workerNow;

let w: BookingWorld;
let m: MemberPerson;
let apptId: string;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const NO_NAME_HE = heCatalog['person.noName'] as string;
const NO_NAME_EN = enCatalog['person.noName'];
const WED = '2027-01-06';

async function http(method: string, path: string, actor: Actor, role: string, body?: Json): Promise<{ status: number; body: Json }> {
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
const ok = (res: { status: number; body: Json }, status = 200): Json => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body['data'] as Json;
};
const setLanguage = (accountId: string, language: 'he' | 'en') =>
  owner`update app.app_accounts set preferred_language = ${language} where id = ${accountId}::uuid`;

beforeAll(async () => {
  w = await seedBookingWorld();
  await owner`update app.outbox_events set state = 'processed', processed_at = now() where branch_id = ${w.b.branchId}::uuid`;
  await addWindow(w.b, w.perA1, w.trainerA.staffId, at(WED, '08:00'), at(WED, '22:00'));
  m = (await seedMemberActor(w.b)) as MemberPerson;
  // A customer with no name at all: a new row may have none (an update may not clear a name, so the member is repointed).
  const customerId = randomUUID();
  await owner.begin(async (tx) => {
    await tx`insert into app.customers (id, organization_id) values (${customerId}::uuid, ${w.b.orgId}::uuid)`;
    await tx`
      insert into app.customer_numbers (organization_id, customer_id, client_number)
      values (${w.b.orgId}::uuid, ${customerId}::uuid, ${nextClientNumber()})`;
    await tx`update app.member_records set customer_id = ${customerId}::uuid where id = ${m.memberId}::uuid`;
  });
  await assignTrainer(w.b, m.memberId, w.trainerA.staffId);
  await seedPackage(w.b, m.memberId, { count: 3 });
  apptId = ok(
    await http('POST', '/appointments', w.manager, 'manager', {
      member_id: m.memberId,
      provider_staff_id: w.trainerA.staffId,
      appointment_type_id: w.typeT,
      starts_at: at(WED, '10:00'),
    }),
    201,
  )['id'] as string;
}, 180_000);
afterEach(async () => {
  await setLanguage(w.manager.accountId, 'he');
});
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
  await wdb.$client.end({ timeout: 1 });
});

describe('nameless member in list, appointment read and rendered notice', () => {
  it('the member row has no name at all', async () => {
    const [row] = await owner`
      select c.name_he, c.name_en, c.display_name from app.member_records r join app.customers c on c.id = r.customer_id
      where r.id = ${m.memberId}::uuid`;
    expect(row).toMatchObject({ name_he: null, name_en: null, display_name: null });
  });

  it('GET members gives the fallback, in the viewer language', async () => {
    const list = async () => (ok(await http('GET', '/members?limit=100', w.manager, 'manager')) as Json[]).find((r) => r['id'] === m.memberId);
    expect((await list())!['display_name']).toBe(NO_NAME_HE);
    await setLanguage(w.manager.accountId, 'en');
    expect((await list())!['display_name']).toBe(NO_NAME_EN);
  });

  it('the appointment read carries the fallback, and an absent partner stays null', async () => {
    const rows = ok(await http('GET', '/appointments?view=all', w.manager, 'manager')) as Json[];
    const a = rows.find((r) => r['id'] === apptId)!;
    expect(a['member']['display_name']).toBe(NO_NAME_HE);
    expect(a['partner_display_name']).toBeNull();
    await setLanguage(w.manager.accountId, 'en');
    const en = (ok(await http('GET', '/appointments?view=all', w.manager, 'manager')) as Json[]).find((r) => r['id'] === apptId)!;
    expect(en['member']['display_name']).toBe(NO_NAME_EN);
    expect(en['partner_display_name']).toBeNull();
  });

  it('a rendered notice to the trainer contains the fallback and the worker does not throw', async () => {
    const run = () => processOutbox(wdb, clock, randomUUID(), 50, { branchId: w.b.branchId });
    for (let i = 0; i < 3; i++) expect(await run()).toMatchObject({ failed: 0 });
    workerNow = Temporal.Instant.from(at(WED, '10:00')).subtract({ hours: 24 }).add({ seconds: 30 });
    expect(await emitDueReminders(wdb, clock, randomUUID(), 50, { branchId: w.b.branchId })).toMatchObject({ failed: 0 });
    for (let i = 0; i < 3; i++) expect(await run()).toMatchObject({ failed: 0 });
    const rows = await owner`
      select template_args from app.notification_inbox
      where target_id = ${apptId}::uuid and template_key = 'reminder_24h' and recipient_staff_id = ${w.trainerA.staffId}::uuid`;
    expect(rows).toHaveLength(1);
    expect(rows[0]!['template_args']).toMatchObject({ counterpart_name: NO_NAME_HE });
    apiNow = '2027-01-05T12:00:00Z'; // after the reminder's stamp
    const notices = ok(await http('GET', '/me/notifications?limit=50', w.trainerA, 'trainer')) as Json[];
    const n = notices.find((x) => x['target']?.id === apptId && String(x['body']).includes(NO_NAME_HE));
    expect(n, JSON.stringify(notices.map((x) => x['body']))).toBeDefined();
  });
});

describe('the SQL fallback is the catalog text', () => {
  it('SQL fallback equals person.noName in both catalogs', async () => {
    const [r] = await owner`select app.name_in(null, null, 'he') as he, app.name_in(null, null, 'en') as en`;
    expect(r).toEqual({ he: NO_NAME_HE, en: NO_NAME_EN });
  });
});
