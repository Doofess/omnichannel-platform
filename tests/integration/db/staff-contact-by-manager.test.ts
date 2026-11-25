import { randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import { beforeAll, describe, expect, it } from 'vitest';
import { asApi, expectRule, expectSqlState, owner, type ApiContext } from './support/db.js';
import {
  seedBranch,
  seedBranchIn,
  seedStaffActor,
  type Actor,
  type Branch,
} from './support/fixtures.js';

/**
 * D512d, D506, D467: a manager with staff.admin changes another staff member's email and home address through
 * app.set_staff_contact, the one write path the column barrier leaves open for it, and may write the staff.contact_changed
 * outbox event that makes the person's notice. app_api's own UPDATE of those columns stays FORBIDDEN. Synthetic values only.
 */

type Tx = postgres.TransactionSql;
const ctxOf = (b: Branch, actor: Actor): ApiContext => ({ orgId: b.orgId, branchId: b.branchId, actor });

type Addr = { city: number | null; street: string | null; house: string | null };
const HERZL: Addr = { city: 5000, street: 'הרצל', house: '7' };
const NONE: Addr = { city: null, street: null, house: null };

/** The function as the API calls it. */
function setContact(b: Branch, actor: Actor, staffId: string, email: string | null, a: Addr, setEmail: boolean, setAddress: boolean) {
  return asApi(
    ctxOf(b, actor),
    (tx) => tx`
      select app.set_staff_contact(${staffId}::uuid, ${email}::text, ${a.city}::integer, ${a.street}::text, ${a.house}::text,
                                   ${setEmail}::boolean, ${setAddress}::boolean)`,
  );
}

const stored = async (id: string) => {
  const [r] = await owner`
    select email, home_country, home_city_code, home_street, home_house_number, version::int as version
      from app.staff_members where id = ${id}`;
  return r!;
};

type W = {
  b: Branch;
  b2: Branch;
  other: Branch;
  manager: Actor;
  vice: Actor;
  fitness: Actor;
  trainer: Actor;
  target: Actor;
  senior: Actor;
  elsewhere: Actor;
  foreign: Actor;
  otherManager: Actor;
};
let w: W;

beforeAll(async () => {
  const b = await seedBranch();
  const b2 = await seedBranchIn(b.orgId);
  const other = await seedBranch();
  const wr = { write: true };
  w = {
    b,
    b2,
    other,
    manager: await seedStaffActor(b, 'manager', wr),
    vice: await seedStaffActor(b, 'vice_manager', wr),
    fitness: await seedStaffActor(b, 'fitness_manager', wr),
    trainer: await seedStaffActor(b, 'trainer', wr),
    target: await seedStaffActor(b, 'consultant', wr),
    senior: await seedStaffActor(b, 'manager', wr),
    elsewhere: await seedStaffActor(b2, 'trainer', wr),
    foreign: await seedStaffActor(other, 'trainer', wr),
    otherManager: await seedStaffActor(other, 'manager', wr),
  };
});

describe('app.set_staff_contact', () => {
  it('is a definer function with an empty search_path, executable by app_api only', async () => {
    const sig = 'app.set_staff_contact(uuid, text, integer, text, text, boolean, boolean)';
    const [r] = await owner`
      select has_function_privilege('app_api', ${sig}, 'EXECUTE') as api,
             has_function_privilege('app_worker', ${sig}, 'EXECUTE') as worker,
             has_function_privilege('anon', ${sig}, 'EXECUTE') as anon,
             has_function_privilege('authenticated', ${sig}, 'EXECUTE') as authenticated,
             has_function_privilege('public', ${sig}, 'EXECUTE') as pub,
             p.prosecdef as definer, p.proconfig as config
        from pg_proc p where p.oid = ${sig}::regprocedure`;
    expect(r).toMatchObject({ api: true, worker: false, anon: false, authenticated: false, pub: false, definer: true });
    expect(r?.['config']).toContain('search_path=""');
  });

  it('a staff.admin holder changes another person email and address, and the version moves once', async () => {
    const before = await stored(w.target.staffId!);
    await setContact(w.b, w.manager, w.target.staffId!, 'new.target@example.invalid', HERZL, true, true);
    const after = await stored(w.target.staffId!);
    expect(after).toMatchObject({
      email: 'new.target@example.invalid',
      home_country: 'IL',
      home_city_code: 5000,
      home_street: 'הרצל',
      home_house_number: '7',
    });
    expect(after['version']).toBe(Number(before['version']) + 1);
  });

  it('a vice manager does the same, and a flag left false leaves that value alone', async () => {
    await setContact(w.b, w.vice, w.target.staffId!, 'vice.set@example.invalid', NONE, true, false);
    expect(await stored(w.target.staffId!)).toMatchObject({ email: 'vice.set@example.invalid', home_street: 'הרצל' });
    await setContact(w.b, w.vice, w.target.staffId!, 'ignored@example.invalid', NONE, false, true);
    expect(await stored(w.target.staffId!)).toMatchObject({
      email: 'vice.set@example.invalid',
      home_country: null,
      home_city_code: null,
      home_street: null,
      home_house_number: null,
    });
  });

  it('a null email clears it, and nothing but the one staff row is written', async () => {
    const [c1] = await owner`select count(*)::int as n from app.customers where email like '%@example.invalid'`;
    await setContact(w.b, w.manager, w.target.staffId!, null, NONE, true, false);
    expect((await stored(w.target.staffId!))['email']).toBeNull();
    const [c2] = await owner`select count(*)::int as n from app.customers where email like '%@example.invalid'`;
    expect(c2?.['n']).toBe(c1?.['n']);
    expect((await stored(w.trainer.staffId!))['email']).toBeNull();
  });

  it('a fitness manager and a trainer get FORBIDDEN', async () => {
    for (const a of [w.fitness, w.trainer]) {
      await expectRule(setContact(w.b, a, w.target.staffId!, 'x@example.invalid', NONE, true, false), 'FORBIDDEN');
    }
    expect((await stored(w.target.staffId!))['email']).toBeNull();
  });

  it('a person of another branch, of another organization or unknown is NOT_FOUND', async () => {
    for (const id of [w.elsewhere.staffId!, w.foreign.staffId!, randomUUID()]) {
      await expectRule(setContact(w.b, w.manager, id, 'x@example.invalid', NONE, true, false), 'NOT_FOUND');
    }
    expect((await stored(w.elsewhere.staffId!))['email']).toBeNull();
  });

  it('a person who outranks the actor is ROLE_GRANT_FORBIDDEN', async () => {
    await expectRule(setContact(w.b, w.vice, w.senior.staffId!, 'x@example.invalid', NONE, true, false), 'ROLE_GRANT_FORBIDDEN');
    expect((await stored(w.senior.staffId!))['email']).toBeNull();
  });

  it('the actor own record is FORBIDDEN', async () => {
    await expectRule(setContact(w.b, w.manager, w.manager.staffId!, 'x@example.invalid', NONE, true, false), 'FORBIDDEN');
    await expectRule(setContact(w.b, w.manager, w.manager.staffId!, null, HERZL, false, true), 'FORBIDDEN');
    expect((await stored(w.manager.staffId!))['email']).toBeNull();
  });

  it('an unknown city is DETAILS_INVALID and a street without a city is DETAILS_INCOMPLETE', async () => {
    await expectRule(
      setContact(w.b, w.manager, w.target.staffId!, null, { city: 999999999, street: 'הרצל', house: '1' }, false, true),
      'DETAILS_INVALID',
    );
    await expectRule(
      setContact(w.b, w.manager, w.target.staffId!, null, { city: null, street: 'הרצל', house: null }, false, true),
      'DETAILS_INCOMPLETE',
    );
    expect((await stored(w.target.staffId!))['home_street']).toBeNull();
  });
});

describe('the barrier stays', () => {
  it('a direct UPDATE of the email or the address by app_api is FORBIDDEN, a manager included', async () => {
    await expectRule(
      asApi(ctxOf(w.b, w.manager), (tx) => tx`update app.staff_members set email = 'direct@example.invalid' where id = ${w.target.staffId!}`),
      'FORBIDDEN',
    );
    await expectRule(
      asApi(ctxOf(w.b, w.manager), (tx) => tx`update app.staff_members set home_street = 'x' where id = ${w.target.staffId!}`),
      'FORBIDDEN',
    );
  });
});

describe('the staff.contact_changed outbox event', () => {
  const insert = (b: Branch, over: { event?: string; aggregate?: string; state?: string; branch?: Branch } = {}) => (tx: Tx) => tx`
    insert into app.outbox_events
      (organization_id, branch_id, aggregate_kind, aggregate_id, aggregate_version, event_kind, payload_version,
       payload, dedup_key, occurred_at, available_at, state)
    values (${(over.branch ?? b).orgId}, ${(over.branch ?? b).branchId}, ${over.aggregate ?? 'staff'}, ${randomUUID()}, 2,
            ${over.event ?? 'staff.contact_changed'}, 1, '{}'::jsonb, ${'dedup-' + randomUUID()}, now(), now(),
            ${over.state ?? 'pending'})`;

  /** Runs in the actor's context and rolls back, so the rows do not pile up. */
  async function dry(b: Branch, actor: Actor, fn: (tx: Tx) => Promise<unknown>): Promise<void> {
    const stop = new Error('rollback');
    await asApi(ctxOf(b, actor), async (tx) => {
      await fn(tx);
      throw stop;
    }).catch((e: unknown) => {
      if (e !== stop) throw e;
    });
  }

  it('is admitted for a staff.admin holder', async () => {
    for (const a of [w.manager, w.vice]) await dry(w.b, a, insert(w.b));
  });

  it('is refused for a trainer, a consultant, a fitness manager and another aggregate, event kind, state or branch', async () => {
    await expectSqlState(dry(w.b, w.trainer, insert(w.b)), '42501');
    await expectSqlState(dry(w.b, w.target, insert(w.b)), '42501');
    await expectSqlState(dry(w.b, w.fitness, insert(w.b)), '42501');
    await expectSqlState(dry(w.b, w.manager, insert(w.b, { aggregate: 'member' })), '42501');
    await expectSqlState(dry(w.b, w.manager, insert(w.b, { event: 'staff.other' })), '42501');
    await expectSqlState(dry(w.b, w.manager, insert(w.b, { state: 'processed' })), '42501');
    await expectSqlState(dry(w.b, w.manager, insert(w.b, { branch: w.b2 })), '42501');
  });
});
