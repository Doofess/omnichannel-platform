import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  bookTrainerSession,
  seedMemberActor,
  seedPackage,
  type Actor,
} from '../../../tests/integration/db/support/fixtures.js';
import { addWindow, assignTrainer, at, seedBookingWorld, type BookingWorld } from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';

// Plan 27, Task 1: /availability also returns offered_starts, the start times the free windows can serve.

const nowIso = '2027-01-03T06:00:00Z'; // Sunday 08:00 local
const { app, db } = testApp({ now: () => new Date(nowIso) });
let w: BookingWorld;

beforeAll(async () => {
  w = await seedBookingWorld();
}, 120_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function avail(actor: Actor, role: string, q: Record<string, string>): Promise<Json> {
  const headers = { authorization: `Bearer ${await tokenFor(actor)}`, 'x-acting-role': role };
  const qs = new URLSearchParams(q).toString();
  const res = await app.request(`/api/v1/branches/${w.b.branchId}/availability?${qs}`, { headers });
  expect(res.status).toBe(200);
  return ((await res.json()) as Json)['data'] as Json;
}

/** Independent derivation: every :00/:30 start (whole-hour zone offsets) whose duration fits a window. */
function expectedStarts(freeWindows: Json[], minutes: number): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const f of freeWindows) {
    const end = Date.parse(f['ends_at']);
    for (let t = Date.parse(f['starts_at']); t + minutes * 60_000 <= end; t += 30 * 60_000) {
      if (t % (30 * 60_000) === 0) out.push([new Date(t).toISOString().replace('.000Z', 'Z'), f['state']]);
    }
  }
  return out.sort((a, b) => a[0].localeCompare(b[0]));
}

describe('GET /availability: offered_starts', () => {
  it('staff: offered_starts equals the starts of free_windows (draft and published)', async () => {
    const d = await avail(w.manager, 'manager', {
      from: '2027-01-02T22:00:00Z',
      to: '2027-01-16T22:00:00Z',
      provider_staff_id: w.trainerA.staffId,
      appointment_type_id: w.typeT,
    });
    const states = new Set((d['free_windows'] as Json[]).map((f) => f['state']));
    expect(states).toEqual(new Set(['published_locked', 'draft']));
    expect(d['offered_starts'].length).toBeGreaterThan(0);
    expect(d['offered_starts'].map((s: Json) => [s['starts_at'], s['state']])).toEqual(
      expectedStarts(d['free_windows'], d['duration_minutes']),
    );
    for (const s of d['offered_starts']) {
      const win = (d['free_windows'] as Json[]).find(
        (f) => f['period_id'] === s['period_id'] && f['starts_at'] <= s['starts_at'] && s['starts_at'] < f['ends_at'],
      );
      expect(win).toBeDefined();
      if (win!['window_id'] !== undefined) expect(s['window_id']).toBe(win!['window_id']);
      else expect(s).not.toHaveProperty('window_id');
    }
  });

  it('member: offered_starts respects the notice and only funded dates', async () => {
    const m = await seedMemberActor(w.b);
    await assignTrainer(w.b, m.memberId, w.trainerA.staffId);
    await seedPackage(w.b, m.memberId, { count: 5, expiresOn: '2027-01-04' }); // Monday, inclusive
    const d = await avail(m, 'member', {
      from: '2027-01-02T22:00:00Z',
      to: '2027-01-09T22:00:00Z',
      provider_staff_id: w.trainerA.staffId,
      appointment_type_id: w.typeT,
    });
    const starts: string[] = d['offered_starts'].map((s: Json) => s['starts_at']);
    expect(starts.length).toBeGreaterThan(0);
    expect(starts.every((s) => s >= '2027-01-03T12:00:00Z')).toBe(true); // now + 6 h
    expect(starts.every((s) => s < '2027-01-04T22:00:00Z')).toBe(true); // nothing after Monday local
    expect(starts).toEqual([...starts].sort());
    expect(starts).toEqual(expectedStarts(d['free_windows'], 60).map((x) => x[0]));
  });

  it("move: the appointment's own time is offered with exclude_appointment_id", async () => {
    const THU = '2027-01-07';
    const m = await seedMemberActor(w.b);
    const pkg = await seedPackage(w.b, m.memberId, { count: 3 });
    const win = await addWindow(w.b, w.perA1, w.trainerA.staffId, at(THU, '09:00'), at(THU, '13:00'));
    const appt = await bookTrainerSession(owner, w.b, {
      packageId: pkg, memberId: m.memberId, staffId: w.trainerA.staffId, profileId: w.profA, typeId: w.typeT,
      periodId: w.perA1, startsAt: at(THU, '10:00'), minutes: 60, accountId: w.trainerA.accountId, windowId: win,
    });
    const q = {
      from: '2027-01-06T22:00:00Z',
      to: '2027-01-07T22:00:00Z',
      provider_staff_id: w.trainerA.staffId,
      appointment_type_id: w.typeT,
    };
    const own = '2027-01-07T08:00:00Z'; // 10:00 local
    const without = await avail(w.manager, 'manager', q);
    expect(without['offered_starts'].map((s: Json) => s['starts_at'])).not.toContain(own);
    const moved = await avail(w.manager, 'manager', { ...q, exclude_appointment_id: appt });
    expect(moved['offered_starts'].map((s: Json) => s['starts_at'])).toContain(own);
  });

  it('no notice configured: offered_starts is empty', async () => {
    const d = await avail(w.mB, 'member', {
      from: '2027-01-02T22:00:00Z',
      to: '2027-01-09T22:00:00Z',
      provider_staff_id: w.trainerB.staffId,
      appointment_type_id: w.typeT,
    });
    expect(d['eligibility']['reason_codes']).toContain('NOTICE_NOT_CONFIGURED');
    expect(d['free_windows']).toEqual([]);
    expect(d['offered_starts']).toEqual([]);
  });

  // D407: a trainer who is also a receptionist gives a tour; the member's offered times leave that time out.
  it('member: a time the trainer gives a tour is not offered', async () => {
    const MON = '2027-01-04';
    const m = await seedMemberActor(w.b);
    await assignTrainer(w.b, m.memberId, w.trainerA.staffId);
    await seedPackage(w.b, m.memberId, { count: 5 });
    const q = {
      from: '2027-01-03T22:00:00Z',
      to: '2027-01-04T22:00:00Z',
      provider_staff_id: w.trainerA.staffId,
      appointment_type_id: w.typeT,
    };
    const startsOf = async (): Promise<string[]> =>
      (await avail(m, 'member', q))['offered_starts'].map((s: Json) => s['starts_at']);
    const before = await startsOf();
    // the Monday window is 08:00-12:00 local with 08:00-09:00 booked: 09:00 to 11:00 local are offered
    expect(before).toEqual(['2027-01-04T07:00:00Z', '2027-01-04T07:30:00Z', '2027-01-04T08:00:00Z', '2027-01-04T08:30:00Z', '2027-01-04T09:00:00Z']);
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${w.b.orgId}, ${w.b.branchId}, ${w.trainerA.staffId}, 'receptionist', true, true)`;
    try {
      await owner`
        insert into app.tours (organization_id, branch_id, giver_staff_id, starts_at, ends_at, guest_name, guest_phone_e164,
                               created_by_account_id, created_by_staff_id, created_by_role)
        values (${w.b.orgId}, ${w.b.branchId}, ${w.trainerA.staffId}, ${at(MON, '10:00')}::timestamptz,
                ${at(MON, '10:10')}::timestamptz, 'Synthetic Guest', '+972500000407',
                ${w.trainerA.accountId}, ${w.trainerA.staffId}, 'receptionist')
        returning id`;
      // 09:30 and 10:00 local would overlap the 10:00-10:10 tour; 09:00, 10:30 and 11:00 stay offered
      expect(await startsOf()).toEqual(['2027-01-04T07:00:00Z', '2027-01-04T08:30:00Z', '2027-01-04T09:00:00Z']);
    } finally {
      // leave nothing behind for the tests that share this trainer
      await owner`update app.tours
                   set status = 'cancelled', cancelled_at = now(), cancelled_by_staff_id = ${w.trainerA.staffId}::uuid, cancel_reason = 'other'
                   where giver_staff_id = ${w.trainerA.staffId}::uuid and guest_phone_e164 = '+972500000407' and status = 'confirmed'`;
      await owner`update app.staff_role_grants set revoked_at = now()
                  where staff_id = ${w.trainerA.staffId}::uuid and role = 'receptionist' and revoked_at is null`;
    }
  });
});
