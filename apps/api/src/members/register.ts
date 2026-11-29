import { randomUUID } from 'node:crypto';
import { formForGender, isBirthDate, isEmail, type Member, type RegisterMemberBody } from '@omni/api-contract';
import { DomainError } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import type { Temporal } from 'temporal-polyfill';
import { seesCounsellingCredit, seesWorkoutCredit } from '../auth/permissions.js';
import { type Viewer } from '../booking/load.js';
import type { ActorContext, Tx } from '../db/client.js';
import { pgConstraint, pgSqlState } from '../http/problem.js';
import { checkedParts, fullNamesOf } from './names.js';
import { loadMemberView, projectMember } from './project.js';

/** The unique constraint on (organization, client number); a 23505 that names it is a taken number, not a taken phone. */
export const CLIENT_NUMBER_KEY = 'customer_numbers_org_number_key';

/** A unique violation on the client number key becomes CLIENT_NUMBER_TAKEN; anything else is the caller's to handle. */
export function throwIfClientNumberTaken(err: unknown): void {
  if (pgSqlState(err) === '23505' && pgConstraint(err) === CLIENT_NUMBER_KEY) throw new DomainError('CLIENT_NUMBER_TAKEN');
}

/**
 * Registers a phone as a new, inactive member (D094, D220), in the caller's transaction.
 *
 * Lock order (`.claude/rules/migrations.md`): the per-phone advisory lock, exactly as the phone functions take it,
 * then the registry and member rows, then the inserts. Nothing is read back: a trainer's SELECT policy does not show
 * a member they do not train, so RETURNING would fail; the 201 body is built from the values inserted. A phone that
 * is already registered is found by the unique keys (a trainer cannot read the existing row to check).
 */
export async function registerMember(
  tx: Tx,
  actor: ActorContext,
  body: RegisterMemberBody,
  today: Temporal.PlainDate,
): Promise<Member & { restored: boolean }> {
  const org = actor.orgId;
  const branch = actor.branchId;
  if (org === undefined || branch === undefined) throw new DomainError('FORBIDDEN');
  const staffRows = await tx.execute<{ id: string | null }>(sql`select app.actor_staff_id()::text as id`);
  const staffId = staffRows[0]?.id ?? null;
  if (staffId === null) throw new DomainError('STAFF_GRANT_REQUIRED');
  // D466: registering is for receptionists and the manager family without the fitness manager. Asked here so that a
  // trainer or consultant gets the grant answer, not the row policy's unmapped 42501 (the policies still hold it).
  const canRows = await tx.execute<{ ok: boolean }>(sql`select app.actor_can('members.register') as ok`);
  if (canRows[0]?.ok !== true) throw new DomainError('STAFF_GRANT_REQUIRED');

  await tx.execute(sql`select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone:' || ${body.phone_e164}::text, 0))`);

  // D500: a phone whose client card was hidden when it went to staff gets that card back, as it was (the names typed on
  // this form are ignored). The database refuses it with PHONE_IS_STAFF while the phone is still in the branch's staff
  // pool; the card stays inactive until a manager turns it on, with its package expiry moved by the paused days.
  const hidden = await tx.execute<{ id: string }>(sql`
    select m.id::text as id from app.member_records m
    where m.organization_id = ${org}::uuid and m.branch_id = ${branch}::uuid and m.phone_e164 = ${body.phone_e164}
      and m.hidden_at is not null
    limit 1`);
  if (hidden[0] !== undefined) {
    await tx.execute(sql`select app.member_restore(${hidden[0].id}::uuid)`);
    return { ...(await loadMemberView(tx, actor, hidden[0].id, today)), restored: true };
  }

  const customerId = randomUUID();
  const memberId = randomUUID();
  const registryId = randomUUID();
  // The route has checked the names (Q1: first and last in each language; a legacy full name is split at its first space,
  // the legacy display_name placed by its letters). The parts are inserted with their composed full names, which the sync
  // trigger keeps, and display_name as the Hebrew-first copy. A client may be registered with no name at all (D466).
  const parts = checkedParts(body, undefined, { allowNone: true });
  const names = fullNamesOf(parts);
  // D466: gender, birth date and email are optional and checked by the shared rules. A gender sets the form of address
  // (D464): the database trigger writes it on insert; the same value is inserted so the response says the same.
  const gender = body.gender ?? null;
  const birthDate = body.birth_date === undefined ? null : body.birth_date;
  if (birthDate !== null && !isBirthDate(birthDate, today.toString())) throw new DomainError('DETAILS_INVALID');
  const email = body.email === undefined || body.email.trim() === '' ? null : body.email.trim();
  if (email !== null && !isEmail(email)) throw new DomainError('DETAILS_INVALID');
  const form = formForGender(gender) ?? null;
  await tx.execute(sql`
    insert into app.customers (id, organization_id, display_name, name_he, name_en, first_name_he, last_name_he, first_name_en,
                               last_name_en, form_of_address, gender, birth_date, email)
    values (${customerId}::uuid, ${org}::uuid, ${names.name_he ?? names.name_en}, ${names.name_he}, ${names.name_en},
            ${parts.first_name_he}, ${parts.last_name_he}, ${parts.first_name_en}, ${parts.last_name_en}, ${form},
            ${gender}, ${birthDate}::date, ${email})`);
  // The client number goes in right after its customer (the deferred customers_require_number trigger checks it at
  // commit), in its own savepoint so that its unique violation is told apart from a phone conflict by constraint name.
  try {
    await tx.transaction(async (sp) => {
      await sp.execute(sql`
        insert into app.customer_numbers (organization_id, customer_id, client_number)
        values (${org}::uuid, ${customerId}::uuid, ${body.client_number})`);
    });
  } catch (err) {
    throwIfClientNumberTaken(err);
    throw err;
  }
  // A savepoint turns a unique violation into the business answer without aborting the transaction. The phone lock
  // makes the competing row a committed one, so the constraint, not a read, decides.
  try {
    await tx.transaction(async (sp) => {
      await sp.execute(sql`
        insert into app.member_records
          (id, organization_id, branch_id, customer_id, phone_e164, active, workout_history_state)
        values (${memberId}::uuid, ${org}::uuid, ${branch}::uuid, ${customerId}::uuid, ${body.phone_e164}, false, 'none')`);
      await sp.execute(sql`
        insert into app.phone_registry (id, organization_id, branch_id, member_id, phone_e164, registered_by_staff_id)
        values (${registryId}::uuid, ${org}::uuid, ${branch}::uuid, ${memberId}::uuid, ${body.phone_e164}, ${staffId}::uuid)`);
    });
  } catch (err) {
    if (pgSqlState(err) === '23505') throw new DomainError('PHONE_ALREADY_REGISTERED');
    throw err;
  }
  await tx.execute(sql`
    insert into app.admission_events
      (organization_id, branch_id, member_id, registry_id, event_kind, actor_role, actor_user_id, actor_staff_id,
       actor_session_id)
    values (${org}::uuid, ${branch}::uuid, ${memberId}::uuid, ${registryId}::uuid, 'register', ${actor.role},
            ${actor.accountId}::uuid, ${staffId}::uuid, ${actor.sessionId}::uuid)`);

  // The shown name comes from the database's own pick, so a client registered without a name reads as its fallback (D466).
  const [shown] = await tx.execute<{ n: string }>(
    sql`select app.name_in(${names.name_he}::text, ${names.name_en}::text, ${actor.viewerLang ?? 'he'}::text) as n`,
  );
  const shownName = shown!.n;

  const created = projectMember(
    {
      id: memberId,
      branch_id: branch,
      display_name: shownName,
      name_he: names.name_he,
      name_en: names.name_en,
      ...parts,
      form_of_address: form,
      phone_e164: body.phone_e164,
      client_number: body.client_number,
      active: false,
      membership_expires_on: null,
      admission_state: 'registered',
      version: 1,
      trainer_id: null,
      trainer_name: null,
      consultant_id: null,
      consultant_name: null,
      couple_id: null,
      gender,
      birth_date: birthDate,
      email,
    },
    today,
    // a new member has no packages; a receptionist and a trainer who is not their trainer never see workout credit
    // (D133); a receptionist sees counselling credit and a trainer does not (plan 21, ruling 4)
    {
      credit: seesWorkoutCredit(actor.role) ? { available: 0, expired_unused: 0, override_consumptions: 0, bought: false } : null,
      couplesCredit: seesWorkoutCredit(actor.role) ? { available: 0, expired_unused: 0, override_consumptions: 0, bought: false } : null,
      counsellingCredit:
        seesCounsellingCredit(actor.role)
          ? { available: 0, expired_unused: 0, override_consumptions: 0, bought: false }
          : null,
    },
    null,
    { role: actor.role as Viewer['role'], accountId: actor.accountId, staffId, memberId: null },
  );
  return { ...created, restored: false };
}
