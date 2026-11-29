import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type postgres from 'postgres';
import { Temporal } from 'temporal-polyfill';
import { describe, expect, it } from 'vitest';
import { periodSchedule, type PeriodKind } from '../../../packages/booking-domain/src/periods.js';
import {
  type ApiContext,
  applyApiContext,
  asApi,
  asApiRaw,
  connect,
  expectRule,
  expectSqlState,
  owner,
  withWorker,
} from './support/db.js';
import {
  type Actor,
  type Branch,
  type BookingArgs,
  bookTrainerSession,
  insertAppointment,
  managerActor,
  nextClientNumber,
  seedAccount,
  seedBranch,
  seedBranchIn,
  seedManager,
  seedMember,
  seedOperation,
  seedPackage,
  seedPeriod,
  seedProvider,
  seedRegularHours,
  seedSession,
  seedType,
} from './support/fixtures.js';

// Every assertion about row visibility, privileges and trigger behaviour in this file runs as
// `app_api` (SET LOCAL ROLE through asApi/asApiRaw). The owner (`postgres`, BYPASSRLS) is used only
// to seed fixtures and to read back state that app_api may not see.

// 2027-01-03 is a Sunday; January is standard time in Asia/Jerusalem (+02:00).
const SUN = '2027-01-03';
const SAT = '2027-01-09';
const at = (day: string, hhmm: string): string => `${day}T${hhmm}:00+02:00`;

const APPEND_ONLY = [
  'admission_events',
  'credit_ledger',
  'appointment_events',
  'audit_log',
  'published_availability_windows',
  // D294: a sale is a record, never edited
  'package_sales',
] as const;

// Tables app_api updates only through column grants (periods, templates) or not at all (windows: replaced by delete and
// insert); the exact columns are asserted in app_schema_stays_unexposed.
const COLUMN_GRANTED_UPDATE = [
  'availability_periods',
  'availability_templates',
  'availability_template_windows',
  'availability_override_windows',
  // D286: only client_number is updatable (members.edit_client_number)
  'customer_numbers',
  // D310: the price and the retirement only (the guard trigger holds the rest)
  'package_prices',
] as const;

// Worker-owned or written only through SECURITY DEFINER functions: app_api may only read these, never write.
const WORKER_WRITTEN = [
  'period_publish_failures',
  'standing_occurrences',
  'standing_series',
  'standing_series_slots',
] as const;

// D201 (and D287's org_counters): reached only through SECURITY DEFINER functions. Forced row level security, no policy and no grant for app_api
// (desk-verification.test.ts asserts it). couple_link_requests is history for the owner and the operator since plan 33
// (couple-requests-closed.test.ts). review_phones is written by the operator only and read through
// app.sign_in_review_phone_ok (review-demo.test.ts). phone_challenges joined them in plan R (sign-in-removal.test.ts):
// no API statement touches it since the phone route went, and the sign-in functions reach it as its owner.
const FUNCTION_ONLY = [
  // S03: the branch sign-out markers, written and read only by the SECURITY DEFINER sign-out functions (branch-sign-out.test.ts)
  'account_branch_signouts',
  'couple_link_requests',
  'desk_verification_requests',
  'desktop_devices',
  'desktop_pins',
  'org_counters',
  'phone_challenges',
  'public_limit_events',
  'review_phones',
  // tours plan, Task 3: one block per confirmed appointment or tour, kept by SECURITY DEFINER triggers (tours.test.ts)
  'staff_time_blocks',
] as const;

// Shared reference data, readable by every app_api session, written by nobody (observances.test.ts and
// roles-permissions.test.ts cover them).
const GLOBAL_READ_ONLY = ['localities', 'observances', 'role_permissions'] as const;

// Configuration tables the API edits by replacement: the only app tables app_api may DELETE from.
const CONFIG_DELETABLE = [
  // D499: turning a staff member's access back on deletes the off row
  'staff_branch_access_off',
  'branch_opening_hours',
  'branch_special_hours',
  'branch_special_hour_windows',
  'availability_override_windows',
  'availability_template_windows',
  // plan 22: a user deletes their own colour overrides
  'user_type_colours',
  'user_appointment_colours',
  // D469: a trainer deletes their own trainee and couple colours
  'user_member_colours',
  'user_couple_colours',
] as const;

// Functions app_api must not execute: the operator's price edits (granted to app_operator) and the owner-only seed and
// request cutover (plan 33), and the tour guest erase, which only the worker runs (tours.test.ts).
const OPERATOR_ONLY_FUNCTIONS = [
  'operator_set_price',
  'operator_retire_price',
  'seed_default_prices',
  'close_open_couple_requests',
  'tour_guest_erase_sweep',
  // S03: the sign-out helpers only other DEFINER functions call (no grant), and the push worker's check (app_worker only)
  'session_branch_signed_out',
  'account_has_other_branch',
  'account_branch_signed_in',
  // S03 part 2: the push worker's token check and title label (app_worker only)
  'push_token_branch_signed_in',
  'push_branch_label',
];

/** Policy scope of every app table. A new table must be classified here (see the coverage test). */
const SCOPE_SELF_ORG = ['organizations'] as const; // id = ctx_org
const SCOPE_SELF_BRANCH = ['branches'] as const; // organization_id = ctx_org and id = ctx_branch
const SCOPE_ORG = ['customers', 'staff_members', 'trainer_settings'] as const;
// D286: written org-wide (register, edit), read only for a member record in the acting branch, so ctx_branch may appear
// D499: staff_branch_access_off is read by organization and a staff actor, and written only in the acting branch
const SCOPE_ORG_READ_BY_BRANCH = ['customer_numbers', 'staff_branch_access_off'] as const;
const SCOPE_ACCOUNT = [
  'app_accounts',
  'session_access',
  'account_auth_methods',
  'device_push_tokens',
  'push_attempts',
  'api_operations',
  // plan 22: private per account, no organisation or branch column
  'user_type_colours',
  'user_appointment_colours',
] as const;
// D469: private per account and also confined to the acting branch and the trainer role (organisation and branch columns
// for D408 isolation and the tenant constraint, D157), so all four context values appear and nothing is forbidden
const SCOPE_ACCOUNT_IN_BRANCH = ['user_couple_colours', 'user_member_colours'] as const;
const SCOPE_BRANCH = [
  'admission_events',
  'appointment_events',
  'appointment_types',
  'appointments',
  'audit_log',
  'availability_override_windows',
  'availability_periods',
  'availability_template_windows',
  'availability_templates',
  'branch_opening_hours',
  'branch_pilot_settings',
  'branch_profiles',
  'branch_special_hour_windows',
  'branch_special_hours',
  'consultant_assignments',
  'couples',
  'credit_ledger',
  'credit_overrides',
  'credit_requests',
  'import_batches',
  'import_package_rows',
  'import_rows',
  'import_source_links',
  'member_auth_bindings',
  'media_objects',
  'member_records',
  'notification_inbox',
  'outbox_events',
  'package_prices',
  'package_sales',
  'period_publish_failures',
  'phone_registry',
  'provider_profiles',
  'published_availability_windows',
  'recovery_requests',
  'reminder_jobs',
  'standing_occurrences',
  'standing_series',
  'standing_series_slots',
  'staff_cards',
  'staff_certificates',
  'staff_role_grants',
  'tours',
  'trainer_assignments',
  'workout_packages',
] as const;

async function appTables(): Promise<string[]> {
  const rows = await owner`
    select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'app' and c.relkind in ('r', 'p') order by c.relname`;
  return rows.map((r) => r['relname'] as string);
}

const count = async (tx: postgres.TransactionSql, sql: string): Promise<number> => {
  const rows = await tx.unsafe(sql);
  return Number(rows[0]?.['n']);
};

// ---------------------------------------------------------------------------------------------
// Worlds

type World = {
  b: Branch;
  ctx: ApiContext;
  staffId: string;
  profileId: string;
  periodId: string;
  typeId: string;
  accountId: string;
  memberId: string;
  packageId: string;
  book: (startsAt: string, minutes?: number) => BookingArgs;
};

async function world(opts: { active?: boolean; count?: number; b?: Branch } = {}): Promise<World> {
  const b = opts.b ?? (await seedBranch());
  await seedRegularHours(b);
  const { staffId, profileId } = await seedProvider(b, 'trainer');
  const periodId = await seedPeriod(b, profileId, SUN);
  const typeId = await seedType(b, 'trainer_session');
  const accountId = await seedAccount();
  const { memberId } = await seedMember(b, { active: opts.active ?? true });
  const packageId = await seedPackage(b, memberId, { count: opts.count ?? 5 });
  return {
    b,
    ctx: { orgId: b.orgId, branchId: b.branchId, actor: await managerActor(b) },
    staffId,
    profileId,
    periodId,
    typeId,
    accountId,
    memberId,
    packageId,
    book: (startsAt, minutes = 60) => ({
      memberId,
      staffId,
      profileId,
      typeId,
      periodId,
      packageId,
      startsAt,
      minutes,
      accountId,
    }),
  };
}

/** An actor that no session backs: every actor-checked predicate must deny it. */
const ghost = (): Actor => ({ accountId: '', sessionId: '', role: 'account' });

/** Lets the shared booking helper run its transaction as app_api with the given context. */
const viaApi = (ctx: ApiContext): postgres.Sql =>
  ({
    begin: (fn: (tx: postgres.TransactionSql) => Promise<unknown>) => asApi(ctx, fn),
  }) as unknown as postgres.Sql;

/** Literal-value appointment insert: unlike insertAppointment it does not read the type row, so it
 *  reaches the BEFORE triggers even when RLS hides everything. */
async function rawAppointment(tx: postgres.TransactionSql, w: World, startsAt: string): Promise<string> {
  const id = randomUUID();
  await tx`
    insert into app.appointments
      (id, organization_id, branch_id, member_id, provider_staff_id, provider_profile_id,
       appointment_type_id, kind, starts_at, ends_at, availability_period_id,
       type_name_he_snapshot, type_name_en_snapshot, color_snapshot, duration_minutes,
       created_by_account_id, created_by_staff_id, created_by_role)
    values (${id}, ${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, ${w.staffId}, ${w.profileId},
            ${w.typeId}, 'trainer_session', ${startsAt}::timestamptz,
            ${startsAt}::timestamptz + interval '60 minutes', ${w.periodId},
            'סוג בדיקה', 'Test type', '#3366CC', 60, ${w.accountId}, ${w.staffId}, 'trainer')`;
  return id;
}

const book = (w: World, startsAt: string): Promise<string> =>
  bookTrainerSession(viaApi(w.ctx), w.b, w.book(startsAt));

const statusOf = async (id: string): Promise<string> => {
  const [r] = await owner`select status from app.appointments where id = ${id}`;
  return r?.['status'] as string;
};

const cancelViaApi = (w: World, id: string) =>
  asApi(w.ctx, (tx) => tx`
    update app.appointments
    set status = 'cancelled', cancelled_at = now(), cancel_reason = 'test', cancel_return_credit = true
    where id = ${id}`);

// ---------------------------------------------------------------------------------------------

describe('harness', () => {
  it('rls_assertions_run_as_app_api_not_as_the_owner', async () => {
    const viaCtx = await asApi({ orgId: randomUUID(), branchId: randomUUID(), actor: ghost() }, async (tx) => {
      const [r] = await tx`
        select current_user::text as who, (select rolbypassrls from pg_roles where rolname = current_user) as bypass`;
      return r;
    });
    expect(viaCtx).toEqual({ who: 'app_api', bypass: false });
    const viaRaw = await asApiRaw(async (tx) => (await tx`select current_user::text as who`)[0]);
    expect(viaRaw).toEqual({ who: 'app_api' });
    // owner fixtures keep working under FORCE RLS because the owner role has BYPASSRLS
    const [o] = await owner`
      select current_user::text as who, (select rolbypassrls from pg_roles where rolname = current_user) as bypass`;
    expect(o).toEqual({ who: 'postgres', bypass: true });
  });
});

describe('rls structure: every app table', () => {
  it('every_app_table_has_rls_enabled_and_forced', async () => {
    const rows = await asApiRaw(
      (tx) => tx`
        select c.relname::text as relname, c.relrowsecurity, c.relforcerowsecurity
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'app' and c.relkind in ('r', 'p')`,
    );
    expect(rows.length).toBeGreaterThanOrEqual(42);
    const bad = rows.filter((r) => !r['relrowsecurity'] || !r['relforcerowsecurity']).map((r) => r['relname']);
    expect(bad).toEqual([]);
  });

  it('app_schema_holds_no_views_or_foreign_tables', async () => {
    // views and materialized views would bypass RLS unless security_invoker; none are expected
    const rows = await asApiRaw(
      (tx) => tx`
        select c.relname::text as relname, c.relkind::text as relkind
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'app' and c.relkind in ('v', 'm', 'f')`,
    );
    expect(rows.map((r) => r['relname'])).toEqual([]);
  });

  it('every_table_is_classified_and_has_a_policy_of_the_matching_scope', async () => {
    const classified = [
      ...SCOPE_SELF_ORG,
      ...SCOPE_SELF_BRANCH,
      ...SCOPE_ORG,
      ...SCOPE_ORG_READ_BY_BRANCH,
      ...SCOPE_ACCOUNT,
      ...SCOPE_ACCOUNT_IN_BRANCH,
      ...SCOPE_BRANCH,
      ...FUNCTION_ONLY,
      ...GLOBAL_READ_ONLY,
    ].sort();
    expect(classified).toEqual(await appTables());

    const allPolicies = await asApiRaw(
      (tx) => tx`select tablename::text as t, policyname::text as p, cmd::text as cmd, roles::text as roles,
                        coalesce(qual, '') as qual, coalesce(with_check, '') as wc
                 from pg_policies where schemaname = 'app'`,
    );
    // worker-rls.test.ts covers the app_worker policies (<table>_worker_<command>); everything else is app_api
    for (const p of allPolicies) {
      expect(p['roles'], String(p['p'])).toBe(String(p['p']).includes('_worker_') ? '{app_worker}' : '{app_api}');
    }
    const policies = allPolicies.filter((p) => p['roles'] === '{app_api}');

    const forTable = (t: string) => policies.filter((p) => p['t'] === t);
    const scopeOf = (t: string): [string[], string[]] => {
      // [must mention, must not mention]
      if ((SCOPE_SELF_ORG as readonly string[]).includes(t)) return [['ctx_org'], ['ctx_branch', 'ctx_account']];
      if ((SCOPE_SELF_BRANCH as readonly string[]).includes(t)) return [['ctx_org', 'ctx_branch'], ['ctx_account']];
      if ((SCOPE_ORG as readonly string[]).includes(t)) return [['ctx_org'], ['ctx_branch', 'ctx_account']];
      if ((SCOPE_ORG_READ_BY_BRANCH as readonly string[]).includes(t)) return [['ctx_org'], ['ctx_account']];
      if ((SCOPE_ACCOUNT as readonly string[]).includes(t)) return [['ctx_account'], ['ctx_org', 'ctx_branch']];
      if ((SCOPE_ACCOUNT_IN_BRANCH as readonly string[]).includes(t)) {
        return [['ctx_account', 'ctx_org', 'ctx_branch', 'ctx_role'], []];
      }
      return [['ctx_org', 'ctx_branch'], ['ctx_account']];
    };
    for (const t of await appTables()) {
      if ((GLOBAL_READ_ONLY as readonly string[]).includes(t)) {
        expect(forTable(t).map((p) => p['cmd']), `${t} policies`).toEqual(['SELECT']);
        continue;
      }
      if ((FUNCTION_ONLY as readonly string[]).includes(t)) {
        expect(forTable(t), `${t} has a policy`).toHaveLength(0);
        continue;
      }
      const ps = forTable(t);
      expect(ps.length, `${t} has no policy`).toBeGreaterThan(0);
      // D162: these tables also let the acting account see its own rows, so ctx_account is expected there
      // audit_log_insert binds the acting account to the row it writes; media_objects_insert binds the uploader
      const accountAware = ['member_auth_bindings', 'admission_events', 'recovery_requests', 'audit_log', 'media_objects'].includes(t);
      const [must, scoped] = scopeOf(t);
      const mustNot = accountAware ? scoped.filter((m) => m !== 'ctx_account') : scoped;
      for (const p of ps) {
        const text = String(p['qual']) + ' ' + String(p['wc']);
        if (p['p'] === 'api_operations_import_insert') {
          // Migration B: the importer's operation row belongs to no account (account_id IS NULL), so the account-scope
          // rule does not fit it. Its arm is scoped by organisation, branch and the approved batch instead.
          for (const m of ['ctx_org', 'ctx_branch', 'import_applying']) expect(text, String(p['p'])).toContain(m);
          expect(text, String(p['p'])).toContain('account_id IS NULL');
          continue;
        }
        for (const m of must) expect(text, `${t}.${String(p['p'])}`).toContain(m);
        for (const m of mustNot) expect(text, `${t}.${String(p['p'])}`).not.toContain(m);
        // INSERT/UPDATE/ALL policies carry a WITH CHECK (UPDATE and ALL also a USING)
        if (p['cmd'] === 'INSERT' || p['cmd'] === 'ALL') expect(String(p['wc']), `${t} wc`).not.toBe('');
        if (p['cmd'] !== 'INSERT') expect(String(p['qual']), `${t} using`).not.toBe('');
      }
    }
  });

  it('append_only_tables_have_only_select_and_insert_policies', async () => {
    const rows = await asApiRaw(
      (tx) => tx`select tablename::text as t, cmd::text as cmd from pg_policies
                 where schemaname = 'app' and roles::text = '{app_api}'
                 and tablename = any(${[...APPEND_ONLY]}::text[])
                 and policyname not like '%!_import!_insert' escape '!'`,
    );
    // The operator's <table>_import_insert arms (migration B) are extra INSERT policies, never UPDATE or DELETE ones.
    expect(rows.map((r) => r['cmd'] as string).sort()).toEqual(
      APPEND_ONLY.flatMap(() => ['INSERT', 'SELECT']).sort(),
    );
  });

  it('context_functions_are_stable_and_read_the_transaction_settings', async () => {
    const meta = await asApiRaw(
      (tx) => tx`select proname::text as name, provolatile::text as vol from pg_proc p
                 join pg_namespace n on n.oid = p.pronamespace
                 where n.nspname = 'app' and proname in ('ctx_org', 'ctx_branch', 'ctx_account') order by 1`,
    );
    expect(meta).toEqual([
      { name: 'ctx_account', vol: 's' },
      { name: 'ctx_branch', vol: 's' },
      { name: 'ctx_org', vol: 's' },
    ]);
    const ctx = { orgId: randomUUID(), branchId: randomUUID(), actor: { ...ghost(), accountId: randomUUID() } };
    const got = await asApi(ctx, async (tx) => {
      const [r] = await tx`select app.ctx_org()::text as o, app.ctx_branch()::text as b, app.ctx_account()::text as a`;
      return r;
    });
    expect(got).toEqual({ o: ctx.orgId, b: ctx.branchId, a: ctx.actor.accountId });
    const none = await asApiRaw(async (tx) => {
      const [r] = await tx`select app.ctx_org() as o, app.ctx_branch() as b, app.ctx_account() as a`;
      return r;
    });
    expect(none).toEqual({ o: null, b: null, a: null });
    const blank = await asApi({ orgId: '', branchId: '', actor: ghost() }, async (tx) => {
      const [r] = await tx`select app.ctx_org() as o, app.ctx_branch() as b, app.ctx_account() as a`;
      return r;
    });
    expect(blank).toEqual({ o: null, b: null, a: null });
  });
});

describe('no context', () => {
  it('no_context_sees_nothing', async () => {
    const w = await world();
    await book(w, at(SUN, '10:00'));
    const [seeded] = await owner`select count(*)::int as n from app.appointments where organization_id = ${w.b.orgId}`;
    expect(seeded?.['n']).toBe(1);

    expect(await asApiRaw((tx) => count(tx, 'select count(*)::int as n from app.appointments'))).toBe(0);
    // every table, with and without the (empty) context settings
    for (const t of (await appTables()).filter((x) => !(FUNCTION_ONLY as readonly string[]).includes(x) && !(GLOBAL_READ_ONLY as readonly string[]).includes(x))) {
      expect(await asApiRaw((tx) => count(tx, `select count(*)::int as n from app.${t}`)), t).toBe(0);
      expect(
        await asApi({ orgId: '', branchId: '', actor: ghost() }, (tx) => count(tx, `select count(*)::int as n from app.${t}`)),
        t,
      ).toBe(0);
    }
  });

  it('no_context_writes_nothing', async () => {
    const w = await world();
    await expectSqlState(
      asApiRaw((tx) => tx`insert into app.organizations (name) values ('no-context-org')`),
      '42501',
    );
    // the number goes in the same transaction, so the refusal is the customers policy and not the missing number
    await expectSqlState(
      asApiRaw(async (tx) => {
        const id = randomUUID();
        await tx`insert into app.customers (id, organization_id, display_name) values (${id}, ${w.b.orgId}, 'no-context')`;
        await tx`insert into app.customer_numbers (organization_id, customer_id, client_number)
                 values (${w.b.orgId}, ${id}, ${nextClientNumber()})`;
      }),
      '42501',
    );
    const r = await asApiRaw((tx) => tx`update app.customers set display_name = 'hijacked' where organization_id = ${w.b.orgId}`);
    expect(r.count).toBe(0);
  });
});

describe('tenant isolation', () => {
  it('cross_org_isolation', async () => {
    const a = await world();
    const b = await world();
    const bookingB = await book(b, at(SUN, '10:00'));
    await book(a, at(SUN, '10:00'));

    await asApi(a.ctx, async (tx) => {
      // reads: only A's rows in every table that carries an organization_id
      expect(await count(tx, 'select count(*)::int as n from app.appointments')).toBe(1);
      expect(await count(tx, `select count(*)::int as n from app.appointments where id = '${bookingB}'`)).toBe(0);
      expect(await count(tx, `select count(*)::int as n from app.organizations where id = '${b.b.orgId}'`)).toBe(0);
      expect(await count(tx, 'select count(*)::int as n from app.organizations')).toBe(1);
      for (const t of ['member_records', 'workout_packages', 'credit_ledger', 'provider_profiles', 'staff_members', 'branches', 'customers']) {
        expect(
          await count(tx, `select count(*)::int as n from app.${t} where organization_id <> '${a.b.orgId}'`),
          t,
        ).toBe(0);
        expect(await count(tx, `select count(*)::int as n from app.${t}`), t).toBeGreaterThan(0);
      }
    });

    // writes: another tenant's id is rejected on insert and invisible to update
    await expectSqlState(
      asApi(a.ctx, async (tx) => {
        const id = randomUUID();
        await tx`insert into app.customers (id, organization_id, display_name) values (${id}, ${b.b.orgId}, 'x')`;
        await tx`insert into app.customer_numbers (organization_id, customer_id, client_number)
                 values (${b.b.orgId}, ${id}, ${nextClientNumber()})`;
      }),
      '42501',
    );
    await expectSqlState(
      asApi(a.ctx, (tx) => tx`
        insert into app.appointment_types
          (organization_id, branch_id, kind, name_he, name_en, color, default_duration_minutes, enabled)
        values (${b.b.orgId}, ${b.b.branchId}, 'trainer_session', 'x', 'x', '#000000', 60, true)`),
      '42501',
    );
    // A's own branch id carrying B's organization id fails the policy as well
    await expectSqlState(
      asApi(a.ctx, (tx) => tx`
        insert into app.appointment_types
          (organization_id, branch_id, kind, name_he, name_en, color, default_duration_minutes, enabled)
        values (${b.b.orgId}, ${a.b.branchId}, 'trainer_session', 'x', 'x', '#000000', 60, true)`),
      '42501',
    );
    const upd = await asApi(a.ctx, (tx) => tx`update app.appointments set color_snapshot = '#abcdef' where id = ${bookingB}`);
    expect(upd.count).toBe(0);
    const [still] = await owner`select color_snapshot from app.appointments where id = ${bookingB}`;
    expect(still?.['color_snapshot']).toBe('#3366CC');
    // an own row cannot be re-homed into another organization
    await expectSqlState(
      asApi(a.ctx, (tx) => tx`update app.customers set organization_id = ${b.b.orgId} where organization_id = ${a.b.orgId}`),
      '42501',
    );
    // booking another tenant's member: rejected by a rule or by the policy, never inserted
    const before = await owner`select id from app.appointments where member_id = ${b.memberId}`;
    await expect(
      asApi(a.ctx, (tx) => rawAppointment(tx, b, at(SUN, '13:00'))),
    ).rejects.toSatisfy(isRuleOrPolicyDenial);
    expect(await owner`select id from app.appointments where member_id = ${b.memberId}`).toHaveLength(before.length);
  });

  it('cross_branch_isolation', async () => {
    const b1 = await seedBranch();
    const b2 = await seedBranchIn(b1.orgId);
    const w1 = await world({ b: b1 });
    const w2 = await world({ b: b2 });
    await book(w1, at(SUN, '10:00'));
    const booking2 = await book(w2, at(SUN, '10:00'));

    await asApi(w1.ctx, async (tx) => {
      expect(await count(tx, 'select count(*)::int as n from app.appointments')).toBe(1);
      expect(await count(tx, `select count(*)::int as n from app.appointments where id = '${booking2}'`)).toBe(0);
      expect(await count(tx, `select count(*)::int as n from app.branches where id = '${b2.branchId}'`)).toBe(0);
      expect(await count(tx, 'select count(*)::int as n from app.branches')).toBe(1);
      for (const t of ['member_records', 'workout_packages', 'credit_ledger', 'provider_profiles', 'branch_opening_hours', 'availability_periods']) {
        expect(
          await count(tx, `select count(*)::int as n from app.${t} where branch_id <> '${b1.branchId}'`),
          t,
        ).toBe(0);
        expect(await count(tx, `select count(*)::int as n from app.${t}`), t).toBeGreaterThan(0);
      }
    });

    const typeInsert = (branchId: string) => (tx: postgres.TransactionSql) => tx`
      insert into app.appointment_types
        (organization_id, branch_id, kind, name_he, name_en, color, default_duration_minutes, enabled)
      values (${b1.orgId}, ${branchId}, 'trainer_session', 'x', 'x', '#000000', 60, true)`;
    await expectSqlState(asApi(w1.ctx, typeInsert(b2.branchId)), '42501');
    await expect(asApi(w1.ctx, typeInsert(b1.branchId))).resolves.toBeDefined();

    const upd = await asApi(w1.ctx, (tx) => tx`update app.appointments set color_snapshot = '#abcdef' where id = ${booking2}`);
    expect(upd.count).toBe(0);
    // a row of the own branch cannot be moved to the sibling branch
    await expectSqlState(
      asApi(w1.ctx, (tx) => tx`update app.appointment_types set branch_id = ${b2.branchId} where branch_id = ${b1.branchId}`),
      '42501',
    );
    // a booking aimed at the sibling branch's member never lands
    const before = await owner`select id from app.appointments where member_id = ${w2.memberId}`;
    await expect(asApi(w1.ctx, (tx) => rawAppointment(tx, w2, at(SUN, '13:00')))).rejects.toSatisfy(
      isRuleOrPolicyDenial,
    );
    expect(await owner`select id from app.appointments where member_id = ${w2.memberId}`).toHaveLength(before.length);
  });

  it('account_isolation', async () => {
    const x = await seedAccount();
    const y = await seedAccount();
    const sessions = new Map<string, string>(); // the account policies need a live session behind the actor
    const session = async (id: string) => void sessions.set(id, await seedSession(id));
    const method = (id: string) => owner`
      insert into app.account_auth_methods (account_id, provider_method_id, kind)
      values (${id}, ${'pm-' + randomUUID()}, 'passkey')`;
    const device = (id: string) => owner`
      insert into app.device_push_tokens
        (account_id, installation_id, platform, transport, token_ciphertext, token_fingerprint, permission_state)
      values (${id}, ${randomUUID()}, 'android', 'expo', ${randomBytes(48)}, ${randomBytes(32)}, 'granted')`;
    for (const id of [x, y]) {
      await session(id);
      await method(id);
      await device(id);
    }
    const ctx = (id: string): ApiContext => ({ orgId: randomUUID(), branchId: randomUUID(), actor: { ...ghost(), accountId: id, sessionId: sessions.get(id) ?? '' } });

    await asApi(ctx(x), async (tx) => {
      expect(await count(tx, 'select count(*)::int as n from app.app_accounts')).toBe(1);
      expect(await count(tx, `select count(*)::int as n from app.app_accounts where id = '${x}'`)).toBe(1);
      for (const t of ['session_access', 'account_auth_methods', 'device_push_tokens']) {
        expect(await count(tx, `select count(*)::int as n from app.${t}`), t).toBe(1);
        expect(await count(tx, `select count(*)::int as n from app.${t} where account_id <> '${x}'`), t).toBe(0);
      }
    });
    // the account context alone does not unlock tenant data
    await asApi(ctx(x), async (tx) => {
      expect(await count(tx, 'select count(*)::int as n from app.member_records')).toBe(0);
    });

    // another account's rows cannot be written or taken over
    await expectSqlState(
      asApi(ctx(x), (tx) => tx`
        insert into app.session_access (id, account_id, security_epoch, signed_in_at, phone_proof_revision, expires_at)
        values (${randomUUID()}, ${y}, 0, now(), 0, now() + interval '1 day')`),
      '42501',
    );
    // session_access has no UPDATE grant for the API at all: another account's row is refused outright
    await expectSqlState(
      asApi(ctx(x), (tx) => tx`update app.session_access set state = 'revoked' where account_id = ${y}`),
      '42501',
    );
    await expectSqlState(
      asApi(ctx(x), (tx) => tx`update app.device_push_tokens set account_id = ${y} where account_id = ${x}`),
      '42501',
    );
    const [yRow] = await owner`select state from app.session_access where account_id = ${y}`;
    expect(yRow?.['state']).toBe('valid');
    // and with no account context nothing of any account is visible
    expect(await asApi({ orgId: randomUUID(), branchId: randomUUID(), actor: ghost() }, (tx) => count(tx, 'select count(*)::int as n from app.app_accounts'))).toBe(0);
  });

  it('api_operations_are_account_scoped_and_fail_closed', async () => {
    const w = await world();
    const other = await seedAccount();
    const op = (accountId: string | null) => (tx: postgres.TransactionSql) => tx`
      insert into app.api_operations
        (organization_id, branch_id, account_id, request_principal_id, operation_kind, idempotency_key,
         request_hash, state, replay_until)
      values (${w.b.orgId}, ${w.b.branchId}, ${accountId}, ${randomUUID()}, 'test_command',
              ${'key-' + randomUUID()}, ${randomBytes(32)}, 'processing', now() + interval '1 day')`;
    await expect(asApi(w.ctx, op(w.ctx.actor.accountId))).resolves.toBeDefined();
    await expectSqlState(asApi(w.ctx, op(other)), '42501');
    await expectSqlState(asApi(w.ctx, op(null)), '42501');
    const mine = await asApi(w.ctx, (tx) => count(tx, 'select count(*)::int as n from app.api_operations'));
    expect(mine).toBe(1);
  });
});

describe('roles and grants', () => {
  it('no_delete_privilege', async () => {
    const w = await world();
    const id = await book(w, at(SUN, '10:00'));
    await expectSqlState(asApi(w.ctx, (tx) => tx`delete from app.appointments where id = ${id}`), '42501');
    expect(await statusOf(id)).toBe('confirmed');
  });

  const SECURITY_STATE_TABLES = ['session_access', 'app_accounts'];

  it('privilege_matrix_per_table_class', async () => {
    const rows = await asApiRaw(
      (tx) => tx`
        select c.relname::text as t,
               has_table_privilege('app_api', c.oid, 'SELECT') as sel,
               has_table_privilege('app_api', c.oid, 'INSERT') as ins,
               has_table_privilege('app_api', c.oid, 'UPDATE') as upd,
               has_table_privilege('app_api', c.oid, 'DELETE') as del,
               has_table_privilege('app_api', c.oid, 'TRUNCATE') as trunc,
               has_table_privilege('app_api', c.oid, 'REFERENCES') as refs,
               has_table_privilege('app_api', c.oid, 'TRIGGER') as trg
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'app' and c.relkind in ('r', 'p')`,
    );
    expect(rows.length).toBeGreaterThanOrEqual(42);
    for (const r of rows) {
      const t = r['t'] as string;
      if ((FUNCTION_ONLY as readonly string[]).includes(t)) {
        expect(r, t).toMatchObject({ sel: false, ins: false, upd: false, del: false, trunc: false, refs: false, trg: false });
        continue;
      }
      if ((GLOBAL_READ_ONLY as readonly string[]).includes(t)) {
        expect(r, t).toMatchObject({ sel: true, ins: false, upd: false, del: false, trunc: false, refs: false, trg: false });
        continue;
      }
      const appendOnly = (APPEND_ONLY as readonly string[]).includes(t);
      expect(r, t).toMatchObject({
        // D506: staff_members is readable by column only (the six contact columns are not)
        sel: t !== 'staff_members',
        // session and account rows are created by app.register_session only: no INSERT privilege at all
        ins: !SECURITY_STATE_TABLES.includes(t) && !(WORKER_WRITTEN as readonly string[]).includes(t),
        // session_access takes no UPDATE at all; app_accounts only on two columns (asserted below)
        // notification_inbox: column grant on read_at only (asserted below)
        upd:
          !appendOnly &&
          !SECURITY_STATE_TABLES.includes(t) &&
          t !== 'notification_inbox' &&
          !(COLUMN_GRANTED_UPDATE as readonly string[]).includes(t) &&
          !(WORKER_WRITTEN as readonly string[]).includes(t),
        del: (CONFIG_DELETABLE as readonly string[]).includes(t),
        trunc: false,
        refs: false,
        trg: false,
      });
    }
  });

  it('append_only_tables_reject_update_and_delete_by_privilege', async () => {
    const w = await world();
    await book(w, at(SUN, '10:00'));
    await expectSqlState(asApi(w.ctx, (tx) => tx`update app.credit_ledger set reason = 'edited'`), '42501');
    await expectSqlState(asApi(w.ctx, (tx) => tx`delete from app.credit_ledger`), '42501');
    await expectSqlState(
      asApi(w.ctx, (tx) => tx`update app.published_availability_windows set ends_at = ends_at`),
      '42501',
    );
    await expectSqlState(asApi(w.ctx, (tx) => tx`delete from app.audit_log`), '42501');
  });

  it('no_truncate_and_no_ddl', async () => {
    const w = await world();
    await expectSqlState(asApi(w.ctx, (tx) => tx`truncate app.appointments cascade`), '42501');
    await expectSqlState(asApi(w.ctx, (tx) => tx`create table app.rls_probe (a int)`), '42501');
    await expectSqlState(asApi(w.ctx, (tx) => tx`create table public.rls_probe (a int)`), '42501');
    await expectSqlState(asApi(w.ctx, (tx) => tx`drop table app.appointments`), '42501');
    await expectSqlState(asApi(w.ctx, (tx) => tx`alter table app.appointments disable row level security`), '42501');
    await expectSqlState(asApi(w.ctx, (tx) => tx`alter table app.appointments no force row level security`), '42501');
    await expectSqlState(
      asApi(w.ctx, (tx) => tx`create policy rls_probe on app.appointments for select using (true)`),
      '42501',
    );
    await expectSqlState(asApi(w.ctx, (tx) => tx`drop function app.ctx_org()`), '42501');
    const probe = await owner`select count(*)::int as n from pg_policies where policyname = 'rls_probe'`;
    expect(probe[0]?.['n']).toBe(0);
  });

  it('app_api_executes_app_functions_and_public_does_not', async () => {
    const rows = await asApiRaw(
      (tx) => tx`
        select p.proname::text as name, p.oid::regprocedure::text as sig,
               has_function_privilege('app_api', p.oid, 'EXECUTE') as api,
               has_function_privilege('anon', p.oid, 'EXECUTE') as anon,
               has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated,
               has_function_privilege('service_role', p.oid, 'EXECUTE') as service_role,
               exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                       where a.grantee = 0) as public_execute
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'app'
          -- range constructors (app.timerange) belong to their type and are owned by supabase_admin
          and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass
                          and d.objid = p.oid and d.deptype = 'i' and d.refclassid = 'pg_type'::regclass)`,
    );
    expect(rows.length).toBeGreaterThan(20);
    for (const r of rows) {
      // plan 31: the operator edits prices through functions granted to app_operator only (package-prices.test.ts)
      if (OPERATOR_ONLY_FUNCTIONS.includes(String(r['name']))) {
        expect(r, String(r['sig'])).toMatchObject({ api: false, anon: false, authenticated: false, service_role: false, public_execute: false });
        continue;
      }
      expect(r, String(r['sig'])).toMatchObject({
        api: true,
        anon: false,
        authenticated: false,
        service_role: false,
        public_execute: false,
      });
    }
  });

  it('app_schema_stays_unexposed', async () => {
    const [s] = await asApiRaw(
      (tx) => tx`
        select has_schema_privilege('anon', 'app', 'USAGE') as anon,
               has_schema_privilege('authenticated', 'app', 'USAGE') as authenticated,
               has_schema_privilege('service_role', 'app', 'USAGE') as service_role,
               has_schema_privilege('app_api', 'app', 'USAGE') as app_api,
               has_schema_privilege('app_api', 'app', 'CREATE') as app_api_create,
               exists (select 1 from aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a
                       where a.grantee = 0) as public_acl
        from pg_namespace n where n.nspname = 'app'`,
    );
    expect(s).toEqual({
      anon: false,
      authenticated: false,
      service_role: false,
      app_api: true,
      app_api_create: false,
      public_acl: false,
    });
    const tables = await asApiRaw(
      (tx) => tx`
        select c.relname::text as t from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'app' and c.relkind in ('r', 'p')
          and (has_table_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
            or has_table_privilege('authenticated', c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
            or has_table_privilege('service_role', c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER'))`,
    );
    expect(tables.map((r) => r['t'])).toEqual([]);
    // no column-level grants except the two preference columns of app_accounts, notification_inbox.read_at, customer_numbers.client_number (D286), the one column of a period and the three of a template the API sets (they would sidestep the
    // table-level matrix); security state is written by SECURITY DEFINER functions only
    const cols = await asApiRaw(
      (tx) => tx`select c.relname::text || '.' || a.attname::text as col
                 from pg_attribute a join pg_class c on c.oid = a.attrelid
                 join pg_namespace n on n.oid = c.relnamespace
                 where n.nspname = 'app' and a.attacl is not null
                   -- the worker's column grants are listed in worker-rls.test.ts
                   and exists (select 1 from aclexplode(a.attacl) x where x.grantee <> 'app_worker'::regrole)
                 order by 1`,
    );
    expect(cols.map((r) => r['col'])).toEqual([
      'app_accounts.form_of_address',
      'app_accounts.preferred_language',
      'availability_periods.override_mode',
      'availability_templates.explicitly_cleared',
      'availability_templates.initialized_from_hours_revision',
      'availability_templates.revision',
      'customer_numbers.client_number',
      'notification_inbox.read_at',
      'package_prices.price_minor',
      'package_prices.retired_at',
      // D506: SELECT on every column but the six contact columns (email, home address, birth date); the exact list is
      // asserted in staff-contact-barrier.test.ts
      'staff_members.account_id',
      'staff_members.created_at',
      'staff_members.display_name',
      'staff_members.first_name_en',
      'staff_members.first_name_he',
      'staff_members.form_of_address',
      'staff_members.gender',
      'staff_members.id',
      'staff_members.last_name_en',
      'staff_members.last_name_he',
      'staff_members.name_en',
      'staff_members.name_he',
      'staff_members.organization_id',
      'staff_members.phone_e164',
      'staff_members.staff_number',
      'staff_members.state',
      'staff_members.updated_at',
      'staff_members.version',
    ]);
    // the Data API is configured without the app schema
    const config = readFileSync(new URL('../../../supabase/config.toml', import.meta.url), 'utf8');
    const m = /^schemas\s*=\s*\[([^\]]*)\]/m.exec(config);
    expect(m).not.toBeNull();
    expect(m?.[1]).not.toMatch(/["']app["']/);
  });
});

describe('triggers run under app_api and still see the rows they read (Review Focus 1)', () => {
  it('api_role_can_book_with_context_and_fails_closed_without', async () => {
    const w = await world();
    const id = await book(w, at(SUN, '10:00'));
    expect(await statusOf(id)).toBe('confirmed');
    const [pkg] = await owner`select used from app.workout_packages where id = ${w.packageId}`;
    expect(pkg?.['used']).toBe(1);
    const consume = await asApi(w.ctx, (tx) => count(tx, `select count(*)::int as n from app.credit_ledger where appointment_id = '${id}' and entry_kind = 'consume'`));
    expect(consume).toBe(1);

    // role only: the member is invisible to the guard (MEMBER_INACTIVE) or the policy denies (42501)
    await expect(
      asApiRaw((tx) => rawAppointment(tx, w, at(SUN, '12:00'))),
    ).rejects.toSatisfy(isRuleOrPolicyDenial);
    // wrong tenant context fails closed the same way
    const stranger: ApiContext = { orgId: randomUUID(), branchId: randomUUID(), actor: ghost() };
    await expect(
      asApi(stranger, (tx) => rawAppointment(tx, w, at(SUN, '12:00'))),
    ).rejects.toSatisfy(isRuleOrPolicyDenial);
    const rows = await owner`select id from app.appointments where member_id = ${w.memberId}`;
    expect(rows).toHaveLength(1);
  });

  it('booking_guards_reject_for_the_right_reason_under_context', async () => {
    const inactive = await world({ active: false });
    await expectRule(book(inactive, at(SUN, '10:00')), 'MEMBER_INACTIVE');

    const w = await world();
    // Saturday 13:00-17:00 is the gap between the regular windows (fits_branch_hours reads the hours)
    await expectRule(book(w, at(SAT, '14:00')), 'OUTSIDE_BRANCH_HOURS');
    // 2027-01-10 is after the draft period (check_appointment_availability reads the period)
    await expectRule(book(w, at('2027-01-10', '10:00')), 'OUTSIDE_AVAILABILITY');
    // a consultant type on a trainer profile (check_appointment_provider_kind reads provider_profiles)
    const consultantType = await seedType(w.b, 'consultant_meeting');
    await expectRule(
      asApi(w.ctx, (tx) =>
        insertAppointment(tx, w.b, { ...w.book(at(SUN, '10:00')), typeId: consultantType, role: 'consultant' }),
      ),
      'PROVIDER_UNAVAILABLE',
    );
    // funding is checked at commit against the ledger (check_appointment_funding)
    await expectRule(
      asApi(w.ctx, (tx) => insertAppointment(tx, w.b, { ...w.book(at(SUN, '10:00')), role: 'trainer' })),
      'FUNDING_MISMATCH',
    );
    // used and ledger must reconcile at commit (check_package_ledger)
    await expectRule(
      asApi(w.ctx, (tx) => tx`update app.workout_packages set used = used + 1 where id = ${w.packageId}`),
      'LEDGER_MISMATCH',
    );
    // nothing of the failed attempts was kept
    expect(await owner`select id from app.appointments where member_id = ${w.memberId}`).toHaveLength(0);
  });

  it('a_move_is_rechecked_against_hours_and_availability_under_context', async () => {
    const w = await world();
    const id = await book(w, at(SAT, '09:00'));
    await expectRule(
      asApi(w.ctx, (tx) => tx`
        update app.appointments set starts_at = ${at(SAT, '14:00')}::timestamptz,
               ends_at = ${at(SAT, '15:00')}::timestamptz where id = ${id}`),
      'OUTSIDE_BRANCH_HOURS',
    );
    await expectRule(
      asApi(w.ctx, (tx) => tx`
        update app.appointments set starts_at = ${at('2027-01-10', '10:00')}::timestamptz,
               ends_at = ${at('2027-01-10', '11:00')}::timestamptz where id = ${id}`),
      'OUTSIDE_AVAILABILITY',
    );
    await expect(
      asApi(w.ctx, (tx) => tx`
        update app.appointments set starts_at = ${at(SAT, '10:00')}::timestamptz,
               ends_at = ${at(SAT, '11:00')}::timestamptz where id = ${id}`),
    ).resolves.toBeDefined();
  });

  it('appointment_outside_branch_hours_sees_hours_and_special_dates', async () => {
    const w = await world();
    const id = await book(w, at(SUN, '21:00'));
    const flag = () =>
      asApi(w.ctx, async (tx) => {
        const [r] = await tx`select app.appointment_outside_branch_hours(a) as flag from app.appointments a where a.id = ${id}`;
        return r?.['flag'] as boolean;
      });
    expect(await flag()).toBe(false);
    // the hours are shrunk through app_api itself (special-hours triggers read parent and windows)
    await asApi(w.ctx, async (tx) => {
      const sid = randomUUID();
      await tx`insert into app.branch_special_hours (id, organization_id, branch_id, local_date, closed)
               values (${sid}, ${w.b.orgId}, ${w.b.branchId}, ${SUN}, false)`;
      await tx`insert into app.branch_special_hour_windows
                 (organization_id, branch_id, special_hours_id, local_start, local_end)
               values (${w.b.orgId}, ${w.b.branchId}, ${sid}, '06:00', '20:00')`;
    });
    expect(await flag()).toBe(true);
    // D154: cancelling and unrelated updates still pass after the shrink
    await expect(
      asApi(w.ctx, (tx) => tx`update app.appointments set color_snapshot = '#112233' where id = ${id}`),
    ).resolves.toBeDefined();
    await cancelViaApi(w, id);
    expect(await statusOf(id)).toBe('cancelled');
    expect(await flag()).toBe(false);
  });

  it('special_hours_parent_check_counts_windows_under_context', async () => {
    const b = await seedBranch();
    const ctx: ApiContext = { orgId: b.orgId, branchId: b.branchId, actor: await managerActor(b) };
    const parent = (tx: postgres.TransactionSql, closed: boolean, date: string) => {
      const id = randomUUID();
      return tx`insert into app.branch_special_hours (id, organization_id, branch_id, local_date, closed)
                values (${id}, ${b.orgId}, ${b.branchId}, ${date}, ${closed})`.then(() => id);
    };
    const window = (tx: postgres.TransactionSql, id: string) => tx`
      insert into app.branch_special_hour_windows
        (organization_id, branch_id, special_hours_id, local_start, local_end)
      values (${b.orgId}, ${b.branchId}, ${id}, '10:00', '12:00')`;
    // open with a window commits; closed with a window and open without one are WINDOW_INVALID at commit
    await expect(
      asApi(ctx, async (tx) => window(tx, await parent(tx, false, '2026-11-02'))),
    ).resolves.toBeDefined();
    await expectRule(asApi(ctx, async (tx) => window(tx, await parent(tx, true, '2026-11-03'))), 'WINDOW_INVALID');
    await expectRule(asApi(ctx, async (tx) => void (await parent(tx, false, '2026-11-04'))), 'WINDOW_INVALID');
  });

  it('hours_edit_and_booking_serialize_on_the_guard_row_under_app_api', async () => {
    // booking by app_api: FOR SHARE on branch_pilot_settings must really lock (UPDATE privilege + policy)
    const w = await world();
    const c = connect();
    try {
      let release!: () => void;
      const hold = new Promise<void>((r) => (release = r));
      let held!: () => void;
      const ready = new Promise<void>((r) => (held = r));
      const holder = c
        .begin(async (tx) => {
          await tx`SET LOCAL ROLE app_api`;
          await applyApiContext(tx, w.ctx);
          await insertAppointment(tx, w.b, { ...w.book(at(SUN, '10:00')), role: 'trainer' });
          held();
          await hold;
          throw new Error('rollback');
        })
        .catch(() => undefined);
      await ready;
      await expectSqlState(
        owner.begin(async (tx) => {
          await tx`set local lock_timeout = '500ms'`;
          await tx`insert into app.branch_special_hours (organization_id, branch_id, local_date, closed)
                   values (${w.b.orgId}, ${w.b.branchId}, '2027-01-05', true)`;
        }),
        '55P03',
      );
      release();
      await holder;
    } finally {
      await c.end();
    }

    // hours edit by app_api: FOR NO KEY UPDATE on the same row blocks a concurrent booking
    const w2 = await world();
    const c2 = connect();
    try {
      let release!: () => void;
      const hold = new Promise<void>((r) => (release = r));
      let held!: () => void;
      const ready = new Promise<void>((r) => (held = r));
      const holder = c2
        .begin(async (tx) => {
          await tx`SET LOCAL ROLE app_api`;
          await applyApiContext(tx, w2.ctx);
          await tx`insert into app.branch_special_hours (organization_id, branch_id, local_date, closed)
                   values (${w2.b.orgId}, ${w2.b.branchId}, '2027-01-05', true)`;
          held();
          await hold;
          throw new Error('rollback');
        })
        .catch(() => undefined);
      await ready;
      await expectSqlState(
        owner.begin(async (tx) => {
          await tx`set local lock_timeout = '500ms'`;
          await insertAppointment(tx, w2.b, { ...w2.book(at(SUN, '10:00')), role: 'trainer' });
        }),
        '55P03',
      );
      release();
      await holder;
    } finally {
      await c2.end();
    }

    // the lock target is readable and lockable by app_api directly
    const rows = await asApi(w.ctx, (tx) => tx`
      select id from app.branch_pilot_settings
      where organization_id = ${w.b.orgId} and branch_id = ${w.b.branchId} for share`);
    expect(rows).toHaveLength(1);
    await expect(
      asApi(w.ctx, (tx) => tx`
        select id from app.branch_pilot_settings
        where organization_id = ${w.b.orgId} and branch_id = ${w.b.branchId} for no key update`),
    ).resolves.toHaveLength(1);
  });

  it('cancel_and_credit_return_pass_the_reversal_guard_under_context', async () => {
    const w = await world();
    const a = await book(w, at(SUN, '10:00'));
    const other = await book(w, at(SUN, '12:00'));
    const consumeOf = (appointmentId: string) =>
      asApi(w.ctx, async (tx) => {
        const [r] = await tx`select id from app.credit_ledger where appointment_id = ${appointmentId} and entry_kind = 'consume'`;
        return r?.['id'] as string;
      });
    const returnCredit = async (consumeId: string, appointmentId: string) => {
      const opId = await seedOperation(w.b);
      return asApi(w.ctx, async (tx) => {
        await tx`
          insert into app.credit_ledger
            (organization_id, branch_id, member_id, package_id, appointment_id, entry_kind, delta,
             reverses_entry_id, reason, actor_user_id, actor_staff_id, actor_role, operation_id)
          values (${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, ${w.packageId}, ${appointmentId},
                  'return', 1, ${consumeId}, 'cancelled', app.ctx_account(), app.actor_staff_id(),
                  coalesce(app.ctx_role(), 'trainer'), ${opId})`;
        await tx`update app.workout_packages set used = used - 1 where id = ${w.packageId}`;
      });
    };
    await cancelViaApi(w, other);
    // a return naming `other` that reverses the consume of `a` is a mismatch (check_ledger_reversal reads the ledger)
    await expectRule(returnCredit(await consumeOf(a), other), 'LEDGER_MISMATCH');
    await expect(returnCredit(await consumeOf(other), other)).resolves.toBeUndefined();
    const [pkg] = await owner`select used from app.workout_packages where id = ${w.packageId}`;
    expect(pkg?.['used']).toBe(1);
    // reactivation of a cancelled appointment is refused
    await expectRule(
      asApi(w.ctx, (tx) => tx`update app.appointments set status = 'confirmed', cancelled_at = null,
                              cancel_reason = null, cancel_return_credit = null where id = ${other}`),
      'APPOINTMENT_CANCELLED',
    );
  });

  it('credit_overrides_are_not_written_under_context_any_more', async () => {
    // plan 32 (D303) retired the zero-credit override: no insert policy, so even a manager's session is refused
    // (the override triggers still guard the rows the owner seeds; see hardening3.test.ts)
    const w = await world({ count: 1 });
    const managerId = await seedManager(w.b);
    await expectSqlState(
      asApi(w.ctx, async (tx) => {
        const id = await insertAppointment(tx, w.b, { ...w.book(at(SUN, '10:00')), role: 'trainer' });
        await tx`
          insert into app.credit_overrides
            (id, organization_id, branch_id, member_id, appointment_id, manager_staff_id, reason)
          values (${randomUUID()}, ${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, ${id}, ${managerId},
                  'goodwill exception')`;
      }),
      '42501',
    );
  });

  it('trainer_assignment_guard_reads_the_provider_profile_under_context', async () => {
    const w = await world();
    const consultant = await seedProvider(w.b, 'consultant');
    const assign = (staffId: string) =>
      asApi(w.ctx, (tx) => tx`
        insert into app.trainer_assignments
          (organization_id, branch_id, member_id, trainer_staff_id, valid_from, reason, actor_role)
        values (${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, ${staffId}, '2026-12-01T00:00:00Z'::timestamptz,
                'assignment', 'manager')`);
    await expectRule(assign(consultant.staffId), 'PROVIDER_UNAVAILABLE');
    await expect(assign(w.staffId)).resolves.toBeDefined();
    // closing the current assignment is an UPDATE; the row stays visible to its own branch only
    await expect(
      asApi(w.ctx, (tx) => tx`update app.trainer_assignments set valid_until = '2027-01-01T00:00:00Z'::timestamptz
                              where member_id = ${w.memberId}`),
    ).resolves.toBeDefined();
  });

  it('package_expiry_cannot_shrink_under_context', async () => {
    const w = await world();
    const b = w.b;
    const pkg = await seedPackage(b, w.memberId, { count: 2, expiresOn: '2027-06-30' });
    await expectRule(
      asApi(w.ctx, (tx) => tx`update app.workout_packages set expires_on = '2027-05-01' where id = ${pkg}`),
      'EXPIRY_NOT_EXTENDED',
    );
    await expect(
      asApi(w.ctx, (tx) => tx`update app.workout_packages set expires_on = '2027-07-31' where id = ${pkg}`),
    ).resolves.toBeDefined();
  });
});

describe('availability triggers under app_api', () => {
  async function apiPeriod(
    tx: postgres.TransactionSql,
    b: Branch,
    profileId: string,
    startsOn: string,
    kind: PeriodKind,
  ): Promise<string> {
    const s = periodSchedule({
      startsOn: Temporal.PlainDate.from(startsOn),
      kind,
      timeZone: 'Asia/Jerusalem',
    });
    const id = randomUUID();
    await tx`
      insert into app.availability_periods
        (id, organization_id, branch_id, provider_profile_id, period_kind, starts_on, ends_on,
         locks_at, lock_reminder_at)
      values (${id}, ${b.orgId}, ${b.branchId}, ${profileId}, ${kind}, ${s.startsOn.toString()},
              ${s.endsOn.toString()}, ${s.locksAt.toString()}, ${s.lockReminderAt.toString()})`;
    return id;
  }

  it('period_kind_check_reads_the_provider', async () => {
    const b = await seedBranch();
    const trainer = await seedProvider(b, 'trainer');
    const consultant = await seedProvider(b, 'consultant');
    // D186: app_api no longer creates periods; the worker does, so the kind check is exercised through its role
    const run = (profileId: string, startsOn: string, kind: PeriodKind) =>
      withWorker((tx) => apiPeriod(tx, b, profileId, startsOn, kind));

    await expect(run(trainer.profileId, SUN, 'weekly')).resolves.toBeTypeOf('string');
    // D183: a weekly_ahead period for a trainer, and a weekly one for a consultant (check_period_kind reads the profile)
    await expectRule(run(trainer.profileId, '2027-01-10', 'weekly_ahead'), 'INVALID_REQUEST');
    await expectRule(run(consultant.profileId, '2027-01-10', 'weekly'), 'INVALID_REQUEST');
    await expect(run(consultant.profileId, SUN, 'weekly_ahead')).resolves.toBeTypeOf('string');
  });

  it('period_lock_guard_sees_the_period_and_locks_it_for_share', async () => {
    const b = await seedBranch();
    const { profileId } = await seedProvider(b, 'trainer');
    const draft = await seedPeriod(b, profileId, SUN);
    const past = await seedPeriod(b, profileId, '2026-01-04'); // lock instant long gone
    const locked = await seedPeriod(b, profileId, '2027-01-10', { state: 'published_locked' });
    const ctx: ApiContext = { orgId: b.orgId, branchId: b.branchId, actor: await managerActor(b) };
    const override = (periodId: string, offset = 1) =>
      asApi(ctx, (tx) => tx`
        insert into app.availability_override_windows
          (organization_id, branch_id, period_id, day_offset, local_start, local_end)
        values (${b.orgId}, ${b.branchId}, ${periodId}, ${offset}, '09:00', '12:00')`);

    await expect(override(draft)).resolves.toBeDefined(); // FOR SHARE on availability_periods succeeds
    await expectRule(override(past), 'PERIOD_LOCKED');
    await expectRule(override(locked), 'PERIOD_LOCKED');
    await expectSqlState(override(draft, 7), '23514'); // the day_offset CHECK caps both kinds at 6
    await expectRule(
      asApi(ctx, (tx) => tx`update app.availability_periods set override_mode = 'replace' where id = ${past}`),
      'PERIOD_LOCKED',
    );
    // H3: a published_locked period is immutable. app_api no longer sees it for UPDATE at all (drafts only) and cannot
    // write the state column; the trigger guard still refuses the owner connection.
    await expectSqlState(asApi(ctx, (tx) => tx`update app.availability_periods set state = 'draft' where id = ${locked}`), '42501');
    await expectRule(owner`update app.availability_periods set state = 'draft' where id = ${locked}`, 'PERIOD_LOCKED');
    // H2: an override cannot leave a locked period. app_api has no UPDATE on override windows; the guard fires for the owner.
    const [moved] = await owner`select id from app.availability_override_windows where period_id = ${draft} limit 1`;
    await expectSqlState(
      asApi(ctx, (tx) => tx`update app.availability_override_windows set period_id = ${locked} where id = ${moved?.['id'] as string}`),
      '42501',
    );
    await expectRule(
      owner`update app.availability_override_windows set period_id = ${locked} where id = ${moved?.['id'] as string}`,
      'PERIOD_LOCKED',
    );
  });

  it('kind_guards_see_their_children_under_context', async () => {
    const b = await seedBranch();
    const consultant = await seedProvider(b, 'consultant');
    const trainer = await seedProvider(b, 'trainer');
    const period = await seedPeriod(b, consultant.profileId, SUN);
    const ctx: ApiContext = { orgId: b.orgId, branchId: b.branchId, actor: await managerActor(b) };

    // re-pointing a weekly_ahead period at a trainer: app_api cannot write the column at all any more; the kind
    // guard (check_period_kind reads the profile) still refuses the owner connection
    await expectSqlState(
      asApi(ctx, (tx) => tx`
        update app.availability_periods set provider_profile_id = ${trainer.profileId} where id = ${period}`),
      '42501',
    );
    await expectRule(
      owner`update app.availability_periods set provider_profile_id = ${trainer.profileId} where id = ${period}`,
      'INVALID_REQUEST',
    );
    // commit A guard: provider_kind cannot change while a period references the profile
    await expectRule(
      asApi(ctx, (tx) => tx`update app.provider_profiles set provider_kind = 'trainer' where id = ${consultant.profileId}`),
      'INVALID_REQUEST',
    );
    // a profile nothing references can change kind
    const spare = await seedProvider(b, 'trainer');
    await expect(
      asApi(ctx, (tx) => tx`update app.provider_profiles set provider_kind = 'consultant' where id = ${spare.profileId}`),
    ).resolves.toBeDefined();
  });

  it('published_window_check_reads_period_provider_and_branch_under_context', async () => {
    const b = await seedBranch();
    const { profileId, staffId } = await seedProvider(b, 'trainer');
    const period = await seedPeriod(b, profileId, SUN, { state: 'published_locked' });
    const stranger = await seedProvider(b, 'trainer');
    const ctx: ApiContext = { orgId: b.orgId, branchId: b.branchId, actor: await managerActor(b) };
    const window = (provider: string, from: string, to: string) =>
      asApi(ctx, (tx) => tx`
        insert into app.published_availability_windows
          (organization_id, branch_id, period_id, provider_staff_id, starts_at, ends_at)
        values (${b.orgId}, ${b.branchId}, ${period}, ${provider}, ${from}::timestamptz, ${to}::timestamptz)`);
    await expect(window(staffId, at('2027-01-04', '08:00'), at('2027-01-04', '12:00'))).resolves.toBeDefined();
    await expectRule(window(staffId, at('2027-01-02', '23:00'), at('2027-01-03', '02:00')), 'INVALID_REQUEST');
    await expectRule(window(stranger.staffId, at('2027-01-05', '08:00'), at('2027-01-05', '12:00')), 'INVALID_REQUEST');
  });
});

describe('context does not leak (Review Focus 2)', () => {
  it('context_does_not_survive_commit_on_same_connection', async () => {
    const w = await world();
    await book(w, at(SUN, '10:00'));
    const c = connect();
    try {
      const probe = async () => {
        const [s] = await c`
          select current_setting('app.org_id', true) as org, current_setting('app.branch_id', true) as branch,
                 current_setting('app.account_id', true) as account, current_user::text as who`;
        return s;
      };
      for (const outcome of ['commit', 'rollback'] as const) {
        const [pid1] = await c`select pg_backend_pid() as pid`;
        try {
          await c.begin(async (tx) => {
            await tx`SET LOCAL ROLE app_api`;
            await applyApiContext(tx, w.ctx);
            // inside the transaction the context is live and rows are visible
            expect(await count(tx, 'select count(*)::int as n from app.appointments')).toBe(1);
            if (outcome === 'rollback') throw new Error('rollback');
          });
        } catch (e) {
          if (outcome !== 'rollback') throw e;
        }
        const [pid2] = await c`select pg_backend_pid() as pid`;
        expect(pid2?.['pid']).toBe(pid1?.['pid']); // the very same pooled connection
        const after = await probe();
        for (const key of ['org', 'branch', 'account'] as const) {
          expect(after?.[key] ?? '', `${outcome}:${key}`).toBe('');
        }
        expect(after?.['who']).not.toBe('app_api');
        // the next request on this connection: role only, no context -> zero rows
        const rows = await c.begin(async (tx) => {
          await tx`SET LOCAL ROLE app_api`;
          return count(tx, 'select count(*)::int as n from app.appointments');
        });
        expect(rows, outcome).toBe(0);
      }
    } finally {
      await c.end();
    }
  });
});

/** True for a business-rule rejection or an RLS denial: the booking did not go through. */
function isRuleOrPolicyDenial(e: unknown): boolean {
  const err = e as { code?: string; message?: string };
  return err.code === '42501' || (err.code === 'P0001' && err.message === 'MEMBER_INACTIVE');
}
