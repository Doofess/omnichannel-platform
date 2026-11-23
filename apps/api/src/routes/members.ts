import {
  ActivityBody,
  CLIENT_NUMBER,
  CreatePackageBody,
  FreeWorkoutBody,
  ExtendExpiryBody,
  MemberListQuery,
  MemberPhotoBody,
  MemberPhotosQuery,
  MemberPageQuery,
  MembershipExpiryBody,
  PHONE_E164,
  ReassignBody,
  ReassignConsultantBody,
  RegisterMemberBody,
  RevokeBody,
  RevokeSessionsBody,
  UpdateClientNumberBody,
  UpdateMemberDetailsBody,
  UpdateMemberNamesBody,
  type SessionsRevoked,
} from '@omni/api-contract';
import { DomainError, PILOT_TIME_ZONE, localDateOf, ROLE, STAFF_ROLES, type Permission } from '@omni/booking-domain';
import { sql, type SQL } from 'drizzle-orm';
import { Hono } from 'hono';
import type { AppDeps, AppEnv } from '../app.js';
import { CURSOR_NAME_ID, CURSOR_TS_ID, decodeCursor, paginate, parseLimit } from '../booking/load.js';
import { withActor } from '../db/client.js';
import { UUID, idParam, jsonObject, parseBody, parseQuery, stringField } from '../http/body.js';
import { ok, okList } from '../http/respond.js';
import { runIdempotent } from '../ops/idempotency.js';
import { listAssignments, reassignTrainer } from '../members/assignments.js';
import { updateClientNumber } from '../members/client-number.js';
import { listConsultantAssignments, reassignConsultant } from '../members/consultants.js';
import { checkRawNames, updateMemberDetails, updateMemberNames } from '../members/names.js';
import { assertNotHidden, createPackage, extendExpiry, listCredits, listPackages } from '../members/packages.js';
import { grantFreeWorkout } from '../sales/free-workout.js';
import { memberPurchases } from '../sales/history.js';
import { loadMemberView, loadMemberViews } from '../members/project.js';
import { INVISIBLE_MARKS, searchTerm, typedPhonePrefix } from '../members/search.js';
import { registerMember } from '../members/register.js';
import { photoRows, preparePhoto, setMyPhoto, signPhotos, withOwnPhoto, type StoredPhotoResult } from '../members/photo.js';
import type { Prepared } from '../cards/save.js';
import { revokeAdmission, setActivity, setMembershipExpiry } from '../members/status.js';
import { nowOf, ts } from './booking-read.js';
import { hasPermission, requirePermission, mayHandleConsultants, seesWorkoutCredit } from '../auth/permissions.js';
import type { ActingRole } from '../db/client.js';

// Member list, member card and phone registration (plan 14, Task 4; DATA_MODEL_AND_API.md section 5.5), and package
// entry, expiry extension and the package and credit reads (Task 5), and trainer assignments and reassignment (Task 6),
// and the activity switch, membership expiry and admission revocation (Task 7, manager only).
// Who sees which member is the row policies' job (a trainer: trainees and members with an appointment with them);
// credit is projected in members/project.ts.

const STAFF: ReadonlySet<string> = new Set(STAFF_ROLES);
const dateNow = (deps: AppDeps): Date => deps.now?.() ?? new Date();

export function memberRoutes(deps: AppDeps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.get('/branches/:branch_id/members', async (c) => {
    const actor = c.get('actor');
    if (!STAFF.has(actor.role)) throw new DomainError('STAFF_GRANT_REQUIRED');
    const query = parseQuery(c.req.query(), MemberListQuery);
    const limit = parseLimit(query.limit);
    const after = decodeCursor(query.cursor, CURSOR_NAME_ID);
    const now = nowOf(deps);
    const today = localDateOf(now, PILOT_TIME_ZONE);

    const result = await withActor(deps.db, actor, async (tx) => {
      const where: SQL[] = [];
      // `position` is a plain substring test, so % and _ in the search text are literal. Every arm reads the term
      // without its invisible and direction marks, and a term of marks only is no search (D490).
      const term = searchTerm(query.search ?? '');
      if (term !== '') {
        // An all-digit term also matches the client number by prefix (D286). It is digits only, so it holds no LIKE wildcard.
        const byNumber = /^[0-9]+$/.test(term) ? sql` or cn.client_number like ${term + '%'}` : sql``;
        // A phone as people write it also matches the stored number by prefix: the local form (050...) as +97250...,
        // and either form with spaces, hyphens and the like (D480); a leading 00 as the plus and +972 (0) as +972 (D490).
        // The arms are joined with `or` on purpose: a term such as 0712 finds the client number 0712... and a phone that
        // starts 071-2..., and the list shows both by name.
        const typedPhone = typedPhonePrefix(term);
        const byTypedPhone =
          typedPhone === null || typedPhone === term ? sql`` : sql` or starts_with(m.phone_e164, ${typedPhone}::text)`;
        // A stored name keeps the marks it was pasted with, so they are dropped from it too before the comparison (D490).
        const nameHe = sql`lower(translate(coalesce(c.name_he, ''), ${INVISIBLE_MARKS}::text, ''))`;
        const nameEn = sql`lower(translate(coalesce(c.name_en, ''), ${INVISIBLE_MARKS}::text, ''))`;
        where.push(
          sql`(position(lower(${term}::text) in ${nameHe}) > 0 or position(lower(${term}::text) in ${nameEn}) > 0 or starts_with(m.phone_e164, ${term}::text)${byNumber}${byTypedPhone})`,
        );
      }
      if (query.phone_e164 !== undefined) where.push(sql`m.phone_e164 = ${query.phone_e164}`);
      if (query.assigned_trainer_id !== undefined) {
        where.push(sql`ta.trainer_staff_id = ${query.assigned_trainer_id}::uuid`);
        // A prefilter on the trainer's current assignments, scoped to this organization and branch so it can use the
        // assignment index; the result set is unchanged (the line above still decides).
        where.push(sql`m.id in (select a.member_id from app.trainer_assignments a
          where a.organization_id = (select app.ctx_org()) and a.branch_id = (select app.ctx_branch())
            and a.trainer_staff_id = ${query.assigned_trainer_id}::uuid
            and a.valid_from <= now() and (a.valid_until is null or a.valid_until > now()))`);
      }
      if (query.active !== undefined) where.push(sql`m.active = ${query.active === 'true'}`);
      if (query.with_workouts === 'true') {
        // D472: a trainer is narrowed to their own current trainees; a receptionist may not ask.
        if (actor.role === ROLE.trainer) where.push(sql`ta.trainer_staff_id = app.actor_staff_id()`);
        else if (!seesWorkoutCredit(actor.role)) throw new DomainError('FORBIDDEN');
        const day = today.toString();
        where.push(sql`(exists (select 1 from app.workout_packages p
               where p.organization_id = m.organization_id and p.branch_id = m.branch_id and p.member_id = m.id
                 and p.kind = 'personal' and p.used < p.count and (p.expires_on is null or p.expires_on >= ${day}::date))
       or (m.couple_id is not null
           and exists (select 1 from app.workout_packages p
               where p.organization_id = m.organization_id and p.branch_id = m.branch_id and p.member_id = m.id
                 and p.kind = 'couples' and p.used < p.count and (p.expires_on is null or p.expires_on >= ${day}::date))
           and exists (select 1 from app.member_records pm
               join app.workout_packages p
                 on p.organization_id = pm.organization_id and p.branch_id = pm.branch_id and p.member_id = pm.id
               where pm.organization_id = m.organization_id and pm.branch_id = m.branch_id
                 and pm.couple_id = m.couple_id and pm.id <> m.id and pm.hidden_at is null
                 and p.kind = 'couples' and p.used < p.count and (p.expires_on is null or p.expires_on >= ${day}::date))))`);
      }
      if (after !== null) where.push(sql`(app.shown_name(c.name_he, c.name_en), m.id) > (${after[0]!}::text, ${after[1]!}::uuid)`);
      const fetched = await loadMemberViews(
        tx,
        actor,
        where,
        sql`order by app.shown_name(c.name_he, c.name_en), m.id limit ${limit + 1}`,
        today,
      );
      return paginate(fetched, limit, (m) => [m.display_name, m.id]);
    });
    return okList(c, result.rows, { next_cursor: result.next_cursor, has_more: result.has_more, as_of: ts(now) });
  });

  // The photos of up to 50 members in one call (D464): the rows the viewer's policies show, signed in one store call. A
  // member viewer's policies show only themself. Registered before `/members/:id`, or `photos` would match as an id.
  routes.get('/branches/:branch_id/members/photos', async (c) => {
    const actor = c.get('actor');
    if (!STAFF.has(actor.role) && actor.role !== ROLE.member) throw new DomainError('FORBIDDEN');
    const query = parseQuery(c.req.query(), MemberPhotosQuery);
    const ids = [...new Set(query.ids.split(',').map((id) => id.toLowerCase()))];
    const now = nowOf(deps);
    const rows = await withActor(deps.db, actor, (tx) => photoRows(tx, ids));
    const data = await signPhotos(deps.store, rows, ids, dateNow(deps));
    return okList(c, data, { next_cursor: null, has_more: false, as_of: ts(now) });
  });

  // The member's own photo, acting role member only; the member is the session's, never the request's.
  routes.put('/branches/:branch_id/members/me/photo', async (c) => {
    const actor = c.get('actor');
    if (actor.role !== ROLE.member) throw new DomainError('FORBIDDEN');
    const body = parseBody(await jsonObject(c), MemberPhotoBody);
    return runIdempotent<StoredPhotoResult, Prepared>(
      c,
      'member.photo',
      body,
      async (tx, _operationId, prepared) => {
        const today = localDateOf(nowOf(deps), PILOT_TIME_ZONE);
        return { status: 200, data: await setMyPhoto(tx, actor, body, prepared, today) };
      },
      {
        prepare: (tx) => preparePhoto(tx, actor, deps.store, body),
        render: (stored) => withOwnPhoto(deps.store, stored, dateNow(deps)),
        // app.set_member_photo raises SQLSTATE 40001 when the slot moved while it waited for the old photo's row; the write
        // is database-only (the stored file was read in `prepare`), so it is run again and answers from the member as it
        // is now: a VERSION_CONFLICT the app reads again for, when the version moved with the slot, instead of a 503.
        retryTransientDb: true,
      },
    );
  });

  routes.get('/branches/:branch_id/members/:id', async (c) => {
    const actor = c.get('actor');
    const id = idParam(c);
    const today = localDateOf(nowOf(deps), PILOT_TIME_ZONE);
    const found = await withActor(deps.db, actor, async (tx) => {
      const member = await loadMemberView(tx, actor, id, today);
      // Only the member reading themself gets the photo: a member viewer is never shown another member's row.
      const photo = actor.role === ROLE.member ? ((await photoRows(tx, [member.id]))[0]?.row ?? null) : undefined;
      return { member, photo };
    });
    if (found.photo === undefined) return ok(c, found.member);
    return ok(c, await withOwnPhoto(deps.store, { member: found.member, photo: found.photo }, dateNow(deps)));
  });

  routes.post('/branches/:branch_id/members', async (c) => {
    const actor = c.get('actor');
    // D466: receptionists and the manager family without the fitness manager register clients, whatever the body says;
    // the check is before the transaction, and registerMember asks the database again.
    requirePermission(actor.role, 'members.register', 'STAFF_GRANT_REQUIRED');
    const raw = await jsonObject(c);
    // By hand first: a malformed phone is PHONE_INVALID, then a malformed client number CLIENT_NUMBER_INVALID, before
    // the rest of the body is looked at. A missing or non-text number is INVALID_REQUEST (stringField).
    if (!PHONE_E164.test(stringField(raw, 'phone_e164'))) throw new DomainError('PHONE_INVALID');
    checkRawNames(raw, { allowNone: true }); // NAME_INVALID: a name in the wrong script; no name at all is allowed (D466, L16)
    if (!CLIENT_NUMBER.test(stringField(raw, 'client_number'))) throw new DomainError('CLIENT_NUMBER_INVALID');
    const body = parseBody(raw, RegisterMemberBody);
    return runIdempotent(c, 'member.register', body, async (tx) => {
      const today = localDateOf(nowOf(deps), PILOT_TIME_ZONE);
      const registered = await registerMember(tx, actor, body, today);
      return { status: registered.restored ? 200 : 201, data: registered };
    });
  });

  routes.get('/branches/:branch_id/members/:id/packages', async (c) => {
    const actor = c.get('actor');
    const id = idParam(c);
    const query = parseQuery(c.req.query(), MemberPageQuery);
    const limit = parseLimit(query.limit);
    const after = decodeCursor(query.cursor, CURSOR_TS_ID);
    const now = nowOf(deps);
    const today = localDateOf(now, PILOT_TIME_ZONE);
    const result = await withActor(deps.db, actor, (tx) => listPackages(tx, actor, id, today, after, limit));
    return okList(c, result.rows, { next_cursor: result.next_cursor, has_more: result.has_more, as_of: ts(now) });
  });

  routes.get('/branches/:branch_id/members/:id/credits', async (c) => {
    const actor = c.get('actor');
    const id = idParam(c);
    const query = parseQuery(c.req.query(), MemberPageQuery);
    const limit = parseLimit(query.limit);
    const after = decodeCursor(query.cursor, CURSOR_TS_ID);
    const now = nowOf(deps);
    const result = await withActor(deps.db, actor, (tx) => listCredits(tx, actor, id, after, limit));
    return okList(c, result.rows, { next_cursor: result.next_cursor, has_more: result.has_more, as_of: ts(now) });
  });

  // Sales, imports and free workouts of a member with totals (plan 31, Task 6): history.read_counts, a trainer only for a trainee.
  routes.get('/branches/:branch_id/members/:id/purchases', async (c) => {
    const actor = c.get('actor');
    const id = idParam(c);
    if (!STAFF.has(actor.role)) throw new DomainError('FORBIDDEN');
    return ok(c, await withActor(deps.db, actor, (tx) => memberPurchases(tx, actor, id)));
  });

  // Whatever the body says (D305): the branch manager, vice manager, area manager and chain admin change a client number.
  routes.patch('/branches/:branch_id/members/:id/client-number', async (c) => {
    const actor = c.get('actor');
    const id = idParam(c);
    if (!STAFF.has(actor.role)) throw new DomainError('STAFF_GRANT_REQUIRED');
    requirePermission(actor.role, 'members.edit_client_number');
    const raw = await jsonObject(c);
    // By hand first, as at registration: a malformed number is CLIENT_NUMBER_INVALID, not a field error.
    if (!CLIENT_NUMBER.test(stringField(raw, 'client_number'))) throw new DomainError('CLIENT_NUMBER_INVALID');
    const body = parseBody(raw, UpdateClientNumberBody);
    return runIdempotent(c, 'member.client_number', { member_id: id, ...body }, async (tx, operationId) => {
      const today = localDateOf(nowOf(deps), PILOT_TIME_ZONE);
      return { status: 200, data: await updateClientNumber(tx, actor, id, body, operationId, today) };
    });
  });

  // Whatever the body says (D442): whoever may register a member may edit that member's two names (members.edit_names).
  routes.patch('/branches/:branch_id/members/:id/names', async (c) => {
    const actor = c.get('actor');
    const id = idParam(c);
    if (!STAFF.has(actor.role)) throw new DomainError('STAFF_GRANT_REQUIRED');
    requirePermission(actor.role, 'members.edit_names');
    const body = parseBody(await jsonObject(c), UpdateMemberNamesBody);
    return runIdempotent(c, 'member.names', { member_id: id, ...body }, async (tx, operationId) => {
      const today = localDateOf(nowOf(deps), PILOT_TIME_ZONE);
      return { status: 200, data: await updateMemberNames(tx, actor, id, body, operationId, today) };
    });
  });

  // Whatever the body says (D467): whoever may edit a member's names may edit gender and birth date (members.edit_names, a
  // trainer only for their own trainees). The email is never in this body: only the client changes it.
  routes.patch('/branches/:branch_id/members/:id/details', async (c) => {
    const actor = c.get('actor');
    const id = idParam(c);
    if (!STAFF.has(actor.role)) throw new DomainError('STAFF_GRANT_REQUIRED');
    requirePermission(actor.role, 'members.edit_names');
    const body = parseBody(await jsonObject(c), UpdateMemberDetailsBody);
    return runIdempotent(c, 'member.details', { member_id: id, ...body }, async (tx, operationId) => {
      const today = localDateOf(nowOf(deps), PILOT_TIME_ZONE);
      return { status: 200, data: await updateMemberDetails(tx, actor, id, body, operationId, today) };
    });
  });

  routes.post('/branches/:branch_id/members/:id/packages', async (c) => {
    const actor = c.get('actor');
    const id = idParam(c);
    if (!STAFF.has(actor.role)) throw new DomainError('STAFF_GRANT_REQUIRED');
    // Authority first: a trainer is refused whatever the body says (D101). A receptionist may enter a counselling package
    // only (plan 21, ruling 5): packages.sell_counselling is hers and packages.sell is not.
    if (!hasPermission(actor.role, 'packages.sell_counselling')) throw new DomainError('FORBIDDEN');
    const body = parseBody(await jsonObject(c), CreatePackageBody);
    // a sale from the price list is packages.sell; only a counselling entry without a price_id is the counselling grant
    requirePermission(actor.role, body.price_id === undefined && body.kind === 'counselling' ? 'packages.sell_counselling' : 'packages.sell');
    return runIdempotent(c, 'package.create', { member_id: id, ...body }, async (tx, operationId) => {
      const today = localDateOf(nowOf(deps), PILOT_TIME_ZONE);
      return { status: 201, data: await createPackage(tx, actor, id, body, operationId, today) };
    });
  });

  routes.post('/branches/:branch_id/members/:id/free-workouts', async (c) => {
    const actor = c.get('actor');
    const id = idParam(c);
    if (!STAFF.has(actor.role)) throw new DomainError('STAFF_GRANT_REQUIRED');
    // body shape first, then the permission (plan 31, Task 5): the manager family gives free workouts (D303)
    const body = parseBody(await jsonObject(c), FreeWorkoutBody);
    requirePermission(actor.role, 'credits.grant_free_workout');
    return runIdempotent(c, 'package.free_workout', { member_id: id, ...body }, async (tx, operationId) => {
      const today = localDateOf(nowOf(deps), PILOT_TIME_ZONE);
      return { status: 201, data: await grantFreeWorkout(tx, actor, id, body, operationId, today) };
    });
  });

  routes.post('/branches/:branch_id/members/:id/packages/:package_id/extend-expiry', async (c) => {
    const actor = c.get('actor');
    const id = idParam(c);
    const packageId = c.req.param('package_id');
    if (!UUID.test(packageId)) throw new DomainError('NOT_FOUND');
    if (!STAFF.has(actor.role)) throw new DomainError('STAFF_GRANT_REQUIRED');
    requirePermission(actor.role, 'packages.extend_expiry'); // D115, D222
    const body = parseBody(await jsonObject(c), ExtendExpiryBody);
    return runIdempotent(c, 'package.extend_expiry', { member_id: id, package_id: packageId, ...body }, async (tx, operationId) => {
      const today = localDateOf(nowOf(deps), PILOT_TIME_ZONE);
      return { status: 200, data: await extendExpiry(tx, actor, id, packageId, body, operationId, today) };
    });
  });

  routes.get('/branches/:branch_id/members/:id/trainer-assignments', async (c) => {
    const actor = c.get('actor');
    const id = idParam(c);
    const query = parseQuery(c.req.query(), MemberPageQuery);
    const limit = parseLimit(query.limit);
    const after = decodeCursor(query.cursor, CURSOR_TS_ID);
    const now = nowOf(deps);
    const result = await withActor(deps.db, actor, (tx) => listAssignments(tx, actor, id, after, limit));
    return okList(c, result.rows, { next_cursor: result.next_cursor, has_more: result.has_more, as_of: ts(now) });
  });

  routes.post('/branches/:branch_id/members/:id/trainer-assignments', async (c) => {
    const actor = c.get('actor');
    const id = idParam(c);
    // Authority first: only consultants and managers assign or reassign trainers, whatever the body says (D124).
    requirePermission(actor.role, 'members.reassign_trainer');
    const body = parseBody(await jsonObject(c), ReassignBody);
    return runIdempotent(c, 'member.reassign_trainer', { member_id: id, ...body }, async (tx, operationId) => {
      const today = localDateOf(nowOf(deps), PILOT_TIME_ZONE);
      return { status: 200, data: await reassignTrainer(tx, actor, id, body, operationId, today) };
    });
  });

  routes.get('/branches/:branch_id/members/:id/consultant-assignments', async (c) => {
    const actor = c.get('actor');
    const id = idParam(c);
    const query = parseQuery(c.req.query(), MemberPageQuery);
    const limit = parseLimit(query.limit);
    const after = decodeCursor(query.cursor, CURSOR_TS_ID);
    const now = nowOf(deps);
    const result = await withActor(deps.db, actor, (tx) => listConsultantAssignments(tx, actor, id, after, limit));
    return okList(c, result.rows, { next_cursor: result.next_cursor, has_more: result.has_more, as_of: ts(now) });
  });

  routes.post('/branches/:branch_id/members/:id/consultant-assignments', async (c) => {
    const actor = c.get('actor');
    const id = idParam(c);
    // Authority first: receptionists, consultants and managers assign consultants, whatever the body says (plan 21).
    if (!mayHandleConsultants(actor.role)) throw new DomainError('FORBIDDEN');
    const body = parseBody(await jsonObject(c), ReassignConsultantBody);
    return runIdempotent(c, 'member.reassign_consultant', { member_id: id, ...body }, async (tx, operationId) => {
      const today = localDateOf(nowOf(deps), PILOT_TIME_ZONE);
      return { status: 200, data: await reassignConsultant(tx, actor, id, body, operationId, today) };
    });
  });

  // Whatever the body says (D098, D213): the activity switch and the membership expiry need members.activity, the
  // revocation members.admission; the member_records guard trigger says the same.
  const managerOnly = (actor: { role: ActingRole }, permission: Permission): void => requirePermission(actor.role, permission);

  routes.post('/branches/:branch_id/members/:id/activity', async (c) => {
    const actor = c.get('actor');
    const id = idParam(c);
    managerOnly(actor, 'members.activity');
    const body = parseBody(await jsonObject(c), ActivityBody);
    return runIdempotent(c, 'member.activity', { member_id: id, ...body }, async (tx, operationId) => {
      const today = localDateOf(nowOf(deps), PILOT_TIME_ZONE);
      return { status: 200, data: await setActivity(tx, actor, id, body, operationId, today) };
    });
  });

  routes.post('/branches/:branch_id/members/:id/membership-expiry', async (c) => {
    const actor = c.get('actor');
    const id = idParam(c);
    managerOnly(actor, 'members.activity');
    const body = parseBody(await jsonObject(c), MembershipExpiryBody);
    return runIdempotent(c, 'member.membership_expiry', { member_id: id, ...body }, async (tx, operationId) => {
      const today = localDateOf(nowOf(deps), PILOT_TIME_ZONE);
      return { status: 200, data: await setMembershipExpiry(tx, actor, id, body, operationId, today) };
    });
  });

  routes.post('/branches/:branch_id/members/:id/revoke-admission', async (c) => {
    const actor = c.get('actor');
    const id = idParam(c);
    managerOnly(actor, 'members.admission');
    const body = parseBody(await jsonObject(c), RevokeBody);
    return runIdempotent(c, 'member.revoke_admission', { member_id: id, ...body }, async (tx, operationId) => {
      const today = localDateOf(nowOf(deps), PILOT_TIME_ZONE);
      return { status: 200, data: await revokeAdmission(tx, actor, id, body, operationId, today) };
    });
  });

  // A manager ends every session of a member (lost phone). D384: the fitness manager has no part in it.
  routes.post('/branches/:branch_id/members/:id/sessions/revoke', async (c) => {
    const actor = c.get('actor');
    const id = idParam(c);
    requirePermission(actor.role, 'members.sessions_revoke', 'STAFF_GRANT_REQUIRED');
    const body = parseBody(await jsonObject(c), RevokeSessionsBody);
    return runIdempotent(c, 'members.sessions_revoke', { member_id: id, ...body }, async (tx) => {
      // D500: a hidden client card is out of every staff action; its account may now be a staff member's own sessions
      await assertNotHidden(tx, id);
      const rows = await tx.execute<{ r: SessionsRevoked }>(
        sql`select app.member_sessions_revoke(${id}::uuid, ${body.reason}) as r`,
      );
      return { status: 200, data: rows[0]!.r };
    });
  });

  return routes;
}
