import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { asApi, connect, owner } from './support/db.js';
import { seedBranch, seedOrg, seedProvider, seedStaff, seedStaffActor } from './support/fixtures.js';

/** Per-organization staff serial numbers (D287): gapless, never reused, fixed once given. */

async function numberOf(staffId: string): Promise<number> {
  const [row] = await owner`select staff_number from app.staff_members where id = ${staffId}`;
  return row!['staff_number'] as number;
}

async function numbersIn(orgId: string): Promise<number[]> {
  const rows = await owner`
    select staff_number from app.staff_members where organization_id = ${orgId} order by staff_number`;
  return rows.map((r) => r['staff_number'] as number);
}

const insertStaff = (orgId: string, id = randomUUID()) =>
  owner`insert into app.staff_members (id, organization_id, display_name, state)
        values (${id}, ${orgId}, ${'staff-' + id}, 'active')`;

describe('staff serial numbers', () => {
  it('first staff member in a new org is 1, then 2, 3', async () => {
    const orgId = await seedOrg();
    const ids = [await seedStaff(orgId), await seedStaff(orgId), await seedStaff(orgId)];
    expect(await Promise.all(ids.map(numberOf))).toEqual([1, 2, 3]);
  });

  it('numbers are per organization', async () => {
    const a = await seedOrg();
    const b = await seedOrg();
    await seedStaff(a);
    await seedStaff(a);
    expect(await numberOf(await seedStaff(b))).toBe(1);
  });

  it('concurrent inserts get distinct consecutive numbers', async () => {
    const orgId = await seedOrg();
    await seedStaff(orgId);
    const c1 = connect();
    const c2 = connect();
    try {
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      let firstInserted!: () => void;
      const inserted = new Promise<void>((r) => (firstInserted = r));
      const t1 = c1.begin(async (tx) => {
        await tx`insert into app.staff_members (id, organization_id, display_name, state)
                 values (${randomUUID()}, ${orgId}, 'concurrent-1', 'active')`;
        firstInserted();
        await gate;
      });
      await inserted;
      // The second insert waits on the counter row until the first commits.
      const t2 = c2.begin(async (tx) => {
        await tx`insert into app.staff_members (id, organization_id, display_name, state)
                 values (${randomUUID()}, ${orgId}, 'concurrent-2', 'active')`;
      });
      await new Promise((r) => setTimeout(r, 200));
      release();
      await Promise.all([t1, t2]);
    } finally {
      await c1.end();
      await c2.end();
    }
    expect(await numbersIn(orgId)).toEqual([1, 2, 3]);
  });

  it('rolled-back insert leaves no committed gap', async () => {
    const orgId = await seedOrg();
    await seedStaff(orgId);
    await expect(
      owner.begin(async (tx) => {
        await tx`insert into app.staff_members (id, organization_id, display_name, state)
                 values (${randomUUID()}, ${orgId}, 'rolled-back', 'active')`;
        throw new Error('roll back');
      }),
    ).rejects.toThrow('roll back');
    await seedStaff(orgId);
    expect(await numbersIn(orgId)).toEqual([1, 2]);
  });

  it('a disabled member keeps the number, and it is never reused', async () => {
    const orgId = await seedOrg();
    const first = await seedStaff(orgId);
    await owner`update app.staff_members set state = 'disabled' where id = ${first}`;
    expect(await numberOf(first)).toBe(1);
    expect(await numberOf(await seedStaff(orgId))).toBe(2);
  });

  it('update of staff_number is refused for app_api and for the owner', async () => {
    const b = await seedBranch();
    const manager = await seedStaffActor(b, 'manager', { write: true });
    const { staffId } = await seedProvider(b, 'trainer');
    const before = await numberOf(staffId);
    await expect(owner`update app.staff_members set staff_number = 99 where id = ${staffId}`).rejects.toMatchObject({
      code: 'P0001',
      message: 'STAFF_NUMBER_FIXED',
    });
    await expect(
      asApi({ ...b, actor: manager }, (tx) => tx`update app.staff_members set staff_number = 99 where id = ${staffId}`),
    ).rejects.toMatchObject({ code: 'P0001', message: 'STAFF_NUMBER_FIXED' });
    // A rename by the same manager still works: only the number is fixed.
    await asApi({ ...b, actor: manager }, (tx) => tx`update app.staff_members set display_name = 'renamed' where id = ${staffId}`);
    expect(await numberOf(staffId)).toBe(before);
  });

  it('supplied staff_number on insert is overwritten', async () => {
    const orgId = await seedOrg();
    const id = randomUUID();
    await owner`insert into app.staff_members (id, organization_id, display_name, state, staff_number)
                values (${id}, ${orgId}, 'supplied', 'active', 500)`;
    expect(await numberOf(id)).toBe(1);
    await insertStaff(orgId);
    expect(await numbersIn(orgId)).toEqual([1, 2]);
  });

  it('backfill invariant: in every organization the numbers are 1..n and the counter equals the max', async () => {
    const bad = await owner`
      select s.organization_id, count(*)::int as n, max(s.staff_number) as max, min(s.staff_number) as min,
             count(distinct s.staff_number)::int as distinct_n, c.last_value
        from app.staff_members s
        left join app.org_counters c on c.organization_id = s.organization_id and c.counter = 'staff_number'
       group by s.organization_id, c.last_value
      having min(s.staff_number) <> 1 or max(s.staff_number) <> count(*)
          or count(distinct s.staff_number) <> count(*) or c.last_value is distinct from max(s.staff_number)`;
    expect(bad.map((r) => ({ ...r }))).toEqual([]);
  });

  it('app_api has no access to org_counters', async () => {
    const [row] = await owner`
      select has_table_privilege('app_api', 'app.org_counters', 'select, insert, update, delete') as any_priv`;
    expect(row!['any_priv']).toBe(false);
  });
});
