import { randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import { afterEach, describe, expect, it } from 'vitest';
import { asApi, connect, expectRule, expectSqlState, owner, type ApiContext } from './support/db.js';
import {
  seedBranch,
  seedMedia,
  seedMemberActor,
  seedStaffActor,
  type Actor,
  type Branch,
} from './support/fixtures.js';

// Issue #164, Task 2: the member's photo slot is written by app.set_member_photo only, an app_api update of a media row may
// change nothing but its state (pending -> attached -> retired) and the columns that go with it, and set_member_photo
// retires the photo it replaces, whichever account of the member uploaded it.

const ctxOf = (b: Branch, actor: Actor): ApiContext => ({ orgId: b.orgId, branchId: b.branchId, actor });

/** Connections opened by a test, ended after it even when an assertion throws. */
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

async function setSlot(memberId: string, mediaId: string | null): Promise<void> {
  await owner`update app.member_records set photo_media_id = ${mediaId} where id = ${memberId}`;
}

async function slotOf(memberId: string): Promise<string | null> {
  const [r] = await owner`select photo_media_id from app.member_records where id = ${memberId}`;
  return (r?.['photo_media_id'] as string | null) ?? null;
}

async function stateOf(id: string): Promise<{ state: string; retired: boolean }> {
  const [r] = await owner`select state, retired_at is not null as retired from app.media_objects where id = ${id}`;
  return { state: r?.['state'] as string, retired: r?.['retired'] as boolean };
}

/** The backend running set_member_photo once it waits on a lock. */
async function blockedCaller(): Promise<number> {
  for (let i = 0; i < 100; i++) {
    const [r] = await owner`
      select pid from pg_stat_activity
      where wait_event_type = 'Lock' and query like '%app.set_member_photo(%' and pid <> pg_backend_pid()
      limit 1`;
    if (r) return r['pid'] as number;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('set_member_photo never blocked');
}

function setPhoto(b: Branch, actor: Actor, memberId: string, mediaId: string | null) {
  return asApi(ctxOf(b, actor), async (tx) => {
    const [r] = await tx`select app.set_member_photo(${memberId}::uuid, ${mediaId}::uuid) as v`;
    return Number(r?.['v']);
  });
}

describe('member_records.photo_media_id', () => {
  it('app_api cannot write the slot directly (FORBIDDEN), whoever the actor is', async () => {
    const b = await seedBranch();
    const m = await seedMemberActor(b);
    const manager = await seedStaffActor(b, 'manager', { write: true });
    const media = await seedMedia(b, 'member_photo', { uploadedBy: m.accountId });
    await expectRule(
      asApi(ctxOf(b, manager), (tx) => tx`update app.member_records set photo_media_id = ${media.id} where id = ${m.memberId}`),
      'FORBIDDEN',
    );
    expect(await slotOf(m.memberId)).toBeNull();
    await setSlot(m.memberId, media.id);
    await expectRule(
      asApi(ctxOf(b, manager), (tx) => tx`update app.member_records set photo_media_id = null where id = ${m.memberId}`),
      'FORBIDDEN',
    );
    expect(await slotOf(m.memberId)).toBe(media.id);
  });

  it('an update that does not change the slot passes, and so do the other columns', async () => {
    const b = await seedBranch();
    const m = await seedMemberActor(b);
    const manager = await seedStaffActor(b, 'manager', { write: true });
    const media = await seedMedia(b, 'member_photo', { uploadedBy: m.accountId });
    await setSlot(m.memberId, media.id);
    const rows = await asApi(
      ctxOf(b, manager),
      (tx) => tx`update app.member_records set photo_media_id = ${media.id}, active = active where id = ${m.memberId} returning id`,
    );
    expect(rows).toHaveLength(1);
  });

  it('set_member_photo still sets and clears it', async () => {
    const b = await seedBranch();
    const m = await seedMemberActor(b);
    const media = await seedMedia(b, 'member_photo', { uploadedBy: m.accountId });
    await setPhoto(b, m, m.memberId, media.id);
    expect(await slotOf(m.memberId)).toBe(media.id);
    await setPhoto(b, m, m.memberId, null);
    expect(await slotOf(m.memberId)).toBeNull();
  });
});

describe('set_member_photo retires what it replaces', () => {
  it('replacing a photo another account of the member uploaded retires the old row and its small version', async () => {
    const b = await seedBranch();
    const m = await seedMemberActor(b);
    const old = await seedMedia(b, 'member_photo', { small: {} }); // uploaded by an earlier account
    const fresh = await seedMedia(b, 'member_photo', { uploadedBy: m.accountId, small: {} });
    await setSlot(m.memberId, old.id);
    await setPhoto(b, m, m.memberId, fresh.id);
    expect(await slotOf(m.memberId)).toBe(fresh.id);
    expect(await stateOf(old.id)).toEqual({ state: 'retired', retired: true });
    expect(await stateOf(old.smallId!)).toEqual({ state: 'retired', retired: true });
    expect((await stateOf(fresh.id)).state).toBe('attached');
    expect((await stateOf(fresh.smallId!)).state).toBe('attached');
  });

  it('clearing the photo retires it and its small version', async () => {
    const b = await seedBranch();
    const m = await seedMemberActor(b);
    const own = await seedMedia(b, 'member_photo', { uploadedBy: m.accountId, small: {} });
    await setSlot(m.memberId, own.id);
    await setPhoto(b, m, m.memberId, null);
    expect(await slotOf(m.memberId)).toBeNull();
    expect(await stateOf(own.id)).toEqual({ state: 'retired', retired: true });
    expect(await stateOf(own.smallId!)).toEqual({ state: 'retired', retired: true });
  });

  it('setting the photo that is already there changes and retires nothing', async () => {
    const b = await seedBranch();
    const m = await seedMemberActor(b);
    const own = await seedMedia(b, 'member_photo', { uploadedBy: m.accountId });
    await setSlot(m.memberId, own.id);
    await setPhoto(b, m, m.memberId, own.id);
    expect(await slotOf(m.memberId)).toBe(own.id);
    expect((await stateOf(own.id)).state).toBe('attached');
  });

  it('only the replaced pair is retired: a row of another member stays attached', async () => {
    const b = await seedBranch();
    const m = await seedMemberActor(b);
    const other = await seedMemberActor(b);
    const theirs = await seedMedia(b, 'member_photo', { uploadedBy: other.accountId, small: {} });
    await setSlot(other.memberId, theirs.id);
    const mine = await seedMedia(b, 'member_photo', { uploadedBy: m.accountId });
    await setPhoto(b, m, m.memberId, mine.id);
    expect((await stateOf(theirs.id)).state).toBe('attached');
    expect((await stateOf(theirs.smallId!)).state).toBe('attached');
  });

  it('a slot that changed between the unlocked read and the lock raises 40001 and changes nothing', async () => {
    const b = await seedBranch();
    const m = await seedMemberActor(b);
    const x = await seedMedia(b, 'member_photo', { uploadedBy: m.accountId });
    const y = await seedMedia(b, 'member_photo', { uploadedBy: m.accountId });
    const z = await seedMedia(b, 'member_photo', { uploadedBy: m.accountId });
    await setSlot(m.memberId, x.id);
    // A holds the old row, so the call reads slot = x and then waits for it; meanwhile the slot moves to y.
    const a = await session();
    await a.c`select 1 from app.media_objects where id = ${x.id} for update`;
    const call = setPhoto(b, m, m.memberId, z.id);
    call.catch(() => {});
    const pid = await blockedCaller();
    await a.c`update app.member_records set photo_media_id = ${y.id} where id = ${m.memberId}`;
    await a.c`commit`;
    await expect(call).rejects.toMatchObject({ code: '40001' });
    expect(await slotOf(m.memberId)).toBe(y.id);
    expect((await stateOf(y.id)).state).toBe('attached');
    expect((await stateOf(z.id)).state).toBe('attached');
  });
});

describe('media row updates by app_api', () => {
  const staffUpdate = async (b: Branch, fn: (tx: postgres.TransactionSql) => Promise<unknown>) =>
    asApi(ctxOf(b, await seedStaffActor(b, 'manager', { write: true })), fn);

  it('cannot change a row\'s purpose, object_path, uploader, content type, sizes declared or link (FORBIDDEN)', async () => {
    const b = await seedBranch();
    const row = await seedMedia(b, 'staff_photo', { small: {} });
    const row2 = await seedMedia(b, 'staff_photo');
    const m = await seedMemberActor(b);
    const bad = [
      (tx: postgres.TransactionSql) => tx`update app.media_objects set purpose = 'branch_gallery' where id = ${row.id}`,
      (tx: postgres.TransactionSql) => tx`update app.media_objects set object_path = 'x' where id = ${row.id}`,
      (tx: postgres.TransactionSql) => tx`update app.media_objects set uploaded_by_account_id = ${m.accountId} where id = ${row.id}`,
      (tx: postgres.TransactionSql) => tx`update app.media_objects set content_type = 'application/pdf' where id = ${row.id}`,
      (tx: postgres.TransactionSql) => tx`update app.media_objects set declared_byte_size = 5 where id = ${row.id}`,
      (tx: postgres.TransactionSql) => tx`update app.media_objects set small_media_id = ${row2.id} where id = ${row.id}`,
      (tx: postgres.TransactionSql) => tx`update app.media_objects set created_at = now() where id = ${row.id}`,
    ];
    for (const fn of bad) await expectRule(staffUpdate(b, fn), 'FORBIDDEN');
  });

  it('cannot set removed_at (the worker alone removes): FORBIDDEN, not a check violation', async () => {
    const b = await seedBranch();
    const row = await seedMedia(b, 'staff_photo');
    await expectRule(staffUpdate(b, (tx) => tx`update app.media_objects set removed_at = now() where id = ${row.id}`), 'FORBIDDEN');
    await expectRule(
      staffUpdate(b, (tx) => tx`update app.media_objects set state = 'removed', removed_at = now() where id = ${row.id}`),
      'FORBIDDEN',
    );
  });

  it('cannot move a retired row back to attached, or a pending row straight to retired (FORBIDDEN)', async () => {
    const b = await seedBranch();
    const retired = await seedMedia(b, 'staff_photo', { state: 'retired' });
    const pending = await seedMedia(b, 'staff_photo', { state: 'pending' });
    await expectRule(
      staffUpdate(b, (tx) => tx`update app.media_objects set state = 'attached', retired_at = null where id = ${retired.id}`),
      'FORBIDDEN',
    );
    await expectRule(
      staffUpdate(b, (tx) => tx`update app.media_objects set state = 'retired', attached_at = now(), byte_size = 5, retired_at = now() where id = ${pending.id}`),
      'FORBIDDEN',
    );
    expect((await stateOf(retired.id)).state).toBe('retired');
    expect((await stateOf(pending.id)).state).toBe('pending');
  });

  it('pending to attached passes for a member\'s own upload, and pending to attached to retired for staff', async () => {
    const b = await seedBranch();
    const m = await seedMemberActor(b);
    const own = await seedMedia(b, 'member_photo', { uploadedBy: m.accountId, state: 'pending' });
    await asApi(
      ctxOf(b, m),
      (tx) => tx`update app.media_objects set state = 'attached', byte_size = 1000, attached_at = now() where id = ${own.id}`,
    );
    expect((await stateOf(own.id)).state).toBe('attached');

    const card = await seedMedia(b, 'staff_photo', { state: 'pending' });
    await staffUpdate(b, (tx) => tx`update app.media_objects set state = 'attached', byte_size = 1000, attached_at = now() where id = ${card.id}`);
    await staffUpdate(b, (tx) => tx`update app.media_objects set state = 'retired', retired_at = now() where id = ${card.id}`);
    expect(await stateOf(card.id)).toEqual({ state: 'retired', retired: true });
  });

  it('refuses a column that is not on the allowed list, even one added later (fail closed)', async () => {
    // The guard function is generic over the row, so it is attached to a temporary copy of the table with one more column.
    const c = connect();
    open.push(c);
    await c`begin`;
    await c`create temp table media_probe (like app.media_objects including defaults, extra text)`;
    await c`create trigger probe_guard before update on media_probe for each row execute function app.guard_media_update()`;
    const id = randomUUID();
    await c`
      insert into media_probe (id, organization_id, branch_id, purpose, content_type, declared_byte_size, byte_size, object_path,
                               state, uploaded_by_account_id, attached_at, small_media_id)
      values (${id}, ${randomUUID()}, ${randomUUID()}, 'staff_photo', 'image/png', 10, 10, 'p', 'attached', ${randomUUID()}, now(), null)`;
    await c`grant select, update on media_probe to app_api`;
    await c`set local role app_api`;
    await c`savepoint s`;
    await expectRule(c`update media_probe set extra = 'x' where id = ${id}`, 'FORBIDDEN');
    await c`rollback to savepoint s`;
    // the listed columns still pass
    await c`update media_probe set state = 'retired', retired_at = now() where id = ${id}`;
    await c`rollback`;
  });
});

// Issue #165: byte_size and attached_at change only in the move to attached, retired_at only in the move to retired, and a
// staff member's update does not reach a member's photo rows.
describe('media row rules (#165)', () => {
  const staffUpdate = async (b: Branch, fn: (tx: postgres.TransactionSql) => Promise<unknown>) =>
    asApi(ctxOf(b, await seedStaffActor(b, 'manager', { write: true })), fn);

  it('app_api cannot change byte_size, attached_at or retired_at without a state move', async () => {
    const b = await seedBranch();
    const row = await seedMedia(b, 'staff_photo');
    const bad = [
      (tx: postgres.TransactionSql) => tx`update app.media_objects set byte_size = 5 where id = ${row.id}`,
      (tx: postgres.TransactionSql) => tx`update app.media_objects set attached_at = now() where id = ${row.id}`,
      (tx: postgres.TransactionSql) => tx`update app.media_objects set retired_at = now() where id = ${row.id}`,
    ];
    for (const fn of bad) await expectRule(staffUpdate(b, fn), 'FORBIDDEN');
    expect(await stateOf(row.id)).toEqual({ state: 'attached', retired: false });
    const [r] = await owner`select byte_size from app.media_objects where id = ${row.id}`;
    expect(r?.['byte_size']).toBe(1000);
  });

  it('an attach cannot set retired_at, and a retire cannot change byte_size or attached_at', async () => {
    const b = await seedBranch();
    const pending = await seedMedia(b, 'staff_photo', { state: 'pending' });
    const attached = await seedMedia(b, 'staff_photo');
    await expectRule(
      staffUpdate(
        b,
        (tx) =>
          tx`update app.media_objects set state = 'attached', byte_size = 1000, attached_at = now(), retired_at = now() where id = ${pending.id}`,
      ),
      'FORBIDDEN',
    );
    await expectRule(
      staffUpdate(b, (tx) => tx`update app.media_objects set state = 'retired', retired_at = now(), byte_size = 5 where id = ${attached.id}`),
      'FORBIDDEN',
    );
    await expectRule(
      staffUpdate(b, (tx) => tx`update app.media_objects set state = 'retired', retired_at = now(), attached_at = now() where id = ${attached.id}`),
      'FORBIDDEN',
    );
    expect((await stateOf(pending.id)).state).toBe('pending');
    expect((await stateOf(attached.id)).state).toBe('attached');
  });

  it('a staff member\'s update does not reach a member\'s photo row', async () => {
    const b = await seedBranch();
    const m = await seedMemberActor(b);
    const attached = await seedMedia(b, 'member_photo', { uploadedBy: m.accountId, small: {} });
    const pending = await seedMedia(b, 'member_photo', { uploadedBy: m.accountId, state: 'pending', small: {} });
    const retire = (id: string) => (tx: postgres.TransactionSql) =>
      tx`update app.media_objects set state = 'retired', retired_at = now() where id = ${id} returning id`;
    const attach = (id: string) => (tx: postgres.TransactionSql) =>
      tx`update app.media_objects set state = 'attached', byte_size = 1000, attached_at = now() where id = ${id} returning id`;
    expect(await staffUpdate(b, retire(attached.id))).toHaveLength(0);
    expect(await staffUpdate(b, retire(attached.smallId!))).toHaveLength(0);
    expect(await staffUpdate(b, attach(pending.id))).toHaveLength(0);
    expect(await staffUpdate(b, attach(pending.smallId!))).toHaveLength(0);
    expect(await stateOf(attached.id)).toEqual({ state: 'attached', retired: false });
    expect(await stateOf(attached.smallId!)).toEqual({ state: 'attached', retired: false });
    expect((await stateOf(pending.id)).state).toBe('pending');
    expect((await stateOf(pending.smallId!)).state).toBe('pending');
  });

  it('a member cannot retire their own photo row: only app.set_member_photo retires it', async () => {
    const b = await seedBranch();
    const m = await seedMemberActor(b);
    const photo = await seedMedia(b, 'member_photo', { uploadedBy: m.accountId, small: {} });
    await setSlot(m.memberId, photo.id);
    for (const id of [photo.id, photo.smallId!]) {
      await expectSqlState(
        asApi(ctxOf(b, m), (tx) => tx`update app.media_objects set state = 'retired', retired_at = now() where id = ${id}`),
        '42501',
      );
    }
    expect(await stateOf(photo.id)).toEqual({ state: 'attached', retired: false });
    expect(await stateOf(photo.smallId!)).toEqual({ state: 'attached', retired: false });
    expect(await slotOf(m.memberId)).toBe(photo.id);
  });

  it('the member still attaches their own photo row, and staff still attach and retire rows of the other purposes', async () => {
    const b = await seedBranch();
    const m = await seedMemberActor(b);
    const own = await seedMedia(b, 'member_photo', { uploadedBy: m.accountId, state: 'pending', small: {} });
    for (const id of [own.id, own.smallId!]) {
      const rows = await asApi(
        ctxOf(b, m),
        (tx) => tx`update app.media_objects set state = 'attached', byte_size = 1000, attached_at = now() where id = ${id} returning id`,
      );
      expect(rows).toHaveLength(1);
    }
    expect((await stateOf(own.id)).state).toBe('attached');
    expect((await stateOf(own.smallId!)).state).toBe('attached');

    for (const purpose of ['staff_photo', 'staff_background', 'certificate_preview', 'branch_background', 'branch_gallery'] as const) {
      const row = await seedMedia(b, purpose, { state: 'pending' });
      const up = await staffUpdate(
        b,
        (tx) => tx`update app.media_objects set state = 'attached', byte_size = 1000, attached_at = now() where id = ${row.id} returning id`,
      );
      expect(up).toHaveLength(1);
      const down = await staffUpdate(
        b,
        (tx) => tx`update app.media_objects set state = 'retired', retired_at = now() where id = ${row.id} returning id`,
      );
      expect(down).toHaveLength(1);
      expect(await stateOf(row.id)).toEqual({ state: 'retired', retired: true });
    }
  });
});
