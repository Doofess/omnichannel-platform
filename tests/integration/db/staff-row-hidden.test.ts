import { beforeAll, describe, expect, it } from 'vitest';
import { asApi, owner, type ApiContext } from './support/db.js';
import {
  seedBranch,
  seedBranchIn,
  seedStaff,
  seedStaffActor,
  type Actor,
  type Branch,
} from './support/fixtures.js';

/**
 * D516 and D513: app.staff_admin_contacts() says whether the person's account holds this same number as its verified phone
 * and leaves out the email, home address and birth date of a person one of whose live roles in the acting branch ranks above
 * the viewer's acting role (app.staff_details_hidden). The audit rows of the person's details follow the same rule.
 */

const ctxOf = (b: Branch, actor: Actor): ApiContext => ({ orgId: b.orgId, branchId: b.branchId, actor });

type Row = {
  id: string;
  email: string | null;
  home_address: unknown;
  birth_date: string | null;
  started_on: string | null;
  phone_verified: boolean;
  details_hidden: boolean;
};

async function rowOf(b: Branch, viewer: Actor, staffId: string): Promise<Row | undefined> {
  const rows = await asApi(
    ctxOf(b, viewer),
    (tx) => tx`
      select staff_id::text as id, email, home_address, birth_date::text as birth_date, started_on::text as started_on,
             phone_verified, details_hidden
      from app.staff_admin_contacts() where staff_id = ${staffId}::uuid`,
  );
  return rows[0] as Row | undefined;
}

async function store(staffId: string, started = '2015-06-07'): Promise<void> {
  await owner`
    update app.staff_members
       set email = ${'p+' + staffId + '@example.invalid'}, birth_date = DATE '1980-02-03', started_on = ${started}::date,
           home_country = 'IL', home_city_code = 5000, home_street = 'הרצל', home_house_number = '1'
     where id = ${staffId}`;
}

async function grant(b: Branch, staffId: string, role: string): Promise<void> {
  await owner`
    insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
    values (${b.orgId}, ${b.branchId}, ${staffId}, ${role}, true, true)`;
}

async function auditRow(b: Branch, subject: string, action: string): Promise<void> {
  await owner`
    insert into app.audit_log (organization_id, branch_id, subject_kind, subject_id, action, actor_role)
    values (${b.orgId}, ${b.branchId}, 'staff', ${subject}, ${action}, 'system')`;
}

const visibleAudit = (b: Branch, viewer: Actor, subjects: string[]) =>
  asApi(
    ctxOf(b, viewer),
    (tx) => tx`
      select subject_id::text as id, action from app.audit_log
      where subject_id in ${tx(subjects)} order by action, subject_id`,
  );

type W = {
  b: Branch;
  b2: Branch;
  manager: Actor;
  manager2: Actor;
  vice: Actor;
  dual: Actor;
  trainer: Actor;
  everywhere: Actor;
  off: Actor;
};
let w: W;

beforeAll(async () => {
  const b = await seedBranch();
  const b2 = await seedBranchIn(b.orgId);
  const wr = { write: true };
  const manager = await seedStaffActor(b, 'manager', wr);
  const manager2 = await seedStaffActor(b, 'manager', wr);
  const vice = await seedStaffActor(b, 'vice_manager', wr);
  const dual = await seedStaffActor(b, 'vice_manager', wr);
  await grant(b, dual.staffId!, 'manager');
  const trainer = await seedStaffActor(b, 'trainer', wr);
  // A trainer here who is a manager only in the other branch.
  const everywhere = await seedStaffActor(b, 'trainer', wr);
  await owner`
    insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
    values (${b2.orgId}, ${b2.branchId}, ${everywhere.staffId!}, 'manager', true, true)`;
  // A manager whose access to this branch is switched off.
  const off = await seedStaffActor(b, 'manager', wr);
  await owner`
    insert into app.staff_branch_access_off (organization_id, branch_id, staff_id)
    values (${b.orgId}, ${b.branchId}, ${off.staffId!})`;
  for (const a of [manager, manager2, vice, dual, trainer, everywhere, off]) await store(a.staffId!);
  w = { b, b2, manager, manager2, vice, dual, trainer, everywhere, off };
});

describe('app.staff_admin_contacts: details_hidden (D516)', () => {
  it('a vice manager gets no email, address or birth date of the branch manager, and gets the start date', async () => {
    const r = await rowOf(w.b, w.vice, w.manager.staffId!);
    expect(r).toBeDefined();
    expect(r).toMatchObject({ details_hidden: true, email: null, home_address: null, birth_date: null, started_on: '2015-06-07' });
  });

  it('a branch manager gets a second branch manager\'s details', async () => {
    const r = await rowOf(w.b, w.manager, w.manager2.staffId!);
    expect(r?.details_hidden).toBe(false);
    expect(r?.email).not.toBeNull();
    expect(r?.birth_date).toBe('1980-02-03');
    expect(r?.home_address).not.toBeNull();
  });

  it('a vice manager gets a trainer\'s details', async () => {
    const r = await rowOf(w.b, w.vice, w.trainer.staffId!);
    expect(r?.details_hidden).toBe(false);
    expect(r?.email).not.toBeNull();
  });

  it('an area manager and a chain admin granted in this branch are hidden from the branch manager and the vice manager', async () => {
    // Their grants carry this branch, so the plain rank comparison of D516 covers them here; the rule is not the edit rule.
    const area = await seedStaffActor(w.b, 'area_manager', { write: true });
    const chain = await seedStaffActor(w.b, 'chain_admin', { write: true });
    for (const viewer of [w.manager, w.vice]) {
      for (const person of [area, chain]) {
        const r = await rowOf(w.b, viewer, person.staffId!);
        expect(r?.details_hidden).toBe(true);
        expect(r?.email).toBeNull();
        expect(r?.birth_date).toBeNull();
      }
    }
    // The area manager sees the branch manager's details, and not the chain admin's.
    expect((await rowOf(w.b, area, w.manager.staffId!))?.details_hidden).toBe(false);
    expect((await rowOf(w.b, area, chain.staffId!))?.details_hidden).toBe(true);
  });

  it('a role held only in another branch hides nothing', async () => {
    const r = await rowOf(w.b, w.vice, w.everywhere.staffId!);
    expect(r?.details_hidden).toBe(false);
    expect(r?.email).not.toBeNull();
    expect(r?.birth_date).toBe('1980-02-03');
  });

  it('a higher role whose access is off still hides', async () => {
    const r = await rowOf(w.b, w.vice, w.off.staffId!);
    expect(r?.details_hidden).toBe(true);
    expect(r?.email).toBeNull();
  });

  it('the viewer\'s own row is never hidden', async () => {
    // dual holds vice_manager and manager here and acts as vice_manager: the manager grant outranks the acting role.
    const r = await rowOf(w.b, w.dual, w.dual.staffId!);
    expect(r?.details_hidden).toBe(false);
    expect(r?.email).not.toBeNull();
    // Someone else who looks at the same person as a vice manager sees nothing.
    expect((await rowOf(w.b, w.vice, w.dual.staffId!))?.details_hidden).toBe(true);
  });
});

describe('app.staff_admin_contacts: phone_verified (D513)', () => {
  it('phone_verified is false with no account, true when the account\'s verified phone is this number, false after a number change', async () => {
    const lonely = await seedStaff(w.b.orgId);
    await grant(w.b, lonely, 'trainer');
    expect((await rowOf(w.b, w.manager, lonely))?.phone_verified).toBe(false);

    expect((await rowOf(w.b, w.manager, w.trainer.staffId!))?.phone_verified).toBe(true);

    await owner`update app.staff_members set phone_e164 = '+972509990001' where id = ${w.trainer.staffId!}`;
    expect((await rowOf(w.b, w.manager, w.trainer.staffId!))?.phone_verified).toBe(false);
    // Put it back so the account matches again.
    await owner`
      update app.staff_members sm set phone_e164 = a.verified_phone_e164
        from app.app_accounts a where a.id = sm.account_id and sm.id = ${w.trainer.staffId!}`;
    expect((await rowOf(w.b, w.manager, w.trainer.staffId!))?.phone_verified).toBe(true);
  });

  it('phone_verified is false for a person with an account that has no verified phone', async () => {
    const bare = await seedStaffActor(w.b, 'trainer', { phone: null, staffPhone: '+972509990002' });
    expect((await rowOf(w.b, w.manager, bare.staffId!))?.phone_verified).toBe(false);
  });
});

describe('audit_log_select with a hidden person (D516)', () => {
  it('a staff.details audit row of a hidden person is not selected, and one of a visible person is', async () => {
    const hidden = w.manager.staffId!;
    const visible = w.trainer.staffId!;
    await auditRow(w.b, hidden, 'staff.details');
    await auditRow(w.b, hidden, 'staff.roles');
    await auditRow(w.b, visible, 'staff.details');
    const seenByVice = await visibleAudit(w.b, w.vice, [hidden, visible]);
    expect(seenByVice.map((r) => `${r['action']}:${r['id']}`)).toEqual([
      `staff.details:${visible}`,
      `staff.roles:${hidden}`,
    ]);
    // The manager is not hidden from a peer: both staff.details rows show.
    const seenByPeer = await visibleAudit(w.b, w.manager2, [hidden, visible]);
    expect(seenByPeer.filter((r) => r['action'] === 'staff.details').map((r) => r['id']).sort()).toEqual([hidden, visible].sort());
  });
});
