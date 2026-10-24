import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  actorColumns,
  seedCouplesPackage,
  seedMemberActor,
  seedOperation,
  seedPackage,
  seedType,
  type Actor,
} from '../../../tests/integration/db/support/fixtures.js';
import { assignTrainer, cancelAppointment, seedBookingWorld, at, type BookingWorld } from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';

// Plan 15, Task 3: couple link and unlink and the partner on the Member card, over HTTP against the real database.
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

async function link(
  a: Member,
  b: Member,
  actor: Actor = w.consultant,
  role = 'consultant',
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
  it('a consultant links two members of one trainer: 201, both cards show the partner, both versions move, audit and outbox are written', async () => {
    const a = await newMember();
    const b = await newMember();
    const va = await versionOf(a);
    const vb = await versionOf(b);
    const res = await link(a, b);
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
    expect(members[0].partner.display_name).toBe(members[1].display_name);
    expect(members[0].version).toBeGreaterThan(va);
    expect(members[1].version).toBeGreaterThan(vb);

    const audit = await owner`
      select subject_id::text as id, actor_role from app.audit_log
      where action = 'couple.link' and subject_id in (${a.memberId}, ${b.memberId})`;
    expect(audit.map((r) => r['id']).sort()).toEqual([a.memberId, b.memberId].sort());
    expect(audit.every((r) => r['actor_role'] === 'consultant')).toBe(true);
    const events = await owner`
      select event_kind from app.outbox_events where aggregate_kind = 'couple' and aggregate_id = ${couple.id}`;
    expect(events.map((e) => e['event_kind'])).toEqual(['couple.linked']);

    const card = await send('GET', w.consultant, 'consultant', `members/${a.memberId}`);
    expect(card.body['data']['partner']).toMatchObject({ member_id: b.memberId });
  });

  it('a manager links too; a trainer and a receptionist are FORBIDDEN', async () => {
    const a = await newMember();
    const b = await newMember();
    expectProblem(await link(a, b, w.trainerA, 'trainer'), 403, 'FORBIDDEN');
    expectProblem(await link(a, b, w.receptionist, 'receptionist'), 403, 'FORBIDDEN');
    const res = await link(a, b, w.manager, 'manager');
    expect(res.status, JSON.stringify(res.body)).toBe(201);
  });

  it('different trainers, or a member with no trainer, give COUPLE_TRAINER_MISMATCH and nothing is written', async () => {
    const a = await newMember();
    const other = await newMember(w.trainerB.staffId);
    const none = await newMember(null);
    expectProblem(await link(a, other), 409, 'COUPLE_TRAINER_MISMATCH');
    expectProblem(await link(a, none), 409, 'COUPLE_TRAINER_MISMATCH');
    const [row] = await owner`select count(*)::int as n from app.couples where member_a in (${a.memberId}, ${other.memberId}, ${none.memberId}) or member_b in (${a.memberId}, ${other.memberId}, ${none.memberId})`;
    expect(row?.['n']).toBe(0);
  });

  it('a member who already has a partner gives MEMBER_ALREADY_LINKED', async () => {
    const a = await newMember();
    const b = await newMember();
    const c = await newMember();
    expect((await link(a, b)).status).toBe(201);
    expectProblem(await link(a, c), 409, 'MEMBER_ALREADY_LINKED');
    expectProblem(await link(c, b), 409, 'MEMBER_ALREADY_LINKED');
  });

  it('a stale member version is VERSION_CONFLICT', async () => {
    const a = await newMember();
    const b = await newMember();
    const va = await versionOf(a);
    const vb = await versionOf(b);
    expectProblem(
      await send('POST', w.consultant, 'consultant', 'couples', {
        member_ids: [a.memberId, b.memberId],
        expected_member_versions: [va, vb + 1],
      }),
      409,
      'VERSION_CONFLICT',
    );
  });

  it('the same member twice, a revoked member and a bad body are INVALID_REQUEST; an unknown member is NOT_FOUND', async () => {
    const a = await newMember();
    const b = await newMember();
    const v = await versionOf(a);
    expectProblem(
      await send('POST', w.consultant, 'consultant', 'couples', {
        member_ids: [a.memberId, a.memberId],
        expected_member_versions: [v, v],
      }),
      400,
      'INVALID_REQUEST',
    );
    expectProblem(
      await send('POST', w.consultant, 'consultant', 'couples', { member_ids: [a.memberId], expected_member_versions: [v] }),
      400,
      'INVALID_REQUEST',
    );
    expectProblem(
      await send('POST', w.consultant, 'consultant', 'couples', {
        member_ids: [a.memberId, randomUUID()],
        expected_member_versions: [v, 1],
      }),
      404,
      'NOT_FOUND',
    );
    await owner`update app.member_records set admission_state = 'revoked' where id = ${b.memberId}`;
    expectProblem(await link(a, b), 400, 'INVALID_REQUEST');
  });

  it('a member acting role is refused', async () => {
    const a = await newMember();
    const b = await newMember();
    const res = await send('POST', a, 'member', 'couples', {
      member_ids: [a.memberId, b.memberId],
      expected_member_versions: [1, 1],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(403);
    expect(['STAFF_GRANT_REQUIRED', 'FORBIDDEN']).toContain(res.body['code']);
  });

  it('replaying one Idempotency-Key returns the same body with one couples row', async () => {
    const a = await newMember();
    const b = await newMember();
    const key = randomUUID();
    const body = {
      member_ids: [a.memberId, b.memberId],
      expected_member_versions: [await versionOf(a), await versionOf(b)],
    };
    const first = await send('POST', w.consultant, 'consultant', 'couples', body, key);
    expect(first.status).toBe(201);
    const again = await send('POST', w.consultant, 'consultant', 'couples', body, key);
    expect(again.status).toBe(201);
    expect(again.body['data']).toEqual(first.body['data']);
    const [row] = await owner`select count(*)::int as n from app.couples where member_a in (${a.memberId}, ${b.memberId})`;
    expect(row?.['n']).toBe(1);
  });
});

describe('unlink', () => {
  async function linked() {
    const a = await newMember();
    const b = await newMember();
    const res = await link(a, b);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return { a, b, couple: res.body['data']['couple'] as Json };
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
    expect((await link(a, c)).status).toBe(201);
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
    expect((await link(a, b)).status).toBe(201);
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
    expect((await link(a, b)).status).toBe(201);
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
    const id = created.body['data']['couple']['id'] as string;
    for (const [actor, role] of [
      [w.receptionist, 'receptionist'],
      [w.trainerA, 'trainer'],
      [w.manager, 'manager'],
    ] as const) {
      const res = await send('GET', actor, role, `couples/${id}`);
      expect(res.status, `${role}: ${JSON.stringify(res.body)}`).toBe(200);
      expect(res.body['data']).toEqual(created.body['data']['couple']);
    }
    for (const m of [a, b]) {
      const res = await send('GET', m, 'member', `couples/${id}`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body['data']).toEqual(created.body['data']['couple']);
    }
    expectProblem(await send('GET', stranger, 'member', `couples/${id}`), 404, 'NOT_FOUND');
    expectProblem(await send('GET', w.consultant, 'consultant', `couples/${randomUUID()}`), 404, 'NOT_FOUND');
  });
});
