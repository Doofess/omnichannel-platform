import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ADMISSION_STATES,
  AdmissionResult,
  Appointment,
  Assignment,
  AuthConfiguration,
  Couple,
  CoupleRequest,
  CoupleRequestAnswered,
  CreatePackageBody,
  CreditEntry,
  DurationBody,
  ExtendExpiryBody,
  Me,
  Member,
  MemberCoupleRequest,
  MeBranch,
  ReassignResult,
  RegisterMemberBody,
  Notification,
  NOTIFICATION_KINDS,
  NotificationRead,
  Ok,
  OkList,
  Package,
  PhoneChallengeBody,
  PhoneChallengeIssued,
  PhoneVerified,
  Preferences,
  Problem,
  SessionTokens,
  SeriesList,
  StandingOccurrence,
  StandingSeries,
  StandingSlot,
  STAFF_ROLES,
} from '@omni/api-contract';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  registerPhone,
  seedBranch,
  seedMember,
  randomPhone,
  seedMemberActor,
  seedOrg,
  seedStaff,
  seedStaffActor,
  seedVerifiedActor,
  type Actor,
  type Branch,
} from '../../../tests/integration/db/support/fixtures.js';
import { assignTrainer, seedBookingWorld, type BookingWorld, type MemberPerson } from './support/booking.js';
import { newUser, testApp, tokenFor } from './support/harness.js';
import { priceIdOf } from './support/prices.js';

// The contract package describes what the API sends and accepts. Here every in-scope route is called once on its
// success path and its body is parsed with the STRICT form of the contract schema, so a field the server adds or
// renames fails here, on the server side, while an installed app (which parses tolerantly) keeps working.

const NOW = '2027-01-03T06:00:00Z';
const { app, db } = testApp({ now: () => new Date(NOW) });
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

/** Strict twins of the tolerant response schemas. */
// staff_step_up_required is the one undeclared key: pre-plan-12 dev builds parse it (see routes/me.ts).
const MeStrict = Me.extend({
  branches: z.array(MeBranch.extend({ staff_step_up_required: z.literal(false) }).strict()),
}).strict();
const strict = {
  configuration: AuthConfiguration.strict(),
  preferences: Preferences.strict(),
  phoneIssued: PhoneChallengeIssued.strict(),
  phoneVerified: PhoneVerified.extend({ session: SessionTokens.strict().optional() }).strict(),
  admission: AdmissionResult.extend({ member: AdmissionResult.shape.member.unwrap().strict().optional() }).strict(),
  notification: Notification.extend({ target: Notification.shape.target.strict() }).strict(),
  read: NotificationRead.strict(),
  member: Member.extend({
    assigned_trainer: Member.shape.assigned_trainer.unwrap().strict().nullable(),
    credit: Member.shape.credit.unwrap().strict().nullable(),
    couples_credit: Member.shape.couples_credit.unwrap().strict().nullable(),
    partner: Member.shape.partner.unwrap().strict().nullable(),
    open_couple_request: Member.shape.open_couple_request.unwrap().strict().nullable(),
  }).strict(),
  package: Package.strict(),
  creditEntry: CreditEntry.extend({ actor: CreditEntry.shape.actor.unwrap().strict().optional() }).strict(),
};

async function send(
  method: string,
  path: string,
  token: string | null,
  body?: unknown,
  opts: { key?: string | null; role?: string } = {},
): Promise<Response> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token !== null) headers['authorization'] = `Bearer ${token}`;
  if (opts.role !== undefined) headers['x-acting-role'] = opts.role;
  if (method !== 'GET' && opts.key !== null) headers['idempotency-key'] = opts.key ?? randomUUID();
  return app.request(`/api/v1${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  });
}
async function parsed<S extends z.ZodType>(res: Response, status: number, schema: S): Promise<z.output<S>> {
  const text = await res.text();
  expect(res.status, text).toBe(status);
  return schema.parse(JSON.parse(text));
}
/** A 400 whose body is a Problem with INVALID_REQUEST; returns the raw text so a test can search it. */
async function invalid(res: Response, code = 'INVALID_REQUEST'): Promise<{ problem: Problem; text: string }> {
  const text = await res.text();
  expect(res.status, text).toBe(400);
  const problem = Problem.parse(JSON.parse(text));
  expect(problem.code).toBe(code);
  return { problem, text };
}

describe('account routes', () => {
  it('GET /auth/configuration', async () => {
    const body = await parsed(await send('GET', '/auth/configuration', null), 200, Ok(strict.configuration));
    for (const m of body.data.signup_methods) expect(['google', 'email_password', 'apple']).toContain(m);
  });

  it('GET /me for an account with no branch, a member and a staff grant', async () => {
    const b = await seedBranch();
    const bare = await newUser();
    await send('GET', '/me', bare.token); // registers the session
    const empty = await parsed(await send('GET', '/me', bare.token), 200, Ok(MeStrict));
    expect(empty.data.branches).toEqual([]);

    const member = await seedMemberActor(b);
    const m = await parsed(await send('GET', '/me', await tokenFor(member)), 200, Ok(MeStrict));
    expect(m.data.branches[0]).toMatchObject({ branch_id: b.branchId, admission: 'admitted' });

    const staff = await seedStaffActor(b, 'manager', { write: true });
    const s = await parsed(await send('GET', '/me', await tokenFor(staff)), 200, Ok(MeStrict));
    expect(s.data.branches[0]?.staff_roles).toEqual(['manager']);
    for (const role of s.data.branches[0]?.staff_roles ?? []) expect(STAFF_ROLES).toContain(role);
  });

  it('PUT /me/signup-profile and PATCH /me/preferences', async () => {
    const u = await seedVerifiedActor();
    const token = await tokenFor(u);
    const me = await parsed(await send('GET', '/me', token), 200, Ok(MeStrict));
    const first = await parsed(
      await send('PUT', '/me/signup-profile', token, { form_of_address: 'feminine', expected_version: me.data.account_version }),
      200,
      Ok(strict.preferences),
    );
    const second = await parsed(
      await send('PATCH', '/me/preferences', token, { language: 'en', expected_version: first.data.version }),
      200,
      Ok(strict.preferences),
    );
    expect(second.data).toMatchObject({ language: 'en', form_of_address: 'feminine' });

    await invalid(await send('PUT', '/me/signup-profile', token, { form_of_address: 'other', expected_version: 1 }));
    await invalid(await send('PATCH', '/me/preferences', token, { expected_version: 1 }));
    await invalid(await send('POST', '/auth/signout', token, { installation_id: 'nope' }));
  });
});

describe('phone challenge routes', () => {
  it('issue and verify', async () => {
    const u = await newUser();
    await send('GET', '/me/_whoami', u.token); // registers the session
    const phone = randomPhone();
    await seedStaff(await seedOrg(), phone);
    // The body the route accepts parses with the contract schema, and the route refuses what the schema refuses.
    expect(PhoneChallengeBody.safeParse({ phone_e164: phone }).success).toBe(true);
    const issued = await parsed(
      await send('POST', '/auth/phone-challenges', u.token, { phone_e164: phone }),
      201,
      Ok(strict.phoneIssued),
    );
    for (const bad of ['0501234567', '+97250', '']) {
      expect(PhoneChallengeBody.safeParse({ phone_e164: bad }).success).toBe(false);
      await invalid(await send('POST', '/auth/phone-challenges', u.token, { phone_e164: bad }), 'PHONE_INVALID');
    }

    const verified = await parsed(
      await send('POST', `/auth/phone-challenges/${issued.data.challenge_id}/verify`, u.token, { code: '123456' }),
      200,
      Ok(strict.phoneVerified),
    );
    expect(verified.data.verified).toBe(true);
    expect(verified.data.session).toBeUndefined(); // the API no longer relays a Supabase session (D197)
  });

  it('a malformed code is INVALID_REQUEST and the code is never echoed', async () => {
    const u = await newUser();
    await send('GET', '/me/_whoami', u.token);
    const id = randomUUID();
    for (const code of ['98765x', '9876543', '12 456']) {
      const { text } = await invalid(await send('POST', `/auth/phone-challenges/${id}/verify`, u.token, { code }));
      expect(text).not.toContain(code);
    }
    const extra = await invalid(await send('POST', `/auth/phone-challenges/${id}/verify`, u.token, { code: '123456', x: 1 }));
    expect(extra.problem.field_errors?.map((e) => e.field)).toContain('x');
    expect(extra.text).not.toContain('123456');
  });
});

describe('admission check', () => {
  async function user(phone?: string): Promise<Actor & { token: string }> {
    const actor = await seedVerifiedActor(phone);
    return { ...actor, token: await tokenFor(actor) };
  }

  it('answers pending, admitted and the unknown-branch case with the same shape', async () => {
    const b = await seedBranch();
    const pending = await user();
    const p = await parsed(await send('POST', '/me/admission-checks', pending.token, { branch_id: b.branchId }), 200, Ok(strict.admission));
    expect(p.data.state).toBe('pending');

    const phone = randomPhone();
    const { memberId } = await seedMember(b, { phone });
    await registerPhone(b, memberId);
    const admitted = await user(phone);
    const a = await parsed(await send('POST', '/me/admission-checks', admitted.token, { branch_id: b.branchId }), 200, Ok(strict.admission));
    expect(a.data).toMatchObject({ state: 'admitted', member: { id: memberId, branch_id: b.branchId, active: true } });
    expect(ADMISSION_STATES).toContain(a.data.state);

    // an unknown branch answers exactly like a branch that does not know the phone
    const unknown = await parsed(await send('POST', '/me/admission-checks', pending.token, { branch_id: randomUUID() }), 200, Ok(strict.admission));
    expect(unknown.data).toEqual({ state: 'pending', branch_whatsapp_url: null });
  });

  it('a bad body is INVALID_REQUEST', async () => {
    const u = await user();
    for (const body of [{}, { branch_id: 'nope' }, { branch_id: randomUUID(), organization_id: randomUUID() }, '[]']) {
      await invalid(await send('POST', '/me/admission-checks', u.token, body));
    }
  });
});

describe('inbox routes', () => {
  async function put(b: Branch, memberId: string): Promise<string> {
    const event = randomUUID();
    await owner`
      insert into app.outbox_events
        (id, organization_id, branch_id, aggregate_kind, aggregate_id, aggregate_version, event_kind,
         payload_version, payload, dedup_key, occurred_at, available_at)
      values (${event}, ${b.orgId}, ${b.branchId}, 'test_aggregate', ${randomUUID()}, 1, 'test_event',
              1, '{}'::jsonb, ${'dedup-' + event}, now(), now())`;
    const [row] = await owner`
      insert into app.notification_inbox
        (organization_id, branch_id, recipient_member_id, source_event_id, kind, template_key,
         template_args, target_kind, target_id, not_before, created_at, visibility_state)
      values (${b.orgId}, ${b.branchId}, ${memberId}, ${event}, 'appointment', 'reminder_24h',
              ${owner.json({ appointment_kind: 'trainer_session', counterpart_name: 'Dana', starts_at: '2027-01-04T08:00:00Z' } as never)},
              'appointment', ${randomUUID()}, '2027-01-03T05:00:00Z', '2027-01-03T05:00:00Z', 'visible')
      returning id::text as id`;
    return row!['id'] as string;
  }

  it('list, get one and mark read', async () => {
    const b = await seedBranch();
    const m = await seedMemberActor(b);
    const id = await put(b, m.memberId);
    const token = await tokenFor(m);
    const base = `/branches/${b.branchId}/me/notifications`;

    const list = await parsed(await send('GET', base, token, undefined, { role: 'member' }), 200, OkList(strict.notification));
    expect(list.data.map((n) => n.id)).toEqual([id]);
    expect(NOTIFICATION_KINDS).toContain(list.data[0]?.kind);
    expect(list.page.next_since).toBeDefined();

    const one = await parsed(await send('GET', `${base}/${id}`, token, undefined, { role: 'member' }), 200, Ok(strict.notification));
    expect(one.data.read_at).toBeNull();
    const read = await parsed(await send('POST', `${base}/${id}/read`, token, undefined, { role: 'member' }), 200, Ok(strict.read));
    expect(read.data.id).toBe(id);
  });

  it('a bad query is INVALID_REQUEST', async () => {
    const b = await seedBranch();
    const m = await seedMemberActor(b);
    const token = await tokenFor(m);
    for (const q of ['?unread_only=yes', '?bogus=1', '?limit=0', '?limit=2x']) {
      await invalid(await send('GET', `/branches/${b.branchId}/me/notifications${q}`, token, undefined, { role: 'member' }));
    }
  });
});

describe('member routes', () => {
  it('list, read and register parse with the strict Member contract', async () => {
    const b = await seedBranch();
    const m = await seedMemberActor(b);
    const manager = await seedStaffActor(b, 'manager', { write: true });
    const base = `/branches/${b.branchId}/members`;
    const mgr = await tokenFor(manager);

    const listed = await parsed(await send('GET', `${base}?limit=100`, mgr, undefined, { role: 'manager' }), 200, OkList(strict.member));
    expect(listed.data.map((x) => x.id)).toContain(m.memberId);
    expect(listed.page.has_more).toBe(false);

    const own = await parsed(await send('GET', `${base}/${m.memberId}`, await tokenFor(m), undefined, { role: 'member' }), 200, Ok(strict.member));
    expect(own.data).toMatchObject({ id: m.memberId, admission_state: 'registered', bookable: true });
    expect(own.data.credit).toEqual({ available: 0, expired_unused: 0, override_consumptions: 0 });

    const phone = randomPhone();
    const client_number = String(40000 + Math.floor(Math.random() * 50_000));
    expect(RegisterMemberBody.safeParse({ display_name: '  Dana  ', phone_e164: phone, client_number }).data?.display_name).toBe('Dana');
    expect(RegisterMemberBody.safeParse({ display_name: ' ', phone_e164: phone, client_number }).success).toBe(false);
    expect(RegisterMemberBody.safeParse({ display_name: 'D', phone_e164: '0501', client_number }).success).toBe(false);
    expect(RegisterMemberBody.safeParse({ display_name: 'Dana', phone_e164: phone }).success).toBe(false);
    expect(RegisterMemberBody.safeParse({ display_name: 'Dana', phone_e164: phone, client_number: '123' }).success).toBe(false);
    const created = await parsed(
      await send('POST', base, mgr, { display_name: 'Dana', phone_e164: phone, client_number }, { role: 'manager' }),
      201,
      Ok(strict.member),
    );
    expect(created.data).toMatchObject({ active: false, bookable: false, phone_e164: phone, client_number });
    await invalid(await send('POST', base, mgr, { display_name: 'Dana', phone_e164: '0501', client_number }, { role: 'manager' }), 'PHONE_INVALID');
    await invalid(await send('POST', base, mgr, { display_name: '', phone_e164: phone, client_number }, { role: 'manager' }));
    await invalid(await send('POST', base, mgr, { display_name: 'Dana', phone_e164: phone, client_number: '12' }, { role: 'manager' }), 'CLIENT_NUMBER_INVALID');
  });

  it('package entry, expiry extension and the package and credit reads parse with the strict contract', async () => {
    const b = await seedBranch();
    const m = await seedMemberActor(b);
    const trainer = (await seedStaffActor(b, 'trainer', { write: true })) as Actor & { staffId: string };
    await owner`
      insert into app.provider_profiles (organization_id, branch_id, staff_id, provider_kind, enabled, whatsapp_opt_in)
      values (${b.orgId}, ${b.branchId}, ${trainer.staffId}, 'trainer', true, false)`;
    const manager = await seedStaffActor(b, 'manager', { write: true });
    const mgr = await tokenFor(manager);
    const base = `/branches/${b.branchId}/members/${m.memberId}`;

    expect(CreatePackageBody.safeParse({ count: 10, expected_member_version: 1 }).success).toBe(true);
    expect(CreatePackageBody.safeParse({ price_id: randomUUID(), expected_member_version: 1 }).success).toBe(true);
    expect(CreatePackageBody.safeParse({ count: 0, expected_member_version: 1 }).success).toBe(false);
    expect(ExtendExpiryBody.safeParse({ expires_on: null, expected_version: 1, reason: 'x' }).success).toBe(true);
    expect(ExtendExpiryBody.safeParse({ expires_on: null, expected_version: 1 }).success).toBe(false);

    const [{ v }] = (await owner`select version::int as v from app.member_records where id = ${m.memberId}`) as unknown as [{ v: number }];
    const created = await parsed(
      await send(
        'POST',
        `${base}/packages`,
        mgr,
        { price_id: await priceIdOf(b.branchId, 'personal', 12, 2), expires_on: '2027-06-30', first_trainer_staff_id: trainer.staffId, expected_member_version: v, reason: 'first' },
        { role: 'manager' },
      ),
      201,
      Ok(z.object({ package: strict.package, member: strict.member }).strict()),
    );
    expect(created.data.package).toMatchObject({ count: 12, remaining: 12, expires_on: '2027-06-30', price_per_workout_minor: null });
    const pkgId = created.data.package.id;

    const pkgs = await parsed(await send('GET', `${base}/packages`, mgr, undefined, { role: 'manager' }), 200, OkList(strict.package));
    expect(pkgs.data.map((p) => p.id)).toEqual([pkgId]);
    const credits = await parsed(await send('GET', `${base}/credits`, mgr, undefined, { role: 'manager' }), 200, OkList(strict.creditEntry));
    expect(credits.data[0]).toMatchObject({ kind: 'opening', delta: 12, package_id: pkgId, actor: { role: 'manager' } });
    const own = await parsed(await send('GET', `${base}/credits`, await tokenFor(m), undefined, { role: 'member' }), 200, OkList(strict.creditEntry));
    expect(own.data[0]).not.toHaveProperty('reason');
    expect(own.data[0]).not.toHaveProperty('actor');

    const extended = await parsed(
      await send('POST', `${base}/packages/${pkgId}/extend-expiry`, mgr, { expires_on: null, expected_version: created.data.package.version, reason: 'lifetime' }, { role: 'manager' }),
      200,
      Ok(strict.package),
    );
    expect(extended.data.expires_on).toBeNull();
    await invalid(await send('POST', `${base}/packages/${pkgId}/extend-expiry`, mgr, { expires_on: null, expected_version: extended.data.version }, { role: 'manager' }));
    await invalid(await send('POST', `${base}/packages`, mgr, { count: 0, expected_member_version: 1 }, { role: 'manager' }));
  });
});

describe('appointment action routes (plan 19)', () => {
  let w: BookingWorld;
  beforeAll(async () => {
    w = await seedBookingWorld();
  }, 120_000);

  const seriesStrict = StandingSeries.extend({
    slots: z.array(StandingSlot.strict()),
    occurrences: z.array(StandingOccurrence.strict()).optional(),
  }).strict();
  const coupleStrict = Couple.extend({ member_a: Couple.shape.member_a.strict(), member_b: Couple.shape.member_b.strict() }).strict();
  const asRole = (a: Actor, role: string, path: string, method = 'GET', body?: unknown) =>
    tokenFor(a).then((t) => send(method, `/branches/${w.b.branchId}/${path}`, t, body, { role }));

  it('standing series: create, list, change and stop parse with the strict contract', async () => {
    const profile = `providers/${w.profA}/standing-series`;
    const slot = { weekday: 1, local_time: '10:00' };
    const created = await parsed(
      await asRole(w.trainerA, 'trainer', profile, 'POST', { member_id: w.mA.memberId, appointment_type_id: w.typeT, slots: [slot] }),
      201,
      Ok(z.object({ series: seriesStrict, occurrences: z.array(StandingOccurrence.strict()) }).strict()),
    );
    expect(created.data.series).toMatchObject({ member_id: w.mA.memberId, state: 'active' });
    expect(created.data.series.slots).toHaveLength(1);
    const id = created.data.series.id;

    const listed = await parsed(await asRole(w.trainerA, 'trainer', profile), 200, Ok(SeriesList.extend({ series: z.array(seriesStrict) }).strict()));
    expect(listed.data.series.map((s) => s.id)).toContain(id);

    const changed = await parsed(
      await asRole(w.trainerA, 'trainer', `${profile}/${id}`, 'PUT', { expected_version: created.data.series.version, slots: [{ ...slot, local_time: '11:00' }] }),
      200,
      Ok(z.object({ series: seriesStrict, occurrences: z.array(StandingOccurrence.strict()), cancelled: z.array(z.string()) }).strict()),
    );
    expect(changed.data.series.slots[0]!.local_time).toBe('11:00');

    const stopped = await parsed(
      await asRole(w.trainerA, 'trainer', `${profile}/${id}/stop`, 'POST', { expected_version: changed.data.series.version, booked_future: 'keep' }),
      200,
      Ok(z.object({ series: seriesStrict, cancelled: z.array(z.string()) }).strict()),
    );
    expect(stopped.data.series.state).toBe('stopped');
  });

  it('couple link, read and unlink, and a trainer reassignment parse with the strict contract', async () => {
    const x = (await seedMemberActor(w.b)) as MemberPerson;
    const y = (await seedMemberActor(w.b)) as MemberPerson;
    await assignTrainer(w.b, x.memberId, w.trainerA.staffId);
    await assignTrainer(w.b, y.memberId, w.trainerA.staffId);
    const version = async (m: MemberPerson) =>
      (await parsed(await asRole(w.consultant, 'consultant', `members/${m.memberId}`), 200, Ok(strict.member))).data.version;
    const result = z.object({ couple: coupleStrict, members: z.tuple([strict.member, strict.member]) }).strict();
    const partyStrict = CoupleRequest.shape.member_a.strict();
    const requestStrict = CoupleRequest.extend({ member_a: partyStrict, member_b: partyStrict }).strict();
    const requested = await parsed(
      await asRole(w.consultant, 'consultant', 'couple-requests', 'POST', { member_ids: [x.memberId, y.memberId] }),
      201,
      Ok(requestStrict),
    );
    expect(requested.data).toMatchObject({ state: 'open', couple_id: null });
    const open = await parsed(await asRole(w.consultant, 'consultant', `members/${x.memberId}`), 200, Ok(strict.member));
    expect(open.data.open_couple_request).toMatchObject({ id: requested.data.id, other_member_id: y.memberId });
    const waiting = await parsed(
      await asRole(x, 'member', 'me/couple-requests'),
      200,
      Ok(z.array(MemberCoupleRequest.strict())),
    );
    expect(waiting.data.map((r) => r.id)).toEqual([requested.data.id]);
    const answerStrict = Ok(CoupleRequestAnswered.strict());
    const first = await parsed(await asRole(x, 'member', `me/couple-requests/${requested.data.id}/confirm`, 'POST'), 200, answerStrict);
    expect(first.data).toMatchObject({ state: 'open', couple_id: null });
    const second = await parsed(await asRole(y, 'member', `me/couple-requests/${requested.data.id}/confirm`, 'POST'), 200, answerStrict);
    expect(second.data.state).toBe('linked');
    const linked = { data: { couple: { id: second.data.couple_id! } } };
    await version(x);
    // another pair: withdrawn by staff, then asked again and answered at the desk
    const p = (await seedMemberActor(w.b)) as MemberPerson;
    const q = (await seedMemberActor(w.b)) as MemberPerson;
    for (const m of [p, q]) await assignTrainer(w.b, m.memberId, w.trainerA.staffId);
    const again = await parsed(
      await asRole(w.consultant, 'consultant', 'couple-requests', 'POST', { member_ids: [p.memberId, q.memberId] }),
      201,
      Ok(requestStrict),
    );
    const withdrawn = await parsed(
      await asRole(w.consultant, 'consultant', `couple-requests/${again.data.id}/withdraw`, 'POST', { expected_version: again.data.version }),
      200,
      Ok(requestStrict),
    );
    expect(withdrawn.data.state).toBe('withdrawn');
    const third = await parsed(
      await asRole(w.consultant, 'consultant', 'couple-requests', 'POST', { member_ids: [p.memberId, q.memberId] }),
      201,
      Ok(requestStrict),
    );
    const desk = await parsed(
      await asRole(w.receptionist, 'receptionist', `couple-requests/${third.data.id}/desk-answer`, 'POST', { member_id: p.memberId, answer: 'confirm' }),
      200,
      Ok(requestStrict),
    );
    expect([desk.data.member_a, desk.data.member_b].find((m) => m.member_id === p.memberId)).toMatchObject({ answer: 'confirmed', via: 'desk' });
    const read = await parsed(await asRole(w.consultant, 'consultant', `couples/${linked.data.couple.id}`), 200, Ok(coupleStrict));
    expect(read.data.id).toBe(linked.data.couple.id);
    const unlinked = await parsed(
      await asRole(w.consultant, 'consultant', `couples/${read.data.id}/unlink`, 'POST', { reason: 'stopped together', expected_version: read.data.version }),
      200,
      Ok(result),
    );
    expect(unlinked.data.couple.unlinked_at).not.toBeNull();

    const reassigned = await parsed(
      await asRole(w.consultant, 'consultant', `members/${x.memberId}/trainer-assignments`, 'POST', {
        trainer_staff_id: w.trainerB.staffId,
        expected_member_version: await version(x),
        reason: 'new trainer',
      }),
      200,
      Ok(ReassignResult.extend({ assignment: Assignment.strict(), member: strict.member }).strict()),
    );
    expect(reassigned.data.assignment.trainer_staff_id).toBe(w.trainerB.staffId);
  });

  it('a duration change returns the Appointment', async () => {
    const [row] = await owner`select version::int as v from app.appointments where id = ${w.appts.aMine}`;
    const body = { duration_minutes: 90, expected_version: row!['v'], confirmed: true, reason: 'longer session' };
    const out = await parsed(await asRole(w.trainerA, 'trainer', `appointments/${w.appts.aMine}/duration`, 'PATCH', body), 200, Ok(Appointment));
    expect(out.data).toMatchObject({ id: w.appts.aMine, duration_minutes: 90 });
    expect(DurationBody.safeParse(body).success).toBe(true);
  });
});
