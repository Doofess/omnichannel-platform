import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  actorColumns,
  seedCouplesPackage,
  seedBranch,
  seedMemberActor,
  seedOperation,
  seedPackage,
  seedStaffActor,
  seedType,
  type Actor,
} from '../../../tests/integration/db/support/fixtures.js';
import { assignTrainer, cancelAppointment, seedBookingWorld, at, type BookingWorld } from './support/booking.js';
import { linkDirect } from './support/couples.js';
import { testApp, tokenFor } from './support/harness.js';

// Plan 15, Task 3: couple link and unlink and the partner on the Member card, over HTTP against the real database.
// Plan 33, Task 2: staff link two members directly (D315, D322-D324); the rest of the file links through linkDirect.
// Time is pinned to Monday 2027-01-04 (local date).

const { app, db } = testApp({ now: () => new Date('2027-01-04T10:00:00Z') });
let w: BookingWorld;
let coupleType: string;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };
type Member = Actor & { memberId: string };

beforeAll(async () => {
  w = await seedBookingWorld();
  coupleType = await seedType(w.b, 'couples_session', 60);
}, 120_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

async function send(
  method: 'GET' | 'POST',
  actor: Actor,
  role: string,
  path: string,
  body?: Record<string, unknown>,
  key: string = randomUUID(),
): Promise<Res> {
  const headers: Record<string, string> = { authorization: `Bearer ${await tokenFor(actor)}`, 'x-acting-role': role };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET') headers['idempotency-key'] = key;
  const res = await app.request(`/api/v1/branches/${w.b.branchId}/${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as Json };
}

function expectProblem(res: Res, status: number, code: string): void {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  expect(res.body['code']).toBe(code);
}

/** A member with the given current trainer (trainer A by default; null for none). */
async function newMember(trainer: string | null = w.trainerA.staffId): Promise<Member> {
  const m = await seedMemberActor(w.b);
  if (trainer !== null) await assignTrainer(w.b, m.memberId, trainer);
  return m;
}

async function versionOf(m: Member): Promise<number> {
  const res = await send('GET', w.consultant, 'consultant', `members/${m.memberId}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body['data']['version'] as number;
}

type Requester = { actor: Actor; role: 'consultant' | 'manager' };

/** Links a and b directly (reads both versions first); returns the couple id and the couple as the requester reads it. */
function link(a: Member, b: Member, requester: Requester = { actor: w.consultant, role: 'consultant' }) {
  return linkDirect(app, w.b.branchId, requester, a, b);
}

/** The raw POST /couples, the versions read just before; the Idempotency-Key is fresh unless given. */
async function postLink(
  a: Member,
  b: Member,
  actor: Actor = w.consultant,
  role: string = 'consultant',
  key?: string,
): Promise<Res> {
  return send(
    'POST',
    actor,
    role,
    'couples',
    { member_ids: [a.memberId, b.memberId], expected_member_versions: [await versionOf(a), await versionOf(b)] },
    key,
  );
}

/** Nothing of a link exists for these members: no couple row, no couple_id, no outbox event, no link audit. */
async function expectNothingWritten(...ms: Member[]): Promise<void> {
  const ids = ms.map((m) => m.memberId);
  const [couples] = await owner`
    select count(*)::int as n from app.couples where member_a in ${owner(ids)} or member_b in ${owner(ids)}`;
  expect(couples?.['n']).toBe(0);
  const [linked] = await owner`select count(*)::int as n from app.member_records where id in ${owner(ids)} and couple_id is not null`;
  expect(linked?.['n']).toBe(0);
  const [events] = await owner`
    select count(*)::int as n from app.outbox_events
    where event_kind = 'couple.linked' and (payload->>'member_a' in ${owner(ids)} or payload->>'member_b' in ${owner(ids)})`;
  expect(events?.['n']).toBe(0);
  const [audits] = await owner`
    select count(*)::int as n from app.audit_log where action = 'couple.link' and subject_id in ${owner(ids)}`;
  expect(audits?.['n']).toBe(0);
}

const unlinkBody = (version: number, reason = 'they stopped training together') => ({ reason, expected_version: version });

/** A future confirmed couples session for the pair, as the owner (the booking command arrives in Task 5). */
async function seedCouplesSession(coupleId: string, a: string, b: string, day = '2027-01-11', hhmm = '10:00'): Promise<string> {
  const pk = await seedCouplesPackage(w.b, a, b, { count: 3 });
  const operationId = await seedOperation(w.b);
  const id = randomUUID();
  const startsAt = at(day, hhmm);
  await owner.begin(async (tx) => {
    const creator = await actorColumns(tx, {
      account: w.trainerA.accountId,
      staff: w.trainerA.staffId,
      role: 'trainer',
    });
    await tx`
      insert into app.appointments
        (id, organization_id, branch_id, member_id, partner_member_id, couple_id, provider_staff_id,
         provider_profile_id, appointment_type_id, kind, starts_at, ends_at, availability_period_id,
         type_name_he_snapshot, type_name_en_snapshot, color_snapshot, duration_minutes,
         created_by_account_id, created_by_staff_id, created_by_role)
      select ${id}, ${w.b.orgId}, ${w.b.branchId}, ${a}, ${b}, ${coupleId}, ${w.trainerA.staffId}, ${w.profA},
             t.id, t.kind, ${startsAt}::timestamptz, ${startsAt}::timestamptz + interval '60 minutes',
             ${w.perA2}, t.name_he, t.name_en, t.color, 60,
             ${creator.account}, ${creator.staff}, ${creator.role}
      from app.appointment_types t
      where t.organization_id = ${w.b.orgId} and t.branch_id = ${w.b.branchId} and t.id = ${coupleType}`;
    for (const member of [a, b]) {
      const packageId = pk[member] as string;
      await tx`update app.workout_packages set used = used + 1 where id = ${packageId}`;
      await tx`
        insert into app.credit_ledger
          (organization_id, branch_id, member_id, package_id, appointment_id, entry_kind, delta, reason,
           actor_user_id, actor_staff_id, actor_role, operation_id)
        values (${w.b.orgId}, ${w.b.branchId}, ${member}, ${packageId}, ${id}, 'consume', -1, 'booking',
                ${creator.account}, ${creator.staff}, ${creator.role}, ${operationId})`;
    }
  });
  return id;
}

describe('link', () => {
  it('a consultant links two members: 201, members in the named order with the partner, versions move, audit and outbox are written', async () => {
    const a = await newMember();
    const b = await newMember();
    const va = await versionOf(a);
    const vb = await versionOf(b);
    const res = await postLink(a, b);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const { couple, members } = res.body['data'];
    const [lo, hi] = a.memberId < b.memberId ? [a, b] : [b, a];
    expect(couple).toMatchObject({
      member_a: { member_id: lo.memberId },
      member_b: { member_id: hi.memberId },
      unlinked_at: null,
      version: 1,
    });
    expect(typeof couple.linked_at).toBe('string');
    expect(members).toHaveLength(2);
    expect(members[0]).toMatchObject({ id: a.memberId, partner: { member_id: b.memberId } });
    expect(members[1]).toMatchObject({ id: b.memberId, partner: { member_id: a.memberId } });
    expect(members[0].version).toBeGreaterThan(va);
    expect(members[1].version).toBeGreaterThan(vb);
    expect(await versionOf(a)).toBe(members[0].version);

    const audit = await owner`
      select subject_id::text as id, actor_role, actor_staff_id::text as staff, before_redacted as before, after_redacted as after
      from app.audit_log where action = 'couple.link' and subject_id in (${a.memberId}, ${b.memberId})`;
    expect(audit.map((r) => r['id']).sort()).toEqual([a.memberId, b.memberId].sort());
    for (const r of audit) {
      expect(r['actor_role']).toBe('consultant');
      expect(r['staff']).toBe(w.consultant.staffId);
      expect(r['before']).toEqual({ couple_id: null });
      expect(r['after']).toEqual({
        couple_id: couple.id,
        partner_member_id: r['id'] === a.memberId ? b.memberId : a.memberId,
        via: 'direct',
      });
    }
    const events = await owner`
      select event_kind, aggregate_version::int as version, dedup_key, payload
      from app.outbox_events where aggregate_kind = 'couple' and aggregate_id = ${couple.id}`;
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ event_kind: 'couple.linked', version: 1, dedup_key: `couple.linked:${couple.id}` });
    expect(events[0]?.['payload']).toEqual({
      couple_id: couple.id,
      member_a: lo.memberId,
      member_b: hi.memberId,
      trainer_staff_id: w.trainerA.staffId,
      linked_by_staff_id: w.consultant.staffId,
      via: 'direct',
    });
    expect(events[0]?.['payload']).not.toHaveProperty('request_id');

    const card = await send('GET', w.consultant, 'consultant', `members/${a.memberId}`);
    expect(card.body['data']['partner']).toMatchObject({ member_id: b.memberId });
  });

  it('the manager family links too (D323): manager, vice manager, fitness manager, area manager, chain admin', async () => {
    const staff = [
      ['manager', w.manager],
      ['vice_manager', await seedStaffActor(w.b, 'vice_manager', { write: true })],
      ['fitness_manager', await seedStaffActor(w.b, 'fitness_manager', { write: true })],
      ['area_manager', await seedStaffActor(w.b, 'area_manager', { write: true })],
      ['chain_admin', await seedStaffActor(w.b, 'chain_admin', { write: true })],
    ] as const;
    for (const [role, actor] of staff) {
      const a = await newMember();
      const b = await newMember();
      const res = await postLink(a, b, actor, role);
      expect(res.status, `${role}: ${JSON.stringify(res.body)}`).toBe(201);
      const id = res.body['data']['couple']['id'] as string;
      const [row] = await owner`select linked_by_staff_id::text as by from app.couples where id = ${id}`;
      expect(row?.['by']).toBe(actor.staffId);
      const [ev] = await owner`select payload from app.outbox_events where aggregate_id = ${id}`;
      expect(ev?.['payload']['linked_by_staff_id']).toBe(actor.staffId);
    }
  });

  it('a trainer and a receptionist are FORBIDDEN and nothing is written', async () => {
    const a = await newMember();
    const b = await newMember();
    expectProblem(await postLink(a, b, w.trainerA, 'trainer'), 403, 'FORBIDDEN');
    expectProblem(await postLink(a, b, w.receptionist, 'receptionist'), 403, 'FORBIDDEN');
    await expectNothingWritten(a, b);
  });

  it('the same member twice is INVALID_REQUEST', async () => {
    const a = await newMember();
    const v = await versionOf(a);
    const res = await send('POST', w.consultant, 'consultant', 'couples', {
      member_ids: [a.memberId, a.memberId],
      expected_member_versions: [v, v],
    });
    expectProblem(res, 400, 'INVALID_REQUEST');
    expect(JSON.stringify(res.body)).toContain('member_ids');
    await expectNothingWritten(a);
  });

  it('a member who is not registered is INVALID_REQUEST', async () => {
    const a = await newMember();
    const b = await newMember();
    await owner`update app.member_records set admission_state = 'revoked' where id = ${b.memberId}`;
    expectProblem(await postLink(a, b), 400, 'INVALID_REQUEST');
    await expectNothingWritten(a, b);
  });

  it('a member who already has a partner is MEMBER_ALREADY_LINKED, before the version check', async () => {
    const a = await newMember();
    const b = await newMember();
    const c = await newMember();
    await link(a, b);
    expectProblem(await postLink(a, c), 409, 'MEMBER_ALREADY_LINKED');
    expectProblem(await postLink(c, b), 409, 'MEMBER_ALREADY_LINKED');
    // a stale version on top of a linked member still reports the link
    const stale = await send('POST', w.consultant, 'consultant', 'couples', {
      member_ids: [a.memberId, c.memberId],
      expected_member_versions: [1, await versionOf(c)],
    });
    expectProblem(stale, 409, 'MEMBER_ALREADY_LINKED');
    await expectNothingWritten(c);
  });

  it('a stale member version is VERSION_CONFLICT, on either side, and nothing is written', async () => {
    const a = await newMember();
    const b = await newMember();
    const va = await versionOf(a);
    const vb = await versionOf(b);
    const ids = [a.memberId, b.memberId];
    expectProblem(
      await send('POST', w.consultant, 'consultant', 'couples', { member_ids: ids, expected_member_versions: [va + 1, vb] }),
      409,
      'VERSION_CONFLICT',
    );
    expectProblem(
      await send('POST', w.consultant, 'consultant', 'couples', { member_ids: ids, expected_member_versions: [va, vb + 1] }),
      409,
      'VERSION_CONFLICT',
    );
    await expectNothingWritten(a, b);
  });

  it('an inactive member (switch off, or membership expired yesterday) is COUPLE_MEMBER_INACTIVE (D324); an expiry of today links', async () => {
    const a = await newMember();
    const off = await newMember();
    await owner`update app.member_records set active = false where id = ${off.memberId}`;
    expectProblem(await postLink(a, off), 422, 'COUPLE_MEMBER_INACTIVE');
    expectProblem(await postLink(off, a), 422, 'COUPLE_MEMBER_INACTIVE');
    await expectNothingWritten(a, off);

    const lapsed = await newMember();
    await owner`update app.member_records set membership_expires_on = '2027-01-03' where id = ${lapsed.memberId}`;
    expectProblem(await postLink(a, lapsed), 422, 'COUPLE_MEMBER_INACTIVE');
    await expectNothingWritten(a, lapsed);

    const today = await newMember();
    await owner`update app.member_records set membership_expires_on = '2027-01-04' where id = ${today.memberId}`;
    const ok = await postLink(a, today);
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
  });

  it('inactive is checked before the trainer: an inactive member with a different trainer is COUPLE_MEMBER_INACTIVE', async () => {
    const a = await newMember();
    const other = await newMember(w.trainerB.staffId);
    await owner`update app.member_records set active = false where id = ${other.memberId}`;
    expectProblem(await postLink(a, other), 422, 'COUPLE_MEMBER_INACTIVE');
    await expectNothingWritten(a, other);
  });

  it('different trainers, or a member with no trainer, give COUPLE_TRAINER_MISMATCH and nothing is written (D322)', async () => {
    const a = await newMember();
    const other = await newMember(w.trainerB.staffId);
    const none = await newMember(null);
    expectProblem(await postLink(a, other), 409, 'COUPLE_TRAINER_MISMATCH');
    expectProblem(await postLink(a, none), 409, 'COUPLE_TRAINER_MISMATCH');
    await expectNothingWritten(a, other, none);
  });

  it('a member id from another branch is NOT_FOUND and nothing is written', async () => {
    const a = await newMember();
    const foreign = await seedMemberActor(await seedBranch());
    const res = await send('POST', w.consultant, 'consultant', 'couples', {
      member_ids: [a.memberId, foreign.memberId],
      expected_member_versions: [await versionOf(a), 1],
    });
    expectProblem(res, 404, 'NOT_FOUND');
    await expectNothingWritten(a, foreign);
  });

  it('replaying one Idempotency-Key returns the first body: one couple, one event, two audit rows; a fresh key is MEMBER_ALREADY_LINKED', async () => {
    const a = await newMember();
    const b = await newMember();
    const key = randomUUID();
    const body = { member_ids: [a.memberId, b.memberId], expected_member_versions: [await versionOf(a), await versionOf(b)] };
    const first = await send('POST', w.consultant, 'consultant', 'couples', body, key);
    const again = await send('POST', w.consultant, 'consultant', 'couples', body, key);
    expect([first.status, again.status]).toEqual([201, 201]);
    expect(again.body['data']).toEqual(first.body['data']);
    const [couples] = await owner`select count(*)::int as n from app.couples where member_a in (${a.memberId}, ${b.memberId})`;
    expect(couples?.['n']).toBe(1);
    const [events] = await owner`select count(*)::int as n from app.outbox_events where aggregate_id = ${first.body['data']['couple']['id']}`;
    expect(events?.['n']).toBe(1);
    const [audits] = await owner`select count(*)::int as n from app.audit_log where action = 'couple.link' and subject_id in (${a.memberId}, ${b.memberId})`;
    expect(audits?.['n']).toBe(2);

    expectProblem(await postLink(a, b), 409, 'MEMBER_ALREADY_LINKED');
  });

  it('two staff link A+B and B+C at once: one 201, the other MEMBER_ALREADY_LINKED, B has one live couple and one event', async () => {
    const a = await newMember();
    const b = await newMember();
    const c = await newMember();
    const bodyAB = { member_ids: [a.memberId, b.memberId], expected_member_versions: [await versionOf(a), await versionOf(b)] };
    const bodyBC = { member_ids: [b.memberId, c.memberId], expected_member_versions: [await versionOf(b), await versionOf(c)] };
    const results = await Promise.all([
      send('POST', w.consultant, 'consultant', 'couples', bodyAB),
      send('POST', w.manager, 'manager', 'couples', bodyBC),
    ]);
    expect(results.map((r) => r.status).sort(), JSON.stringify(results.map((r) => r.body))).toEqual([201, 409]);
    expect(results.find((r) => r.status === 409)!.body['code']).toBe('MEMBER_ALREADY_LINKED');
    const [live] = await owner`
      select count(*)::int as n from app.couples
      where unlinked_at is null and (member_a = ${b.memberId} or member_b = ${b.memberId})`;
    expect(live?.['n']).toBe(1);
    const all = [a.memberId, b.memberId, c.memberId];
    const [events] = await owner`
      select count(*)::int as n from app.outbox_events
      where event_kind = 'couple.linked' and (payload->>'member_a' in ${owner(all)} or payload->>'member_b' in ${owner(all)})`;
    expect(events?.['n']).toBe(1);
  });
});

describe('unlink', () => {
  async function linked() {
    const a = await newMember();
    const b = await newMember();
    const { couple } = await link(a, b);
    return { a, b, couple };
  }

  it('a future confirmed couples session gives COUPLE_HAS_FUTURE_SESSIONS; a cancelled one does not block', async () => {
    const { a, b, couple } = await linked();
    const session = await seedCouplesSession(couple['id'], couple['member_a']['member_id'], couple['member_b']['member_id']);
    expectProblem(
      await send('POST', w.manager, 'manager', `couples/${couple['id']}/unlink`, unlinkBody(couple['version'])),
      409,
      'COUPLE_HAS_FUTURE_SESSIONS',
    );
    const [still] = await owner`select unlinked_at from app.couples where id = ${couple['id']}`;
    expect(still?.['unlinked_at']).toBeNull();
    await cancelAppointment(session);
    const res = await send('POST', w.consultant, 'consultant', `couples/${couple['id']}/unlink`, unlinkBody(couple['version']));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']['members'].map((m: Json) => m['id']).sort()).toEqual([a.memberId, b.memberId].sort());
  });

  it('a consultant is refused with COUPLE_HAS_FUTURE_SESSIONS for a session another staff member booked', async () => {
    const { couple } = await linked();
    await seedCouplesSession(couple['id'], couple['member_a']['member_id'], couple['member_b']['member_id']);
    expectProblem(
      await send('POST', w.consultant, 'consultant', `couples/${couple['id']}/unlink`, unlinkBody(couple['version'])),
      409,
      'COUPLE_HAS_FUTURE_SESSIONS',
    );
  });

  it('without sessions: 200, both partners null, the couple has unlinked_at, audit and outbox written, both versions move', async () => {
    const { a, b, couple } = await linked();
    const va = await versionOf(a);
    const vb = await versionOf(b);
    const res = await send('POST', w.manager, 'manager', `couples/${couple['id']}/unlink`, unlinkBody(couple['version']));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const data = res.body['data'];
    expect(typeof data['couple']['unlinked_at']).toBe('string');
    expect(data['couple']['version']).toBeGreaterThan(couple['version']);
    expect(data['members']).toHaveLength(2);
    for (const m of data['members']) expect(m['partner']).toBeNull();
    expect(await versionOf(a)).toBeGreaterThan(va);
    expect(await versionOf(b)).toBeGreaterThan(vb);

    const [row] = await owner`select unlink_reason, unlinked_by_staff_id::text as by from app.couples where id = ${couple['id']}`;
    expect(row?.['unlink_reason']).toBe('they stopped training together');
    expect(row?.['by']).toBe(w.manager.staffId);
    const audit = await owner`
      select reason from app.audit_log where action = 'couple.unlink' and subject_id in (${a.memberId}, ${b.memberId})`;
    expect(audit).toHaveLength(2);
    expect(audit.every((r) => r['reason'] === 'they stopped training together')).toBe(true);
    const events = await owner`
      select event_kind from app.outbox_events where aggregate_kind = 'couple' and aggregate_id = ${couple['id']}
      order by occurred_at, event_kind`;
    expect(events.map((e) => e['event_kind']).sort()).toEqual(['couple.linked', 'couple.unlinked']);

    // freed: each can link again, to someone new
    const c = await newMember();
    await link(a, c);
  });

  it('a stale version, a blank or long reason and a wrong role are refused; the couple stays linked', async () => {
    const { couple } = await linked();
    const path = `couples/${couple['id']}/unlink`;
    expectProblem(await send('POST', w.consultant, 'consultant', path, unlinkBody(couple['version'] + 1)), 409, 'VERSION_CONFLICT');
    expectProblem(await send('POST', w.consultant, 'consultant', path, unlinkBody(couple['version'], '   ')), 400, 'INVALID_REQUEST');
    expectProblem(
      await send('POST', w.consultant, 'consultant', path, unlinkBody(couple['version'], 'x'.repeat(501))),
      400,
      'INVALID_REQUEST',
    );
    expectProblem(await send('POST', w.receptionist, 'receptionist', path, unlinkBody(couple['version'])), 403, 'FORBIDDEN');
    expectProblem(await send('POST', w.trainerA, 'trainer', path, unlinkBody(couple['version'])), 403, 'FORBIDDEN');
    expectProblem(
      await send('POST', w.consultant, 'consultant', `couples/${randomUUID()}/unlink`, unlinkBody(1)),
      404,
      'NOT_FOUND',
    );
    const [row] = await owner`select unlinked_at from app.couples where id = ${couple['id']}`;
    expect(row?.['unlinked_at']).toBeNull();
  });
});

describe('the partner on the Member card and the couple read', () => {
  it('member B reads their own card: the partner is A by name, couples_credit is B\'s own count, credit is the personal one', async () => {
    const a = await newMember();
    const b = await newMember();
    await seedPackage(w.b, b.memberId, { count: 2 });
    await link(a, b);
    await seedCouplesPackage(w.b, a.memberId, b.memberId, { count: 4 });
    const aCard = await send('GET', w.consultant, 'consultant', `members/${a.memberId}`);
    const own = await send('GET', b, 'member', `members/${b.memberId}`);
    expect(own.status, JSON.stringify(own.body)).toBe(200);
    expect(own.body['data']['partner']).toEqual({
      member_id: a.memberId,
      display_name: aCard.body['data']['display_name'],
    });
    expect(own.body['data']['couples_credit']).toMatchObject({ available: 4 });
    expect(own.body['data']['credit']).toMatchObject({ available: 2 });
    // a member with no partner
    const solo = await newMember();
    const soloCard = await send('GET', solo, 'member', `members/${solo.memberId}`);
    expect(soloCard.body['data']['partner']).toBeNull();
    expect(soloCard.body['data']['couples_credit']).toMatchObject({ available: 0 });
  });

  it('member B cannot read member A\'s card or list them (D225)', async () => {
    const a = await newMember();
    const b = await newMember();
    await link(a, b);
    expectProblem(await send('GET', b, 'member', `members/${a.memberId}`), 404, 'NOT_FOUND');
    const staffCard = await send('GET', w.receptionist, 'receptionist', `members/${a.memberId}`);
    expect(staffCard.body['data']['partner']).toMatchObject({ member_id: b.memberId });
    expect(staffCard.body['data']['couples_credit']).toBeNull();
  });

  it('GET couple: branch staff and either partner read it; another member and an unknown id are NOT_FOUND', async () => {
    const a = await newMember();
    const b = await newMember();
    const stranger = await newMember();
    const created = await link(a, b);
    const id = created.coupleId;
    for (const [actor, role] of [
      [w.receptionist, 'receptionist'],
      [w.trainerA, 'trainer'],
      [w.manager, 'manager'],
    ] as const) {
      const res = await send('GET', actor, role, `couples/${id}`);
      expect(res.status, `${role}: ${JSON.stringify(res.body)}`).toBe(200);
      expect(res.body['data']).toEqual(created.couple);
    }
    for (const m of [a, b]) {
      const res = await send('GET', m, 'member', `couples/${id}`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body['data']).toEqual(created.couple);
    }
    expectProblem(await send('GET', stranger, 'member', `couples/${id}`), 404, 'NOT_FOUND');
    expectProblem(await send('GET', w.consultant, 'consultant', `couples/${randomUUID()}`), 404, 'NOT_FOUND');
  });
});
