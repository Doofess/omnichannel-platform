import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  bookTrainerSession,
  randomPhone,
  seedBranchIn,
  seedMemberActor,
  seedPackage,
  seedPeriod,
  seedStaffActor,
  type Actor,
  type Branch,
} from '../../../tests/integration/db/support/fixtures.js';
import { addProfile, addWindow, assignTrainer, at, seedBookingWorld, SUNDAY, TUE, type BookingWorld, type MemberPerson, type Person } from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';

// D464-D467 (Task 6): registration by the D466 roles, the optional details at registration, and the staff edit of a member's
// gender and birth date over HTTP, against the real database. The per-role projection of birth_date and email (D467,
// "As proposed") is pinned on the list and on the single read. The clock is movable so that the age is read at fixed instants.

let clock = new Date('2027-01-04T10:00:00Z');
const { app, db } = testApp({ now: () => clock });
let w: BookingWorld;
let fitness: Person;
let trainerT2: Person;
let b2: Branch;
let manager2: Actor;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };

const EMAIL = 'client.one@example.invalid';
const BIRTH = '1990-05-05';

beforeAll(async () => {
  w = await seedBookingWorld();
  fitness = (await seedStaffActor(w.b, 'fitness_manager', { write: true })) as Person;
  trainerT2 = (await seedStaffActor(w.b, 'trainer', { write: true })) as Person;
  b2 = await seedBranchIn(w.b.orgId);
  manager2 = await seedStaffActor(b2, 'manager', { write: true });
}, 120_000);
afterAll(async () => {
  clock = new Date('2027-01-04T10:00:00Z');
  await db.$client.end({ timeout: 1 });
});

async function send(
  method: 'GET' | 'POST' | 'PATCH',
  actor: Actor,
  role: string,
  path: string,
  body?: Record<string, unknown>,
  opts: { key?: string; branch?: Branch } = {},
): Promise<Res> {
  const headers: Record<string, string> = { authorization: `Bearer ${await tokenFor(actor)}`, 'x-acting-role': role };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET') headers['idempotency-key'] = opts.key ?? randomUUID();
  const res = await app.request(`/api/v1/branches/${(opts.branch ?? w.b).branchId}/${path}`, {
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

let counter = 0;
const freshNumber = (): string => String(40000 + counter++);

const register = (actor: Actor, role: string, body: Record<string, unknown>) =>
  send('POST', actor, role, 'members', { phone_e164: randomPhone(), client_number: freshNumber(), ...body });
const patchDetails = (actor: Actor, role: string, id: string, body: Record<string, unknown>, opts: { key?: string; branch?: Branch } = {}) =>
  send('PATCH', actor, role, `members/${id}/details`, body, opts);

const versionOf = async (memberId: string): Promise<number> =>
  Number((await owner`select version from app.member_records where id = ${memberId}`)[0]!['version']);
const storedDetails = async (memberId: string) =>
  (
    await owner`select c.gender, c.birth_date::text as birth_date, c.email, c.form_of_address from app.customers c
      join app.member_records m on m.customer_id = c.id where m.id = ${memberId}`
  )[0]!;
const detailsAudit = (memberId: string) =>
  owner`select actor_role, actor_staff_id::text as staff, operation_id, before_redacted, after_redacted
    from app.audit_log where subject_id = ${memberId} and action = 'member.details'`;

/** A member of the world's branch who is a trainee of `trainer`, with an email and a birth date stored. */
async function seededMember(trainer: Person): Promise<MemberPerson> {
  const m = await seedMemberActor(w.b);
  await assignTrainer(w.b, m.memberId, trainer.staffId);
  await owner`update app.customers set email = ${EMAIL}, birth_date = ${BIRTH}::date, gender = 'female'
    where id = (select customer_id from app.member_records where id = ${m.memberId})`;
  return m;
}

/** An appointment of `trainerT2` with `m`, so that T2 sees M through it although M is not T2's trainee. */
let t2Slot: { prof: string; period: string; win: string } | null = null;
let t2Hour = 8;
async function bookWithT2(m: MemberPerson): Promise<void> {
  if (t2Slot === null) {
    const prof = await addProfile(w.b, trainerT2.staffId, 'trainer');
    const period = await seedPeriod(w.b, prof, SUNDAY, { state: 'published_locked' });
    t2Slot = { prof, period, win: await addWindow(w.b, period, trainerT2.staffId, at(TUE, '08:00'), at(TUE, '18:00')) };
  }
  const pkg = await seedPackage(w.b, m.memberId, { count: 3 });
  const hhmm = `${String(t2Hour++).padStart(2, '0')}:00`;
  await bookTrainerSession(owner, w.b, {
    packageId: pkg, memberId: m.memberId, staffId: trainerT2.staffId, profileId: t2Slot.prof, typeId: w.typeT, periodId: t2Slot.period,
    startsAt: at(TUE, hhmm), minutes: 60, accountId: trainerT2.accountId, windowId: t2Slot.win,
  });
}

describe('register (D466)', () => {
  it('a trainer, a consultant and a fitness manager get 403 STAFF_GRANT_REQUIRED and create nothing', async () => {
    for (const [role, actor] of [['trainer', w.trainerA], ['consultant', w.consultant], ['fitness_manager', fitness]] as [string, Actor][]) {
      const phone = randomPhone();
      const res = await send('POST', actor, role, 'members', { phone_e164: phone, client_number: freshNumber() });
      expectProblem(res, 403, 'STAFF_GRANT_REQUIRED');
      const n = (await owner`select count(*)::int as n from app.member_records where branch_id = ${w.b.branchId} and phone_e164 = ${phone}`)[0]!['n'];
      expect(n, role).toBe(0);
    }
  });

  it('a receptionist registers with phone and client number only; the list shows the no-name fallback', async () => {
    const phone = randomPhone();
    const res = await send('POST', w.receptionist, 'receptionist', 'members', { phone_e164: phone, client_number: freshNumber() });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const m = res.body['data'];
    expect(m['display_name']).toBe('ללא שם');
    expect(m['name_he']).toBeUndefined();
    expect(m['name_en']).toBeUndefined();
    expect(m['gender']).toBeNull();
    expect(m['age']).toBeNull();
    const stored = (
      await owner`select c.display_name, c.name_he, c.name_en from app.customers c
        join app.member_records mr on mr.customer_id = c.id where mr.id = ${m['id']}`
    )[0]!;
    expect(stored).toMatchObject({ display_name: null, name_he: null, name_en: null });
    const list = await send('GET', w.manager, 'manager', `members?phone_e164=${encodeURIComponent(phone)}`);
    expect(list.body['data']).toHaveLength(1);
    expect(list.body['data'][0]['display_name']).toBe('ללא שם');
  });

  it('a wrong-script name stays NAME_INVALID', async () => {
    expectProblem(await register(w.manager, 'manager', { name_he: 'Dana' }), 400, 'NAME_INVALID');
  });

  it('registration with gender sets form_of_address', async () => {
    const cases: [string, string][] = [['male', 'masculine'], ['female', 'feminine'], ['other', 'prefer_not_to_say'], ['prefer_not_to_say', 'prefer_not_to_say']];
    for (const [gender, form] of cases) {
      const res = await register(w.receptionist, 'receptionist', { name_en: 'Dana Levi', gender });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body['data']).toMatchObject({ gender, form_of_address: form });
      expect(await storedDetails(res.body['data']['id'])).toMatchObject({ gender, form_of_address: form });
    }
  });

  it('registration with birth date and email stores them and answers with age and both keys', async () => {
    const res = await register(w.manager, 'manager', { name_en: 'Dana Levi', gender: 'female', birth_date: '2000-01-04', email: `  ${EMAIL} ` });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body['data']).toMatchObject({ gender: 'female', age: 27, birth_date: '2000-01-04', email: EMAIL });
    expect(await storedDetails(res.body['data']['id'])).toMatchObject({ gender: 'female', birth_date: '2000-01-04', email: EMAIL });
  });

  it('registration with a future birth_date is 400 DETAILS_INVALID, as is a bad gender-less email or an impossible date', async () => {
    const phone = randomPhone();
    const future = await send('POST', w.receptionist, 'receptionist', 'members', {
      phone_e164: phone,
      client_number: freshNumber(),
      birth_date: '2027-01-05',
    });
    expectProblem(future, 400, 'DETAILS_INVALID');
    expectProblem(await register(w.receptionist, 'receptionist', { birth_date: '2000-02-30' }), 400, 'DETAILS_INVALID');
    expectProblem(await register(w.receptionist, 'receptionist', { email: 'not-an-email' }), 400, 'DETAILS_INVALID');
    const n = (await owner`select count(*)::int as n from app.member_records where branch_id = ${w.b.branchId} and phone_e164 = ${phone}`)[0]!['n'];
    expect(n).toBe(0);
    // today itself is a valid birth date
    expect((await register(w.receptionist, 'receptionist', { birth_date: '2027-01-04' })).status).toBe(201);
  });
});

describe('member projection per role (D467)', () => {
  let m: MemberPerson; // a trainee of trainerA, who also has an email and a birth date
  let phone: string;

  beforeAll(async () => {
    m = await seededMember(w.trainerA);
    phone = (await owner`select phone_e164 from app.member_records where id = ${m.memberId}`)[0]!['phone_e164'] as string;
    // trainerT2 sees M only through an appointment (trainerA is the trainer of M)
    await bookWithT2(m);
  }, 60_000);

  const full = (d: Json): void => {
    expect(d).toMatchObject({ gender: 'female', age: 36, birth_date: BIRTH, email: EMAIL });
  };
  const basic = (d: Json): void => {
    expect(d['gender']).toBe('female');
    expect(d['age']).toBe(36);
    expect(Object.prototype.hasOwnProperty.call(d, 'birth_date')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(d, 'email')).toBe(false);
  };

  const viewers = (): [string, Actor, string, 'full' | 'basic'][] => [
    ['receptionist', w.receptionist, 'receptionist', 'full'],
    ['consultant', w.consultant, 'consultant', 'full'],
    ['fitness_manager', fitness, 'fitness_manager', 'full'],
    ['manager', w.manager, 'manager', 'full'],
    ['own trainer', w.trainerA, 'trainer', 'full'],
    ['other trainer with an appointment', trainerT2, 'trainer', 'basic'],
  ];

  it('the member reading themself gets all four keys (members cannot list; the single read is theirs)', async () => {
    const one = await send('GET', m, 'member', `members/${m.memberId}`);
    expect(one.status, JSON.stringify(one.body)).toBe(200);
    full(one.body['data']);
  });

  it('GET members and GET members/:id carry the keys the role may see, and the others are absent, not null', async () => {
    for (const [label, actor, role, level] of viewers()) {
      const one = await send('GET', actor, role, `members/${m.memberId}`);
      expect(one.status, `${label}: ${JSON.stringify(one.body)}`).toBe(200);
      (level === 'full' ? full : basic)(one.body['data']);
      const list = await send('GET', actor, role, `members?phone_e164=${encodeURIComponent(phone)}`);
      expect(list.status, `${label}: ${JSON.stringify(list.body)}`).toBe(200);
      const rows = (list.body['data'] as Json[]).filter((r) => r['id'] === m.memberId);
      expect(rows, label).toHaveLength(1);
      (level === 'full' ? full : basic)(rows[0]!);
    }
  });

  it('a trainer with no link to the member (no assignment, no appointment) does not see the member at all', async () => {
    expectProblem(await send('GET', w.trainerB, 'trainer', `members/${m.memberId}`), 404, 'NOT_FOUND');
  });

  it('a member without a birth date or gender carries null gender and age', async () => {
    const bare = await seedMemberActor(w.b);
    const res = await send('GET', w.manager, 'manager', `members/${bare.memberId}`);
    expect(res.body['data']).toMatchObject({ gender: null, age: null });
  });

  it('the names PATCH and the details PATCH answer with the same projection', async () => {
    const byTrainer = await patchDetails(w.trainerA, 'trainer', m.memberId, {
      gender: 'female',
      birth_date: BIRTH,
      expected_version: await versionOf(m.memberId),
    });
    expect(byTrainer.status, JSON.stringify(byTrainer.body)).toBe(200);
    full(byTrainer.body['data']);
    const viaManager = await send('PATCH', w.manager, 'manager', `members/${m.memberId}/names`, {
      name_he: null,
      name_en: 'Dana Levi',
      expected_member_version: await versionOf(m.memberId),
    });
    expect(viaManager.status, JSON.stringify(viaManager.body)).toBe(200);
    full(viaManager.body['data']);
  });
});

describe('PATCH members/:id/details', () => {
  it('a staff PATCH of member details with email is 400 INVALID_REQUEST, and so is the names PATCH (D467, only the client)', async () => {
    const m = await seededMember(w.trainerA);
    const version = await versionOf(m.memberId);
    expectProblem(
      await patchDetails(w.manager, 'manager', m.memberId, { gender: 'male', birth_date: BIRTH, email: 'staff.typed@example.invalid', expected_version: version }),
      400,
      'INVALID_REQUEST',
    );
    expectProblem(
      await send('PATCH', w.manager, 'manager', `members/${m.memberId}/names`, {
        name_he: null,
        name_en: 'Dana Levi',
        email: 'staff.typed@example.invalid',
        expected_member_version: version,
      }),
      400,
      'INVALID_REQUEST',
    );
    expect((await storedDetails(m.memberId))['email']).toBe(EMAIL);
    expect(await versionOf(m.memberId)).toBe(version);
  });

  it('own trainer ok, another trainer 403, a member 403', async () => {
    const m = await seededMember(w.trainerA);
    const version = await versionOf(m.memberId);
    const body = { gender: 'male', birth_date: '1991-06-06', expected_version: version };
    // a trainer with no link to M (no assignment, no appointment) cannot even see M: NOT_FOUND, as for the names
    expectProblem(await patchDetails(w.trainerB, 'trainer', m.memberId, body), 404, 'NOT_FOUND');
    expect((await storedDetails(m.memberId))['gender']).toBe('female');
    expectProblem(await patchDetails(m, 'member', m.memberId, body), 403, 'STAFF_GRANT_REQUIRED');
    const ok = await patchDetails(w.trainerA, 'trainer', m.memberId, body);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body['data']).toMatchObject({ id: m.memberId, gender: 'male', birth_date: '1991-06-06', email: EMAIL });
    expect(await storedDetails(m.memberId)).toMatchObject({ gender: 'male', birth_date: '1991-06-06', form_of_address: 'masculine' });
  });

  it('a trainer who sees the member only through an appointment is 403 FORBIDDEN (the reach is trainees only)', async () => {
    const m = await seededMember(w.trainerA);
    await bookWithT2(m);
    const res = await patchDetails(trainerT2, 'trainer', m.memberId, { gender: 'male', birth_date: BIRTH, expected_version: await versionOf(m.memberId) });
    expectProblem(res, 403, 'FORBIDDEN');
    expect(await storedDetails(m.memberId)).toMatchObject({ gender: 'female', birth_date: BIRTH });
    expect(await detailsAudit(m.memberId)).toHaveLength(0);
  });

  it('the details of a member of another branch are NOT_FOUND, like a missing member', async () => {
    const m = await seededMember(w.trainerA);
    const body = { gender: 'male', birth_date: BIRTH, expected_version: await versionOf(m.memberId) };
    const elsewhere = await patchDetails(manager2, 'manager', m.memberId, body, { branch: b2 });
    const missing = await patchDetails(manager2, 'manager', randomUUID(), body, { branch: b2 });
    expectProblem(elsewhere, 404, 'NOT_FOUND');
    expect(missing.status).toBe(elsewhere.status);
    expect(missing.body['code']).toBe(elsewhere.body['code']);
    expect((await storedDetails(m.memberId))['gender']).toBe('female');
  });

  it('a stale expected_version is 409 VERSION_CONFLICT and writes nothing', async () => {
    const m = await seededMember(w.trainerA);
    const version = await versionOf(m.memberId);
    expectProblem(await patchDetails(w.manager, 'manager', m.memberId, { gender: 'male', birth_date: BIRTH, expected_version: version + 3 }), 409, 'VERSION_CONFLICT');
    expect((await storedDetails(m.memberId))['gender']).toBe('female');
    expect(await detailsAudit(m.memberId)).toHaveLength(0);
    expect(await versionOf(m.memberId)).toBe(version);
  });

  it('the audit row holds before and after, and the version moves', async () => {
    const m = await seededMember(w.trainerA);
    const version = await versionOf(m.memberId);
    const res = await patchDetails(w.manager, 'manager', m.memberId, { gender: 'other', birth_date: '1985-03-03', expected_version: version });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']['version']).toBeGreaterThan(version);
    const rows = await detailsAudit(m.memberId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actor_role: 'manager',
      staff: w.manager.staffId,
      before_redacted: { gender: 'female', birth_date: BIRTH },
      after_redacted: { gender: 'other', birth_date: '1985-03-03' },
    });
    expect(rows[0]!['operation_id']).not.toBeNull();
    // the same values again change nothing and write no second audit row
    const again = await patchDetails(w.manager, 'manager', m.memberId, { gender: 'other', birth_date: '1985-03-03', expected_version: res.body['data']['version'] });
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect(await detailsAudit(m.memberId)).toHaveLength(1);
  });

  it('null clears gender and birth date; a future or impossible date is 400 DETAILS_INVALID', async () => {
    const m = await seededMember(w.trainerA);
    const version = await versionOf(m.memberId);
    expectProblem(await patchDetails(w.manager, 'manager', m.memberId, { gender: 'male', birth_date: '2027-01-05', expected_version: version }), 400, 'DETAILS_INVALID');
    expectProblem(await patchDetails(w.manager, 'manager', m.memberId, { gender: 'male', birth_date: '1899-12-31', expected_version: version }), 400, 'DETAILS_INVALID');
    expectProblem(await patchDetails(w.manager, 'manager', m.memberId, { gender: 'male', birth_date: '2000-02-30', expected_version: version }), 400, 'DETAILS_INVALID');
    expectProblem(await patchDetails(w.manager, 'manager', m.memberId, { gender: 'robot', birth_date: BIRTH, expected_version: version }), 400, 'INVALID_REQUEST');
    const cleared = await patchDetails(w.manager, 'manager', m.memberId, { gender: null, birth_date: null, expected_version: version });
    expect(cleared.status, JSON.stringify(cleared.body)).toBe(200);
    expect(cleared.body['data']).toMatchObject({ gender: null, age: null });
    expect(await storedDetails(m.memberId)).toMatchObject({ gender: null, birth_date: null });
  });

  it('idempotent replay answers the same and writes one audit row', async () => {
    const m = await seededMember(w.trainerA);
    const key = randomUUID();
    const body = { gender: 'male', birth_date: '1992-02-02', expected_version: await versionOf(m.memberId) };
    const first = await patchDetails(w.manager, 'manager', m.memberId, body, { key });
    const second = await patchDetails(w.manager, 'manager', m.memberId, body, { key });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(second.body['data']).toEqual(first.body['data']);
    expect(await detailsAudit(m.memberId)).toHaveLength(1);
  });
});

describe('age is computed in Asia/Jerusalem, never in SQL', () => {
  const ageAt = async (instant: string, birth: string): Promise<number> => {
    const m = await seededMember(w.trainerA);
    await owner`update app.customers set birth_date = ${birth}::date
      where id = (select customer_id from app.member_records where id = ${m.memberId})`;
    clock = new Date(instant);
    try {
      const res = await send('GET', w.manager, 'manager', `members/${m.memberId}`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return res.body['data']['age'] as number;
    } finally {
      clock = new Date('2027-01-04T10:00:00Z');
    }
  };

  it('at 22:30 UTC on the day before a birthday it is already the birthday in Jerusalem (winter, UTC+2)', async () => {
    // 2027-01-04T22:30Z is 00:30 on 5 January in Jerusalem: born 2000-01-05 is 27; read as UTC it would be 26
    expect(await ageAt('2027-01-04T22:30:00Z', '2000-01-05')).toBe(27);
  });

  it('age in summer time (UTC+3)', async () => {
    // 2027-07-04T21:30Z is 00:30 on 5 July in Jerusalem
    expect(await ageAt('2027-07-04T21:30:00Z', '2000-07-05')).toBe(27);
  });
});
