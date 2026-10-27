import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedBranch, seedPeriod, seedRegularHours, seedStaffActor, seedType, seedMemberActor, type Actor } from '../../../tests/integration/db/support/fixtures.js';
import { addProfile, addWindow, type Person } from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';

// Plan 22, Task 5: the observances route over HTTP against the real database (D212). Display data only: every signed-in
// role may read it, and it never touches availability.

const { app, db } = testApp({ now: () => new Date('2026-09-01T06:00:00Z') });

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };

let branchId: string;
let trainer: Person;
let manager: Person;
let receptionist: Person;
let member: Actor;
let typeId: string;

beforeAll(async () => {
  const b = await seedBranch();
  branchId = b.branchId;
  await seedRegularHours(b);
  typeId = await seedType(b, 'trainer_session', 60);
  trainer = (await seedStaffActor(b, 'trainer', { write: true })) as Person;
  manager = (await seedStaffActor(b, 'manager', { write: true })) as Person;
  receptionist = (await seedStaffActor(b, 'receptionist', { write: true })) as Person;
  member = await seedMemberActor(b);
  const prof = await addProfile(b, trainer.staffId, 'trainer');
  // Monday 2026-09-21 is Yom Kippur; Monday 2026-10-12 is a plain Monday. Same hours on both: 08:00-12:00 (UTC+3).
  for (const [sunday, monday] of [['2026-09-20', '2026-09-21'], ['2026-10-11', '2026-10-12']] as const) {
    const period = await seedPeriod(b, prof, sunday, { state: 'published_locked' });
    await addWindow(b, period, trainer.staffId, `${monday}T08:00:00+03:00`, `${monday}T12:00:00+03:00`);
  }
}, 120_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

async function get(actor: Actor | undefined, role: string | null, path: string): Promise<Res> {
  const headers: Record<string, string> = {};
  if (actor !== undefined) headers['authorization'] = `Bearer ${await tokenFor(actor)}`;
  if (role !== null) headers['x-acting-role'] = role;
  const res = await app.request(`/api/v1${path}`, { headers });
  return { status: res.status, body: (await res.json()) as Json };
}
const range = (from: string, to: string) => `/observances?from=${from}&to=${to}`;
const keys = (r: Res) => (r.body['data']['observances'] as Json[]).map((o) => o['key']);

describe('GET /observances', () => {
  it('returns a span that starts before the range (Chanukah)', async () => {
    const res = await get(manager, 'manager', range('2026-12-07', '2026-12-13'));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const chanukah = (res.body['data']['observances'] as Json[]).find((o) => o['key'] === 'chanukah');
    expect(chanukah).toMatchObject({ starts_on: '2026-12-05', shift: 'none' });
  });

  it('returns the October 7 memorial day moved later in 2028', async () => {
    const res = await get(manager, 'manager', range('2028-10-09', '2028-10-21'));
    expect(res.status).toBe(200);
    const row = (res.body['data']['observances'] as Json[]).find((o) => o['key'] === 'oct7_memorial');
    expect(row).toMatchObject({ starts_on: '2028-10-15', ends_on: '2028-10-15', shift: 'later' });
  });

  it('never returns Shushan Purim, and orders by start then key', async () => {
    const res = await get(manager, 'manager', range('2026-01-01', '2026-12-31'));
    expect(res.status).toBe(200);
    const rows = res.body['data']['observances'] as Json[];
    expect(rows.map((o) => o['key'])).not.toContain('shushan_purim');
    const sorted = [...rows].sort((a, b) => (a['starts_on'] < b['starts_on'] ? -1 : a['starts_on'] > b['starts_on'] ? 1 : a['key'] < b['key'] ? -1 : 1));
    expect(rows).toEqual(sorted);
    expect(Object.keys(rows[0]!).sort()).toEqual(['ends_on', 'key', 'shift', 'show_hebrew_date', 'starts_on']);
  });

  it('every signed-in role gets 200 and an unauthenticated caller gets 401', async () => {
    for (const [who, role] of [[member, 'member'], [trainer, 'trainer'], [receptionist, 'receptionist']] as const) {
      const res = await get(who, role, range('2026-12-07', '2026-12-13'));
      expect(res.status, role).toBe(200);
      expect(keys(res)).toContain('chanukah');
    }
    expect((await get(undefined, null, range('2026-12-07', '2026-12-13'))).status).toBe(401);
  });

  it('rejects a bad date, a reversed range and a range over 400 days with 400 INVALID_REQUEST', async () => {
    const bad = [
      range('2026-13-01', '2026-12-31'),
      range('2026-02-30', '2026-03-05'),
      range('yesterday', '2026-12-31'),
      '/observances?from=2026-01-01',
      range('2026-12-31', '2026-12-30'),
      range('2026-01-01', '2027-02-05'), // 401 days inclusive
    ];
    for (const path of bad) {
      const res = await get(manager, 'manager', path);
      expect(res.status, path).toBe(400);
      expect(res.body['code'], path).toBe('INVALID_REQUEST');
    }
    // 400 days inclusive is allowed
    expect((await get(manager, 'manager', range('2026-01-01', '2027-02-04'))).status).toBe(200);
  });

  it('returns an empty list outside the generated range', async () => {
    const res = await get(manager, 'manager', range('2031-01-01', '2031-12-31'));
    expect(res.status).toBe(200);
    expect(res.body['data']).toEqual({ observances: [] });
  });
});

describe('observances never change availability (Review Focus 5)', () => {
  // The table cannot be emptied inside a request (each request has its own transaction), so the day is compared with a
  // plain Monday that has the same hours and the same window: Yom Kippur must offer exactly the same local slots.
  const slots = async (monday: string) => {
    const q = new URLSearchParams({
      provider_staff_id: trainer.staffId,
      appointment_type_id: typeId,
      from: `${monday}T00:00:00+03:00`,
      to: `${monday}T23:59:00+03:00`,
    });
    const res = await get(manager, 'manager', `/branches/${branchId}/availability?${q.toString()}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return (res.body['data']['free_windows'] as Json[]).map((w) => [String(w['starts_at']).slice(11), String(w['ends_at']).slice(11)]);
  };

  it('Yom Kippur 2026-09-21 offers the same slots as a plain Monday with the same hours', async () => {
    expect((await get(manager, 'manager', range('2026-09-21', '2026-09-21'))).body['data']['observances'].map((o: Json) => o['key'])).toContain('yom_kippur');
    const holiday = await slots('2026-09-21');
    expect(holiday.length).toBeGreaterThan(0);
    expect(holiday).toEqual(await slots('2026-10-12'));
  });
});
