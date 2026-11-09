import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import { afterEach, describe, expect, it } from 'vitest';
import { asApi, asApiRaw, connect, expectRule, expectSqlState, owner, type ApiContext } from './support/db.js';
import {
  deskDigest,
  deskReference,
  randomPhone,
  registerPhone,
  seedBranch,
  seedMember,
  seedStaff,
  seedStaffActor,
  type Actor,
  type Branch,
} from './support/fixtures.js';

// Plan R, Task 4 (D393): the desk reference is made by the API and the database keeps only its digest. The staff member's
// check counts misses; the third wrong reference closes the request as declined. desk_sign_in_approve compares the digest
// again, does not count, and answers only for an operation whose check matched.

const ctxOf = (b: Branch, actor: Actor): ApiContext => ({ orgId: b.orgId, branchId: b.branchId, actor });

const open: postgres.Sql[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.end({ timeout: 5 })));
});

async function waitParked(like: string, count: number): Promise<void> {
  const deadline = Date.now() + 10_000;
  for (;;) {
    const rows = await owner`
      select 1 from pg_stat_activity
       where wait_event_type = 'Lock' and wait_event = 'advisory' and query like ${like}`;
    if (rows.length >= count) return;
    if (Date.now() > deadline) throw new Error(`fewer than ${count} backends parked on an advisory lock for ${like}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

async function openRequest(b: Branch, phone: string, client: 'android' | 'windows' = 'android') {
  const { reference, digest: referenceDigest } = deskReference();
  const pickup = createHash('sha256').update(randomBytes(32)).digest();
  const rows = await asApiRaw(
    (tx) => tx`select * from app.desk_sign_in_open(
      ${b.branchId}::uuid, ${phone}, ${randomUUID()}::uuid, ${client}, ${pickup}, ${referenceDigest})`,
  );
  const [row] = await owner`select id from app.desk_verification_requests where pickup_digest = ${pickup}`;
  return { reference, referenceDigest, pickup, id: row?.['id'] as string, opened: rows[0]! };
}

// `operation` is the api_operations id runIdempotent hands to `prepare`; a fresh one stands for a new Idempotency-Key.
const check = (b: Branch, staff: Actor, requestId: string, digest: Buffer, operation: string = randomUUID()) =>
  asApi(ctxOf(b, staff), async (tx) => {
    const [r] = await tx`
      select app.desk_sign_in_reference_check(${requestId}::uuid, ${digest}, ${operation}::uuid) as r`;
    return r?.['r'] as string;
  });

// `operation` must be the id a matched check ran under: the database refuses an approval no counted check vouches for.
const approve = (
  b: Branch,
  staff: Actor,
  requestId: string,
  digest: Buffer,
  memberId: string | null,
  operation: string | null = randomUUID(),
) =>
  asApi(ctxOf(b, staff), async (tx) => {
    const [r] = await tx`
      select app.desk_sign_in_approve(${requestId}::uuid, ${digest}, ${memberId}::uuid, null::uuid, ${operation}::uuid) as r`;
    return r?.['r'] as { state: string };
  });

const approveStaff = (b: Branch, staff: Actor, requestId: string, digest: Buffer, staffId: string, operation: string) =>
  asApi(ctxOf(b, staff), async (tx) => {
    const [r] = await tx`
      select app.desk_sign_in_approve(${requestId}::uuid, ${digest}, null::uuid, ${staffId}::uuid, ${operation}::uuid) as r`;
    return r?.['r'] as { state: string; staff_id: string | null };
  });

const rowOf = async (id: string) =>
  (await owner`select state, reference_misses, decided_by_staff_id, decided_role, decided_session_id, decided_at
                 from app.desk_verification_requests where id = ${id}`)[0]!;

async function world() {
  const b = await seedBranch();
  const phone = randomPhone();
  const { memberId } = await seedMember(b, { phone });
  await registerPhone(b, memberId);
  const staff = await seedStaffActor(b, 'receptionist', { write: true });
  return { b, memberId, phone, staff };
}

const wrongFor = (r: { reference: string }) => deskDigest(r.reference === 'FFFFFF' ? '000000' : 'FFFFFF');

describe('the desk reference digest', () => {
  it('an open request keeps only a 32-byte reference digest', async () => {
    const { b, phone, staff } = await world();
    const o = await openRequest(b, phone);
    expect(Object.keys(o.opened)).toEqual(['expires_at']);
    const [row] = await owner`select reference_digest, reference_misses from app.desk_verification_requests where id = ${o.id}`;
    expect(Buffer.from(row!['reference_digest']).equals(o.referenceDigest)).toBe(true);
    expect(Buffer.from(row!['reference_digest'])).toHaveLength(32);
    expect(row!['reference_misses']).toBe(0);
    const listed = await asApi(ctxOf(b, staff), (tx) => tx`select * from app.desk_requests_open()`);
    const item = listed.find((r) => r['id'] === o.id)!;
    expect(item).toMatchObject({ kind: 'sign_in', client: 'android', phone_e164: phone });
    expect(Object.keys(item)).not.toContain('reference');
  });

  it('an open sign-in request needs a reference digest', async () => {
    const { b } = await world();
    await expectSqlState(
      owner`insert into app.desk_verification_requests
              (organization_id, branch_id, phone_e164, kind, install_id, client, pickup_digest)
            values (${b.orgId}, ${b.branchId}, ${randomPhone()}, 'sign_in', ${randomUUID()}, 'android', ${randomBytes(32)})`,
      '23514',
      'desk_verification_requests_sign_in_reference_check',
    );
    // and a digest of the wrong length is refused, as is a miss count above three
    await expectSqlState(
      owner`insert into app.desk_verification_requests
              (organization_id, branch_id, phone_e164, kind, install_id, client, pickup_digest, reference_digest)
            values (${b.orgId}, ${b.branchId}, ${randomPhone()}, 'sign_in', ${randomUUID()}, 'android', ${randomBytes(32)},
                    ${randomBytes(5)})`,
      '23514',
      'desk_verification_requests_reference_digest_len',
    );
    const { phone } = await world();
    const o = await openRequest(b, phone);
    await expectSqlState(
      Promise.resolve(owner`update app.desk_verification_requests set reference_misses = 4 where id = ${o.id}`),
      '23514',
      'desk_verification_requests_reference_misses_check',
    );
  });
});

describe('desk_sign_in_reference_check', () => {
  it('two misses then a match approves', async () => {
    const { b, memberId, phone, staff } = await world();
    const o = await openRequest(b, phone);
    expect(await check(b, staff, o.id, wrongFor(o))).toBe('mismatch');
    expect(await check(b, staff, o.id, wrongFor(o))).toBe('mismatch');
    expect((await rowOf(o.id)).reference_misses).toBe(2);
    const op = randomUUID();
    expect(await check(b, staff, o.id, o.referenceDigest, op)).toBe('match');
    expect((await rowOf(o.id)).state).toBe('open');
    expect(await approve(b, staff, o.id, o.referenceDigest, memberId, op)).toMatchObject({ state: 'approved' });
  });

  it('the third miss closes the request as declined, and the person poll reads declined', async () => {
    const { b, phone, staff } = await world();
    const o = await openRequest(b, phone);
    expect(await check(b, staff, o.id, wrongFor(o))).toBe('mismatch');
    expect(await check(b, staff, o.id, wrongFor(o))).toBe('mismatch');
    expect(await check(b, staff, o.id, wrongFor(o))).toBe('closed');
    const row = await rowOf(o.id);
    expect(row).toMatchObject({
      state: 'declined',
      reference_misses: 3,
      decided_by_staff_id: staff.staffId,
      decided_role: 'receptionist',
      decided_session_id: staff.sessionId,
    });
    expect(row['decided_at']).not.toBeNull();
    const [status] = await asApiRaw((tx) => tx`select state from app.desk_sign_in_status(${o.pickup})`);
    expect(status!['state']).toBe('declined');
    await expectRule(check(b, staff, o.id, wrongFor(o)), 'DESK_REQUEST_CLOSED');
    await expectRule(check(b, staff, o.id, o.referenceDigest), 'DESK_REQUEST_CLOSED');
    await expectRule(approve(b, staff, o.id, o.referenceDigest, null), 'DESK_REQUEST_CLOSED');
    const events = await owner`
      select actor_staff_id from app.admission_events where event_kind = 'desk_decline' and actor_staff_id = ${staff.staffId!}`;
    expect(events).toHaveLength(1);
  });

  it('a right reference after two misses still approves (the match does not reset or add a miss)', async () => {
    const { b, memberId, phone, staff } = await world();
    const o = await openRequest(b, phone);
    await check(b, staff, o.id, wrongFor(o));
    await check(b, staff, o.id, wrongFor(o));
    const op = randomUUID();
    expect(await check(b, staff, o.id, o.referenceDigest, op)).toBe('match');
    expect((await rowOf(o.id)).reference_misses).toBe(2);
    expect(await approve(b, staff, o.id, o.referenceDigest, memberId, op)).toMatchObject({ state: 'approved' });
  });

  it('a miss rerun under the same operation counts once (a lease take-over reruns prepare)', async () => {
    const { b, memberId, phone, staff } = await world();
    const o = await openRequest(b, phone);
    const first = randomUUID();
    expect(await check(b, staff, o.id, wrongFor(o), first)).toBe('mismatch');
    expect(await check(b, staff, o.id, wrongFor(o), first)).toBe('mismatch');
    expect((await rowOf(o.id)).reference_misses).toBe(1);
    const second = randomUUID();
    expect(await check(b, staff, o.id, wrongFor(o), second)).toBe('mismatch');
    // the first operation taken over again after another one counted: still one miss each
    expect(await check(b, staff, o.id, wrongFor(o), first)).toBe('mismatch');
    expect((await rowOf(o.id)).reference_misses).toBe(2);
    const op = randomUUID();
    expect(await check(b, staff, o.id, o.referenceDigest, op)).toBe('match');
    expect(await approve(b, staff, o.id, o.referenceDigest, memberId, op)).toMatchObject({ state: 'approved' });
  });

  it('desk_sign_in_approve answers DESK_REFERENCE_MISMATCH for a wrong digest and does not count it', async () => {
    const { b, memberId, phone, staff } = await world();
    const o = await openRequest(b, phone);
    for (let i = 0; i < 5; i += 1) await expectRule(approve(b, staff, o.id, wrongFor(o), memberId), 'DESK_REFERENCE_MISMATCH');
    await expectRule(approve(b, staff, o.id, null as unknown as Buffer, memberId), 'DESK_REFERENCE_MISMATCH');
    const row = await rowOf(o.id);
    expect(row).toMatchObject({ state: 'open', reference_misses: 0 });
  });

  it('a NULL operation is refused before anything is read or counted', async () => {
    const { b, phone, staff } = await world();
    const o = await openRequest(b, phone);
    const nullOp = (digest: Buffer) =>
      asApi(ctxOf(b, staff), async (tx) => {
        const [r] = await tx`select app.desk_sign_in_reference_check(${o.id}::uuid, ${digest}, null::uuid) as r`;
        return r?.['r'] as string;
      });
    await expectRule(nullOp(wrongFor(o)), 'INVALID_REQUEST');
    await expectRule(nullOp(wrongFor(o)), 'INVALID_REQUEST');
    await expectRule(nullOp(o.referenceDigest), 'INVALID_REQUEST');
    expect(await rowOf(o.id)).toMatchObject({ state: 'open', reference_misses: 0 });
    expect((await owner`select reference_match_operations as ops from app.desk_verification_requests where id = ${o.id}`)[0]!['ops']).toEqual([]);
    // checked before the request is looked up: not even a missing request or a trainer gets a different answer
    await expectRule(
      asApi(ctxOf(b, staff), (tx) => tx`select app.desk_sign_in_reference_check(${randomUUID()}::uuid, ${o.referenceDigest}, null::uuid)`),
      'INVALID_REQUEST',
    );
  });

  it('a match records its operation once, however often the same operation checks again', async () => {
    const { b, phone, staff } = await world();
    const o = await openRequest(b, phone);
    const op = randomUUID();
    expect(await check(b, staff, o.id, o.referenceDigest, op)).toBe('match');
    expect(await check(b, staff, o.id, o.referenceDigest, op)).toBe('match');
    const other = randomUUID();
    expect(await check(b, staff, o.id, o.referenceDigest, other)).toBe('match');
    const [row] = await owner`select reference_match_operations as ops from app.desk_verification_requests where id = ${o.id}`;
    expect([...row!['ops']].sort()).toEqual([op, other].sort());
  });

  it('concurrent wrong references close the request once', async () => {
    const { b, phone, staff } = await world();
    const second = await seedStaffActor(b, 'manager', { write: true });
    const o = await openRequest(b, phone);
    await owner`update app.desk_verification_requests set reference_misses = 1 where id = ${o.id}`;
    // Park both checks on the phone lock, held by a dedicated connection.
    const holder = connect();
    open.push(holder);
    await holder`begin`;
    await holder`select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(${'phone:' + phone}, 0))`;
    const answers = [staff, second].map((who) => {
      const p = check(b, who, o.id, wrongFor(o));
      p.catch(() => {});
      return p;
    });
    await waitParked('%desk_sign_in_reference_check%', 2);
    await holder`commit`;
    const got = await Promise.all(answers);
    expect([...got].sort()).toEqual(['closed', 'mismatch']);
    expect(await rowOf(o.id)).toMatchObject({ state: 'declined', reference_misses: 3 });
    expect(
      (await owner`select count(*)::int as n from app.admission_events where event_kind = 'desk_decline' and branch_id = ${b.branchId}`)[0]!['n'],
    ).toBe(1);
  });

  it('a right reference racing the third miss gets DESK_REQUEST_CLOSED or a match, never an extra miss', async () => {
    const { b, phone, staff } = await world();
    const o = await openRequest(b, phone);
    await owner`update app.desk_verification_requests set reference_misses = 2 where id = ${o.id}`;
    const holder = connect();
    open.push(holder);
    await holder`begin`;
    await holder`select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(${'phone:' + phone}, 0))`;
    const bad = check(b, staff, o.id, wrongFor(o));
    bad.catch(() => {});
    await waitParked('%desk_sign_in_reference_check%', 1);
    const good = check(b, staff, o.id, o.referenceDigest);
    good.catch(() => {});
    await waitParked('%desk_sign_in_reference_check%', 2);
    await holder`commit`;
    const [a, c] = await Promise.allSettled([bad, good]);
    expect(a.status === 'fulfilled' ? a.value : 'rejected').toBe('closed');
    expect(c.status).toBe('rejected');
    expect((c as PromiseRejectedResult).reason).toMatchObject({ message: 'DESK_REQUEST_CLOSED' });
    expect((await rowOf(o.id)).reference_misses).toBe(3);
  });

  it('refuses another branch and a role without members.desk_verify', async () => {
    const { b, phone, staff } = await world();
    const o = await openRequest(b, phone);
    const elsewhere = await seedBranch();
    const foreign = await seedStaffActor(elsewhere, 'receptionist', { write: true });
    await expectRule(check(elsewhere, foreign, o.id, o.referenceDigest), 'DESK_REQUEST_CLOSED');
    const trainer = await seedStaffActor(b, 'trainer', { write: true });
    await expectRule(check(b, trainer, o.id, o.referenceDigest), 'STAFF_GRANT_REQUIRED');
    expect((await rowOf(o.id)).reference_misses).toBe(0);
    expect(await check(b, staff, randomUUID(), o.referenceDigest).catch((e: Error) => e.message)).toBe('DESK_REQUEST_CLOSED');
  });

  it('refuses an expired request, a withdrawn one and a missing one', async () => {
    const { b, phone, staff } = await world();
    const old = await openRequest(b, phone);
    await owner`update app.desk_verification_requests set created_at = now() - interval '25 hours' where id = ${old.id}`;
    await expectRule(check(b, staff, old.id, old.referenceDigest), 'DESK_REQUEST_CLOSED');
    const gone = await openRequest(b, phone);
    await asApiRaw((tx) => tx`select app.desk_sign_in_withdraw(${gone.pickup})`);
    await expectRule(check(b, staff, gone.id, gone.referenceDigest), 'DESK_REQUEST_CLOSED');
  });
});

describe('desk_sign_in_approve is bound to a counted check', () => {
  it('the right digest with no matched check under the same operation answers DESK_REFERENCE_MISMATCH', async () => {
    const { b, memberId, phone, staff } = await world();
    const o = await openRequest(b, phone);
    // never checked at all, a NULL operation, and a check that matched under another operation
    await expectRule(approve(b, staff, o.id, o.referenceDigest, memberId, randomUUID()), 'DESK_REFERENCE_MISMATCH');
    await expectRule(approve(b, staff, o.id, o.referenceDigest, memberId, null), 'DESK_REFERENCE_MISMATCH');
    expect(await check(b, staff, o.id, o.referenceDigest, randomUUID())).toBe('match');
    await expectRule(approve(b, staff, o.id, o.referenceDigest, memberId, randomUUID()), 'DESK_REFERENCE_MISMATCH');
    expect(await rowOf(o.id)).toMatchObject({ state: 'open', reference_misses: 0 });
  });

  it('a check that missed under an operation does not vouch for it', async () => {
    const { b, memberId, phone, staff } = await world();
    const o = await openRequest(b, phone);
    const op = randomUUID();
    expect(await check(b, staff, o.id, wrongFor(o), op)).toBe('mismatch');
    await expectRule(approve(b, staff, o.id, o.referenceDigest, memberId, op), 'DESK_REFERENCE_MISMATCH');
  });

  it('approves after a matched check under the same operation', async () => {
    const { b, memberId, phone, staff } = await world();
    const o = await openRequest(b, phone);
    const op = randomUUID();
    expect(await check(b, staff, o.id, o.referenceDigest, op)).toBe('match');
    expect(await approve(b, staff, o.id, o.referenceDigest, memberId, op)).toMatchObject({ state: 'approved' });
    expect((await rowOf(o.id)).state).toBe('approved');
  });

  it('two staff members both get a match, the first approves and the second gets DESK_REQUEST_CLOSED', async () => {
    const { b, memberId, phone, staff } = await world();
    const second = await seedStaffActor(b, 'manager', { write: true });
    const o = await openRequest(b, phone);
    const opA = randomUUID();
    const opB = randomUUID();
    expect(await check(b, staff, o.id, o.referenceDigest, opA)).toBe('match');
    expect(await check(b, second, o.id, o.referenceDigest, opB)).toBe('match');
    expect(await approve(b, staff, o.id, o.referenceDigest, memberId, opA)).toMatchObject({ state: 'approved' });
    await expectRule(approve(b, second, o.id, o.referenceDigest, memberId, opB), 'DESK_REQUEST_CLOSED');
  });

  it('a disabled staff row named as the subject answers PHONE_NOT_REGISTERED and leaves the request open', async () => {
    const { b, staff } = await world();
    const phone = randomPhone();
    const staffId = await seedStaff(b.orgId, phone);
    const o = await openRequest(b, phone, 'windows');
    const op = randomUUID();
    expect(await check(b, staff, o.id, o.referenceDigest, op)).toBe('match');
    await owner`update app.staff_members set state = 'disabled' where id = ${staffId}`;
    await expectRule(approveStaff(b, staff, o.id, o.referenceDigest, staffId, op), 'PHONE_NOT_REGISTERED');
    expect((await rowOf(o.id)).state).toBe('open');
    // the same call succeeds once the row is active again, so the disabled state was the reason
    await owner`update app.staff_members set state = 'active' where id = ${staffId}`;
    expect(await approveStaff(b, staff, o.id, o.referenceDigest, staffId, op)).toMatchObject({
      state: 'approved',
      staff_id: staffId,
    });
  });

  it('two concurrent approvals of one request: one succeeds, the other gets DESK_REQUEST_CLOSED', async () => {
    const { b, memberId, phone, staff } = await world();
    const second = await seedStaffActor(b, 'manager', { write: true });
    const o = await openRequest(b, phone);
    const opA = randomUUID();
    const opB = randomUUID();
    expect(await check(b, staff, o.id, o.referenceDigest, opA)).toBe('match');
    expect(await check(b, second, o.id, o.referenceDigest, opB)).toBe('match');
    // Park both approvals on the phone lock, held by a dedicated connection, then let them race for the request row.
    const holder = connect();
    open.push(holder);
    await holder`begin`;
    await holder`select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(${'phone:' + phone}, 0))`;
    const runs = [
      approve(b, staff, o.id, o.referenceDigest, memberId, opA),
      approve(b, second, o.id, o.referenceDigest, memberId, opB),
    ];
    for (const r of runs) r.catch(() => {});
    await waitParked('%desk_sign_in_approve%', 2);
    await holder`commit`;
    const settled = await Promise.allSettled(runs);
    expect(settled.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    const failed = settled.filter((x): x is PromiseRejectedResult => x.status === 'rejected');
    expect(failed).toHaveLength(1);
    expect(failed[0]!.reason).toMatchObject({ message: 'DESK_REQUEST_CLOSED' });
    expect((await rowOf(o.id)).state).toBe('approved');
  });
});
