import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { asApi, connect, expectRule, expectSqlState, owner, withWorker } from './support/db.js';
import {
  type Branch,
  bookConsultantMeeting,
  managerActor,
  seedAccount,
  seedBranch,
  seedMember,
  seedPeriod,
  seedProvider,
  seedRegularHours,
  seedType,
  setAnchor,
} from './support/fixtures.js';

// A past two-weekly period (its lock instant is long gone): Sunday 2026-01-04 .. 2026-01-18, Asia/Jerusalem is UTC+2.
const ANCHOR = '2026-01-04';
const win = (from: string, to: string) => ({ starts_at: `${from}+02:00`, ends_at: `${to}+02:00` });
// The default appointment is Sunday 10:00-11:00 local; W_ALL contains it, W_OTHER does not.
const START = '2026-01-04T10:00:00+02:00';
const W_ALL = win('2026-01-04T08:00:00', '2026-01-04T14:00:00');
const W_OTHER = win('2026-01-05T08:00:00', '2026-01-05T14:00:00');

async function setup() {
  const b = await seedBranch();
  await seedRegularHours(b);
  await setAnchor(b, ANCHOR);
  const p = await seedProvider(b, 'consultant');
  const typeId = await seedType(b, 'consultant_meeting', 60);
  const { memberId } = await seedMember(b);
  const accountId = await seedAccount();
  const periodId = await seedPeriod(b, p.profileId, ANCHOR);
  return { b, ...p, typeId, memberId, accountId, periodId };
}
type World = Awaited<ReturnType<typeof setup>>;

const book = (w: World, startsAt = START) =>
  bookConsultantMeeting(owner, w.b, {
    memberId: w.memberId,
    staffId: w.staffId,
    profileId: w.profileId,
    typeId: w.typeId,
    periodId: w.periodId,
    startsAt,
    minutes: 60,
    accountId: w.accountId,
  });

const publish = (periodId: string, version: number, windows: unknown[]) =>
  withWorker((tx) => tx`
    select app.worker_publish_period(${periodId}::uuid, ${version}::bigint, ${JSON.stringify(windows)}::text::jsonb) as id`);

const periodRow = async (periodId: string) => {
  const [r] = await owner`
    select state, version::int as version, published_at, publication_event_id from app.availability_periods
    where id = ${periodId}`;
  return { ...r! };
};
const counts = async (periodId: string) => {
  const [r] = await owner`
    select (select count(*) from app.published_availability_windows where period_id = ${periodId})::int as windows,
           (select count(*) from app.outbox_events where dedup_key = ${'availability.published:' + periodId})::int as events`;
  return { ...r! };
};
const untouched = async (periodId: string) => {
  expect(await periodRow(periodId)).toMatchObject({ state: 'draft', version: 1, published_at: null });
  expect(await counts(periodId)).toEqual({ windows: 0, events: 0 });
};

describe('worker period grants', () => {
  it('worker reads the snapshot inputs of every branch', async () => {
    await withWorker(async (tx) => {
      for (const t of ['availability_templates', 'availability_template_windows', 'availability_override_windows',
        'published_availability_windows', 'branch_opening_hours', 'branch_special_hours',
        'branch_special_hour_windows', 'branch_pilot_settings']) {
        await tx.unsafe(`select 1 from app.${t} limit 1`);
      }
    });
  });

  it('worker inserts a draft inherit period but cannot insert other states or update any period', async () => {
    const b = await seedBranch();
    const { profileId } = await seedProvider(b, 'trainer');
    const insert = (state: string, mode: string, startsOn: string) =>
      withWorker((tx) => tx`
        insert into app.availability_periods
          (organization_id, branch_id, provider_profile_id, period_kind, starts_on, ends_on, locks_at,
           lock_reminder_at, state, override_mode, published_at, publication_event_id)
        values (${b.orgId}, ${b.branchId}, ${profileId}, 'weekly', ${startsOn}::date, ${startsOn}::date + 7,
                ((${startsOn}::date - 2) + time '12:00') at time zone 'Asia/Jerusalem',
                ((${startsOn}::date - 4) + time '18:00') at time zone 'Asia/Jerusalem',
                ${state}, ${mode},
                ${state === 'draft' ? null : new Date().toISOString()}::timestamptz,
                ${state === 'draft' ? null : randomUUID()}::uuid)
        returning id`);
    const [row] = await insert('draft', 'inherit', '2030-02-03');
    expect(row!['id']).toBeTruthy();
    await expectSqlState(insert('draft', 'replace', '2030-02-10'), '42501');
    await expectSqlState(insert('published_locked', 'inherit', '2030-02-17'), '42501');
    for (const run of [
      () => withWorker((tx) => tx`update app.availability_periods set state = 'published_locked' where id = ${row!['id']}`),
      () => withWorker((tx) => tx`update app.availability_periods set override_mode = 'replace' where id = ${row!['id']}`),
      () => withWorker((tx) => tx`delete from app.availability_periods where id = ${row!['id']}`),
    ]) {
      await expectSqlState(run(), '42501');
    }
  });

  it('app_api cannot run either worker function', async () => {
    const w = await setup();
    const actor = await managerActor(w.b);
    const ctx = { orgId: w.b.orgId, branchId: w.b.branchId, actor };
    await expectRule(
      asApi(ctx, (tx) => tx`select * from app.worker_lock_period(${w.periodId}::uuid)`),
      'FORBIDDEN',
    );
    await expectRule(
      asApi(ctx, (tx) => tx`select app.worker_publish_period(${w.periodId}::uuid, 1, '[]'::jsonb)`),
      'FORBIDDEN',
    );
    await untouched(w.periodId);
  });

  it('both functions are SECURITY DEFINER with an empty search_path, closed to PUBLIC and anon', async () => {
    for (const sig of ['app.worker_lock_period(uuid)', 'app.worker_publish_period(uuid, bigint, jsonb)']) {
      const [r] = await owner`
        select has_function_privilege('public', ${sig}, 'execute') as pub,
               has_function_privilege('anon', ${sig}, 'execute') as anon,
               has_function_privilege('app_worker', ${sig}, 'execute') as worker,
               p.prosecdef as definer, p.proconfig as config
        from pg_proc p where p.oid = ${sig}::regprocedure`;
      expect({ ...r }).toMatchObject({ pub: false, anon: false, worker: true, definer: true });
      expect(r!['config']).toContain('search_path=""');
    }
  });
});

describe('app.worker_lock_period', () => {
  it('returns the period state and takes branch_pilot_settings FOR SHARE, then the period FOR UPDATE', async () => {
    const w = await setup();
    const other = connect();
    try {
      await withWorker(async (tx) => {
        const [r] = await tx`select * from app.worker_lock_period(${w.periodId}::uuid)`;
        expect(r).toMatchObject({ state: 'draft', version: '1' });
        expect(r!['locks_at']).toBeInstanceOf(Date);
        // the period is locked FOR UPDATE: another connection cannot even take it FOR SHARE
        await expectSqlState(
          other`select 1 from app.availability_periods where id = ${w.periodId} for share nowait`,
          '55P03',
        );
        await expectSqlState(
          other`select 1 from app.availability_periods where id = ${w.periodId} for update nowait`,
          '55P03',
        );
        // the settings row is locked FOR SHARE: sharing is allowed, writing is not
        const shared = await other`
          select 1 from app.branch_pilot_settings
          where organization_id = ${w.b.orgId} and branch_id = ${w.b.branchId} for share nowait`;
        expect(shared.length).toBe(1);
        await expectSqlState(
          other`select 1 from app.branch_pilot_settings
                where organization_id = ${w.b.orgId} and branch_id = ${w.b.branchId} for no key update nowait`,
          '55P03',
        );
      });
      // released with the transaction
      const free = await other`select 1 from app.availability_periods where id = ${w.periodId} for update nowait`;
      expect(free.length).toBe(1);
    } finally {
      await other.end();
    }
  });

  it('returns no row for an unknown period', async () => {
    const rows = await withWorker((tx) => tx`select * from app.worker_lock_period(${randomUUID()}::uuid)`);
    expect(rows.length).toBe(0);
  });
});

describe('app.worker_publish_period: refusals leave nothing changed', () => {
  it('PERIOD_NOT_DUE before the lock instant', async () => {
    const w = await setup();
    const future = await seedPeriod(w.b, (await seedProvider(w.b, 'trainer')).profileId, '2030-01-06');
    await expectRule(publish(future, 1, [W_ALL]), 'PERIOD_NOT_DUE');
    await untouched(future);
  });

  it('STALE_VERSION when the version differs', async () => {
    const w = await setup();
    await expectRule(publish(w.periodId, 2, [W_ALL]), 'STALE_VERSION');
    await untouched(w.periodId);
  });

  it('PERIOD_LOCKED when the period is already published', async () => {
    const w = await setup();
    await publish(w.periodId, 1, [W_ALL]);
    const after = await periodRow(w.periodId);
    await expectRule(publish(w.periodId, after.version, [W_ALL]), 'PERIOD_LOCKED');
    expect(await counts(w.periodId)).toEqual({ windows: 1, events: 1 });
    expect(await periodRow(w.periodId)).toEqual(after);
  });

  it('PUBLICATION_CONTAINMENT when a confirmed booking is outside every window', async () => {
    const w = await setup();
    const apt = await book(w);
    await expectRule(publish(w.periodId, 1, [W_OTHER]), 'PUBLICATION_CONTAINMENT');
    await untouched(w.periodId);
    const [a] = await owner`select availability_window_id, version::int as version from app.appointments where id = ${apt}`;
    expect({ ...a }).toEqual({ availability_window_id: null, version: 1 });
  });

  it('an unknown period is NOT_FOUND', async () => {
    await expectRule(publish(randomUUID(), 1, []), 'NOT_FOUND');
  });

  it('a window outside the period is refused and nothing is published', async () => {
    const w = await setup();
    await expectRule(
      publish(w.periodId, 1, [win('2025-12-01T08:00:00', '2025-12-01T09:00:00')]),
      'INVALID_REQUEST',
    );
    await untouched(w.periodId);
  });
});

describe('app.worker_publish_period: success', () => {
  it('inserts the windows, locks the period, writes the event and remaps draft bookings keeping the version', async () => {
    const w = await setup();
    const apt = await book(w);
    const cancelled = await book(w, '2026-01-05T10:00:00+02:00');
    await owner`
      update app.appointments set status = 'cancelled', cancelled_at = now(), cancel_reason = 'test'
      where id = ${cancelled}`;
    const before = Date.now();
    const [res] = await publish(w.periodId, 1, [W_ALL, W_OTHER]);
    const eventId = res!['id'] as string;

    const windows = await owner`
      select id, provider_staff_id, starts_at, ends_at from app.published_availability_windows
      where period_id = ${w.periodId} order by starts_at`;
    expect(windows.length).toBe(2);
    expect(windows.every((x) => x['provider_staff_id'] === w.staffId)).toBe(true);

    const p = await periodRow(w.periodId);
    expect(p.state).toBe('published_locked');
    expect(p.version).toBe(2);
    expect(p.publication_event_id).toBe(eventId);
    expect(p.published_at).toBeInstanceOf(Date);

    const events = await owner`select * from app.outbox_events where dedup_key = ${'availability.published:' + w.periodId}`;
    expect(events.length).toBe(1);
    expect(events[0]).toMatchObject({
      id: eventId,
      organization_id: w.b.orgId,
      branch_id: w.b.branchId,
      aggregate_kind: 'availability_period',
      aggregate_id: w.periodId,
      event_kind: 'availability.published',
      payload_version: 1,
      payload: { period_id: w.periodId },
      state: 'pending',
    });
    // the clock is read inside the function: published_at and occurred_at come from one clock_timestamp()
    expect((events[0]!['occurred_at'] as Date).getTime()).toBe((p.published_at as Date).getTime());
    expect((p.published_at as Date).getTime()).toBeGreaterThan(before - 1000);

    const [a] = await owner`select availability_window_id, version::int as version from app.appointments where id = ${apt}`;
    expect({ ...a }).toEqual({ availability_window_id: windows[0]!['id'], version: 1 });
    const [c] = await owner`select availability_window_id, version::int as version from app.appointments where id = ${cancelled}`;
    expect({ ...c }).toMatchObject({ availability_window_id: null });
  });

  it('publishes an empty period with zero windows (D139)', async () => {
    const w = await setup();
    await publish(w.periodId, 1, []);
    expect((await periodRow(w.periodId)).state).toBe('published_locked');
    expect(await counts(w.periodId)).toEqual({ windows: 0, events: 1 });
  });

  it('does not bump an appointment version for the remap, and still bumps it for any other update', async () => {
    const w = await setup();
    const apt = await book(w);
    await publish(w.periodId, 1, [W_ALL]);
    const [row] = await owner`select version::int as version, availability_window_id from app.appointments where id = ${apt}`;
    expect(row!['version']).toBe(1);
    await owner`update app.appointments set color_snapshot = '#112233' where id = ${apt}`;
    const [after] = await owner`select version::int as version from app.appointments where id = ${apt}`;
    expect(after!['version']).toBe(2);
    // a no-op write is still a write
    await owner`update app.appointments set color_snapshot = color_snapshot where id = ${apt}`;
    const [noop] = await owner`select version::int as version from app.appointments where id = ${apt}`;
    expect(noop!['version']).toBe(3);
  });
});
