import { randomUUID } from 'node:crypto';
import {
  isBirthDate,
  type CreateStaffBody,
  type DeactivateStaffBody,
  type StaffRolesBody,
  type StaffRow,
  type UpdateStaffDetailsBody,
  type UpdateStaffNamesBody,
} from '@omni/api-contract';
import { DomainError, STAFF_ROLES, isManagerFamily, mayGrant, type StaffRole } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import type { Temporal } from 'temporal-polyfill';
import type { ActorContext, Tx } from '../db/client.js';
import { pgConstraint, pgSqlState } from '../http/problem.js';
import { checkedNames } from '../members/names.js';
import { whoIs, type Who } from '../members/status.js';

// Staff administration (plan 30, Task 7; D137, D297, D298, D307). Everything here runs in the caller's transaction as
// app_api. The API checks the permission and the granting rule first; the row policies and the two guard triggers on
// staff_members (phone, ceiling) are the backstop, and a refusal they raise is a bug in this file.
//
// Write order around guard_staff_member_ceiling, which judges every UPDATE of a staff row by the grants live at that
// moment (a person with grants only in another branch is out of reach):
//   adding grants:   insert the grant rows first, then update the staff row (version bump, state);
//   removing grants: update the staff row first (bump) while this branch's grants are live, then revoke, then, only when
//                    no live grant is left anywhere, a second update that sets `disabled`.

/** The unique index on (organization, staff phone); a 23505 that names it is a phone taken by a concurrent create. */
export const STAFF_PHONE_KEY = 'staff_members_org_phone_key';

type StaffState = 'invited' | 'active' | 'disabled';
type StaffRecord = { id: string; state: StaffState; account_id: string | null; version: number };

/** The acting role as a staff role. Callers have passed requirePermission('staff.admin'), which no other role holds. */
const staffRoleOf = (actor: ActorContext): StaffRole => actor.role as StaffRole;

const unique = <T>(values: readonly T[]): T[] => [...new Set(values)];
const byRank = (a: string, b: string): number => STAFF_ROLES.indexOf(a as StaffRole) - STAFF_ROLES.indexOf(b as StaffRole);

/** D297: every role the actor adds must be one they may grant, else ROLE_GRANT_FORBIDDEN. Pure; runs before any write. */
export function assertMayGrantAll(actor: ActorContext, roles: readonly StaffRole[]): void {
  for (const role of roles) if (!mayGrant(staffRoleOf(actor), role)) throw new DomainError('ROLE_GRANT_FORBIDDEN');
}

type RowSet = {
  staff_id: string;
  staff_number: number;
  display_name: string;
  name_he: string | null;
  name_en: string | null;
  phone_e164: string | null;
  state: string;
  version: number;
  gender: string | null;
  birth_date: string | null;
  email: string | null;
  home_address: string | null;
  role: string | null;
};

/**
 * Staff rows with their live roles in the branch of the path. `listed` keeps only people holding at least one live
 * grant here (the list); otherwise the named person is returned even with no role left (after a deactivation).
 */
async function loadRows(tx: Tx, staffId: string | null): Promise<StaffRow[]> {
  const rows = await tx.execute<RowSet>(sql`
    select sm.id::text as staff_id, sm.staff_number, app.shown_name(sm.name_he, sm.name_en) as display_name, sm.name_he, sm.name_en, sm.phone_e164, sm.state, sm.version::int as version,
           sm.gender, sm.birth_date::text as birth_date, sm.email, sm.home_address, g.role
    from app.staff_members sm
    ${staffId === null ? sql`join` : sql`left join`} app.staff_role_grants g
      on g.organization_id = sm.organization_id and g.staff_id = sm.id and g.branch_id = app.ctx_branch()
         and g.revoked_at is null
    where sm.organization_id = app.ctx_org() ${staffId === null ? sql`` : sql`and sm.id = ${staffId}::uuid`}
    order by sm.staff_number, sm.id`);
  const out = new Map<string, StaffRow>();
  for (const r of rows) {
    let row = out.get(r.staff_id);
    if (row === undefined) {
      row = {
        staff_id: r.staff_id,
        staff_number: r.staff_number,
        display_name: r.display_name,
        ...(r.name_he === null ? {} : { name_he: r.name_he }),
        ...(r.name_en === null ? {} : { name_en: r.name_en }),
        phone_e164: r.phone_e164,
        state: r.state,
        roles: [],
        version: r.version,
        gender: r.gender,
        birth_date: r.birth_date,
        email: r.email,
        home_address: r.home_address,
      };
      out.set(r.staff_id, row);
    }
    if (r.role !== null) row.roles.push(r.role);
  }
  const result = [...out.values()];
  for (const row of result) row.roles.sort(byRank);
  return result;
}

async function loadRow(tx: Tx, staffId: string): Promise<StaffRow> {
  const [row] = await loadRows(tx, staffId);
  if (row === undefined) throw new DomainError('NOT_FOUND');
  return row;
}

/** `GET /staff`: the staff with a live grant in the branch, by staff number. */
export async function listStaff(tx: Tx, actor: ActorContext): Promise<StaffRow[]> {
  await whoIs(tx, actor, 'staff.admin');
  return loadRows(tx, null);
}

async function liveRolesHere(tx: Tx, staffId: string): Promise<StaffRole[]> {
  const rows = await tx.execute<{ role: string }>(sql`
    select g.role from app.staff_role_grants g
    where g.organization_id = app.ctx_org() and g.branch_id = app.ctx_branch() and g.staff_id = ${staffId}::uuid
      and g.revoked_at is null`);
  return rows.map((r) => r.role as StaffRole).sort(byRank);
}

/**
 * Takes the staff member's locks in the documented order (the phone advisory lock, the account row, then the staff row;
 * issue #164) before `lockStaff` locks the row. A write that reaches a trigger (the form-of-address follow of a gender
 * change, the phone-kind guard of a revive) would otherwise meet app.set_my_details and the phone attach in the reverse
 * order. A person whose phone or account moved meanwhile raises SQLSTATE 40001, and the routes run the transaction again (retryTransientDb).
 */
async function lockStaffInOrder(tx: Tx, staffId: string): Promise<void> {
  await tx.execute(sql`select app.lock_staff_in_order(${staffId}::uuid)`);
}

/** The staff row, locked. An unknown id is NOT_FOUND. */
async function lockStaff(tx: Tx, staffId: string): Promise<StaffRecord> {
  const rows = await tx.execute<StaffRecord>(sql`
    select id::text as id, state, account_id::text as account_id, version::int as version
    from app.staff_members where organization_id = app.ctx_org() and id = ${staffId}::uuid for update`);
  if (rows[0] === undefined) throw new DomainError('NOT_FOUND');
  return rows[0];
}

/**
 * The person is within the actor's reach (D297 scope) and not above their rank. `inBranch` is false for the create path,
 * where a person with grants only in another branch is exactly who a known phone brings in.
 */
async function assertReach(tx: Tx, staffId: string, inBranch: boolean): Promise<void> {
  const reach = await tx.execute<{ in_branch: boolean; outranks: boolean }>(sql`
    select app.staff_in_actor_branch(${staffId}::uuid) as in_branch, app.staff_outranks_actor(${staffId}::uuid) as outranks`);
  // A person with live grants only in other branches is not this branch's to administer: they do not exist here.
  if (inBranch && reach[0]?.in_branch !== true) throw new DomainError('NOT_FOUND');
  // RLS hides their grants in other branches, so the rank check is the database's, asked before any write.
  if (reach[0]?.outranks === true) throw new DomainError('ROLE_GRANT_FORBIDDEN');
}

async function insertGrants(tx: Tx, who: Who, staffId: string, roles: readonly string[]): Promise<void> {
  // can_read and can_write are true for every role: they are what every grant in use carries, and an actor needs a
  // writable grant to hold any permission (app.actor_can).
  for (const role of roles) {
    await tx.execute(sql`
      insert into app.staff_role_grants
        (organization_id, branch_id, staff_id, role, can_read, can_write, granted_by_account_id)
      values (${who.org}::uuid, ${who.branch}::uuid, ${staffId}::uuid, ${role}, true, true, app.ctx_account())`);
  }
}

/** Revokes the named live grants of this branch, never deletes. A policy that hides one of them is FORBIDDEN. */
async function revokeGrants(tx: Tx, staffId: string, roles: readonly string[]): Promise<void> {
  for (const role of roles) {
    const done = await tx.execute<{ id: string }>(sql`
      update app.staff_role_grants set revoked_at = now()
      where organization_id = app.ctx_org() and branch_id = app.ctx_branch() and staff_id = ${staffId}::uuid
        and role = ${role} and revoked_at is null
      returning id::text as id`);
    if (done.length !== 1) throw new DomainError('ROLE_GRANT_FORBIDDEN');
  }
}

/** Touches the staff row: the version bump, and a disabled person returns (D307 in reverse). */
async function bumpAndRevive(tx: Tx, staffId: string): Promise<void> {
  await tx.execute(sql`
    update app.staff_members
       set updated_at = now(),
           state = case when state = 'disabled' then case when account_id is null then 'invited' else 'active' end
                        else state end
     where id = ${staffId}::uuid`);
}

/** After a removal: no live grant left in any branch means `disabled`. The trigger allows it, nothing is live. */
async function disableIfNoGrantLeft(tx: Tx, staffId: string): Promise<void> {
  const left = await tx.execute<{ any: boolean }>(sql`select app.staff_has_live_grant(${staffId}::uuid) as any`);
  if (left[0]?.any === true) return;
  await tx.execute(sql`update app.staff_members set state = 'disabled' where id = ${staffId}::uuid and state <> 'disabled'`);
}

async function audit(
  tx: Tx,
  actor: ActorContext,
  who: Who,
  a: { staffId: string; action: string; before: unknown; after: unknown; reason: string | null; operationId: string },
): Promise<void> {
  await tx.execute(sql`
    insert into app.audit_log
      (organization_id, branch_id, subject_kind, subject_id, action, actor_user_id, actor_staff_id, actor_role,
       actor_session_id, operation_id, before_redacted, after_redacted, reason)
    values (${who.org}::uuid, ${who.branch}::uuid, 'staff', ${a.staffId}::uuid, ${a.action},
            app.ctx_account(), ${who.staffId}::uuid, ${actor.role}, app.ctx_session(), ${a.operationId}::uuid,
            ${JSON.stringify(a.before)}::text::jsonb, ${JSON.stringify(a.after)}::text::jsonb, ${a.reason})`);
}

const snapshot = (row: StaffRow) => ({ state: row.state, roles: row.roles });

/**
 * D306: an account that has already verified the phone is linked to the staff row now (the row turns `active`). Runs after
 * the grants are written, in the same transaction. The database function checks staff.admin, limits the link to this
 * organization's `invited` rows and raises STAFF_PHONE_TAKEN, which rolls the whole create back, when a row with the phone
 * belongs to another account.
 */
async function linkVerifiedAccount(tx: Tx, phone: string): Promise<void> {
  await tx.execute(sql`select app.link_staff_for_phone(${phone}) as linked`);
}

/**
 * Invites a person, or, when the organization already has a staff member with that phone, adds the requested grants to
 * them in this branch and returns them as they are (their name and form of address stay). The caller has checked
 * staff.admin and mayGrant for every role. Status 201 for a new person, 200 for an existing one.
 */
export async function createStaff(
  tx: Tx,
  actor: ActorContext,
  body: CreateStaffBody,
  operationId: string,
): Promise<{ status: 200 | 201; data: StaffRow }> {
  const who = await whoIs(tx, actor, 'staff.admin');
  const roles = unique(body.roles);

  // The per-phone advisory lock comes first, before any staff row is locked: a concurrent phone attach takes it, then the
  // staff rows, and a create that locked the row first would wait for that lock the other way round (deadlock). With it
  // held, an attach of this phone commits wholly before or after this create, so the link is never missed (D306).
  await tx.execute(sql`select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone:' || ${body.phone_e164}::text, 0))`);

  const found = await tx.execute<StaffRecord>(sql`
    select id::text as id, state, account_id::text as account_id, version::int as version
    from app.staff_members where organization_id = ${who.org}::uuid and phone_e164 = ${body.phone_e164} for update`);
  const existing = found[0];
  if (existing !== undefined) {
    await assertReach(tx, existing.id, false);
    const live = await liveRolesHere(tx, existing.id);
    const missing = roles.filter((r) => !live.includes(r));
    if (missing.length === 0 && existing.state !== 'disabled') return { status: 200, data: await loadRow(tx, existing.id) };
    const before = snapshot(await loadRow(tx, existing.id));
    await insertGrants(tx, who, existing.id, missing);
    await bumpAndRevive(tx, existing.id);
    await linkVerifiedAccount(tx, body.phone_e164);
    const data = await loadRow(tx, existing.id);
    await audit(tx, actor, who, {
      staffId: existing.id,
      action: 'staff.roles',
      before,
      after: snapshot(data),
      reason: null,
      operationId,
    });
    return { status: 200, data };
  }

  const id = randomUUID();
  const names = checkedNames(body, undefined, { allowNone: true }); // D466: no name is fine; the legacy display_name is placed by its letters; the sync trigger keeps display_name
  // A savepoint turns the unique violation of a concurrent create of the same phone into the business answer.
  try {
    await tx.transaction(async (sp) => {
      await sp.execute(sql`
        insert into app.staff_members (id, organization_id, display_name, name_he, name_en, state, phone_e164)
        values (${id}::uuid, ${who.org}::uuid, ${names.name_he ?? names.name_en}, ${names.name_he}, ${names.name_en},
                'invited', ${body.phone_e164})`);
    });
  } catch (err) {
    if (pgSqlState(err) === '23505' && pgConstraint(err) === STAFF_PHONE_KEY) throw new DomainError('STAFF_PHONE_TAKEN');
    throw err;
  }
  await insertGrants(tx, who, id, roles);
  await linkVerifiedAccount(tx, body.phone_e164);
  const data = await loadRow(tx, id);
  await audit(tx, actor, who, {
    staffId: id,
    action: 'staff.create',
    before: null,
    after: { ...snapshot(data), staff_number: data.staff_number },
    reason: null,
    operationId,
  });
  return { status: 201, data };
}

/** The actor's own row must keep a manager-family grant in this branch (LAST_OWN_MANAGER_ROLE). */
function assertKeepsOwnManagerRole(staffId: string, who: Who, live: readonly string[], remaining: readonly string[]): void {
  if (staffId !== who.staffId) return;
  if (live.some(isManagerFamily) && !remaining.some(isManagerFamily)) throw new DomainError('LAST_OWN_MANAGER_ROLE');
}

/** Adds and removes roles in this branch (D297). One version bump for the call, a second only when it disables. */
export async function changeStaffRoles(
  tx: Tx,
  actor: ActorContext,
  staffId: string,
  body: StaffRolesBody,
  operationId: string,
): Promise<StaffRow> {
  const who = await whoIs(tx, actor, 'staff.admin');
  await lockStaffInOrder(tx, staffId);
  const current = await lockStaff(tx, staffId);
  await assertReach(tx, staffId, true);

  if (current.version !== body.expected_version) throw new DomainError('VERSION_CONFLICT');

  const live = await liveRolesHere(tx, staffId);
  const toAdd = unique(body.add).filter((r) => !live.includes(r));
  const toRemove = unique(body.remove).filter((r) => live.includes(r));
  // A remove entry the person does not hold is a no-op, so only the roles actually removed need the ceiling.
  for (const role of toRemove) if (!mayGrant(staffRoleOf(actor), role)) throw new DomainError('ROLE_GRANT_FORBIDDEN');
  assertKeepsOwnManagerRole(staffId, who, live, [...live.filter((r) => !toRemove.includes(r)), ...toAdd]);
  if (toAdd.length === 0 && toRemove.length === 0) return loadRow(tx, staffId);

  const before = snapshot(await loadRow(tx, staffId));
  await insertGrants(tx, who, staffId, toAdd);
  await bumpAndRevive(tx, staffId);
  await revokeGrants(tx, staffId, toRemove);
  if (toRemove.length > 0) await disableIfNoGrantLeft(tx, staffId);

  const data = await loadRow(tx, staffId);
  await audit(tx, actor, who, {
    staffId,
    action: 'staff.roles',
    before,
    after: snapshot(data),
    reason: body.reason,
    operationId,
  });
  return data;
}

/**
 * Changes a staff member's two names (D442): staff.admin, within the actor's reach and rank, the version of the staff row,
 * and a `staff.names` audit row with the names before and after. Setting what is stored changes nothing and writes no
 * audit row. A person outside this branch is NOT_FOUND.
 */
export async function updateStaffNames(
  tx: Tx,
  actor: ActorContext,
  staffId: string,
  body: UpdateStaffNamesBody,
  operationId: string,
): Promise<StaffRow> {
  const who = await whoIs(tx, actor, 'staff.admin');
  const current = await lockStaff(tx, staffId);
  await assertReach(tx, staffId, true);

  if (current.version !== body.expected_version) throw new DomainError('VERSION_CONFLICT');

  const [stored] = await tx.execute<{ name_he: string | null; name_en: string | null }>(sql`
    select name_he, name_en from app.staff_members where organization_id = ${who.org}::uuid and id = ${staffId}::uuid`);
  const before = { name_he: stored?.name_he ?? null, name_en: stored?.name_en ?? null };
  const names = checkedNames(body, before);
  if (names.name_he === before.name_he && names.name_en === before.name_en) return loadRow(tx, staffId);

  await tx.execute(sql`
    update app.staff_members set name_he = ${names.name_he}, name_en = ${names.name_en}
    where organization_id = ${who.org}::uuid and id = ${staffId}::uuid`);
  const data = await loadRow(tx, staffId);
  await audit(tx, actor, who, { staffId, action: 'staff.names', before, after: names, reason: null, operationId });
  return data;
}

/**
 * Changes a staff member's gender and birth date (D467): staff.admin, within the actor's reach and rank, the version of the
 * staff row. A birth date outside 1900-01-01 to today (Asia/Jerusalem) is DETAILS_INVALID. A gender sets the account's form
 * of address through the database trigger. There is no email or home address here: only the staff member changes them (the
 * strict body refuses the keys, and the database guards the columns). Setting what is stored changes nothing and writes no
 * audit row; a change writes `staff.details` with gender and birth date before and after. A person outside this branch is
 * NOT_FOUND.
 */
export async function updateStaffDetails(
  tx: Tx,
  actor: ActorContext,
  staffId: string,
  body: UpdateStaffDetailsBody,
  operationId: string,
  today: Temporal.PlainDate,
): Promise<StaffRow> {
  const who = await whoIs(tx, actor, 'staff.admin');
  await lockStaffInOrder(tx, staffId);
  const current = await lockStaff(tx, staffId);
  await assertReach(tx, staffId, true);

  if (current.version !== body.expected_version) throw new DomainError('VERSION_CONFLICT');
  if (body.birth_date !== null && !isBirthDate(body.birth_date, today.toString())) throw new DomainError('DETAILS_INVALID');

  const [stored] = await tx.execute<{ gender: string | null; birth_date: string | null }>(sql`
    select gender, birth_date::text as birth_date from app.staff_members
    where organization_id = ${who.org}::uuid and id = ${staffId}::uuid`);
  const before = { gender: stored?.gender ?? null, birth_date: stored?.birth_date ?? null };
  const after = { gender: body.gender, birth_date: body.birth_date };
  if (before.gender === after.gender && before.birth_date === after.birth_date) return loadRow(tx, staffId);

  // Only the columns that changed are written: a birth-date-only edit then fires no gender trigger, so it cannot move
  // the account's form of address.
  const set = [
    ...(before.gender === after.gender ? [] : [sql`gender = ${after.gender}`]),
    ...(before.birth_date === after.birth_date ? [] : [sql`birth_date = ${after.birth_date}::date`]),
  ];
  await tx.execute(sql`
    update app.staff_members set ${sql.join(set, sql`, `)}
    where organization_id = ${who.org}::uuid and id = ${staffId}::uuid`);
  const data = await loadRow(tx, staffId);
  await audit(tx, actor, who, { staffId, action: 'staff.details', before, after, reason: null, operationId });
  return data;
}

/**
 * Revokes every live grant of the person in this branch (D307). The person is `disabled` only when nothing is left in
 * any branch. Appointments, history and notices are not touched.
 */
export async function deactivateStaff(
  tx: Tx,
  actor: ActorContext,
  staffId: string,
  body: DeactivateStaffBody,
  operationId: string,
): Promise<StaffRow> {
  const who = await whoIs(tx, actor, 'staff.admin');
  await lockStaffInOrder(tx, staffId);
  const current = await lockStaff(tx, staffId);
  await assertReach(tx, staffId, true);

  if (current.version !== body.expected_version) throw new DomainError('VERSION_CONFLICT');

  const live = await liveRolesHere(tx, staffId);
  assertKeepsOwnManagerRole(staffId, who, live, []);
  for (const role of live) if (!mayGrant(staffRoleOf(actor), role)) throw new DomainError('ROLE_GRANT_FORBIDDEN');

  const before = snapshot(await loadRow(tx, staffId));
  if (live.length === 0) {
    // Nothing to revoke here. A person with no grant anywhere who is not yet disabled becomes so; otherwise no change.
    const still = await tx.execute<{ any: boolean }>(sql`select app.staff_has_live_grant(${staffId}::uuid) as any`);
    if (still[0]?.any === true || current.state === 'disabled') return loadRow(tx, staffId);
    await tx.execute(sql`update app.staff_members set state = 'disabled' where id = ${staffId}::uuid`);
  } else {
    await bumpAndRevive(tx, staffId);
    await revokeGrants(tx, staffId, live);
    await disableIfNoGrantLeft(tx, staffId);
  }
  const data = await loadRow(tx, staffId);
  await audit(tx, actor, who, {
    staffId,
    action: 'staff.deactivate',
    before,
    after: snapshot(data),
    reason: body.reason,
    operationId,
  });
  return data;
}
