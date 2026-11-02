import { randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import { asApi, expectRule, expectSqlState, owner } from './support/db.js';
import {
  operatorActor,
  seedBranch,
  seedBranchIn,
  seedManager,
  seedMemberActor,
  seedMember,
  seedOperation,
  seedPackage,
  seedPeriod,
  seedProvider,
  seedProviderProfile,
  seedRegularHours,
  seedStaffActor,
  seedType,
  type Actor,
  type Branch,
} from './support/fixtures.js';

// Plan 3, Task 1: the write permissions booking needs (member self-book, trainer/member credit use) and the
// guard triggers that pin what each role may change. Every assertion runs as app_api through asApi.

const START = '2027-01-03T10:00:00+02:00'; // a Sunday, inside the D150 hours
const LATER = '2027-01-03T12:00:00+02:00';
const ctxOf = (b: Branch, actor: Actor) => ({ orgId: b.orgId, branchId: b.branchId, actor });
type Tx = postgres.TransactionSql;

class DryRun<T> {
  constructor(readonly value: T) {}
}
/** Runs `fn` as the actor and rolls back, returning its result (deferred funding checks never fire). */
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

async function ensureProfile(
  b: Branch,
  staffId: string,
  kind: 'trainer' | 'consultant' = 'trainer',
): Promise<string> {
  const [existing] = await owner`
    select id from app.provider_profiles
    where organization_id = ${b.orgId} and branch_id = ${b.branchId} and staff_id = ${staffId}
      and provider_kind = ${kind}`;
  if (existing) return existing['id'] as string;
  const id = randomUUID();
  await owner`
    insert into app.provider_profiles (id, organization_id, branch_id, staff_id, provider_kind, enabled, whatsapp_opt_in)
    values (${id}, ${b.orgId}, ${b.branchId}, ${staffId}, ${kind}, true, false)`;
  return id;
}

async function assign(b: Branch, memberId: string, trainerStaffId: string, startedSecondsAgo = 172_800): Promise<void> {
  await ensureProfile(b, trainerStaffId);
  await owner`
    insert into app.trainer_assignments
      (organization_id, branch_id, member_id, trainer_staff_id, valid_from, valid_until, reason, actor_role)
    values (${b.orgId}, ${b.branchId}, ${memberId}, ${trainerStaffId},
            now() - make_interval(secs => ${startedSecondsAgo}), null, 'test assignment', 'manager')`;
}

/** Ends the member's live assignment a minute ago and, when given, starts one with another trainer. */
async function reassign(b: Branch, memberId: string, nextTrainerStaffId?: string): Promise<void> {
  await owner`update app.trainer_assignments set valid_until = now() - interval '1 minute'
              where member_id = ${memberId} and valid_until is null`;
  if (nextTrainerStaffId) await assign(b, memberId, nextTrainerStaffId, 30);
}

type RawAppt = {
  id?: string;
  memberId: string;
  providerStaffId: string;
  profileId: string;
  typeId: string;
  periodId: string;
  startsAt: string;
  minutes?: number;
  accountId: string;
  createdByStaffId: string | null;
  role: string;
};
/** One confirmed appointment row with explicit creator columns (kind and snapshots come from the type). */
async function rawInsert(sql: postgres.Sql | Tx, b: Branch, a: RawAppt): Promise<string> {
  const id = a.id ?? randomUUID();
  const minutes = a.minutes ?? 60;
  // plan 21: outside an API context a consultant meeting is seeded as a legacy row (no funding)
  const [ctx] = await sql`select app.ctx_role() as role`;
  const legacy = !ctx || ctx['role'] === null;
  await sql`
    insert into app.appointments
      (id, organization_id, branch_id, member_id, provider_staff_id, provider_profile_id,
       appointment_type_id, kind, starts_at, ends_at, availability_period_id, availability_window_id,
       type_name_he_snapshot, type_name_en_snapshot, color_snapshot, duration_minutes,
       created_by_account_id, created_by_staff_id, created_by_role, unfunded_legacy)
    select ${id}, ${b.orgId}, ${b.branchId}, ${a.memberId}, ${a.providerStaffId}, ${a.profileId},
           t.id, t.kind, ${a.startsAt}::timestamptz,
           ${a.startsAt}::timestamptz + ${minutes}::int * interval '1 minute',
           ${a.periodId}, null, t.name_he, t.name_en, t.color, ${minutes}::int,
           ${a.accountId}, ${a.createdByStaffId}, ${a.role},
           (t.kind = 'consultant_meeting' and ${legacy})
    from app.appointment_types t
    where t.organization_id = ${b.orgId} and t.branch_id = ${b.branchId} and t.id = ${a.typeId}`;
  return id;
}

/** A trainer, a member bound to an account and assigned to it, a package, a trainer-session type and period. */
async function world() {
  const b = await seedBranch();
  await seedRegularHours(b);
  const typeId = await seedType(b, 'trainer_session');
  const member = await seedMemberActor(b);
  const trainer = await seedStaffActor(b, 'trainer', { write: true });
  const profileId = await ensureProfile(b, trainer.staffId!);
  const periodId = await seedPeriod(b, profileId, '2027-01-03');
  await assign(b, member.memberId, trainer.staffId!);
  const packageId = await seedPackage(b, member.memberId, { count: 3 });
  return { b, typeId, member, trainer, profileId, periodId, packageId };
}
type World = Awaited<ReturnType<typeof world>>;

/** Another trainer provider (profile + draft period) in the same branch. */
async function otherTrainer(w: World) {
  const p = await seedProvider(w.b, 'trainer');
  const periodId = await seedPeriod(w.b, p.profileId, '2027-01-03');
  return { ...p, periodId };
}

/** A consultant provider (profile + weekly_ahead draft period) and a consultant-meeting type. */
async function consultantSetup(b: Branch, staffId?: string) {
  const provider = staffId
    ? { staffId, profileId: await ensureProfile(b, staffId, 'consultant') }
    : await seedProvider(b, 'consultant');
  const periodId = await seedPeriod(b, provider.profileId, '2027-01-03');
  const meetingTypeId = await seedType(b, 'consultant_meeting', 30);
  return { ...provider, periodId, meetingTypeId };
}

const sessionAs = (w: World, over: Partial<RawAppt> = {}): RawAppt => ({
  memberId: w.member.memberId,
  providerStaffId: w.trainer.staffId!,
  profileId: w.profileId,
  typeId: w.typeId,
  periodId: w.periodId,
  startsAt: START,
  accountId: w.member.accountId,
  createdByStaffId: null,
  role: 'member',
  ...over,
});

/** A funded trainer session written by the owner: appointment, package +1 and consume ledger, committed. */
async function fundedSession(w: World, createdBy: 'member' | 'trainer', startsAt = START) {
  const operationId = await seedOperation(w.b);
  const staff = createdBy === 'trainer';
  return (await owner.begin(async (tx) => {
    const id = await rawInsert(
      tx,
      w.b,
      sessionAs(w, {
        startsAt,
        accountId: staff ? w.trainer.accountId : w.member.accountId,
        createdByStaffId: staff ? w.trainer.staffId! : null,
        role: createdBy,
      }),
    );
    await tx`update app.workout_packages set used = used + 1 where id = ${w.packageId}`;
    const [ledger] = await tx`
      insert into app.credit_ledger
        (organization_id, branch_id, member_id, package_id, appointment_id, entry_kind, delta, reason,
         actor_user_id, actor_staff_id, actor_role, operation_id)
      values (${w.b.orgId}, ${w.b.branchId}, ${w.member.memberId}, ${w.packageId}, ${id}, 'consume', -1, 'booking',
              ${staff ? w.trainer.accountId : w.member.accountId}, ${staff ? w.trainer.staffId! : null},
              ${createdBy}, ${operationId})
      returning id`;
    return { appointmentId: id, consumeId: ledger!['id'] as string };
  })) as { appointmentId: string; consumeId: string };
}

/** A manager-granted override funding a member-created session, committed (an override debit exists). */
async function overrideFundedSession(w: World, startsAt = LATER, over: Partial<RawAppt> = {}) {
  const manager = await seedManager(w.b);
  const operationId = await seedOperation(w.b);
  const id = randomUUID();
  const overrideId = randomUUID();
  await owner.begin(async (tx) => {
    await rawInsert(tx, w.b, sessionAs(w, { id, startsAt, ...over }));
    await tx`
      insert into app.credit_overrides (id, organization_id, branch_id, member_id, appointment_id, manager_staff_id, reason)
      values (${overrideId}, ${w.b.orgId}, ${w.b.branchId}, ${over.memberId ?? w.member.memberId}, ${id}, ${manager}, 'test override')`;
    await tx`
      insert into app.credit_ledger
        (organization_id, branch_id, member_id, override_id, appointment_id, entry_kind, delta, reason,
         actor_staff_id, actor_role, operation_id)
      values (${w.b.orgId}, ${w.b.branchId}, ${over.memberId ?? w.member.memberId}, ${overrideId}, ${id}, 'override_consume', -1,
              'override', ${manager}, 'manager', ${operationId})`;
  });
  return { appointmentId: id, overrideId, managerStaffId: manager };
}

const ledgerRow = (
  w: World,
  actor: Actor,
  p: {
    entryKind: 'consume' | 'return' | 'override_consume' | 'override_return';
    appointmentId: string;
    operationId: string;
    packageId?: string | null;
    overrideId?: string | null;
    reverses?: string | null;
  },
) => {
  const delta = p.entryKind === 'consume' || p.entryKind === 'override_consume' ? -1 : 1;
  const isMember = actor.role === 'member';
  return (tx: Tx) => tx`
    insert into app.credit_ledger
      (organization_id, branch_id, member_id, package_id, override_id, appointment_id, entry_kind, delta,
       reverses_entry_id, reason, actor_user_id, actor_staff_id, actor_role, operation_id)
    values (${w.b.orgId}, ${w.b.branchId}, ${w.member.memberId}, ${p.packageId ?? null}, ${p.overrideId ?? null},
            ${p.appointmentId}, ${p.entryKind}, ${delta}, ${p.reverses ?? null}, 'test', ${actor.accountId},
            ${isMember ? null : actor.staffId!}, ${actor.role}, ${p.operationId})`;
};

const eventRow = (w: World, actor: Actor, appointmentId: string, operationId: string, kind = 'created', version = 1) => {
  const isMember = actor.role === 'member';
  return (tx: Tx) => tx`
    insert into app.appointment_events
      (organization_id, branch_id, appointment_id, appointment_version, event_kind, after_redacted,
       actor_user_id, actor_staff_id, actor_role, actor_session_id, operation_id)
    values (${w.b.orgId}, ${w.b.branchId}, ${appointmentId}, ${version}, ${kind}, '{}'::jsonb,
            ${actor.accountId}, ${isMember ? null : actor.staffId!}, ${actor.role}, ${actor.sessionId}, ${operationId})`;
};

const outboxRow = (
  w: World,
  aggregateKind: string,
  aggregateId: string,
  over: { eventKind?: string; state?: string; attempts?: number } = {},
) => (tx: Tx) => tx`
  insert into app.outbox_events
    (organization_id, branch_id, aggregate_kind, aggregate_id, aggregate_version, event_kind, payload_version,
     payload, dedup_key, occurred_at, available_at, state, attempts)
  values (${w.b.orgId}, ${w.b.branchId}, ${aggregateKind}, ${aggregateId}, 1, ${over.eventKind ?? 'appointment.created'}, 1,
          '{}'::jsonb, ${'dedup-' + randomUUID()}, now(), now(), ${over.state ?? 'pending'}, ${over.attempts ?? 0})`;

describe('app.actor_assigned_trainer', () => {
  it('returns the live assigned trainer to a member, nothing to others or after the assignment ended', async () => {
    const w = await world();
    const read = (actor: Actor) =>
      asApi(ctxOf(w.b, actor), async (tx) => (await tx`select app.actor_assigned_trainer() as t`)[0]!['t'] as string | null);
    expect(await read(w.member)).toBe(w.trainer.staffId);
    expect(await read(w.trainer)).toBeNull();
    const ended = await world();
    await reassign(ended.b, ended.member.memberId);
    expect(await asApi(ctxOf(ended.b, ended.member), async (tx) => (await tx`select app.actor_assigned_trainer() as t`)[0]!['t'])).toBeNull();
  });
});

describe('booking RLS: appointments insert', () => {
  it('member inserts own trainer session with the assigned trainer and reads it back', async () => {
    const w = await world();
    const seen = await dry(w.b, w.member, async (tx) => {
      const id = await rawInsert(tx, w.b, sessionAs(w));
      return (await tx`select id::text as id from app.appointments where id = ${id}`).length;
    });
    expect(seen).toBe(1);
  });

  it('member cannot insert with a trainer who is not the assigned one', async () => {
    const w = await world();
    const other = await otherTrainer(w);
    await expectSqlState(
      dry(w.b, w.member, (tx) =>
        rawInsert(tx, w.b, sessionAs(w, { providerStaffId: other.staffId, profileId: other.profileId, periodId: other.periodId })),
      ),
      '42501',
    );
  });

  it('member cannot insert once the assignment has ended', async () => {
    const w = await world();
    await reassign(w.b, w.member.memberId);
    await expectSqlState(dry(w.b, w.member, (tx) => rawInsert(tx, w.b, sessionAs(w))), '42501');
  });

  it('member cannot insert for another member (rejected, no row)', async () => {
    const w = await world();
    const { memberId: stranger } = await seedMember(w.b);
    // The other member row is invisible to this member, so the BEFORE INSERT member-active trigger
    // (MEMBER_INACTIVE) can fire ahead of the policy; either way nothing is written.
    await expect(
      dry(w.b, w.member, (tx) => rawInsert(tx, w.b, sessionAs(w, { memberId: stranger }))),
    ).rejects.toMatchObject({ code: expect.stringMatching(/^(42501|P0001)$/) });
    const [n] = await owner`select count(*)::int as n from app.appointments where member_id = ${stranger}`;
    expect(n?.['n']).toBe(0);
  });

  it('member cannot insert a consultant_meeting, even with the assigned trainer as provider', async () => {
    const w = await world();
    // the assigned trainer also holds a consultant profile, so only the kind predicate can refuse
    const c = await consultantSetup(w.b, w.trainer.staffId!);
    await expectSqlState(
      dry(w.b, w.member, (tx) =>
        rawInsert(tx, w.b, sessionAs(w, { typeId: c.meetingTypeId, profileId: c.profileId, periodId: c.periodId })),
      ),
      '42501',
    );
  });

  it('member cannot claim another creator role', async () => {
    const w = await world();
    await expectSqlState(
      dry(w.b, w.member, (tx) => rawInsert(tx, w.b, sessionAs(w, { role: 'trainer' }))),
      '42501',
    );
  });

  it('receptionist cannot insert a trainer session', async () => {
    const w = await world();
    const r = await seedStaffActor(w.b, 'receptionist', { write: true });
    await expectSqlState(
      dry(w.b, r, (tx) =>
        rawInsert(tx, w.b, sessionAs(w, { accountId: r.accountId, createdByStaffId: r.staffId!, role: 'receptionist' })),
      ),
      '42501',
    );
  });

  it('receptionist inserts a consultant meeting', async () => {
    const w = await world();
    const c = await consultantSetup(w.b);
    const r = await seedStaffActor(w.b, 'receptionist', { write: true });
    const id = await dry(w.b, r, (tx) =>
      rawInsert(tx, w.b, sessionAs(w, {
        providerStaffId: c.staffId, profileId: c.profileId, periodId: c.periodId, typeId: c.meetingTypeId,
        accountId: r.accountId, createdByStaffId: r.staffId!, role: 'receptionist',
      })),
    );
    expect(id).toBeTruthy();
  });

  // plan 21 (D240): a consultant books consultant meetings now (counselling.test.ts covers the funding).
  it('consultant inserts a consultant meeting', async () => {
    const w = await world();
    const cons = await seedStaffActor(w.b, 'consultant', { write: true });
    const c = await consultantSetup(w.b, cons.staffId!);
    const id = await dry(w.b, cons, (tx) =>
      rawInsert(tx, w.b, sessionAs(w, {
        providerStaffId: c.staffId, profileId: c.profileId, periodId: c.periodId, typeId: c.meetingTypeId,
        accountId: cons.accountId, createdByStaffId: cons.staffId!, role: 'consultant',
      })),
    );
    expect(id).toBeTruthy();
  });

  it('consultant inserts a trainer session for a member', async () => {
    const w = await world();
    const cons = await seedStaffActor(w.b, 'consultant', { write: true });
    const id = await dry(w.b, cons, (tx) =>
      rawInsert(tx, w.b, sessionAs(w, { accountId: cons.accountId, createdByStaffId: cons.staffId!, role: 'consultant' })),
    );
    expect(id).toBeTruthy();
  });

  it('trainer inserts a session for an own trainee with self as provider, not for a non-trainee or another provider', async () => {
    const w = await world();
    const mine = (over: Partial<RawAppt> = {}) =>
      sessionAs(w, { accountId: w.trainer.accountId, createdByStaffId: w.trainer.staffId!, role: 'trainer', ...over });
    expect(await dry(w.b, w.trainer, (tx) => rawInsert(tx, w.b, mine()))).toBeTruthy();
    const other = await otherTrainer(w);
    await expectSqlState(
      dry(w.b, w.trainer, (tx) =>
        rawInsert(tx, w.b, mine({ providerStaffId: other.staffId, profileId: other.profileId, periodId: other.periodId })),
      ),
      '42501',
    );
  });
});

describe('booking RLS: appointments select', () => {
  it('consultant reads back the trainer session it booked, other consultants do not', async () => {
    const w = await world();
    const cons = await seedStaffActor(w.b, 'consultant', { write: true });
    const operationId = await seedOperation(w.b);
    const id = randomUUID();
    await asApi(ctxOf(w.b, cons), async (tx) => {
      await rawInsert(tx, w.b, sessionAs(w, { id, accountId: cons.accountId, createdByStaffId: cons.staffId!, role: 'consultant' }));
      await tx`update app.workout_packages set used = used + 1 where id = ${w.packageId}`;
      await ledgerRow(w, cons, { entryKind: 'consume', appointmentId: id, operationId, packageId: w.packageId })(tx);
    });
    const ids = (actor: Actor) =>
      asApi(ctxOf(w.b, actor), async (tx) => (await tx`select id::text as id from app.appointments`).map((r) => r['id']));
    expect(await ids(cons)).toEqual([id]);
    const stranger = await seedStaffActor(w.b, 'consultant', { write: true });
    expect(await ids(stranger)).toEqual([]);
  });
});

describe('booking RLS: workout_packages update and guard', () => {
  it('member bumps own package used by 1', async () => {
    const w = await world();
    const n = await dry(w.b, w.member, async (tx) =>
      (await tx`update app.workout_packages set used = used + 1 where id = ${w.packageId} returning id`).length);
    expect(n).toBe(1);
  });

  it('member changing count or used by 2 raises FORBIDDEN', async () => {
    const w = await world();
    await expectRule(
      dry(w.b, w.member, (tx) => tx`update app.workout_packages set count = count + 1 where id = ${w.packageId}`),
      'FORBIDDEN',
    );
    await expectRule(
      dry(w.b, w.member, (tx) => tx`update app.workout_packages set used = used + 2 where id = ${w.packageId}`),
      'FORBIDDEN',
    );
    await expectRule(
      dry(w.b, w.member, (tx) => tx`update app.workout_packages set expires_on = '2030-01-01' where id = ${w.packageId}`),
      'FORBIDDEN',
    );
  });

  it('member decrementing used raises FORBIDDEN (members never return credit)', async () => {
    const w = await world();
    await fundedSession(w, 'member');
    await expectRule(
      dry(w.b, w.member, (tx) => tx`update app.workout_packages set used = used - 1 where id = ${w.packageId}`),
      'FORBIDDEN',
    );
  });

  it("member bumping another member's package matches no row", async () => {
    const w = await world();
    const { memberId: stranger } = await seedMember(w.b);
    const otherPackage = await seedPackage(w.b, stranger, { count: 2 });
    const rows = await dry(w.b, w.member, (tx) =>
      tx`update app.workout_packages set used = used + 1 where id = ${otherPackage} returning id`);
    expect(rows).toHaveLength(0);
  });

  it('trainer moves used by exactly 1 either way for an own trainee', async () => {
    const w = await world();
    await fundedSession(w, 'trainer');
    const up = await dry(w.b, w.trainer, async (tx) =>
      (await tx`update app.workout_packages set used = used + 1 where id = ${w.packageId} returning id`).length);
    const down = await dry(w.b, w.trainer, async (tx) =>
      (await tx`update app.workout_packages set used = used - 1 where id = ${w.packageId} returning id`).length);
    expect([up, down]).toEqual([1, 1]);
  });

  it('trainer changing count, expiry or used by 2 raises FORBIDDEN', async () => {
    const w = await world();
    await expectRule(
      dry(w.b, w.trainer, (tx) => tx`update app.workout_packages set count = count + 1 where id = ${w.packageId}`),
      'FORBIDDEN',
    );
    await expectRule(
      dry(w.b, w.trainer, (tx) => tx`update app.workout_packages set used = used + 2 where id = ${w.packageId}`),
      'FORBIDDEN',
    );
    await expectRule(
      dry(w.b, w.trainer, (tx) => tx`update app.workout_packages set expires_on = '2030-01-01' where id = ${w.packageId}`),
      'FORBIDDEN',
    );
  });

  it("trainer updating a non-trainee's package matches no row", async () => {
    const w = await world();
    const stranger = await seedStaffActor(w.b, 'trainer', { write: true });
    const rows = await dry(w.b, stranger, (tx) =>
      tx`update app.workout_packages set used = used + 1 where id = ${w.packageId} returning id`);
    expect(rows).toHaveLength(0);
  });

  it('receptionist updating a package matches no row (D103)', async () => {
    const w = await world();
    const r = await seedStaffActor(w.b, 'receptionist', { write: true });
    const rows = await dry(w.b, r, (tx) =>
      tx`update app.workout_packages set used = used where id = ${w.packageId} returning id`);
    expect(rows).toHaveLength(0);
  });

  // The count itself is guarded since the member-administration migration (member-admin.test.ts); this pins the policy.
  it('manager and consultant keep package updates', async () => {
    const w = await world();
    const m = await seedStaffActor(w.b, 'manager', { write: true });
    const c = await seedStaffActor(w.b, 'consultant', { write: true });
    for (const actor of [m, c]) {
      const rows = await dry(w.b, actor, (tx) =>
        tx`update app.workout_packages set used = used where id = ${w.packageId} returning id`);
      expect(rows).toHaveLength(1);
    }
  });
});

describe('booking RLS: appointments update and identity guard', () => {
  it('trainer moves an own trainee session', async () => {
    const w = await world();
    const { appointmentId } = await fundedSession(w, 'trainer');
    const rows = await dry(w.b, w.trainer, (tx) =>
      tx`update app.appointments set starts_at = ${LATER}::timestamptz, ends_at = ${LATER}::timestamptz + interval '60 minutes'
         where id = ${appointmentId} returning id`);
    expect(rows).toHaveLength(1);
  });

  it("trainer cannot update another trainer's appointment, even for a current trainee", async () => {
    const w = await world();
    const { appointmentId } = await fundedSession(w, 'trainer');
    // the member is reassigned: the new trainer sees the old trainer's session (current trainee) but is not its provider
    const next = await seedStaffActor(w.b, 'trainer', { write: true });
    await reassign(w.b, w.member.memberId, next.staffId!);
    const rows = await dry(w.b, next, (tx) =>
      tx`update app.appointments set cancel_reason = 'x' where id = ${appointmentId} returning id`);
    expect(rows).toHaveLength(0);
  });

  it('a trainer reassigned away reads a retained session but cannot update it (D171)', async () => {
    const w = await world();
    const { appointmentId } = await fundedSession(w, 'trainer');
    const next = await seedStaffActor(w.b, 'trainer', { write: true });
    await reassign(w.b, w.member.memberId, next.staffId!);
    const result = await dry(w.b, w.trainer, async (tx) => ({
      read: (await tx`select id from app.appointments where id = ${appointmentId}`).length,
      updated: (await tx`update app.appointments set starts_at = ${LATER}::timestamptz,
        ends_at = ${LATER}::timestamptz + interval '60 minutes' where id = ${appointmentId} returning id`).length,
    }));
    expect(result).toEqual({ read: 1, updated: 0 });
  });

  it('trainer hands a session off to another enabled trainer (D136) but not to a consultant or a disabled profile', async () => {
    const w = await world();
    const { appointmentId } = await fundedSession(w, 'trainer');
    const target = await otherTrainer(w);
    const handOff = (t: { staffId: string; profileId: string; periodId: string }) => (tx: Tx) =>
      tx`update app.appointments set provider_staff_id = ${t.staffId}, provider_profile_id = ${t.profileId},
         availability_period_id = ${t.periodId}, availability_window_id = null
         where id = ${appointmentId} returning id`;
    expect(await dry(w.b, w.trainer, handOff(target))).toHaveLength(1);

    const consultant = await consultantSetup(w.b);
    await expectSqlState(dry(w.b, w.trainer, handOff(consultant)), '42501');

    const disabled = await otherTrainer(w);
    await owner`update app.provider_profiles set enabled = false where id = ${disabled.profileId}`;
    await expectSqlState(dry(w.b, w.trainer, handOff(disabled)), '42501');
  });

  it('consultant updates its own meeting but not another consultant\'s', async () => {
    const w = await world();
    const cons = await seedStaffActor(w.b, 'consultant', { write: true });
    const mine = await consultantSetup(w.b, cons.staffId!);
    const theirs = await seedProvider(w.b, 'consultant');
    const theirsPeriod = await seedPeriod(w.b, theirs.profileId, '2027-01-03');
    const meeting = (p: { staffId: string; profileId: string }, periodId: string) =>
      rawInsert(owner, w.b, sessionAs(w, {
        typeId: mine.meetingTypeId, providerStaffId: p.staffId, profileId: p.profileId, periodId,
        accountId: cons.accountId, createdByStaffId: null, role: 'receptionist', minutes: 30,
      }));
    const myMeeting = await meeting(mine, mine.periodId);
    const theirMeeting = await meeting(theirs, theirsPeriod);
    const touch = (id: string) => (tx: Tx) => tx`update app.appointments set cancel_reason = null where id = ${id} returning id`;
    expect(await dry(w.b, cons, touch(myMeeting))).toHaveLength(1);
    expect(await dry(w.b, cons, touch(theirMeeting))).toHaveLength(0);
  });

  it('receptionist updates a consultant meeting; member and receptionist cannot update a trainer session', async () => {
    const w = await world();
    const r = await seedStaffActor(w.b, 'receptionist', { write: true });
    const c = await consultantSetup(w.b);
    const meetingId = await rawInsert(owner, w.b, sessionAs(w, {
      typeId: c.meetingTypeId, providerStaffId: c.staffId, profileId: c.profileId, periodId: c.periodId,
      accountId: r.accountId, createdByStaffId: null, role: 'receptionist', minutes: 30,
    }));
    const { appointmentId } = await fundedSession(w, 'member');
    const touch = (id: string) => (tx: Tx) => tx`update app.appointments set cancel_reason = null where id = ${id} returning id`;
    expect(await dry(w.b, r, touch(meetingId))).toHaveLength(1);
    expect(await dry(w.b, r, touch(appointmentId))).toHaveLength(0);
    expect(await dry(w.b, w.member, touch(appointmentId))).toHaveLength(0);
  });

  it('manager updates any appointment of the branch', async () => {
    const w = await world();
    const m = await seedStaffActor(w.b, 'manager', { write: true });
    const { appointmentId } = await fundedSession(w, 'member');
    const rows = await dry(w.b, m, (tx) =>
      tx`update app.appointments set starts_at = ${LATER}::timestamptz,
         ends_at = ${LATER}::timestamptz + interval '60 minutes' where id = ${appointmentId} returning id`);
    expect(rows).toHaveLength(1);
  });

  it('nobody changes member_id or the creator columns (FORBIDDEN)', async () => {
    const w = await world();
    const m = await seedStaffActor(w.b, 'manager', { write: true });
    const { appointmentId } = await fundedSession(w, 'trainer');
    const creatorCases: ((tx: Tx) => PromiseLike<unknown>)[] = [
      (tx) => tx`update app.appointments set created_by_role = 'manager' where id = ${appointmentId}`,
      (tx) => tx`update app.appointments set created_by_staff_id = null where id = ${appointmentId}`,
      (tx) => tx`update app.appointments set created_by_account_id = ${m.accountId} where id = ${appointmentId}`,
    ];
    for (const run of creatorCases) {
      await expectRule(dry(w.b, m, async (tx) => { await run(tx); }), 'FORBIDDEN');
      await expectRule(dry(w.b, w.trainer, async (tx) => { await run(tx); }), 'FORBIDDEN');
    }
    // member_id: a consultant meeting carries no funding, so no ledger foreign key reacts before the guard does
    const c = await consultantSetup(w.b);
    const { memberId: other } = await seedMember(w.b);
    const meetingId = await rawInsert(owner, w.b, sessionAs(w, {
      typeId: c.meetingTypeId, providerStaffId: c.staffId, profileId: c.profileId, periodId: c.periodId,
      accountId: m.accountId, createdByStaffId: null, role: 'receptionist', minutes: 30,
    }));
    await expectRule(
      dry(w.b, m, async (tx) => { await tx`update app.appointments set member_id = ${other} where id = ${meetingId}`; }),
      'FORBIDDEN',
    );
  });

  it('only a manager changes the kind of an appointment; a trainer provider cannot (FORBIDDEN)', async () => {
    const w = await world();
    const m = await seedStaffActor(w.b, 'manager', { write: true });
    // the trainer also holds a consultant profile and provides a consultant meeting for its own trainee: it passes
    // the update policies (provider, current trainee) and a change to trainer_session passes the WITH CHECK, so only
    // the guard can refuse it
    const c = await consultantSetup(w.b, w.trainer.staffId!);
    const id = await rawInsert(owner, w.b, sessionAs(w, {
      typeId: c.meetingTypeId, profileId: c.profileId, periodId: c.periodId, minutes: 30,
      accountId: w.trainer.accountId, createdByStaffId: w.trainer.staffId!, role: 'trainer',
    }));
    const toSession = (tx: Tx) => tx`
      update app.appointments set kind = 'trainer_session', appointment_type_id = ${w.typeId} where id = ${id}`;
    await expectRule(dry(w.b, w.trainer, async (tx) => { await toSession(tx); }), 'FORBIDDEN');
    const changed = await dry(w.b, m, async (tx) => (await toSession(tx)).count);
    expect(changed).toBe(1);
  });

  it('a branch change is refused (the policy WITH CHECK pins the branch before the guard runs)', async () => {
    const w = await world();
    const m = await seedStaffActor(w.b, 'manager', { write: true });
    const { appointmentId } = await fundedSession(w, 'member');
    const second = await seedBranch();
    await expectSqlState(
      dry(w.b, m, async (tx) => { await tx`update app.appointments set branch_id = ${second.branchId} where id = ${appointmentId}`; }),
      '42501',
    );
  });
});

describe('booking RLS: credit_ledger insert', () => {
  it('member inserts a consume for the session it booked, not a return, not an override entry', async () => {
    const w = await world();
    const operationId = await seedOperation(w.b);
    const ok = await dry(w.b, w.member, async (tx) => {
      const id = await rawInsert(tx, w.b, sessionAs(w));
      await ledgerRow(w, w.member, { entryKind: 'consume', appointmentId: id, operationId, packageId: w.packageId })(tx);
      return id;
    });
    expect(ok).toBeTruthy();

    const funded = await fundedSession(w, 'member');
    await expectSqlState(
      dry(w.b, w.member, ledgerRow(w, w.member, {
        entryKind: 'return', appointmentId: funded.appointmentId, operationId, packageId: w.packageId, reverses: funded.consumeId,
      })),
      '42501',
    );
    const over = await overrideFundedSession(w);
    await expectSqlState(
      dry(w.b, w.member, ledgerRow(w, w.member, {
        entryKind: 'override_consume', appointmentId: over.appointmentId, operationId, overrideId: over.overrideId,
      })),
      '42501',
    );
  });

  it('member cannot write a consume for a session staff created, nor for another member', async () => {
    const w = await world();
    const operationId = await seedOperation(w.b);
    const staffMade = await fundedSession(w, 'trainer');
    await expectSqlState(
      dry(w.b, w.member, ledgerRow(w, w.member, { entryKind: 'consume', appointmentId: staffMade.appointmentId, operationId, packageId: w.packageId })),
      '42501',
    );
  });

  it('app_api writes no override_consume entry: trainer, consultant and manager are all refused (plan 32, D303)', async () => {
    const w = await world();
    const operationId = await seedOperation(w.b);
    const over = await overrideFundedSession(w);
    const row = (actor: Actor) =>
      ledgerRow(w, actor, { entryKind: 'override_consume', appointmentId: over.appointmentId, operationId, overrideId: over.overrideId });
    const cons = await seedStaffActor(w.b, 'consultant', { write: true });
    await expectSqlState(dry(w.b, w.trainer, row(w.trainer)), '42501');
    await expectSqlState(dry(w.b, cons, row(cons)), '42501');
    const m = await seedStaffActor(w.b, 'manager', { write: true });
    // the manager used to pass the policy (the duplicate debit then hit the one-debit unique index); no longer
    await expectSqlState(dry(w.b, m, row(m)), '42501');
  });

  it('trainer writes a consume for an own trainee, but no return any more (credits.cancel_no_charge, plan 32); a manager still returns', async () => {
    const w = await world();
    const operationId = await seedOperation(w.b);
    const funded = await fundedSession(w, 'trainer');
    const stranger = await seedStaffActor(w.b, 'trainer', { write: true });
    await expectSqlState(
      dry(w.b, stranger, ledgerRow(w, stranger, {
        entryKind: 'return', appointmentId: funded.appointmentId, operationId, packageId: w.packageId, reverses: funded.consumeId,
      })),
      '42501',
    );
    const returnAs = (actor: Actor) =>
      dry(w.b, actor, async (tx) => {
        await ledgerRow(w, actor, {
          entryKind: 'return', appointmentId: funded.appointmentId, operationId, packageId: w.packageId, reverses: funded.consumeId,
        })(tx);
        return true;
      });
    await expectSqlState(returnAs(w.trainer), '42501');
    expect(await returnAs(await seedStaffActor(w.b, 'manager', { write: true }))).toBe(true);
    const consumed = await dry(w.b, w.trainer, async (tx) => {
      const id = await rawInsert(tx, w.b, sessionAs(w, {
        startsAt: LATER, accountId: w.trainer.accountId, createdByStaffId: w.trainer.staffId!, role: 'trainer' }));
      await ledgerRow(w, w.trainer, { entryKind: 'consume', appointmentId: id, operationId, packageId: w.packageId })(tx);
      return true;
    });
    expect(consumed).toBe(true);
  });

  it('receptionist cannot write a ledger consume for a trainer session', async () => {
    const w = await world();
    const operationId = await seedOperation(w.b);
    const funded = await fundedSession(w, 'trainer');
    const r = await seedStaffActor(w.b, 'receptionist', { write: true });
    await expectSqlState(
      dry(w.b, r, ledgerRow(w, r, { entryKind: 'consume', appointmentId: funded.appointmentId, operationId, packageId: w.packageId })),
      '42501',
    );
  });
});

describe('booking RLS: appointment_events and outbox_events insert', () => {
  it('member writes a created event for the session it booked, nothing else', async () => {
    const w = await world();
    const operationId = await seedOperation(w.b);
    const mine = await fundedSession(w, 'member');
    await dry(w.b, w.member, async (tx) => { await eventRow(w, w.member, mine.appointmentId, operationId)(tx); });
    await expectSqlState(
      dry(w.b, w.member, eventRow(w, w.member, mine.appointmentId, operationId, 'moved', 2)),
      '42501',
    );
    const staffMade = await fundedSession(w, 'trainer', LATER);
    await expectSqlState(dry(w.b, w.member, eventRow(w, w.member, staffMade.appointmentId, operationId)), '42501');
  });

  it("member cannot write an event for another member's appointment", async () => {
    const w = await world();
    const operationId = await seedOperation(w.b);
    const mine = await fundedSession(w, 'member');
    const stranger = await seedMemberActor(w.b);
    const asStranger = { ...w, member: stranger };
    await expectSqlState(dry(w.b, stranger, eventRow(asStranger, stranger, mine.appointmentId, operationId)), '42501');
  });

  it('trainer writes events for an own trainee session; receptionist and a stranger trainer do not', async () => {
    const w = await world();
    const operationId = await seedOperation(w.b);
    const funded = await fundedSession(w, 'trainer');
    await dry(w.b, w.trainer, async (tx) => { await eventRow(w, w.trainer, funded.appointmentId, operationId, 'moved', 2)(tx); });
    const r = await seedStaffActor(w.b, 'receptionist', { write: true });
    await expectSqlState(dry(w.b, r, eventRow(w, r, funded.appointmentId, operationId, 'moved', 2)), '42501');
    const stranger = await seedStaffActor(w.b, 'trainer', { write: true });
    await expectSqlState(dry(w.b, stranger, eventRow(w, stranger, funded.appointmentId, operationId, 'moved', 2)), '42501');
  });

  it("a trainer who now trains the member cannot write events or outbox rows for the first trainer's session (Task 7)", async () => {
    const w = await world();
    const operationId = await seedOperation(w.b);
    const funded = await fundedSession(w, 'trainer');
    const second = await seedStaffActor(w.b, 'trainer', { write: true });
    // the member is reassigned: the session stays with the first trainer, the new trainer now trains the member
    await owner`update app.trainer_assignments set valid_until = now() - interval '1 second' where member_id = ${w.member.memberId}`;
    await assign(w.b, w.member.memberId, second.staffId!, 0);
    await expectSqlState(dry(w.b, second, eventRow(w, second, funded.appointmentId, operationId, 'moved', 2)), '42501');
    await expectSqlState(dry(w.b, second, outboxRow(w, 'appointment', funded.appointmentId)), '42501');
  });

  it("consultant writes events for its own meeting, not another consultant's", async () => {
    const w = await world();
    const operationId = await seedOperation(w.b);
    const cons = await seedStaffActor(w.b, 'consultant', { write: true });
    const mine = await consultantSetup(w.b, cons.staffId!);
    const theirs = await seedProvider(w.b, 'consultant');
    const theirsPeriod = await seedPeriod(w.b, theirs.profileId, '2027-01-03');
    const make = (p: { staffId: string; profileId: string }, periodId: string) =>
      rawInsert(owner, w.b, sessionAs(w, {
        typeId: mine.meetingTypeId, providerStaffId: p.staffId, profileId: p.profileId, periodId,
        accountId: cons.accountId, createdByStaffId: null, role: 'receptionist', minutes: 30,
      }));
    const myId = await make(mine, mine.periodId);
    const theirId = await make(theirs, theirsPeriod);
    await dry(w.b, cons, async (tx) => { await eventRow(w, cons, myId, operationId, 'moved', 2)(tx); });
    await expectSqlState(dry(w.b, cons, eventRow(w, cons, theirId, operationId, 'moved', 2)), '42501');
  });

  it('outbox: an appointment event for a writable appointment, nothing for other aggregates or appointments', async () => {
    const w = await world();
    const mine = await fundedSession(w, 'member');
    await dry(w.b, w.member, async (tx) => { await outboxRow(w, 'appointment', mine.appointmentId)(tx); });
    await expectSqlState(dry(w.b, w.member, outboxRow(w, 'period', mine.appointmentId)), '42501');
    const staffMade = await fundedSession(w, 'trainer', LATER);
    await expectSqlState(dry(w.b, w.member, outboxRow(w, 'appointment', staffMade.appointmentId)), '42501');
    const stranger = await seedStaffActor(w.b, 'trainer', { write: true });
    await expectSqlState(dry(w.b, stranger, outboxRow(w, 'appointment', staffMade.appointmentId)), '42501');
    await dry(w.b, w.trainer, async (tx) => { await outboxRow(w, 'appointment', staffMade.appointmentId)(tx); });
  });

  it('outbox: the import operator still inserts its own rows', async () => {
    const w = await world();
    await asApi(ctxOf(w.b, operatorActor()), async (tx) => { await outboxRow(w, 'period', randomUUID())(tx); });
  });
});

describe('booking RLS: full transactions commit', () => {
  it('a member self-book inserts appointment, package +1, consume ledger, event and outbox and commits', async () => {
    const w = await world();
    const operationId = await seedOperation(w.b);
    const id = await asApi(ctxOf(w.b, w.member), async (tx) => {
      const apptId = await rawInsert(tx, w.b, sessionAs(w));
      const bumped = await tx`update app.workout_packages set used = used + 1 where id = ${w.packageId} and used < count returning id`;
      expect(bumped).toHaveLength(1);
      await ledgerRow(w, w.member, { entryKind: 'consume', appointmentId: apptId, operationId, packageId: w.packageId })(tx);
      await eventRow(w, w.member, apptId, operationId)(tx);
      await outboxRow(w, 'appointment', apptId)(tx);
      return apptId;
    });
    const [counts] = await owner`
      select (select count(*)::int from app.appointments where id = ${id}) as appts,
             (select used from app.workout_packages where id = ${w.packageId}) as used,
             (select count(*)::int from app.credit_ledger where appointment_id = ${id} and entry_kind = 'consume') as consumes,
             (select count(*)::int from app.appointment_events where appointment_id = ${id}) as events,
             (select count(*)::int from app.outbox_events where aggregate_id = ${id}) as outbox,
             (select created_by_staff_id from app.appointments where id = ${id}) as staff`;
    expect(counts).toMatchObject({ appts: 1, used: 1, consumes: 1, events: 1, outbox: 1, staff: null });
  });

  it('a manager cancel returns the credit: cancelled row, used -1, return ledger, event, outbox, committed', async () => {
    const w = await world();
    const funded = await fundedSession(w, 'trainer');
    const operationId = await seedOperation(w.b);
    const manager = await seedStaffActor(w.b, 'manager', { write: true });
    await asApi(ctxOf(w.b, manager), async (tx) => {
      const cancelled = await tx`
        update app.appointments set status = 'cancelled', cancelled_at = now(), cancel_reason = 'sick',
          cancel_return_credit = true where id = ${funded.appointmentId} returning id`;
      expect(cancelled).toHaveLength(1);
      const dec = await tx`update app.workout_packages set used = used - 1 where id = ${w.packageId} and used > 0 returning id`;
      expect(dec).toHaveLength(1);
      await ledgerRow(w, manager, {
        entryKind: 'return', appointmentId: funded.appointmentId, operationId, packageId: w.packageId, reverses: funded.consumeId,
      })(tx);
      await eventRow(w, manager, funded.appointmentId, operationId, 'cancelled', 2)(tx);
      await outboxRow(w, 'appointment', funded.appointmentId)(tx);
    });
    const [row] = await owner`select used from app.workout_packages where id = ${w.packageId}`;
    expect(row?.['used']).toBe(0);
  });
});

// ---- cases the mutation check showed were not yet pinned (each fails against the named mutant) ----

const at = (hour: number) => `2027-01-03T${String(hour).padStart(2, '0')}:00:00+02:00`;
const mayWrite = (b: Branch, actor: Actor, id: string) =>
  dry(b, actor, async (tx) => (await tx`select app.actor_may_write_appointment(${id}) as ok`)[0]!['ok'] as boolean);

describe('app.actor_may_write_appointment', () => {
  it('answers per role from the stored row, and false without a write grant, in another branch or for any other role', async () => {
    const w = await world();
    const cons = await seedStaffActor(w.b, 'consultant', { write: true });
    const consB = await seedStaffActor(w.b, 'consultant', { write: true });
    const recep = await seedStaffActor(w.b, 'receptionist', { write: true });
    const mgr = await seedStaffActor(w.b, 'manager', { write: true });
    const cs = await consultantSetup(w.b, cons.staffId!);
    const csB = await consultantSetup(w.b, consB.staffId!);
    const { memberId: stranger } = await seedMember(w.b);
    const meeting = (c: { staffId: string; profileId: string; periodId: string; meetingTypeId: string }, memberId: string, startsAt: string) =>
      rawInsert(owner, w.b, {
        memberId, providerStaffId: c.staffId, profileId: c.profileId, typeId: c.meetingTypeId, periodId: c.periodId,
        startsAt, minutes: 30, accountId: mgr.accountId, createdByStaffId: null, role: 'receptionist',
      });
    const session = async (hour: number, over: Partial<RawAppt>) =>
      (await overrideFundedSession(w, at(hour), over)).appointmentId;
    const rows: Record<string, string> = {
      memberBooked: await session(8, {}),
      trainerMade: await session(9, { accountId: w.trainer.accountId, createdByStaffId: w.trainer.staffId!, role: 'trainer' }),
      consMade: await session(11, { accountId: cons.accountId, createdByStaffId: cons.staffId!, role: 'consultant' }),
      consBMade: await session(12, { accountId: consB.accountId, createdByStaffId: consB.staffId!, role: 'consultant' }),
      // member-shaped rows that differ from the member's own booking in exactly one creator column
      otherAccount: await session(13, { accountId: mgr.accountId }),
      staffNamed: await session(14, { createdByStaffId: w.trainer.staffId! }),
      staffRole: await session(15, { role: 'manager' }),
      strangerBooked: await session(7, { memberId: stranger }),
      meetC: await meeting(cs, w.member.memberId, START),
      meetB: await meeting(csB, w.member.memberId, START),
      meetStranger: await meeting(cs, stranger, LATER),
      memberMeeting: await rawInsert(owner, w.b, {
        memberId: w.member.memberId, providerStaffId: csB.staffId, profileId: csB.profileId, typeId: csB.meetingTypeId,
        periodId: csB.periodId, startsAt: LATER, minutes: 30, accountId: w.member.accountId, createdByStaffId: null, role: 'member',
      }),
    };
    const answers = async (b: Branch, actor: Actor) => {
      const got: Record<string, boolean> = {};
      for (const [k, id] of Object.entries(rows)) got[k] = await mayWrite(b, actor, id);
      return got;
    };
    const only = (...yes: string[]) => Object.fromEntries(Object.keys(rows).map((k) => [k, yes.includes(k)]));

    expect(await answers(w.b, w.member), 'member').toEqual(only('memberBooked'));
    expect(await answers(w.b, w.trainer), 'trainer').toEqual(
      only('memberBooked', 'trainerMade', 'consMade', 'consBMade', 'otherAccount', 'staffNamed', 'staffRole'));
    expect(await answers(w.b, cons), 'consultant').toEqual(only('consMade', 'meetC', 'meetStranger'));
    expect(await answers(w.b, recep), 'receptionist').toEqual(only('meetC', 'meetB', 'meetStranger', 'memberMeeting'));
    expect(await answers(w.b, mgr), 'manager').toEqual(only(...Object.keys(rows)));

    // staff without a write grant: nothing, even where the row would otherwise qualify
    const nwTrainer = await seedStaffActor(w.b, 'trainer', { write: false });
    const m3 = await seedMember(w.b);
    await assign(w.b, m3.memberId, nwTrainer.staffId!);
    expect(await mayWrite(w.b, nwTrainer, await meeting(cs, m3.memberId, at(16))), 'trainer without grant').toBe(false);
    const nwCons = await seedStaffActor(w.b, 'consultant', { write: false });
    const nwConsSetup = await consultantSetup(w.b, nwCons.staffId!);
    expect(await mayWrite(w.b, nwCons, await meeting(nwConsSetup, w.member.memberId, START)), 'consultant without grant').toBe(false);
    const nwRecep = await seedStaffActor(w.b, 'receptionist', { write: false });
    expect(await mayWrite(w.b, nwRecep, rows['meetC']!), 'receptionist without grant').toBe(false);
    const nwMgr = await seedStaffActor(w.b, 'manager', { write: false });
    expect(await mayWrite(w.b, nwMgr, rows['memberBooked']!), 'manager without grant').toBe(false);

    // an actor role the helper does not know
    expect(await mayWrite(w.b, operatorActor(), rows['memberBooked']!), 'operator').toBe(false);

    // another branch of the same organization
    const b2 = await seedBranchIn(w.b.orgId);
    const mgr2 = await seedStaffActor(b2, 'manager', { write: true });
    expect(await mayWrite(b2, mgr2, rows['memberBooked']!), 'manager of another branch').toBe(false);
  });
});

describe('app.actor_assigned_trainer edge cases', () => {
  it("ignores other members' assignments, assignments that start later and a revoked session", async () => {
    const w = await world();
    const read = (b: Branch, actor: Actor) =>
      asApi(ctxOf(b, actor), async (tx) => (await tx`select app.actor_assigned_trainer() as t`)[0]!['t'] as string | null);
    const t2 = await seedStaffActor(w.b, 'trainer', { write: true });
    const other = await seedMember(w.b);
    await assign(w.b, other.memberId, t2.staffId!, 30); // newer than the member's own assignment
    expect(await read(w.b, w.member)).toBe(w.trainer.staffId);

    const future = await seedMemberActor(w.b);
    await assign(w.b, future.memberId, w.trainer.staffId!, -86_400);
    expect(await read(w.b, future)).toBeNull();

    const revoked = await seedMemberActor(w.b);
    await assign(w.b, revoked.memberId, w.trainer.staffId!);
    expect(await read(w.b, revoked)).toBe(w.trainer.staffId);
    await owner`update app.session_access set state = 'revoked' where id = ${revoked.sessionId}`;
    expect(await read(w.b, revoked)).toBeNull();
  });
});

describe('booking RLS: appointment insert, creator and grant predicates', () => {
  it('a member cannot name a staff creator, and staff cannot claim the member creator role', async () => {
    const w = await world();
    await expectSqlState(
      dry(w.b, w.member, (tx) => rawInsert(tx, w.b, sessionAs(w, { createdByStaffId: w.trainer.staffId! }))),
      '42501',
    );
    const cons = await seedStaffActor(w.b, 'consultant', { write: true });
    await expectSqlState(
      dry(w.b, cons, (tx) =>
        rawInsert(tx, w.b, sessionAs(w, { accountId: cons.accountId, createdByStaffId: cons.staffId!, role: 'member' }))),
      '42501',
    );
  });

  it('staff without a write grant cannot insert, whatever the role', async () => {
    const w = await world();
    for (const role of ['manager', 'consultant'] as const) {
      const nw = await seedStaffActor(w.b, role, { write: false });
      await expectSqlState(
        dry(w.b, nw, (tx) => rawInsert(tx, w.b, sessionAs(w, { accountId: nw.accountId, createdByStaffId: nw.staffId!, role }))),
        '42501',
      );
    }
  });

  it('a trainer cannot insert a consultant meeting, even as its own provider for a trainee', async () => {
    const w = await world();
    const c = await consultantSetup(w.b, w.trainer.staffId!);
    await expectSqlState(
      dry(w.b, w.trainer, (tx) =>
        rawInsert(tx, w.b, sessionAs(w, {
          typeId: c.meetingTypeId, profileId: c.profileId, periodId: c.periodId, minutes: 30,
          accountId: w.trainer.accountId, createdByStaffId: w.trainer.staffId!, role: 'trainer',
        }))),
      '42501',
    );
  });
});

describe('booking RLS: appointment update, provider and kind predicates', () => {
  const touch = (tx: Tx, id: string) =>
    tx`update app.appointments set color_snapshot = color_snapshot where id = ${id} returning id`;

  it('a consultant updates only meetings it provides, and cannot hand one on or change its kind', async () => {
    const w = await world();
    const cons = await seedStaffActor(w.b, 'consultant', { write: true });
    const cs = await consultantSetup(w.b, cons.staffId!);
    const other = await consultantSetup(w.b);
    const made = { accountId: cons.accountId, createdByStaffId: cons.staffId!, role: 'consultant' };
    const meetingOf = (c: typeof cs, startsAt: string) =>
      rawInsert(owner, w.b, {
        ...sessionAs(w), providerStaffId: c.staffId, profileId: c.profileId, typeId: c.meetingTypeId,
        periodId: c.periodId, minutes: 30, startsAt, ...made,
      });

    // created by this consultant (so it reads it) but provided by another: no update
    const forOther = await meetingOf(other, START);
    expect(await dry(w.b, cons, async (tx) => (await touch(tx, forOther)).length)).toBe(0);

    // a trainer session it booked: it reads it, but it is not a consultant meeting
    const session = (await overrideFundedSession(w, at(9), made)).appointmentId;
    expect(await dry(w.b, cons, async (tx) => (await touch(tx, session)).length)).toBe(0);

    // a trainer session it provides itself (it holds a trainer profile too) and booked: still not a meeting
    const tp = await ensureProfile(w.b, cons.staffId!, 'trainer');
    const tPeriod = await seedPeriod(w.b, tp, '2027-01-03');
    const ownSession = (await overrideFundedSession(w, at(11), {
      ...made, providerStaffId: cons.staffId!, profileId: tp, periodId: tPeriod })).appointmentId;
    expect(await dry(w.b, cons, async (tx) => (await touch(tx, ownSession)).length)).toBe(0);

    // its own meeting: updatable, but not handed to another provider and not turned into a trainer session
    const own = await meetingOf(cs, START);
    expect(await dry(w.b, cons, async (tx) => (await touch(tx, own)).length)).toBe(1);
    await expectSqlState(
      dry(w.b, cons, async (tx) => { await tx`update app.appointments set provider_staff_id = ${other.staffId} where id = ${own}`; }),
      '42501',
    );
    await expectSqlState(
      dry(w.b, cons, async (tx) => { await tx`update app.appointments set kind = 'trainer_session' where id = ${own}`; }),
      '42501',
    );
  });

  it('a trainer cannot turn its own session into a consultant meeting (policy, not the guard)', async () => {
    const w = await world();
    await expectSqlState(
      dry(w.b, w.trainer, async (tx) => {
        const id = await rawInsert(tx, w.b, sessionAs(w, {
          accountId: w.trainer.accountId, createdByStaffId: w.trainer.staffId!, role: 'trainer' }));
        await tx`update app.appointments set kind = 'consultant_meeting' where id = ${id}`;
      }),
      '42501',
    );
  });

  it('a trainer cannot hand a session to a trainer of another branch, and a disabled own profile does not block its own update', async () => {
    const w = await world();
    const { appointmentId } = await fundedSession(w, 'trainer');
    const b2 = await seedBranchIn(w.b.orgId);
    const foreign = await seedProvider(b2, 'trainer');
    await expectSqlState(
      dry(w.b, w.trainer, async (tx) => {
        await tx`update app.appointments set provider_staff_id = ${foreign.staffId} where id = ${appointmentId}`;
      }),
      '42501',
    );
    // its own profile being disabled does not stop it updating its own session
    await owner`update app.provider_profiles set enabled = false where id = ${w.profileId}`;
    const rows = await dry(w.b, w.trainer, (tx) => touch(tx, appointmentId));
    expect(rows).toHaveLength(1);
  });
});

describe('booking RLS: workout_packages, remaining predicates', () => {
  it('a trainer and a member change nothing but used, by the allowed step only', async () => {
    const w = await world();
    await fundedSession(w, 'trainer');
    const pkg = (tx: Tx, set: string) => tx.unsafe(`update app.workout_packages set ${set} where id = '${w.packageId}'`);
    const trainerCases = ['used = used - 1, count = count + 1', "used = used - 1, expires_on = '2030-01-01'", 'used = used'];
    for (const set of trainerCases) {
      await expectRule(dry(w.b, w.trainer, async (tx) => { await pkg(tx, set); }), 'FORBIDDEN');
    }
    const memberCases = ['used = used + 1, count = count + 1', "used = used + 1, expires_on = '2030-01-01'"];
    for (const set of memberCases) {
      await expectRule(dry(w.b, w.member, async (tx) => { await pkg(tx, set); }), 'FORBIDDEN');
    }
  });

  it('a reassigned ex-trainer keeps its read but matches no package row to update (D133, D171)', async () => {
    const w = await world();
    await fundedSession(w, 'trainer');
    await reassign(w.b, w.member.memberId);
    const rows = await dry(w.b, w.trainer, (tx) =>
      tx`update app.workout_packages set used = used - 1 where id = ${w.packageId} returning id`);
    expect(rows).toHaveLength(0);
  });

  it('manager and consultant without a write grant match no package row', async () => {
    const w = await world();
    for (const role of ['manager', 'consultant'] as const) {
      const nw = await seedStaffActor(w.b, role, { write: false });
      const rows = await dry(w.b, nw, (tx) =>
        tx`update app.workout_packages set used = used where id = ${w.packageId} returning id`);
      expect(rows).toHaveLength(0);
    }
  });
});

describe('booking RLS: credit_ledger, remaining predicates', () => {
  const openingRow = (w: World, actor: Actor, operationId: string) => (tx: Tx) => tx`
    insert into app.credit_ledger
      (organization_id, branch_id, member_id, package_id, entry_kind, delta, reason,
       actor_user_id, actor_staff_id, actor_role, operation_id)
    values (${w.b.orgId}, ${w.b.branchId}, ${w.member.memberId}, ${w.packageId}, 'opening', 1, 'test',
            ${actor.accountId}, ${actor.staffId!}, ${actor.role}, ${operationId})`;

  it('opening entries: a consultant or manager with a write grant passes the policy (the unique index stops this duplicate); receptionists, trainers, ungranted staff and members do not', async () => {
    const w = await world();
    const operationId = await seedOperation(w.b);
    for (const role of ['consultant', 'manager'] as const) {
      const ok = await seedStaffActor(w.b, role, { write: true });
      await expectSqlState(
        dry(w.b, ok, openingRow(w, ok, operationId)), '23505', 'credit_ledger_one_opening_per_package_key');
    }
    const receptionist = await seedStaffActor(w.b, 'receptionist', { write: true });
    await expectSqlState(dry(w.b, receptionist, openingRow(w, receptionist, operationId)), '42501');
    await expectSqlState(dry(w.b, w.trainer, openingRow(w, w.trainer, operationId)), '42501');
    const nw = await seedStaffActor(w.b, 'consultant', { write: false });
    await expectSqlState(dry(w.b, nw, openingRow(w, nw, operationId)), '42501');
  });

  it('a member and a trainer cannot book a ledger row for a different member than the appointment is for', async () => {
    const w = await world();
    const { memberId: stranger } = await seedMember(w.b);
    const operationId = await seedOperation(w.b);
    const consumeFor = (tx: Tx, actor: Actor, appointmentId: string) => tx`
      insert into app.credit_ledger
        (organization_id, branch_id, member_id, package_id, appointment_id, entry_kind, delta, reason,
         actor_user_id, actor_staff_id, actor_role, operation_id)
      values (${w.b.orgId}, ${w.b.branchId}, ${stranger}, ${w.packageId}, ${appointmentId}, 'consume', -1, 'test',
              ${actor.accountId}, ${actor.role === 'member' ? null : actor.staffId!}, ${actor.role}, ${operationId})`;
    await expectSqlState(
      dry(w.b, w.member, async (tx) => { await consumeFor(tx, w.member, await rawInsert(tx, w.b, sessionAs(w))); }),
      '42501',
    );
    await expectSqlState(
      dry(w.b, w.trainer, async (tx) => {
        const id = await rawInsert(tx, w.b, sessionAs(w, {
          accountId: w.trainer.accountId, createdByStaffId: w.trainer.staffId!, role: 'trainer' }));
        await consumeFor(tx, w.trainer, id);
      }),
      '42501',
    );
  });
});

// ---- security hardening: returns tied to a cancellation, pinned actor attribution, narrow outbox ----

/**
 * Commits a transaction that (optionally) cancels the session, takes the credit back and writes a return. The writer is
 * a manager: since plan 32 only credits.cancel_no_charge writes a return for a workout.
 */
async function trainerReturn(
  w: World,
  funded: { appointmentId: string; consumeId: string },
  p: { cancel?: { returnCredit: boolean }; reverses?: string },
): Promise<void> {
  const operationId = await seedOperation(w.b);
  const manager = await seedStaffActor(w.b, 'manager', { write: true });
  await asApi(ctxOf(w.b, manager), async (tx) => {
    if (p.cancel) {
      await tx`
        update app.appointments set status = 'cancelled', cancelled_at = now(), cancel_reason = 'sick',
          cancel_return_credit = ${p.cancel.returnCredit} where id = ${funded.appointmentId}`;
    }
    await tx`update app.workout_packages set used = used - 1 where id = ${w.packageId} and used > 0`;
    await ledgerRow(w, manager, {
      entryKind: 'return', appointmentId: funded.appointmentId, operationId,
      packageId: w.packageId, reverses: p.reverses ?? funded.consumeId,
    })(tx);
  });
}

describe('booking RLS: credit returns are bound to a cancellation', () => {
  it('a return against a confirmed appointment is refused at commit', async () => {
    const w = await world();
    const funded = await fundedSession(w, 'trainer');
    await expectRule(trainerReturn(w, funded, {}), 'LEDGER_MISMATCH');
  });

  it('a return is refused when the cancellation did not give the credit back', async () => {
    const w = await world();
    const funded = await fundedSession(w, 'trainer');
    await expectRule(trainerReturn(w, funded, { cancel: { returnCredit: false } }), 'LEDGER_MISMATCH');
  });

  it('a second return for the same appointment is refused, the first one stays committed', async () => {
    const w = await world();
    const funded = await fundedSession(w, 'trainer');
    const second = await fundedSession(w, 'trainer', LATER);
    await trainerReturn(w, funded, { cancel: { returnCredit: true } });
    // reverses a different debit; the reversal mirror check (own appointment, own consume) already refuses it
    await expectRule(trainerReturn(w, funded, { reverses: second.consumeId }), 'LEDGER_MISMATCH');
    const [row] = await owner`
      select count(*)::int as n from app.credit_ledger where appointment_id = ${funded.appointmentId} and entry_kind = 'return'`;
    expect(row?.['n']).toBe(1);
  });

  /** Commits a provider-trainer transaction that (optionally) cancels an override-funded session and writes override_return rows. */
  async function trainerOverrideReturn(
    w: World,
    over: { appointmentId: string; overrideId: string },
    p: { cancel?: boolean; times?: number },
  ): Promise<void> {
    const [debit] = await owner`
      select id from app.credit_ledger where override_id = ${over.overrideId} and entry_kind = 'override_consume'`;
    const operationId = await seedOperation(w.b);
    await asApi(ctxOf(w.b, w.trainer), async (tx) => {
      if (p.cancel) {
        await tx`
          update app.appointments set status = 'cancelled', cancelled_at = now(), cancel_reason = 'sick',
            cancel_return_credit = true where id = ${over.appointmentId}`;
      }
      for (let i = 0; i < (p.times ?? 1); i += 1) {
        await ledgerRow(w, w.trainer, {
          entryKind: 'override_return', appointmentId: over.appointmentId, operationId,
          overrideId: over.overrideId, reverses: debit?.['id'] as string,
        })(tx);
      }
    });
  }

  it('an override_return against a confirmed appointment is refused at commit (C8)', async () => {
    const w = await world();
    const over = await overrideFundedSession(w);
    await expectRule(trainerOverrideReturn(w, over, {}), 'LEDGER_MISMATCH');
    const [row] = await owner`select count(*)::int as n from app.credit_ledger where appointment_id = ${over.appointmentId} and entry_kind = 'override_return'`;
    expect(row?.['n']).toBe(0);
  });

  it('the legitimate override cancel commits: cancelled with the credit given back, one override_return (C8)', async () => {
    const w = await world();
    const over = await overrideFundedSession(w);
    await trainerOverrideReturn(w, over, { cancel: true });
    const [row] = await owner`select count(*)::int as n from app.credit_ledger where appointment_id = ${over.appointmentId} and entry_kind = 'override_return'`;
    expect(row?.['n']).toBe(1);
  });

  it('a second override_return for the same appointment is refused (C8)', async () => {
    const w = await world();
    const over = await overrideFundedSession(w);
    await expectSqlState(Promise.resolve(trainerOverrideReturn(w, over, { cancel: true, times: 2 })), '23505');
    const [row] = await owner`select count(*)::int as n from app.credit_ledger where appointment_id = ${over.appointmentId} and entry_kind = 'override_return'`;
    expect(row?.['n']).toBe(0);
  });

  it('a trainee trainer who is not the provider cannot write a return, but still writes a consume', async () => {
    const w = await world();
    const other = await otherTrainer(w);
    const operationId = await seedOperation(w.b);
    // a session handed off to another trainer: this trainer still trains the member but is not the provider
    const handedOff = await owner.begin(async (tx) => {
      const id = await rawInsert(tx, w.b, sessionAs(w, {
        providerStaffId: other.staffId, profileId: other.profileId, periodId: other.periodId,
        accountId: w.trainer.accountId, createdByStaffId: w.trainer.staffId!, role: 'trainer' }));
      await tx`update app.workout_packages set used = used + 1 where id = ${w.packageId}`;
      const [l] = await tx`
        insert into app.credit_ledger
          (organization_id, branch_id, member_id, package_id, appointment_id, entry_kind, delta, reason,
           actor_staff_id, actor_role, operation_id)
        values (${w.b.orgId}, ${w.b.branchId}, ${w.member.memberId}, ${w.packageId}, ${id}, 'consume', -1, 'booking',
                ${w.trainer.staffId!}, 'trainer', ${operationId})
        returning id`;
      return { appointmentId: id, consumeId: l!['id'] as string };
    });
    await expectSqlState(
      dry(w.b, w.trainer, ledgerRow(w, w.trainer, {
        entryKind: 'return', appointmentId: handedOff.appointmentId, operationId, packageId: w.packageId,
        reverses: handedOff.consumeId,
      })),
      '42501',
    );
    await dry(w.b, w.trainer, async (tx) => {
      const mine = await rawInsert(tx, w.b, sessionAs(w, {
        startsAt: LATER, accountId: w.trainer.accountId, createdByStaffId: w.trainer.staffId!, role: 'trainer' }));
      await ledgerRow(w, w.trainer, { entryKind: 'consume', appointmentId: mine, operationId, packageId: w.packageId })(tx);
    });
  });
});

describe('booking RLS: actor attribution is pinned to the verified context', () => {
  type Forge = { actor_user_id?: string; actor_staff_id?: string | null; actor_operator_id?: string | null; actor_role?: string };
  const asTrainer = (w: World, over: Forge) => ({
    actor_user_id: w.trainer.accountId,
    actor_staff_id: w.trainer.staffId! as string | null,
    actor_operator_id: null as string | null,
    actor_role: 'trainer',
    ...over,
  });

  it('appointment_events: a forged role, user, staff or operator id is refused', async () => {
    const w = await world();
    const funded = await fundedSession(w, 'trainer');
    const operationId = await seedOperation(w.b);
    const stranger = await seedStaffActor(w.b, 'trainer', { write: true });
    const event = (over: Forge) => (tx: Tx) => {
      const r = asTrainer(w, over);
      return tx`
        insert into app.appointment_events
          (organization_id, branch_id, appointment_id, appointment_version, event_kind, after_redacted,
           actor_user_id, actor_staff_id, actor_operator_id, actor_role, operation_id)
        values (${w.b.orgId}, ${w.b.branchId}, ${funded.appointmentId}, 2, 'moved', '{}'::jsonb,
                ${r.actor_user_id}, ${r.actor_staff_id}, ${r.actor_operator_id}, ${r.actor_role}, ${operationId})`;
    };
    await dry(w.b, w.trainer, async (tx) => { await event({})(tx); });
    for (const over of [
      { actor_role: 'manager' },
      { actor_user_id: stranger.accountId },
      { actor_staff_id: stranger.staffId! },
      { actor_staff_id: null },
      { actor_operator_id: randomUUID() },
    ] satisfies Forge[]) {
      await expectRule(dry(w.b, w.trainer, event(over)), 'FORBIDDEN');
    }
  });

  it('credit_ledger: a forged role, user, staff or operator id is refused', async () => {
    const w = await world();
    const operationId = await seedOperation(w.b);
    const stranger = await seedStaffActor(w.b, 'trainer', { write: true });
    const consume = (over: Forge) =>
      dry(w.b, w.trainer, async (tx) => {
        const id = await rawInsert(tx, w.b, sessionAs(w, {
          accountId: w.trainer.accountId, createdByStaffId: w.trainer.staffId!, role: 'trainer' }));
        const r = asTrainer(w, over);
        await tx`
          insert into app.credit_ledger
            (organization_id, branch_id, member_id, package_id, appointment_id, entry_kind, delta, reason,
             actor_user_id, actor_staff_id, actor_operator_id, actor_role, operation_id)
          values (${w.b.orgId}, ${w.b.branchId}, ${w.member.memberId}, ${w.packageId}, ${id}, 'consume', -1, 'test',
                  ${r.actor_user_id}, ${r.actor_staff_id}, ${r.actor_operator_id}, ${r.actor_role}, ${operationId})`;
      });
    await consume({});
    for (const over of [
      { actor_role: 'manager' },
      { actor_user_id: stranger.accountId },
      { actor_staff_id: stranger.staffId! },
      { actor_operator_id: randomUUID() },
    ] satisfies Forge[]) {
      await expectRule(consume(over), 'FORBIDDEN');
    }
  });

  it('appointments: a forged creator account, role or staff id is refused', async () => {
    const w = await world();
    const stranger = await seedStaffActor(w.b, 'trainer', { write: true });
    // the member policy lets any account id through, so only the pin catches it
    await expectRule(
      dry(w.b, w.member, (tx) => rawInsert(tx, w.b, sessionAs(w, { accountId: stranger.accountId }))),
      'FORBIDDEN',
    );
    const trainerInsert = (over: Partial<RawAppt>) =>
      dry(w.b, w.trainer, (tx) => rawInsert(tx, w.b, sessionAs(w, {
        accountId: w.trainer.accountId, createdByStaffId: w.trainer.staffId!, role: 'trainer', ...over })));
    await trainerInsert({});
    await expectRule(trainerInsert({ createdByStaffId: stranger.staffId! }), 'FORBIDDEN');
    await expectRule(trainerInsert({ createdByStaffId: null }), 'FORBIDDEN');
    await expectRule(trainerInsert({ accountId: stranger.accountId }), 'FORBIDDEN');
    // the manager policy admits any non-member creator role, so only the pin catches a forged one
    const m = await seedStaffActor(w.b, 'manager', { write: true });
    await expectRule(
      dry(w.b, m, (tx) => rawInsert(tx, w.b, sessionAs(w, { accountId: m.accountId, createdByStaffId: m.staffId!, role: 'trainer' }))),
      'FORBIDDEN',
    );
  });
});

describe('booking RLS: outbox_events insert is narrow', () => {
  it('a member may only queue appointment.created', async () => {
    const w = await world();
    const mine = await fundedSession(w, 'member');
    await expectSqlState(
      dry(w.b, w.member, outboxRow(w, 'appointment', mine.appointmentId, { eventKind: 'appointment.cancelled' })),
      '42501',
    );
    await dry(w.b, w.member, async (tx) => { await outboxRow(w, 'appointment', mine.appointmentId)(tx); });
  });

  it('API rows cannot pre-set worker lease or result columns', async () => {
    const w = await world();
    const funded = await fundedSession(w, 'trainer');
    const preset = (column: string, value: string) => (tx: Tx) => tx.unsafe(
      `insert into app.outbox_events
         (organization_id, branch_id, aggregate_kind, aggregate_id, aggregate_version, event_kind, payload_version,
          payload, dedup_key, occurred_at, available_at, state, attempts, ${column})
       values ($1, $2, 'appointment', $3, 1, 'appointment.created', 1, '{}'::jsonb, $4, now(), now(), 'pending', 0, ${value})`,
      [w.b.orgId, w.b.branchId, funded.appointmentId, 'dedup-' + randomUUID()],
    );
    for (const [column, value] of [
      ['lease_owner', 'gen_random_uuid()'],
      ['lease_until', "now() + interval '1 day'"],
      ['processed_at', 'now()'],
      ['last_error_code', "'FORGED'"],
    ] as const) {
      await expectSqlState(dry(w.b, w.trainer, preset(column, value)), '42501');
    }
  });

  it('only pending rows with no attempts and a known appointment event kind pass', async () => {
    const w = await world();
    const funded = await fundedSession(w, 'trainer');
    for (const state of ['leased', 'processed', 'failed']) {
      await expectSqlState(dry(w.b, w.trainer, outboxRow(w, 'appointment', funded.appointmentId, { state })), '42501');
    }
    await expectSqlState(dry(w.b, w.trainer, outboxRow(w, 'appointment', funded.appointmentId, { attempts: 1 })), '42501');
    await expectSqlState(
      dry(w.b, w.trainer, outboxRow(w, 'appointment', funded.appointmentId, { eventKind: 'appointment.deleted' })),
      '42501',
    );
    for (const eventKind of ['appointment.created', 'appointment.moved', 'appointment.cancelled', 'appointment.duration_changed']) {
      await dry(w.b, w.trainer, async (tx) => { await outboxRow(w, 'appointment', funded.appointmentId, { eventKind })(tx); });
    }
  });
});
