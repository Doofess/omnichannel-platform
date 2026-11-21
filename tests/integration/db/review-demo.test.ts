import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { demoMain } from '../../../packages/branch-setup/src/demo-cli.js';
import { seedDemo } from '../../../packages/branch-setup/src/demo.js';
import { STAGING } from '../../../packages/branch-setup/src/spec.js';
import postgres from 'postgres';
import { DATABASE_URL, asApi, asApiRaw, expectRule, owner, roleUrl } from './support/db.js';
import {
  randomPhone,
  registerPhone,
  seedAccount,
  seedBranchProfile,
  seedBranch,
  seedMember,
  seedSession,
  seedStaff,
  seedStaffActor,
} from './support/fixtures.js';

// Phone sign-in server plan, Task 7: store-review logins and the demo organization. A review number signs in with a
// fixed code, but only when the operator listed the number in app.review_phones and every row that holds it is in an
// organization the operator marked is_demo.

/** A member of a fresh organization whose number is registered, as a signed-in member's would be. */
async function memberPhoneIn(b: { orgId: string; branchId: string }): Promise<string> {
  const phone = randomPhone();
  const { memberId } = await seedMember(b, { phone });
  await registerPhone(b, memberId, phone);
  return phone;
}

const makeDemo = (orgId: string) => owner`update app.organizations set is_demo = true where id = ${orgId}`;
const listReview = (phone: string) => owner`insert into app.review_phones (phone_e164) values (${phone}) on conflict do nothing`;
const reviewOk = async (phone: string) =>
  (await owner`select app.sign_in_review_phone_ok(${phone}) as ok`)[0]!['ok'] as boolean;

describe('organizations.is_demo', () => {
  it('app_api cannot set is_demo', async () => {
    const b = await seedBranch();
    const manager = await seedStaffActor(b, 'manager', { write: true });
    const ctx = { orgId: b.orgId, branchId: b.branchId, actor: manager };
    await expectRule(
      asApi(ctx, (tx) => tx`update app.organizations set is_demo = true where id = ${b.orgId}`),
      'FORBIDDEN',
    );
    // the same manager still edits the rest of the row, and the flag stays false
    await asApi(ctx, (tx) => tx`update app.organizations set name = ${'renamed-' + b.orgId} where id = ${b.orgId}`);
    expect((await owner`select is_demo from app.organizations where id = ${b.orgId}`)[0]!['is_demo']).toBe(false);
  });

  it('the database owner sets and clears it', async () => {
    const b = await seedBranch();
    await makeDemo(b.orgId);
    expect((await owner`select is_demo from app.organizations where id = ${b.orgId}`)[0]!['is_demo']).toBe(true);
    await owner`update app.organizations set is_demo = false where id = ${b.orgId}`;
    expect((await owner`select is_demo from app.organizations where id = ${b.orgId}`)[0]!['is_demo']).toBe(false);
  });
});

describe('sign_in_review_phone_ok', () => {
  it('is false with no rows, false when one row is in a normal organization, true when every row is in demo organizations', async () => {
    const unheld = randomPhone();
    await listReview(unheld);
    expect(await reviewOk(unheld)).toBe(false); // listed, but no row holds it

    const a = await seedBranch();
    const phone = await memberPhoneIn(a);
    await listReview(phone);
    expect(await reviewOk(phone)).toBe(false); // a normal organization
    await makeDemo(a.orgId);
    expect(await reviewOk(phone)).toBe(true); // every row is in a demo organization

    const normal = await seedBranch();
    await seedStaff(normal.orgId, phone); // the same number is also staff in a normal organization
    expect(await reviewOk(phone)).toBe(false);

    const demoToo = await seedBranch();
    await makeDemo(demoToo.orgId);
    const staffPhone = randomPhone();
    await seedStaff(demoToo.orgId, staffPhone); // a staff-only number in a demo organization
    await listReview(staffPhone);
    expect(await reviewOk(staffPhone)).toBe(true);
  });

  it('is false for a number whose rows are all in demo organizations but which the operator has not listed', async () => {
    // A demo organization's trainer may register numbers (members.register); those are not review numbers.
    const b = await seedBranch();
    await makeDemo(b.orgId);
    const phone = await memberPhoneIn(b);
    expect(await reviewOk(phone)).toBe(false);
    await listReview(phone);
    expect(await reviewOk(phone)).toBe(true);
  });

  it('sign_in_code_eligible is false for a number only a demo organization holds, until the operator lists it', async () => {
    const eligible = async (phone: string, client = 'android') =>
      (await owner`select app.sign_in_code_eligible(${phone}, ${client}) as ok`)[0]!['ok'] as boolean;
    const demo = await seedBranch();
    await makeDemo(demo.orgId);
    const memberPhone = await memberPhoneIn(demo);
    expect(await eligible(memberPhone)).toBe(false); // a demo trainer could register any number
    const staffPhone = randomPhone();
    await seedStaff(demo.orgId, staffPhone);
    expect(await eligible(staffPhone, 'windows')).toBe(false);
    await listReview(memberPhone);
    await listReview(staffPhone);
    expect(await eligible(memberPhone)).toBe(true);
    expect(await eligible(staffPhone, 'windows')).toBe(true);

    // A number a normal organization also holds, and a number only a normal organization holds, are unaffected.
    const normal = await seedBranch();
    const shared = await memberPhoneIn(demo);
    await seedStaff(normal.orgId, shared);
    expect(await eligible(shared)).toBe(true);
    expect(await eligible(await memberPhoneIn(normal))).toBe(true);
    expect(await eligible(randomPhone())).toBe(false); // a number nobody holds is still not eligible
  });

  it('sign_in_code_eligible is false until the operator lists it, even when a dead row in a normal organization also holds the number', async () => {
    const eligible = async (phone: string) =>
      (await owner`select app.sign_in_code_eligible(${phone}, 'android') as ok`)[0]!['ok'] as boolean;
    const demo = await seedBranch();
    await makeDemo(demo.orgId);
    const phone = await memberPhoneIn(demo); // a registered member row, only in the demo organization
    const normal = await seedBranch();
    const dead = await seedStaff(normal.orgId, phone); // a staff row of a normal organization that grants no eligibility
    await owner`update app.staff_members set state = 'disabled' where id = ${dead}`;
    expect(await eligible(phone)).toBe(false);
    await listReview(phone);
    expect(await eligible(phone)).toBe(true);
  });

  it('app_api can neither read nor write app.review_phones', async () => {
    const phone = randomPhone();
    await expect(asApiRaw((tx) => tx`insert into app.review_phones (phone_e164) values (${phone})`)).rejects.toMatchObject({
      code: '42501',
    });
    await expect(asApiRaw((tx) => tx`select phone_e164 from app.review_phones`)).rejects.toMatchObject({ code: '42501' });
  });

  it('app_api may call it', async () => {
    const b = await seedBranch();
    await makeDemo(b.orgId);
    const phone = await memberPhoneIn(b);
    await listReview(phone);
    const rows = await asApiRaw((tx) => tx`select app.sign_in_review_phone_ok(${phone}) as ok`);
    expect(rows[0]!['ok']).toBe(true);
  });
});

describe('seedDemo', () => {
  const ids = () => ({ orgId: randomUUID(), branchId: randomUUID(), trainerId: randomUUID(), memberId: randomUUID(), customerId: randomUUID() });

  it('creates one demo organization with a trainer and a member assigned to them, and a second run creates nothing', async () => {
    const one = ids();
    const input = { memberPhone: randomPhone(), trainerPhone: randomPhone(), ids: one };
    const first = await seedDemo(owner, input);
    expect(first.created).toBeGreaterThan(0);

    expect((await owner`select is_demo from app.organizations where id = ${one.orgId}`)[0]!['is_demo']).toBe(true);
    const hours = await owner`select count(*)::int as n from app.branch_opening_hours where branch_id = ${one.branchId}`;
    expect(hours[0]!['n']).toBe(8);
    const [trainer] = await owner`
      select state, account_id, phone_e164 from app.staff_members where id = ${one.trainerId} and organization_id = ${one.orgId}`;
    expect(trainer).toMatchObject({ state: 'invited', account_id: null, phone_e164: input.trainerPhone });
    const grants = await owner`
      select role from app.staff_role_grants where staff_id = ${one.trainerId} and branch_id = ${one.branchId} and revoked_at is null`;
    expect(grants.map((g) => g['role'])).toEqual(['trainer']);
    const [assignment] = await owner`
      select trainer_staff_id, valid_until from app.trainer_assignments where member_id = ${one.memberId}`;
    expect(assignment).toMatchObject({ trainer_staff_id: one.trainerId, valid_until: null });
    const [member] = await owner`select phone_e164, active, admission_state from app.member_records where id = ${one.memberId}`;
    expect(member).toMatchObject({ phone_e164: input.memberPhone, active: true, admission_state: 'registered' });
    expect((await owner`select count(*)::int as n from app.phone_registry where member_id = ${one.memberId}`)[0]!['n']).toBe(1);
    const listed = await owner`
      select phone_e164 from app.review_phones where phone_e164 in ${owner([input.memberPhone, input.trainerPhone])}`;
    expect(listed.map((r) => r['phone_e164']).sort()).toEqual([input.memberPhone, input.trainerPhone].sort());
    // the review gate follows from the rows
    expect(await reviewOk(input.memberPhone)).toBe(true);
    expect(await reviewOk(input.trainerPhone)).toBe(true);

    const second = await seedDemo(owner, input);
    expect(second.created).toBe(0);
    // The staff-number trigger takes the organization's counter before an insert finds its row, so a re-run must not insert.
    const [counter] = await owner`
      select c.last_value::int as last_value, (select max(staff_number)::int from app.staff_members where organization_id = ${one.orgId}) as max
        from app.org_counters c where c.organization_id = ${one.orgId} and c.counter = 'staff_number'`;
    expect(counter).toMatchObject({ last_value: 1, max: 1 });
  });

  it('gives the demo branch a profile with only the made-up address, keeps it on a re-run, and hides the branch from the public list', async () => {
    const one = ids();
    const input = { memberPhone: randomPhone(), trainerPhone: randomPhone(), ids: one };
    await seedDemo(owner, input);
    const profiles = await owner`
      select address_he, address_en, latitude, longitude, google_place_id, customer_service_phone_e164, background_media_id
        from app.branch_profiles where branch_id = ${one.branchId}`;
    expect(profiles).toHaveLength(1);
    expect(profiles[0]).toMatchObject({
      address_he: STAGING.addressHe,
      address_en: STAGING.addressEn,
      latitude: null,
      longitude: null,
      google_place_id: null,
      customer_service_phone_e164: null,
      background_media_id: null,
    });
    expect((await owner`select count(*)::int as n from app.media_objects where branch_id = ${one.branchId}`)[0]!['n']).toBe(0);

    // a second run leaves the profile as it was
    await owner`update app.branch_profiles set address_en = 'edited' where branch_id = ${one.branchId}`;
    expect((await seedDemo(owner, input)).created).toBe(0);
    expect((await owner`select address_en from app.branch_profiles where branch_id = ${one.branchId}`)[0]!['address_en']).toBe('edited');

    // the reviewer's branch page answers, but the public list does not show the demo branch
    const info = await owner`select branch_id from app.public_branch_info(${one.branchId})`;
    expect(info).toHaveLength(1);
    const normal = await seedBranch();
    await seedBranchProfile(normal);
    const listed = (await owner`select branch_id::text as id from app.public_branches()`).map((r) => r['id']);
    expect(listed).not.toContain(one.branchId);
    expect(listed).toContain(normal.branchId);
  });

  it('refuses, and writes nothing, when the public branch list would show the demo branch (D492)', async () => {
    // An organization with the demo id that is not marked is_demo stands in for a database where app.public_branches()
    // does not yet leave demo organizations out (migration 20261121000500 not applied): either way the list shows it.
    const one = ids();
    await owner`insert into app.organizations (id, name) values (${one.orgId}, ${'unmarked-' + one.orgId})`;
    await expect(seedDemo(owner, { memberPhone: randomPhone(), trainerPhone: randomPhone(), ids: one })).rejects.toThrow(
      'DEMO_LISTED',
    );
    expect((await owner`select 1 from app.branches where id = ${one.branchId}`).length).toBe(0);
    expect((await owner`select 1 from app.branch_profiles where branch_id = ${one.branchId}`).length).toBe(0);
  });

  it('refuses a login that is not the database owner, and writes nothing', async () => {
    const one = ids();
    const notOwner = postgres(roleUrl('app_operator', 'local-only-operator'), { max: 1, onnotice: () => {} });
    try {
      await expect(seedDemo(notOwner, { memberPhone: randomPhone(), trainerPhone: randomPhone(), ids: one })).rejects.toThrow('NOT_OWNER');
    } finally {
      await notOwner.end({ timeout: 5 });
    }
    expect((await owner`select 1 from app.organizations where id = ${one.orgId}`).length).toBe(0);
  });
});

describe('demoMain', () => {
  const lines = () => {
    const out: string[] = [];
    return { out, push: (l: string) => out.push(l) };
  };
  const logins = (member: string, trainer: string) =>
    JSON.stringify([
      { phone_e164: member, code: '246810' },
      { phone_e164: trainer, code: '135790' },
    ]);

  it('refuses a non-local database without --confirm, before connecting, and prints no phone or code', async () => {
    const member = randomPhone();
    const trainer = randomPhone();
    const l = lines();
    const code = await demoMain(
      [],
      { SETUP_DATABASE_URL: 'postgresql://postgres@db.invalid:5432/postgres', REVIEW_LOGINS: logins(member, trainer) },
      l.push,
    );
    expect(code).toBe(2);
    expect(l.out).toEqual(['Refused: add --confirm 1e1fe872 for a non-local database.']);
  });

  it('refuses a wrong --confirm value', async () => {
    const l = lines();
    const code = await demoMain(
      ['--confirm', '58f26f81'],
      { SETUP_DATABASE_URL: 'postgresql://postgres@db.invalid:5432/postgres', REVIEW_LOGINS: logins(randomPhone(), randomPhone()) },
      l.push,
    );
    expect(code).toBe(2);
    expect(l.out).toEqual(['Refused: add --confirm 1e1fe872 for a non-local database.']);
  });

  it.each([
    ['a user key', 'postgresql://postgres@127.0.0.1:1/postgres?user=other'],
    ['a database key', 'postgresql://postgres@127.0.0.1:1/postgres?database=other'],
    ['sslmode with another key', 'postgresql://postgres@127.0.0.1:1/postgres?sslmode=require&options=x'],
  ])('refuses %s in the query, before connecting', async (_label, url) => {
    const l = lines();
    const code = await demoMain([], { SETUP_DATABASE_URL: url, REVIEW_LOGINS: logins(randomPhone(), randomPhone()) }, l.push);
    expect(code).toBe(2);
    expect(l.out).toEqual(['Refused: SETUP_DATABASE_URL may carry only sslmode after the "?".']);
  });

  it.each([
    ['user', 'postgresql://%zz@127.0.0.1:1/postgres'],
    ['database', 'postgresql://postgres@127.0.0.1:1/%zz'],
  ])('refuses a malformed percent-encoding in the %s as not a database URL, before connecting', async (_label, url) => {
    const l = lines();
    const code = await demoMain([], { SETUP_DATABASE_URL: url, REVIEW_LOGINS: logins(randomPhone(), randomPhone()) }, l.push);
    expect(code).toBe(2);
    expect(l.out).toEqual(['Refused: SETUP_DATABASE_URL is not a database URL.']);
  });

  it.each([undefined, '', 'not json', '[]', JSON.stringify([{ phone_e164: '+972500000099', code: '246810' }])])(
    'refuses REVIEW_LOGINS %j, which does not name a member and a trainer',
    async (value) => {
      const l = lines();
      const code = await demoMain([], { SETUP_DATABASE_URL: DATABASE_URL, REVIEW_LOGINS: value }, l.push);
      expect(code).toBe(2);
      expect(l.out).toEqual(['Refused: REVIEW_LOGINS must list the member first and the trainer second.']);
    },
  );

  it('seeds the local database, then a second run creates nothing, and neither prints a phone or a code', async () => {
    const member = randomPhone();
    const trainer = randomPhone();
    const env = { SETUP_DATABASE_URL: DATABASE_URL, REVIEW_LOGINS: logins(member, trainer) };
    const first = lines();
    expect(await demoMain([], env, first.push)).toBe(0);
    const second = lines();
    expect(await demoMain([], env, second.push)).toBe(0);
    expect(second.out).toContain('Created 0 rows.');
    for (const line of [...first.out, ...second.out]) {
      expect(line).not.toContain(member);
      expect(line).not.toContain(trainer);
      expect(line).not.toContain('246810');
      expect(line).not.toContain('135790');
    }
  });
});

describe('sign_in_lookup for a review number', () => {
  const MONTHS = (n: number) => `${n} months`;

  /** An enabled account holding the phone and last used `months` ago. */
  async function accountUnusedFor(phone: string, months: number): Promise<string> {
    const id = await seedAccount();
    await owner`
      update app.app_accounts
         set verified_phone_e164 = ${phone}, phone_verified_at = now(), phone_proof_revision = 1,
             created_at = now() - ${MONTHS(months + 1)}::interval
       where id = ${id}`;
    await seedSession(id);
    await owner`
      update app.session_access
         set signed_in_at = now() - ${MONTHS(months)}::interval, created_at = now() - ${MONTHS(months)}::interval,
             last_seen_at = now() - ${MONTHS(months)}::interval
       where account_id = ${id}`;
    return id;
  }
  const dormant = async (phone: string) =>
    (await asApiRaw((tx) => tx`select dormant from app.sign_in_lookup(${phone})`))[0]!['dormant'] as boolean;

  it('a review number unused for 13 months is not dormant; the same in a normal organization is', async () => {
    const demo = await seedBranch();
    await makeDemo(demo.orgId);
    const reviewPhone = await memberPhoneIn(demo);
    await listReview(reviewPhone);
    await accountUnusedFor(reviewPhone, 13);
    expect(await dormant(reviewPhone)).toBe(false);

    // a number in the demo organization that the operator has not listed is dormant like any other
    const unlistedPhone = await memberPhoneIn(demo);
    await accountUnusedFor(unlistedPhone, 13);
    expect(await dormant(unlistedPhone)).toBe(true);

    const normal = await seedBranch();
    const normalPhone = await memberPhoneIn(normal);
    await accountUnusedFor(normalPhone, 13);
    expect(await dormant(normalPhone)).toBe(true);

    // a number held by a normal organization as well is not a review number, so it is dormant too
    const both = await seedBranch();
    const mixedPhone = await memberPhoneIn(demo);
    await listReview(mixedPhone);
    await seedStaff(both.orgId, mixedPhone);
    await accountUnusedFor(mixedPhone, 13);
    expect(await dormant(mixedPhone)).toBe(true);
  });

  it('an account used a month ago is not dormant, in either kind of organization', async () => {
    const demo = await seedBranch();
    await makeDemo(demo.orgId);
    const phone = await memberPhoneIn(demo);
    await accountUnusedFor(phone, 1);
    expect(await dormant(phone)).toBe(false);
  });
});
