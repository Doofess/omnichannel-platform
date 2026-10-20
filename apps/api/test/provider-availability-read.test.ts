import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import { seedBranch, seedRegularHours, seedStaffActor, seedPeriod, type Actor } from '../../../tests/integration/db/support/fixtures.js';
import { addProfile, addTemplate, addWindow, at, SUNDAY, type Person } from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';

// Plan 7, Task 3: the provider availability read routes, over HTTP, against the real database.

const { app, db } = testApp();

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };

let branchId: string;
let trainerA: Person;
let trainerB: Person;
let consultant: Person;
let receptionist: Person;
let manager: Person;
let profA: string;
let profB: string;
let profC: string;
let draftB: string;
let publishedB: string;
const DRAFT_SUNDAY = '2027-01-10';
const RANGE = { starts_on: '2027-01-03', ends_on: '2027-01-17' };

beforeAll(async () => {
  const b = await seedBranch();
  branchId = b.branchId;
  await seedRegularHours(b);
  const staff = (role: 'trainer' | 'consultant' | 'receptionist' | 'manager') =>
    seedStaffActor(b, role, { write: true }) as Promise<Person>;
  trainerA = await staff('trainer');
  trainerB = await staff('trainer');
  consultant = await staff('consultant');
  receptionist = await staff('receptionist');
  manager = await staff('manager');
  profA = await addProfile(b, trainerA.staffId, 'trainer');
  profB = await addProfile(b, trainerB.staffId, 'trainer');
  profC = await addProfile(b, consultant.staffId, 'consultant');
  // B: a saved template, a published week with one window, and a draft week whose template window starts before opening
  await addTemplate(b, profB, 'weekly', [[1, '05:00', '07:00']]);
  publishedB = await seedPeriod(b, profB, SUNDAY, { state: 'published_locked' });
  await addWindow(b, publishedB, trainerB.staffId, at('2027-01-04', '08:00'), at('2027-01-04', '12:00'));
  draftB = await seedPeriod(b, profB, DRAFT_SUNDAY);
  await addTemplate(b, profC, 'weekly_ahead', [[2, '10:00', '12:00']]);
  await owner`insert into app.trainer_settings (organization_id, staff_id, min_notice_hours) values (${b.orgId}, ${trainerA.staffId}, 8)`;
  await owner`update app.provider_profiles set whatsapp_opt_in = true, whatsapp_phone_e164 = '+972501234567' where id = ${profA}`;
}, 120_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

async function get(actor: Actor, role: string, profile: string, path: string, query: Record<string, string> = {}): Promise<Res> {
  const qs = new URLSearchParams(query).toString();
  const res = await app.request(`/api/v1/branches/${branchId}/providers/${profile}/${path}${qs === '' ? '' : `?${qs}`}`, {
    headers: { authorization: `Bearer ${await tokenFor(actor)}`, 'x-acting-role': role },
  });
  return { status: res.status, body: (await res.json()) as Json };
}

function expectProblem(res: Res, status: number, code: string): void {
  expect(res.status).toBe(status);
  expect(res.body['code']).toBe(code);
}

describe('GET availability-template', () => {
  it('template_null_returns_branch_default_windows', async () => {
    const res = await get(trainerA, 'trainer', profA, 'availability-template');
    expect(res.status).toBe(200);
    const { template, default_windows } = res.body['data'];
    expect(template).toBeNull();
    expect(default_windows.filter((w: Json) => w['day_offset'] === 0)).toEqual([
      { day_offset: 0, local_start: '06:00', local_end: '23:00' },
    ]);
    expect(default_windows.filter((w: Json) => w['day_offset'] === 6)).toEqual([
      { day_offset: 6, local_start: '08:00', local_end: '13:00' },
      { day_offset: 6, local_start: '17:00', local_end: '22:00' },
    ]);
  });

  it('template_returns_saved_windows_and_version', async () => {
    const res = await get(trainerB, 'trainer', profB, 'availability-template');
    expect(res.status).toBe(200);
    expect(res.body['data']['template']).toMatchObject({
      provider_profile_id: profB,
      period_kind: 'weekly',
      windows: [{ day_offset: 1, local_start: '05:00', local_end: '07:00' }],
      explicitly_cleared: false,
      version: 1,
    });
    expect(res.body['data']).not.toHaveProperty('default_windows');
  });

  it('manager_reads_any_template', async () => {
    expect((await get(manager, 'manager', profB, 'availability-template')).status).toBe(200);
  });

  it('receptionist_reads_consultant_template_not_trainer_template', async () => {
    const ok = await get(receptionist, 'receptionist', profC, 'availability-template');
    expect(ok.status).toBe(200);
    expect(ok.body['data']['template']['windows']).toEqual([{ day_offset: 2, local_start: '10:00', local_end: '12:00' }]);
    expectProblem(await get(receptionist, 'receptionist', profB, 'availability-template'), 403, 'FORBIDDEN');
  });

  it('other_trainer_is_forbidden', async () => {
    expectProblem(await get(trainerA, 'trainer', profB, 'availability-template'), 403, 'FORBIDDEN');
    // a consultant acting as consultant does not read a trainer profile either
    expectProblem(await get(consultant, 'consultant', profB, 'availability-template'), 403, 'FORBIDDEN');
  });

  it('unknown_profile_is_not_found', async () => {
    expectProblem(await get(manager, 'manager', randomUUID(), 'availability-template'), 404, 'NOT_FOUND');
    expectProblem(await get(manager, 'manager', 'not-a-uuid', 'availability-template'), 404, 'NOT_FOUND');
  });
});

describe('GET availability-periods', () => {
  it('periods_list_draft_with_effective_windows_clipped_to_hours', async () => {
    const res = await get(trainerB, 'trainer', profB, 'availability-periods', RANGE);
    expect(res.status).toBe(200);
    const draft = res.body['data']['items'].find((p: Json) => p['id'] === draftB);
    expect(draft).toMatchObject({
      provider_profile_id: profB,
      period_kind: 'weekly',
      starts_on: DRAFT_SUNDAY,
      ends_on: '2027-01-17',
      state: 'draft',
      override_mode: 'inherit',
      windows: [],
      version: 1,
    });
    expect(typeof draft['locks_at']).toBe('string');
    expect(typeof draft['lock_reminder_at']).toBe('string');
    expect(draft).not.toHaveProperty('published_windows');
    // template Monday 05:00-07:00 against hours opening at 06:00: 06:00-07:00 local (+02:00)
    expect(draft['effective_windows']).toEqual([{ starts_at: '2027-01-11T04:00:00Z', ends_at: '2027-01-11T05:00:00Z' }]);
  });

  it('periods_list_published_period_has_published_windows', async () => {
    const res = await get(manager, 'manager', profB, 'availability-periods', RANGE);
    const published = res.body['data']['items'].find((p: Json) => p['id'] === publishedB);
    expect(published).toMatchObject({ state: 'published_locked', starts_on: SUNDAY });
    expect(published['published_windows']).toEqual([
      { id: expect.any(String), starts_at: '2027-01-04T06:00:00Z', ends_at: '2027-01-04T10:00:00Z' },
    ]);
    expect(published['effective_windows']).toEqual([{ starts_at: '2027-01-04T06:00:00Z', ends_at: '2027-01-04T10:00:00Z' }]);
    expect(typeof published['published_at']).toBe('string');
    // the range is half-open: one ending on the draft's Sunday leaves the draft out
    const narrow = await get(manager, 'manager', profB, 'availability-periods', { starts_on: SUNDAY, ends_on: DRAFT_SUNDAY });
    expect(narrow.body['data']['items'].map((p: Json) => p['id'])).toEqual([publishedB]);
  });

  it('periods_range_over_63_days_is_rejected', async () => {
    const list = (q: Record<string, string>) => get(manager, 'manager', profB, 'availability-periods', q);
    expectProblem(await list({ starts_on: '2027-01-03', ends_on: '2027-03-08' }), 400, 'TIME_RANGE_INVALID');
    expect((await list({ starts_on: '2027-01-03', ends_on: '2027-03-07' })).status).toBe(200);
    expectProblem(await list({ starts_on: '2027-01-10', ends_on: '2027-01-10' }), 400, 'TIME_RANGE_INVALID');
    expectProblem(await list({ starts_on: '2027-01-03' }), 400, 'INVALID_REQUEST');
    expectProblem(await list({ starts_on: '2027-02-30', ends_on: '2027-03-01' }), 400, 'INVALID_REQUEST');
  });

  it('periods_are_readable_by_the_same_readers_only', async () => {
    expectProblem(await get(trainerA, 'trainer', profB, 'availability-periods', RANGE), 403, 'FORBIDDEN');
    expectProblem(await get(receptionist, 'receptionist', profB, 'availability-periods', RANGE), 403, 'FORBIDDEN');
    expect((await get(receptionist, 'receptionist', profC, 'availability-periods', RANGE)).status).toBe(200);
  });
});

describe('GET trainer-settings and contact-preferences', () => {
  it('trainer_settings_own_only', async () => {
    expect((await get(trainerA, 'trainer', profA, 'trainer-settings')).body['data']).toEqual({ min_notice_hours: 8, version: 1 });
    expect((await get(trainerB, 'trainer', profB, 'trainer-settings')).body['data']).toEqual({ configured: false });
    expectProblem(await get(trainerB, 'trainer', profA, 'trainer-settings'), 403, 'FORBIDDEN');
    expectProblem(await get(manager, 'manager', profA, 'trainer-settings'), 403, 'FORBIDDEN');
    expectProblem(await get(receptionist, 'receptionist', profA, 'trainer-settings'), 403, 'FORBIDDEN');
    // a consultant profile has no trainer settings
    expectProblem(await get(consultant, 'consultant', profC, 'trainer-settings'), 403, 'FORBIDDEN');
  });

  it('contact_preferences_own_only', async () => {
    expect((await get(trainerA, 'trainer', profA, 'contact-preferences')).body['data']).toEqual({
      whatsapp_opt_in: true,
      whatsapp_phone_e164: '+972501234567',
      version: 2,
    });
    expect((await get(trainerB, 'trainer', profB, 'contact-preferences')).body['data']).toEqual({
      whatsapp_opt_in: false,
      whatsapp_phone_e164: null,
      version: 1,
    });
    expectProblem(await get(trainerB, 'trainer', profA, 'contact-preferences'), 403, 'FORBIDDEN');
    expectProblem(await get(manager, 'manager', profA, 'contact-preferences'), 403, 'FORBIDDEN');
  });
});
