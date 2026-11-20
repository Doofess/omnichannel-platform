import { STAFF_ROLES, type StaffRole } from '@omni/booking-domain';
import type postgres from 'postgres';
import { maskPhone } from './phone.js';
import type { HoursRow, SetupSpec } from './spec.js';

/** The first manager: an E.164 phone (already normalised) and a display name. */
export type Manager = { phone: string; name: string };

/** One line of the report: what a run created, found equal, found different (and left alone) or linked. */
export type Step = { kind: 'create' | 'keep' | 'differs' | 'link'; what: string };

class DryRun extends Error {}

type Tx = postgres.TransactionSql;

/**
 * Creates the organization, branch, pilot settings, default prices, profile, regular hours and the first manager
 * (D094: seeded directly, as an invited staff row with a manager grant that links when the person verifies the phone).
 * One transaction; with `apply: false` it rolls back, so the dry run and the real run are the same code. Existing rows
 * are never changed: they are reported as `keep` or `differs`. Must run as the database owner. `operatorId` is the
 * operator's id (D369), recorded in the audit row.
 */
export async function runSetup(
  sql: postgres.Sql,
  spec: SetupSpec,
  manager: Manager,
  opts: { apply: boolean; operatorId: string },
): Promise<Step[]> {
  const steps: Step[] = [];
  try {
    await sql.begin(async (tx) => {
      const [who] = await tx<{ u: string }[]>`select session_user::text as u`;
      if (who?.u !== 'postgres') throw new Error('NOT_OWNER');
      await organization(tx, spec, steps);
      await branch(tx, spec, steps);
      await pilotSettings(tx, spec, steps);
      await prices(tx, spec, steps);
      await profile(tx, spec, steps);
      await hours(tx, spec, steps);
      await firstManager(tx, spec, manager, opts.operatorId, steps);
      if (!opts.apply) throw new DryRun();
    });
  } catch (e) {
    if (!(e instanceof DryRun)) throw e;
  }
  return steps;
}

/**
 * `madeUp` (D448): the spec holds made-up details, so the record found is the real one on staging, which the public API
 * can read: the line then names the fields that differ and never shows what the record holds.
 */
function compare(
  steps: Step[],
  what: string,
  found: Record<string, unknown>,
  wanted: Record<string, unknown>,
  madeUp: boolean,
): void {
  const diff = Object.keys(wanted).filter((k) => found[k] !== wanted[k]);
  if (diff.length === 0) steps.push({ kind: 'keep', what });
  else if (madeUp) steps.push({ kind: 'differs', what: `${what}: ${diff.join(', ')} differ (values not shown)` });
  else steps.push({ kind: 'differs', what: `${what}: ${diff.map((k) => `${k} is ${JSON.stringify(found[k])}`).join(', ')}` });
}

async function organization(tx: Tx, spec: SetupSpec, steps: Step[]): Promise<void> {
  const what = `organization ${spec.orgName} (${spec.orgId})`;
  const [row] = await tx<{ name: string }[]>`select name from app.organizations where id = ${spec.orgId}`;
  if (row === undefined) {
    await tx`insert into app.organizations (id, name) values (${spec.orgId}, ${spec.orgName})`;
    steps.push({ kind: 'create', what });
  } else compare(steps, what, row, { name: spec.orgName }, spec.madeUp === true);
}

async function branch(tx: Tx, spec: SetupSpec, steps: Step[]): Promise<void> {
  const what = `branch ${spec.nameEn} (${spec.branchId})`;
  const [row] = await tx<{ organization_id: string; name_he: string; name_en: string | null; timezone: string; whatsapp_phone_e164: string }[]>`
    select organization_id::text, name_he, name_en, timezone, whatsapp_phone_e164 from app.branches where id = ${spec.branchId}`;
  if (row === undefined) {
    await tx`
      insert into app.branches (id, organization_id, name_he, name_en, timezone, whatsapp_phone_e164)
      values (${spec.branchId}, ${spec.orgId}, ${spec.nameHe}, ${spec.nameEn}, ${spec.timezone}, ${spec.whatsapp})`;
    steps.push({ kind: 'create', what });
  } else {
    compare(steps, what, row, {
      organization_id: spec.orgId,
      name_he: spec.nameHe,
      name_en: spec.nameEn,
      timezone: spec.timezone,
      whatsapp_phone_e164: spec.whatsapp,
    }, spec.madeUp === true);
  }
}

async function pilotSettings(tx: Tx, spec: SetupSpec, steps: Step[]): Promise<void> {
  const rows = await tx`select 1 from app.branch_pilot_settings where branch_id = ${spec.branchId}`;
  if (rows.length === 0) {
    await tx`insert into app.branch_pilot_settings (organization_id, branch_id) values (${spec.orgId}, ${spec.branchId})`;
    steps.push({ kind: 'create', what: 'branch pilot settings' });
  } else steps.push({ kind: 'keep', what: 'branch pilot settings' });
}

async function prices(tx: Tx, spec: SetupSpec, steps: Step[]): Promise<void> {
  // Inserts the Landmark defaults only when the branch has no price rows at all (owner-only function). Managers edit
  // prices in the app, so an existing list is only checked for presence, and the line says so.
  const [r] = await tx<{ n: number }[]>`select app.seed_default_prices(${spec.branchId}) as n`;
  const n = r?.n ?? 0;
  steps.push(
    n > 0
      ? { kind: 'create', what: `default prices (${n} rows)` }
      : { kind: 'keep', what: 'price list (present, not compared with the defaults)' },
  );
}

async function profile(tx: Tx, spec: SetupSpec, steps: Step[]): Promise<void> {
  const [row] = await tx<{ address_he: string; address_en: string }[]>`
    select address_he, address_en from app.branch_profiles where branch_id = ${spec.branchId}`;
  if (row === undefined) {
    await tx`
      insert into app.branch_profiles (organization_id, branch_id, address_he, address_en)
      values (${spec.orgId}, ${spec.branchId}, ${spec.addressHe}, ${spec.addressEn})`;
    steps.push({ kind: 'create', what: 'branch profile (address)' });
  } else compare(steps, 'branch profile (address)', row, { address_he: spec.addressHe, address_en: spec.addressEn }, spec.madeUp === true);
}

const byDayAndStart = (a: HoursRow, b: HoursRow) => a.weekday - b.weekday || a.start.localeCompare(b.start);

async function hours(tx: Tx, spec: SetupSpec, steps: Step[]): Promise<void> {
  const found = await tx<HoursRow[]>`
    select weekday, to_char(local_start, 'HH24:MI') as start, to_char(local_end, 'HH24:MI') as end
      from app.branch_opening_hours where branch_id = ${spec.branchId}`;
  const wanted = [...spec.hours].sort(byDayAndStart);
  if (found.length === 0) {
    for (const h of wanted) {
      await tx`
        insert into app.branch_opening_hours (organization_id, branch_id, weekday, local_start, local_end)
        values (${spec.orgId}, ${spec.branchId}, ${h.weekday}, ${h.start}::time, ${h.end}::time)`;
    }
    steps.push({ kind: 'create', what: `regular hours (${wanted.length} windows)` });
    return;
  }
  const key = (rows: readonly HoursRow[]) => JSON.stringify([...rows].sort(byDayAndStart).map((h) => [h.weekday, h.start, h.end]));
  steps.push(
    key(found) === key(wanted)
      ? { kind: 'keep', what: 'regular hours' }
      : { kind: 'differs', what: `regular hours: ${found.length} windows set by a manager, left as they are` },
  );
}

const byRank = (a: string, b: string): number => STAFF_ROLES.indexOf(a as StaffRole) - STAFF_ROLES.indexOf(b as StaffRole);

/** The staff row as the API audits it: its state, its live roles at the branch in rank order, and its staff number. */
async function snapshot(tx: Tx, spec: SetupSpec, staffId: string): Promise<{ state: string; roles: string[]; staffNumber: number }> {
  const [row] = await tx<{ state: string; staff_number: number; roles: string[] }[]>`
    select sm.state, sm.staff_number,
           coalesce(array_agg(g.role) filter (where g.role is not null), '{}'::text[]) as roles
      from app.staff_members sm
      left join app.staff_role_grants g
        on g.staff_id = sm.id and g.branch_id = ${spec.branchId} and g.revoked_at is null
     where sm.id = ${staffId}
     group by sm.state, sm.staff_number`;
  return { state: row!.state, roles: [...row!.roles].sort(byRank), staffNumber: row!.staff_number };
}

async function firstManager(tx: Tx, spec: SetupSpec, manager: Manager, operatorId: string, steps: Step[]): Promise<void> {
  const masked = maskPhone(manager.phone);
  // The per-phone advisory lock comes first, as on every phone path (the API's staff create takes the same lock).
  await tx`select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone:' || ${manager.phone}::text, 0))`;

  let [staff] = await tx<{ id: string; state: string; display_name: string }[]>`
    select id::text, state, display_name from app.staff_members
     where organization_id = ${spec.orgId} and phone_e164 = ${manager.phone} for update`;
  if (staff?.state === 'disabled') {
    steps.push({ kind: 'differs', what: `staff member ${masked} is disabled, left as it is` });
    return;
  }

  // Any manager grant at the branch, live or revoked, means the first manager was set up before: a re-run never
  // gives back a role revoked in the app, and a changed phone never adds a second manager.
  const managers = await tx<{ staff_id: string; live: boolean; can_write: boolean }[]>`
    select staff_id::text, revoked_at is null as live, can_write from app.staff_role_grants
     where organization_id = ${spec.orgId} and branch_id = ${spec.branchId} and role = 'manager'`;
  const own = managers.filter((g) => g.staff_id === staff?.id);
  if (own.length === 0 && managers.length > 0) {
    steps.push({ kind: 'differs', what: `the branch already has a manager; none created for ${masked}` });
    return;
  }

  const created = staff === undefined;
  if (staff === undefined) {
    [staff] = await tx<{ id: string; state: string; display_name: string }[]>`
      insert into app.staff_members (organization_id, display_name, state, phone_e164)
      values (${spec.orgId}, ${manager.name}, 'invited', ${manager.phone})
      returning id::text, state, display_name`;
    steps.push({ kind: 'create', what: `manager ${manager.name} (${masked}), invited` });
  } else compare(steps, `staff member ${masked}`, staff, { display_name: manager.name }, spec.madeUp === true);
  const staffId = staff!.id;

  const live = own.find((g) => g.live);
  let audit: { action: 'staff.create' | 'staff.roles'; before: { state: string; roles: string[] } | null } | null = null;
  if (live === undefined && own.length > 0) {
    steps.push({ kind: 'differs', what: `manager grant for ${masked} was revoked in the app, left as it is` });
  } else if (live === undefined) {
    const before = created ? null : await snapshot(tx, spec, staffId);
    await tx`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${spec.orgId}, ${spec.branchId}, ${staffId}, 'manager', true, true)`;
    // An existing row's version moves, as on the API's role change, so a client holding the old version reloads.
    if (!created) await tx`update app.staff_members set updated_at = pg_catalog.now() where id = ${staffId}`;
    steps.push({ kind: 'create', what: `manager grant for ${masked} at ${spec.nameEn}` });
    audit = { action: created ? 'staff.create' : 'staff.roles', before: before && { state: before.state, roles: before.roles } };
  } else if (live.can_write) {
    steps.push({ kind: 'keep', what: `manager grant for ${masked}` });
  } else {
    steps.push({ kind: 'differs', what: `manager grant for ${masked} is read-only, left as it is` });
  }

  // Someone who already verified this phone is linked now, as the API does at staff create.
  const accounts = await tx<{ id: string }[]>`
    select id::text from app.app_accounts where verified_phone_e164 = ${manager.phone} and access_state = 'enabled'`;
  for (const a of accounts) {
    const [r] = await tx<{ n: number }[]>`select app.link_staff_rows(${a.id}, ${manager.phone}, ${spec.orgId}) as n`;
    if ((r?.n ?? 0) > 0) steps.push({ kind: 'link', what: `manager ${masked} linked to their verified account` });
  }

  if (audit === null) return;
  // Written after the link, so it records the row as it ended up, in the API's shape (admin.ts), without the phone.
  const after = await snapshot(tx, spec, staffId);
  const afterJson = created
    ? { state: after.state, roles: after.roles, staff_number: after.staffNumber }
    : { state: after.state, roles: after.roles };
  await tx`
    insert into app.audit_log
      (organization_id, branch_id, subject_kind, subject_id, action, actor_role, actor_operator_id,
       before_redacted, after_redacted, reason)
    values (${spec.orgId}, ${spec.branchId}, 'staff', ${staffId}, ${audit.action}, 'operator', ${operatorId},
            ${audit.before === null ? null : JSON.stringify(audit.before)}::text::jsonb,
            ${JSON.stringify(afterJson)}::text::jsonb,
            'branch-setup (D094)')`;
}
