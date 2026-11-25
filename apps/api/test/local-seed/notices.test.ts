import { render, ROLE, TEMPLATE_KEYS, type TemplateKey } from '@omni/booking-domain';
import { Temporal } from 'temporal-polyfill';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner, roleUrl } from '../../../../tests/integration/db/support/db.js';
import { randomPhone, seedBranch, seedRegularHours, seedStaffActor, type Actor } from '../../../../tests/integration/db/support/fixtures.js';
import { createDb } from '../../src/db/client.js';
import { testApp, tokenFor } from '../support/harness.js';
import { pick, seedNotices } from '../../src/local-seed/notices.js';
import { buildRoster, type RosterPhones } from '../../src/local-seed/roster.js';
import { planAppointments, planTours } from '../../src/local-seed/schedule.js';
import {
  deactivateSeededInactive,
  emptyReport,
  seedAppointments,
  seedPeopleAndAvailability,
  seedTours,
} from '../../src/local-seed/write.js';

const wdb = createDb(roleUrl('app_worker_authenticator', 'local-only-worker'), { max: 4 });
const { app, db } = testApp();
afterAll(async () => {
  await wdb.$client.end({ timeout: 1 });
  await db.$client.end({ timeout: 1 });
});

const NOW = Temporal.Now.instant();
const today = NOW.toZonedDateTimeISO('Asia/Jerusalem').toPlainDate();
const draw = (n: number): string[] => Array.from({ length: n }, () => randomPhone());
/** Kinds the seed leaves out: no producer any more (the couple request routes are gone), and the one a manager's edit of a person's contact details makes (D512d). */
const UNSEEDED = ['couple_link_request', 'couple_link_declined', 'staff_contact_changed'];
const INSTANTS = new Set(['starts_at', 'from', 'to', 'period_start', 'locks_at']);

describe('pick', () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8])('reaches every item of a list of %i, and neighbours differ', (n) => {
    const list = Array.from({ length: n }, (_, i) => i);
    const picks = Array.from({ length: n }, (_, i) => pick(list, i));
    expect(new Set(picks).size).toBe(n);
    if (n > 1) for (let i = 1; i < n; i++) expect(picks[i]).not.toBe(picks[i - 1]);
  });

  it('gives nothing for an empty list', () => expect(pick([], 3)).toBeUndefined());
});

describe('seedNotices', () => {
  let managerPhone = '';
  let manager: Actor;
  let b: Awaited<ReturnType<typeof seedBranch>>;
  let managerId: string;
  beforeAll(async () => {
    b = await seedBranch();
    await seedRegularHours(b);
    const signIn = draw(7);
    const staff = draw(10);
    const member = draw(24);
    const phones: RosterPhones = {
      signIn: {
        trainer: signIn[0]!,
        consultant: signIn[1]!,
        receptionist: signIn[2]!,
        member: signIn[3]!,
        viceManager: signIn[4]!,
        fitnessManager: signIn[5]!,
        inactiveMember: signIn[6]!,
      },
      staff: (i) => staff[i]!,
      member: (i) => member[i]!,
    };
    const roster = buildRoster({ today, phones, memberCount: 24 });
    const report = await seedPeopleAndAvailability(owner, wdb, b, roster, today);
    await seedAppointments(owner, b, roster, planAppointments(roster, today), report);
    await deactivateSeededInactive(owner, b, roster);
    // the receptionists who are active before any sign-in give tours; the sign-in one is invited, so make it active
    await owner`update app.staff_members set state = 'active' where organization_id = ${b.orgId} and state = 'invited'`;
    await seedTours(owner, b, planTours(roster, today), report);
    // a real manager (account, session, write grant): the decide tests act as it
    const actor = await seedStaffActor(b, 'manager', { write: true });
    manager = actor;
    managerId = actor.staffId!;
    managerPhone = actor.phone!;
    const first = await seedNotices(owner, b, roster, NOW, emptyReport(), { managerPhone });
    expect(first.created['notices']).toBeGreaterThan(0);
    rosterRef = roster;
  }, 240_000);
  let rosterRef: ReturnType<typeof buildRoster>;

  it('every seeded notice kind appears, and each renders with its own args', async () => {
    const rows = await owner`
      select template_key, template_args from app.notification_inbox where branch_id = ${b.branchId}`;
    const keys = new Set(rows.map((r) => r['template_key'] as string));
    expect([...keys].sort()).toEqual(TEMPLATE_KEYS.filter((k) => !UNSEEDED.includes(k)).sort());
    for (const r of rows) {
      const args = Object.fromEntries(
        Object.entries(r['template_args'] as Record<string, unknown>).map(([k, v]) => [
          k,
          INSTANTS.has(k) && typeof v === 'string' ? Temporal.Instant.from(v) : v,
        ]),
      );
      const copy = render(r['template_key'] as TemplateKey, args as never, { language: 'he', form: 'slash' });
      expect(copy.title, r['template_key'] as string).not.toBe('');
    }
  });

  it('the manager gets credit requests that exist, over several days, read and unread', async () => {
    const rows = await owner`
      select n.template_key, n.target_id::text as target_id, n.read_at, n.created_at,
             (select count(*)::int from app.credit_requests c where c.id = n.target_id) as found
        from app.notification_inbox n where n.recipient_staff_id = ${managerId}`;
    expect(rows).toHaveLength(7);
    expect(new Set(rows.map((r) => r['template_key']))).toEqual(
      new Set(['credit_request_free_workout', 'credit_request_no_charge']),
    );
    for (const r of rows) expect(r['found']).toBe(1);
    expect(rows.some((r) => r['read_at'] === null)).toBe(true);
    expect(rows.some((r) => r['read_at'] !== null)).toBe(true);
    const days = new Set(rows.map((r) => (r['created_at'] as Date).toISOString().slice(0, 10)));
    expect(days.size).toBeGreaterThan(2);
  });

  it('every appointment, member, tour and couple target exists', async () => {
    const missing = await owner`
      select n.template_key, n.target_kind from app.notification_inbox n
       where n.branch_id = ${b.branchId} and not (
         (n.target_kind = 'appointment' and exists (select 1 from app.appointments a where a.id = n.target_id))
         or (n.target_kind = 'member' and exists (select 1 from app.member_records m where m.id = n.target_id))
         or (n.target_kind = 'tour' and exists (select 1 from app.tours t where t.id = n.target_id))
         or (n.target_kind = 'couple' and exists (select 1 from app.couples c where c.id = n.target_id))
         or (n.target_kind = 'period' and exists (select 1 from app.availability_periods p where p.id = n.target_id))
         or (n.target_kind = 'credit_request' and exists (select 1 from app.credit_requests c where c.id = n.target_id))
         or n.target_kind = 'standing_series')`;
    expect(missing).toEqual([]);
  });

  it('writes inbox rows only: events are processed, no pending work, and a second run adds nothing', async () => {
    const pending = await owner`
      select count(*)::int as n from app.outbox_events e
       where e.branch_id = ${b.branchId} and e.id in (select source_event_id from app.notification_inbox) and e.state <> 'processed'`;
    expect(pending[0]!['n']).toBe(0);
    const reminders = await owner`select count(*)::int as n from app.reminder_jobs where branch_id = ${b.branchId} and state = 'scheduled'`;
    expect(reminders[0]!['n']).toBe(0);
    await owner`update app.notification_inbox set read_at = now() where recipient_staff_id = ${managerId} and read_at is null`;
    const [before] = await owner`select count(*)::int as n from app.notification_inbox where branch_id = ${b.branchId}`;
    const again = await seedNotices(owner, b, rosterRef, NOW, emptyReport(), { managerPhone });
    expect(again.created['notices']).toBe(0);
    expect(again.created['credit_requests']).toBe(0);
    const [after] = await owner`select count(*)::int as n from app.notification_inbox where branch_id = ${b.branchId}`;
    expect(after!['n']).toBe(before!['n']);
    const unread = await owner`select count(*)::int as n from app.notification_inbox where recipient_staff_id = ${managerId} and read_at is null`;
    expect(unread[0]!['n']).toBe(0); // a notice the user read stays read
  });

  it('the seeded manager can approve and reject open requests of both kinds through the real routes', async () => {
    const decide = async (id: string, verb: 'approve' | 'reject') => {
      const res = await app.request(`/api/v1/branches/${b.branchId}/credit-requests/${id}/${verb}`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${await tokenFor(manager)}`,
          'content-type': 'application/json',
          'x-acting-role': 'manager',
          'idempotency-key': crypto.randomUUID(),
        },
        body: JSON.stringify({ expected_version: 1 }),
      });
      return { status: res.status, body: (await res.json()) as Record<string, unknown> };
    };
    const open = async (kind: string): Promise<string[]> =>
      (
        await owner`select id::text as id from app.credit_requests where branch_id = ${b.branchId} and kind = ${kind} and state = 'open' order by id`
      ).map((r) => r['id'] as string);
    const nc = await open('no_charge_cancel');
    const free = await open('free_workout');
    expect(nc.length).toBeGreaterThanOrEqual(2);
    expect(free.length).toBeGreaterThanOrEqual(2);
    const results = [
      await decide(nc[0]!, 'approve'),
      await decide(nc[1]!, 'reject'),
      await decide(free[0]!, 'approve'),
      await decide(free[1]!, 'reject'),
    ];
    expect(results.map((r) => [r.status, r.body["code"] ?? null]), JSON.stringify(results)).toEqual([[200, null], [200, null], [200, null], [200, null]]);
  });

  it('a seeded no-charge request is the state the cancel flow leaves: cancelled, credit kept, one unreversed consume', async () => {
    const rows = await owner`
      select a.status, a.cancel_return_credit, a.kind,
             (select count(*)::int from app.credit_ledger l where l.appointment_id = a.id and l.entry_kind = 'consume') as consumes,
             (select count(*)::int from app.credit_ledger l where l.appointment_id = a.id and l.entry_kind = 'return') as returns,
             r.state
        from app.credit_requests r join app.appointments a on a.id = r.appointment_id
       where r.branch_id = ${b.branchId} and r.kind = 'no_charge_cancel'`;
    expect(rows.length).toBeGreaterThanOrEqual(4);
    for (const r of rows) {
      expect(r).toMatchObject({ status: 'cancelled', cancel_return_credit: false, kind: 'trainer_session', consumes: 1 });
      expect(r['returns']).toBe(r['state'] === 'approved' ? 1 : 0);
    }
  });

  it('a manager who is not in the database is skipped without error', async () => {
    const r = await seedNotices(owner, b, rosterRef, NOW, emptyReport(), { managerPhone: randomPhone() });
    expect(r.created['notices']).toBe(0);
  });
});
