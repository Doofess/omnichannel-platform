import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import { asApi, expectRule, expectSqlState, owner, withWorker } from './support/db.js';
import {
  seedBranch,
  seedMember,
  seedProvider,
  seedStaffActor,
  type Actor,
  type Branch,
} from './support/fixtures.js';

// Plan 33, Task 6 (D318, D321): the link request flow is closed. Open requests are withdrawn (or expired when past due)
// by one owner-only cutover function, app.couple_link_requests is history for the owner and the operator only, the answer
// functions are gone, couples_insert names the acting staff member, and couple_request.* events can no longer be written.

const ctxOf = (b: Branch, actor: Actor) => ({ orgId: b.orgId, branchId: b.branchId, actor });
type StaffActor = Actor & { staffId: string };
const staffOf = (b: Branch, role: 'trainer' | 'consultant' | 'receptionist' | 'manager' | 'vice_manager') =>
  seedStaffActor(b, role, { write: true }) as Promise<StaffActor>;

class Rollback extends Error {}
/** Runs `fn` as the actor and rolls the transaction back afterwards (it must not throw). */
async function dry<T>(b: Branch, actor: Actor, fn: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
  let out!: T;
  try {
    await asApi(ctxOf(b, actor), async (tx) => {
      out = await fn(tx);
      throw new Rollback();
    });
  } catch (e) {
    if (!(e instanceof Rollback)) throw e;
  }
  return out;
}

type Row = Record<string, unknown>;
const rowOf = async (id: string): Promise<Row> =>
  (await owner`select * from app.couple_link_requests where id = ${id}`)[0] as Row;

/** A request between two fresh members, seeded as the owner. */
async function seedRequest(
  b: Branch,
  staffId: string,
  opts: { ageDays?: number; state?: 'open' | 'declined' } = {},
): Promise<string> {
  const m1 = await seedMember(b);
  const m2 = await seedMember(b);
  const [lo, hi] = m1.memberId < m2.memberId ? [m1.memberId, m2.memberId] : [m2.memberId, m1.memberId];
  const id = randomUUID();
  const age = opts.ageDays ?? 0;
  const declined = opts.state === 'declined';
  await owner`
    insert into app.couple_link_requests
      (id, organization_id, branch_id, member_a, member_b, requested_by_staff_id, requested_at, expires_at,
       state, closed_at, a_answer, a_answered_at, a_via)
    values (${id}, ${b.orgId}, ${b.branchId}, ${lo}, ${hi}, ${staffId},
            now() - make_interval(days => ${age}), now() - make_interval(days => ${age}) + interval '7 days',
            ${declined ? 'declined' : 'open'}, ${declined ? new Date().toISOString() : null}::timestamptz,
            ${declined ? 'declined' : null}, ${declined ? new Date().toISOString() : null}::timestamptz,
            ${declined ? 'app' : null})`;
  return id;
}

describe('couple link requests: cutover (D318)', () => {
  it('withdraws open unexpired requests, expires past-due ones, leaves the rest, and returns the number closed', async () => {
    const b = await seedBranch();
    const consultant = await staffOf(b, 'consultant');
    const fresh = await seedRequest(b, consultant.staffId);
    const pastDue = await seedRequest(b, consultant.staffId, { ageDays: 8 });
    const declined = await seedRequest(b, consultant.staffId, { state: 'declined' });
    const declinedBefore = await rowOf(declined);

    const [r] = await owner`select app.close_open_couple_requests() as n`;
    expect(r?.['n']).toBe(2);

    const f = await rowOf(fresh);
    expect(f).toMatchObject({ state: 'withdrawn', withdrawn_by_staff_id: consultant.staffId });
    expect(f['closed_at']).not.toBeNull();
    const p = await rowOf(pastDue);
    expect(p).toMatchObject({ state: 'expired', withdrawn_by_staff_id: null });
    expect(p['closed_at']).not.toBeNull();
    expect(await rowOf(declined)).toEqual(declinedBefore);
    const [left] = await owner`select count(*)::int as n from app.couple_link_requests where state = 'open'`;
    expect(left?.['n']).toBe(0);
    // run again: nothing is open any more
    expect((await owner`select app.close_open_couple_requests() as n`)[0]?.['n']).toBe(0);
  });

  it('is owner only: app_api and app_worker cannot execute it', async () => {
    const b = await seedBranch();
    const [priv] = await owner`
      select has_function_privilege('app_api', 'app.close_open_couple_requests()', 'EXECUTE') as api,
             has_function_privilege('app_worker', 'app.close_open_couple_requests()', 'EXECUTE') as worker,
             has_function_privilege('public', 'app.close_open_couple_requests()', 'EXECUTE') as pub`;
    expect(priv).toEqual({ api: false, worker: false, pub: false });
    const manager = await staffOf(b, 'manager');
    await expectSqlState(asApi(ctxOf(b, manager), (tx) => tx`select app.close_open_couple_requests()`), '42501');
  });
});

describe('couple link requests: history only (D321)', () => {
  it('app_api and app_worker cannot select, insert or update the table', async () => {
    const b = await seedBranch();
    const consultant = await staffOf(b, 'consultant');
    const manager = await staffOf(b, 'manager');
    const id = await seedRequest(b, consultant.staffId, { state: 'declined' });
    for (const actor of [consultant, manager]) {
      await expectSqlState(asApi(ctxOf(b, actor), (tx) => tx`select id from app.couple_link_requests`), '42501');
      await expectSqlState(
        asApi(ctxOf(b, actor), (tx) => tx`update app.couple_link_requests set state = 'withdrawn' where id = ${id}`),
        '42501',
      );
      await expectSqlState(
        asApi(
          ctxOf(b, actor),
          (tx) => tx`
            insert into app.couple_link_requests
              (organization_id, branch_id, member_a, member_b, requested_by_staff_id, requested_at, expires_at)
            values (${b.orgId}, ${b.branchId}, ${randomUUID()}, ${randomUUID()}, ${actor.staffId!}, now(), now() + interval '7 days')`,
        ),
        '42501',
      );
    }
    await expectSqlState(withWorker((tx) => tx`select id from app.couple_link_requests`), '42501');
    await expectSqlState(withWorker((tx) => tx`select count(*) from app.couple_link_requests`), '42501');
    await expectSqlState(withWorker((tx) => tx`update app.couple_link_requests set state = 'withdrawn'`), '42501');
    expect(await rowOf(id)).toMatchObject({ state: 'declined' });
  });

  it('the answer functions are gone', async () => {
    const [r] = await owner`
      select to_regprocedure('app.couple_request_answer(uuid, uuid, text, text, uuid)') as answer,
             to_regprocedure('app.member_couple_requests()') as mine`;
    expect(r).toEqual({ answer: null, mine: null });
  });

  it('the table has no policy for app_api or app_worker, and the owner still has the immutable and no-delete triggers', async () => {
    const policies = await owner`select policyname from pg_policies where schemaname = 'app' and tablename = 'couple_link_requests'`;
    expect(policies).toHaveLength(0);
    const b = await seedBranch();
    const consultant = await staffOf(b, 'consultant');
    const id = await seedRequest(b, consultant.staffId, { state: 'declined' });
    await expectRule(owner`update app.couple_link_requests set a_answer = 'confirmed' where id = ${id}`, 'APPEND_ONLY');
    await expectRule(owner`delete from app.couple_link_requests where id = ${id}`, 'APPEND_ONLY');
  });
});

describe('couples_insert (plan 33)', () => {
  async function pair() {
    const b = await seedBranch();
    const trainer = await seedProvider(b, 'trainer');
    const m1 = await seedMember(b);
    const m2 = await seedMember(b);
    const [lo, hi] = m1.memberId < m2.memberId ? [m1.memberId, m2.memberId] : [m2.memberId, m1.memberId];
    return { b, trainer, lo, hi };
  }

  it('app_api inserts a couple only as the acting staff member, live', async () => {
    const { b, lo, hi } = await pair();
    const consultant = await staffOf(b, 'consultant');
    const other = await staffOf(b, 'manager');
    const insertAs = (linkedBy: string) => (tx: postgres.TransactionSql) => tx`
      insert into app.couples (organization_id, branch_id, member_a, member_b, linked_by_staff_id)
      values (${b.orgId}, ${b.branchId}, ${lo}, ${hi}, ${linkedBy})
      returning id`;
    // the acting staff member passes
    expect(await dry(b, consultant, insertAs(consultant.staffId))).toHaveLength(1);
    // naming another staff member is refused
    await expectSqlState(asApi(ctxOf(b, consultant), insertAs(other.staffId)), '42501');
    // a row that is born unlinked (consistent unlink columns) is refused
    await expectSqlState(
      asApi(
        ctxOf(b, consultant),
        (tx) => tx`
          insert into app.couples
            (organization_id, branch_id, member_a, member_b, linked_by_staff_id, unlinked_at, unlinked_by_staff_id, unlink_reason)
          values (${b.orgId}, ${b.branchId}, ${lo}, ${hi}, ${consultant.staffId}, now(), ${consultant.staffId}, 'born unlinked')`,
      ),
      '42501',
    );
  });

  it('a trainer and a receptionist still cannot insert one', async () => {
    const { b, lo, hi } = await pair();
    for (const role of ['trainer', 'receptionist'] as const) {
      const actor = await staffOf(b, role);
      await expectSqlState(
        asApi(
          ctxOf(b, actor),
          (tx) => tx`
            insert into app.couples (organization_id, branch_id, member_a, member_b, linked_by_staff_id)
            values (${b.orgId}, ${b.branchId}, ${lo}, ${hi}, ${actor.staffId})`,
        ),
        '42501',
      );
    }
  });
});

describe('outbox_events_insert (plan 33)', () => {
  const insertEvent = (b: Branch, aggregateKind: string, eventKind: string) => (tx: postgres.TransactionSql) => tx`
    insert into app.outbox_events
      (id, organization_id, branch_id, aggregate_kind, aggregate_id, aggregate_version, event_kind, payload_version, payload,
       dedup_key, occurred_at, available_at)
    values (${randomUUID()}, ${b.orgId}, ${b.branchId}, ${aggregateKind}, ${randomUUID()}, 1, ${eventKind}, 1, '{}'::jsonb,
            ${eventKind + ':' + randomUUID()}, now(), now())`;

  it('couple_request.created is refused for every staff role; couple.linked still works for a vice manager', async () => {
    const b = await seedBranch();
    for (const role of ['consultant', 'manager', 'vice_manager'] as const) {
      const actor = await staffOf(b, role);
      await expectSqlState(asApi(ctxOf(b, actor), insertEvent(b, 'couple_request', 'couple_request.created')), '42501');
      await expectSqlState(asApi(ctxOf(b, actor), insertEvent(b, 'couple_request', 'couple_request.declined')), '42501');
    }
    const vice = await staffOf(b, 'vice_manager');
    await dry(b, vice, insertEvent(b, 'couple', 'couple.linked'));
  });
});
