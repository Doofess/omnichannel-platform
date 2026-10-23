import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { asApi, asApiRaw, expectRule, expectSqlState, owner, withWorker } from './support/db.js';
import {
  seedBranch,
  seedBranchIn,
  seedMemberActor,
  seedPeriod,
  seedProvider,
  seedProviderProfile,
  seedStaffActor,
  type Actor,
  type Branch,
  randomPhone,
} from './support/fixtures.js';

// Plan 7, Task 2 (D114, D185, D186): provider availability edits. app.lock_availability_edit is the one door a
// template or period edit goes through (authority, edit window, lock order); the table policies admit only the
// provider and the manager; trainer_settings belongs to the own trainer; contact preferences are written through
// app.save_contact_preferences. Every assertion runs as app_api through asApi; the owner only seeds fixtures.

// 2027-01-03 is a Sunday; the lock instants of 2027 are in the future, those of 2026-01-04 long gone.
const FUTURE_A = '2027-01-03';
const FUTURE_B = '2027-01-10';
const OVERDUE = '2026-01-04';

type Staff = Actor & { staffId: string };
/** A privilege refusal (not a row-level-security one): SQLSTATE 42501 with "permission denied". */
async function expectDenied(p: Promise<unknown>, what: string): Promise<void> {
  await expect(p, what).rejects.toMatchObject({ code: '42501', message: expect.stringContaining('permission denied') });
}

const ctxOf = (b: Branch, actor: Actor) => ({ orgId: b.orgId, branchId: b.branchId, actor });
const idsOf = (rows: readonly Record<string, unknown>[]): string[] => rows.map((r) => r['period_id'] as string).sort();

/** A provider profile for an existing staff member who already has the matching role grant. */
async function profileFor(
  b: Branch,
  staffId: string,
  kind: 'trainer' | 'consultant',
  enabled = true,
): Promise<string> {
  const id = randomUUID();
  await owner`
    insert into app.provider_profiles
      (id, organization_id, branch_id, staff_id, provider_kind, enabled, whatsapp_opt_in)
    values (${id}, ${b.orgId}, ${b.branchId}, ${staffId}, ${kind}, ${enabled}, false)`;
  return id;
}

/** A staff actor (write grant) that is also a provider of its role. */
async function providerActor(b: Branch, kind: 'trainer' | 'consultant'): Promise<{ actor: Staff; profileId: string }> {
  const actor = (await seedStaffActor(b, kind, { write: true })) as Staff;
  return { actor, profileId: await profileFor(b, actor.staffId, kind) };
}

/** A draft period whose lock instant has passed, in the given override mode (an UPDATE to it is refused by the guard). */
async function seedOverdueDraft(b: Branch, profileId: string, startsOn: string, mode: 'inherit' | 'replace') {
  const id = randomUUID();
  await owner`
    insert into app.availability_periods
      (id, organization_id, branch_id, provider_profile_id, period_kind, starts_on, ends_on, locks_at,
       lock_reminder_at, override_mode)
    values (${id}, ${b.orgId}, ${b.branchId}, ${profileId}, 'weekly', ${startsOn}::date, ${startsOn}::date + 7,
            ((${startsOn}::date - 2) + time '12:00') AT TIME ZONE 'Asia/Jerusalem',
            ((${startsOn}::date - 4) + time '18:00') AT TIME ZONE 'Asia/Jerusalem', ${mode})`;
  return id;
}

async function seedTemplate(b: Branch, profileId: string, kind: 'weekly' | 'weekly_ahead'): Promise<string> {
  const id = randomUUID();
  await owner`
    insert into app.availability_templates (id, organization_id, branch_id, provider_profile_id, period_kind)
    values (${id}, ${b.orgId}, ${b.branchId}, ${profileId}, ${kind})`;
  return id;
}

type World = Awaited<ReturnType<typeof buildWorld>>;
let w: World;

async function buildWorld() {
  const b = await seedBranch();
  const trainer = await providerActor(b, 'trainer');
  const otherTrainer = await providerActor(b, 'trainer');
  const consultant = await providerActor(b, 'consultant');
  const receptionist = (await seedStaffActor(b, 'receptionist', { write: true })) as Staff;
  const manager = (await seedStaffActor(b, 'manager', { write: true })) as Staff;
  const readOnlyManager = (await seedStaffActor(b, 'manager', { write: false })) as Staff;
  const unassuredManager = (await seedStaffActor(b, 'manager', { write: true, staffPhone: randomPhone() })) as Staff;
  // a trainer who is also a consultant (two profiles, one staff member)
  const dual = (await seedStaffActor(b, 'trainer', { write: true })) as Staff;
  const dualTrainerProfile = await profileFor(b, dual.staffId, 'trainer');
  const dualConsultantProfile = await seedProviderProfile(b, dual.staffId, 'consultant');
  return {
    b,
    trainer,
    otherTrainer,
    consultant,
    receptionist,
    manager,
    readOnlyManager,
    unassuredManager,
    dual,
    dualTrainerProfile,
    dualConsultantProfile,
  };
}

beforeAll(async () => {
  w = await buildWorld();
}, 60_000);

const lockEdit = (actor: Actor, profileId: string, periodId: string | null = null, b: Branch = w.b) =>
  asApi(ctxOf(b, actor), (tx) => tx`select * from app.lock_availability_edit(${profileId}::uuid, ${periodId}::uuid)`);

describe('app.lock_availability_edit: who may call it', () => {
  it('own_trainer_may_lock_own_profile', async () => {
    const { actor, profileId } = await providerActor(w.b, 'trainer');
    const a = await seedPeriod(w.b, profileId, FUTURE_A);
    const c = await seedPeriod(w.b, profileId, FUTURE_B);
    const published = await seedPeriod(w.b, profileId, '2027-01-17', { state: 'published_locked' });

    const all = await lockEdit(actor, profileId);
    expect(idsOf(all)).toEqual([a, c].sort()); // draft rows only, published ones stay out
    expect(all.map((r) => r['override_mode'])).toEqual(['inherit', 'inherit']);

    const one = await lockEdit(actor, profileId, c);
    expect(idsOf(one)).toEqual([c]);
    expect(one[0]).toMatchObject({ override_mode: 'inherit', version: '1' });
    await expectRule(lockEdit(actor, profileId, published), 'PERIOD_LOCKED');
  });

  it('other_trainer_and_receptionist_are_forbidden', async () => {
    const { actor, profileId } = await providerActor(w.b, 'trainer');
    await seedPeriod(w.b, profileId, FUTURE_A);
    await expectRule(lockEdit(w.otherTrainer.actor, profileId), 'FORBIDDEN');
    await expectRule(lockEdit(w.receptionist, profileId), 'FORBIDDEN');
    await expectRule(lockEdit(w.consultant.actor, profileId), 'FORBIDDEN');
    // a receptionist reads consultant availability but never writes it
    await expectRule(lockEdit(w.receptionist, w.consultant.profileId), 'FORBIDDEN');
    await expect(lockEdit(actor, profileId)).resolves.toHaveLength(1);
  });

  it('manager_may_lock_any_profile_in_branch', async () => {
    const t = await providerActor(w.b, 'trainer');
    const c = await providerActor(w.b, 'consultant');
    const pt = await seedPeriod(w.b, t.profileId, FUTURE_A);
    const pc = await seedPeriod(w.b, c.profileId, '2027-02-07');
    expect(idsOf(await lockEdit(w.manager, t.profileId, pt))).toEqual([pt]);
    expect(idsOf(await lockEdit(w.manager, c.profileId, pc))).toEqual([pc]);
    // the manager needs a live write grant and a stepped-up session
    await expectRule(lockEdit(w.readOnlyManager, t.profileId, pt), 'FORBIDDEN');
    await expectRule(lockEdit(w.unassuredManager, t.profileId, pt), 'FORBIDDEN');
  });

  it('acting_role_must_match_profile_kind_in_sql', async () => {
    await seedPeriod(w.b, w.dualTrainerProfile, FUTURE_A);
    await seedPeriod(w.b, w.dualConsultantProfile, '2027-02-07');
    const asTrainer: Actor = { ...w.dual, role: 'trainer' };
    const asConsultant: Actor = { ...w.dual, role: 'consultant' };
    await expectRule(lockEdit(asTrainer, w.dualConsultantProfile), 'FORBIDDEN');
    await expectRule(lockEdit(asConsultant, w.dualTrainerProfile), 'FORBIDDEN');
    await expect(lockEdit(asTrainer, w.dualTrainerProfile)).resolves.toHaveLength(1);
    await expect(lockEdit(asConsultant, w.dualConsultantProfile)).resolves.toHaveLength(1);
  });

  it('profile_outside_the_context_branch_is_not_found', async () => {
    const other = await seedBranchIn(w.b.orgId);
    const foreign = await seedProvider(other, 'trainer');
    await expectRule(lockEdit(w.manager, foreign.profileId), 'NOT_FOUND');
    await expectRule(lockEdit(w.manager, randomUUID()), 'NOT_FOUND');
  });

  it('a_period_of_another_profile_is_not_found', async () => {
    const mine = await providerActor(w.b, 'trainer');
    const theirs = await seedPeriod(w.b, w.otherTrainer.profileId, '2027-03-07');
    await expectRule(lockEdit(mine.actor, mine.profileId, theirs), 'NOT_FOUND');
    await expectRule(lockEdit(mine.actor, mine.profileId, randomUUID()), 'NOT_FOUND');
  });

  it('a_dead_session_is_unauthenticated', async () => {
    await expectRule(
      asApiRaw((tx) => tx`select * from app.lock_availability_edit(${w.trainer.profileId}::uuid, null)`),
      'UNAUTHENTICATED',
    );
    const revoked = { ...w.trainer.actor, sessionId: randomUUID() };
    await expectRule(lockEdit(revoked, w.trainer.profileId), 'UNAUTHENTICATED');
  });

  it('disabled_profile_is_unavailable', async () => {
    const { actor, profileId } = await providerActor(w.b, 'trainer');
    await seedPeriod(w.b, profileId, FUTURE_A);
    await owner`update app.provider_profiles set enabled = false where id = ${profileId}`;
    await expectRule(lockEdit(actor, profileId), 'PROVIDER_UNAVAILABLE');
    await expectRule(lockEdit(w.manager, profileId), 'PROVIDER_UNAVAILABLE');
    // authority is decided first: a stranger learns nothing about the profile's state
    await expectRule(lockEdit(w.otherTrainer.actor, profileId), 'FORBIDDEN');
  });

  it('is_callable_by_app_api_only', async () => {
    for (const fn of [
      'app.lock_availability_edit(uuid, uuid)',
      'app.save_contact_preferences(uuid, bigint, boolean, text)',
      'app.actor_owns_profile(uuid)',
    ]) {
      const [g] = await owner`
        select has_function_privilege('app_api', ${fn}, 'execute') as api,
               has_function_privilege('anon', ${fn}, 'execute') as anon,
               has_function_privilege('authenticated', ${fn}, 'execute') as auth`;
      expect(g).toEqual({ api: true, anon: false, auth: false });
    }
  });
});

describe('app.lock_availability_edit: the edit window', () => {
  it('published_period_is_locked', async () => {
    const { actor, profileId } = await providerActor(w.b, 'trainer');
    const published = await seedPeriod(w.b, profileId, FUTURE_A, { state: 'published_locked' });
    await expectRule(lockEdit(actor, profileId, published), 'PERIOD_LOCKED');
    await expectRule(lockEdit(w.manager, profileId, published), 'PERIOD_LOCKED'); // nobody edits it (D185)
    // a template edit does not look at published weeks
    await expect(lockEdit(actor, profileId)).resolves.toHaveLength(0);
  });

  it('edit_is_refused_once_the_db_clock_passes_locks_at', async () => {
    const { actor, profileId } = await providerActor(w.b, 'trainer');
    const overdue = await seedOverdueDraft(w.b, profileId, OVERDUE, 'inherit');
    const [row] = await owner`
      select state, locks_at < clock_timestamp() as passed from app.availability_periods where id = ${overdue}`;
    expect(row).toEqual({ state: 'draft', passed: true }); // the fixture is a draft the worker has not published yet
    await expectRule(lockEdit(actor, profileId, overdue), 'PERIOD_LOCKED');
    await expectRule(lockEdit(w.manager, profileId, overdue), 'PERIOD_LOCKED');
    // the same refusal for a week that is overdue but replaces the default
    const replacing = await seedOverdueDraft(w.b, profileId, '2026-01-11', 'replace');
    await expectRule(lockEdit(actor, profileId, replacing), 'PERIOD_LOCKED');
  });

  it('template_edit_refused_while_an_inherit_week_awaits_publication', async () => {
    const { actor, profileId } = await providerActor(w.b, 'trainer');
    const future = await seedPeriod(w.b, profileId, FUTURE_A);
    await seedOverdueDraft(w.b, profileId, OVERDUE, 'inherit');
    await expectRule(lockEdit(actor, profileId), 'PERIOD_LOCKED');
    await expectRule(lockEdit(w.manager, profileId), 'PERIOD_LOCKED');

    // a week that replaces the default does not depend on the template, so it does not hold the edit back
    const free = await providerActor(w.b, 'trainer');
    const futureFree = await seedPeriod(w.b, free.profileId, FUTURE_A);
    await seedOverdueDraft(w.b, free.profileId, OVERDUE, 'replace');
    const rows = await lockEdit(free.actor, free.profileId);
    expect(idsOf(rows)).toEqual([futureFree]); // overdue weeks are not returned
    expect(future).not.toEqual(futureFree);
  });

  it('template_edit_locks_the_draft_periods_and_the_template', async () => {
    const { actor, profileId } = await providerActor(w.b, 'trainer');
    const p1 = await seedPeriod(w.b, profileId, FUTURE_A);
    const p2 = await seedPeriod(w.b, profileId, FUTURE_B);
    const template = await seedTemplate(w.b, profileId, 'weekly');
    await asApi(ctxOf(w.b, actor), async (tx) => {
      await tx`select * from app.lock_availability_edit(${profileId}::uuid, null)`;
      // every draft period and the template are held by this transaction; a second connection cannot take them
      const held = async (table: string, id: string): Promise<boolean> => {
        try {
          await owner.begin(async (other) => {
            await other.unsafe(`select 1 from app.${table} where id = $1 for update nowait`, [id]);
          });
          return false;
        } catch (err) {
          expect(err).toMatchObject({ code: '55P03' });
          return true;
        }
      };
      expect(await held('availability_periods', p1)).toBe(true);
      expect(await held('availability_periods', p2)).toBe(true);
      expect(await held('availability_templates', template)).toBe(true);
    });
  });
});

describe('lock order against bookings', () => {
  it('edit_lock_blocks_a_booking_scope_lock_on_the_same_period', async () => {
    const b = await seedBranch();
    const t = await providerActor(b, 'trainer');
    const period = await seedPeriod(b, t.profileId, FUTURE_A);
    const manager = (await seedStaffActor(b, 'manager', { write: true })) as Staff;
    const member = await seedMemberActor(b);

    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let heldResolve!: () => void;
    let heldReject!: (e: unknown) => void;
    const held = new Promise<void>((resolve, reject) => {
      heldResolve = resolve;
      heldReject = reject;
    });
    // transaction A: takes the edit lock and keeps the transaction open until `release`
    const a = asApi(ctxOf(b, t.actor), async (tx) => {
      await tx`select * from app.lock_availability_edit(${t.profileId}::uuid, ${period}::uuid)`;
      heldResolve();
      await released;
    });
    a.catch(heldReject);

    const book = (timeoutMs: number | null) =>
      asApi(ctxOf(b, manager), async (tx) => {
        if (timeoutMs !== null) await tx.unsafe(`set local lock_timeout = '${timeoutMs}ms'`);
        await tx`select app.lock_booking_scope(${member.memberId}::uuid, ${t.actor.staffId}::uuid, ${period}::uuid)`;
      });

    try {
      await held;
      // transaction B: the booking waits for the period (FOR SHARE vs FOR UPDATE) and gives up after 200 ms
      await expectSqlState(book(200), '55P03');
    } finally {
      release();
      await a;
    }
    // once A has ended the same booking lock succeeds, so the failure above was the edit lock and nothing else
    await expect(book(200)).resolves.toBeUndefined();
  });
});

describe('lock order against the period materializer', () => {
  /** Runs `during` while a transaction holds app.lock_availability_edit(profile, period); always ends that transaction. */
  async function whileEditing(
    b: Branch,
    actor: Actor,
    profileId: string,
    periodId: string | null,
    during: () => Promise<void>,
  ): Promise<void> {
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let heldResolve!: () => void;
    let heldReject!: (e: unknown) => void;
    const held = new Promise<void>((resolve, reject) => {
      heldResolve = resolve;
      heldReject = reject;
    });
    const a = asApi(ctxOf(b, actor), async (tx) => {
      await tx`select * from app.lock_availability_edit(${profileId}::uuid, ${periodId}::uuid)`;
      heldResolve();
      await released;
    });
    a.catch(heldReject);
    try {
      await held;
      await during();
    } finally {
      release();
      await a;
    }
  }

  const materializerLock = (profileId: string) =>
    withWorker(async (tx) => {
      await tx.unsafe(`set local lock_timeout = '200ms'`);
      await tx`select pg_advisory_xact_lock(app.availability_edit_lock_key(${profileId}::uuid))`;
    });

  it('materializer_insert_waits_for_an_inflight_edit', async () => {
    const b = await seedBranch();
    const t = await providerActor(b, 'trainer');
    const period = await seedPeriod(b, t.profileId, FUTURE_A);
    await whileEditing(b, t.actor, t.profileId, period, async () => {
      // the worker's exclusive per-profile lock cannot be taken while the edit holds the shared one
      await expectSqlState(materializerLock(t.profileId), '55P03');
      // another profile is not held back
      const other = await providerActor(b, 'trainer');
      await expect(materializerLock(other.profileId)).resolves.toBeUndefined();
    });
    await expect(materializerLock(t.profileId)).resolves.toBeUndefined();
  });

  it('two_edits_of_one_profile_do_not_block_on_the_advisory_lock', async () => {
    const b = await seedBranch();
    const t = await providerActor(b, 'trainer');
    const first = await seedPeriod(b, t.profileId, FUTURE_A);
    const second = await seedPeriod(b, t.profileId, FUTURE_B);
    await whileEditing(b, t.actor, t.profileId, first, async () => {
      // the advisory lock is shared: a second holder gets it at once ...
      const [got] = await asApi(ctxOf(b, t.actor), (tx) => tx`
        select pg_try_advisory_xact_lock_shared(app.availability_edit_lock_key(${t.profileId}::uuid)) as got`);
      expect(got).toEqual({ got: true });
      // ... and an edit of another period of the same profile is not held back by it
      await expect(
        asApi(ctxOf(b, t.actor), async (tx) => {
          await tx.unsafe(`set local lock_timeout = '200ms'`);
          return tx`select * from app.lock_availability_edit(${t.profileId}::uuid, ${second}::uuid)`;
        }),
      ).resolves.toHaveLength(1);
    });
  });

  it('a_stranger_never_waits_on_the_advisory_lock', async () => {
    const b = await seedBranch();
    const t = await providerActor(b, 'trainer');
    const stranger = await providerActor(b, 'trainer');
    const period = await seedPeriod(b, t.profileId, FUTURE_A);
    // the exclusive lock is held by the (simulated) materializer; authority is checked before the wait
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let heldResolve!: () => void;
    let heldReject!: (e: unknown) => void;
    const held = new Promise<void>((resolve, reject) => {
      heldResolve = resolve;
      heldReject = reject;
    });
    const worker = withWorker(async (tx) => {
      await tx`select pg_advisory_xact_lock(app.availability_edit_lock_key(${t.profileId}::uuid))`;
      heldResolve();
      await released;
    });
    worker.catch(heldReject);
    try {
      await held;
      await expectRule(
        asApi(ctxOf(b, stranger.actor), async (tx) => {
          await tx.unsafe(`set local lock_timeout = '200ms'`);
          return tx`select * from app.lock_availability_edit(${t.profileId}::uuid, ${period}::uuid)`;
        }),
        'FORBIDDEN',
      );
      // the owner, by contrast, waits for the materializer and gives up
      await expectSqlState(
        asApi(ctxOf(b, t.actor), async (tx) => {
          await tx.unsafe(`set local lock_timeout = '200ms'`);
          return tx`select * from app.lock_availability_edit(${t.profileId}::uuid, ${period}::uuid)`;
        }),
        '55P03',
      );
    } finally {
      release();
      await worker;
    }
  });
});

describe('table policies: who may write availability', () => {
  const windowRow = (b: Branch, templateId: string, day = 1) => ({
    org: b.orgId,
    branch: b.branchId,
    template: templateId,
    day,
  });
  const insertTemplateWindow = (actor: Actor, templateId: string, day = 1) => {
    const r = windowRow(w.b, templateId, day);
    return asApi(ctxOf(w.b, actor), (tx) => tx`
      insert into app.availability_template_windows
        (organization_id, branch_id, template_id, day_offset, local_start, local_end)
      values (${r.org}, ${r.branch}, ${r.template}, ${r.day}, '09:00', '12:00') returning id`);
  };

  it('receptionist_cannot_write_template_windows', async () => {
    const c = await providerActor(w.b, 'consultant');
    const template = await seedTemplate(w.b, c.profileId, 'weekly_ahead');
    const [seeded] = await owner`
      insert into app.availability_template_windows (organization_id, branch_id, template_id, day_offset, local_start, local_end)
      values (${w.b.orgId}, ${w.b.branchId}, ${template}, 2, '10:00', '11:00') returning id`;
    const id = seeded?.['id'] as string;

    await expectSqlState(insertTemplateWindow(w.receptionist, template), '42501');
    // app_api has no UPDATE on the window tables at all (the API deletes and re-inserts); DELETE sees no row
    await expectSqlState(
      asApi(ctxOf(w.b, w.receptionist), (tx) => tx`update app.availability_template_windows set local_end = '11:30' where id = ${id}`),
      '42501',
    );
    expect(
      await asApi(ctxOf(w.b, w.receptionist), (tx) => tx`delete from app.availability_template_windows where id = ${id} returning id`),
    ).toHaveLength(0);
    // but the receptionist still reads consultant templates (R-05)
    expect(
      await asApi(ctxOf(w.b, w.receptionist), (tx) => tx`select id from app.availability_template_windows where id = ${id}`),
    ).toHaveLength(1);
    const [after] = await owner`select local_end::text as local_end from app.availability_template_windows where id = ${id}`;
    expect(after).toEqual({ local_end: '11:00:00' });
  });

  it('own_provider_and_manager_may_write_template_windows', async () => {
    const t = await providerActor(w.b, 'trainer');
    const template = await seedTemplate(w.b, t.profileId, 'weekly');
    const [own] = await insertTemplateWindow(t.actor, template, 1);
    expect(own?.['id']).toBeTypeOf('string');
    const [byManager] = await insertTemplateWindow(w.manager, template, 2);
    const id = byManager?.['id'] as string;
    expect(
      await asApi(ctxOf(w.b, t.actor), (tx) => tx`delete from app.availability_template_windows where id = ${id} returning id`),
    ).toHaveLength(1);
    // a manager without a write grant is a reader
    await expectSqlState(insertTemplateWindow(w.readOnlyManager, template, 3), '42501');
  });

  it('trainer_cannot_write_another_trainers_template_or_windows', async () => {
    const mine = await providerActor(w.b, 'trainer');
    const theirs = await providerActor(w.b, 'trainer');
    const template = await seedTemplate(w.b, theirs.profileId, 'weekly');
    await expectSqlState(insertTemplateWindow(mine.actor, template), '42501');
    expect(
      await asApi(ctxOf(w.b, mine.actor), (tx) => tx`update app.availability_templates set explicitly_cleared = true where id = ${template} returning id`),
    ).toHaveLength(0);
    // creating a template for someone else's profile is refused too
    await expectSqlState(
      asApi(ctxOf(w.b, mine.actor), (tx) => tx`
        insert into app.availability_templates (organization_id, branch_id, provider_profile_id, period_kind)
        values (${w.b.orgId}, ${w.b.branchId}, ${theirs.profileId}, 'weekly')`),
      '42501',
    );
    await expect(
      asApi(ctxOf(w.b, mine.actor), (tx) => tx`
        insert into app.availability_templates (organization_id, branch_id, provider_profile_id, period_kind)
        values (${w.b.orgId}, ${w.b.branchId}, ${mine.profileId}, 'weekly')`),
    ).resolves.toBeDefined();
  });

  it('trainer_cannot_write_another_trainers_override_windows', async () => {
    const mine = await providerActor(w.b, 'trainer');
    const theirs = await providerActor(w.b, 'trainer');
    const myPeriod = await seedPeriod(w.b, mine.profileId, FUTURE_A);
    const theirPeriod = await seedPeriod(w.b, theirs.profileId, FUTURE_A);
    const addOverride = (actor: Actor, periodId: string) =>
      asApi(ctxOf(w.b, actor), (tx) => tx`
        insert into app.availability_override_windows (organization_id, branch_id, period_id, day_offset, local_start, local_end)
        values (${w.b.orgId}, ${w.b.branchId}, ${periodId}, 1, '09:00', '12:00') returning id`);

    await expectSqlState(addOverride(mine.actor, theirPeriod), '42501');
    await expectSqlState(addOverride(w.receptionist, theirPeriod), '42501');
    const [own] = await addOverride(mine.actor, myPeriod);
    expect(own?.['id']).toBeTypeOf('string');
    const [byManager] = await addOverride(w.manager, theirPeriod);
    const theirWindow = byManager?.['id'] as string;
    // the other trainer cannot move, change or delete it
    await expectSqlState(
      asApi(ctxOf(w.b, mine.actor), (tx) => tx`update app.availability_override_windows set local_end = '13:00' where id = ${theirWindow}`),
      '42501',
    );
    expect(
      await asApi(ctxOf(w.b, mine.actor), (tx) => tx`delete from app.availability_override_windows where id = ${theirWindow} returning id`),
    ).toHaveLength(0);
    // and cannot flip the override mode of the period
    expect(
      await asApi(ctxOf(w.b, mine.actor), (tx) => tx`update app.availability_periods set override_mode = 'replace' where id = ${theirPeriod} returning id`),
    ).toHaveLength(0);
    expect(
      await asApi(ctxOf(w.b, mine.actor), (tx) => tx`update app.availability_periods set override_mode = 'replace' where id = ${myPeriod} returning id`),
    ).toHaveLength(1);
  });

  it('acting_as_the_wrong_role_writes_nothing_of_the_other_profile', async () => {
    const period = await seedPeriod(w.b, w.dualConsultantProfile, '2027-02-14');
    const asTrainer: Actor = { ...w.dual, role: 'trainer' };
    expect(
      await asApi(ctxOf(w.b, asTrainer), (tx) => tx`update app.availability_periods set override_mode = 'replace' where id = ${period} returning id`),
    ).toHaveLength(0);
    const asConsultant: Actor = { ...w.dual, role: 'consultant' };
    expect(
      await asApi(ctxOf(w.b, asConsultant), (tx) => tx`update app.availability_periods set override_mode = 'replace' where id = ${period} returning id`),
    ).toHaveLength(1);
  });

  it('owner_cannot_repoint_a_period_to_another_profile', async () => {
    const mine = await providerActor(w.b, 'trainer');
    const theirs = await providerActor(w.b, 'trainer');
    const period = await seedPeriod(w.b, mine.profileId, FUTURE_A);
    const [other] = await owner`select organization_id::text as o from app.provider_profiles where id = ${theirs.profileId}`;
    // the WITH CHECK used to look the period up by its stored id, so the old row's owner passed it
    for (const [actor, label] of [[mine.actor, 'owner'], [w.manager, 'manager']] as const) {
      await expectDenied(
        asApi(ctxOf(w.b, actor), (tx) => tx`
          update app.availability_periods set provider_profile_id = ${theirs.profileId} where id = ${period}`),
        label,
      );
    }
    await expectDenied(
      asApi(ctxOf(w.b, mine.actor), (tx) => tx`
        update app.availability_periods set organization_id = ${other?.['o'] as string} where id = ${period}`),
      'organization_id',
    );
    const [row] = await owner`select provider_profile_id from app.availability_periods where id = ${period}`;
    expect(row).toEqual({ provider_profile_id: mine.profileId });
  });

  it('owner_cannot_repoint_template_windows_to_another_template', async () => {
    const mine = await providerActor(w.b, 'trainer');
    const theirs = await providerActor(w.b, 'trainer');
    const myTemplate = await seedTemplate(w.b, mine.profileId, 'weekly');
    const theirTemplate = await seedTemplate(w.b, theirs.profileId, 'weekly');
    const [mineWin] = await insertTemplateWindow(mine.actor, myTemplate, 1);
    const id = mineWin?.['id'] as string;
    for (const [actor, label] of [[mine.actor, 'owner'], [w.manager, 'manager']] as const) {
      // refused by privilege (no UPDATE on the table), not merely by the row check
      await expectDenied(
        asApi(ctxOf(w.b, actor), (tx) => tx`
          update app.availability_template_windows set template_id = ${theirTemplate} where id = ${id}`),
        label,
      );
    }
    const [row] = await owner`select template_id from app.availability_template_windows where id = ${id}`;
    expect(row).toEqual({ template_id: myTemplate });
  });

  it('app_api_may_update_only_override_mode_of_a_period', async () => {
    const t = await providerActor(w.b, 'trainer');
    const period = await seedPeriod(w.b, t.profileId, FUTURE_A);
    for (const col of ['state', 'locks_at', 'starts_on', 'ends_on', 'provider_profile_id', 'branch_id', 'organization_id']) {
      await expectDenied(
        asApi(ctxOf(w.b, t.actor), (tx) => tx.unsafe(`update app.availability_periods set ${col} = ${col} where id = '${period}'`)),
        col,
      );
    }
    await expect(
      asApi(ctxOf(w.b, t.actor), (tx) => tx`
        update app.availability_periods set override_mode = 'replace' where id = ${period} returning version`),
    ).resolves.toHaveLength(1);
    const [row] = await owner`select override_mode, version from app.availability_periods where id = ${period}`;
    expect(row).toEqual({ override_mode: 'replace', version: '2' });
    // templates: only the three columns the API sets
    const template = await seedTemplate(w.b, t.profileId, 'weekly');
    for (const col of ['period_kind', 'provider_profile_id', 'organization_id', 'version']) {
      await expectDenied(
        asApi(ctxOf(w.b, t.actor), (tx) => tx.unsafe(`update app.availability_templates set ${col} = ${col} where id = '${template}'`)),
        col,
      );
    }
    await expect(
      asApi(ctxOf(w.b, t.actor), (tx) => tx`
        update app.availability_templates
           set explicitly_cleared = true, revision = revision + 1, initialized_from_hours_revision = 1
         where id = ${template} returning id`),
    ).resolves.toHaveLength(1);
  });

  it('own_provider_cannot_update_a_published_period_row_directly', async () => {
    const t = await providerActor(w.b, 'trainer');
    const published = await seedPeriod(w.b, t.profileId, FUTURE_A, { state: 'published_locked' });
    const draft = await seedPeriod(w.b, t.profileId, FUTURE_B);
    const flip = (actor: Actor, id: string) =>
      asApi(ctxOf(w.b, actor), (tx) => tx`update app.availability_periods set override_mode = 'replace' where id = ${id} returning id`);
    // a published row is not visible to the UPDATE policy: no row, and no trigger error either
    expect(await flip(t.actor, published)).toHaveLength(0);
    expect(await flip(w.manager, published)).toHaveLength(0);
    const [row] = await owner`select state, override_mode from app.availability_periods where id = ${published}`;
    expect(row).toEqual({ state: 'published_locked', override_mode: 'inherit' });
    // a draft is still theirs
    expect(await flip(t.actor, draft)).toHaveLength(1);
  });

  it('app_api_cannot_insert_periods', async () => {
    const t = await providerActor(w.b, 'trainer');
    const insertPeriod = (actor: Actor, profileId: string) =>
      asApi(ctxOf(w.b, actor), (tx) => tx`
        insert into app.availability_periods
          (organization_id, branch_id, provider_profile_id, period_kind, starts_on, ends_on, locks_at, lock_reminder_at)
        values (${w.b.orgId}, ${w.b.branchId}, ${profileId}, 'weekly', '2027-05-02', '2027-05-09',
                ((date '2027-05-02' - 2) + time '12:00') AT TIME ZONE 'Asia/Jerusalem',
                ((date '2027-05-02' - 4) + time '18:00') AT TIME ZONE 'Asia/Jerusalem')`);
    await expectSqlState(insertPeriod(w.manager, t.profileId), '42501'); // D186: only the worker creates periods
    await expectSqlState(insertPeriod(t.actor, t.profileId), '42501');
    await expectSqlState(insertPeriod(w.receptionist, t.profileId), '42501');
  });
});

describe('trainer_settings', () => {
  it('trainer_writes_own_trainer_settings_manager_cannot', async () => {
    const t = await providerActor(w.b, 'trainer');
    const insertOwn = (actor: Actor, staffId: string, hours = 12) =>
      asApi(ctxOf(w.b, actor), (tx) => tx`
        insert into app.trainer_settings (organization_id, staff_id, min_notice_hours)
        values (${w.b.orgId}, ${staffId}, ${hours}) returning id`);

    // the managers lose the write (D114), and nobody inserts a row for someone else
    await expectSqlState(insertOwn(w.manager, t.actor.staffId), '42501');
    await expectSqlState(insertOwn(w.otherTrainer.actor, t.actor.staffId), '42501');
    await expectSqlState(insertOwn(w.receptionist, t.actor.staffId), '42501');
    const [created] = await insertOwn(t.actor, t.actor.staffId);
    const id = created?.['id'] as string;

    const setNotice = (actor: Actor, hours: number) =>
      asApi(ctxOf(w.b, actor), (tx) => tx`update app.trainer_settings set min_notice_hours = ${hours} where id = ${id} returning id`);
    expect(await setNotice(w.manager, 24)).toHaveLength(0);
    expect(await setNotice(w.otherTrainer.actor, 24)).toHaveLength(0);
    expect(await setNotice(t.actor, 18)).toHaveLength(1);
    const [row] = await owner`select min_notice_hours from app.trainer_settings where id = ${id}`;
    expect(row).toEqual({ min_notice_hours: 18 });
    // the table CHECK still applies
    await expectSqlState(setNotice(t.actor, 40), '23514', 'trainer_settings_min_notice_range');
    // reads are unchanged: the manager and the receptionist see the row
    for (const reader of [w.manager, w.receptionist]) {
      expect(
        await asApi(ctxOf(w.b, reader), (tx) => tx`select id from app.trainer_settings where id = ${id}`),
      ).toHaveLength(1);
    }
  });

  it('a_trainer_without_a_write_grant_or_acting_as_another_role_writes_nothing', async () => {
    const readOnly = (await seedStaffActor(w.b, 'trainer', { write: false })) as Staff;
    await expectSqlState(
      asApi(ctxOf(w.b, readOnly), (tx) => tx`
        insert into app.trainer_settings (organization_id, staff_id, min_notice_hours)
        values (${w.b.orgId}, ${readOnly.staffId}, 12)`),
      '42501',
    );
    // a staff member who is both trainer and consultant, acting as consultant, is not acting as trainer
    const asConsultant: Actor = { ...w.dual, role: 'consultant' };
    await expectSqlState(
      asApi(ctxOf(w.b, asConsultant), (tx) => tx`
        insert into app.trainer_settings (organization_id, staff_id, min_notice_hours)
        values (${w.b.orgId}, ${w.dual.staffId}, 12)`),
      '42501',
    );
    const asTrainer: Actor = { ...w.dual, role: 'trainer' };
    await expect(
      asApi(ctxOf(w.b, asTrainer), (tx) => tx`
        insert into app.trainer_settings (organization_id, staff_id, min_notice_hours)
        values (${w.b.orgId}, ${w.dual.staffId}, 12)`),
    ).resolves.toBeDefined();
  });
});

describe('app.save_contact_preferences', () => {
  const save = (actor: Actor, profileId: string, version: number | string, optIn: boolean, phone: string | null) =>
    asApi(
      ctxOf(w.b, actor),
      (tx) => tx`select * from app.save_contact_preferences(${profileId}::uuid, ${version}::bigint, ${optIn}, ${phone})`,
    );

  it('contact_preferences_own_trainer_only_and_version_checked', async () => {
    const t = await providerActor(w.b, 'trainer');
    const [start] = await owner`select version from app.provider_profiles where id = ${t.profileId}`;
    const v1 = Number(start?.['version']);

    const [applied] = await save(t.actor, t.profileId, v1, true, '+972501234567');
    expect(applied).toMatchObject({ applied: true, whatsapp_opt_in: true, whatsapp_phone_e164: '+972501234567' });
    expect(Number(applied?.['version'])).toBe(v1 + 1);

    // a stale version changes nothing and reports the current values
    const [stale] = await save(t.actor, t.profileId, v1, false, null);
    expect(stale).toMatchObject({ applied: false, whatsapp_opt_in: true, whatsapp_phone_e164: '+972501234567' });
    expect(Number(stale?.['version'])).toBe(v1 + 1);
    const [row] = await owner`select whatsapp_opt_in, whatsapp_phone_e164, version from app.provider_profiles where id = ${t.profileId}`;
    expect(row).toMatchObject({ whatsapp_opt_in: true, whatsapp_phone_e164: '+972501234567' });
    expect(Number(row?.['version'])).toBe(v1 + 1);

    // opting out clears nothing but the flag when the phone stays
    const [off] = await save(t.actor, t.profileId, v1 + 1, false, '+972501234567');
    expect(off).toMatchObject({ applied: true, whatsapp_opt_in: false });
    expect(Number(off?.['version'])).toBe(v1 + 2);
  });

  it('contact_preferences_refuse_everyone_but_the_own_trainer', async () => {
    const t = await providerActor(w.b, 'trainer');
    const args = [t.profileId, 1, true, '+972501234567'] as const;
    await expectRule(save(w.manager, ...args), 'FORBIDDEN');
    await expectRule(save(w.receptionist, ...args), 'FORBIDDEN');
    await expectRule(save(w.otherTrainer.actor, ...args), 'FORBIDDEN');
    // consultants are not covered: the trainer notice and WhatsApp preferences are a trainer feature (D104)
    await expectRule(save(w.consultant.actor, w.consultant.profileId, 1, true, '+972501234567'), 'FORBIDDEN');
    // acting role and profile kind must both say trainer
    await expectRule(save({ ...w.dual, role: 'consultant' }, w.dualTrainerProfile, 1, true, '+972501234567'), 'FORBIDDEN');
    await expectRule(save({ ...w.dual, role: 'trainer' }, w.dualConsultantProfile, 1, true, '+972501234567'), 'FORBIDDEN');
    await expectRule(save(t.actor, randomUUID(), 1, true, '+972501234567'), 'NOT_FOUND');
    await expectRule(
      asApiRaw((tx) => tx`select * from app.save_contact_preferences(${t.profileId}::uuid, 1, true, '+972501234567')`),
      'UNAUTHENTICATED',
    );
    const [row] = await owner`select whatsapp_opt_in, version from app.provider_profiles where id = ${t.profileId}`;
    expect(row).toMatchObject({ whatsapp_opt_in: false, version: '1' }); // nothing was written
  });

  it('contact_preferences_keep_the_table_checks', async () => {
    const t = await providerActor(w.b, 'trainer');
    await expectSqlState(save(t.actor, t.profileId, 1, true, null), '23514', 'provider_profiles_opt_in_needs_number');
    await expectSqlState(save(t.actor, t.profileId, 1, false, '0501234567'), '23514', 'provider_profiles_phone_e164');
    const [row] = await owner`select version from app.provider_profiles where id = ${t.profileId}`;
    expect(row).toMatchObject({ version: '1' });
  });
});
