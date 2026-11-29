import { randomUUID } from 'node:crypto';
import {
  isBirthDate,
  isEmail,
  isStartDate,
  type AddressValues,
  type CreateStaffBody,
  type HomeAddress,
  type SetStaffAccessBody,
  type StaffBranch,
  type StaffRolesBody,
  type StaffRow,
  type UpdateStaffDetailsBody,
  type UpdateStaffNamesBody,
} from '@omni/api-contract';
import { DomainError, STAFF_ROLES, isManagerFamily, mayGrant, type StaffRole } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import type { Temporal } from 'temporal-polyfill';
import type { ActorContext, Tx } from '../db/client.js';
import { ClientMoveConfirmationRequiredError, pgConstraint, pgSqlState } from '../http/problem.js';
import { checkedParts, fullNamesOf, partsOf, type PartFields } from '../members/names.js';
import { whoIs, type Who } from '../members/status.js';
import { addressFromBody, addressOfStored, assertAddressComplete, assertAddressValid } from './address.js';

// Staff administration (plan 30, Task 7; D137, D297, D298, D307, D499). Everything here runs in the caller's transaction as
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
  first_name_he: string | null;
  last_name_he: string | null;
  first_name_en: string | null;
  last_name_en: string | null;
  phone_e164: string | null;
  state: string;
  version: number;
  gender: string | null;
  birth_date: string | null;
  started_on: string | null;
  email: string | null;
  home_address: HomeAddress | null;
  role: string | null;
  access_off: boolean;
  phone_verified: boolean;
  details_hidden: boolean;
};

/**
 * Staff rows with their live roles in the branch of the path. `listed` keeps only people holding at least one live
 * grant here (the list); otherwise the named person is returned even with no role left. Staff whose access is off (D499) come
 * after the others, each group by staff number.
 */
async function loadRows(tx: Tx, staffId: string | null): Promise<StaffRow[]> {
  const rows = await tx.execute<RowSet>(sql`
    select sm.id::text as staff_id, sm.staff_number, app.shown_name(sm.name_he, sm.name_en) as display_name, sm.name_he, sm.name_en, sm.phone_e164, sm.state, sm.version::int as version,
           sm.first_name_he, sm.last_name_he, sm.first_name_en, sm.last_name_en,
           sm.gender, sc.birth_date::text as birth_date, sc.started_on::text as started_on, sc.email, sc.home_address, g.role,
           coalesce(sc.phone_verified, false) as phone_verified, coalesce(sc.details_hidden, false) as details_hidden,
           not app.staff_access_on(sm.id, app.ctx_branch()) as access_off
    from app.staff_members sm
    left join app.staff_admin_contacts() sc on sc.staff_id = sm.id
    ${staffId === null ? sql`join` : sql`left join`} app.staff_role_grants g
      on g.organization_id = sm.organization_id and g.staff_id = sm.id and g.branch_id = app.ctx_branch()
         and g.revoked_at is null
    where sm.organization_id = app.ctx_org() ${staffId === null ? sql`` : sql`and sm.id = ${staffId}::uuid`}
    order by not app.staff_access_on(sm.id, app.ctx_branch()), sm.staff_number, sm.id`);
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
        started_on: r.started_on,
        // D516: a hidden person's row has no email, home_address or birth_date key at all, and carries details_hidden.
        ...(r.details_hidden
          ? { details_hidden: true as const }
          : { birth_date: r.birth_date, email: r.email, home_address: r.home_address }),
        access: r.access_off ? 'off' : 'on',
        phone_verified: r.phone_verified,
        // Q1 (D542): each part that is not empty.
        ...(r.first_name_he === null ? {} : { first_name_he: r.first_name_he }),
        ...(r.last_name_he === null ? {} : { last_name_he: r.last_name_he }),
        ...(r.first_name_en === null ? {} : { first_name_en: r.first_name_en }),
        ...(r.last_name_en === null ? {} : { last_name_en: r.last_name_en }),
      };
      out.set(r.staff_id, row);
    }
    if (r.role !== null) row.roles.push(r.role);
  }
  // D512b, D408: the branches the viewer manages where the person works, the branch of the path first, then by Hebrew name.
  const branchRows = await tx.execute<{ staff_id: string; branch_id: string; name_he: string; name_en: string | null }>(sql`
    select b.staff_id::text as staff_id, b.branch_id::text as branch_id, b.name_he, b.name_en
    from app.staff_branches_for_actor() b
    ${staffId === null ? sql`` : sql`where b.staff_id = ${staffId}::uuid`}
    order by b.branch_id <> app.ctx_branch(), b.name_he, b.branch_id`);
  const branchesOf = new Map<string, StaffBranch[]>();
  for (const b of branchRows) {
    const list = branchesOf.get(b.staff_id) ?? [];
    list.push({ id: b.branch_id, name_he: b.name_he, name_en: b.name_en });
    branchesOf.set(b.staff_id, list);
  }
  const result = [...out.values()];
  for (const row of result) {
    row.roles.sort(byRank);
    row.branches = branchesOf.get(row.staff_id) ?? [];
  }
  return result;
}

async function loadRow(tx: Tx, staffId: string): Promise<StaffRow> {
  const [row] = await loadRows(tx, staffId);
  if (row === undefined) throw new DomainError('NOT_FOUND');
  return row;
}

/** `GET /staff`: the staff with a live grant in the branch, access on first and then off, each by staff number. */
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

/** The live client a phone has in this branch (D500): the card the move to the staff pool would hide. `linked` (D501) is
 * whether that card is linked to a partner; it is checked here and never sent to the caller. */
type LiveClient = { member_id: string; name: string; workouts_left: number; linked: boolean };

async function liveClientOf(tx: Tx, actor: ActorContext, phone: string): Promise<LiveClient | null> {
  const rows = await tx.execute<LiveClient>(sql`
    select m.id::text as member_id, app.name_in(c.name_he, c.name_en, ${actor.viewerLang ?? 'he'}::text) as name,
           coalesce((select sum(p.count - p.used) from app.workout_packages p
                      where p.member_id = m.id and p.kind in ('personal', 'couples')
                        and (p.expires_on is null or p.expires_on >= (now() at time zone 'Asia/Jerusalem')::date)), 0)::int as workouts_left,
           m.couple_id is not null as linked
    from app.member_records m
    join app.customers c on c.id = m.customer_id
    where m.organization_id = app.ctx_org() and m.branch_id = app.ctx_branch() and m.phone_e164 = ${phone}
      and m.admission_state <> 'revoked' and m.hidden_at is null
    limit 1`);
  return rows[0] ?? null;
}

/**
 * D500: without the confirmation, a live client of the branch with the phone is CLIENT_MOVE_CONFIRMATION_REQUIRED.
 * D501: a client linked to a partner is CLIENT_LINKED_TO_PARTNER first, with or without the confirmation; the manager removes
 * the couple link before the number moves. app.member_hide_for_staff checks it again under the row lock.
 */
function assertMoveAllowed(client: LiveClient | null, confirmed: boolean | undefined): void {
  if (client?.linked === true) throw new DomainError('CLIENT_LINKED_TO_PARTNER');
  if (client !== null && confirmed !== true) throw new ClientMoveConfirmationRequiredError(client);
}

/** D500: hides the client card, its workouts frozen and its package expiry paused, for the staff member who takes the number. */
async function hideClient(tx: Tx, client: LiveClient | null, staffId: string): Promise<void> {
  if (client === null) return;
  await tx.execute(sql`select app.member_hide_for_staff(${client.member_id}::uuid, ${staffId}::uuid)`);
}

/** The staff member's recorded phone, and whether their phone would enter this branch's staff pool with a grant here now. */
async function staffPhone(tx: Tx, staffId: string): Promise<string | null> {
  const rows = await tx.execute<{ phone: string | null }>(sql`
    select phone_e164 as phone from app.staff_members where organization_id = app.ctx_org() and id = ${staffId}::uuid`);
  return rows[0]?.phone ?? null;
}

async function accessOnHere(tx: Tx, staffId: string): Promise<boolean> {
  const rows = await tx.execute<{ on: boolean }>(sql`select app.staff_access_on(${staffId}::uuid, app.ctx_branch()) as "on"`);
  return rows[0]?.on === true;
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
 * D510: the date typed when adding always wins (user decision, 2026-11-25), also for a person who already is staff here
 * or in another branch, and for one who left and is added again. A call without a date, or with the date already held,
 * writes nothing. app_api cannot read the column (no SELECT grant, so no WHERE or COALESCE on it either), so the stored
 * value is asked of app.staff_admin_contacts(), which returns the person once they hold a live grant here. The staff row
 * is locked by the caller, so the read and the write cannot interleave with another. The change is written to a
 * `staff.details` audit row (staff.admin readers only) with the date before and after.
 */
async function setStartDate(
  tx: Tx,
  actor: ActorContext,
  who: Who,
  staffId: string,
  startedOn: string | undefined,
  operationId: string,
): Promise<void> {
  if (startedOn === undefined) return;
  const [held] = await tx.execute<{ started_on: string | null }>(sql`
    select sc.started_on::text as started_on from app.staff_admin_contacts() sc where sc.staff_id = ${staffId}::uuid`);
  if (held === undefined || held.started_on === startedOn) return;
  await tx.execute(sql`
    update app.staff_members set started_on = ${startedOn}::date
    where organization_id = ${who.org}::uuid and id = ${staffId}::uuid`);
  await audit(tx, actor, who, {
    staffId,
    action: 'staff.details',
    before: { started_on: held.started_on },
    after: { started_on: startedOn },
    reason: null,
    operationId,
  });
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
  today: Temporal.PlainDate,
): Promise<{ status: 200 | 201; data: StaffRow }> {
  const who = await whoIs(tx, actor, 'staff.admin');
  const roles = unique(body.roles);
  // D510: a start date outside 1980-01-01 to one year after today (Asia/Jerusalem) is refused before anything is written.
  if (body.started_on !== undefined && !isStartDate(body.started_on, today.toString())) throw new DomainError('DETAILS_INVALID');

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
    if (missing.length === 0 && existing.state !== 'disabled') {
      await setStartDate(tx, actor, who, existing.id, body.started_on, operationId);
      return { status: 200, data: await loadRow(tx, existing.id) };
    }
    const before = snapshot(await loadRow(tx, existing.id));
    // D500: the first live grant here, with access on, brings the phone into this branch's staff pool.
    if (live.length === 0 && missing.length > 0 && (await accessOnHere(tx, existing.id))) {
      const client = await liveClientOf(tx, actor, body.phone_e164);
      assertMoveAllowed(client, body.move_client);
      await hideClient(tx, client, existing.id);
    }
    await insertGrants(tx, who, existing.id, missing);
    await bumpAndRevive(tx, existing.id);
    await linkVerifiedAccount(tx, body.phone_e164);
    await setStartDate(tx, actor, who, existing.id, body.started_on, operationId);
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

  // D500: a live client of this branch with the phone is asked about first, before anything is written.
  const client = await liveClientOf(tx, actor, body.phone_e164);
  assertMoveAllowed(client, body.move_client);
  const id = randomUUID();
  // D466: no name is fine. Q1: first and last in each language; a legacy full name is split at its first space and the
  // legacy display_name placed by its letters. The sync trigger keeps the composed names and display_name.
  const parts = checkedParts(body, undefined, { allowNone: true });
  const names = fullNamesOf(parts);
  // A savepoint turns the unique violation of a concurrent create of the same phone into the business answer.
  try {
    await tx.transaction(async (sp) => {
      await sp.execute(sql`
        insert into app.staff_members (id, organization_id, display_name, name_he, name_en, first_name_he, last_name_he,
                                       first_name_en, last_name_en, state, phone_e164, started_on)
        values (${id}::uuid, ${who.org}::uuid, ${names.name_he ?? names.name_en}, ${names.name_he}, ${names.name_en},
                ${parts.first_name_he}, ${parts.last_name_he}, ${parts.first_name_en}, ${parts.last_name_en},
                'invited', ${body.phone_e164}, ${body.started_on ?? null}::date)`);
    });
  } catch (err) {
    if (pgSqlState(err) === '23505' && pgConstraint(err) === STAFF_PHONE_KEY) throw new DomainError('STAFF_PHONE_TAKEN');
    throw err;
  }
  await hideClient(tx, client, id);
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
  // The date goes into its own `staff.details` row: the `staff.create` row above is readable by the fitness manager.
  if (body.started_on !== undefined) {
    await audit(tx, actor, who, {
      staffId: id,
      action: 'staff.details',
      before: { started_on: null },
      after: { started_on: body.started_on },
      reason: null,
      operationId,
    });
  }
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
  // D500: the first live grant here, with access on, brings the phone into this branch's staff pool.
  if (live.length === 0 && toAdd.length > 0 && (await accessOnHere(tx, staffId))) {
    const phone = await staffPhone(tx, staffId);
    const client = phone === null ? null : await liveClientOf(tx, actor, phone);
    assertMoveAllowed(client, body.move_client);
    await hideClient(tx, client, staffId);
  }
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
 * Changes a staff member's names (D442, Q1): staff.admin, within the actor's reach and rank, the version of the staff row,
 * and a `staff.names` audit row with the four parts before and after. Setting what is stored changes nothing and writes no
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

  const [stored] = await tx.execute<PartFields>(sql`
    select first_name_he, last_name_he, first_name_en, last_name_en
    from app.staff_members where organization_id = ${who.org}::uuid and id = ${staffId}::uuid`);
  const before = partsOf(stored ?? {});
  const after = checkedParts(body, before);
  if (
    after.first_name_he === before.first_name_he &&
    after.last_name_he === before.last_name_he &&
    after.first_name_en === before.first_name_en &&
    after.last_name_en === before.last_name_en
  ) {
    return loadRow(tx, staffId);
  }

  // The four parts are written; the sync trigger composes name_he, name_en and display_name.
  await tx.execute(sql`
    update app.staff_members
       set first_name_he = ${after.first_name_he}, last_name_he = ${after.last_name_he},
           first_name_en = ${after.first_name_en}, last_name_en = ${after.last_name_en}
    where organization_id = ${who.org}::uuid and id = ${staffId}::uuid`);
  const data = await loadRow(tx, staffId);
  await audit(tx, actor, who, { staffId, action: 'staff.names', before, after, reason: null, operationId });
  return data;
}

/**
 * Changes a staff member's gender, birth date and start date (D467, D510) and, since D512d, their email and home address:
 * staff.admin, within the actor's reach and rank, the version of the staff row. A birth date outside 1900-01-01 to today
 * (Asia/Jerusalem) is DETAILS_INVALID. A gender sets the account's form of address through the database trigger. `started_on`
 * absent leaves the start date alone, null clears it, a string must be a real date from 1980-01-01 to one year after today,
 * else DETAILS_INVALID; it enters the audit images only when named.
 *
 * `email` and `home_address`: absent leaves the value. An address of null (or of blanks) clears it (D505). An email of null or
 * blank clears nothing: staff need an email, so with one stored it is DETAILS_INCOMPLETE, and with none stored it is no
 * change. The checks are those of `PATCH /me/details`: an email that is not an address or an unknown city is
 * DETAILS_INVALID, a street without a city DETAILS_INCOMPLETE. The person's own row refuses either key with FORBIDDEN before
 * anything is written: they change their own in Settings. The write goes through app.set_staff_contact (the database
 * refuses app_api those columns, D506), only for a value that differs from the stored one. A change adds `email` and
 * `home_address` to the audit images, only for the value that changed, and writes one `staff.contact_changed` outbox row whose
 * payload is the staff id and nothing else, so the notice never carries the values.
 *
 * Setting what is stored changes nothing and writes no audit row; a change writes `staff.details`. A person outside this
 * branch is NOT_FOUND.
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
  const emailNamed = body.email !== undefined;
  const addressNamed = body.home_address !== undefined;
  // Before any lock or write: the person changes their own email and address in Settings, never through the manager's route.
  if ((emailNamed || addressNamed) && staffId === who.staffId) throw new DomainError('FORBIDDEN');
  await lockStaffInOrder(tx, staffId);
  const current = await lockStaff(tx, staffId);
  await assertReach(tx, staffId, true);

  if (current.version !== body.expected_version) throw new DomainError('VERSION_CONFLICT');
  if (body.birth_date !== null && !isBirthDate(body.birth_date, today.toString())) throw new DomainError('DETAILS_INVALID');
  const startNamed = body.started_on !== undefined;
  if (typeof body.started_on === 'string' && !isStartDate(body.started_on, today.toString())) throw new DomainError('DETAILS_INVALID');

  const [stored] = await tx.execute<{
    gender: string | null;
    birth_date: string | null;
    started_on: string | null;
    email: string | null;
    home_address: HomeAddress | null;
  }>(sql`
    select sm.gender, sc.birth_date::text as birth_date, sc.started_on::text as started_on, sc.email, sc.home_address
    from app.staff_members sm
    left join app.staff_admin_contacts() sc on sc.staff_id = sm.id
    where sm.organization_id = ${who.org}::uuid and sm.id = ${staffId}::uuid`);

  // The checks of PATCH /me/details, before any write.
  const emailAfter = trimmedOrNull(body.email);
  if (emailNamed && emailAfter !== null && !isEmail(emailAfter)) throw new DomainError('DETAILS_INVALID');
  // Staff need an email, so a stored one cannot be cleared (as in PATCH /me/details). With none stored, null is no change.
  if (emailNamed && emailAfter === null && (stored?.email ?? null) !== null) throw new DomainError('DETAILS_INCOMPLETE');
  const addressAfter = addressNamed ? addressFromBody(body.home_address) : null;
  const addressBefore = addressOfStored(stored?.home_address ?? null);
  if (addressNamed) {
    assertAddressComplete(addressAfter, addressBefore);
    await assertAddressValid(tx, addressAfter);
  }
  const emailChanged = emailNamed && emailAfter !== (stored?.email ?? null);
  const addressChanged = addressNamed && !sameAddress(addressAfter, addressBefore);

  const startBefore = stored?.started_on ?? null;
  const startAfter = body.started_on ?? null;
  const startChanged = startNamed && startBefore !== startAfter;
  // The start date is in the images only when the body names it, so an edit of the gender alone records what it always did.
  // The email and the address are in them only when they changed.
  const before: Record<string, unknown> = {
    gender: stored?.gender ?? null,
    birth_date: stored?.birth_date ?? null,
    ...(startNamed ? { started_on: startBefore } : {}),
    ...(emailChanged ? { email: stored?.email ?? null } : {}),
    ...(addressChanged ? { home_address: stored?.home_address ?? null } : {}),
  };
  const after: Record<string, unknown> = { gender: body.gender, birth_date: body.birth_date, ...(startNamed ? { started_on: startAfter } : {}) };
  const genderChanged = before['gender'] !== after['gender'];
  const birthChanged = before['birth_date'] !== after['birth_date'];
  if (!genderChanged && !birthChanged && !startChanged && !emailChanged && !addressChanged) return loadRow(tx, staffId);

  // Only the columns that changed are written: a birth-date-only edit then fires no gender trigger, so it cannot move
  // the account's form of address.
  const set = [
    ...(genderChanged ? [sql`gender = ${after['gender']}`] : []),
    ...(birthChanged ? [sql`birth_date = ${after['birth_date']}::date`] : []),
    ...(startChanged ? [sql`started_on = ${startAfter}::date`] : []),
  ];
  if (set.length > 0) {
    await tx.execute(sql`
      update app.staff_members set ${sql.join(set, sql`, `)}
      where organization_id = ${who.org}::uuid and id = ${staffId}::uuid`);
  }
  // The database refuses app_api those columns (D506). The definer function checks the permission, the branch and the rank again.
  if (emailChanged || addressChanged) {
    await tx.execute(sql`
      select app.set_staff_contact(${staffId}::uuid, ${emailAfter}::text, ${addressAfter?.city_code ?? null}::integer,
                                   ${addressAfter?.street ?? null}::text, ${addressAfter?.house_number ?? null}::text,
                                   ${emailChanged}::boolean, ${addressChanged}::boolean)`);
  }
  const data = await loadRow(tx, staffId);
  await audit(tx, actor, who, {
    staffId,
    action: 'staff.details',
    before,
    after: {
      ...after,
      ...(emailChanged ? { email: data.email ?? null } : {}),
      ...(addressChanged ? { home_address: data.home_address ?? null } : {}),
    },
    reason: null,
    operationId,
  });
  if (emailChanged || addressChanged) await emitContactChanged(tx, actor, staffId, data.version);
  return data;
}

/** Text left blank is no value. */
const trimmedOrNull = (v: string | null | undefined): string | null => {
  const t = (v ?? '').trim();
  return t === '' ? null : t;
};

const sameAddress = (a: AddressValues | null, b: AddressValues | null): boolean =>
  (a?.city_code ?? null) === (b?.city_code ?? null) &&
  (a?.street ?? null) === (b?.street ?? null) &&
  (a?.house_number ?? null) === (b?.house_number ?? null);

/**
 * D512d: the outbox row that makes the person's one inbox notice. The payload is the staff id and nothing else: no email,
 * address or phone. No RETURNING (the outbox is not readable by the API role). The dedup key names the row version the write
 * produced, so two changes make two notices.
 */
async function emitContactChanged(tx: Tx, actor: ActorContext, staffId: string, version: number): Promise<void> {
  await tx.execute(sql`
    insert into app.outbox_events
      (id, organization_id, branch_id, aggregate_kind, aggregate_id, aggregate_version, event_kind, payload_version,
       payload, dedup_key, occurred_at, available_at)
    values (${randomUUID()}::uuid, ${actor.orgId}::uuid, ${actor.branchId}::uuid, 'staff', ${staffId}::uuid, ${version}::bigint,
            'staff.contact_changed', 1, ${JSON.stringify({ staff_id: staffId })}::text::jsonb,
            ${`staff:${staffId}:contact:${version}`}, now(), now())`);
}

/**
 * D499: turns the person's access to this branch off or on. staff.access, never one's own (STAFF_ACCESS_SELF), within the
 * actor's reach, the version of the staff row, and every live role the person holds here must be one the actor may grant
 * (ROLE_GRANT_FORBIDDEN, so a branch manager cannot switch another branch manager). Roles, grants and appointments are not
 * touched. Setting the state the person already has changes nothing and writes no audit row.
 *
 * Write order: the staff row first (the version bump), then the off row. app.require_provider_access_on takes FOR SHARE
 * on the staff row, and the update takes the conflicting lock, so a booking in flight and this switch are serialised: the
 * booking either commits before the update, or waits for this transaction and then sees the off row.
 */
export async function setStaffAccess(
  tx: Tx,
  actor: ActorContext,
  staffId: string,
  body: SetStaffAccessBody,
  operationId: string,
): Promise<StaffRow> {
  const who = await whoIs(tx, actor, 'staff.access');
  if (staffId === who.staffId) throw new DomainError('STAFF_ACCESS_SELF');
  await lockStaffInOrder(tx, staffId);
  const current = await lockStaff(tx, staffId);
  await assertReach(tx, staffId, true);

  if (current.version !== body.expected_version) throw new DomainError('VERSION_CONFLICT');

  const live = await liveRolesHere(tx, staffId);
  for (const role of live) if (!mayGrant(staffRoleOf(actor), role)) throw new DomainError('ROLE_GRANT_FORBIDDEN');
  // A person with no role here has nothing to switch off; a stale off row can still be turned back on.
  if (live.length === 0 && body.access === 'off') throw new DomainError('NOT_FOUND');

  const [state] = await tx.execute<{ on: boolean }>(sql`select app.staff_access_on(${staffId}::uuid, app.ctx_branch()) as "on"`);
  const wasOn = state?.on === true;
  if (wasOn === (body.access === 'on')) return loadRow(tx, staffId);

  // D500: turning access on puts the phone back into this branch's staff pool (a person with a live role here); a live
  // client with that phone is moved out of the member pool, once the manager has confirmed.
  if (body.access === 'on' && live.length > 0) {
    const phone = await staffPhone(tx, staffId);
    const client = phone === null ? null : await liveClientOf(tx, actor, phone);
    assertMoveAllowed(client, body.move_client);
    await hideClient(tx, client, staffId);
  }
  await tx.execute(sql`update app.staff_members set updated_at = now() where id = ${staffId}::uuid`);
  if (body.access === 'off') {
    await tx.execute(sql`
      insert into app.staff_branch_access_off (organization_id, branch_id, staff_id, turned_off_by_account_id)
      values (${who.org}::uuid, ${who.branch}::uuid, ${staffId}::uuid, app.ctx_account())`);
  } else {
    await tx.execute(sql`
      delete from app.staff_branch_access_off
      where organization_id = ${who.org}::uuid and branch_id = ${who.branch}::uuid and staff_id = ${staffId}::uuid`);
  }
  const data = await loadRow(tx, staffId);
  await audit(tx, actor, who, {
    staffId,
    action: body.access === 'off' ? 'staff.access_off' : 'staff.access_on',
    before: { access: wasOn ? 'on' : 'off' },
    after: { access: body.access },
    reason: null,
    operationId,
  });
  return data;
}

/**
 * D499: how many appointments the person has as the provider in this branch that start after `now` and are not cancelled,
 * tours included, for the switch-off dialog. staff.access; the count is what the caller's row policies let them see (a
 * manager, area manager and chain admin see every appointment and tour of the branch). A person outside this branch is
 * NOT_FOUND.
 */
export async function futureAppointmentCount(
  tx: Tx,
  actor: ActorContext,
  staffId: string,
  now: Temporal.Instant,
): Promise<{ count: number }> {
  await whoIs(tx, actor, 'staff.access');
  // staff_in_actor_branch is also true for an id nobody holds a grant for, so the row must exist in the organization first.
  const reach = await tx.execute<{ here: boolean; in_branch: boolean }>(sql`
    select exists (select 1 from app.staff_members sm where sm.organization_id = app.ctx_org() and sm.id = ${staffId}::uuid) as here,
           app.staff_in_actor_branch(${staffId}::uuid) as in_branch`);
  if (reach[0]?.here !== true || reach[0].in_branch !== true) throw new DomainError('NOT_FOUND');
  const rows = await tx.execute<{ n: number }>(sql`
    select (
      (select count(*) from app.appointments a
        where a.branch_id = app.ctx_branch() and a.provider_staff_id = ${staffId}::uuid
          and a.status <> 'cancelled' and a.starts_at > ${now.toString()}::timestamptz)
      + (select count(*) from app.tours t
          where t.branch_id = app.ctx_branch() and t.giver_staff_id = ${staffId}::uuid
            and t.status <> 'cancelled' and t.starts_at > ${now.toString()}::timestamptz))::int as n`);
  return { count: rows[0]?.n ?? 0 };
}
