import { randomUUID } from 'node:crypto';
import { Temporal } from 'temporal-polyfill';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner, roleUrl } from '../../../tests/integration/db/support/db.js';
import { seedBranch, seedRegularHours, seedStaffActor, type Actor, type Branch } from '../../../tests/integration/db/support/fixtures.js';
import { createDb } from '../src/db/client.js';
import { processOutbox } from '../src/worker/outbox.js';
import { testApp, tokenFor } from './support/harness.js';

// D512d: the notice a staff member gets when a manager changes their email or home address. The change is made over HTTP; the
// worker runs as app_worker and writes the inbox row; the person reads it through their own inbox. Synthetic values only.

const { app, db } = testApp({ now: () => new Date() });
const wdb = createDb(roleUrl('app_worker_authenticator', 'local-only-worker'), { max: 2 });
const clock = async (): Promise<Temporal.Instant> => Temporal.Now.instant();

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Person = Actor & { staffId: string };

const EMAIL = 'notice.person@example.invalid';
const NEW_EMAIL = 'notice.changed@example.invalid';
const STREET = 'רחוב הרצל';
const NEW_ADDRESS = { city_code: 5000, street: STREET, house_number: '17' };

let b: Branch;
let manager: Person;

beforeAll(async () => {
  b = await seedBranch();
  await seedRegularHours(b);
  manager = (await seedStaffActor(b, 'manager', { write: true })) as Person;
  await owner`update app.outbox_events set state = 'processed', processed_at = now() where branch_id = ${b.branchId}::uuid`;
}, 120_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
  await wdb.$client.end({ timeout: 1 });
});

async function call(method: 'GET' | 'PATCH', actor: Actor, role: string, path: string, body?: Record<string, unknown>) {
  const headers: Record<string, string> = { authorization: `Bearer ${await tokenFor(actor)}`, 'x-acting-role': role };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET') headers['idempotency-key'] = randomUUID();
  const res = await app.request(`/api/v1/branches/${b.branchId}/${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, body: (await res.json()) as Json };
}

/** A trainer with an account, an email and no address. */
async function person(): Promise<Person> {
  const p = (await seedStaffActor(b, 'trainer', { write: true })) as Person;
  await owner`update app.staff_members set gender = 'female', birth_date = '1988-08-08'::date, email = ${EMAIL} where id = ${p.staffId}`;
  return p;
}

const change = async (p: Person, extra: Record<string, unknown>): Promise<Json> => {
  const [v] = await owner`select version::int as v from app.staff_members where id = ${p.staffId}`;
  const res = await call('PATCH', manager, 'manager', `staff/${p.staffId}/details`, { gender: 'female', birth_date: '1988-08-08', expected_version: v!['v'], ...extra });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body['data'] as Json;
};

const drain = () => processOutbox(wdb, clock, randomUUID(), 200, { branchId: b.branchId });
const noticesOf = (staffId: string) =>
  owner`select template_key, template_args, kind, target_kind, target_id::text as target, recipient_member_id::text as member
    from app.notification_inbox where recipient_staff_id = ${staffId}::uuid order by created_at, id`;

describe('the staff_contact_changed notice (D512d)', () => {
  it('a change of the email and the address writes one notice for the person: no arguments, the staff record as its target', async () => {
    const p = await person();
    await change(p, { email: NEW_EMAIL, home_address: NEW_ADDRESS });
    const r = await drain();
    expect(r.failed).toBe(0);
    const rows = await noticesOf(p.staffId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ template_key: 'staff_contact_changed', template_args: {}, kind: 'account', target_kind: 'staff', target: p.staffId, member: null });
  });

  it('the manager gets no notice of their own change', async () => {
    const p = await person();
    await change(p, { email: NEW_EMAIL });
    await drain();
    expect(await noticesOf(manager.staffId)).toHaveLength(0);
  });

  it('a replay of the event writes no second row', async () => {
    const p = await person();
    await change(p, { email: NEW_EMAIL });
    await drain();
    await owner`
      update app.outbox_events set state = 'pending', attempts = 0, lease_owner = null, lease_until = null, processed_at = null
       where aggregate_id = ${p.staffId}::uuid and event_kind = 'staff.contact_changed'`;
    const r = await drain();
    expect(r.failed).toBe(0);
    expect(await noticesOf(p.staffId)).toHaveLength(1);
  });

  it('two changes write two notices', async () => {
    const p = await person();
    await change(p, { email: NEW_EMAIL });
    await change(p, { home_address: NEW_ADDRESS });
    await drain();
    expect(await noticesOf(p.staffId)).toHaveLength(2);
  });

  it('a person whose account access is revoked gets none', async () => {
    const p = await person();
    await change(p, { email: NEW_EMAIL });
    await owner`update app.app_accounts set access_state = 'disabled' where id = ${p.accountId}`;
    const r = await drain();
    expect(r.failed).toBe(0);
    expect(await noticesOf(p.staffId)).toHaveLength(0);
  });

  it('neither the stored arguments, the event nor the rendered text hold the email or the street, and the person reads the notice', async () => {
    const p = await person();
    await change(p, { email: NEW_EMAIL, home_address: NEW_ADDRESS });
    await drain();
    const [row] = await noticesOf(p.staffId);
    const [event] = await owner`select payload from app.outbox_events where aggregate_id = ${p.staffId}::uuid and event_kind = 'staff.contact_changed'`;
    for (const stored of [JSON.stringify(row!['template_args']), JSON.stringify(event!['payload'])]) {
      expect(stored).not.toContain('example.invalid');
      expect(stored).not.toContain(STREET);
    }
    const he = await call('GET', p, 'trainer', 'me/notifications');
    expect(he.status, JSON.stringify(he.body)).toBe(200);
    const item = (he.body['data'] as Json[]).find((n) => n['target']?.['id'] === p.staffId);
    expect(item).toMatchObject({ kind: 'account', target: { kind: 'staff', id: p.staffId }, read_at: null });
    expect(item!['title']).toBe('פרטי הקשר שלך עודכנו');
    expect(item!['body']).toBe('האימייל או כתובת המגורים שלך עודכנו על ידי מנהל. ניתן לראות אותם בהגדרות.');
    const text = JSON.stringify(item);
    expect(text).not.toContain('example.invalid');
    expect(text).not.toContain(STREET);

    await owner`update app.app_accounts set preferred_language = 'en' where id = ${p.accountId}`;
    const en = await call('GET', p, 'trainer', 'me/notifications');
    const itemEn = (en.body['data'] as Json[]).find((n) => n['target']?.['id'] === p.staffId);
    expect(itemEn).toMatchObject({ title: 'Your contact details were updated', body: 'A manager updated your email or home address. You can see them in Settings.' });
  });
});
