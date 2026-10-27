import { randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import { asApi, connect, expectRule, expectSqlState, owner } from './support/db.js';
import {
  assignTrainer,
  seedBranch,
  seedMemberActor,
  seedOperation,
  seedProvider,
  seedStaffActor,
  type Actor,
  type Branch,
} from './support/fixtures.js';

// Couple link requests (plan 21, Task 4; rulings 7-10, D201, D224). A consultant or manager asks to link two members;
// each answers in the app (or at the desk through a receptionist or manager); the second confirmation links them with
// the same writes as linkCouple. Answers go only through app.couple_request_answer. Requests are seeded as the owner;
// actor sessions run as app_api through asApi.

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const ctxOf = (b: Branch, actor: Actor) => ({ orgId: b.orgId, branchId: b.branchId, actor });
type MemberActor = Actor & { memberId: string };
type StaffActor = Actor & { staffId: string };
const staffOf = (b: Branch, role: 'trainer' | 'consultant' | 'receptionist' | 'manager') =>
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

/**
 * A branch with two member actors on one current trainer, the requesting consultant, and one open request between
 * them. `first` has the smaller member id (member_a), `second` the larger.
 */
async function world(opts: { mismatch?: boolean } = {}) {
  const b = await seedBranch();
  const trainer = await seedProvider(b, 'trainer');
  const other = await seedProvider(b, 'trainer');
  const consultant = await staffOf(b, 'consultant');
  const m1 = (await seedMemberActor(b)) as MemberActor;
  const m2 = (await seedMemberActor(b)) as MemberActor;
  const [first, second] = m1.memberId < m2.memberId ? [m1, m2] : [m2, m1];
  await assignTrainer(b, first.memberId, trainer.staffId);
  await assignTrainer(b, second.memberId, opts.mismatch === true ? other.staffId : trainer.staffId);
  const requestId = await seedRequest(b, first.memberId, second.memberId, consultant.staffId);
  return { b, trainer, other, consultant, first, second, requestId };
}
type World = Awaited<ReturnType<typeof world>>;

async function seedRequest(
  b: Branch,
  memberA: string,
  memberB: string,
  staffId: string,
  opts: { ageDays?: number; state?: 'open' | 'withdrawn' | 'expired' } = {},
): Promise<string> {
  const [lo, hi] = memberA < memberB ? [memberA, memberB] : [memberB, memberA];
  const id = randomUUID();
  const age = opts.ageDays ?? 0;
  const state = opts.state ?? 'open';
  await owner`
    insert into app.couple_link_requests
      (id, organization_id, branch_id, member_a, member_b, requested_by_staff_id, requested_at, expires_at,
       state, closed_at, withdrawn_by_staff_id)
    values (${id}, ${b.orgId}, ${b.branchId}, ${lo}, ${hi}, ${staffId},
            now() - make_interval(days => ${age}), now() - make_interval(days => ${age}) + interval '7 days',
            ${state},
            ${state === 'open' ? null : new Date().toISOString()}::timestamptz,
            ${state === 'withdrawn' ? staffId : null})`;
  return id;
}

const answer = (
  b: Branch,
  actor: Actor,
  requestId: string,
  memberId: string,
  ans: 'confirmed' | 'declined',
  via: 'app' | 'desk',
  operationId?: string,
) =>
  asApi(ctxOf(b, actor), async (tx) => {
    const rows = await tx`
      select state, couple_id::text as couple_id
      from app.couple_request_answer(${requestId}::uuid, ${memberId}::uuid, ${ans}, ${via},
                                     ${operationId ?? (await seedOperation(b))}::uuid)`;
    return rows[0] as { state: string; couple_id: string | null };
  });

const confirmApp = (w: World, who: MemberActor) =>
  answer(w.b, who, w.requestId, who.memberId, 'confirmed', 'app');

const requestRow = async (id: string) =>
  (await owner`select * from app.couple_link_requests where id = ${id}`)[0] as Record<string, unknown>;
const coupleCount = async (w: World) =>
  Number((await owner`select count(*)::int as n from app.couples where branch_id = ${w.b.branchId}`)[0]?.['n']);

describe('couple link requests', () => {
  it('member confirms own side only', async () => {
    const w = await world();
    // the other member's side, the desk route and a stranger are all refused
    await expectRule(answer(w.b, w.first, w.requestId, w.second.memberId, 'confirmed', 'app'), 'FORBIDDEN');
    await expectRule(answer(w.b, w.first, w.requestId, w.first.memberId, 'confirmed', 'desk'), 'FORBIDDEN');
    const stranger = (await seedMemberActor(w.b)) as MemberActor;
    await expectRule(answer(w.b, stranger, w.requestId, stranger.memberId, 'confirmed', 'app'), 'NOT_FOUND');
    expect(await requestRow(w.requestId)).toMatchObject({ a_answer: null, b_answer: null, state: 'open' });

    expect(await confirmApp(w, w.first)).toEqual({ state: 'open', couple_id: null });
    expect(await requestRow(w.requestId)).toMatchObject({
      a_answer: 'confirmed',
      a_via: 'app',
      a_desk_staff_id: null,
      b_answer: null,
      state: 'open',
    });
    expect(Number((await requestRow(w.requestId))['version'])).toBe(2);
    await expectRule(confirmApp(w, w.first), 'COUPLE_REQUEST_ANSWERED');
    expect(await coupleCount(w)).toBe(0);
  });

  it('second confirmation links', async () => {
    const w = await world();
    await confirmApp(w, w.first);
    const linked = await confirmApp(w, w.second);
    expect(linked.state).toBe('linked');
    expect(linked.couple_id).not.toBeNull();

    const [couple] = await owner`
      select member_a::text as a, member_b::text as b, linked_by_staff_id::text as by, unlinked_at
      from app.couples where id = ${linked.couple_id}`;
    expect(couple).toMatchObject({ a: w.first.memberId, b: w.second.memberId, by: w.consultant.staffId, unlinked_at: null });
    const members = await owner`
      select couple_id::text as c from app.member_records where id in (${w.first.memberId}, ${w.second.memberId})`;
    expect(members.map((m) => m['c'])).toEqual([linked.couple_id, linked.couple_id]);

    const req = await requestRow(w.requestId);
    expect(req).toMatchObject({ state: 'linked', couple_id: linked.couple_id, b_answer: 'confirmed', b_via: 'app' });
    expect(req['closed_at']).not.toBeNull();

    const audit = await owner`
      select subject_id::text as subject, actor_role, actor_staff_id, after_redacted
      from app.audit_log where action = 'couple.link' and after_redacted ->> 'couple_id' = ${linked.couple_id}`;
    expect(audit.map((a) => a['subject']).sort()).toEqual([w.first.memberId, w.second.memberId].sort());
    expect(audit[0]).toMatchObject({ actor_role: 'member', actor_staff_id: null });
    expect(audit[0]?.['after_redacted']).toMatchObject({ request_id: w.requestId });

    const events = await owner`
      select aggregate_kind, aggregate_id::text as aggregate_id, event_kind, payload
      from app.outbox_events where dedup_key = ${'couple.linked:' + linked.couple_id}`;
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ aggregate_kind: 'couple', aggregate_id: linked.couple_id, event_kind: 'couple.linked' });
    expect(events[0]?.['payload']).toEqual({
      couple_id: linked.couple_id,
      member_a: w.first.memberId,
      member_b: w.second.memberId,
      trainer_staff_id: w.trainer.staffId,
      request_id: w.requestId,
      requested_by_staff_id: w.consultant.staffId,
    });
    // a closed request answers nothing more
    await expectRule(confirmApp(w, w.second), 'COUPLE_REQUEST_CLOSED');
  });

  it('decline closes', async () => {
    const w = await world();
    const declined = await answer(w.b, w.second, w.requestId, w.second.memberId, 'declined', 'app');
    expect(declined).toEqual({ state: 'declined', couple_id: null });
    expect(await requestRow(w.requestId)).toMatchObject({ state: 'declined', b_answer: 'declined', a_answer: null });
    expect((await requestRow(w.requestId))['closed_at']).not.toBeNull();

    const events = await owner`
      select aggregate_kind, aggregate_id::text as aggregate_id, event_kind, payload
      from app.outbox_events where dedup_key = ${'couple_request.declined:' + w.requestId}`;
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ aggregate_kind: 'couple_request', aggregate_id: w.requestId });
    expect(events[0]?.['payload']).toEqual({
      request_id: w.requestId,
      declined_by_member_id: w.second.memberId,
      other_member_id: w.first.memberId,
      requested_by_staff_id: w.consultant.staffId,
    });
    await expectRule(confirmApp(w, w.first), 'COUPLE_REQUEST_CLOSED');
    expect(await coupleCount(w)).toBe(0);
  });

  it('expired request refuses answers', async () => {
    const w = await world();
    // marked expired
    const done = await freshPair(w.b);
    const marked = await seedRequest(w.b, done.x.memberId, done.y.memberId, w.consultant.staffId, { ageDays: 8, state: 'expired' });
    await expectRule(answer(w.b, done.x, marked, done.x.memberId, 'confirmed', 'app'), 'COUPLE_REQUEST_CLOSED');
    // an open row whose time ran out (the lazy case, ruling 8) is refused too and stays untouched
    const lapsed = await freshPair(w.b);
    const id = await seedRequest(w.b, lapsed.x.memberId, lapsed.y.memberId, w.consultant.staffId, { ageDays: 8 });
    await expectRule(answer(w.b, lapsed.x, id, lapsed.x.memberId, 'confirmed', 'app'), 'COUPLE_REQUEST_CLOSED');
    await expectRule(answer(w.b, lapsed.y, id, lapsed.y.memberId, 'declined', 'app'), 'COUPLE_REQUEST_CLOSED');
    expect(await requestRow(id)).toMatchObject({ state: 'open', a_answer: null, b_answer: null });
  });

  it('withdrawn request refuses answers', async () => {
    const w = await world();
    await owner`
      update app.couple_link_requests set state = 'withdrawn', closed_at = now(), withdrawn_by_staff_id = ${w.consultant.staffId}
      where id = ${w.requestId}`;
    await expectRule(confirmApp(w, w.first), 'COUPLE_REQUEST_CLOSED');
    await expectRule(answer(w.b, w.second, w.requestId, w.second.memberId, 'declined', 'app'), 'COUPLE_REQUEST_CLOSED');
    expect(await coupleCount(w)).toBe(0);
  });

  it('desk answer by receptionist', async () => {
    const w = await world();
    const receptionist = await staffOf(w.b, 'receptionist');
    const manager = await staffOf(w.b, 'manager');
    // staff must say it is the desk
    await expectRule(answer(w.b, receptionist, w.requestId, w.first.memberId, 'confirmed', 'app'), 'FORBIDDEN');
    expect(await answer(w.b, receptionist, w.requestId, w.first.memberId, 'confirmed', 'desk')).toEqual({
      state: 'open',
      couple_id: null,
    });
    expect(await requestRow(w.requestId)).toMatchObject({
      a_answer: 'confirmed',
      a_via: 'desk',
      a_desk_staff_id: receptionist.staffId,
    });
    // a manager records the other side; the link follows
    const linked = await answer(w.b, manager, w.requestId, w.second.memberId, 'confirmed', 'desk');
    expect(linked.state).toBe('linked');
    expect(await requestRow(w.requestId)).toMatchObject({ b_via: 'desk', b_desk_staff_id: manager.staffId });
  });

  it('trainer cannot answer', async () => {
    const w = await world();
    const trainer = await staffOf(w.b, 'trainer');
    const consultant = await staffOf(w.b, 'consultant');
    for (const actor of [trainer, consultant]) {
      for (const via of ['app', 'desk'] as const) {
        await expectRule(answer(w.b, actor, w.requestId, w.first.memberId, 'confirmed', via), 'FORBIDDEN');
      }
    }
    expect(await requestRow(w.requestId)).toMatchObject({ a_answer: null, b_answer: null, state: 'open' });
  });

  it('trainer mismatch at completion writes nothing', async () => {
    const w = await world({ mismatch: true });
    // the first confirmation is allowed; the final one re-checks the same trainer (ruling 7)
    await confirmApp(w, w.first);
    const operationId = await seedOperation(w.b);
    await expectRule(
      answer(w.b, w.second, w.requestId, w.second.memberId, 'confirmed', 'app', operationId),
      'COUPLE_TRAINER_MISMATCH',
    );
    expect(await requestRow(w.requestId)).toMatchObject({ state: 'open', a_answer: 'confirmed', b_answer: null, couple_id: null });
    expect(await coupleCount(w)).toBe(0);
    const members = await owner`
      select couple_id from app.member_records where id in (${w.first.memberId}, ${w.second.memberId})`;
    expect(members.map((m) => m['couple_id'])).toEqual([null, null]);
    expect(await owner`select 1 from app.audit_log where operation_id = ${operationId}`).toHaveLength(0);
    expect(await owner`select 1 from app.outbox_events where event_kind = 'couple.linked' and branch_id = ${w.b.branchId}`).toHaveLength(0);

    // staff fix the trainer; the same member confirms again
    await owner`update app.trainer_assignments set valid_until = now() where member_id = ${w.second.memberId}`;
    await owner`
      insert into app.trainer_assignments
        (organization_id, branch_id, member_id, trainer_staff_id, valid_from, reason, actor_role)
      values (${w.b.orgId}, ${w.b.branchId}, ${w.second.memberId}, ${w.trainer.staffId}, now(), 'fix', 'manager')`;
    expect((await confirmApp(w, w.second)).state).toBe('linked');
  });

  it('a member already linked elsewhere refuses the final confirmation', async () => {
    const w = await world();
    await confirmApp(w, w.first);
    const third = await seedMemberActor(w.b);
    await assignTrainer(w.b, third.memberId, w.trainer.staffId);
    const coupleId = randomUUID();
    const [lo, hi] = third.memberId < w.second.memberId ? [third.memberId, w.second.memberId] : [w.second.memberId, third.memberId];
    await owner.begin(async (tx) => {
      await tx`
        insert into app.couples (id, organization_id, branch_id, member_a, member_b, linked_by_staff_id)
        values (${coupleId}, ${w.b.orgId}, ${w.b.branchId}, ${lo}, ${hi}, ${w.consultant.staffId})`;
      await tx`update app.member_records set couple_id = ${coupleId} where id in (${lo}, ${hi})`;
    });
    await expectRule(confirmApp(w, w.second), 'MEMBER_ALREADY_LINKED');
    expect(await requestRow(w.requestId)).toMatchObject({ state: 'open', b_answer: null });
  });

  it('second open request for a member refused', async () => {
    const w = await world();
    const third = await seedMemberActor(w.b);
    await expectRule(seedRequest(w.b, w.second.memberId, third.memberId, w.consultant.staffId), 'COUPLE_REQUEST_OPEN');
    await expectRule(seedRequest(w.b, third.memberId, w.first.memberId, w.consultant.staffId), 'COUPLE_REQUEST_OPEN');
    await expectRule(seedRequest(w.b, w.first.memberId, w.second.memberId, w.consultant.staffId), 'COUPLE_REQUEST_OPEN');
    // two requests in one transaction are caught at commit too
    const fourth = await seedMemberActor(w.b);
    const fifth = await seedMemberActor(w.b);
    await expectRule(
      owner.begin(async (tx) => {
        for (const [x, y] of [[third, fourth], [fourth, fifth]] as const) {
          const [lo, hi] = x.memberId < y.memberId ? [x.memberId, y.memberId] : [y.memberId, x.memberId];
          await tx`
            insert into app.couple_link_requests
              (organization_id, branch_id, member_a, member_b, requested_by_staff_id, requested_at, expires_at)
            values (${w.b.orgId}, ${w.b.branchId}, ${lo}, ${hi}, ${w.consultant.staffId}, now(), now() + interval '7 days')`;
        }
      }),
      'COUPLE_REQUEST_OPEN',
    );
    // a closed request does not count
    await owner`
      update app.couple_link_requests set state = 'withdrawn', closed_at = now(), withdrawn_by_staff_id = ${w.consultant.staffId}
      where id = ${w.requestId}`;
    await seedRequest(w.b, w.second.memberId, third.memberId, w.consultant.staffId);
  });

  it('marking a lapsed request expired lets a new one in', async () => {
    const w = await world();
    const pair = await freshPair(w.b);
    const lapsed = await seedRequest(w.b, pair.x.memberId, pair.y.memberId, w.consultant.staffId, { ageDays: 8 });
    const third = await seedMemberActor(w.b);
    // still open at the database level, so a new request naming the member is refused...
    await expectRule(seedRequest(w.b, pair.x.memberId, third.memberId, w.consultant.staffId), 'COUPLE_REQUEST_OPEN');
    // ...until the consultant marks the past-due rows expired, as the API does first (ruling 8); only due rows move
    const marked = await asApi(ctxOf(w.b, w.consultant), async (tx) =>
      tx`update app.couple_link_requests set state = 'expired', closed_at = now()
         where id in (${lapsed}, ${w.requestId}) and state = 'open' and expires_at <= now() returning id::text as id`);
    expect(marked.map((r) => r['id'])).toEqual([lapsed]);
    expect(await requestRow(lapsed)).toMatchObject({ state: 'expired' });
    expect(await requestRow(w.requestId)).toMatchObject({ state: 'open' });
    await seedRequest(w.b, pair.x.memberId, third.memberId, w.consultant.staffId);
  });

  it('simultaneous confirmations link once', async () => {
    const w = await world();
    // Hold the lower member row so that both confirmations park on the first lock they take.
    const holder = connect();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let held!: () => void;
    const holding = new Promise<void>((resolve) => (held = resolve));
    const blocker = holder.begin(async (tx) => {
      await tx`select 1 from app.member_records where id = ${w.first.memberId} for update`;
      held();
      await gate;
    });
    blocker.catch(() => held());
    try {
      await holding;
      const opA = await seedOperation(w.b);
      const opB = await seedOperation(w.b);
      const firstConfirm = answer(w.b, w.first, w.requestId, w.first.memberId, 'confirmed', 'app', opA);
      await waitParked(1);
      const secondConfirm = answer(w.b, w.second, w.requestId, w.second.memberId, 'confirmed', 'app', opB);
      await waitParked(2);
      expect(await coupleCount(w)).toBe(0);
      release();
      await blocker;
      const results = await Promise.all([firstConfirm, secondConfirm]);
      expect(results.map((r) => r.state).sort()).toEqual(['linked', 'open']);
    } finally {
      release();
      await blocker.catch(() => undefined);
      await holder.end();
    }
    expect(await coupleCount(w)).toBe(1);
    const req = await requestRow(w.requestId);
    expect(req).toMatchObject({ state: 'linked', a_answer: 'confirmed', b_answer: 'confirmed' });
    const members = await owner`
      select couple_id::text as c from app.member_records where id in (${w.first.memberId}, ${w.second.memberId})`;
    expect(members.map((m) => m['c'])).toEqual([req['couple_id'], req['couple_id']]);
    expect(await owner`select 1 from app.outbox_events where event_kind = 'couple.linked' and branch_id = ${w.b.branchId}`).toHaveLength(1);
  });
});

/** Waits (bounded) until `n` backends running the answer function wait on a lock. */
async function waitParked(n: number): Promise<void> {
  const deadline = Date.now() + 10_000;
  for (;;) {
    const rows = await owner`
      select 1 from pg_stat_activity
       where wait_event_type = 'Lock' and query like ${'%couple_request_answer%'}`;
    if (rows.length >= n) return;
    if (Date.now() > deadline) throw new Error(`fewer than ${n} backends parked on the member lock`);
    await sleep(25);
  }
}

/** Two member actors with their own current trainer and no request. */
async function freshPair(b: Branch): Promise<{ x: MemberActor; y: MemberActor }> {
  const trainer = await seedProvider(b, 'trainer');
  const x = (await seedMemberActor(b)) as MemberActor;
  const y = (await seedMemberActor(b)) as MemberActor;
  await assignTrainer(b, x.memberId, trainer.staffId);
  await assignTrainer(b, y.memberId, trainer.staffId);
  return { x, y };
}

describe('couple link requests: table and policies', () => {
  it('row shape is enforced', async () => {
    const w = await world();
    const third = await seedMemberActor(w.b);
    const fourth = await seedMemberActor(w.b);
    const [lo, hi] = third.memberId < fourth.memberId ? [third.memberId, fourth.memberId] : [fourth.memberId, third.memberId];
    const insert = (from: string, until: string, a = lo, b = hi) => owner`
      insert into app.couple_link_requests
        (organization_id, branch_id, member_a, member_b, requested_by_staff_id, requested_at, expires_at)
      values (${w.b.orgId}, ${w.b.branchId}, ${a}, ${b}, ${w.consultant.staffId}, ${from}::timestamptz, ${until}::timestamptz)`;
    // the lifetime is exactly seven days
    await expectSqlState(insert('2027-01-01T00:00:00Z', '2027-01-09T00:00:00Z'), '23514', 'couple_link_requests_expiry_check');
    // member order: a < b
    await expectSqlState(insert('2027-01-01T00:00:00Z', '2027-01-08T00:00:00Z', hi, lo), '23514', 'couple_link_requests_member_order_check');
    // one answer cannot be half recorded
    await expectSqlState(
      owner`update app.couple_link_requests set a_answer = 'confirmed' where id = ${w.requestId}`,
      '23514',
      'couple_link_requests_a_answer_check',
    );
    // a linked state needs both confirmations and a couple
    await expectSqlState(
      owner`update app.couple_link_requests set state = 'linked', closed_at = now() where id = ${w.requestId}`,
      '23514',
      'couple_link_requests_linked_check',
    );
  });

  it('closed rows immutable', async () => {
    const w = await world();
    await confirmApp(w, w.first);
    await confirmApp(w, w.second);
    await expectRule(owner`update app.couple_link_requests set a_answer = 'declined' where id = ${w.requestId}`, 'APPEND_ONLY');
    await expectRule(owner`delete from app.couple_link_requests where id = ${w.requestId}`, 'APPEND_ONLY');
  });

  it('reads follow the role', async () => {
    const w = await world();
    const receptionist = await staffOf(w.b, 'receptionist');
    const trainer = await staffOf(w.b, 'trainer');
    const stranger = (await seedMemberActor(w.b)) as MemberActor;
    const count = (actor: Actor) =>
      asApi(ctxOf(w.b, actor), async (tx) =>
        Number((await tx`select count(*)::int as n from app.couple_link_requests`)[0]?.['n']));
    expect(await count(w.first)).toBe(1);
    expect(await count(w.second)).toBe(1);
    expect(await count(stranger)).toBe(0);
    expect(await count(receptionist)).toBe(1);
    expect(await count(w.consultant)).toBe(1);
    expect(await count(trainer)).toBe(0);
  });

  it('consultant and manager create and withdraw; nobody else', async () => {
    const w = await world();
    const third = await seedMemberActor(w.b);
    const fourth = await seedMemberActor(w.b);
    const [lo, hi] = third.memberId < fourth.memberId ? [third.memberId, fourth.memberId] : [fourth.memberId, third.memberId];
    const insertAs = (actor: StaffActor, byStaff = actor.staffId) => (tx: postgres.TransactionSql) => tx`
      insert into app.couple_link_requests
        (organization_id, branch_id, member_a, member_b, requested_by_staff_id, requested_at, expires_at)
      values (${w.b.orgId}, ${w.b.branchId}, ${lo}, ${hi}, ${byStaff}, now(), now() + interval '7 days')
      returning id::text as id`;
    for (const role of ['consultant', 'manager'] as const) {
      const actor = await staffOf(w.b, role);
      expect(await dry(w.b, actor, insertAs(actor))).toHaveLength(1);
      // naming someone else as the requester is refused
      await expectSqlState(asApi(ctxOf(w.b, actor), insertAs(actor, w.consultant.staffId)), '42501');
    }
    for (const role of ['receptionist', 'trainer'] as const) {
      const actor = await staffOf(w.b, role);
      await expectSqlState(asApi(ctxOf(w.b, actor), insertAs(actor)), '42501');
    }
    await expectSqlState(
      asApi(ctxOf(w.b, third), (tx) => tx`
        insert into app.couple_link_requests
          (organization_id, branch_id, member_a, member_b, requested_by_staff_id, requested_at, expires_at)
        values (${w.b.orgId}, ${w.b.branchId}, ${lo}, ${hi}, ${w.consultant.staffId}, now(), now() + interval '7 days')`),
      '42501',
    );

    // withdraw: open -> withdrawn by a consultant or manager, naming themselves
    const withdraw = (actor: StaffActor) => (tx: postgres.TransactionSql) => tx`
      update app.couple_link_requests
         set state = 'withdrawn', closed_at = now(), withdrawn_by_staff_id = ${actor.staffId}
       where id = ${w.requestId} returning id::text as id`;
    for (const role of ['consultant', 'manager'] as const) {
      const actor = await staffOf(w.b, role);
      expect(await dry(w.b, actor, withdraw(actor))).toHaveLength(1);
    }
    for (const role of ['receptionist', 'trainer'] as const) {
      const actor = await staffOf(w.b, role);
      await asApi(ctxOf(w.b, actor), async (tx) => expect(await withdraw(actor)(tx)).toHaveLength(0));
    }
    await asApi(ctxOf(w.b, w.first), async (tx) => {
      expect(await tx`update app.couple_link_requests set state = 'withdrawn' returning id`).toHaveLength(0);
    });
    // withdrawing as someone else, answering through the table, or expiring a request that is not due is refused
    const manager = await staffOf(w.b, 'manager');
    await expectRule(
      asApi(ctxOf(w.b, manager), (tx) => tx`
        update app.couple_link_requests set state = 'withdrawn', closed_at = now(), withdrawn_by_staff_id = ${w.consultant.staffId}
        where id = ${w.requestId}`),
      'FORBIDDEN',
    );
    await expectRule(
      asApi(ctxOf(w.b, manager), (tx) => tx`
        update app.couple_link_requests set a_answer = 'confirmed', a_answered_at = now(), a_via = 'app'
        where id = ${w.requestId}`),
      'FORBIDDEN',
    );
    await expectRule(
      asApi(ctxOf(w.b, manager), (tx) => tx`
        update app.couple_link_requests set state = 'expired', closed_at = now() where id = ${w.requestId}`),
      'FORBIDDEN',
    );
    expect(await requestRow(w.requestId)).toMatchObject({ state: 'open', a_answer: null });
  });

  it('other branches see nothing', async () => {
    const w = await world();
    const elsewhere = await seedBranch();
    const manager = await staffOf(elsewhere, 'manager');
    const rows = await asApi(ctxOf(elsewhere, manager), (tx) => tx`select id from app.couple_link_requests`);
    expect(rows).toHaveLength(0);
    expect(await requestRow(w.requestId)).toMatchObject({ state: 'open' });
  });
});
