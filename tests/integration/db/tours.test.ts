import { randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import { afterEach, describe, expect, it } from 'vitest';
import { asApi, connect, expectRule, expectSqlState, owner, withWorker } from './support/db.js';
import {
  type Actor,
  type Branch,
  insertAppointment,
  randomPhone,
  seedAccount,
  seedBranch,
  seedBranchIn,
  seedMember,
  seedMemberActor,
  seedPeriod,
  seedProvider,
  seedProviderProfile,
  seedReceptionist,
  seedReceptionistConsultant,
  seedRegularHours,
  seedStaff,
  seedStaffActor,
  seedType,
} from './support/fixtures.js';

/**
 * Receptionist tours (D396-D404), database layer: the tours table and its checks, the giver grant, branch hours, the
 * per-person time blocks that keep a person to one thing at a time, the automatic "joined" mark, row security and the
 * 90-day guest erase. 2027-01-03 is a Sunday; January is standard time in Asia/Jerusalem (+02:00).
 */

const SUN = '2027-01-03';
const at = (hhmm: string): string => `${SUN}T${hhmm}:00+02:00`;
const MIN = 60_000;
const DAY = 86_400_000;

type Sql = postgres.Sql | postgres.TransactionSql;
type Row = Record<string, string | number | boolean | null>;

const ACCOUNT = await seedAccount();

const endOf = (startsAt: string, minutes = 10): string =>
  new Date(Date.parse(startsAt) + minutes * MIN).toISOString();

/** Inserts one tour row; `over` replaces or adds columns (a null removes the default). */
async function insertTour(
  sql: Sql,
  b: Branch,
  o: { giver: string; startsAt: string; over?: Row },
): Promise<string> {
  const id = randomUUID();
  const row: Row = {
    id,
    organization_id: b.orgId,
    branch_id: b.branchId,
    giver_staff_id: o.giver,
    starts_at: o.startsAt,
    ends_at: endOf(o.startsAt),
    guest_name: 'Synthetic Guest',
    guest_phone_e164: randomPhone(),
    created_by_account_id: ACCOUNT,
    created_by_staff_id: o.giver,
    created_by_role: 'receptionist',
    ...o.over,
  };
  const s = sql as postgres.Sql;
  await s`insert into app.tours ${s(row)}`;
  return id;
}

const tourRow = async (id: string): Promise<Record<string, unknown>> => {
  const [r] = await owner`select * from app.tours where id = ${id}`;
  return { ...r };
};

const blocksOf = (sourceId: string) => owner`
  select staff_id::text as staff_id, source_kind, lower(slot) as lo, upper(slot) as hi, xmin::text as xmin
    from app.staff_time_blocks where source_id = ${sourceId}`;

async function addGrant(b: Branch, staffId: string, role: string): Promise<void> {
  await owner`
    insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
    values (${b.orgId}, ${b.branchId}, ${staffId}, ${role}, true, true)`;
}

/** A branch with the Landmark TLV regular hours and one receptionist. */
async function world(): Promise<{ b: Branch; giver: string }> {
  const b = await seedBranch();
  await seedRegularHours(b);
  return { b, giver: await seedReceptionist(b) };
}

/** A branch open around the clock (00:00-23:59:59 every day), so that tours can sit at any recent instant. */
async function openBranch(): Promise<{ b: Branch; giver: string }> {
  const b = await seedBranch();
  await owner.begin(async (tx) => {
    for (let weekday = 0; weekday < 7; weekday++) {
      await tx`
        insert into app.branch_opening_hours (organization_id, branch_id, weekday, local_start, local_end)
        values (${b.orgId}, ${b.branchId}, ${weekday}, '00:00', '23:59:59')`;
    }
  });
  return { b, giver: await seedReceptionist(b) };
}

function localMinutes(ms: number): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jerusalem',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(ms));
  const get = (t: string): number => Number(parts.find((p) => p.type === t)?.value);
  return get('hour') * 60 + get('minute');
}

/**
 * The start of a 10-minute tour that begins `agoMs` before now (negative: after now), kept away from local midnight
 * so it fits one day's window. A shift goes backwards only, so "at least this long ago" stays true.
 */
function startAgo(agoMs: number): string {
  let t = Math.floor((Date.now() - agoMs) / MIN) * MIN;
  const m = localMinutes(t);
  if (m < 15 || m > 23 * 60 + 30) t -= 6 * 60 * MIN;
  return new Date(t).toISOString();
}

// A person who is a receptionist and a consultant: one world for the one-at-a-time rules.
async function personWorld() {
  const b = await seedBranch();
  await seedRegularHours(b);
  const person = await seedReceptionistConsultant(b);
  const periodId = await seedPeriod(b, person.profileId, SUN);
  const typeId = await seedType(b, 'consultant_meeting', 30);
  const { memberId } = await seedMember(b);
  const meeting = (startsAt: string, minutes = 30, sql: Sql = owner): Promise<string> =>
    insertAppointment(sql, b, {
      memberId,
      staffId: person.staffId,
      profileId: person.profileId,
      typeId,
      periodId,
      startsAt,
      minutes,
      accountId: ACCOUNT,
      role: 'consultant',
    });
  return { b, person, periodId, typeId, memberId, meeting };
}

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

async function waitUntilBlocked(pid: number): Promise<void> {
  for (let i = 0; i < 100; i++) {
    const [r] = await owner`
      select 1 as blocked from pg_stat_activity where pid = ${pid} and wait_event_type = 'Lock'`;
    if (r) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`backend ${pid} never blocked on a lock`);
}

function start<T>(p: Promise<T>): Promise<T> {
  p.catch(() => {});
  return p;
}

// ---------------------------------------------------------------------------------------------------------------------

describe('tours: row checks', () => {
  it('a tour lasts exactly ten minutes', async () => {
    const w = await world();
    await expectSqlState(
      insertTour(owner, w.b, { giver: w.giver, startsAt: at('10:00'), over: { ends_at: endOf(at('10:00'), 11) } }),
      '23514',
      'tours_duration_check',
    );
    await expectSqlState(
      insertTour(owner, w.b, { giver: w.giver, startsAt: at('10:00'), over: { ends_at: endOf(at('10:00'), 9) } }),
      '23514',
      'tours_duration_check',
    );
    await expect(insertTour(owner, w.b, { giver: w.giver, startsAt: at('10:00') })).resolves.toBeTypeOf('string');
  });

  it('the guest columns are both set and not erased, or both null and erased', async () => {
    const w = await world();
    const g = { giver: w.giver };
    await expectSqlState(
      insertTour(owner, w.b, { ...g, startsAt: at('10:00'), over: { guest_phone_e164: null } }),
      '23514',
      'tours_guest_check',
    );
    await expectSqlState(
      insertTour(owner, w.b, { ...g, startsAt: at('10:00'), over: { guest_name: null } }),
      '23514',
      'tours_guest_check',
    );
    await expectSqlState(
      insertTour(owner, w.b, { ...g, startsAt: at('10:00'), over: { guest_name: null, guest_phone_e164: null } }),
      '23514',
      'tours_guest_check',
    );
    await expectSqlState(
      insertTour(owner, w.b, {
        ...g,
        startsAt: at('10:00'),
        over: { guest_erased_at: '2027-02-01T00:00:00Z' },
      }),
      '23514',
      'tours_guest_check',
    );
    await expect(
      insertTour(owner, w.b, {
        ...g,
        startsAt: at('10:00'),
        over: { guest_name: null, guest_phone_e164: null, guest_erased_at: '2027-02-01T00:00:00Z' },
      }),
    ).resolves.toBeTypeOf('string');
  });

  it('guest name is trimmed, 1 to 80 characters; the phone is E.164', async () => {
    const w = await world();
    const g = { giver: w.giver };
    for (const name of ['', ' x', 'x ', 'x'.repeat(81)]) {
      await expectSqlState(
        insertTour(owner, w.b, { ...g, startsAt: at('10:00'), over: { guest_name: name } }),
        '23514',
        'tours_guest_name_check',
      );
    }
    for (const phone of ['0501234567', '+0123', '+972 50', '972501234567']) {
      await expectSqlState(
        insertTour(owner, w.b, { ...g, startsAt: at('10:00'), over: { guest_phone_e164: phone } }),
        '23514',
        'tours_guest_phone_check',
      );
    }
    await expect(
      insertTour(owner, w.b, { ...g, startsAt: at('10:00'), over: { guest_name: 'x'.repeat(80) } }),
    ).resolves.toBeTypeOf('string');
  });

  it('a cancelled row has cancelled_at and a known reason; a confirmed row has neither', async () => {
    const w = await world();
    const g = { giver: w.giver };
    await expectSqlState(
      insertTour(owner, w.b, { ...g, startsAt: at('10:00'), over: { status: 'cancelled' } }),
      '23514',
      'tours_cancel_check',
    );
    await expectSqlState(
      insertTour(owner, w.b, {
        ...g,
        startsAt: at('10:00'),
        over: { status: 'cancelled', cancelled_at: '2027-01-01T00:00:00Z' },
      }),
      '23514',
      'tours_cancel_check',
    );
    await expectSqlState(
      insertTour(owner, w.b, {
        ...g,
        startsAt: at('10:00'),
        over: { status: 'cancelled', cancelled_at: '2027-01-01T00:00:00Z', cancel_reason: 'no_show' },
      }),
      '23514',
      'tours_cancel_check',
    );
    await expectSqlState(
      insertTour(owner, w.b, { ...g, startsAt: at('10:00'), over: { cancelled_at: '2027-01-01T00:00:00Z' } }),
      '23514',
      'tours_cancel_check',
    );
    await expectSqlState(
      insertTour(owner, w.b, { ...g, startsAt: at('10:00'), over: { cancel_reason: 'other' } }),
      '23514',
      'tours_cancel_check',
    );
    for (const reason of ['guest_cancelled', 'guest_no_answer', 'other']) {
      await expect(
        insertTour(owner, w.b, {
          ...g,
          startsAt: at('10:00'),
          over: { status: 'cancelled', cancelled_at: '2027-01-01T00:00:00Z', cancel_reason: reason },
        }),
      ).resolves.toBeTypeOf('string');
    }
  });

  it('a cancel note goes only with the reason "other", 1 to 500 characters, trimmed', async () => {
    const w = await world();
    const cancelled = (over: Row): Row => ({
      status: 'cancelled',
      cancelled_at: '2027-01-01T00:00:00Z',
      ...over,
    });
    const g = { giver: w.giver, startsAt: at('10:00') };
    await expectSqlState(
      insertTour(owner, w.b, { ...g, over: cancelled({ cancel_reason: 'guest_cancelled', cancel_note: 'x' }) }),
      '23514',
      'tours_cancel_note_check',
    );
    for (const note of ['', ' x', 'x'.repeat(501)]) {
      await expectSqlState(
        insertTour(owner, w.b, { ...g, over: cancelled({ cancel_reason: 'other', cancel_note: note }) }),
        '23514',
        'tours_cancel_note_check',
      );
    }
    await expect(
      insertTour(owner, w.b, { ...g, over: cancelled({ cancel_reason: 'other', cancel_note: 'x'.repeat(500) }) }),
    ).resolves.toBeTypeOf('string');
    await expect(
      insertTour(owner, w.b, { ...g, startsAt: at('11:00'), over: cancelled({ cancel_reason: 'other' }) }),
    ).resolves.toBeTypeOf('string');
  });

  it('joined, joined_source and joined_at are all set or all unset', async () => {
    const w = await world();
    const g = { giver: w.giver };
    const bad: Row[] = [
      { joined: true },
      { joined: true, joined_source: 'staff' },
      { joined: true, joined_at: '2027-01-05T00:00:00Z' },
      { joined: false, joined_source: 'staff', joined_at: '2027-01-05T00:00:00Z' },
      { joined: false, joined_source: 'staff' },
      { joined: true, joined_source: 'robot', joined_at: '2027-01-05T00:00:00Z' },
    ];
    for (const over of bad) {
      await expectSqlState(
        insertTour(owner, w.b, { ...g, startsAt: at('10:00'), over }),
        '23514',
        'tours_joined_check',
      );
    }
    for (const source of ['staff', 'auto']) {
      await expect(
        insertTour(owner, w.b, {
          ...g,
          startsAt: at(source === 'staff' ? '10:00' : '11:00'),
          over: { joined: true, joined_source: source, joined_at: '2027-01-05T00:00:00Z', attended: true },
        }),
      ).resolves.toBeTypeOf('string');
    }
  });

  it('a new tour is not joined and not marked', async () => {
    const w = await world();
    const row = await tourRow(await insertTour(owner, w.b, { giver: w.giver, startsAt: at('10:00') }));
    expect(Number(row['version'])).toBe(1);
    expect(row).toMatchObject({
      status: 'confirmed',
      attended: null,
      joined: false,
      joined_source: null,
      joined_at: null,
      guest_erased_at: null,
    });
  });
});

describe('tours: the giver and branch hours', () => {
  it('the giver needs an active receptionist grant at the branch', async () => {
    const w = await world();
    const trainerOnly = await seedStaff(w.b.orgId);
    await addGrant(w.b, trainerOnly, 'trainer');
    await expectRule(insertTour(owner, w.b, { giver: trainerOnly, startsAt: at('10:00') }), 'TOUR_GIVER_INVALID');
    await expectRule(insertTour(owner, w.b, { giver: await seedStaff(w.b.orgId), startsAt: at('10:00') }), 'TOUR_GIVER_INVALID');

    const revoked = await seedReceptionist(w.b);
    await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${revoked} and role = 'receptionist'`;
    await expectRule(insertTour(owner, w.b, { giver: revoked, startsAt: at('10:00') }), 'TOUR_GIVER_INVALID');

    // a receptionist of another branch of the organization is not a giver here
    const other = await seedBranchIn(w.b.orgId);
    const elsewhere = await seedReceptionist(other);
    await expectRule(insertTour(owner, w.b, { giver: elsewhere, startsAt: at('10:00') }), 'TOUR_GIVER_INVALID');

    // a disabled staff member, and a receptionist grant that can't write, are not givers either
    const disabled = await seedReceptionist(w.b);
    await owner`update app.staff_members set state = 'disabled' where id = ${disabled}`;
    await expectRule(insertTour(owner, w.b, { giver: disabled, startsAt: at('10:00') }), 'TOUR_GIVER_INVALID');
    const readOnly = await seedReceptionist(w.b);
    await owner`update app.staff_role_grants set can_write = false where staff_id = ${readOnly} and role = 'receptionist'`;
    await expectRule(insertTour(owner, w.b, { giver: readOnly, startsAt: at('10:00') }), 'TOUR_GIVER_INVALID');
  });

  it('a move to another giver needs that giver to be a receptionist; other updates do not recheck the grant', async () => {
    const w = await world();
    const id = await insertTour(owner, w.b, { giver: w.giver, startsAt: at('10:00') });
    const notReceptionist = await seedStaff(w.b.orgId);
    await expectRule(
      owner`update app.tours set giver_staff_id = ${notReceptionist} where id = ${id}`,
      'TOUR_GIVER_INVALID',
    );
    // the giver loses the grant later: marks and cancels still go through
    await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${w.giver} and role = 'receptionist'`;
    await owner`update app.tours set attended = true where id = ${id}`;
    expect((await tourRow(id))['attended']).toBe(true);
    // a move to a second, valid receptionist works
    const second = await seedReceptionist(w.b);
    await owner`update app.tours set giver_staff_id = ${second} where id = ${id}`;
    expect((await tourRow(id))['giver_staff_id']).toBe(second);
  });

  it('a tour outside the branch hours is refused, on insert and on a move', async () => {
    const w = await world();
    // Sunday opens at 06:00 and closes at 23:00
    await expectRule(insertTour(owner, w.b, { giver: w.giver, startsAt: at('05:55') }), 'OUTSIDE_BRANCH_HOURS');
    await expectRule(insertTour(owner, w.b, { giver: w.giver, startsAt: at('22:55') }), 'OUTSIDE_BRANCH_HOURS');
    const id = await insertTour(owner, w.b, { giver: w.giver, startsAt: at('22:50') });
    await expectRule(
      owner`update app.tours set starts_at = ${at('22:55')}::timestamptz, ends_at = ${endOf(at('22:55'))}::timestamptz
            where id = ${id}`,
      'OUTSIDE_BRANCH_HOURS',
    );
    expect(Number((await tourRow(id))['version'])).toBe(1);
  });

  it('hours that shrink later never block a cancel or a mark (D154)', async () => {
    const w = await world();
    const id = await insertTour(owner, w.b, { giver: w.giver, startsAt: at('10:00') });
    await owner.begin(async (tx) => {
      const sid = randomUUID();
      await tx`insert into app.branch_special_hours (id, organization_id, branch_id, local_date, closed)
               values (${sid}, ${w.b.orgId}, ${w.b.branchId}, ${SUN}, true)`;
    });
    await owner`update app.tours set attended = false where id = ${id}`;
    await owner`update app.tours set status = 'cancelled', cancelled_at = now(), cancel_reason = 'guest_cancelled'
                where id = ${id}`;
    expect((await tourRow(id))['status']).toBe('cancelled');
  });

  it('a tour insert waits while another transaction edits the branch hours, then sees the new hours', async () => {
    const w = await world();
    const a = await session();
    const bs = await session();
    await a.c`insert into app.branch_special_hours (id, organization_id, branch_id, local_date, closed)
              values (${randomUUID()}, ${w.b.orgId}, ${w.b.branchId}, ${SUN}, true)`;
    const insertB = start(insertTour(bs.c, w.b, { giver: w.giver, startsAt: at('10:00') }));
    await waitUntilBlocked(bs.pid);
    await a.c`commit`;
    await expectRule(insertB, 'OUTSIDE_BRANCH_HOURS');
    await bs.c`rollback`;
    const [n] = await owner`select count(*)::int as n from app.tours where giver_staff_id = ${w.giver}`;
    expect(n?.['n']).toBe(0);
  });
});

describe('time blocks: one thing at a time per person', () => {
  it('the migration backfilled one block per confirmed appointment', async () => {
    const p = await personWorld();
    const confirmed = await p.meeting(at('10:00'));
    const cancelled = await p.meeting(at('12:00'));
    await owner`update app.appointments set status = 'cancelled', cancelled_at = now(), cancel_reason = 'test'
                where id = ${cancelled}`;
    // this organization only: other test files delete appointments as the owner, which leaves a block behind
    const [counts] = await owner`
      select (select count(*) from app.appointments
               where organization_id = ${p.b.orgId} and status = 'confirmed')::int as appts,
             (select count(*) from app.staff_time_blocks
               where organization_id = ${p.b.orgId} and source_kind = 'appointment')::int as blocks`;
    expect(counts?.['blocks']).toBe(counts?.['appts']);
    expect(await blocksOf(confirmed)).toHaveLength(1);
    expect(await blocksOf(cancelled)).toHaveLength(0);
    // no block names a missing or cancelled appointment
    const [stray] = await owner`
      select count(*)::int as n from app.staff_time_blocks s
       where s.source_kind = 'appointment' and s.organization_id = ${p.b.orgId}
         and not exists (select 1 from app.appointments a where a.id = s.source_id and a.status = 'confirmed')`;
    expect(stray?.['n']).toBe(0);
  });

  it('booking, moving, handing off and cancelling an appointment insert, update and delete its block', async () => {
    const p = await personWorld();
    const second = await seedReceptionistConsultant(p.b);
    const secondPeriod = await seedPeriod(p.b, second.profileId, SUN);

    const id = await p.meeting(at('10:00'));
    let [blk] = await blocksOf(id);
    expect(blk).toMatchObject({ staff_id: p.person.staffId, source_kind: 'appointment' });
    expect(blk?.['lo']).toEqual(new Date(at('10:00')));
    expect(blk?.['hi']).toEqual(new Date(at('10:30')));

    await owner`update app.appointments set starts_at = ${at('11:00')}::timestamptz, ends_at = ${at('11:30')}::timestamptz
                where id = ${id}`;
    [blk] = await blocksOf(id);
    expect(blk?.['lo']).toEqual(new Date(at('11:00')));
    expect(await blocksOf(id)).toHaveLength(1);

    await owner`update app.appointments
                   set provider_staff_id = ${second.staffId}, provider_profile_id = ${second.profileId},
                       availability_period_id = ${secondPeriod}
                 where id = ${id}`;
    [blk] = await blocksOf(id);
    expect(blk?.['staff_id']).toBe(second.staffId);
    expect(await blocksOf(id)).toHaveLength(1);

    await owner`update app.appointments set status = 'cancelled', cancelled_at = now(), cancel_reason = 'test'
                where id = ${id}`;
    expect(await blocksOf(id)).toHaveLength(0);
  });

  it('deleting an appointment (owner only) deletes its block, so the time frees up', async () => {
    const p = await personWorld();
    const id = await p.meeting(at('10:00'));
    expect(await blocksOf(id)).toHaveLength(1);
    await owner`delete from app.appointments where id = ${id}`;
    expect(await blocksOf(id)).toHaveLength(0);
    // the freed time takes a new meeting
    expect(await blocksOf(await p.meeting(at('10:00')))).toHaveLength(1);
  });

  it('booking, moving (also to another giver) and cancelling a tour insert, update and delete its block', async () => {
    const w = await world();
    const second = await seedReceptionist(w.b);
    const id = await insertTour(owner, w.b, { giver: w.giver, startsAt: at('10:00') });
    let [blk] = await blocksOf(id);
    expect(blk).toMatchObject({ staff_id: w.giver, source_kind: 'tour' });
    expect(blk?.['lo']).toEqual(new Date(at('10:00')));
    expect(blk?.['hi']).toEqual(new Date(at('10:10')));

    await owner`update app.tours set starts_at = ${at('10:30')}::timestamptz, ends_at = ${endOf(at('10:30'))}::timestamptz
                where id = ${id}`;
    [blk] = await blocksOf(id);
    expect(blk?.['lo']).toEqual(new Date(at('10:30')));

    await owner`update app.tours set giver_staff_id = ${second} where id = ${id}`;
    [blk] = await blocksOf(id);
    expect(blk?.['staff_id']).toBe(second);
    expect(await blocksOf(id)).toHaveLength(1);

    await owner`update app.tours set status = 'cancelled', cancelled_at = now(), cancel_reason = 'guest_no_answer'
                where id = ${id}`;
    expect(await blocksOf(id)).toHaveLength(0);
  });

  it('a guest correction or a mark leaves the block alone', async () => {
    const w = await world();
    const id = await insertTour(owner, w.b, { giver: w.giver, startsAt: at('10:00') });
    const [before] = await blocksOf(id);
    await owner`update app.tours set guest_name = 'Corrected', guest_phone_e164 = ${randomPhone()} where id = ${id}`;
    await owner`update app.tours set attended = true where id = ${id}`;
    await owner`update app.tours set joined = true, joined_source = 'staff', joined_at = now() where id = ${id}`;
    const [after] = await blocksOf(id);
    expect(after?.['xmin']).toBe(before?.['xmin']);

    const p = await personWorld();
    const m = await p.meeting(at('10:00'));
    const [mBefore] = await blocksOf(m);
    await owner`update app.appointments set duration_minutes = duration_minutes where id = ${m}`;
    const [mAfter] = await blocksOf(m);
    expect(mAfter?.['xmin']).toBe(mBefore?.['xmin']);
  });

  it('two tours of one giver collide; adjacent tours do not', async () => {
    const w = await world();
    await insertTour(owner, w.b, { giver: w.giver, startsAt: at('10:00') });
    await expectSqlState(
      insertTour(owner, w.b, { giver: w.giver, startsAt: at('10:05') }),
      '23P01',
      'tours_giver_no_overlap',
    );
    await expect(insertTour(owner, w.b, { giver: w.giver, startsAt: at('10:10') })).resolves.toBeTypeOf('string');
    await expect(
      insertTour(owner, w.b, { giver: await seedReceptionist(w.b), startsAt: at('10:00') }),
    ).resolves.toBeTypeOf('string');
  });

  it('a tour over the same person\'s confirmed meeting is refused, and a meeting over their tour', async () => {
    const p = await personWorld();
    const giver = p.person.staffId;
    await p.meeting(at('10:00'), 30);
    await expectSqlState(
      insertTour(owner, p.b, { giver, startsAt: at('10:20') }),
      '23P01',
      'staff_time_blocks_no_overlap',
    );
    await expectSqlState(
      insertTour(owner, p.b, { giver, startsAt: at('09:55') }),
      '23P01',
      'staff_time_blocks_no_overlap',
    );
    // just after the meeting is free
    const tour = await insertTour(owner, p.b, { giver, startsAt: at('10:30') });
    await expectSqlState(p.meeting(at('10:35'), 30), '23P01', 'staff_time_blocks_no_overlap');
    // moving the tour onto the meeting is refused too, and nothing changed
    await expectSqlState(
      owner`update app.tours set starts_at = ${at('10:10')}::timestamptz, ends_at = ${endOf(at('10:10'))}::timestamptz
            where id = ${tour}`,
      '23P01',
      'staff_time_blocks_no_overlap',
    );
    const [blk] = await blocksOf(tour);
    expect(blk?.['lo']).toEqual(new Date(at('10:30')));
    const [n] = await owner`select count(*)::int as n from app.appointments where provider_staff_id = ${giver} and status = 'confirmed'`;
    expect(n?.['n']).toBe(1);
  });

  it('a cancelled tour blocks nothing', async () => {
    const p = await personWorld();
    const giver = p.person.staffId;
    const tour = await insertTour(owner, p.b, { giver, startsAt: at('10:00') });
    await owner`update app.tours set status = 'cancelled', cancelled_at = now(), cancel_reason = 'other' where id = ${tour}`;
    await expect(p.meeting(at('10:00'), 30)).resolves.toBeTypeOf('string');
    // a tour born cancelled holds nothing either
    await insertTour(owner, p.b, {
      giver,
      startsAt: at('13:00'),
      over: { status: 'cancelled', cancelled_at: '2027-01-01T00:00:00Z', cancel_reason: 'guest_cancelled' },
    });
    await expect(p.meeting(at('13:00'), 30)).resolves.toBeTypeOf('string');
  });

  it('the same person\'s tour in branch A and meeting in branch B collide', async () => {
    const p = await personWorld();
    const b2 = await seedBranchIn(p.b.orgId);
    await seedRegularHours(b2);
    const profile2 = await seedProviderProfile(b2, p.person.staffId, 'consultant');
    const period2 = await seedPeriod(b2, profile2, SUN);
    const type2 = await seedType(b2, 'consultant_meeting', 30);
    const { memberId: member2 } = await seedMember(b2);

    await insertTour(owner, p.b, { giver: p.person.staffId, startsAt: at('10:00') });
    await expectSqlState(
      insertAppointment(owner, b2, {
        memberId: member2,
        staffId: p.person.staffId,
        profileId: profile2,
        typeId: type2,
        periodId: period2,
        startsAt: at('10:00'),
        minutes: 30,
        accountId: ACCOUNT,
        role: 'consultant',
      }),
      '23P01',
      'staff_time_blocks_no_overlap',
    );
  });

  it('a tour and a meeting booked at once from two connections: one is refused and exactly one row survives', async () => {
    for (const first of ['tour', 'meeting'] as const) {
      const p = await personWorld();
      const giver = p.person.staffId;
      const a = await session();
      const bs = await session();
      const book = (kind: 'tour' | 'meeting', sql: Sql): Promise<string> =>
        kind === 'tour' ? insertTour(sql, p.b, { giver, startsAt: at('10:00') }) : p.meeting(at('10:00'), 30, sql);
      const second = first === 'tour' ? 'meeting' : 'tour';
      await book(first, a.c);
      const bookB = start(book(second, bs.c));
      await waitUntilBlocked(bs.pid);
      await a.c`commit`;
      await expectSqlState(bookB, '23P01', 'staff_time_blocks_no_overlap');
      await bs.c`rollback`;
      const [r] = await owner`
        select (select count(*) from app.tours where giver_staff_id = ${giver})::int as tours,
               (select count(*) from app.appointments where provider_staff_id = ${giver})::int as meetings,
               (select count(*) from app.staff_time_blocks where staff_id = ${giver})::int as blocks`;
      expect(r).toEqual({ tours: first === 'tour' ? 1 : 0, meetings: first === 'meeting' ? 1 : 0, blocks: 1 });
      open.splice(0).forEach((c) => void c.end({ timeout: 5 }));
    }
  });

  it('two tours of one giver at once: one wins on the giver exclusion', async () => {
    const w = await world();
    const a = await session();
    const bs = await session();
    await insertTour(a.c, w.b, { giver: w.giver, startsAt: at('10:00') });
    const insertB = start(insertTour(bs.c, w.b, { giver: w.giver, startsAt: at('10:05') }));
    await waitUntilBlocked(bs.pid);
    await a.c`commit`;
    await expectSqlState(insertB, '23P01', 'tours_giver_no_overlap');
    await bs.c`rollback`;
    const [n] = await owner`select count(*)::int as n from app.tours where giver_staff_id = ${w.giver}`;
    expect(n?.['n']).toBe(1);
  });
});

describe('app.provider_busy', () => {
  const busy = (actor: Actor, b: Branch, staffId: string) =>
    asApi({ orgId: b.orgId, branchId: b.branchId, actor }, (tx) =>
      tx`select starts_at, ends_at from app.provider_busy(${staffId}::uuid, ${at('00:00')}::timestamptz, ${at('23:00')}::timestamptz)`,
    );

  it('returns the person\'s meetings and tours, ordered by start', async () => {
    const p = await personWorld();
    const giver = p.person.staffId;
    await insertTour(owner, p.b, { giver, startsAt: at('12:00') });
    await p.meeting(at('10:00'), 30);
    await insertTour(owner, p.b, { giver, startsAt: at('09:00') });
    await owner`update app.tours set status = 'cancelled', cancelled_at = now(), cancel_reason = 'other'
                where giver_staff_id = ${giver} and starts_at = ${at('09:00')}::timestamptz`;
    const manager = await seedStaffActor(p.b, 'manager', { write: true });
    const rows = await busy(manager, p.b, giver);
    expect(rows.map((r) => [r['starts_at'], r['ends_at']])).toEqual([
      [new Date(at('10:00')), new Date(at('10:30'))],
      [new Date(at('12:00')), new Date(at('12:10'))],
    ]);
  });

  it('does not return tours of another branch, and gives a member only the busy time of a tour their trainer gives (D407)', async () => {
    const p = await personWorld();
    const giver = p.person.staffId;
    await insertTour(owner, p.b, { giver, startsAt: at('12:00') });
    const other = await seedBranchIn(p.b.orgId);
    const otherManager = await seedStaffActor(other, 'manager', { write: true });
    expect(await busy(otherManager, other, giver)).toHaveLength(0);
    // the member's assigned trainer is also a receptionist who gives a tour: the member sees nothing of it
    const trainer = await seedProvider(p.b, 'trainer');
    await addGrant(p.b, trainer.staffId, 'receptionist');
    await insertTour(owner, p.b, { giver: trainer.staffId, startsAt: at('12:00') });
    const member = await seedMemberActor(p.b);
    await owner`
      insert into app.trainer_assignments (organization_id, branch_id, member_id, trainer_staff_id, valid_from, reason, actor_role)
      values (${p.b.orgId}, ${p.b.branchId}, ${member.memberId!}, ${trainer.staffId}, now() - interval '2 days', 'test', 'manager')`;
    const rows = await busy(member, p.b, trainer.staffId);
    // times only: provider_busy returns no id, kind or guest
    expect(rows.map((r) => Object.keys(r).sort())).toEqual([['ends_at', 'starts_at']]);
    expect(rows.map((r) => [r['starts_at'], r['ends_at']])).toEqual([[new Date(at('12:00')), new Date(at('12:10'))]]);
    // not for a person who is not the member's trainer
    expect(await busy(member, p.b, giver)).toHaveLength(0);
    // nor for a member assigned to someone else
    const otherTrainer = await seedProvider(p.b, 'trainer');
    const otherMember = await seedMemberActor(p.b);
    await owner`
      insert into app.trainer_assignments (organization_id, branch_id, member_id, trainer_staff_id, valid_from, reason, actor_role)
      values (${p.b.orgId}, ${p.b.branchId}, ${otherMember.memberId!}, ${otherTrainer.staffId}, now() - interval '2 days', 'test', 'manager')`;
    expect(await busy(otherMember, p.b, trainer.staffId)).toHaveLength(0);
    const manager = await seedStaffActor(p.b, 'manager', { write: true });
    expect(await busy(manager, p.b, trainer.staffId)).toHaveLength(1);
  });

  it('keeps its signature and grants', async () => {
    const [f] = await owner`
      select has_function_privilege('app_api', 'app.provider_busy(uuid,timestamptz,timestamptz)', 'EXECUTE') as api,
             has_function_privilege('public', 'app.provider_busy(uuid,timestamptz,timestamptz)', 'EXECUTE') as pub`;
    expect(f).toEqual({ api: true, pub: false });
  });
});

describe('automatic joined (D401)', () => {
  const joined = async (id: string) => {
    const r = await tourRow(id);
    return { joined: r['joined'], source: r['joined_source'], at: r['joined_at'] as Date | null };
  };

  it('an active member inserted with the guest\'s phone after the tour started marks it joined, once', async () => {
    const w = await openBranch();
    const phone = randomPhone();
    const id = await insertTour(owner, w.b, {
      giver: w.giver,
      startsAt: startAgo(3 * 60 * MIN),
      over: { guest_phone_e164: phone },
    });
    expect(await joined(id)).toMatchObject({ joined: false, source: null });
    const { memberId } = await seedMember(w.b, { phone });
    const marked = await joined(id);
    expect(marked).toMatchObject({ joined: true, source: 'auto' });
    expect(marked.at).toBeInstanceOf(Date);
    const versionAfter = Number((await tourRow(id))['version']);
    // deactivate and reactivate: no unmark, no second mark
    await owner`update app.member_records set active = false where id = ${memberId}`;
    expect(await joined(id)).toEqual(marked);
    await owner`update app.member_records set active = true where id = ${memberId}`;
    expect(await joined(id)).toEqual(marked);
    expect(Number((await tourRow(id))['version'])).toBe(versionAfter);
  });

  it('reactivating an inactive member marks the tour', async () => {
    const w = await openBranch();
    const phone = randomPhone();
    const id = await insertTour(owner, w.b, {
      giver: w.giver,
      startsAt: startAgo(3 * 60 * MIN),
      over: { guest_phone_e164: phone },
    });
    const { memberId } = await seedMember(w.b, { phone, active: false });
    expect(await joined(id)).toMatchObject({ joined: false });
    await owner`update app.member_records set active = true where id = ${memberId}`;
    expect(await joined(id)).toMatchObject({ joined: true, source: 'auto' });
  });

  it('an active member whose phone becomes the guest\'s phone marks the tour', async () => {
    const w = await openBranch();
    const phone = randomPhone();
    const id = await insertTour(owner, w.b, {
      giver: w.giver,
      startsAt: startAgo(3 * 60 * MIN),
      over: { guest_phone_e164: phone },
    });
    const { memberId } = await seedMember(w.b);
    expect(await joined(id)).toMatchObject({ joined: false });
    await owner`update app.member_records set phone_e164 = ${phone} where id = ${memberId}`;
    expect(await joined(id)).toMatchObject({ joined: true, source: 'auto' });
  });

  it('correcting the guest phone to an active member\'s phone marks a started tour; other cases do not', async () => {
    const w = await openBranch();
    const p1 = randomPhone();
    const started = await insertTour(owner, w.b, {
      giver: w.giver,
      startsAt: startAgo(3 * 60 * MIN),
      over: { guest_phone_e164: p1 },
    });
    const pMember = randomPhone();
    await seedMember(w.b, { phone: pMember });
    await owner`update app.tours set guest_phone_e164 = ${pMember} where id = ${started}`;
    expect(await joined(started)).toMatchObject({ joined: true, source: 'auto' });

    const noMember = await insertTour(owner, w.b, {
      giver: w.giver,
      startsAt: startAgo(4 * 60 * MIN),
      over: { guest_phone_e164: randomPhone() },
    });
    await owner`update app.tours set guest_phone_e164 = ${randomPhone()} where id = ${noMember}`;
    expect(await joined(noMember)).toMatchObject({ joined: false });

    const pInactive = randomPhone();
    await seedMember(w.b, { phone: pInactive, active: false });
    const inactive = await insertTour(owner, w.b, {
      giver: w.giver,
      startsAt: startAgo(5 * 60 * MIN),
      over: { guest_phone_e164: randomPhone() },
    });
    await owner`update app.tours set guest_phone_e164 = ${pInactive} where id = ${inactive}`;
    expect(await joined(inactive)).toMatchObject({ joined: false });

    const future = await insertTour(owner, w.b, {
      giver: w.giver,
      startsAt: startAgo(-2 * DAY),
      over: { guest_phone_e164: randomPhone() },
    });
    await owner`update app.tours set guest_phone_e164 = ${pMember} where id = ${future}`;
    expect(await joined(future)).toMatchObject({ joined: false });

    const byStaff = await insertTour(owner, w.b, {
      giver: w.giver,
      startsAt: startAgo(6 * 60 * MIN),
      over: { guest_phone_e164: randomPhone(), joined: true, joined_source: 'staff', joined_at: '2027-01-01T00:00:00Z' },
    });
    await owner`update app.tours set guest_phone_e164 = ${pMember} where id = ${byStaff}`;
    expect(await joined(byStaff)).toMatchObject({ joined: true, source: 'staff' });

    // an active member at another branch of the same company does not count (D408): no cross-branch membership probe
    const pElsewhere = randomPhone();
    await seedMember(await seedBranchIn(w.b.orgId), { phone: pElsewhere });
    const elsewhere = await insertTour(owner, w.b, {
      giver: w.giver,
      startsAt: startAgo(7 * 60 * MIN),
      over: { guest_phone_e164: randomPhone() },
    });
    await owner`update app.tours set guest_phone_e164 = ${pElsewhere} where id = ${elsewhere}`;
    expect(await joined(elsewhere)).toMatchObject({ joined: false });
  });

  it('a correction does not mark a guest who was already an active member before the tour started (D401)', async () => {
    const w = await openBranch();
    const startsAt = startAgo(3 * 60 * MIN);
    const before = new Date(Date.parse(startsAt) - DAY).toISOString();
    const pAlready = randomPhone();
    const { memberId: already } = await seedMember(w.b, { phone: pAlready });
    await owner`update app.member_records set created_at = ${before}, activity_changed_at = ${before} where id = ${already}`;
    const t1 = await insertTour(owner, w.b, { giver: w.giver, startsAt, over: { guest_phone_e164: randomPhone() } });
    await owner`update app.tours set guest_phone_e164 = ${pAlready} where id = ${t1}`;
    expect(await joined(t1)).toMatchObject({ joined: false });

    // a member record from before the tour that became active again after it started still counts, as on the member side
    const pRejoined = randomPhone();
    const { memberId: rejoined } = await seedMember(w.b, { phone: pRejoined });
    await owner`update app.member_records set created_at = ${before} where id = ${rejoined}`;
    const t2 = await insertTour(owner, w.b, {
      giver: w.giver,
      startsAt: startAgo(4 * 60 * MIN),
      over: { guest_phone_e164: randomPhone() },
    });
    await owner`update app.tours set guest_phone_e164 = ${pRejoined} where id = ${t2}`;
    expect(await joined(t2)).toMatchObject({ joined: true, source: 'auto' });
  });

  it('a tour that ended more than 90 days ago is not read for its phone while the sweep lags; one that ended 89 days ago is still marked', async () => {
    const w = await openBranch();
    const lateP = randomPhone();
    const lateTour = await insertTour(owner, w.b, {
      giver: w.giver,
      startsAt: startAgo(90 * DAY + 11 * MIN), // ended 90 days and a minute ago; the sweep has not run
      over: { guest_phone_e164: lateP },
    });
    const freshP = randomPhone();
    const freshTour = await insertTour(owner, w.b, {
      giver: w.giver,
      startsAt: startAgo(89 * DAY + 10 * MIN), // ended 89 days ago
      over: { guest_phone_e164: freshP },
    });
    await seedMember(w.b, { phone: lateP });
    await seedMember(w.b, { phone: freshP });
    expect(await joined(lateTour)).toMatchObject({ joined: false, source: null });
    expect(await joined(freshTour)).toMatchObject({ joined: true, source: 'auto' });
  });

  it('an active member from before the tour started, a future tour, a cancelled tour and an erased tour stay unmarked', async () => {
    const w = await openBranch();
    const phone = randomPhone();
    // the guest was already an active member before the tour: nothing fires after the tour is booked
    const { memberId } = await seedMember(w.b, { phone });
    const already = await insertTour(owner, w.b, {
      giver: w.giver,
      startsAt: startAgo(3 * 60 * MIN),
      over: { guest_phone_e164: phone },
    });
    // an update that sets active = true on an already active member marks nothing
    await owner`update app.member_records set active = true where id = ${memberId}`;
    expect(await joined(already)).toMatchObject({ joined: false });

    const phone2 = randomPhone();
    const future = await insertTour(owner, w.b, {
      giver: w.giver,
      startsAt: startAgo(-2 * DAY),
      over: { guest_phone_e164: phone2 },
    });
    const cancelled = await insertTour(owner, w.b, {
      giver: w.giver,
      startsAt: startAgo(5 * 60 * MIN),
      over: {
        guest_phone_e164: phone2,
        status: 'cancelled',
        cancelled_at: new Date().toISOString(),
        cancel_reason: 'guest_cancelled',
      },
    });
    // an erased tour has no phone left to match; one erased by the sweep stays unmarked as well
    const phone3 = randomPhone();
    const swept = await insertTour(owner, w.b, {
      giver: w.giver,
      startsAt: startAgo(91 * DAY),
      over: { guest_phone_e164: phone3 },
    });
    await withWorker((tx) => tx`select app.tour_guest_erase_sweep(500)`);
    expect(await tourRow(swept)).toMatchObject({ guest_phone_e164: null });
    await seedMember(w.b, { phone: phone2 });
    await seedMember(w.b, { phone: phone3 });
    for (const id of [future, cancelled, swept]) expect(await joined(id)).toMatchObject({ joined: false });
  });

  it('a tour in another organization stays unmarked, and a tour already marked by staff keeps its source', async () => {
    const w = await openBranch();
    const phone = randomPhone();
    const staffMarked = await insertTour(owner, w.b, {
      giver: w.giver,
      startsAt: startAgo(3 * 60 * MIN),
      over: { guest_phone_e164: phone, joined: true, joined_source: 'staff', joined_at: '2027-01-01T00:00:00Z' },
    });
    const plain = await insertTour(owner, w.b, {
      giver: w.giver,
      startsAt: startAgo(4 * 60 * MIN),
      over: { guest_phone_e164: phone },
    });
    const otherOrg = await openBranch();
    await seedMember(otherOrg.b, { phone });
    expect(await joined(staffMarked)).toMatchObject({ joined: true, source: 'staff' });
    expect(await joined(plain)).toMatchObject({ joined: false });

    await seedMember(w.b, { phone });
    expect(await joined(plain)).toMatchObject({ joined: true, source: 'auto' });
    const kept = await tourRow(staffMarked);
    expect(kept['joined_source']).toBe('staff');
    expect((kept['joined_at'] as Date).toISOString()).toBe('2027-01-01T00:00:00.000Z');
  });

  it('a member at another branch of the same company does not mark the tour (D408)', async () => {
    const w = await openBranch();
    const phone = randomPhone();
    const tour = await insertTour(owner, w.b, {
      giver: w.giver,
      startsAt: startAgo(3 * 60 * MIN),
      over: { guest_phone_e164: phone },
    });
    // inserted active at one sister branch, reactivated at another
    await seedMember(await seedBranchIn(w.b.orgId), { phone });
    const { memberId } = await seedMember(await seedBranchIn(w.b.orgId), { phone, active: false });
    await owner`update app.member_records set active = true where id = ${memberId}`;
    expect(await joined(tour)).toMatchObject({ joined: false });

    await seedMember(w.b, { phone });
    expect(await joined(tour)).toMatchObject({ joined: true, source: 'auto' });
  });

  it('app_api cannot set a tour joined by the backend', async () => {
    const w = await openBranch();
    const manager = await seedStaffActor(w.b, 'manager', { write: true });
    const id = await insertTour(owner, w.b, { giver: w.giver, startsAt: startAgo(3 * 60 * MIN) });
    await expectRule(
      asApi({ orgId: w.b.orgId, branchId: w.b.branchId, actor: manager }, (tx) =>
        tx`update app.tours set joined = true, joined_source = 'auto', joined_at = now() where id = ${id}`,
      ),
      'FORBIDDEN',
    );
    await asApi({ orgId: w.b.orgId, branchId: w.b.branchId, actor: manager }, (tx) =>
      tx`update app.tours set joined = true, joined_source = 'staff', joined_at = now() where id = ${id}`,
    );
    expect(await joined(id)).toMatchObject({ joined: true, source: 'staff' });
  });
});

describe('tours: row level security', () => {
  async function rlsWorld() {
    const w = await world();
    const b = w.b;
    const r1 = await seedStaffActor(b, 'receptionist', { write: true });
    const r2 = await seedStaffActor(b, 'receptionist', { write: true });
    const manager = await seedStaffActor(b, 'manager', { write: true });
    const vice = await seedStaffActor(b, 'vice_manager', { write: true });
    const area = await seedStaffActor(b, 'area_manager', { write: true });
    const chain = await seedStaffActor(b, 'chain_admin', { write: true });
    const fitness = await seedStaffActor(b, 'fitness_manager', { write: true });
    const trainer = await seedStaffActor(b, 'trainer', { write: true });
    const consultant = await seedStaffActor(b, 'consultant', { write: true });
    const member = await seedMemberActor(b);
    return { b, r1, r2, manager, vice, area, chain, fitness, trainer, consultant, member };
  }
  type RW = Awaited<ReturnType<typeof rlsWorld>>;
  const act = <T>(rw: { b: Branch }, actor: Actor, fn: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> =>
    asApi({ orgId: rw.b.orgId, branchId: rw.b.branchId, actor }, fn);
  const insertAs = (rw: RW, actor: Actor, giver: string, startsAt: string) =>
    act(rw, actor, (tx) =>
      insertTour(tx, rw.b, {
        giver,
        startsAt,
        over: {
          created_by_account_id: actor.accountId,
          created_by_role: actor.role,
          created_by_staff_id: actor.staffId ?? rw.r1.staffId!,
        },
      }),
    );

  it('an API insert names the acting account, role and staff as creator and arrives confirmed, unmarked, unerased', async () => {
    const rw = await rlsWorld();
    const mine = { created_by_account_id: rw.r1.accountId, created_by_role: 'receptionist', created_by_staff_id: rw.r1.staffId! };
    const bad: Row[] = [
      { ...mine, created_by_account_id: rw.manager.accountId },
      { ...mine, created_by_role: 'manager' },
      { ...mine, created_by_staff_id: rw.r2.staffId! },
      { ...mine, joined: true, joined_source: 'auto', joined_at: at('10:00') },
      { ...mine, joined: true, joined_source: 'staff', joined_at: at('10:00') },
      { ...mine, attended: true },
      { ...mine, cancelled_by_staff_id: rw.r1.staffId! },
      { ...mine, status: 'cancelled', cancelled_at: at('09:00'), cancel_reason: 'guest_cancelled' },
      { ...mine, guest_name: null, guest_phone_e164: null, guest_erased_at: at('09:00') },
    ];
    for (const over of bad) {
      await expectRule(
        act(rw, rw.r1, (tx) => insertTour(tx, rw.b, { giver: rw.r1.staffId!, startsAt: at('10:00'), over })),
        'FORBIDDEN',
      );
    }
    const [n] = await owner`select count(*)::int as n from app.tours where branch_id = ${rw.b.branchId}`;
    expect(n?.['n']).toBe(0);
    await expect(
      act(rw, rw.r1, (tx) => insertTour(tx, rw.b, { giver: rw.r1.staffId!, startsAt: at('10:00'), over: mine })),
    ).resolves.toBeTypeOf('string');
  });

  it('a cancelled tour is final through the API, and the canceller is the acting staff member', async () => {
    const rw = await rlsWorld();
    const id = await insertTour(owner, rw.b, { giver: rw.r1.staffId!, startsAt: at('10:00') });
    await expectRule(
      act(rw, rw.manager, (tx) => tx`update app.tours set status = 'cancelled', cancelled_at = now(),
        cancel_reason = 'guest_cancelled', cancelled_by_staff_id = ${rw.r1.staffId!} where id = ${id}`),
      'FORBIDDEN',
    );
    await act(rw, rw.manager, (tx) => tx`update app.tours set status = 'cancelled', cancelled_at = now(),
      cancel_reason = 'guest_cancelled', cancelled_by_staff_id = ${rw.manager.staffId!} where id = ${id}`);
    await expectRule(
      act(rw, rw.manager, (tx) => tx`update app.tours set status = 'confirmed', cancelled_at = null,
        cancel_reason = null, cancelled_by_staff_id = null where id = ${id}`),
      'APPOINTMENT_CANCELLED',
    );
    await expectRule(
      act(rw, rw.r1, (tx) => tx`update app.tours set attended = true where id = ${id}`),
      'APPOINTMENT_CANCELLED',
    );
    expect((await tourRow(id))['status']).toBe('cancelled');
  });

  it('a receptionist inserts only a tour they give', async () => {
    const rw = await rlsWorld();
    await expect(insertAs(rw, rw.r1, rw.r1.staffId!, at('10:00'))).resolves.toBeTypeOf('string');
    await expectSqlState(insertAs(rw, rw.r1, rw.r2.staffId!, at('10:30')), '42501');
    await expectSqlState(insertAs(rw, rw.r1, await seedReceptionist(rw.b), at('11:00')), '42501');
  });

  it('manager, vice manager, area manager and chain admin insert for any receptionist of the branch', async () => {
    const rw = await rlsWorld();
    let hour = 10;
    for (const actor of [rw.manager, rw.vice, rw.area, rw.chain]) {
      await expect(insertAs(rw, actor, rw.r1.staffId!, at(`${hour++}:00`)), actor.role).resolves.toBeTypeOf('string');
    }
  });

  it('the fitness manager, trainers, consultants and members cannot insert', async () => {
    const rw = await rlsWorld();
    for (const actor of [rw.fitness, rw.trainer, rw.consultant, rw.member]) {
      await expectSqlState(insertAs(rw, actor, rw.r1.staffId!, at('10:00')), '42501');
    }
    // a read-only receptionist grant cannot insert either; it isn't a valid giver, which the BEFORE trigger finds first
    const readOnly = await seedStaffActor(rw.b, 'receptionist');
    await expectRule(insertAs(rw, readOnly, readOnly.staffId!, at('10:00')), 'TOUR_GIVER_INVALID');
    const [n] = await owner`select count(*)::int as n from app.tours where branch_id = ${rw.b.branchId}`;
    expect(n?.['n']).toBe(0);
  });

  it('select needs tours.read in the acting role', async () => {
    const rw = await rlsWorld();
    await insertTour(owner, rw.b, { giver: rw.r1.staffId!, startsAt: at('10:00') });
    await insertTour(owner, rw.b, { giver: rw.r2.staffId!, startsAt: at('11:00') });
    const readOnlyFitness = await seedStaffActor(rw.b, 'fitness_manager');
    const count = (actor: Actor) =>
      act(rw, actor, async (tx) => (await tx`select count(*)::int as n from app.tours`)[0]?.['n'] as number);
    for (const actor of [rw.r1, rw.r2, rw.manager, rw.vice, rw.area, rw.chain, rw.fitness, readOnlyFitness]) {
      expect(await count(actor), actor.role).toBe(2);
    }
    for (const actor of [rw.trainer, rw.consultant, rw.member]) {
      expect(await count(actor), actor.role).toBe(0);
    }
  });

  it('a person holding receptionist and trainer grants sees tours only while acting as the receptionist', async () => {
    const rw = await rlsWorld();
    await insertTour(owner, rw.b, { giver: rw.r1.staffId!, startsAt: at('10:00') });
    const both = await seedStaffActor(rw.b, 'receptionist', { write: true });
    await addGrant(rw.b, both.staffId!, 'trainer');
    const count = (actor: Actor) =>
      act(rw, actor, async (tx) => (await tx`select count(*)::int as n from app.tours`)[0]?.['n'] as number);
    expect(await count(both)).toBe(1);
    expect(await count({ ...both, role: 'trainer' })).toBe(0);
  });

  it('update: the giver or a tours.manage holder; the giver cannot be changed by the giver; version bumps', async () => {
    const rw = await rlsWorld();
    const id = await insertTour(owner, rw.b, { giver: rw.r1.staffId!, startsAt: at('10:00') });
    const mark = (actor: Actor) =>
      act(rw, actor, (tx) => tx`update app.tours set attended = true where id = ${id} returning version`);
    // not the giver, not a tours.manage holder: the row is not even visible to the update
    expect(await mark(rw.r2)).toHaveLength(0);
    expect(await mark(rw.fitness)).toHaveLength(0);
    expect(await mark(rw.trainer)).toHaveLength(0);
    expect(await mark(rw.member)).toHaveLength(0);
    expect((await tourRow(id))['attended']).toBeNull();

    const [byGiver] = await mark(rw.r1);
    expect(Number(byGiver?.['version'])).toBe(2);
    for (const actor of [rw.manager, rw.vice, rw.area, rw.chain]) {
      expect(await mark(actor), actor.role).toHaveLength(1);
    }
    expect(Number((await tourRow(id))['version'])).toBe(6);

    // the giver may not hand the tour to another receptionist; a tours.manage holder may
    await expectSqlState(
      act(rw, rw.r1, (tx) => tx`update app.tours set giver_staff_id = ${rw.r2.staffId!} where id = ${id}`),
      '42501',
    );
    expect((await tourRow(id))['giver_staff_id']).toBe(rw.r1.staffId);
    await act(rw, rw.manager, (tx) => tx`update app.tours set giver_staff_id = ${rw.r2.staffId!} where id = ${id}`);
    expect((await tourRow(id))['giver_staff_id']).toBe(rw.r2.staffId);
    // and the old giver now has no claim on it
    expect(await mark(rw.r1)).toHaveLength(0);
  });

  it('update guard: identity columns and the erase marker are not changeable through the API', async () => {
    const rw = await rlsWorld();
    const id = await insertTour(owner, rw.b, { giver: rw.r1.staffId!, startsAt: at('10:00') });
    const attempts = [
      (tx: postgres.TransactionSql) => tx`update app.tours set created_by_staff_id = ${rw.r2.staffId!} where id = ${id}`,
      (tx: postgres.TransactionSql) => tx`update app.tours set created_by_role = 'manager' where id = ${id}`,
      (tx: postgres.TransactionSql) => tx`update app.tours set guest_erased_at = now(), guest_name = null, guest_phone_e164 = null where id = ${id}`,
    ];
    for (const attempt of attempts) await expectRule(act(rw, rw.manager, attempt), 'FORBIDDEN');
    // a guest correction is fine
    await act(rw, rw.r1, (tx) => tx`update app.tours set guest_name = 'Fixed' where id = ${id}`);
    expect((await tourRow(id))['guest_name']).toBe('Fixed');
  });

  it('nobody deletes a tour', async () => {
    const rw = await rlsWorld();
    const id = await insertTour(owner, rw.b, { giver: rw.r1.staffId!, startsAt: at('10:00') });
    await expectSqlState(act(rw, rw.manager, (tx) => tx`delete from app.tours where id = ${id}`), '42501');
    await expectRule(owner`delete from app.tours where id = ${id}`, 'APPEND_ONLY');
  });

  // Outside its own branch an actor reads no hours and holds no grant: the insert is refused by the hours guard (which
  // reads the hours as the actor) or by the policy, whichever comes first.
  const refused = (p: Promise<unknown>) => expect(p).rejects.toMatchObject({ code: expect.stringMatching(/^(42501|P0001)$/) });

  it('nothing crosses organization or branch', async () => {
    const rw = await rlsWorld();
    const id = await insertTour(owner, rw.b, { giver: rw.r1.staffId!, startsAt: at('10:00') });

    // another branch of the same organization: same account, no grant there, and a manager of that branch sees nothing
    const b2 = await seedBranchIn(rw.b.orgId);
    await seedRegularHours(b2);
    const giver2 = await seedReceptionist(b2);
    const manager2 = await seedStaffActor(b2, 'manager', { write: true });
    const seen = await asApi({ orgId: b2.orgId, branchId: b2.branchId, actor: manager2 }, async (tx) =>
      (await tx`select count(*)::int as n from app.tours`)[0]?.['n'],
    );
    expect(seen).toBe(0);
    // the area manager is assigned to branch 1 only: acting in branch 2 gives no insert and no update
    await refused(
      asApi({ orgId: b2.orgId, branchId: b2.branchId, actor: rw.area }, (tx) =>
        insertTour(tx, b2, { giver: giver2, startsAt: at('10:00') }),
      ),
    );
    expect(
      await asApi({ orgId: b2.orgId, branchId: b2.branchId, actor: manager2 }, (tx) =>
        tx`update app.tours set attended = true where id = ${id} returning id`,
      ),
    ).toHaveLength(0);
    // a manager of branch 2 cannot insert a branch 1 row
    await refused(
      asApi({ orgId: b2.orgId, branchId: b2.branchId, actor: manager2 }, (tx) =>
        insertTour(tx, rw.b, { giver: rw.r1.staffId!, startsAt: at('12:00') }),
      ),
    );

    // another organization
    const otherOrg = await seedBranch();
    await seedRegularHours(otherOrg);
    const otherManager = await seedStaffActor(otherOrg, 'manager', { write: true });
    expect(
      await asApi({ orgId: otherOrg.orgId, branchId: otherOrg.branchId, actor: otherManager }, async (tx) =>
        (await tx`select count(*)::int as n from app.tours`)[0]?.['n'],
      ),
    ).toBe(0);
    await refused(
      asApi({ orgId: otherOrg.orgId, branchId: otherOrg.branchId, actor: otherManager }, (tx) =>
        insertTour(tx, rw.b, { giver: rw.r1.staffId!, startsAt: at('12:00') }),
      ),
    );
    const [total] = await owner`select count(*)::int as n from app.tours where branch_id in (${rw.b.branchId}, ${b2.branchId})`;
    expect(total?.['n']).toBe(1);
  });

  it('staff_time_blocks is not reachable by app_api or app_worker', async () => {
    const rw = await rlsWorld();
    await insertTour(owner, rw.b, { giver: rw.r1.staffId!, startsAt: at('10:00') });
    const [priv] = await owner`
      select has_table_privilege('app_api', 'app.staff_time_blocks', 'SELECT') as api_select,
             has_table_privilege('app_api', 'app.staff_time_blocks', 'INSERT') as api_insert,
             has_table_privilege('app_worker', 'app.staff_time_blocks', 'SELECT') as worker_select,
             (select count(*) from pg_policies where tablename = 'staff_time_blocks')::int as policies`;
    expect(priv).toEqual({ api_select: false, api_insert: false, worker_select: false, policies: 0 });
    await expectSqlState(act(rw, rw.manager, (tx) => tx`select * from app.staff_time_blocks`), '42501');
  });
});

describe('app.tour_guest_erase_sweep', () => {
  const sweep = (limit = 500) =>
    withWorker(async (tx) => Number((await tx`select app.tour_guest_erase_sweep(${limit}) as n`)[0]?.['n']));

  it('erases a tour 90 days after it ended, keeps its marks, and is idempotent', async () => {
    await sweep(); // drain leftovers of earlier runs so the counts below are this test's
    const w = await openBranch();
    // ended 90 days and a minute ago
    const old = await insertTour(owner, w.b, {
      giver: w.giver,
      startsAt: startAgo(90 * DAY + 11 * MIN),
      over: { attended: true, joined: true, joined_source: 'staff', joined_at: '2026-06-01T00:00:00Z' },
    });
    const cancelledOld = await insertTour(owner, w.b, {
      giver: await seedReceptionist(w.b),
      startsAt: startAgo(95 * DAY),
      over: {
        status: 'cancelled',
        cancelled_at: '2026-06-01T00:00:00Z',
        cancel_reason: 'other',
        cancel_note: 'The guest changed plans',
      },
    });
    // ended 89 days ago
    const recent = await insertTour(owner, w.b, { giver: w.giver, startsAt: startAgo(89 * DAY) });
    expect(await sweep()).toBe(2);

    expect(await tourRow(old)).toMatchObject({
      guest_name: null,
      guest_phone_e164: null,
      cancel_note: null,
      attended: true,
      joined: true,
      joined_source: 'staff',
    });
    expect((await tourRow(old))['guest_erased_at']).toBeInstanceOf(Date);
    expect(await tourRow(cancelledOld)).toMatchObject({
      guest_name: null,
      guest_phone_e164: null,
      cancel_note: null,
      cancel_reason: 'other',
      status: 'cancelled',
    });
    expect(await tourRow(recent)).toMatchObject({ guest_erased_at: null, guest_name: 'Synthetic Guest' });
    expect(await sweep()).toBe(0);
  });

  it('honours the limit', async () => {
    await sweep();
    const w = await openBranch();
    for (let i = 0; i < 3; i++) {
      await insertTour(owner, w.b, { giver: w.giver, startsAt: startAgo(100 * DAY + i * 20 * MIN) });
    }
    expect(await sweep(2)).toBe(2);
    expect(await sweep(2)).toBe(1);
  });

  it('is callable by the worker role only', async () => {
    const w = await world();
    const manager = await seedStaffActor(w.b, 'manager', { write: true });
    await expectSqlState(
      asApi({ orgId: w.b.orgId, branchId: w.b.branchId, actor: manager }, (tx) =>
        tx`select app.tour_guest_erase_sweep(500)`,
      ),
      '42501',
    );
    const [priv] = await owner`
      select has_function_privilege('app_api', 'app.tour_guest_erase_sweep(integer)', 'EXECUTE') as api,
             has_function_privilege('app_worker', 'app.tour_guest_erase_sweep(integer)', 'EXECUTE') as worker,
             has_function_privilege('public', 'app.tour_guest_erase_sweep(integer)', 'EXECUTE') as pub`;
    expect(priv).toEqual({ api: false, worker: true, pub: false });
  });
});
