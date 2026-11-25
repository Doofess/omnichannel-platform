import { beforeAll, describe, expect, it } from 'vitest';
import { asApi, expectSqlState, owner, type ApiContext } from './support/db.js';
import {
  seedBranch,
  seedBranchIn,
  seedMemberActor,
  seedStaff,
  seedStaffActor,
  type Actor,
  type Branch,
} from './support/fixtures.js';

/**
 * D506 and D467: app_api cannot read a staff member's email, home address or birth date from app.staff_members in any
 * context. The one API read path is app.staff_admin_contacts(), which returns them only for the people the acting
 * staff.admin role administers.
 */

// The six of D506 and, since D510, the start date: staff.admin only.
const SIX = ['birth_date', 'email', 'home_city_code', 'home_country', 'home_house_number', 'home_street'];
const SEVEN = [...SIX, 'started_on'].sort();
const WORKER = ['account_id', 'display_name', 'form_of_address', 'id', 'name_en', 'name_he', 'organization_id', 'state'];

const accountCtx = (actor: Actor): ApiContext => ({ orgId: '', branchId: '', actor: { ...actor, role: 'account' } });
const ctxOf = (b: Branch, actor: Actor): ApiContext => ({ orgId: b.orgId, branchId: b.branchId, actor });

const contacts = (br: Branch, a: Actor) =>
  asApi(ctxOf(br, a), (tx) => tx`select staff_id::text as id, email, home_address, birth_date::text as birth_date, started_on::text as started_on from app.staff_admin_contacts()`);
const idsOf = (rows: readonly { [k: string]: unknown }[]) => rows.map((r) => String(r['id'])).sort();

type Addr = { city: number | null; street: string | null; house: string | null };
function setMyContact(actor: Actor, email: string | null, a: Addr, setEmail: boolean, setAddress: boolean) {
  return asApi(accountCtx(actor), async (tx) => {
    const [r] = await tx`
      select app.set_my_contact(${email}::text, ${a.city}::integer, ${a.street}::text, ${a.house}::text,
                                ${setEmail}::boolean, ${setAddress}::boolean) as v`;
    return Number(r?.['v']);
  });
}

type W = {
  b: Branch;
  b2: Branch;
  other: Branch;
  manager: Actor & { phone: string | null };
  manager3: Actor & { phone: string | null };
  manager4: Actor & { phone: string | null };
  vice: Actor;
  fitness: Actor;
  trainer: Actor;
  consultant: Actor;
  receptionist: Actor;
  member: Actor;
  dual: Actor;
  trainer2: Actor;
  manager2: Actor;
  foreign: Actor;
  otherManager: Actor;
  retired: string;
};
let w: W;

async function store(staffId: string, email: string, birth: string, started = '2015-06-07'): Promise<void> {
  await owner`
    update app.staff_members
       set email = ${email}, birth_date = ${birth}::date, started_on = ${started}::date,
           home_country = 'IL', home_city_code = 5000, home_street = 'הרצל', home_house_number = '1'
     where id = ${staffId}`;
}

beforeAll(async () => {
  const b = await seedBranch();
  const b2 = await seedBranchIn(b.orgId);
  const other = await seedBranch();
  const wr = { write: true };
  const manager = await seedStaffActor(b, 'manager', wr);
  const manager3 = await seedStaffActor(b, 'manager', wr);
  const manager4 = await seedStaffActor(b, 'manager', wr);
  const vice = await seedStaffActor(b, 'vice_manager', wr);
  const fitness = await seedStaffActor(b, 'fitness_manager', wr);
  const trainer = await seedStaffActor(b, 'trainer', wr);
  const consultant = await seedStaffActor(b, 'consultant', wr);
  const receptionist = await seedStaffActor(b, 'receptionist', wr);
  const member = await seedMemberActor(b);
  const dual = await seedStaffActor(b, 'manager', wr);
  await owner`
    insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
    values (${b.orgId}, ${b.branchId}, ${dual.staffId!}, 'trainer', true, true)`;
  const trainer2 = await seedStaffActor(b2, 'trainer', wr);
  const manager2 = await seedStaffActor(b2, 'manager', wr);
  const foreign = await seedStaffActor(other, 'trainer', wr);
  const otherManager = await seedStaffActor(other, 'manager', wr);
  const retired = await seedStaff(b.orgId);
  await owner`update app.staff_members set state = 'disabled' where id = ${retired}`;

  await store(trainer.staffId!, 'trainer@example.invalid', '1991-02-03');
  await store(trainer2.staffId!, 'trainer2@example.invalid', '1992-03-04');
  await store(foreign.staffId!, 'foreign@example.invalid', '1993-04-05');
  await store(retired, 'retired@example.invalid', '1994-05-06');
  await store(manager.staffId!, 'manager@example.invalid', '1985-01-02');
  w = {
    b, b2, other, manager, manager3, manager4, vice, fitness, trainer, consultant, receptionist, member, dual,
    trainer2, manager2, foreign, otherManager, retired,
  };
});

describe('privileges', () => {
  it('app_api reads every column but the seven and keeps INSERT and UPDATE; app_worker is unchanged', async () => {
    const unreadable = async (role: string, want: boolean) =>
      (
        await owner`
          select a.attname::text as name from pg_attribute a
           where a.attrelid = 'app.staff_members'::regclass and a.attnum > 0 and not a.attisdropped
             and has_column_privilege(${role}, a.attrelid, a.attnum, 'SELECT') = ${want}`
      )
        .map((r) => String(r['name']))
        .sort();
    expect(await unreadable('app_api', false)).toEqual(SEVEN);
    expect(await unreadable('app_worker', true)).toEqual(WORKER);
    const [t] = await owner`
      select has_table_privilege('app_api', 'app.staff_members', 'SELECT') as sel,
             has_table_privilege('app_api', 'app.staff_members', 'INSERT') as ins,
             has_table_privilege('app_api', 'app.staff_members', 'UPDATE') as upd,
             has_table_privilege('app_api', 'app.staff_members', 'DELETE') as del`;
    expect({ ...t }).toEqual({ sel: false, ins: true, upd: true, del: false });
  });

  it('staff_admin_contacts is a definer function with an empty search_path, executable by app_api only', async () => {
    const sig = 'app.staff_admin_contacts()';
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
});

describe('direct reads are refused in every context', () => {
  const contexts: [string, () => ApiContext][] = [
    ['member', () => ctxOf(w.b, w.member)],
    ['trainer', () => ctxOf(w.b, w.trainer)],
    ['manager', () => ctxOf(w.b, w.manager)],
    ['account', () => accountCtx(w.manager)],
  ];
  for (const [name, ctx] of contexts) {
    it(`${name}: each of the seven columns, select *, the whole row and a WHERE on a column are 42501`, async () => {
      for (const col of SEVEN) {
        await expectSqlState(asApi(ctx(), (tx) => tx.unsafe(`select ${col} from app.staff_members limit 1`)), '42501');
      }
      await expectSqlState(asApi(ctx(), (tx) => tx`select * from app.staff_members`), '42501');
      await expectSqlState(asApi(ctx(), (tx) => tx`select to_jsonb(sm) from app.staff_members sm`), '42501');
      await expectSqlState(asApi(ctx(), (tx) => tx`select sm from app.staff_members sm`), '42501');
      await expectSqlState(asApi(ctx(), (tx) => tx`select 1 from app.staff_members where email is not null`), '42501');
    });

    it(`${name}: count(*) still works`, async () => {
      const [r] = await asApi(ctx(), (tx) => tx`select count(*)::int as n from app.staff_members`);
      expect(typeof r?.['n']).toBe('number');
    });
  }

  it('the other columns read as before under the row policies', async () => {
    const read = (c: ApiContext, id: string) =>
      asApi(c, (tx) => tx`select id, name_he, name_en, state, gender from app.staff_members where id = ${id}`);
    expect(await read(ctxOf(w.b, w.trainer), w.manager.staffId!)).toHaveLength(1);
    expect(await read(ctxOf(w.b, w.trainer), w.trainer2.staffId!)).toHaveLength(1);
    expect(await read(ctxOf(w.b, w.member), w.manager.staffId!)).toHaveLength(0);
    expect(await read(ctxOf(w.b, w.manager), w.foreign.staffId!)).toHaveLength(0);
  });
});

describe('the start date (D510) is written only under staff.admin', () => {
  // updateStaffDetails and createStaff write started_on directly (INSERT and UPDATE are table-level). What keeps a
  // non-admin out is the row policies staff_members_insert and staff_members_update, which require staff.admin.
  const setDate = (br: Branch, a: Actor, id: string, d: string) =>
    asApi(ctxOf(br, a), (tx) => tx`update app.staff_members set started_on = ${d}::date where id = ${id} returning id::text as id`);

  it('an UPDATE by a fitness manager, a trainer, a consultant, a receptionist or a member changes no row', async () => {
    for (const a of [w.fitness, w.trainer, w.consultant, w.receptionist, w.member]) {
      expect(await setDate(w.b, a, w.trainer.staffId!, '2020-01-01')).toEqual([]);
    }
    const [o] = await owner`select started_on::text as d from app.staff_members where id = ${w.trainer.staffId!}`;
    expect(o?.['d']).toBe('2015-06-07');
  });

  it('an INSERT with a start date by a fitness manager is refused', async () => {
    await expectSqlState(
      asApi(ctxOf(w.b, w.fitness), (tx) => tx`
        insert into app.staff_members (organization_id, display_name, name_en, state, phone_e164, started_on)
        values (${w.b.orgId}, 'X', 'X', 'invited', '+972501110001', '2020-01-01'::date)`),
      'P0001', // the permission check on the insert answers FORBIDDEN (a trigger), not the policy's 42501
    );
  });

  it('a manager (staff.admin) writes it, and RETURNING the column is refused', async () => {
    const rows = await setDate(w.b, w.manager, w.trainer.staffId!, '2016-02-03');
    expect(rows).toHaveLength(1);
    await expectSqlState(
      asApi(ctxOf(w.b, w.manager), (tx) => tx`update app.staff_members set started_on = '2015-06-07'::date where id = ${w.trainer.staffId!} returning started_on`),
      '42501',
    );
    await owner`update app.staff_members set started_on = '2015-06-07'::date where id = ${w.trainer.staffId!}`;
  });
});

describe('app.staff_admin_contacts()', () => {
  it('a manager gets the people in reach: the branch staff, themself and a person with no grant left', async () => {
    const rows = await contacts(w.b, w.manager);
    const ids = idsOf(rows);
    expect(ids).toContain(w.trainer.staffId);
    expect(ids).toContain(w.manager.staffId);
    expect(ids).toContain(w.retired);
    expect(ids).not.toContain(w.trainer2.staffId);
    expect(ids).not.toContain(w.foreign.staffId);

    const row = rows.find((r) => r['id'] === w.trainer.staffId);
    expect(row?.['email']).toBe('trainer@example.invalid');
    expect(row?.['birth_date']).toBe('1991-02-03');
    expect(row?.['started_on']).toBe('2015-06-07');
    const [expected] = await owner`
      select app.home_address_json(home_country, home_city_code, home_street, home_house_number) as j
        from app.staff_members where id = ${w.trainer.staffId!}`;
    expect(expected?.['j']).not.toBeNull();
    expect(row?.['home_address']).toEqual(expected?.['j']);

    const bare = rows.find((r) => r['id'] === w.vice.staffId);
    expect(bare).toMatchObject({ email: null, home_address: null, birth_date: null, started_on: null });
  });

  it('a vice manager gets the same ids as the manager', async () => {
    expect(idsOf(await contacts(w.b, w.vice))).toEqual(idsOf(await contacts(w.b, w.manager)));
  });

  it('a member, a trainer, a consultant, a receptionist and a fitness manager get no rows', async () => {
    for (const a of [w.member, w.trainer, w.consultant, w.receptionist, w.fitness]) {
      expect(await contacts(w.b, a)).toEqual([]);
    }
    const viaAccount = await asApi(accountCtx(w.manager), (tx) => tx`select * from app.staff_admin_contacts()`);
    expect(viaAccount).toEqual([]);
  });

  it('the acting role decides: dual gets nothing as trainer and the rows as manager', async () => {
    expect(await contacts(w.b, { ...w.dual, role: 'trainer' })).toEqual([]);
    const rows = await contacts(w.b, { ...w.dual, role: 'manager' });
    expect(idsOf(rows)).toContain(w.trainer.staffId);
  });

  it("the manager of another branch gets that branch's people only", async () => {
    const ids = idsOf(await contacts(w.b2, w.manager2));
    expect(ids).toContain(w.trainer2.staffId);
    expect(ids).not.toContain(w.trainer.staffId);
  });

  it("another organization's staff never appear", async () => {
    const theirs = idsOf(await contacts(w.other, w.otherManager));
    expect(theirs).toContain(w.foreign.staffId);
    for (const id of [w.trainer.staffId, w.manager.staffId, w.retired]) expect(theirs).not.toContain(id);
    for (const a of [w.manager, w.vice]) expect(idsOf(await contacts(w.b, a))).not.toContain(w.foreign.staffId);
    expect(idsOf(await contacts(w.b2, w.manager2))).not.toContain(w.foreign.staffId);
  });

  it('no rows once the session is revoked, or with access off here', async () => {
    await owner`update app.session_access set state = 'revoked' where id = ${w.manager3.sessionId}`;
    expect(await contacts(w.b, w.manager3)).toEqual([]);
    await owner`
      insert into app.staff_branch_access_off (organization_id, branch_id, staff_id)
      values (${w.b.orgId}, ${w.b.branchId}, ${w.manager4.staffId!})`;
    expect(await contacts(w.b, w.manager4)).toEqual([]);
  });
});

describe('own values', () => {
  it('a staff member reads and saves their own email and address through their own functions', async () => {
    const v = await setMyContact(w.trainer, 'own@example.invalid', { city: 5000, street: 'דיזנגוף', house: '2' }, true, true);
    expect(v).toBeGreaterThan(0);
    const [me] = await asApi(accountCtx(w.trainer), (tx) => tx`select app.me_details() as r`);
    const d = me?.['r'] as { email: string | null; home_address: { street: string } | null; birth_date: string | null };
    expect(d.email).toBe('own@example.invalid');
    expect(d.home_address?.street).toBe('דיזנגוף');
    expect(d.birth_date).toBe('1991-02-03');

    const row = (await contacts(w.b, w.manager)).find((r) => r['id'] === w.trainer.staffId);
    expect(row?.['email']).toBe('own@example.invalid');
    expect((row?.['home_address'] as { street: string }).street).toBe('דיזנגוף');
  });
});

/**
 * The audit rows of a staff member's details hold the birth date (updateStaffDetails writes gender and birth_date before and
 * after). app.audit_log's SELECT policy admits the whole manager family, so without its own condition the fitness manager,
 * who does not hold staff.admin (D467), would read the date there. staff.names holds no personal detail and stays readable.
 */
describe('the audit trail of staff details', () => {
  const BIRTH = '1990-06-07';

  // The statements of updateStaffDetails and its audit() helper, as app_api in the actor's context.
  async function changeBirthDate(br: Branch, actor: Actor, staffId: string, birth: string): Promise<void> {
    await asApi(ctxOf(br, actor), async (tx) => {
      await tx`update app.staff_members set birth_date = ${birth}::date where id = ${staffId}`;
      await tx`
        insert into app.audit_log
          (organization_id, branch_id, subject_kind, subject_id, action, actor_user_id, actor_staff_id, actor_role,
           actor_session_id, before_redacted, after_redacted)
        values (${br.orgId}, ${br.branchId}, 'staff', ${staffId}, 'staff.details', app.ctx_account(), ${actor.staffId!},
                ${actor.role}, app.ctx_session(),
                ${JSON.stringify({ gender: null, birth_date: '1991-02-03' })}::text::jsonb,
                ${JSON.stringify({ gender: null, birth_date: birth })}::text::jsonb)`;
    });
  }

  async function writeNames(br: Branch, actor: Actor, staffId: string): Promise<void> {
    await asApi(ctxOf(br, actor), (tx) => tx`
      insert into app.audit_log
        (organization_id, branch_id, subject_kind, subject_id, action, actor_user_id, actor_staff_id, actor_role,
         actor_session_id, before_redacted, after_redacted)
      values (${br.orgId}, ${br.branchId}, 'staff', ${staffId}, 'staff.names', app.ctx_account(), ${actor.staffId!},
              ${actor.role}, app.ctx_session(),
              '{"name_he":null,"name_en":"Old"}'::jsonb, '{"name_he":null,"name_en":"New"}'::jsonb)`);
  }

  const readAudit = (br: Branch, actor: Actor, staffId: string, action: string) =>
    asApi(ctxOf(br, actor), (tx) => tx`
      select action, after_redacted->>'birth_date' as birth from app.audit_log
       where subject_id = ${staffId} and action = ${action}`);

  beforeAll(async () => {
    await changeBirthDate(w.b, w.manager, w.trainer.staffId!, BIRTH);
    await writeNames(w.b, w.manager, w.trainer.staffId!);
    await changeBirthDate(w.other, w.otherManager, w.foreign.staffId!, '1993-04-06');
    await writeNames(w.other, w.otherManager, w.foreign.staffId!);
  });

  it('a fitness manager, a trainer, a consultant, a receptionist and a member read no staff.details row', async () => {
    for (const a of [w.fitness, w.trainer, w.consultant, w.receptionist, w.member]) {
      expect(await readAudit(w.b, a, w.trainer.staffId!, 'staff.details')).toEqual([]);
    }
  });

  it('the manager and a vice manager read the row with the birth date in it', async () => {
    for (const a of [w.manager, w.vice]) {
      expect(await readAudit(w.b, a, w.trainer.staffId!, 'staff.details')).toEqual([
        { action: 'staff.details', birth: BIRTH },
      ]);
    }
  });

  it('a row of another action stays readable by the fitness manager', async () => {
    expect(await readAudit(w.b, w.fitness, w.trainer.staffId!, 'staff.names')).toEqual([
      { action: 'staff.names', birth: null },
    ]);
    expect(await readAudit(w.b, w.manager, w.trainer.staffId!, 'staff.names')).toHaveLength(1);
    for (const a of [w.trainer, w.consultant, w.receptionist, w.member]) {
      expect(await readAudit(w.b, a, w.trainer.staffId!, 'staff.names')).toEqual([]);
    }
  });

  it('the organization and branch conditions are unchanged', async () => {
    for (const action of ['staff.details', 'staff.names']) {
      // Another organization's manager reads nothing of this branch, and its own rows are visible to it only.
      expect(await readAudit(w.other, w.otherManager, w.trainer.staffId!, action)).toEqual([]);
      expect(await readAudit(w.b, w.manager, w.foreign.staffId!, action)).toEqual([]);
      expect(await readAudit(w.b2, w.manager2, w.trainer.staffId!, action)).toEqual([]);
    }
    expect(await readAudit(w.other, w.otherManager, w.foreign.staffId!, 'staff.details')).toEqual([
      { action: 'staff.details', birth: '1993-04-06' },
    ]);
    expect(await readAudit(w.other, w.otherManager, w.foreign.staffId!, 'staff.names')).toHaveLength(1);
  });
});
