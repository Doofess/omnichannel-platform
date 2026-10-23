import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import { asApi, expectSqlState, owner, roleUrl } from './support/db.js';
import {
  bookTrainerSession,
  managerActor,
  operatorActor,
  seedAccount,
  seedBranch,
  seedBranchIn,
  seedImportBatch,
  seedImportRow,
  seedMember,
  seedMemberActor,
  seedOutboxEvent,
  seedPackage,
  seedPeriod,
  seedRegularHours,
  seedStaff,
  seedSession,
  seedStaffActor,
  seedType,
  type Actor,
  type Branch,
  randomPhone,
} from './support/fixtures.js';

// Per-actor RLS (plan 2, Task 3). Every assertion runs as app_api through asApi (or, for the
// authenticator test, through the authenticator login), always with the actor that the
// scenario is about; the owner only seeds fixtures and reads back state.

const ctxOf = (b: Branch, actor: Actor) => ({ orgId: b.orgId, branchId: b.branchId, actor });

const count = async (tx: postgres.TransactionSql, sql: string): Promise<number> => {
  const rows = await tx.unsafe(sql);
  return Number(rows[0]?.['n']);
};

const ids = async (tx: postgres.TransactionSql, table: string): Promise<string[]> =>
  (await tx.unsafe(`select id::text as id from app.${table} order by id`)).map((r) => r['id'] as string);

/** A member of the branch with no account and no binding. */
async function plainMember(b: Branch): Promise<string> {
  const { memberId } = await seedMember(b);
  return memberId;
}

/** The trainer's provider profile in the branch (an assignment requires one); created on first use. */
async function trainerProfile(b: Branch, staffId: string): Promise<string> {
  const [existing] = await owner`
    select id from app.provider_profiles
    where organization_id = ${b.orgId} and branch_id = ${b.branchId} and staff_id = ${staffId}`;
  if (existing) return existing['id'] as string;
  const id = randomUUID();
  await owner`
    insert into app.provider_profiles (id, organization_id, branch_id, staff_id, provider_kind, enabled, whatsapp_opt_in)
    values (${id}, ${b.orgId}, ${b.branchId}, ${staffId}, 'trainer', true, false)`;
  return id;
}

async function assign(b: Branch, memberId: string, trainerStaffId: string): Promise<void> {
  await trainerProfile(b, trainerStaffId);
  await owner`
    insert into app.trainer_assignments
      (organization_id, branch_id, member_id, trainer_staff_id, valid_from, reason, actor_role)
    values (${b.orgId}, ${b.branchId}, ${memberId}, ${trainerStaffId}, now() - interval '1 day',
            'test assignment', 'manager')`;
}

describe('per-actor row level security', () => {
  it('member sees own member_record only', async () => {
    const b = await seedBranch();
    const other = await seedBranch();
    const me = await seedMemberActor(b);
    const peer = await seedMemberActor(b);
    await plainMember(b);
    await plainMember(other);
    const seen = await asApi(ctxOf(b, me), (tx) => ids(tx, 'member_records'));
    expect(seen).toEqual([me.memberId]);
    expect(seen).not.toContain(peer.memberId);
  });

  it('member cannot read phone_registry of another member', async () => {
    const b = await seedBranch();
    const me = await seedMemberActor(b);
    const peer = await seedMemberActor(b);
    await asApi(ctxOf(b, me), async (tx) => {
      expect(await count(tx, 'select count(*)::int as n from app.phone_registry')).toBe(1);
      expect(
        await count(tx, `select count(*)::int as n from app.phone_registry where member_id = '${peer.memberId}'`),
      ).toBe(0);
      expect(
        await count(tx, `select count(*)::int as n from app.phone_registry where member_id = '${me.memberId}'`),
      ).toBe(1);
    });
  });

  it('pending account (role account, no binding) sees zero member_records', async () => {
    const b = await seedBranch();
    await seedMemberActor(b);
    const accountId = await seedAccount();
    const pending: Actor = { accountId, sessionId: await seedSession(accountId), role: 'account' };
    await asApi(ctxOf(b, pending), async (tx) => {
      expect(await count(tx, 'select count(*)::int as n from app.member_records')).toBe(0);
      expect(await count(tx, 'select count(*)::int as n from app.phone_registry')).toBe(0);
      expect(await count(tx, 'select count(*)::int as n from app.customers')).toBe(0);
      expect(await count(tx, 'select count(*)::int as n from app.appointments')).toBe(0);
      // the pending account still reads its own account and session rows
      expect(await count(tx, `select count(*)::int as n from app.app_accounts where id = '${accountId}'`)).toBe(1);
      expect(await count(tx, `select count(*)::int as n from app.session_access where id = '${pending.sessionId}'`)).toBe(1);
    });
  });

  it('trainer whose staff phone differs from the verified phone sees zero member_records', async () => {
    const b = await seedBranch();
    const memberId = await plainMember(b);
    const trainer = await seedStaffActor(b, 'trainer', { staffPhone: randomPhone() });
    await assign(b, memberId, trainer.staffId!);
    await asApi(ctxOf(b, trainer), async (tx) => {
      expect(await count(tx, 'select count(*)::int as n from app.member_records')).toBe(0);
      expect(await count(tx, 'select count(*)::int as n from app.trainer_assignments')).toBe(0);
    });
    // a trainer whose phones agree sees the trainee
    const stepped = await seedStaffActor(b, 'trainer');
    await assign(b, await plainMember(b), stepped.staffId!);
    await asApi(ctxOf(b, stepped), async (tx) => {
      expect(await count(tx, 'select count(*)::int as n from app.member_records')).toBe(1);
    });
  });

  it('trainer sees assigned trainee but not an unassigned member', async () => {
    const b = await seedBranch();
    const trainee = await plainMember(b);
    const stranger = await plainMember(b);
    const trainer = await seedStaffActor(b, 'trainer');
    const otherTrainer = await seedStaffActor(b, 'trainer');
    await assign(b, trainee, trainer.staffId!);
    await assign(b, stranger, otherTrainer.staffId!);
    const seen = await asApi(ctxOf(b, trainer), (tx) => ids(tx, 'member_records'));
    expect(seen).toEqual([trainee]);
    // a non-trainer staff role sees the branch's members
    const receptionist = await seedStaffActor(b, 'receptionist');
    const all = await asApi(ctxOf(b, receptionist), (tx) => ids(tx, 'member_records'));
    expect(all.sort()).toEqual([trainee, stranger].sort());
  });

  it('trainer keeps a member with a retained appointment after reassignment (D133)', async () => {
    const b = await seedBranch();
    await seedRegularHours(b);
    const memberId = await plainMember(b);
    const oldTrainer = await seedStaffActor(b, 'trainer');
    const newTrainer = await seedStaffActor(b, 'trainer');
    await assign(b, memberId, newTrainer.staffId!);
    const profileId = await trainerProfile(b, oldTrainer.staffId!);
    const periodId = await seedPeriod(b, profileId, '2027-01-03');
    const typeId = await seedType(b, 'trainer_session');
    await bookTrainerSession(owner, b, {
      packageId: await seedPackage(b, memberId, { count: 3 }),
      memberId,
      staffId: oldTrainer.staffId!,
      profileId,
      typeId,
      periodId,
      startsAt: '2027-01-03T10:00:00+02:00',
      minutes: 60,
      accountId: oldTrainer.accountId,
    });
    expect(await asApi(ctxOf(b, oldTrainer), (tx) => ids(tx, 'member_records'))).toEqual([memberId]);
    // the retained session does not confer package details or write power
    await asApi(ctxOf(b, oldTrainer), async (tx) => {
      expect(await count(tx, 'select count(*)::int as n from app.appointments')).toBe(1);
    });
    const unrelated = await seedStaffActor(b, 'trainer');
    expect(await asApi(ctxOf(b, unrelated), (tx) => ids(tx, 'member_records'))).toEqual([]);
  });

  it('operator role over an app_api_authenticator connection sees zero import rows', async () => {
    const b = await seedBranch();
    const batchId = await seedImportBatch(b);
    await seedImportRow(b, batchId);
    const op = operatorActor();

    // only the app_operator login qualifies
    const viaOperator = await asApi(ctxOf(b, op), async (tx) => ({
      batches: await count(tx, 'select count(*)::int as n from app.import_batches'),
      rows: await count(tx, 'select count(*)::int as n from app.import_rows'),
      members: await count(tx, 'select count(*)::int as n from app.member_records'),
    }));
    expect(viaOperator).toEqual({ batches: 1, rows: 1, members: 0 });

    const sql = postgres(roleUrl('app_api_authenticator', 'local-only-app-api'), { onnotice: () => {}, max: 1 });
    try {
      const viaAuthenticator = await sql.begin(async (tx) => {
        await tx`SET LOCAL ROLE app_api`;
        await tx`select set_config('app.org_id', ${b.orgId}, true)`;
        await tx`select set_config('app.branch_id', ${b.branchId}, true)`;
        await tx`select set_config('app.acting_role', 'operator', true)`;
        await tx`select set_config('app.operator_id', ${op.operatorId!}, true)`;
        const [who] = await tx`select session_user::text as su, current_user::text as cu`;
        return {
          who: { ...who },
          batches: await count(tx, 'select count(*)::int as n from app.import_batches'),
          rows: await count(tx, 'select count(*)::int as n from app.import_rows'),
        };
      });
      expect(viaAuthenticator).toEqual({
        who: { su: 'app_api_authenticator', cu: 'app_api' },
        batches: 0,
        rows: 0,
      });
      await expectSqlState(
        sql.begin(async (tx) => {
          await tx`SET LOCAL ROLE app_api`;
          await tx`select set_config('app.org_id', ${b.orgId}, true)`;
          await tx`select set_config('app.branch_id', ${b.branchId}, true)`;
          await tx`select set_config('app.acting_role', 'operator', true)`;
          await tx`select set_config('app.operator_id', ${op.operatorId!}, true)`;
          return tx`
            insert into app.import_batches
              (organization_id, branch_id, source_system, source_checksum, source_cutover_at,
               template_version, trainer_mappings, state, row_count, valid_count, error_count, actor_role)
            values (${b.orgId}, ${b.branchId}, 'forged', ${Buffer.alloc(32, 1)}, now(), 1, '{}'::jsonb,
                    'uploaded', 0, 0, 0, 'operator')`;
        }),
        '42501',
      );
    } finally {
      await sql.end({ timeout: 1 });
    }
  });

  it('forged acting role sees nothing', async () => {
    const b = await seedBranch();
    const member = await seedMemberActor(b);
    await plainMember(b);
    const forged: Actor = { ...member, role: 'manager' };
    await asApi(ctxOf(b, forged), async (tx) => {
      expect(await count(tx, 'select count(*)::int as n from app.member_records')).toBe(0);
      expect(await count(tx, 'select count(*)::int as n from app.audit_log')).toBe(0);
      expect(await count(tx, 'select count(*)::int as n from app.staff_role_grants')).toBe(0);
    });
    const enteredBy = await seedStaff(b.orgId);
    const packageRow = (memberId: string) => (tx: postgres.TransactionSql) => tx`
      insert into app.workout_packages (organization_id, branch_id, member_id, count, used, source, entered_by_staff_id)
      values (${b.orgId}, ${b.branchId}, ${memberId}, 5, 0, 'consultant_entry', ${enteredBy})`;
    await expectSqlState(asApi(ctxOf(b, forged), packageRow(member.memberId)), '42501');
    // the member as itself cannot write packages either
    await expectSqlState(asApi(ctxOf(b, member), packageRow(member.memberId)), '42501');
    // a staff role the account does not hold is forged the same way
    const trainer = await seedStaffActor(b, 'trainer', { write: true });
    const asManager: Actor = { ...trainer, role: 'manager' };
    await asApi(ctxOf(b, asManager), async (tx) => {
      expect(await count(tx, 'select count(*)::int as n from app.member_records')).toBe(0);
    });
  });

  it('stale epoch sees nothing', async () => {
    const b = await seedBranch();
    const member = await seedMemberActor(b);
    const manager = await managerActor(b);
    await plainMember(b);
    expect(await asApi(ctxOf(b, member), (tx) => ids(tx, 'member_records'))).toEqual([member.memberId]);
    expect(await asApi(ctxOf(b, manager), (tx) => ids(tx, 'member_records'))).toHaveLength(2);
    await owner`update app.app_accounts set security_epoch = security_epoch + 1 where id in ${owner([member.accountId, manager.accountId])}`;
    for (const actor of [member, manager]) {
      await asApi(ctxOf(b, actor), async (tx) => {
        expect(await count(tx, 'select count(*)::int as n from app.member_records')).toBe(0);
        expect(await count(tx, 'select count(*)::int as n from app.appointments')).toBe(0);
      });
    }
  });

  it('manager in branch A sees zero rows in branch B', async () => {
    const a = await seedBranch();
    const bb = await seedBranchIn(a.orgId);
    const otherOrg = await seedBranch();
    const mgr = await managerActor(a);
    const inA = await plainMember(a);
    await plainMember(bb);
    await plainMember(otherOrg);
    expect(await asApi(ctxOf(a, mgr), (tx) => ids(tx, 'member_records'))).toEqual([inA]);
    // the grant is for branch A: pointing the context at branch B or another organization yields nothing
    for (const target of [bb, otherOrg]) {
      await asApi(ctxOf(target, mgr), async (tx) => {
        for (const t of ['member_records', 'phone_registry', 'customers', 'appointment_types', 'staff_role_grants']) {
          expect(await count(tx, `select count(*)::int as n from app.${t}`), `${t} via ${target.branchId}`).toBe(0);
        }
      });
    }
  });

  it('inbox recipient isolation', async () => {
    const b = await seedBranch();
    const m1 = await seedMemberActor(b);
    const m2 = await seedMemberActor(b);
    const staff = await seedStaffActor(b, 'receptionist');
    const insert = async (to: { member?: string; staff?: string }): Promise<string> => {
      const id = randomUUID();
      const eventId = await seedOutboxEvent(b);
      await owner`
        insert into app.notification_inbox
          (id, organization_id, branch_id, recipient_member_id, recipient_staff_id, source_event_id, kind,
           template_key, target_kind, target_id, not_before)
        values (${id}, ${b.orgId}, ${b.branchId}, ${to.member ?? null}, ${to.staff ?? null}, ${eventId},
                'test', 'test.key', 'appointment', ${randomUUID()}, now())`;
      return id;
    };
    const n1 = await insert({ member: m1.memberId });
    const n2 = await insert({ member: m2.memberId });
    const s1 = await insert({ staff: staff.staffId! });
    expect(await asApi(ctxOf(b, m1), (tx) => ids(tx, 'notification_inbox'))).toEqual([n1]);
    expect(await asApi(ctxOf(b, m2), (tx) => ids(tx, 'notification_inbox'))).toEqual([n2]);
    expect(await asApi(ctxOf(b, staff), (tx) => ids(tx, 'notification_inbox'))).toEqual([s1]);
    // the manager is not a recipient: nothing, and no member can mark another's notification read
    const mgr = await managerActor(b);
    expect(await asApi(ctxOf(b, mgr), (tx) => ids(tx, 'notification_inbox'))).toEqual([]);
    const marked = await asApi(ctxOf(b, m1), (tx) => tx`update app.notification_inbox set read_at = now() where id = ${n2}`);
    expect(marked.count).toBe(0);
    const own = await asApi(ctxOf(b, m1), (tx) => tx`update app.notification_inbox set read_at = now() where id = ${n1}`);
    expect(own.count).toBe(1);
    // no INSERT policy: even the recipient cannot create inbox rows
    await expectSqlState(
      asApi(ctxOf(b, m1), (tx) => tx`
        insert into app.notification_inbox
          (organization_id, branch_id, recipient_member_id, source_event_id, kind, template_key, target_kind, target_id, not_before)
        values (${b.orgId}, ${b.branchId}, ${m1.memberId}, ${randomUUID()}, 'x', 'x', 'appointment', ${randomUUID()}, now())`),
      '42501',
    );
  });

  it('UPDATE cannot move a row to another branch', async () => {
    const a = await seedBranch();
    const bb = await seedBranchIn(a.orgId);
    const mgr = await managerActor(a);
    await seedType(a, 'trainer_session');
    await expectSqlState(
      asApi(ctxOf(a, mgr), (tx) => tx`update app.appointment_types set branch_id = ${bb.branchId} where branch_id = ${a.branchId}`),
      '42501',
    );
    const [still] = await owner`select count(*)::int as n from app.appointment_types where branch_id = ${a.branchId}`;
    expect(still?.['n']).toBe(1);
  });

  it('read-only and non-front-desk staff cannot write member data', async () => {
    const b = await seedBranch();
    const memberId = await plainMember(b);
    const readOnly = await seedStaffActor(b, 'manager', { write: false });
    const trainer = await seedStaffActor(b, 'trainer', { write: true });
    const enteredBy = await seedStaff(b.orgId);
    const pkg = (tx: postgres.TransactionSql) => tx`
      insert into app.workout_packages (organization_id, branch_id, member_id, count, used, source, entered_by_staff_id)
      values (${b.orgId}, ${b.branchId}, ${memberId}, 5, 0, 'consultant_entry', ${enteredBy})`;
    await expectSqlState(asApi(ctxOf(b, readOnly), pkg), '42501');
    await expectSqlState(asApi(ctxOf(b, trainer), pkg), '42501');
    // a read-only manager still reads
    expect(await asApi(ctxOf(b, readOnly), (tx) => ids(tx, 'member_records'))).toEqual([memberId]);
    const asReadOnly = await asApi(ctxOf(b, readOnly), (tx) => tx`update app.member_records set active = false where id = ${memberId}`);
    expect(asReadOnly.count).toBe(0);
    const asTrainer = await asApi(ctxOf(b, trainer), (tx) => tx`update app.member_records set active = false where id = ${memberId}`);
    expect(asTrainer.count).toBe(0);
    const [still] = await owner`select active from app.member_records where id = ${memberId}`;
    expect(still?.['active']).toBe(true);
  });
});
