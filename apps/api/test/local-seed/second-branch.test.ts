import { randomUUID } from 'node:crypto';
import { Temporal } from 'temporal-polyfill';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asApi, owner, roleUrl } from '../../../../tests/integration/db/support/db.js';
import {
  randomPhone,
  seedAccount,
  seedBranch,
  seedRegularHours,
  seedSession,
  type Branch,
} from '../../../../tests/integration/db/support/fixtures.js';
import { createDb } from '../../src/db/client.js';
import { buildRoster, type RosterPhones } from '../../src/local-seed/roster.js';
import { seedSecondBranch } from '../../src/local-seed/second-branch.js';
import { seedPeopleAndAvailability } from '../../src/local-seed/write.js';

const wdb = createDb(roleUrl('app_worker_authenticator', 'local-only-worker'), { max: 4 });
afterAll(async () => {
  await wdb.$client.end({ timeout: 1 });
});

const today = Temporal.Now.instant().toZonedDateTimeISO('Asia/Jerusalem').toPlainDate();
const draw = (n: number): string[] => Array.from({ length: n }, () => randomPhone());

const count = async (sql: string, ...params: string[]): Promise<number> =>
  (await owner.unsafe(`select count(*)::int as n from ${sql}`, params))[0]!['n'] as number;

describe('seedSecondBranch', () => {
  let b: Branch;
  let phones: RosterPhones;
  let managerPhone: string;
  let managerId: string;
  let receptionistStaffId: string;
  let branch2: string;

  beforeAll(async () => {
    b = await seedBranch();
    await seedRegularHours(b);
    const signIn = draw(7);
    const staffPhones = draw(10);
    const memberPhones = draw(4);
    phones = {
      signIn: {
        trainer: signIn[0]!,
        consultant: signIn[1]!,
        receptionist: signIn[2]!,
        member: signIn[3]!,
        viceManager: signIn[4]!,
        fitnessManager: signIn[5]!,
        inactiveMember: signIn[6]!,
      },
      staff: (i) => staffPhones[i]!,
      member: (i) => memberPhones[i]!,
    };
    await seedPeopleAndAvailability(owner, wdb, b, buildRoster({ today, phones, memberCount: 4 }), today);
    // the device script's manager is not in the roster: the test makes one, with a manager grant in the first branch
    managerPhone = randomPhone();
    managerId = randomUUID();
    await owner.begin(async (tx) => {
      await tx`
        insert into app.staff_members (id, organization_id, display_name, state, phone_e164)
        values (${managerId}, ${b.orgId}, 'seed-test manager', 'active', ${managerPhone})`;
      await tx`
        insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
        values (${b.orgId}, ${b.branchId}, ${managerId}, 'manager', true, true)`;
    });
    const [r] = await owner`select id::text as id from app.staff_members where organization_id = ${b.orgId} and phone_e164 = ${phones.signIn.receptionist}`;
    receptionistStaffId = r!['id'] as string;
    branch2 = (await seedSecondBranch(owner, b, phones, { managerPhone })).branchId;
  }, 120_000);

  const snapshot = async () => ({
    branches: await count('app.branches where organization_id = $1', b.orgId),
    settings: await count('app.branch_pilot_settings where branch_id = $1', branch2),
    grants: await count('app.staff_role_grants where branch_id = $1', branch2),
    cards: await count('app.member_records where branch_id = $1', branch2),
    registry: await count('app.phone_registry where branch_id = $1', branch2),
    customers: await count('app.customers where organization_id = $1', b.orgId),
  });

  it('seeds a second branch where the manager is staff and the receptionist is a client', async () => {
    const [br] = await owner`select organization_id::text as org, name_en, name_he, timezone from app.branches where id = ${branch2}`;
    expect(br).toMatchObject({ org: b.orgId, name_en: 'Landmark North', name_he: 'לנדמרק צפון', timezone: 'Asia/Jerusalem' });
    expect(await count('app.branch_pilot_settings where branch_id = $1', branch2)).toBe(1);

    const grants = await owner`
      select branch_id::text as branch, can_read, can_write from app.staff_role_grants
       where staff_id = ${managerId} and role = 'manager' and revoked_at is null order by branch`;
    expect(grants.map((g) => g['branch']).sort()).toEqual([b.branchId, branch2].sort());
    expect(grants.every((g) => g['can_read'] === true && g['can_write'] === true)).toBe(true);

    const [card] = await owner`
      select admission_state from app.member_records where branch_id = ${branch2} and phone_e164 = ${phones.signIn.receptionist}`;
    expect(card!['admission_state']).toBe('registered');
    expect(await count('app.phone_registry where branch_id = $1 and phone_e164 = $2', branch2, phones.signIn.receptionist)).toBe(1);
    expect(await count('app.staff_role_grants where branch_id = $1 and staff_id = $2', branch2, receptionistStaffId)).toBe(0);
    expect(await count('app.staff_role_grants where branch_id = $1 and staff_id = $2 and revoked_at is null', b.branchId, receptionistStaffId)).toBe(1);

    const before = await snapshot();
    expect(await seedSecondBranch(owner, b, phones, { managerPhone })).toEqual({ branchId: branch2 });
    expect(await snapshot()).toEqual(before);
    expect(before).toMatchObject({ settings: 1, grants: 1, cards: 1, registry: 1 });
  });

  it("the receptionist's next sign-in binds the second branch's card", async () => {
    // The seed makes no account, so the test links one: a verified phone, the staff row, a session with current proof.
    const accountId = await seedAccount();
    await owner.begin(async (tx) => {
      await tx`
        update app.app_accounts
           set verified_phone_e164 = ${phones.signIn.receptionist}, phone_verified_at = now(), phone_proof_revision = 1
         where id = ${accountId}`;
      await tx`update app.staff_members set account_id = ${accountId}, state = 'active' where id = ${receptionistStaffId}`;
    });
    const sessionId = await seedSession(accountId);
    const actor = { accountId, sessionId, role: 'account' as const, staffId: receptionistStaffId };
    const n = await asApi({ orgId: '', branchId: '', actor }, async (tx) =>
      (await tx`select app.admit_staff_client_branches() as n`)[0]!['n'] as number,
    );
    expect(n).toBe(1);
    const [binding] = await owner`
      select b.branch_id::text as branch, m.phone_e164 from app.member_auth_bindings b
        join app.member_records m on m.id = b.member_id
       where b.account_id = ${accountId} and b.revoked_at is null`;
    expect(binding).toMatchObject({ branch: branch2, phone_e164: phones.signIn.receptionist });
  });
});
