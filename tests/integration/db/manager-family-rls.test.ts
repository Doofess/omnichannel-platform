import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import {
  MANAGER_FAMILY,
  ROLE_RANK,
  STAFF_ROLES,
  type StaffRole,
} from '../../../packages/booking-domain/src/roles.js';
import { asApi, asApiRaw, owner, type ApiContext } from './support/db.js';
import {
  assignTrainer,
  bookConsultantMeeting,
  bookTrainerSession,
  deskReference,
  insertAppointment,
  randomPhone,
  seedAccount,
  seedBranch,
  seedBranchIn,
  seedBranchProfile,
  seedImportBatch,
  seedImportRow,
  seedMember,
  seedMemberActor,
  seedOperation,
  seedPackage,
  seedPeriod,
  seedProvider,
  seedRegularHours,
  seedSession,
  seedSpecialHours,
  seedStaff,
  seedStaffActor,
  seedType,
  type Actor,
  type Branch,
} from './support/fixtures.js';

/**
 * Plan 30, Task 3: where the manager-family roles differ (spec section 3), the policies and functions check the
 * permission, not the role family. Every write runs as app_api through asApi and is rolled back (a "dry" run), so the
 * deferred funding and reconciliation checks never fire; an allowed case is the outcome 'ok', a refused one names how:
 * 'denied' (RLS WITH CHECK, 42501), 'none' (RLS hid the row: zero rows changed), 'forbidden' (a guard trigger or a
 * function raised FORBIDDEN or STAFF_GRANT_REQUIRED).
 */

const START = '2027-01-03T10:00:00+02:00'; // a Sunday, inside the D150 hours
const LATER = '2027-01-03T12:00:00+02:00';
type Tx = postgres.TransactionSql;

const ctxOf = (b: Branch, actor: Actor): ApiContext => ({ orgId: b.orgId, branchId: b.branchId, actor });

class DryRun<T> {
  constructor(readonly value: T) {}
}
async function dry<T>(b: Branch, actor: Actor, fn: (tx: Tx) => Promise<T>): Promise<T> {
  try {
    await asApi(ctxOf(b, actor), async (tx) => {
      throw new DryRun(await fn(tx));
    });
  } catch (e) {
    if (e instanceof DryRun) return e.value as T;
    throw e;
  }
  throw new Error('unreachable');
}

type Outcome = 'ok' | 'denied' | 'none' | 'forbidden' | string;

/** Runs one write as the actor and classifies the result. Anything unexpected comes back as `err:<code>:<message>`. */
function attempt(b: Branch, actor: Actor, fn: (tx: Tx) => Promise<unknown>): Promise<Outcome> {
  return dry(b, actor, async (tx): Promise<Outcome> => {
    try {
      const r = await fn(tx);
      const count = (r as { count?: number } | null | undefined)?.count;
      return count === 0 ? 'none' : 'ok';
    } catch (e) {
      const err = e as { code?: string; message?: string };
      if (err.code === '42501') return 'denied';
      if (err.message === 'FORBIDDEN' || err.message === 'STAFF_GRANT_REQUIRED') return 'forbidden';
      return `err:${err.code}:${err.message}`;
    }
  });
}

/** A fresh branch with one write-granted actor per staff role. */
async function world() {
  const b = await seedBranch();
  const actors = {} as Record<StaffRole, Actor>;
  for (const role of STAFF_ROLES) actors[role] = await seedStaffActor(b, role, { write: true });
  return { b, a: actors };
}
type World = Awaited<ReturnType<typeof world>>;

/** Asserts the outcome per role: roles in `allowed` get 'ok'; every other listed role gets `refused`. */
async function expectByRole(
  w: World,
  roles: readonly StaffRole[],
  allowed: readonly StaffRole[],
  refused: Outcome,
  fn: (tx: Tx, role: StaffRole) => Promise<unknown>,
): Promise<void> {
  const got: Record<string, Outcome> = {};
  const want: Record<string, Outcome> = {};
  for (const role of roles) {
    got[role] = await attempt(w.b, w.a[role], (tx) => fn(tx, role));
    want[role] = allowed.includes(role) ? 'ok' : refused;
  }
  expect(got).toEqual(want);
}

const FAMILY = MANAGER_FAMILY;
const NO_FITNESS: readonly StaffRole[] = ['manager', 'vice_manager', 'area_manager', 'chain_admin'];
const FAMILY_ROLES: readonly StaffRole[] = FAMILY;

describe('helper functions', () => {
  it('role_rank equals ROLE_RANK', async () => {
    const rows = await owner<{ role: string; rank: number }[]>`
      select r as role, app.role_rank(r) as rank from unnest(${[...STAFF_ROLES]}::text[]) as r`;
    expect(Object.fromEntries(rows.map((r) => [r.role, r.rank]))).toEqual(ROLE_RANK);
  });

  it('role_in_manager_family is true for exactly the manager family, and false for null and unknown roles', async () => {
    const rows = await owner<{ role: string | null; fam: boolean }[]>`
      select r as role, app.role_in_manager_family(r) as fam
        from unnest(${[...STAFF_ROLES, 'member', 'operator', 'account', 'nope']}::text[]) as r`;
    const got = rows.filter((r) => r.fam).map((r) => r.role).sort();
    expect(got).toEqual([...FAMILY].sort());
    const [n] = await owner<{ fam: boolean }[]>`select app.role_in_manager_family(null) as fam`;
    expect(n?.fam).toBe(false);
  });
});

describe('staff.admin: staff members and role grants', () => {
  it('only staff.admin roles insert and update staff members', async () => {
    const w = await world();
    const roles = STAFF_ROLES;
    await expectByRole(w, roles, NO_FITNESS, 'denied', (tx) => tx`
      insert into app.staff_members (id, organization_id, display_name, state)
      values (${randomUUID()}, ${w.b.orgId}, 'synthetic', 'active')`);
    const staffId = await seedStaff(w.b.orgId);
    await expectByRole(w, roles, NO_FITNESS, 'none', (tx) => tx`
      update app.staff_members set display_name = 'renamed' where id = ${staffId}`);
  });

  it('only staff.admin roles insert a role grant (a fitness manager and a trainer are refused)', async () => {
    const w = await world();
    await expectByRole(w, STAFF_ROLES, NO_FITNESS, 'denied', async (tx) => {
      const staffId = await seedStaff(w.b.orgId);
      return tx`
        insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
        values (${w.b.orgId}, ${w.b.branchId}, ${staffId}, 'consultant', true, true)`;
    });
  });

  it('only staff.admin roles update (revoke) a role grant', async () => {
    const w = await world();
    const staffId = await seedStaff(w.b.orgId);
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${w.b.orgId}, ${w.b.branchId}, ${staffId}, 'consultant', true, true)`;
    await expectByRole(w, STAFF_ROLES, NO_FITNESS, 'none', (tx) => tx`
      update app.staff_role_grants set revoked_at = now()
       where staff_id = ${staffId} and branch_id = ${w.b.branchId}`);
  });
});

/** D297: the role ceiling on grants, enforced in WITH CHECK. */
describe('staff_role_grants role ceiling (D297)', () => {
  async function grant(w: World, granter: StaffRole, role: StaffRole): Promise<Outcome> {
    const staffId = await seedStaff(w.b.orgId);
    return attempt(w.b, w.a[granter], (tx) => tx`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${w.b.orgId}, ${w.b.branchId}, ${staffId}, ${role}, true, true)`);
  }

  it('a vice manager may grant a vice manager, but not a branch manager', async () => {
    const w = await world();
    expect(await grant(w, 'vice_manager', 'vice_manager')).toBe('ok');
    expect(await grant(w, 'vice_manager', 'manager')).toBe('denied');
  });

  it('a branch manager may not grant a branch manager, an area manager or a chain admin', async () => {
    const w = await world();
    expect(await grant(w, 'manager', 'manager')).toBe('denied');
    expect(await grant(w, 'manager', 'area_manager')).toBe('denied');
    expect(await grant(w, 'manager', 'chain_admin')).toBe('denied');
    expect(await grant(w, 'manager', 'vice_manager')).toBe('ok');
  });

  it('an area manager or a chain admin grants a branch manager, and neither grants an area manager or chain admin', async () => {
    const w = await world();
    for (const granter of ['area_manager', 'chain_admin'] as const) {
      expect(await grant(w, granter, 'manager'), `${granter} -> manager`).toBe('ok');
      expect(await grant(w, granter, 'area_manager'), `${granter} -> area_manager`).toBe('denied');
      expect(await grant(w, granter, 'chain_admin'), `${granter} -> chain_admin`).toBe('denied');
    }
  });

  it('a vice manager grants a fitness manager and the three plain staff roles (rank 1)', async () => {
    const w = await world();
    for (const role of ['fitness_manager', 'trainer', 'consultant', 'receptionist'] as const) {
      expect(await grant(w, 'vice_manager', role), role).toBe('ok');
    }
  });

  it('a fitness manager and a trainer grant nothing (no staff.admin)', async () => {
    const w = await world();
    expect(await grant(w, 'fitness_manager', 'trainer')).toBe('denied');
    expect(await grant(w, 'trainer', 'trainer')).toBe('denied');
  });

  it('the ceiling holds on update: a vice manager cannot revoke or rewrite a branch manager grant', async () => {
    const w = await world();
    const managerGrantStaff = await seedStaff(w.b.orgId);
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${w.b.orgId}, ${w.b.branchId}, ${managerGrantStaff}, 'manager', true, true)`;
    expect(
      await attempt(w.b, w.a.vice_manager, (tx) => tx`
        update app.staff_role_grants set revoked_at = now() where staff_id = ${managerGrantStaff}`),
    ).toBe('none');
    // the same revoke by an area manager (staff.grant_branch_manager) works
    expect(
      await attempt(w.b, w.a.area_manager, (tx) => tx`
        update app.staff_role_grants set revoked_at = now() where staff_id = ${managerGrantStaff}`),
    ).toBe('ok');
    // a vice manager may not promote a lower grant to manager by updating its role
    const lowStaff = await seedStaff(w.b.orgId);
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${w.b.orgId}, ${w.b.branchId}, ${lowStaff}, 'consultant', true, true)`;
    expect(
      await attempt(w.b, w.a.vice_manager, (tx) => tx`
        update app.staff_role_grants set role = 'manager' where staff_id = ${lowStaff}`),
    ).toBe('denied');
  });

  it('area manager and chain admin rows are never writable by app_api, not even when revoking', async () => {
    const w = await world();
    const staffId = await seedStaff(w.b.orgId);
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${w.b.orgId}, ${w.b.branchId}, ${staffId}, 'area_manager', true, true)`;
    for (const role of ['chain_admin', 'area_manager'] as const) {
      expect(
        await attempt(w.b, w.a[role], (tx) => tx`
          update app.staff_role_grants set revoked_at = now() where staff_id = ${staffId}`),
        role,
      ).toBe('none');
    }
  });
});

describe('branch.hours_and_info: opening hours, special dates and branch info', () => {
  it('only branch.hours_and_info roles write opening hours', async () => {
    const w = await world();
    await expectByRole(w, STAFF_ROLES, NO_FITNESS, 'denied', (tx) => tx`
      insert into app.branch_opening_hours (organization_id, branch_id, weekday, local_start, local_end)
      values (${w.b.orgId}, ${w.b.branchId}, 1, '06:00', '23:00')`);
    await seedRegularHours(w.b);
    await expectByRole(w, STAFF_ROLES, NO_FITNESS, 'none', (tx) => tx`
      update app.branch_opening_hours set local_end = '22:00' where branch_id = ${w.b.branchId} and weekday = 1`);
    await expectByRole(w, STAFF_ROLES, NO_FITNESS, 'none', (tx) => tx`
      delete from app.branch_opening_hours where branch_id = ${w.b.branchId} and weekday = 1`);
  });

  it('only branch.hours_and_info roles write special dates and their windows', async () => {
    const w = await world();
    await expectByRole(w, STAFF_ROLES, NO_FITNESS, 'denied', (tx) => tx`
      insert into app.branch_special_hours (id, organization_id, branch_id, local_date, closed)
      values (${randomUUID()}, ${w.b.orgId}, ${w.b.branchId}, '2027-04-20', true)`);
    const special = await seedSpecialHours(w.b, { date: '2027-04-21', closed: false, windows: [['10:00', '12:00']] });
    await expectByRole(w, STAFF_ROLES, NO_FITNESS, 'none', (tx) => tx`
      update app.branch_special_hours set closed = false where id = ${special}`);
    await expectByRole(w, STAFF_ROLES, NO_FITNESS, 'none', (tx) => tx`
      update app.branch_special_hour_windows set local_end = '13:00' where special_hours_id = ${special}`);
    await expectByRole(w, STAFF_ROLES, NO_FITNESS, 'none', (tx) => tx`
      delete from app.branch_special_hour_windows where special_hours_id = ${special}`);
    await expectByRole(w, STAFF_ROLES, NO_FITNESS, 'denied', (tx) => tx`
      insert into app.branch_special_hour_windows (organization_id, branch_id, special_hours_id, local_start, local_end)
      values (${w.b.orgId}, ${w.b.branchId}, ${special}, '14:00', '15:00')`);
    const closedDay = await seedSpecialHours(w.b, { date: '2027-04-22', closed: true, windows: [] });
    await expectByRole(w, STAFF_ROLES, NO_FITNESS, 'none', (tx) => tx`
      delete from app.branch_special_hours where id = ${closedDay}`);
  });

  it('only branch.hours_and_info roles write the branch profile (branch info)', async () => {
    const w = await world();
    await expectByRole(w, STAFF_ROLES, NO_FITNESS, 'denied', (tx) => tx`
      insert into app.branch_profiles (organization_id, branch_id, address_he, address_en)
      values (${w.b.orgId}, ${w.b.branchId}, 'כתובת', 'Address')`);
    await seedBranchProfile(w.b);
    await expectByRole(w, STAFF_ROLES, NO_FITNESS, 'none', (tx) => tx`
      update app.branch_profiles set address_en = 'New address' where branch_id = ${w.b.branchId}`);
  });
});

describe('catalog.manage: appointment types', () => {
  it('only catalog.manage roles insert and update appointment types (not a fitness manager, not a trainer)', async () => {
    const w = await world();
    await expectByRole(w, STAFF_ROLES, NO_FITNESS, 'denied', (tx) => tx`
      insert into app.appointment_types
        (organization_id, branch_id, kind, name_he, name_en, color, default_duration_minutes, enabled)
      values (${w.b.orgId}, ${w.b.branchId}, 'trainer_session', 'סוג', 'Type', '#3366CC', 60, true)`);
    const typeId = await seedType(w.b, 'consultant_meeting', 30);
    await expectByRole(w, STAFF_ROLES, NO_FITNESS, 'none', (tx) => tx`
      update app.appointment_types set enabled = false where id = ${typeId}`);
  });
});

describe('import.approve: import batches', () => {
  it('only import.approve roles update an import batch', async () => {
    const w = await world();
    const batchId = await seedImportBatch(w.b);
    await expectByRole(w, FAMILY_ROLES, NO_FITNESS, 'none', (tx) => tx`
      update app.import_batches set updated_at = now() where id = ${batchId}`);
  });

  it('a vice manager approves a validated batch as themself; a fitness manager cannot', async () => {
    const w = await world();
    const batchId = await seedImportBatch(w.b);
    const rowId = await seedImportRow(w.b, batchId, 1);
    const digest = randomBytes(32);
    await owner`update app.import_rows set state = 'valid' where id = ${rowId}`;
    await owner`
      update app.import_batches
         set state = 'validated', row_count = 1, valid_count = 1, error_count = 0, validated_digest = ${digest}
       where id = ${batchId}`;
    const approve = (actor: Actor) =>
      attempt(w.b, actor, (tx) => tx`
        update app.import_batches
           set approved_by_staff_id = ${actor.staffId!}, approved_at = now(), approved_digest = ${digest}
         where id = ${batchId}`);
    expect(await approve(w.a.fitness_manager)).toBe('none');
    expect(await approve(w.a.vice_manager)).toBe('ok');
  });
});

describe('members.activity: active flag and membership expiry', () => {
  it('only members.activity roles change a member active flag or membership expiry', async () => {
    const w = await world();
    const { memberId } = await seedMember(w.b);
    await expectByRole(w, FAMILY_ROLES.concat('receptionist', 'consultant'), NO_FITNESS, 'forbidden', (tx) => tx`
      update app.member_records set active = false where id = ${memberId}`);
    await expectByRole(w, FAMILY_ROLES.concat('receptionist', 'consultant'), NO_FITNESS, 'forbidden', (tx) => tx`
      update app.member_records set membership_expires_on = '2028-01-01' where id = ${memberId}`);
  });

  it('a fitness manager may still change fields outside activity and expiry', async () => {
    const w = await world();
    const { memberId } = await seedMember(w.b);
    expect(
      await attempt(w.b, w.a.fitness_manager, (tx) => tx`
        update app.member_records set updated_at = now() where id = ${memberId}`),
    ).toBe('ok');
  });
});

describe('members.admission: revoke and in-person recovery', () => {
  it('only members.admission roles revoke a member binding', async () => {
    const w = await world();
    const m = await seedMemberActor(w.b);
    await expectByRole(w, FAMILY_ROLES, NO_FITNESS, 'none', (tx) => tx`
      update app.member_auth_bindings set revoked_at = now(), revocation_reason = 'test'
       where member_id = ${m.memberId}`);
  });

  it('only members.admission roles insert a binding', async () => {
    const w = await world();
    const { memberId } = await seedMember(w.b);
    await expectByRole(w, FAMILY_ROLES, NO_FITNESS, 'denied', async (tx) => {
      const accountId = await seedAccount();
      return tx`
        insert into app.member_auth_bindings
          (organization_id, branch_id, member_id, account_id, verified_phone_e164, phone_proof_revision,
           registry_revision, bound_at)
        values (${w.b.orgId}, ${w.b.branchId}, ${memberId}, ${accountId}, ${randomPhone()}, 1, 1, now())`;
    });
  });

  it('only members.admission roles insert an admission event other than a registration', async () => {
    const w = await world();
    const { memberId } = await seedMember(w.b);
    await expectByRole(w, FAMILY_ROLES, NO_FITNESS, 'denied', (tx, role) => tx`
      insert into app.admission_events
        (organization_id, branch_id, member_id, event_kind, reason, actor_user_id, actor_staff_id, actor_role,
         actor_session_id)
      values (${w.b.orgId}, ${w.b.branchId}, ${memberId}, 'revoke', 'test', ${w.a[role].accountId},
              ${w.a[role].staffId!}, ${role}, ${w.a[role].sessionId})`);
  });

  it('any staff may still insert their own registration event (the receptionist keeps it)', async () => {
    const w = await world();
    const { memberId } = await seedMember(w.b);
    const role: StaffRole = 'receptionist';
    expect(
      await attempt(w.b, w.a[role], (tx) => tx`
        insert into app.admission_events
          (organization_id, branch_id, member_id, event_kind, actor_user_id, actor_staff_id, actor_role,
           actor_session_id)
        values (${w.b.orgId}, ${w.b.branchId}, ${memberId}, 'register', ${w.a[role].accountId},
                ${w.a[role].staffId!}, ${role}, ${w.a[role].sessionId})`),
    ).toBe('ok');
  });

  it('only members.admission roles insert and update recovery requests', async () => {
    const w = await world();
    const { memberId } = await seedMember(w.b);
    await expectByRole(w, FAMILY_ROLES, NO_FITNESS, 'denied', (tx, role) => tx`
      insert into app.recovery_requests
        (organization_id, branch_id, member_id, state, id_check_attested, reason, actor_user_id, actor_staff_id,
         actor_role, actor_session_id)
      values (${w.b.orgId}, ${w.b.branchId}, ${memberId}, 'pending_revocation', true, 'test',
              ${w.a[role].accountId}, ${w.a[role].staffId!}, ${role}, ${w.a[role].sessionId})`);
    const id = randomUUID();
    await owner`
      insert into app.recovery_requests
        (id, organization_id, branch_id, member_id, state, id_check_attested, reason, actor_role)
      values (${id}, ${w.b.orgId}, ${w.b.branchId}, ${memberId}, 'pending_revocation', true, 'test', 'system')`;
    await expectByRole(w, FAMILY_ROLES, NO_FITNESS, 'none', (tx) => tx`
      update app.recovery_requests set reason = 'again' where id = ${id}`);
  });
});

describe('members.desk_verify: desk verification decisions', () => {
  /** A person at the desk with an open sign_in request for a registered phone, opened the way the P1 route opens it. */
  async function desk(b: Branch) {
    const phone = randomPhone();
    const { memberId } = await seedMember(b, { phone });
    const staffId = await seedStaff(b.orgId);
    await owner.begin(async (tx) => {
      await tx`
        insert into app.phone_registry (id, organization_id, branch_id, member_id, phone_e164, registered_by_staff_id)
        values (${randomUUID()}, ${b.orgId}, ${b.branchId}, ${memberId}, ${phone}, ${staffId})`;
    });
    const digest = createHash('sha256').update(randomBytes(32)).digest();
    const { digest: referenceDigest } = deskReference();
    await asApiRaw(
      (tx) => tx`select * from app.desk_sign_in_open(${b.branchId}::uuid, ${phone}, ${randomUUID()}::uuid, 'android', ${digest}, ${referenceDigest})`,
    );
    const [row] = await owner`select id from app.desk_verification_requests where pickup_digest = ${digest}`;
    return { memberId, requestId: row!['id'] as string, referenceDigest };
  }

  it('only members.desk_verify roles list open requests (the receptionist keeps access, the fitness manager is refused)', async () => {
    const w = await world();
    await desk(w.b);
    await expectByRole(w, STAFF_ROLES, ['receptionist', ...NO_FITNESS], 'forbidden', (tx) => tx`
      select * from app.desk_requests_open()`);
  });

  it('only members.desk_verify roles approve a request', async () => {
    const w = await world();
    const d = await desk(w.b);
    const operation = randomUUID();
    await expectByRole(w, STAFF_ROLES, ['receptionist', ...NO_FITNESS], 'forbidden', async (tx) => {
      await tx`select app.desk_sign_in_reference_check(${d.requestId}::uuid, ${d.referenceDigest}, ${operation}::uuid)`;
      return tx`select app.desk_sign_in_approve(${d.requestId}::uuid, ${d.referenceDigest}, ${d.memberId}::uuid, null::uuid, ${operation}::uuid)`;
    });
  });

  it('only members.desk_verify roles decline a request', async () => {
    const w = await world();
    const d = await desk(w.b);
    await expectByRole(w, STAFF_ROLES, ['receptionist', ...NO_FITNESS], 'forbidden', (tx) => tx`
      select app.desk_request_decline(${d.requestId}::uuid)`);
  });
});

describe('the appointment write path for the manager family', () => {
  async function workouts() {
    const w = await world();
    await seedRegularHours(w.b);
    const typeId = await seedType(w.b, 'trainer_session');
    const meetingTypeId = await seedType(w.b, 'consultant_meeting', 30);
    const trainer = await seedProvider(w.b, 'trainer');
    const consultant = await seedProvider(w.b, 'consultant');
    const trainerPeriod = await seedPeriod(w.b, trainer.profileId, '2027-01-03');
    const consultantPeriod = await seedPeriod(w.b, consultant.profileId, '2027-01-03');
    const { memberId } = await seedMember(w.b);
    await assignTrainer(w.b, memberId, trainer.staffId);
    const packageId = await seedPackage(w.b, memberId, { count: 3 });
    const accountId = await seedAccount();
    const workoutId = await bookTrainerSession(owner, w.b, {
      memberId,
      staffId: trainer.staffId,
      profileId: trainer.profileId,
      typeId,
      periodId: trainerPeriod,
      startsAt: START,
      minutes: 60,
      accountId,
      packageId,
    });
    const meetingId = await bookConsultantMeeting(owner, w.b, {
      memberId,
      staffId: consultant.staffId,
      profileId: consultant.profileId,
      typeId: meetingTypeId,
      periodId: consultantPeriod,
      startsAt: START,
      minutes: 30,
      accountId,
    });
    return { ...w, typeId, trainer, trainerPeriod, memberId, packageId, accountId, workoutId, meetingId };
  }

  it('actor_may_write_appointment: every manager-family role writes a workout and a consultant meeting', async () => {
    const w = await workouts();
    const may = async (role: StaffRole, id: string) =>
      (await dry(w.b, w.a[role], async (tx) => {
        const [r] = await tx`select app.actor_may_write_appointment(${id}::uuid) as ok`;
        return r?.['ok'];
      })) as boolean;
    for (const role of FAMILY) {
      expect(await may(role, w.workoutId), `${role} workout`).toBe(true);
      expect(await may(role, w.meetingId), `${role} meeting`).toBe(true);
    }
  });

  it('actor_may_write_appointment: a receptionist writes a meeting but not a workout (as today)', async () => {
    const w = await workouts();
    const may = async (id: string) =>
      (await dry(w.b, w.a.receptionist, async (tx) => {
        const [r] = await tx`select app.actor_may_write_appointment(${id}::uuid) as ok`;
        return r?.['ok'];
      })) as boolean;
    expect(await may(w.workoutId)).toBe(false);
    expect(await may(w.meetingId)).toBe(true);
  });

  /** Book, move and cancel a workout as the actor; each step in a savepoint so one refusal does not hide the rest. */
  async function bookMoveCancel(
    w: Awaited<ReturnType<typeof workouts>>,
    role: StaffRole,
  ): Promise<Record<string, Outcome>> {
    return dry(w.b, w.a[role], async (tx) => {
      const steps: Record<string, Outcome> = {};
      const step = async (name: string, fn: () => Promise<unknown>) => {
        try {
          const r = await tx.savepoint(async () => fn());
          steps[name] = (r as { count?: number } | undefined)?.count === 0 ? 'none' : 'ok';
        } catch (e) {
          const code = (e as { code?: string }).code;
          steps[name] = code === '42501' ? 'denied' : `err:${code}`;
        }
      };
      await step('book', () =>
        insertAppointment(tx, w.b, {
          memberId: w.memberId,
          staffId: w.trainer.staffId,
          profileId: w.trainer.profileId,
          typeId: w.typeId,
          periodId: w.trainerPeriod,
          startsAt: LATER,
          minutes: 60,
          accountId: w.accountId,
          role: 'trainer',
        }),
      );
      await step('move', () => tx`
        update app.appointments
           set starts_at = starts_at + interval '1 hour', ends_at = ends_at + interval '1 hour'
         where id = ${w.workoutId}`);
      await step('cancel', () => tx`
        update app.appointments
           set status = 'cancelled', cancelled_at = now(), cancel_reason = 'test', cancel_return_credit = false
         where id = ${w.workoutId}`);
      return steps;
    });
  }

  it('a vice manager and a fitness manager book, move and cancel a workout', async () => {
    const w = await workouts();
    for (const role of ['vice_manager', 'fitness_manager', 'area_manager', 'chain_admin'] as const) {
      expect(await bookMoveCancel(w, role), role).toEqual({ book: 'ok', move: 'ok', cancel: 'ok' });
    }
  });

  it('a receptionist cannot book, move or cancel a workout', async () => {
    const w = await workouts();
    expect(await bookMoveCancel(w, 'receptionist')).toEqual({ book: 'denied', move: 'none', cancel: 'none' });
  });

  it('a fitness manager writes a consultant meeting', async () => {
    const w = await workouts();
    expect(
      await attempt(w.b, w.a.fitness_manager, (tx) => tx`
        update app.appointments set starts_at = starts_at + interval '30 minutes',
                                    ends_at = ends_at + interval '30 minutes'
         where id = ${w.meetingId}`),
    ).toBe('ok');
  });

  /** The consume entry of a funded appointment. */
  async function consumeOf(appointmentId: string): Promise<string> {
    const [r] = await owner`
      select id from app.credit_ledger where appointment_id = ${appointmentId} and entry_kind = 'consume'`;
    return r!['id'] as string;
  }

  /** A counselling meeting funded by a counselling package (not a legacy row): returns its package and consume entry. */
  async function fundedMeeting(w: Awaited<ReturnType<typeof workouts>>) {
    const consultant = await seedProvider(w.b, 'consultant');
    const periodId = await seedPeriod(w.b, consultant.profileId, '2027-01-03');
    const typeId = await seedType(w.b, 'consultant_meeting', 30);
    const packageId = await seedPackage(w.b, w.memberId, { count: 2, kind: 'counselling' });
    const operationId = await seedOperation(w.b);
    const appointmentId = randomUUID();
    const consumeId = await owner.begin(async (tx) => {
      await tx`
        insert into app.appointments
          (id, organization_id, branch_id, member_id, provider_staff_id, provider_profile_id,
           appointment_type_id, kind, starts_at, ends_at, availability_period_id, availability_window_id,
           type_name_he_snapshot, type_name_en_snapshot, color_snapshot, duration_minutes,
           created_by_account_id, created_by_staff_id, created_by_role, unfunded_legacy)
        select ${appointmentId}, ${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, ${consultant.staffId},
               ${consultant.profileId}, t.id, t.kind, ${LATER}::timestamptz,
               ${LATER}::timestamptz + interval '30 minutes', ${periodId}, null,
               t.name_he, t.name_en, t.color, 30, ${w.accountId}, ${consultant.staffId}, 'consultant', false
          from app.appointment_types t where t.id = ${typeId}`;
      await tx`update app.workout_packages set used = used + 1 where id = ${packageId}`;
      const [l] = await tx`
        insert into app.credit_ledger
          (organization_id, branch_id, member_id, package_id, appointment_id, entry_kind, delta, reason,
           actor_staff_id, actor_role, operation_id)
        values (${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, ${packageId}, ${appointmentId}, 'consume', -1,
                'booking', ${consultant.staffId}, 'consultant', ${operationId})
        returning id`;
      return l!['id'] as string;
    });
    return { appointmentId, packageId, consumeId };
  }

  const returnRow = (
    w: Awaited<ReturnType<typeof workouts>>,
    tx: Tx,
    role: StaffRole,
    row: { appointmentId: string; packageId: string; consumeId: string },
    operationId: string,
  ) => tx`
    insert into app.credit_ledger
      (organization_id, branch_id, member_id, package_id, appointment_id, entry_kind, delta, reason,
       reverses_entry_id, actor_user_id, actor_staff_id, actor_role, operation_id)
    values (${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, ${row.packageId}, ${row.appointmentId}, 'return', 1,
            'cancel', ${row.consumeId}, ${w.a[role].accountId}, ${w.a[role].staffId!}, ${role}, ${operationId})`;

  it('only credits.cancel_no_charge roles insert a return for a workout; the other manager-family roles are refused', async () => {
    const w = await workouts();
    const row = { appointmentId: w.workoutId, packageId: w.packageId, consumeId: await consumeOf(w.workoutId) };
    const operationId = await seedOperation(w.b);
    await expectByRole(w, FAMILY_ROLES, ['manager', 'area_manager', 'chain_admin'], 'denied', (tx, role) =>
      returnRow(w, tx, role, row, operationId),
    );
  });

  it('every manager-family role still returns the workout of a counselling meeting (the appointment-authorized branch)', async () => {
    const w = await workouts();
    const row = await fundedMeeting(w);
    const operationId = await seedOperation(w.b);
    await expectByRole(w, FAMILY_ROLES, FAMILY_ROLES, 'denied', (tx, role) =>
      returnRow(w, tx, role, row, operationId),
    );
  });
});

describe('packages and couples: literal role lists accept the manager family', () => {
  it('manager-family roles and the consultant insert a package; the receptionist only counselling; the trainer none', async () => {
    const w = await world();
    const { memberId } = await seedMember(w.b);
    const insert = (kind: 'personal' | 'counselling') => (tx: Tx, role: StaffRole) => tx`
      insert into app.workout_packages
        (organization_id, branch_id, member_id, count, used, source, entered_by_staff_id, kind)
      values (${w.b.orgId}, ${w.b.branchId}, ${memberId}, 6, 0, 'consultant_entry', ${w.a[role].staffId!}, ${kind})`;
    await expectByRole(w, STAFF_ROLES, [...FAMILY, 'consultant'], 'denied', insert('personal'));
    await expectByRole(w, STAFF_ROLES, [...FAMILY, 'consultant', 'receptionist'], 'denied', insert('counselling'));
  });

  it('couples need members.couples: the consultant and the manager family, not the receptionist or trainer', async () => {
    const w = await world();
    const a = await seedMember(w.b);
    const c = await seedMember(w.b);
    const [first, second] = a.memberId < c.memberId ? [a.memberId, c.memberId] : [c.memberId, a.memberId];
    await expectByRole(w, STAFF_ROLES, ['consultant', ...FAMILY], 'denied', (tx, role) => tx`
      insert into app.couples (id, organization_id, branch_id, member_a, member_b, linked_by_staff_id)
      values (${randomUUID()}, ${w.b.orgId}, ${w.b.branchId}, ${first}, ${second}, ${w.a[role].staffId!})`);
  });
});

/** The D297 ceiling and the branch scope on staff_members writes (a guard trigger beside the RLS policies). */
describe('staff_members ceiling', () => {
  const rename = (staffId: string) => (tx: Tx) =>
    tx`update app.staff_members set display_name = 'renamed' where id = ${staffId}`;

  async function staffWithGrant(b: Branch, role: StaffRole): Promise<string> {
    const staffId = await seedStaff(b.orgId);
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${b.orgId}, ${b.branchId}, ${staffId}, ${role}, true, true)`;
    return staffId;
  }

  it('a vice manager cannot rename or disable a branch manager', async () => {
    const w = await world();
    const managerStaff = await staffWithGrant(w.b, 'manager');
    expect(await attempt(w.b, w.a.vice_manager, rename(managerStaff))).toBe('forbidden');
    expect(
      await attempt(w.b, w.a.vice_manager, (tx) =>
        tx`update app.staff_members set state = 'disabled' where id = ${managerStaff}`),
    ).toBe('forbidden');
  });

  it('a vice manager may update a trainer of the same branch', async () => {
    const w = await world();
    const { staffId } = await seedProvider(w.b, 'trainer');
    expect(await attempt(w.b, w.a.vice_manager, rename(staffId))).toBe('ok');
  });

  it('a branch manager cannot update an area manager', async () => {
    const w = await world();
    const areaStaff = await staffWithGrant(w.b, 'area_manager');
    expect(await attempt(w.b, w.a.manager, rename(areaStaff))).toBe('forbidden');
  });

  it('a manager at branch A cannot update a trainer whose only grant is at branch B', async () => {
    const w = await world();
    const other = await seedBranchIn(w.b.orgId);
    const { staffId } = await seedProvider(other, 'trainer');
    expect(await attempt(w.b, w.a.manager, rename(staffId))).toBe('forbidden');
  });

  it('a manager may update their own staff row', async () => {
    const w = await world();
    expect(await attempt(w.b, w.a.manager, rename(w.a.manager.staffId!))).toBe('ok');
  });

  it('an area manager may update a branch manager', async () => {
    const w = await world();
    const managerStaff = await staffWithGrant(w.b, 'manager');
    expect(await attempt(w.b, w.a.area_manager, rename(managerStaff))).toBe('ok');
  });

  it('app_api cannot change account_id, even for a trainer the actor outranks', async () => {
    const w = await world();
    const { staffId } = await seedProvider(w.b, 'trainer');
    const accountId = await seedAccount();
    expect(
      await attempt(w.b, w.a.manager, (tx) =>
        tx`update app.staff_members set account_id = ${accountId} where id = ${staffId}`),
    ).toBe('forbidden');
  });

  it('app_api inserts a staff member only without an account_id', async () => {
    const w = await world();
    const accountId = await seedAccount();
    const insert = (account: string | null) => (tx: Tx) => tx`
      insert into app.staff_members (id, organization_id, account_id, display_name, state)
      values (${randomUUID()}, ${w.b.orgId}, ${account}, 'synthetic', 'active')`;
    expect(await attempt(w.b, w.a.manager, insert(accountId))).toBe('forbidden');
    expect(await attempt(w.b, w.a.manager, insert(null))).toBe('ok');
  });

  it('a fitness manager and a receptionist cannot edit a staff row (no staff.admin)', async () => {
    const w = await world();
    const { staffId } = await seedProvider(w.b, 'trainer');
    for (const role of ['fitness_manager', 'receptionist'] as const) {
      expect(await attempt(w.b, w.a[role], rename(staffId)), role).toBe('none');
    }
  });
});
