import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import type { Actor } from '../../../tests/integration/db/support/fixtures.js';
import { seedBookingWorld, type BookingWorld } from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';

// Plan 7, Task 5: the own trainer's notice and WhatsApp contact settings over HTTP, against the real database.
// Time is pinned to Monday 2027-01-04 04:00 local so the notice decides which of the trainer's Monday windows are offered.

const { app, db } = testApp({ now: () => new Date('2027-01-04T02:00:00Z') });
let w: BookingWorld; // trainer A has a notice of 6 h (version 1) and member A; trainer B has no notice row
let w2: BookingWorld; // a second world for the other tests

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };

beforeAll(async () => {
  w = await seedBookingWorld();
  w2 = await seedBookingWorld();
}, 120_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

async function send(
  world: BookingWorld,
  method: 'GET' | 'PUT' | 'PATCH',
  actor: Actor,
  role: string,
  path: string,
  body?: Record<string, unknown>,
  query = '',
): Promise<Res> {
  const headers: Record<string, string> = { authorization: `Bearer ${await tokenFor(actor)}`, 'x-acting-role': role };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET') headers['idempotency-key'] = randomUUID();
  const res = await app.request(`/api/v1/branches/${world.b.branchId}/${path}${query}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as Json };
}

function expectProblem(res: Res, status: number, code: string): void {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  expect(res.body['code']).toBe(code);
}

const putNotice = (world: BookingWorld, actor: Actor, role: string, prof: string, body: Record<string, unknown>) =>
  send(world, 'PUT', actor, role, `providers/${prof}/trainer-settings`, body);
const patchContact = (world: BookingWorld, actor: Actor, role: string, prof: string, body: Record<string, unknown>) =>
  send(world, 'PATCH', actor, role, `providers/${prof}/contact-preferences`, body);

const WEEK = '?from=2027-01-02T22:00:00Z&to=2027-01-09T22:00:00Z';
const memberView = (world: BookingWorld) =>
  send(
    world,
    'GET',
    world.mA,
    'member',
    'availability',
    undefined,
    `${WEEK}&provider_staff_id=${world.trainerA.staffId}&appointment_type_id=${world.typeT}`,
  );

async function noticeRow(world: BookingWorld, staffId: string) {
  const [row] = await owner`
    select min_notice_hours::int as hours, version::int as version
    from app.trainer_settings where organization_id = ${world.b.orgId} and staff_id = ${staffId}`;
  return row;
}
async function profileRow(profId: string) {
  const [row] = await owner`
    select whatsapp_opt_in, whatsapp_phone_e164 as phone, version::int as version
    from app.provider_profiles where id = ${profId}`;
  return row;
}

describe('PUT trainer-settings', () => {
  it('trainer_sets_notice_then_member_sees_it', async () => {
    // notice 6 h at Monday 04:00 local: Monday's 08:00-12:00 window is offered from 10:00 local (08:00Z)
    const before = await memberView(w);
    expect(before.status, JSON.stringify(before.body)).toBe(200);
    expect(before.body['data']['eligibility']['min_notice_hours']).toBe(6);
    expect(before.body['data']['free_windows'].some((f: Json) => String(f['starts_at']).startsWith('2027-01-04'))).toBe(true);

    const res = await putNotice(w, w.trainerA, 'trainer', w.profA, { min_notice_hours: 12, expected_version: 1 });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toEqual({ min_notice_hours: 12, version: 2 });
    expect(await noticeRow(w, w.trainerA.staffId)).toMatchObject({ hours: 12, version: 2 });

    // 12 h puts the first start at 16:00 local, after Monday's windows
    const after = await memberView(w);
    expect(after.body['data']['eligibility']['min_notice_hours']).toBe(12);
    expect(after.body['data']['free_windows'].filter((f: Json) => String(f['starts_at']).startsWith('2027-01-04'))).toEqual([]);
  });

  it('notice_out_of_range_rejected', async () => {
    for (const hours of [5, 37]) {
      expectProblem(
        await putNotice(w2, w2.trainerA, 'trainer', w2.profA, { min_notice_hours: hours, expected_version: 1 }),
        422,
        'NOTICE_OUT_OF_RANGE',
      );
    }
    expect(await noticeRow(w2, w2.trainerA.staffId)).toMatchObject({ hours: 6, version: 1 });
    // the bounds themselves are fine
    expect((await putNotice(w2, w2.trainerA, 'trainer', w2.profA, { min_notice_hours: 36, expected_version: 1 })).status).toBe(200);
    expect((await putNotice(w2, w2.trainerA, 'trainer', w2.profA, { min_notice_hours: 6, expected_version: 2 })).status).toBe(200);
    // not an integer, or an unknown field: a malformed request
    expectProblem(await putNotice(w2, w2.trainerA, 'trainer', w2.profA, { min_notice_hours: 7.5, expected_version: 3 }), 400, 'INVALID_REQUEST');
    expectProblem(
      await putNotice(w2, w2.trainerA, 'trainer', w2.profA, { min_notice_hours: 8, expected_version: 3, extra: 1 }),
      400,
      'INVALID_REQUEST',
    );
  });

  it('notice_creates_when_absent', async () => {
    // trainer B has no row: no expected_version creates it at version 1
    expect(await noticeRow(w, w.trainerB.staffId)).toBeUndefined();
    const created = await putNotice(w, w.trainerB, 'trainer', w.profB, { min_notice_hours: 10 });
    expect(created.status, JSON.stringify(created.body)).toBe(200);
    expect(created.body['data']).toEqual({ min_notice_hours: 10, version: 1 });
    // creating again without a version, or with a stale one, changes nothing
    expectProblem(await putNotice(w, w.trainerB, 'trainer', w.profB, { min_notice_hours: 11 }), 409, 'VERSION_CONFLICT');
    expectProblem(await putNotice(w, w.trainerB, 'trainer', w.profB, { min_notice_hours: 11, expected_version: 5 }), 409, 'VERSION_CONFLICT');
    expect(await noticeRow(w, w.trainerB.staffId)).toMatchObject({ hours: 10, version: 1 });
    // a version for a row that does not exist is a conflict as well
    expectProblem(await putNotice(w2, w2.trainerB, 'trainer', w2.profB, { min_notice_hours: 11, expected_version: 1 }), 409, 'VERSION_CONFLICT');
    expect(await noticeRow(w2, w2.trainerB.staffId)).toBeUndefined();
  });

  it('notice_stale_version_conflict', async () => {
    const before = await noticeRow(w2, w2.trainerA.staffId);
    expectProblem(await putNotice(w2, w2.trainerA, 'trainer', w2.profA, { min_notice_hours: 9, expected_version: 99 }), 409, 'VERSION_CONFLICT');
    expect(await noticeRow(w2, w2.trainerA.staffId)).toEqual(before);
  });

  it('manager_cannot_set_trainer_notice', async () => {
    const before = await noticeRow(w2, w2.trainerA.staffId);
    expectProblem(await putNotice(w2, w2.manager, 'manager', w2.profA, { min_notice_hours: 9, expected_version: 1 }), 403, 'FORBIDDEN');
    expectProblem(await putNotice(w2, w2.receptionist, 'receptionist', w2.profA, { min_notice_hours: 9, expected_version: 1 }), 403, 'FORBIDDEN');
    // another trainer's profile
    expectProblem(await putNotice(w2, w2.trainerB, 'trainer', w2.profA, { min_notice_hours: 9, expected_version: 1 }), 403, 'FORBIDDEN');
    expect(await noticeRow(w2, w2.trainerA.staffId)).toEqual(before);
  });

  it('consultant_profile_has_no_trainer_settings', async () => {
    expectProblem(await putNotice(w2, w2.consultant, 'consultant', w2.profC, { min_notice_hours: 9 }), 403, 'FORBIDDEN');
    expectProblem(await putNotice(w2, w2.trainerA, 'trainer', w2.profC, { min_notice_hours: 9 }), 403, 'FORBIDDEN');
    expectProblem(await putNotice(w2, w2.trainerA, 'trainer', randomUUID(), { min_notice_hours: 9 }), 404, 'NOT_FOUND');
  });
});

describe('PATCH contact-preferences', () => {
  it('contact_opt_in_needs_valid_phone', async () => {
    expect(await profileRow(w2.profB)).toMatchObject({ whatsapp_opt_in: false, phone: null, version: 1 });
    // opt-in with no phone, or with a phone outside ^\+[1-9][0-9]{1,14}$
    for (const phone of [undefined, '0501234567', '+0123456', '+972 50 123', '+1234567890123456']) {
      const body: Record<string, unknown> = { whatsapp_opt_in: true, expected_version: 1 };
      if (phone !== undefined) body['whatsapp_phone_e164'] = phone;
      expectProblem(await patchContact(w2, w2.trainerB, 'trainer', w2.profB, body), 400, 'PHONE_INVALID');
    }
    // a bad phone is refused when opting out too
    expectProblem(
      await patchContact(w2, w2.trainerB, 'trainer', w2.profB, { whatsapp_opt_in: false, whatsapp_phone_e164: 'abc', expected_version: 1 }),
      400,
      'PHONE_INVALID',
    );
    expect(await profileRow(w2.profB)).toMatchObject({ whatsapp_opt_in: false, phone: null, version: 1 });
    // an unknown field is a malformed request
    expectProblem(
      await patchContact(w2, w2.trainerB, 'trainer', w2.profB, { whatsapp_opt_in: false, expected_version: 1, opted_in: true }),
      400,
      'INVALID_REQUEST',
    );
  });

  it('contact_opt_in_then_member_contact_uses_trainer', async () => {
    const path = `appointments/${w2.appts.bOne}/contact`;
    expect((await send(w2, 'GET', w2.mB, 'member', path)).body['data']).toMatchObject({ destination: 'branch' });

    const on = await patchContact(w2, w2.trainerB, 'trainer', w2.profB, {
      whatsapp_opt_in: true,
      whatsapp_phone_e164: '+972501112233',
      expected_version: 1,
    });
    expect(on.status, JSON.stringify(on.body)).toBe(200);
    expect(on.body['data']).toEqual({ whatsapp_opt_in: true, whatsapp_phone_e164: '+972501112233', version: 2 });
    const after = await send(w2, 'GET', w2.mB, 'member', path);
    expect(after.body['data']).toEqual({ destination: 'trainer', whatsapp_url: 'https://wa.me/972501112233' });

    // opting out without a phone keeps the stored number; the member is back on the branch number
    const off = await patchContact(w2, w2.trainerB, 'trainer', w2.profB, { whatsapp_opt_in: false, expected_version: 2 });
    expect(off.status, JSON.stringify(off.body)).toBe(200);
    expect(off.body['data']).toEqual({ whatsapp_opt_in: false, whatsapp_phone_e164: '+972501112233', version: 3 });
    expect((await send(w2, 'GET', w2.mB, 'member', path)).body['data']).toMatchObject({ destination: 'branch' });

    // opting back in with no phone reuses the stored one
    const again = await patchContact(w2, w2.trainerB, 'trainer', w2.profB, { whatsapp_opt_in: true, expected_version: 3 });
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect(again.body['data']).toEqual({ whatsapp_opt_in: true, whatsapp_phone_e164: '+972501112233', version: 4 });
  });

  it('contact_stale_version_conflict', async () => {
    const before = await profileRow(w.profB);
    expectProblem(
      await patchContact(w, w.trainerB, 'trainer', w.profB, {
        whatsapp_opt_in: true,
        whatsapp_phone_e164: '+972509998877',
        expected_version: 7,
      }),
      409,
      'VERSION_CONFLICT',
    );
    expect(await profileRow(w.profB)).toEqual(before);
  });

  it('contact_is_the_own_trainers_only', async () => {
    const body = { whatsapp_opt_in: true, whatsapp_phone_e164: '+972509998877', expected_version: 1 };
    expectProblem(await patchContact(w, w.manager, 'manager', w.profB, body), 403, 'FORBIDDEN');
    expectProblem(await patchContact(w, w.trainerA, 'trainer', w.profB, body), 403, 'FORBIDDEN');
    expectProblem(await patchContact(w, w.consultant, 'consultant', w.profC, body), 403, 'FORBIDDEN');
  });
});
