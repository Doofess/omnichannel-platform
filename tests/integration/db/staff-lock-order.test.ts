import { randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import { afterEach, describe, expect, it } from 'vitest';
import { applyApiContext, connect, expectRule, expectSqlState, owner } from './support/db.js';
import { randomPhone, seedBranch, seedStaffActor, type Actor, type Branch } from './support/fixtures.js';

// Issue #164: every staff-administration write that can reach a trigger takes the locks in the documented order: the
// per-phone advisory lock, the account row, then the staff row. app.lock_staff_in_order does it; a backend waiting for
// the first two holds no staff row, so a person saving their own details (account row, then staff rows) or a phone attach
// (phone lock, then staff rows) never waits on it the other way round.

/** Connections opened by a test, ended after it even when an assertion throws. */
const open: postgres.Sql[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.end({ timeout: 5 })));
});

async function session(): Promise<{ c: postgres.Sql; pid: number }> {
  const c = connect();
  open.push(c);
  await c`begin`;
  await c`set local lock_timeout = '10s'`;
  const [r] = await c`select pg_backend_pid() as pid`;
  return { c, pid: r?.['pid'] as number };
}

/** A transaction as app_api with the actor's context, parked in the caller's hands. */
async function sessionAs(b: Branch, actor: Actor): Promise<{ c: postgres.Sql; pid: number }> {
  const s = await session();
  await s.c`set local role app_api`;
  await applyApiContext(s.c as unknown as postgres.TransactionSql, { orgId: b.orgId, branchId: b.branchId, actor });
  return s;
}

async function waitUntilBlocked(pid: number): Promise<void> {
  for (let i = 0; i < 100; i++) {
    const [r] = await owner`select 1 as blocked from pg_stat_activity where pid = ${pid} and wait_event_type = 'Lock'`;
    if (r) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`backend ${pid} never blocked on a lock`);
}

function start<T>(p: Promise<T>): Promise<T> {
  p.catch(() => {});
  return p;
}

type World = { b: Branch; manager: Actor; staffId: string; accountId: string; phone: string };

async function world(): Promise<World> {
  const b = await seedBranch();
  const manager = await seedStaffActor(b, 'manager', { write: true });
  const target = await seedStaffActor(b, 'trainer', { write: true });
  return { b, manager, staffId: target.staffId as string, accountId: target.accountId, phone: target.phone as string };
}

const holdPhone = (c: postgres.Sql, phone: string) =>
  c`select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(${'phone:' + phone}, 0))`;

/** True when another connection can lock the staff row at once. */
async function staffRowFree(staffId: string): Promise<boolean> {
  const c = connect();
  open.push(c);
  try {
    await c`begin`;
    await c`select 1 from app.staff_members where id = ${staffId} for update nowait`;
    await c`rollback`;
    return true;
  } catch (err) {
    if ((err as { code?: string }).code === '55P03') return false;
    throw err;
  }
}

describe('app.lock_staff_in_order', () => {
  it('lock_staff_in_order waits for the phone lock without holding the staff row', async () => {
    const w = await world();
    const a = await session();
    const m = await sessionAs(w.b, w.manager);
    await holdPhone(a.c, w.phone);

    const call = start(m.c`select app.lock_staff_in_order(${w.staffId}::uuid)`);
    await waitUntilBlocked(m.pid);
    expect(await staffRowFree(w.staffId)).toBe(true);

    await a.c`commit`;
    await call;
    // returned with the staff row locked: another connection cannot take it now
    expect(await staffRowFree(w.staffId)).toBe(false);
    await m.c`rollback`;
    expect(await staffRowFree(w.staffId)).toBe(true);
  });

  it('lock_staff_in_order waits for the account row without holding the staff row', async () => {
    const w = await world();
    const a = await session();
    const m = await sessionAs(w.b, w.manager);
    await a.c`select 1 from app.app_accounts where id = ${w.accountId} for update`;

    const call = start(m.c`select app.lock_staff_in_order(${w.staffId}::uuid)`);
    await waitUntilBlocked(m.pid);
    expect(await staffRowFree(w.staffId)).toBe(true);

    await a.c`commit`;
    await call;
    expect(await staffRowFree(w.staffId)).toBe(false);
    await m.c`rollback`;
  });

  it('a phone that changed between the read and the lock raises 40001', async () => {
    const w = await world();
    const a = await session();
    const m = await sessionAs(w.b, w.manager);
    await holdPhone(a.c, w.phone);

    const call = start(m.c`select app.lock_staff_in_order(${w.staffId}::uuid)`);
    await waitUntilBlocked(m.pid);
    // while the call waits on the old phone, the person's phone moves; the call's unlocked read is stale
    await a.c`update app.staff_members set phone_e164 = ${randomPhone()} where id = ${w.staffId}`;
    await a.c`commit`;
    await expectSqlState(call, '40001');
    await m.c`rollback`;
  });

  it('an actor without staff.admin gets STAFF_GRANT_REQUIRED', async () => {
    const w = await world();
    const trainer = await seedStaffActor(w.b, 'trainer', { write: true });
    const t = await sessionAs(w.b, trainer);
    await expectRule(t.c`select app.lock_staff_in_order(${w.staffId}::uuid)`, 'STAFF_GRANT_REQUIRED');
    await t.c`rollback`;
    expect(await staffRowFree(w.staffId)).toBe(true);
  });

  it('an unknown staff id returns', async () => {
    const w = await world();
    const m = await sessionAs(w.b, w.manager);
    await expect(m.c`select app.lock_staff_in_order(${randomUUID()}::uuid)`).resolves.toHaveLength(1);
    await m.c`rollback`;
  });
});
