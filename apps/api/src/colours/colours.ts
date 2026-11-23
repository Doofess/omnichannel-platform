import type { MyColoursResponse } from '@omni/api-contract';
import { DomainError, ROLE, resolveColour, type ColourKey } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { branchOrg } from '../auth/actor.js';
import { withActor, type ActingRole, type ActorContext, type Db, type Tx } from '../db/client.js';
import { pgSqlState } from '../http/problem.js';

// Personal appointment colours (plan 22, D210). The colour routes carry no branch in their path, so the request acts
// as `account` and row security shows no appointment or type to it. Each write therefore looks for the branch and role
// of the caller from which the row is readable, then writes inside that context: a row the caller cannot read is
// NOT_FOUND, exactly like any other appointment the caller cannot see. The tables are private to the account.

type BranchEntry = { branch_id: string; admission?: string; member_id?: string; staff_roles?: string[] };

/** The caller's own (branch, role) contexts, grouped by branch: staff roles first, then the member binding. */
async function contextsOf(db: Db, actor: ActorContext): Promise<ActorContext[][]> {
  const entries = await withActor(db, actor, async (tx) => {
    const rows = await tx.execute<{ r: BranchEntry[] }>(sql`select app.me_branches() as r`);
    return rows[0]?.r ?? [];
  });
  const out: ActorContext[][] = [];
  for (const e of entries) {
    const roles = [...(e.staff_roles ?? [])] as ActingRole[];
    if (e.admission === 'admitted' && e.member_id !== undefined) roles.push('member');
    if (roles.length === 0) continue;
    const orgId = await branchOrg(db, actor.accountId, e.branch_id);
    if (orgId === null) continue;
    out.push(roles.map((role) => ({ accountId: actor.accountId, sessionId: actor.sessionId, role, orgId, branchId: e.branch_id })));
  }
  return out;
}

/** Row security refusing a write is a row the caller may not see: the same 404 as a missing one. */
async function guarded<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (pgSqlState(err) === '42501') throw new DomainError('NOT_FOUND');
    throw err;
  }
}

async function typeColours(tx: Tx): Promise<Map<string, ColourKey>> {
  const rows = await tx.execute<{ id: string; key: ColourKey }>(sql`
    select appointment_type_id::text as id, colour_key as key
    from app.user_type_colours where account_id = app.ctx_account()`);
  return new Map(rows.map((r) => [r.id, r.key]));
}

/** Every enabled appointment type of the caller's branches, each with the caller's type-level colour. */
export async function loadMyColours(db: Db, actor: ActorContext): Promise<MyColoursResponse> {
  const own = await withActor(db, actor, typeColours);
  const byId = new Map<string, MyColoursResponse['types'][number]>();
  for (const roles of await contextsOf(db, actor)) {
    // The type rows are the same whichever role reads them, but a role can be refused by row security (a staff grant
    // without the D202 phone check): the first role that returns rows wins, an empty one tries the next.
    let rows: { id: string; kind: string; name_he: string; name_en: string | null }[] = [];
    for (const ctx of roles) {
      rows = await withActor(db, ctx, (tx) =>
        tx.execute<{ id: string; kind: string; name_he: string; name_en: string | null }>(sql`
          select t.id::text as id, t.kind, t.name_he, t.name_en from app.appointment_types t where t.enabled`),
      );
      if (rows.length > 0) break;
    }
    for (const r of rows) {
      if (byId.has(r.id)) continue;
      byId.set(r.id, {
        appointment_type_id: r.id,
        kind: r.kind,
        name_he: r.name_he,
        name_en: r.name_en,
        colour: resolveColour({ appointmentKey: null, typeKey: own.get(r.id) ?? null, kind: r.kind }),
      });
    }
  }
  const types = [...byId.values()].sort((a, b) =>
    a.name_he < b.name_he ? -1 : a.name_he > b.name_he ? 1 : a.appointment_type_id < b.appointment_type_id ? -1 : 1,
  );
  return { types };
}

/** Sets (or, for null, clears) the caller's colour for one appointment type. NOT_FOUND when no role of theirs can read it. */
export async function saveTypeColour(db: Db, actor: ActorContext, typeId: string, key: ColourKey | null): Promise<void> {
  for (const roles of await contextsOf(db, actor)) {
    for (const ctx of roles) {
      const found = await guarded(() =>
        withActor(db, ctx, async (tx) => {
          const seen = await tx.execute(sql`select 1 from app.appointment_types where id = ${typeId}::uuid`);
          if (seen.length === 0) return false;
          if (key === null) {
            await tx.execute(sql`
              delete from app.user_type_colours
              where account_id = app.ctx_account() and appointment_type_id = ${typeId}::uuid`);
          } else {
            await tx.execute(sql`
              insert into app.user_type_colours (account_id, appointment_type_id, colour_key)
              values (app.ctx_account(), ${typeId}::uuid, ${key})
              on conflict (account_id, appointment_type_id)
              do update set colour_key = excluded.colour_key, updated_at = now()`);
          }
          return true;
        }),
      );
      if (found) return;
    }
  }
  throw new DomainError('NOT_FOUND');
}

/** Sets (or, for null, clears) the caller's colour for one appointment. NOT_FOUND when no role of theirs can read it. */
export async function saveAppointmentColour(
  db: Db,
  actor: ActorContext,
  appointmentId: string,
  key: ColourKey | null,
): Promise<void> {
  for (const roles of await contextsOf(db, actor)) {
    for (const ctx of roles) {
      const found = await guarded(() =>
        withActor(db, ctx, async (tx) => {
          const seen = await tx.execute(sql`select 1 from app.appointments where id = ${appointmentId}::uuid`);
          if (seen.length === 0) return false;
          if (key === null) {
            await tx.execute(sql`
              delete from app.user_appointment_colours
              where account_id = app.ctx_account() and appointment_id = ${appointmentId}::uuid`);
          } else {
            await tx.execute(sql`
              insert into app.user_appointment_colours (account_id, appointment_id, colour_key)
              values (app.ctx_account(), ${appointmentId}::uuid, ${key})
              on conflict (account_id, appointment_id)
              do update set colour_key = excluded.colour_key, updated_at = now()`);
          }
          return true;
        }),
      );
      if (found) return;
    }
  }
  throw new DomainError('NOT_FOUND');
}

// Trainee and couple colours (D469). Unlike the account-level writes above, these belong to one branch and to the
// trainer role: the route carries the branch, so each write runs once in the request's own branch actor. The role and
// the assignment are checked first (a refusal is NOT_FOUND, like any member the caller may not see), and the row
// security of the two tables repeats both checks as the final guard, so a 42501 is NOT_FOUND too. No version, event,
// outbox row or notice, and last write wins: the upsert never raises a unique violation under concurrency.

/** Sets (or, for null, clears) the acting trainer's colour for one of their trainees. */
export async function saveMemberColour(db: Db, actor: ActorContext, memberId: string, key: ColourKey | null): Promise<void> {
  await guarded(() =>
    withActor(db, actor, async (tx) => {
      const rows = await tx.execute<{ ok: boolean | null }>(sql`
        select (app.ctx_role() = ${ROLE.trainer} and app.actor_trains_member(${memberId}::uuid)
                and not exists (select 1 from app.member_records h where h.id = ${memberId}::uuid and h.hidden_at is not null)) as ok`);
      if (rows[0]?.ok !== true) throw new DomainError('NOT_FOUND');
      if (key === null) {
        await tx.execute(sql`
          delete from app.user_member_colours
          where account_id = app.ctx_account() and member_id = ${memberId}::uuid`);
      } else {
        await tx.execute(sql`
          insert into app.user_member_colours (account_id, organization_id, branch_id, member_id, colour_key)
          values (app.ctx_account(), app.ctx_org(), app.ctx_branch(), ${memberId}::uuid, ${key})
          on conflict (account_id, member_id)
          do update set colour_key = excluded.colour_key, updated_at = now()`);
      }
    }),
  );
}

/**
 * Sets (or, for null, clears) the acting trainer's colour for a live couple of their trainees. The couple id only finds
 * the live pair; the colour belongs to the pair, so an unlinked couple is NOT_FOUND and a relinked pair gets it back.
 */
export async function saveCoupleColour(db: Db, actor: ActorContext, coupleId: string, key: ColourKey | null): Promise<void> {
  await guarded(() =>
    withActor(db, actor, async (tx) => {
      const pair = await tx.execute<{ member_a: string; member_b: string; ok: boolean | null }>(sql`
        select c.member_a::text as member_a, c.member_b::text as member_b,
               (app.ctx_role() = ${ROLE.trainer} and app.actor_trains_member(c.member_a) and app.actor_trains_member(c.member_b)
                and not exists (select 1 from app.member_records h
                                 where h.id in (c.member_a, c.member_b) and h.hidden_at is not null)) as ok
        from app.couples c where c.id = ${coupleId}::uuid and c.unlinked_at is null`);
      const row = pair[0];
      if (row === undefined || row.ok !== true) throw new DomainError('NOT_FOUND');
      if (key === null) {
        await tx.execute(sql`
          delete from app.user_couple_colours
          where account_id = app.ctx_account() and member_a = ${row.member_a}::uuid and member_b = ${row.member_b}::uuid`);
      } else {
        await tx.execute(sql`
          insert into app.user_couple_colours (account_id, organization_id, branch_id, member_a, member_b, colour_key)
          values (app.ctx_account(), app.ctx_org(), app.ctx_branch(), ${row.member_a}::uuid, ${row.member_b}::uuid, ${key})
          on conflict (account_id, member_a, member_b)
          do update set colour_key = excluded.colour_key, updated_at = now()`);
      }
    }),
  );
}
