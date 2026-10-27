import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  assignConsultant,
  bookConsultantMeeting,
  insertAppointment,
  seedBranch,
  seedMemberActor,
  seedPackage,
  seedPeriod,
  seedProviderProfile,
  seedRegularHours,
  seedStaffActor,
  seedType,
  type Actor,
  type Branch,
} from '../../../tests/integration/db/support/fixtures.js';
import { addProfile, addTemplate, at, type MemberPerson, type Person } from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';

// Plan 7, Task 4: template and draft-week writes over HTTP, against the real database.

const { app, db } = testApp();

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };
type W = { day_offset: number; local_start: string; local_end: string };

const w = (day_offset: number, local_start: string, local_end: string): W => ({ day_offset, local_start, local_end });
const DRAFT = '2027-01-10'; // a Sunday; draft for trainers and consultants
const MONDAY = '2027-01-11';
const LATE_SUNDAY = '2025-01-05'; // long past its lock

let b: Branch;
let typeC: string;
let receptionist: Person;
let manager: Person;
let member: MemberPerson;

beforeAll(async () => {
  b = await seedBranch();
  await seedRegularHours(b);
  typeC = await seedType(b, 'consultant_meeting', 30);
  receptionist = (await seedStaffActor(b, 'receptionist', { write: true })) as Person;
  manager = (await seedStaffActor(b, 'manager', { write: true })) as Person;
  member = await seedMemberActor(b);
}, 120_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

async function send(
  method: 'GET' | 'PUT' | 'POST',
  actor: Actor,
  role: string,
  path: string,
  body?: Record<string, unknown>,
  key: string | null = randomUUID(),
): Promise<Res> {
  const headers: Record<string, string> = {
    authorization: `Bearer ${await tokenFor(actor)}`,
    'x-acting-role': role,
  };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET' && key !== null) headers['idempotency-key'] = key;
  const res = await app.request(`/api/v1/branches/${b.branchId}/${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as Json };
}

const putTemplate = (actor: Actor, role: string, prof: string, body: Record<string, unknown>, key?: string) =>
  send('PUT', actor, role, `providers/${prof}/availability-template`, body, key);
const putPeriod = (actor: Actor, role: string, prof: string, periodId: string, body: Record<string, unknown>) =>
  send('PUT', actor, role, `providers/${prof}/availability-periods/${periodId}`, body);
const getTemplate = (actor: Actor, role: string, prof: string) =>
  send('GET', actor, role, `providers/${prof}/availability-template`);
const getPeriods = (actor: Actor, role: string, prof: string) =>
  send('GET', actor, role, `providers/${prof}/availability-periods?starts_on=2027-01-03&ends_on=2027-01-24`);

function expectProblem(res: Res, status: number, code: string): void {
  expect(res.status).toBe(status);
  expect(res.body['code']).toBe(code);
}

/** A fresh provider so edits, locks and bookings of one test never reach another. */
async function newProvider(kind: 'trainer' | 'consultant'): Promise<{ person: Person; prof: string }> {
  const person = (await seedStaffActor(b, kind, { write: true })) as Person;
  return { person, prof: await addProfile(b, person.staffId, kind) };
}

async function templateRow(prof: string) {
  const [row] = await owner`
    select id::text as id, version::int as version, revision::int as revision, explicitly_cleared
    from app.availability_templates where provider_profile_id = ${prof}`;
  return row;
}
async function periodVersion(periodId: string): Promise<number> {
  const [row] = await owner`select version::int as v from app.availability_periods where id = ${periodId}`;
  return row!['v'] as number;
}
async function auditRows(subjectId: string) {
  return owner`
    select subject_kind, action, actor_role, reason, operation_id::text as operation_id,
           before_redacted, after_redacted, actor_staff_id::text as actor_staff_id
    from app.audit_log where subject_id = ${subjectId} order by created_at`;
}

/** A consultant with a Monday 10:00-12:00 template, an inherit draft week and one meeting booked by a receptionist. */
async function bookedConsultant() {
  const { person, prof } = await newProvider('consultant');
  const booker = await seedMemberActor(b); // a member books one meeting at a time
  // a meeting is funded by a counselling package and booked with the member's assigned consultant (plan 21)
  await seedPackage(b, booker.memberId, { count: 3, kind: 'counselling' });
  await assignConsultant(b, booker.memberId, person.staffId);
  await addTemplate(b, prof, 'weekly_ahead', [[1, '10:00', '12:00']]);
  const periodId = await seedPeriod(b, prof, DRAFT);
  const booked = await send('POST', receptionist, 'receptionist', 'appointments', {
    member_id: booker.memberId,
    provider_staff_id: person.staffId,
    appointment_type_id: typeC,
    starts_at: at(MONDAY, '10:00'),
  });
  expect(booked.status, JSON.stringify(booked.body)).toBe(201);
  return { person, prof, periodId };
}

describe('PUT availability-template', () => {
  it('own_trainer_creates_then_updates_template', async () => {
    const { person, prof } = await newProvider('trainer');
    const created = await putTemplate(person, 'trainer', prof, { windows: [w(1, '09:00', '12:00'), w(1, '12:00', '13:00')] });
    expect(created.status).toBe(200);
    expect(created.body['data']['template']).toMatchObject({
      provider_profile_id: prof,
      period_kind: 'weekly',
      windows: [w(1, '09:00', '13:00')], // touching windows merge
      explicitly_cleared: false,
      version: 1,
    });
    const row = await templateRow(prof);
    expect(row).toMatchObject({ version: 1, explicitly_cleared: false });

    const cleared = await putTemplate(person, 'trainer', prof, { windows: [], expected_version: 1 });
    expect(cleared.status).toBe(200);
    expect(cleared.body['data']['template']).toMatchObject({ windows: [], explicitly_cleared: true, version: 2 });
    expect((await templateRow(prof))!['revision']).toBe(row!['revision'] + 1);

    const stale = await putTemplate(person, 'trainer', prof, { windows: [w(2, '08:00', '10:00')], expected_version: 1 });
    expectProblem(stale, 409, 'VERSION_CONFLICT');
    expect(stale.body['current_version']).toBe(2);

    const again = await putTemplate(person, 'trainer', prof, { windows: [w(2, '08:00', '10:00')], expected_version: 2 });
    expect(again.body['data']['template']).toMatchObject({ explicitly_cleared: false, version: 3 });
    const read = await getTemplate(person, 'trainer', prof);
    expect(read.body['data']['template']['windows']).toEqual([w(2, '08:00', '10:00')]);
  });

  it('a consultant template is weekly_ahead', async () => {
    const { person, prof } = await newProvider('consultant');
    const res = await putTemplate(person, 'consultant', prof, { windows: [w(0, '10:00', '12:00')] });
    expect(res.status).toBe(200);
    expect(res.body['data']['template']['period_kind']).toBe('weekly_ahead');
  });

  it('template_create_when_one_exists_is_version_conflict', async () => {
    const { person, prof } = await newProvider('trainer');
    await addTemplate(b, prof, 'weekly', [[1, '09:00', '12:00']]);
    const res = await putTemplate(person, 'trainer', prof, { windows: [w(2, '09:00', '12:00')] });
    expectProblem(res, 409, 'VERSION_CONFLICT');
    expect(res.body['current_version']).toBe(1);
  });

  it('a version with no template is VERSION_CONFLICT at 0', async () => {
    const { person, prof } = await newProvider('trainer');
    const res = await putTemplate(person, 'trainer', prof, { windows: [], expected_version: 1 });
    expectProblem(res, 409, 'VERSION_CONFLICT');
    expect(res.body['current_version']).toBe(0);
    expect(await templateRow(prof)).toBeUndefined();
  });

  it('period_kind in the body is INVALID_REQUEST', async () => {
    const { person, prof } = await newProvider('trainer');
    const res = await putTemplate(person, 'trainer', prof, { windows: [], period_kind: 'weekly' });
    expectProblem(res, 400, 'INVALID_REQUEST');
  });

  it('a bad window is WINDOW_INVALID', async () => {
    const { person, prof } = await newProvider('trainer');
    expectProblem(await putTemplate(person, 'trainer', prof, { windows: [w(1, '09:10', '12:00')] }), 400, 'WINDOW_INVALID');
    expectProblem(
      await putTemplate(person, 'trainer', prof, { windows: [w(1, '09:00', '12:00'), w(1, '11:00', '13:00')] }),
      400,
      'WINDOW_INVALID',
    );
    expect(await templateRow(prof)).toBeUndefined();
  });

  it('template_edit_flows_into_inherit_drafts', async () => {
    const { person, prof } = await newProvider('consultant');
    const periodId = await seedPeriod(b, prof, DRAFT);
    const res = await putTemplate(person, 'consultant', prof, { windows: [w(1, '10:00', '12:00')] });
    expect(res.status).toBe(200);
    const periods = await getPeriods(person, 'consultant', prof);
    const draft = periods.body['data']['items'].find((p: Json) => p['id'] === periodId);
    expect(draft['override_mode']).toBe('inherit');
    expect(draft['effective_windows']).toEqual([{ starts_at: '2027-01-11T08:00:00Z', ends_at: '2027-01-11T10:00:00Z' }]);
  });

  it('template_edit_removing_a_booked_draft_slot_is_rejected', async () => {
    const { person, prof } = await bookedConsultant();
    const before = await templateRow(prof);
    const res = await putTemplate(person, 'consultant', prof, { windows: [w(1, '11:00', '12:00')], expected_version: 1 });
    expectProblem(res, 409, 'AVAILABILITY_HAS_BOOKINGS');
    expect(res.body['conflicts']).toEqual([{ starts_at: '2027-01-11T08:00:00Z', ends_at: '2027-01-11T08:30:00Z' }]);
    expect(JSON.stringify(res.body)).not.toContain(member.memberId);
    expect(await templateRow(prof)).toEqual(before);
    const read = await getTemplate(person, 'consultant', prof);
    expect(read.body['data']['template']['windows']).toEqual([w(1, '10:00', '12:00')]);
    // a change that keeps the booked slot is fine
    const keep = await putTemplate(person, 'consultant', prof, { windows: [w(1, '10:00', '11:00')], expected_version: 1 });
    expect(keep.status).toBe(200);
  });

  it('a booking already outside the windows does not block an unrelated edit (D154)', async () => {
    const { person, prof } = await newProvider('consultant');
    await addTemplate(b, prof, 'weekly_ahead', [[1, '10:00', '12:00']]);
    const periodId = await seedPeriod(b, prof, DRAFT);
    // Tuesday 10:00-10:30 is outside every window (staff may book outside them)
    await insertAppointment(owner, b, {
      memberId: member.memberId,
      staffId: person.staffId,
      profileId: prof,
      typeId: typeC,
      periodId,
      startsAt: at('2027-01-12', '10:00'),
      minutes: 30,
      accountId: person.accountId,
      role: 'consultant',
    });
    const res = await putTemplate(person, 'consultant', prof, { windows: [w(3, '10:00', '12:00')], expected_version: 1 });
    expect(res.status).toBe(200);
  });

  it('an overdue inherit draft blocks a template edit with PERIOD_LOCKED', async () => {
    const { person, prof } = await newProvider('trainer');
    await seedPeriod(b, prof, LATE_SUNDAY);
    const res = await putTemplate(person, 'trainer', prof, { windows: [w(1, '09:00', '12:00')] });
    expectProblem(res, 409, 'PERIOD_LOCKED');
    expect(await templateRow(prof)).toBeUndefined();
  });

  it('acting_role_must_match_the_profile_kind', async () => {
    const { prof: consultantProf } = await newProvider('consultant');
    const { person: trainer, prof: trainerProf } = await newProvider('trainer');
    const { prof: otherTrainerProf } = await newProvider('trainer');
    // another provider's profile, and a profile of the other kind
    expectProblem(await putTemplate(trainer, 'trainer', otherTrainerProf, { windows: [] }), 403, 'FORBIDDEN');
    expectProblem(await putTemplate(trainer, 'trainer', consultantProf, { windows: [] }), 403, 'FORBIDDEN');
    // a trainer's own consultant profile is not editable while acting as trainer
    const dualProf = await addProfile(b, trainer.staffId, 'consultant');
    expectProblem(await putTemplate(trainer, 'trainer', dualProf, { windows: [] }), 403, 'FORBIDDEN');
    expect((await putTemplate(trainer, 'trainer', trainerProf, { windows: [] })).status).toBe(200);
  });

  it('receptionist_cannot_write', async () => {
    const { prof } = await newProvider('consultant');
    expectProblem(await putTemplate(receptionist, 'receptionist', prof, { windows: [], reason: 'because' }), 403, 'FORBIDDEN');
  });

  it('unknown_profile_is_not_found', async () => {
    expectProblem(await putTemplate(manager, 'manager', randomUUID(), { windows: [], reason: 'because' }), 404, 'NOT_FOUND');
  });

  it('manager_edit_needs_reason_and_is_audited', async () => {
    const { prof } = await newProvider('trainer');
    await addTemplate(b, prof, 'weekly', [[1, '09:00', '12:00']]);
    const tpl = (await templateRow(prof))!;
    const missing = await putTemplate(manager, 'manager', prof, { windows: [w(2, '09:00', '12:00')], expected_version: 1 });
    expectProblem(missing, 400, 'INVALID_REQUEST');
    expect(missing.body['field_errors']).toEqual([expect.objectContaining({ field: 'reason' })]);
    expectProblem(
      await putTemplate(manager, 'manager', prof, { windows: [], expected_version: 1, reason: '   ' }),
      400,
      'INVALID_REQUEST',
    );
    expectProblem(
      await putTemplate(manager, 'manager', prof, { windows: [], expected_version: 1, reason: 'x'.repeat(501) }),
      400,
      'INVALID_REQUEST',
    );
    expect(await auditRows(tpl['id'])).toHaveLength(0);

    const key = randomUUID();
    const body = { windows: [w(2, '09:00', '12:00')], expected_version: 1, reason: '  trainer asked by phone  ' };
    const ok = await putTemplate(manager, 'manager', prof, body, key);
    expect(ok.status).toBe(200);
    const rows = await auditRows(tpl['id']);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      subject_kind: 'availability_template',
      action: 'availability_template_updated',
      actor_role: 'manager',
      reason: 'trainer asked by phone',
      actor_staff_id: manager.staffId,
      before_redacted: { windows: [w(1, '09:00', '12:00')] },
      after_redacted: { windows: [w(2, '09:00', '12:00')] },
    });
    expect(rows[0]!['operation_id']).toBe(ok.body['operation_id']);

    // the same key replays the answer and writes no second row
    const replay = await putTemplate(manager, 'manager', prof, body, key);
    expect(replay.status).toBe(200);
    expect(await auditRows(tpl['id'])).toHaveLength(1);
    expect((await templateRow(prof))!['version']).toBe(2);
  });

  it('own_edit_by_a_manager_acting_as_trainer_is_not_audited', async () => {
    const staff = (await seedStaffActor(b, 'manager', { write: true })) as Person;
    const prof = await seedProviderProfile(b, staff.staffId, 'trainer');
    const res = await putTemplate(staff, 'trainer', prof, { windows: [w(1, '09:00', '12:00')], reason: 'ignored' });
    expect(res.status).toBe(200);
    expect(await auditRows((await templateRow(prof))!['id'])).toHaveLength(0);
    // acting as manager on the same profile it is not "own": a reason is required
    expectProblem(
      await putTemplate(staff, 'manager', prof, { windows: [], expected_version: 1 }),
      400,
      'INVALID_REQUEST',
    );
  });

  it('quarter_hour_edges_saved_and_returned', async () => {
    const { person, prof } = await newProvider('trainer');
    const res = await putTemplate(person, 'trainer', prof, { windows: [w(3, '07:15', '09:45')] });
    expect(res.body['data']['template']['windows']).toEqual([w(3, '07:15', '09:45')]);
    const read = await getTemplate(person, 'trainer', prof);
    expect(read.body['data']['template']['windows']).toEqual([w(3, '07:15', '09:45')]);
  });
});

describe('PUT availability-periods/:period_id', () => {
  it('period_replace_and_back_to_inherit', async () => {
    const { person, prof } = await newProvider('consultant');
    await addTemplate(b, prof, 'weekly_ahead', [[1, '10:00', '12:00']]);
    const periodId = await seedPeriod(b, prof, DRAFT);
    const v1 = await periodVersion(periodId);

    const replaced = await putPeriod(person, 'consultant', prof, periodId, {
      override_mode: 'replace',
      windows: [w(2, '14:00', '16:00'), w(2, '16:00', '17:00')],
      expected_version: v1,
    });
    expect(replaced.status).toBe(200);
    expect(replaced.body['data']).toMatchObject({
      id: periodId,
      provider_profile_id: prof,
      period_kind: 'weekly_ahead',
      starts_on: DRAFT,
      state: 'draft',
      override_mode: 'replace',
      windows: [w(2, '14:00', '17:00')],
      version: v1 + 1,
    });
    expect(replaced.body['data']['effective_windows']).toEqual([
      { starts_at: '2027-01-12T12:00:00Z', ends_at: '2027-01-12T15:00:00Z' },
    ]);

    const stale = await putPeriod(person, 'consultant', prof, periodId, { override_mode: 'inherit', windows: [], expected_version: v1 });
    expectProblem(stale, 409, 'VERSION_CONFLICT');
    expect(stale.body['current_version']).toBe(v1 + 1);

    const back = await putPeriod(person, 'consultant', prof, periodId, {
      override_mode: 'inherit',
      windows: [],
      expected_version: v1 + 1,
    });
    expect(back.status).toBe(200);
    expect(back.body['data']).toMatchObject({ override_mode: 'inherit', windows: [], version: v1 + 2 });
    expect(back.body['data']['effective_windows']).toEqual([
      { starts_at: '2027-01-11T08:00:00Z', ends_at: '2027-01-11T10:00:00Z' },
    ]);
    const [left] = await owner`select count(*)::int as n from app.availability_override_windows where period_id = ${periodId}`;
    expect(left!['n']).toBe(0);

    // replace with no windows is allowed: a closed week
    const closed = await putPeriod(person, 'consultant', prof, periodId, {
      override_mode: 'replace',
      windows: [],
      expected_version: v1 + 2,
    });
    expect(closed.status).toBe(200);
    expect(closed.body['data']).toMatchObject({ override_mode: 'replace', windows: [], effective_windows: [] });
  });

  it('period_edit_removing_a_booking_is_rejected', async () => {
    const { person, prof, periodId } = await bookedConsultant();
    const v = await periodVersion(periodId);
    const res = await putPeriod(person, 'consultant', prof, periodId, {
      override_mode: 'replace',
      windows: [w(2, '10:00', '12:00')],
      expected_version: v,
    });
    expectProblem(res, 409, 'AVAILABILITY_HAS_BOOKINGS');
    expect(res.body['conflicts']).toEqual([{ starts_at: '2027-01-11T08:00:00Z', ends_at: '2027-01-11T08:30:00Z' }]);
    expect(await periodVersion(periodId)).toBe(v);
    // a replacement that still covers the meeting is accepted
    const ok = await putPeriod(person, 'consultant', prof, periodId, {
      override_mode: 'replace',
      windows: [w(1, '09:45', '10:45')],
      expected_version: v,
    });
    expect(ok.status).toBe(200);
  });

  it('period_inherit_with_windows_is_invalid', async () => {
    const { person, prof } = await newProvider('consultant');
    const periodId = await seedPeriod(b, prof, DRAFT);
    const res = await putPeriod(person, 'consultant', prof, periodId, {
      override_mode: 'inherit',
      windows: [w(1, '10:00', '12:00')],
      expected_version: await periodVersion(periodId),
    });
    expectProblem(res, 400, 'WINDOW_INVALID');
  });

  it('period_after_lock_is_locked', async () => {
    const { person, prof } = await newProvider('trainer');
    const periodId = await seedPeriod(b, prof, LATE_SUNDAY);
    const res = await putPeriod(person, 'trainer', prof, periodId, {
      override_mode: 'replace',
      windows: [w(1, '10:00', '12:00')],
      expected_version: await periodVersion(periodId),
    });
    expectProblem(res, 409, 'PERIOD_LOCKED');
  });

  it('a published week is PERIOD_LOCKED', async () => {
    const { person, prof } = await newProvider('trainer');
    const periodId = await seedPeriod(b, prof, DRAFT, { state: 'published_locked' });
    const res = await putPeriod(person, 'trainer', prof, periodId, {
      override_mode: 'inherit',
      windows: [],
      expected_version: await periodVersion(periodId),
    });
    expectProblem(res, 409, 'PERIOD_LOCKED');
  });

  it('a period of another profile or an unknown period is NOT_FOUND', async () => {
    const { person, prof } = await newProvider('trainer');
    const other = await newProvider('trainer');
    const otherPeriod = await seedPeriod(b, other.prof, DRAFT);
    const body = { override_mode: 'inherit', windows: [], expected_version: 1 };
    expectProblem(await putPeriod(person, 'trainer', prof, otherPeriod, body), 404, 'NOT_FOUND');
    expectProblem(await putPeriod(person, 'trainer', prof, randomUUID(), body), 404, 'NOT_FOUND');
    expectProblem(await putPeriod(person, 'trainer', prof, 'not-a-uuid', body), 404, 'NOT_FOUND');
  });

  it('a window edge that does not exist on its date is INVALID_LOCAL_TIME', async () => {
    const { person, prof } = await newProvider('trainer');
    // Sunday 2027-03-21 starts the week of the spring-forward: Friday 2027-03-26 skips 02:00-03:00
    const periodId = await seedPeriod(b, prof, '2027-03-21');
    const res = await putPeriod(person, 'trainer', prof, periodId, {
      override_mode: 'replace',
      windows: [w(5, '02:30', '04:00')],
      expected_version: await periodVersion(periodId),
    });
    expectProblem(res, 400, 'INVALID_LOCAL_TIME');
    const fine = await putPeriod(person, 'trainer', prof, periodId, {
      override_mode: 'replace',
      windows: [w(5, '08:00', '10:00')],
      expected_version: await periodVersion(periodId),
    });
    expect(fine.status).toBe(200);
  });

  it('unknown fields and a missing expected_version are INVALID_REQUEST', async () => {
    const { person, prof } = await newProvider('trainer');
    const periodId = await seedPeriod(b, prof, DRAFT);
    expectProblem(await putPeriod(person, 'trainer', prof, periodId, { override_mode: 'replace', windows: [] }), 400, 'INVALID_REQUEST');
    expectProblem(
      await putPeriod(person, 'trainer', prof, periodId, { override_mode: 'replace', windows: [], expected_version: 1, extra: 1 }),
      400,
      'INVALID_REQUEST',
    );
    expectProblem(
      await putPeriod(person, 'trainer', prof, periodId, { override_mode: 'merge', windows: [], expected_version: 1 }),
      400,
      'INVALID_REQUEST',
    );
  });

  it('manager_edit_needs_reason_and_is_audited', async () => {
    const { prof } = await newProvider('trainer');
    const periodId = await seedPeriod(b, prof, DRAFT);
    const v = await periodVersion(periodId);
    const body = { override_mode: 'replace', windows: [w(1, '09:00', '11:00')], expected_version: v };
    expectProblem(await putPeriod(manager, 'manager', prof, periodId, body), 400, 'INVALID_REQUEST');
    expect(await auditRows(periodId)).toHaveLength(0);
    const ok = await putPeriod(manager, 'manager', prof, periodId, { ...body, reason: 'covering a leave' });
    expect(ok.status).toBe(200);
    const rows = await auditRows(periodId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      subject_kind: 'availability_period',
      action: 'availability_period_updated',
      actor_role: 'manager',
      reason: 'covering a leave',
      before_redacted: { override_mode: 'inherit', windows: [] },
      after_redacted: { override_mode: 'replace', windows: [w(1, '09:00', '11:00')] },
    });
  });

  it('own_edit_by_a_manager_acting_as_trainer_is_not_audited', async () => {
    const staff = (await seedStaffActor(b, 'manager', { write: true })) as Person;
    const prof = await seedProviderProfile(b, staff.staffId, 'trainer');
    const periodId = await seedPeriod(b, prof, DRAFT);
    const res = await putPeriod(staff, 'trainer', prof, periodId, {
      override_mode: 'replace',
      windows: [w(1, '09:00', '11:00')],
      expected_version: await periodVersion(periodId),
    });
    expect(res.status).toBe(200);
    expect(await auditRows(periodId)).toHaveLength(0);
  });

  it('receptionist_cannot_write', async () => {
    const { prof } = await newProvider('consultant');
    const periodId = await seedPeriod(b, prof, DRAFT);
    const res = await putPeriod(receptionist, 'receptionist', prof, periodId, {
      override_mode: 'inherit',
      windows: [],
      expected_version: 1,
      reason: 'because',
    });
    expectProblem(res, 403, 'FORBIDDEN');
  });
});

describe('edits and in-flight bookings (D129)', () => {
  it('a booking that has inserted its row but not committed holds the edit, which then sees it', async () => {
    const { person, prof } = await newProvider('consultant');
    await addTemplate(b, prof, 'weekly_ahead', [[1, '10:00', '12:00']]);
    const periodId = await seedPeriod(b, prof, DRAFT);

    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let inserted!: () => void;
    const insertedSignal = new Promise<void>((r) => (inserted = r));
    // what a booking transaction does: share-lock the period, then insert the appointment, and commit later
    const booking = owner.begin(async (tx) => {
      await tx`select 1 from app.availability_periods where id = ${periodId} for share`;
      await insertAppointment(tx, b, {
        memberId: member.memberId,
        staffId: person.staffId,
        profileId: prof,
        typeId: typeC,
        periodId,
        startsAt: at(MONDAY, '10:00'),
        minutes: 30,
        accountId: person.accountId,
        role: 'consultant',
      });
      inserted();
      await gate;
    });
    try {
      await insertedSignal;
      const edit = putTemplate(person, 'consultant', prof, { windows: [w(1, '11:00', '12:00')], expected_version: 1 });
      const early = await Promise.race([edit.then(() => 'done'), new Promise<string>((r) => setTimeout(() => r('waiting'), 600))]);
      expect(early).toBe('waiting');
      release();
      await booking;
      const res = await edit;
      expectProblem(res, 409, 'AVAILABILITY_HAS_BOOKINGS');
      expect(res.body['conflicts']).toHaveLength(1);
    } finally {
      release();
      await booking.catch(() => undefined);
    }
  });
});

describe('availability period lock order (Plan 7 final review)', () => {
  it('a move into a lower-id draft week does not deadlock with an edit that locks that week first', async () => {
    const { person, prof } = await newProvider('consultant');
    await addTemplate(b, prof, 'weekly_ahead', [[1, '10:00', '12:00']]);
    const weeks = [
      { start: '2027-01-10', monday: '2027-01-11' },
      { start: '2027-01-17', monday: '2027-01-18' },
    ];
    const made = [
      { ...weeks[0]!, id: await seedPeriod(b, prof, weeks[0]!.start) },
      { ...weeks[1]!, id: await seedPeriod(b, prof, weeks[1]!.start) },
    ].sort((x, y) => (x.id < y.id ? -1 : 1));
    const pt = made[0]!; // the move target: the lower id
    const ps = made[1]!; // the move source: the higher id
    const booker = await seedMemberActor(b);
    const apptId = await bookConsultantMeeting(owner, b, {
      memberId: booker.memberId,
      staffId: person.staffId,
      profileId: prof,
      typeId: typeC,
      periodId: ps.id,
      startsAt: at(ps.monday, '10:00'),
      minutes: 30,
      accountId: person.accountId,
    });

    // E plays the template edit: it holds the target period FOR UPDATE, then asks for the source period
    let ePid = 0;
    let eHolds!: () => void;
    const eHoldsSignal = new Promise<void>((r) => (eHolds = r));
    let proceed!: () => void;
    const proceedGate = new Promise<void>((r) => (proceed = r));
    let eError: { code?: string } | undefined;
    const edit = owner
      .begin(async (tx) => {
        const [me] = await tx`select pg_backend_pid()::int as pid`;
        ePid = me!['pid'] as number;
        await tx`select 1 from app.availability_periods where id = ${pt.id} for update`;
        eHolds();
        await proceedGate;
        await tx`select 1 from app.availability_periods where id = ${ps.id} for update`;
      })
      .catch((e: { code?: string }) => {
        eError = e;
      });
    try {
      await eHoldsSignal;
      const moving = send('POST', receptionist, 'receptionist', `appointments/${apptId}/move`, {
        starts_at: at(pt.monday, '11:00'),
        expected_version: 1,
        confirmed: false,
        reason: 'rescheduled',
      });
      // wait until the move's transaction is blocked behind E
      let blocked = false;
      for (let i = 0; i < 100 && !blocked; i += 1) {
        const [r] = await owner`
          select count(*)::int as n from pg_stat_activity
          where wait_event_type = 'Lock' and ${ePid}::int = any(pg_blocking_pids(pid))`;
        blocked = (r!['n'] as number) > 0;
        if (!blocked) await new Promise((res) => setTimeout(res, 50));
      }
      expect(blocked).toBe(true);
      proceed(); // E now asks for the source period
      await edit;
      const res = await moving;
      expect(eError?.code, 'the edit must not be a deadlock victim').toBeUndefined();
      expect(res.status, JSON.stringify(res.body)).not.toBe(503);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
    } finally {
      proceed();
      await edit;
    }
  }, 30_000);
});
