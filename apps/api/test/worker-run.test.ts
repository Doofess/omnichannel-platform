import { randomBytes, randomUUID } from 'node:crypto';
import { Temporal } from 'temporal-polyfill';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner, roleUrl } from '../../../tests/integration/db/support/db.js';
import { seedMemberActor, seedPackage, type Actor } from '../../../tests/integration/db/support/fixtures.js';
import { createDb } from '../src/db/client.js';
import type { PushMessage, PushReceipt, PushTicket, PushTransport } from '../src/notify/expo.js';
import { encryptToken, fingerprintToken } from '../src/notify/token-crypto.js';
import { dispatchPush } from '../src/worker/push.js';
import { parseArgs, runOnce } from '../src/worker/main.js';
import { assignTrainer, addWindow, at, seedBookingWorld, type BookingWorld, type MemberPerson } from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';

// Plan 4, Task 8: the runner's single pass, against the real database with a fake transport and an injected clock.

const { app, db } = testApp({ now: () => new Date('2027-01-03T06:00:00Z') });
const wdb = createDb(roleUrl('app_worker_authenticator', 'local-only-worker'), { max: 8 });
const KEY = randomBytes(32);
const WED = '2027-01-06';
let workerNow = Temporal.Instant.from('2027-01-03T06:00:30Z');
const clock = async (): Promise<Temporal.Instant> => workerNow;

let w: BookingWorld;
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

beforeAll(async () => {
  w = await seedBookingWorld();
  await owner`update app.outbox_events set state = 'processed', processed_at = now() where branch_id = ${w.b.branchId}::uuid`;
  await addWindow(w.b, w.perA1, w.trainerA.staffId, at(WED, '08:00'), at(WED, '22:00'));
}, 180_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
  await wdb.$client.end({ timeout: 1 });
});

class FakeTransport implements PushTransport {
  sent: PushMessage[] = [];
  private n = 0;
  async send(msgs: PushMessage[]): Promise<PushTicket[]> {
    this.sent.push(...msgs);
    return msgs.map(() => ({ status: 'ok' as const, id: `ticket-${++this.n}` }));
  }
  async receipts(): Promise<Record<string, PushReceipt>> {
    return {};
  }
}

async function device(accountId: string): Promise<string> {
  const token = `ExponentPushToken[${randomUUID().replaceAll('-', '')}]`;
  await owner`
    insert into app.device_push_tokens
      (id, account_id, installation_id, platform, transport, token_ciphertext, token_fingerprint, permission_state, state)
    values (${randomUUID()}, ${accountId}, ${randomUUID()}, 'android', 'expo', ${encryptToken(KEY, token)},
            ${fingerprintToken(KEY, token)}, 'granted', 'active')`;
  return token;
}

async function staffBook(m: MemberPerson, startsAt: string): Promise<string> {
  const actor: Actor = w.manager;
  const res = await app.request(`/api/v1/branches/${w.b.branchId}/appointments`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${await tokenFor(actor)}`,
      'content-type': 'application/json',
      'x-acting-role': 'manager',
      'idempotency-key': randomUUID(),
    },
    body: JSON.stringify({
      member_id: m.memberId,
      provider_staff_id: w.trainerA.staffId,
      appointment_type_id: w.typeT,
      starts_at: startsAt,
    }),
  });
  const body = (await res.json()) as Json;
  expect(res.status, JSON.stringify(body)).toBe(201);
  return body['data']['id'] as string;
}

const deps = (transport: PushTransport) => ({ db: wdb, clock, transport, tokenKey: KEY, branchId: w.b.branchId });

describe('worker runner', () => {
  it('runOnce end to end: staff booking → member inbox + push via fake transport; time advanced to 24 h before → reminder inbox + push to member and trainer', async () => {
    const m = (await seedMemberActor(w.b)) as MemberPerson;
    await assignTrainer(w.b, m.memberId, w.trainerA.staffId);
    await seedPackage(w.b, m.memberId, { count: 3 });
    const memberToken = await device(m.accountId);
    const trainerToken = await device(w.trainerA.accountId);

    const start = at(WED, '15:00');
    const id = await staffBook(m, start);
    const t = new FakeTransport();

    workerNow = Temporal.Instant.from('2027-01-03T06:00:30Z');
    // inbox rows get the real `created_at` default, but the injected clock is months ahead; stamp them with the injected
    // clock (as worker-push does) so the 24 h expiry of non-reminders does not suppress the booking notice
    const first = await runOnce({
      ...deps(t),
      steps: {
        // the injected clock is months ahead of the database clock, so the publish function would refuse every due period
        publishDuePeriods: async () => ({ published: 0, failed: 0 }),
        dispatchPush: async (...args) => {
          await owner`
            update app.notification_inbox set created_at = ${workerNow.toString()}::timestamptz
            where target_id = ${id}::uuid and template_key not in ('reminder_24h', 'reminder_2h')`;
          return dispatchPush(...args);
        },
      },
    });
    expect(first.errors).toEqual({});
    expect(first.outbox).toMatchObject({ failed: 0 });
    expect(first.outbox!.processed).toBeGreaterThan(0);
    const created = await owner`
      select template_key from app.notification_inbox
      where target_id = ${id}::uuid and recipient_member_id = ${m.memberId}::uuid and visibility_state = 'visible'`;
    expect(created.length).toBeGreaterThan(0);
    expect(t.sent.some((s) => s.to === memberToken && s.data.target_id === id)).toBe(true);

    workerNow = Temporal.Instant.from(start).subtract({ hours: 24 }).add({ seconds: 30 });
    const before = t.sent.length;
    const second = await runOnce({ ...deps(t), steps: { publishDuePeriods: async () => ({ published: 0, failed: 0 }) } });
    expect(second.errors).toEqual({});
    expect(second.reminders).toMatchObject({ emitted: 1, failed: 0 });
    const reminders = await owner`
      select recipient_member_id::text as member, recipient_staff_id::text as staff from app.notification_inbox
      where target_id = ${id}::uuid and template_key = 'reminder_24h' and visibility_state = 'visible'`;
    expect(reminders).toHaveLength(2);
    const fresh = t.sent.slice(before).filter((s) => s.data.target_id === id);
    expect(fresh.map((s) => s.to).sort()).toEqual([memberToken, trainerToken].sort());
    expect(second.push!.accepted).toBeGreaterThanOrEqual(2);
  });

  it('the sweeps step runs last, and a throwing sweep is recorded as errors.sweeps', async () => {
    const calls: string[] = [];
    const quiet = {
      materializePeriods: async () => ({ periods: 0, jobs: 0, errors: [], failures: [] }),
      publishDuePeriods: async () => ({ published: 0, failed: 0 }),
      emitDueReminders: async () => ({ emitted: 0, obsolete: 0, dropped: 0, failed: 0 }),
      processOutbox: async () => ({ processed: 0, failed: 0 }),
      dispatchPush: async () => ({ planned: 0, accepted: 0, suppressed: 0, retried: 0, failed: 0, invalid: 0, stale: 0 }),
    };
    const result = await runOnce({
      ...deps(new FakeTransport()),
      runId: randomUUID(),
      steps: {
        ...quiet,
        checkReceipts: async () => {
          calls.push('receipts');
          return { checked: 0, invalid: 0 };
        },
        runSweeps: async () => {
          calls.push('sweeps');
          throw Object.assign(new Error('boom'), { code: 'XX000' });
        },
      },
    });
    expect(calls).toEqual(['receipts', 'sweeps']);
    expect(result.errors.sweeps).toBe('XX000');
    expect(result.sweeps).toBeNull();
    expect(result.receipts).not.toBeNull();
  });

  it('a step that throws does not stop the later steps', async () => {
    const calls: string[] = [];
    const ok = async <T>(name: string, v: T): Promise<T> => {
      calls.push(name);
      return v;
    };
    const result = await runOnce({
      ...deps(new FakeTransport()),
      runId: randomUUID(),
      steps: {
        // periods are not under test here (the injected clock is ahead of the database clock, which would fail any due publish)
        materializePeriods: async () => ({ periods: 0, jobs: 0, errors: [], failures: [] }),
        publishDuePeriods: async () => ({ published: 0, failed: 0 }),
        emitDueReminders: () => ok('reminders', { emitted: 0, obsolete: 0, dropped: 0, failed: 0 }),
        processOutbox: async () => {
          calls.push('outbox');
          throw Object.assign(new Error('secret message text ExponentPushToken[abc]'), { code: 'XX000' });
        },
        dispatchPush: () => ok('push', { planned: 0, accepted: 0, suppressed: 0, retried: 0, failed: 0, invalid: 0, stale: 0 }),
        checkReceipts: () => ok('receipts', { checked: 0, invalid: 0 }),
      },
    });
    expect(calls).toEqual(['reminders', 'outbox', 'push', 'receipts']);
    expect(result.outbox).toBeNull();
    expect(result.push).not.toBeNull();
    expect(result.receipts).toEqual({ checked: 0, invalid: 0 });
    expect(result.errors).toEqual({ outbox: 'XX000' });
    expect(JSON.stringify(result)).not.toContain('ExponentPushToken');
  });

  it('runs the periods and standing steps before reminders; a materialize failure does not stop publish or later steps', async () => {
    const calls: string[] = [];
    const ok = async <T>(name: string, v: T): Promise<T> => {
      calls.push(name);
      return v;
    };
    const steps = {
      materializePeriods: async () => {
        calls.push('materialize');
        throw Object.assign(new Error('boom'), { code: 'XX001' });
      },
      publishDuePeriods: () => ok('publish', { published: 2, failed: 0 }),
      bookStandingOccurrences: () => ok('standing', { booked: 0, skipped: 0, failed: 0 }),
      queueStandingHoursNotices: () => ok('standingHours', 0),
      emitDueReminders: () => ok('reminders', { emitted: 0, obsolete: 0, dropped: 0, failed: 0 }),
      processOutbox: () => ok('outbox', { processed: 0, failed: 0 }),
      dispatchPush: () => ok('push', { planned: 0, accepted: 0, suppressed: 0, retried: 0, failed: 0, invalid: 0, stale: 0 }),
      checkReceipts: () => ok('receipts', { checked: 0, invalid: 0 }),
    };
    const result = await runOnce({ ...deps(new FakeTransport()), runId: randomUUID(), steps });
    expect(calls).toEqual(['materialize', 'publish', 'standing', 'standingHours', 'reminders', 'outbox', 'push', 'receipts']);
    expect(result.periods).toEqual({ materialized: null, published: { published: 2, failed: 0 } });
    expect(result.errors).toEqual({ periods: 'XX001' });
    expect(result.receipts).toEqual({ checked: 0, invalid: 0 });
  });

  it('a publish that fails for some periods, or a materialize that throws for a branch, is a periods step error', async () => {
    const quiet = {
      emitDueReminders: async () => ({ emitted: 0, obsolete: 0, dropped: 0, failed: 0 }),
      processOutbox: async () => ({ processed: 0, failed: 0 }),
      dispatchPush: async () => ({ planned: 0, accepted: 0, suppressed: 0, retried: 0, failed: 0, invalid: 0, stale: 0 }),
      checkReceipts: async () => ({ checked: 0, invalid: 0 }),
    };
    const publishFailed = await runOnce({
      ...deps(new FakeTransport()),
      steps: {
        ...quiet,
        materializePeriods: async () => ({ periods: 0, jobs: 0, errors: [], failures: [] }),
        publishDuePeriods: async () => ({ published: 1, failed: 2 }),
      },
    });
    expect(publishFailed.errors).toEqual({ periods: 'PUBLICATION_FAILED' });
    expect(publishFailed.periods?.published).toEqual({ published: 1, failed: 2 });

    const materializeFailed = await runOnce({
      ...deps(new FakeTransport()),
      steps: {
        ...quiet,
        materializePeriods: async () => ({ periods: 0, jobs: 0, errors: [], failures: ['40001'] }),
        publishDuePeriods: async () => ({ published: 0, failed: 0 }),
      },
    });
    expect(materializeFailed.errors).toEqual({ periods: '40001' });

    // a periods step with no notes and no failures is no step error
    const note = await runOnce({
      ...deps(new FakeTransport()),
      steps: {
        ...quiet,
        materializePeriods: async () => ({ periods: 0, jobs: 0, errors: [], failures: [] }),
        publishDuePeriods: async () => ({ published: 0, failed: 0 }),
      },
    });
    expect(note.errors).toEqual({});
  });

  it('parseArgs: --once selects a single pass, no argument loops, anything else is rejected', () => {
    expect(parseArgs([])).toEqual({ once: false });
    expect(parseArgs(['--once'])).toEqual({ once: true });
    expect(() => parseArgs(['--loop'])).toThrow();
  });
});
