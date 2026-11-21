import { randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import { asApi, expectRule, expectSqlState, owner, withWorker } from './support/db.js';
import {
  bookConsultantMeeting,
  randomPhone,
  nextClientNumber,
  seedBranch,
  seedMember,
  seedMemberActor,
  seedOperation,
  seedPackage,
  seedPeriod,
  seedProvider,
  seedRegularHours,
  seedSpecialHours,
  seedStaff,
  seedStaffActor,
  seedType,
  type Actor,
  type Branch,
} from './support/fixtures.js';

// Member administration (D094, D101, D124, D213, D220-D222): membership expiry on the branch's local date,
// the member-admin role guards and the tightened insert policies. Everything runs as app_api through asApi.

const ctxOf = (b: Branch, actor: Actor) => ({ orgId: b.orgId, branchId: b.branchId, actor });
type Role = 'trainer' | 'consultant' | 'receptionist' | 'manager';
const staffOf = (b: Branch, role: Role) => seedStaffActor(b, role, { write: true });

/** Runs `fn` as the actor and rolls the transaction back afterwards (it must not throw). */
class Rollback extends Error {}
async function dry(b: Branch, actor: Actor, fn: (tx: postgres.TransactionSql) => Promise<unknown>): Promise<void> {
  try {
    await asApi(ctxOf(b, actor), async (tx) => {
      await fn(tx);
      throw new Rollback();
    });
  } catch (e) {
    if (!(e instanceof Rollback)) throw e;
  }
}

describe('membership expiry and appointments', () => {
  async function world(expiresOn: string | null) {
    const b = await seedBranch();
    await seedRegularHours(b);
    // 2027-01-10 is a Sunday; keep the whole local day open so only the member check decides
    await seedSpecialHours(b, { date: '2027-01-10', closed: false, windows: [['00:00', '23:59:59']] });
    const provider = await seedProvider(b, 'consultant');
    const typeId = await seedType(b, 'consultant_meeting', 15);
    const periodId = await seedPeriod(b, provider.profileId, '2027-01-10');
    const { memberId } = await seedMember(b);
    if (expiresOn !== null) {
      await owner`update app.member_records set membership_expires_on = ${expiresOn} where id = ${memberId}`;
    }
    const accountId = (await seedStaffActor(b, 'consultant', { write: true })).accountId;
    const book = (startsAt: string) =>
      bookConsultantMeeting(owner, b, {
        memberId,
        staffId: provider.staffId,
        profileId: provider.profileId,
        typeId,
        periodId,
        startsAt,
        minutes: 15,
        accountId,
      });
    return { b, memberId, book };
  }

  it('accepts 23:30 local on the expiry date (D213 inclusive)', async () => {
    const w = await world('2027-01-10');
    await expect(w.book('2027-01-10T21:30:00Z')).resolves.toBeTypeOf('string');
  });

  it('refuses 00:15 local the day after the expiry date, although the UTC date is the same', async () => {
    const w = await world('2027-01-10');
    await expectRule(w.book('2027-01-10T22:15:00Z'), 'MEMBER_INACTIVE');
  });

  it('a null expiry leaves the active switch alone (D221)', async () => {
    const w = await world(null);
    await expect(w.book('2027-01-10T21:30:00Z')).resolves.toBeTypeOf('string');
    await owner`update app.member_records set active = false where id = ${w.memberId}`;
    await expectRule(w.book('2027-01-10T21:30:00Z'), 'MEMBER_INACTIVE');
  });

  it('member_active_on is the switch and the inclusive local date', async () => {
    const b = await seedBranch();
    const { memberId } = await seedMember(b);
    await owner`update app.member_records set membership_expires_on = '2027-01-10' where id = ${memberId}`;
    const on = async (d: string) =>
      (await owner`select app.member_active_on(${memberId}, ${d}::date) as ok`)[0]?.['ok'];
    expect(await on('2027-01-10')).toBe(true);
    expect(await on('2027-01-11')).toBe(false);
    await owner`update app.member_records set active = false where id = ${memberId}`;
    expect(await on('2027-01-09')).toBe(false);
    expect((await owner`select app.member_active_on(${randomUUID()}, '2027-01-09'::date) as ok`)[0]?.['ok']).toBe(false);
  });
});

describe('me_branches member_active', () => {
  it('is false for a switched-on member whose expiry was yesterday and true with no expiry', async () => {
    const b = await seedBranch();
    const me = await seedMemberActor(b);
    const read = async () =>
      asApi(ctxOf(b, me), async (tx) => {
        const [row] = await tx`select app.me_branches() as r`;
        const entry = (row?.['r'] as Array<Record<string, unknown>>).find((e) => e['branch_id'] === b.branchId);
        return entry?.['member_active'];
      });
    expect(await read()).toBe(true);
    await owner`
      update app.member_records
      set membership_expires_on = (pg_catalog.now() at time zone 'Asia/Jerusalem')::date - 1
      where id = ${me.memberId}`;
    expect(await read()).toBe(false);
    await owner`
      update app.member_records
      set membership_expires_on = (pg_catalog.now() at time zone 'Asia/Jerusalem')::date
      where id = ${me.memberId}`;
    expect(await read()).toBe(true);
  });
});

describe('member_records admin guard', () => {
  it('only a manager changes active, membership_expires_on or admission_state', async () => {
    const b = await seedBranch();
    const { memberId } = await seedMember(b);
    const changes = [
      (tx: postgres.TransactionSql) => tx`update app.member_records set active = false where id = ${memberId}`,
      (tx: postgres.TransactionSql) =>
        tx`update app.member_records set membership_expires_on = '2027-06-01' where id = ${memberId}`,
      (tx: postgres.TransactionSql) =>
        tx`update app.member_records set admission_state = 'revoked' where id = ${memberId}`,
    ];
    for (const role of ['consultant', 'receptionist'] as const) {
      const actor = await staffOf(b, role);
      for (const change of changes) {
        await expectRule(asApi(ctxOf(b, actor), async (tx) => void (await change(tx))), 'FORBIDDEN');
      }
    }
    const manager = await staffOf(b, 'manager');
    for (const change of changes) {
      await asApi(ctxOf(b, manager), async (tx) => void (await change(tx)));
    }
    const [row] = await owner`
      select active, membership_expires_on::text as e, admission_state from app.member_records where id = ${memberId}`;
    expect(row).toMatchObject({ active: false, e: '2027-06-01', admission_state: 'revoked' });
  });

  it('allows a consultant other column changes and unchanged values', async () => {
    const b = await seedBranch();
    const { memberId } = await seedMember(b);
    const consultant = await staffOf(b, 'consultant');
    await asApi(ctxOf(b, consultant), async (tx) => {
      const rows = await tx`
        update app.member_records set workout_history_state = 'has_purchase', active = active
        where id = ${memberId} returning id`;
      expect(rows).toHaveLength(1);
    });
  });

  it('inserts: members.register roles register an inactive member; an active one is refused (D094, D220, D466)', async () => {
    const b = await seedBranch();
    const register = (active: boolean) => async (tx: postgres.TransactionSql) => {
      const staffId = (await tx`select app.actor_staff_id() as s`)[0]?.['s'] as string;
      const customerId = randomUUID();
      const memberId = randomUUID();
      const phone = randomPhone();
      await tx`insert into app.customers (id, organization_id, display_name)
               values (${customerId}, ${b.orgId}, 'synthetic')`;
      await tx`insert into app.customer_numbers (organization_id, customer_id, client_number)
               values (${b.orgId}, ${customerId}, ${nextClientNumber()})`;
      await tx`insert into app.member_records
                 (id, organization_id, branch_id, customer_id, phone_e164, active, workout_history_state)
               values (${memberId}, ${b.orgId}, ${b.branchId}, ${customerId}, ${phone}, ${active}, 'none')`;
      await tx`insert into app.phone_registry
                 (id, organization_id, branch_id, member_id, phone_e164, registered_by_staff_id)
               values (${randomUUID()}, ${b.orgId}, ${b.branchId}, ${memberId}, ${phone}, ${staffId})`;
    };
    // D466: members.register is the receptionist and the manager family without the fitness manager; trainers and
    // consultants no longer register clients, so even an inactive registration is refused for them.
    for (const role of ['receptionist', 'manager'] as const) {
      const actor = await staffOf(b, role);
      await dry(b, actor, register(false));
      await expectSqlState(asApi(ctxOf(b, actor), register(true)), '42501');
    }
    for (const role of ['trainer', 'consultant'] as const) {
      const actor = await staffOf(b, role);
      await expectSqlState(asApi(ctxOf(b, actor), register(false)), '42501');
    }
    // committed once, for a receptionist, to prove it is not only a dry-run effect
    const receptionist = await staffOf(b, 'receptionist');
    await asApi(ctxOf(b, receptionist), register(false));
  });

  it('app_worker may read membership_expires_on', async () => {
    const b = await seedBranch();
    const { memberId } = await seedMember(b);
    await owner`update app.member_records set membership_expires_on = '2027-06-01' where id = ${memberId}`;
    const rows = await withWorker(
      (tx) => tx`select membership_expires_on::text as e from app.member_records where id = ${memberId}`,
    );
    expect(rows[0]?.['e']).toBe('2027-06-01');
  });
});

describe('package and assignment entry roles (D101, D124)', () => {
  async function enter(b: Branch, actor: Actor, tx: postgres.TransactionSql) {
    const { memberId } = await seedMember(b);
    const operationId = await seedOperation(b);
    const packageId = randomUUID();
    await tx`
      insert into app.workout_packages
        (id, organization_id, branch_id, member_id, count, used, source, entered_by_staff_id, price_per_workout_minor)
      values (${packageId}, ${b.orgId}, ${b.branchId}, ${memberId}, 5, 0, 'consultant_entry', ${actor.staffId!}, 12000)`;
    await tx`
      insert into app.credit_ledger
        (organization_id, branch_id, member_id, package_id, entry_kind, delta, reason,
         actor_user_id, actor_staff_id, actor_role, operation_id)
      values (${b.orgId}, ${b.branchId}, ${memberId}, ${packageId}, 'opening', 5, 'opening balance',
              ${actor.accountId}, ${actor.staffId!}, ${actor.role}, ${operationId})`;
  }

  it('consultant and manager enter packages with an opening balance; receptionist and trainer cannot', async () => {
    const b = await seedBranch();
    for (const role of ['consultant', 'manager'] as const) {
      const actor = await staffOf(b, role);
      await asApi(ctxOf(b, actor), (tx) => enter(b, actor, tx));
    }
    for (const role of ['receptionist', 'trainer'] as const) {
      const actor = await staffOf(b, role);
      await expectSqlState(asApi(ctxOf(b, actor), (tx) => enter(b, actor, tx)), '42501');
    }
  });

  it('an opening ledger entry is refused to a receptionist for an existing package', async () => {
    const b = await seedBranch();
    const { memberId } = await seedMember(b);
    const packageId = await seedPackage(b, memberId, { count: 5 });
    const operationId = await seedOperation(b);
    const receptionist = await staffOf(b, 'receptionist');
    await expectSqlState(
      asApi(
        ctxOf(b, receptionist),
        (tx) => tx`
          insert into app.credit_ledger
            (organization_id, branch_id, member_id, package_id, entry_kind, delta, reason,
             actor_user_id, actor_staff_id, actor_role, operation_id)
          values (${b.orgId}, ${b.branchId}, ${memberId}, ${packageId}, 'opening', 1, 'x',
                  ${receptionist.accountId}, ${receptionist.staffId!}, 'receptionist', ${operationId})`,
      ),
      '42501',
    );
  });

  it('only a manager extends a package expiry, to a later date or to null, never earlier (D115, D222)', async () => {
    const b = await seedBranch();
    const { memberId } = await seedMember(b);
    const packageId = await seedPackage(b, memberId, { count: 5, expiresOn: '2027-03-01' });
    const manager = await staffOf(b, 'manager');
    const consultant = await staffOf(b, 'consultant');
    const set = (v: string | null) => (tx: postgres.TransactionSql) =>
      tx`update app.workout_packages set expires_on = ${v} where id = ${packageId}`;
    await expectRule(asApi(ctxOf(b, consultant), set('2027-04-01')), 'FORBIDDEN');
    await expectRule(asApi(ctxOf(b, consultant), set(null)), 'FORBIDDEN');
    // a manager never moves it earlier either (the older expiry guard names that EXPIRY_NOT_EXTENDED)
    await expectRule(asApi(ctxOf(b, manager), set('2027-02-01')), 'EXPIRY_NOT_EXTENDED');
    await asApi(ctxOf(b, manager), set('2027-04-01'));
    const [later] = await owner`select expires_on::text as e from app.workout_packages where id = ${packageId}`;
    expect(later?.['e']).toBe('2027-04-01');
    await asApi(ctxOf(b, manager), set(null));
    const [removed] = await owner`select expires_on from app.workout_packages where id = ${packageId}`;
    expect(removed?.['expires_on']).toBeNull();
  });

  it('nobody but the operator changes count, price, purchased_at or member_id', async () => {
    const b = await seedBranch();
    const { memberId } = await seedMember(b);
    const other = await seedMember(b);
    const packageId = await seedPackage(b, memberId, { count: 5, purchasedAt: '2027-01-01T00:00:00Z' });
    const manager = await staffOf(b, 'manager');
    for (const q of [
      (tx: postgres.TransactionSql) => tx`update app.workout_packages set count = 6 where id = ${packageId}`,
      (tx: postgres.TransactionSql) =>
        tx`update app.workout_packages set price_per_workout_minor = 5 where id = ${packageId}`,
      (tx: postgres.TransactionSql) =>
        tx`update app.workout_packages set purchased_at = now() where id = ${packageId}`,
      (tx: postgres.TransactionSql) =>
        tx`update app.workout_packages set member_id = ${other.memberId} where id = ${packageId}`,
    ]) {
      await expectRule(asApi(ctxOf(b, manager), async (tx) => void (await q(tx))), 'FORBIDDEN');
    }
  });

  it('package price is bounded 0 to 10,000,000', async () => {
    const b = await seedBranch();
    const { memberId } = await seedMember(b);
    const staffId = await seedStaff(b.orgId);
    const insert = (price: number) => owner`
      insert into app.workout_packages
        (organization_id, branch_id, member_id, count, used, source, entered_by_staff_id, price_per_workout_minor)
      values (${b.orgId}, ${b.branchId}, ${memberId}, 5, 0, 'consultant_entry', ${staffId}, ${price})`;
    await expectSqlState(insert(-1), '23514', 'workout_packages_price_check');
    await expectSqlState(insert(10_000_001), '23514', 'workout_packages_price_check');
  });

  async function assignmentFixture() {
    const b = await seedBranch();
    const { memberId } = await seedMember(b);
    const trainer = await seedProvider(b, 'trainer');
    const insert = (actor: Actor) => (tx: postgres.TransactionSql) => tx`
      insert into app.trainer_assignments
        (organization_id, branch_id, member_id, trainer_staff_id, valid_from, reason, actor_user_id,
         actor_staff_id, actor_role)
      values (${b.orgId}, ${b.branchId}, ${memberId}, ${trainer.staffId}, now(), 'assign', ${actor.accountId},
              ${actor.staffId!}, ${actor.role})`;
    return { b, memberId, trainer, insert };
  }

  it('consultant and manager assign trainers; a receptionist and a trainer cannot', async () => {
    const f = await assignmentFixture();
    for (const role of ['consultant', 'manager'] as const) {
      const actor = await staffOf(f.b, role);
      await dry(f.b, actor, f.insert(actor));
    }
    for (const role of ['receptionist', 'trainer'] as const) {
      const actor = await staffOf(f.b, role);
      await expectSqlState(asApi(ctxOf(f.b, actor), f.insert(actor)), '42501');
    }
  });

  it('consultant and manager end an assignment; a receptionist updates nothing', async () => {
    const f = await assignmentFixture();
    await owner`
      insert into app.trainer_assignments
        (organization_id, branch_id, member_id, trainer_staff_id, valid_from, reason, actor_role)
      values (${f.b.orgId}, ${f.b.branchId}, ${f.memberId}, ${f.trainer.staffId}, now() - interval '1 day', 'seed',
              'manager')`;
    const end = (tx: postgres.TransactionSql) => tx`
      update app.trainer_assignments set valid_until = now()
      where member_id = ${f.memberId} and valid_until is null returning id`;
    const receptionist = await staffOf(f.b, 'receptionist');
    await asApi(ctxOf(f.b, receptionist), async (tx) => expect(await end(tx)).toHaveLength(0));
    for (const role of ['consultant', 'manager'] as const) {
      const actor = await staffOf(f.b, role);
      await dry(f.b, actor, async (tx) => expect(await end(tx)).toHaveLength(1));
    }
  });
});

describe('member.trainer_reassigned outbox event', () => {
  const insert = (b: Branch, aggregateKind: string, eventKind: string) => (tx: postgres.TransactionSql) => {
    const id = randomUUID();
    return tx`
      insert into app.outbox_events
        (id, organization_id, branch_id, aggregate_kind, aggregate_id, aggregate_version, event_kind,
         payload_version, payload, dedup_key, occurred_at, available_at)
      values (${id}, ${b.orgId}, ${b.branchId}, ${aggregateKind}, ${randomUUID()}, 1, ${eventKind},
              1, '{}'::jsonb, ${'dedup-' + id}, now(), now())`;
  };

  it('a consultant or manager may insert it; a receptionist and other member events are refused', async () => {
    const b = await seedBranch();
    for (const role of ['consultant', 'manager'] as const) {
      const actor = await staffOf(b, role);
      await dry(b, actor, insert(b, 'member', 'member.trainer_reassigned'));
      await expectSqlState(asApi(ctxOf(b, actor), insert(b, 'member', 'member.other')), '42501');
    }
    for (const role of ['receptionist', 'trainer'] as const) {
      const actor = await staffOf(b, role);
      await expectSqlState(asApi(ctxOf(b, actor), insert(b, 'member', 'member.trainer_reassigned')), '42501');
    }
  });
});

describe('app.member_notice_subject_form (D149)', () => {
  const formFor = (b: Branch, actor: Actor, memberId: string) =>
    asApi(ctxOf(b, actor), async (tx) => {
      const [row] = await tx`select app.member_notice_subject_form(${memberId}::uuid) as form`;
      return row!['form'] as string | null;
    });

  it('answers the account form, then the customer form, for staff who see the member, and NULL for staff who do not', async () => {
    const b = await seedBranch();
    const member = await seedMemberActor(b);
    const trainer = await staffOf(b, 'trainer');
    const stranger = await staffOf(b, 'trainer');
    const receptionist = await staffOf(b, 'receptionist');
    await owner`
      insert into app.provider_profiles (organization_id, branch_id, staff_id, provider_kind, enabled, whatsapp_opt_in)
      values (${b.orgId}, ${b.branchId}, ${trainer.staffId!}, 'trainer', true, false)`;
    await owner`
      insert into app.trainer_assignments
        (organization_id, branch_id, member_id, trainer_staff_id, valid_from, reason, actor_role)
      values (${b.orgId}, ${b.branchId}, ${member.memberId}, ${trainer.staffId!}, now() - interval '1 day', 'seed', 'manager')`;
    const [row] = await owner`select customer_id::text as c from app.member_records where id = ${member.memberId}`;
    const customerId = row!['c'] as string;

    await owner`update app.customers set form_of_address = 'masculine' where id = ${customerId}`;
    await owner`update app.app_accounts set form_of_address = 'feminine' where id = ${member.accountId}`;
    expect(await formFor(b, trainer, member.memberId)).toBe('feminine'); // the account form wins
    expect(await formFor(b, receptionist, member.memberId)).toBe('feminine');
    await owner`update app.app_accounts set form_of_address = null where id = ${member.accountId}`;
    expect(await formFor(b, trainer, member.memberId)).toBe('masculine'); // the customer form is the fallback
    await owner`update app.customers set form_of_address = null where id = ${customerId}`;
    expect(await formFor(b, trainer, member.memberId)).toBeNull();

    // a trainer who does not see the member learns nothing
    await owner`update app.app_accounts set form_of_address = 'feminine' where id = ${member.accountId}`;
    expect(await formFor(b, stranger, member.memberId)).toBeNull();
    // the member themself is no staff actor
    expect(await formFor(b, member, member.memberId)).toBeNull();
  });

  it('answers NULL for a member of another branch', async () => {
    const b = await seedBranch();
    const other = await seedBranch();
    const foreign = await seedMemberActor(other);
    await owner`update app.app_accounts set form_of_address = 'feminine' where id = ${foreign.accountId}`;
    const manager = await staffOf(b, 'manager');
    expect(await formFor(b, manager, foreign.memberId)).toBeNull();
  });

  it('is executable by app_api and not by PUBLIC', async () => {
    const [row] = await owner`
      select has_function_privilege('app_api', 'app.member_notice_subject_form(uuid)', 'EXECUTE') as api,
             has_function_privilege('public', 'app.member_notice_subject_form(uuid)', 'EXECUTE') as pub`;
    expect(row).toMatchObject({ api: true, pub: false });
  });
});
