import { randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import { asApi, asApiRaw, expectRule, expectSqlState, owner, withWorker } from './support/db.js';
import {
  randomPhone,
  seedBranch,
  seedBranchIn,
  seedBranchProfile,
  seedMedia,
  seedMemberActor,
  seedSpecialHours,
  seedStaffActor,
  type Actor,
  type Branch,
  type MediaPurposeName,
} from './support/fixtures.js';

// Plan 16, Task 2: private media bucket and rows, staff cards, certificates, branch information, the public
// definer reads and the worker cleanup candidates. Everything runs as app_api through asApi unless noted.

const ctxOf = (b: Branch, actor: Actor) => ({ orgId: b.orgId, branchId: b.branchId, actor });
type Role = 'trainer' | 'consultant' | 'receptionist' | 'manager';
const staffOf = (b: Branch, role: Role) => seedStaffActor(b, role, { write: true });
type Tx = postgres.TransactionSql;

async function world() {
  const b = await seedBranch();
  const trainer = await staffOf(b, 'trainer');
  const other = await staffOf(b, 'trainer');
  const consultant = await staffOf(b, 'consultant');
  const manager = await staffOf(b, 'manager');
  return { b, trainer, other, consultant, manager };
}

/** A card row for a staff member, inserted as the owner. */
async function seedCard(b: Branch, staffId: string, bio = 'bio'): Promise<string> {
  const id = randomUUID();
  await owner`
    insert into app.staff_cards (id, organization_id, branch_id, staff_id, bio)
    values (${id}, ${b.orgId}, ${b.branchId}, ${staffId}, ${bio})`;
  return id;
}

async function seedCertificate(b: Branch, cardId: string, position: number, title = 'cert'): Promise<string> {
  const file = await seedMedia(b, 'certificate_file');
  const preview = await seedMedia(b, 'certificate_preview');
  const id = randomUUID();
  await owner`
    insert into app.staff_certificates
      (id, organization_id, branch_id, card_id, title, file_media_id, preview_media_id, position)
    values (${id}, ${b.orgId}, ${b.branchId}, ${cardId}, ${title}, ${file.id}, ${preview.id}, ${position})`;
  return id;
}

const insertMedia = (tx: Tx, b: Branch, purpose: MediaPurposeName, accountId: string, id = randomUUID()) =>
  tx`
    insert into app.media_objects
      (id, organization_id, branch_id, purpose, content_type, declared_byte_size, object_path, uploaded_by_account_id)
    values (${id}, ${b.orgId}, ${b.branchId}, ${purpose}, 'image/png', 1000,
            ${`${b.orgId}/${b.branchId}/${purpose}/${id}`}, ${accountId})`;

describe('media bucket and media_objects', () => {
  it('the media bucket exists, is private and has the caps', async () => {
    const [row] = await owner`
      select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'media'`;
    expect(row?.['public']).toBe(false);
    expect(Number(row?.['file_size_limit'])).toBe(10_485_760);
    expect([...(row?.['allowed_mime_types'] as string[])].sort()).toEqual(
      ['application/pdf', 'image/jpeg', 'image/png'].sort(),
    );
  });

  it('anon and authenticated read no storage.objects row (Review Focus 1)', async () => {
    const name = `${randomUUID()}/${randomUUID()}/staff_photo/${randomUUID()}`;
    await owner`insert into storage.objects (bucket_id, name) values ('media', ${name})`;
    try {
      for (const role of ['anon', 'authenticated']) {
        const count = await owner.begin(async (tx) => {
          await tx.unsafe(`set local role ${role}`);
          const [r] = await tx`select count(*)::int as c from storage.objects where bucket_id = 'media'`;
          return r?.['c'];
        });
        expect(count, role).toBe(0);
      }
    } finally {
      // Storage refuses direct deletes unless the session says it is a deliberate cleanup
      await owner.begin(async (tx) => {
        await tx`select set_config('storage.allow_delete_query', 'true', true)`;
        await tx`delete from storage.objects where bucket_id = 'media' and name = ${name}`;
      });
    }
  });

  it('a trainer inserts a pending upload for their own account and not for another account', async () => {
    const w = await world();
    await asApi(ctxOf(w.b, w.trainer), (tx) => insertMedia(tx, w.b, 'staff_photo', w.trainer.accountId));
    await expectSqlState(
      asApi(ctxOf(w.b, w.trainer), (tx) => insertMedia(tx, w.b, 'staff_photo', w.other.accountId)),
      '42501',
    );
  });

  it('rejects a bad object path, a bad purpose, a bad type and a bad size', async () => {
    const w = await world();
    const acc = w.trainer.accountId;
    const raw = (purpose: string, contentType: string, size: number, path?: string) =>
      asApi(ctxOf(w.b, w.trainer), (tx) => {
        const id = randomUUID();
        const objectPath = path ?? `${w.b.orgId}/${w.b.branchId}/${purpose}/${id}`;
        return tx`
          insert into app.media_objects
            (id, organization_id, branch_id, purpose, content_type, declared_byte_size, object_path,
             uploaded_by_account_id)
          values (${id}, ${w.b.orgId}, ${w.b.branchId}, ${purpose}, ${contentType}, ${size}, ${objectPath}, ${acc})`;
      });
    await expectSqlState(raw('staff_photo', 'image/png', 1000, randomUUID()), '23514');
    await expectSqlState(raw('avatar', 'image/png', 1000), '23514');
    await expectSqlState(raw('staff_photo', 'image/gif', 1000), '23514');
    await expectSqlState(raw('staff_photo', 'image/png', 10_485_761), '23514');
    await expectSqlState(raw('staff_photo', 'image/png', 0), '23514');
    await raw('staff_photo', 'image/png', 10_485_760);
  });

  it('a member cannot insert media; staff cannot delete it; object_path, purpose, type and uploader never change', async () => {
    const w = await world();
    const member = await seedMemberActor(w.b);
    await expectSqlState(
      asApi(ctxOf(w.b, member), (tx) => insertMedia(tx, w.b, 'staff_photo', member.accountId)),
      '42501',
    );
    const m = await seedMedia(w.b, 'staff_photo', { state: 'pending', uploadedBy: w.trainer.accountId });
    await expectSqlState(
      asApi(ctxOf(w.b, w.trainer), (tx) => tx`delete from app.media_objects where id = ${m.id}`),
      '42501',
    );
    for (const set of [
      `object_path = object_path || 'x'`,
      `purpose = 'staff_background'`,
      `content_type = 'image/jpeg'`,
      `uploaded_by_account_id = '${w.other.accountId}'`,
    ]) {
      await expectRule(
        asApi(ctxOf(w.b, w.trainer), (tx) => tx.unsafe(`update app.media_objects set ${set} where id = '${m.id}'`)),
        'FORBIDDEN',
      );
    }
  });

  it('attaching sets the byte size and attached_at together; the states only move forward', async () => {
    const w = await world();
    const m = await seedMedia(w.b, 'staff_photo', { state: 'pending', uploadedBy: w.trainer.accountId });
    await expectSqlState(
      asApi(
        ctxOf(w.b, w.trainer),
        (tx) => tx`update app.media_objects set state = 'attached' where id = ${m.id}`,
      ),
      '23514',
    );
    await asApi(ctxOf(w.b, w.trainer), async (tx) => {
      await tx`update app.media_objects set state = 'attached', byte_size = 900, attached_at = now() where id = ${m.id}`;
      await tx`update app.media_objects set state = 'retired', retired_at = now() where id = ${m.id}`;
    });
    await expectRule(
      asApi(
        ctxOf(w.b, w.trainer),
        (tx) => tx`update app.media_objects set state = 'attached', retired_at = null where id = ${m.id}`,
      ),
      'FORBIDDEN',
    );
  });

  it('staff of the branch read all media; a member reads attached rows only; another branch reads none', async () => {
    const w = await world();
    const member = await seedMemberActor(w.b);
    const attached = await seedMedia(w.b, 'staff_photo');
    const pending = await seedMedia(w.b, 'staff_photo', { state: 'pending' });
    const ids = (rows: readonly Record<string, unknown>[]) => rows.map((r) => r['id'] as string);
    const staffRows = await asApi(ctxOf(w.b, w.consultant), (tx) => tx`select id from app.media_objects`);
    expect(ids(staffRows)).toEqual(expect.arrayContaining([attached.id, pending.id]));
    const memberRows = await asApi(ctxOf(w.b, member), (tx) => tx`select id from app.media_objects`);
    expect(ids(memberRows)).toContain(attached.id);
    expect(ids(memberRows)).not.toContain(pending.id);
    const b2 = await seedBranch();
    const manager2 = await staffOf(b2, 'manager');
    expect(await asApi(ctxOf(b2, manager2), (tx) => tx`select id from app.media_objects`)).toHaveLength(0);
    const member2 = await seedMemberActor(b2);
    expect(await asApi(ctxOf(b2, member2), (tx) => tx`select id from app.media_objects`)).toHaveLength(0);
  });

  it('with no actor settings app_api reads no media or card rows', async () => {
    const w = await world();
    await seedMedia(w.b, 'staff_photo');
    await seedCard(w.b, w.trainer.staffId as string);
    await seedBranchProfile(w.b);
    const counts = await asApiRaw(async (tx) => {
      const [m] = await tx`select count(*)::int as c from app.media_objects`;
      const [c] = await tx`select count(*)::int as c from app.staff_cards`;
      const [p] = await tx`select count(*)::int as c from app.branch_profiles`;
      return [m?.['c'], c?.['c'], p?.['c']];
    });
    expect(counts).toEqual([0, 0, 0]);
  });
});

describe('attach guard', () => {
  it('refuses a pending row, a wrong purpose, another branch and a row already in use (MEDIA_INVALID)', async () => {
    const w = await world();
    const staffId = w.trainer.staffId as string;
    const cardId = await seedCard(w.b, staffId);
    const set = (mediaId: string) =>
      asApi(
        ctxOf(w.b, w.trainer),
        (tx) => tx`update app.staff_cards set photo_media_id = ${mediaId} where id = ${cardId}`,
      );
    const pending = await seedMedia(w.b, 'staff_photo', { state: 'pending' });
    await expectRule(set(pending.id), 'MEDIA_INVALID');
    const wrongPurpose = await seedMedia(w.b, 'staff_background');
    await expectRule(set(wrongPurpose.id), 'MEDIA_INVALID');
    const b2 = await seedBranchIn(w.b.orgId);
    const foreign = await seedMedia(b2, 'staff_photo');
    await expectRule(set(foreign.id), 'MEDIA_INVALID');
    await expectRule(set(randomUUID()), 'MEDIA_INVALID');
    const retired = await seedMedia(w.b, 'staff_photo', { state: 'retired' });
    await expectRule(set(retired.id), 'MEDIA_INVALID');

    const good = await seedMedia(w.b, 'staff_photo');
    await set(good.id);
    // the same row in a second card's photo slot (live reference elsewhere)
    const card2 = await seedCard(w.b, w.other.staffId as string);
    await expectRule(
      asApi(
        ctxOf(w.b, w.other),
        (tx) => tx`update app.staff_cards set photo_media_id = ${good.id} where id = ${card2}`,
      ),
      'MEDIA_INVALID',
    );
  });

  it('the composite foreign keys carry the purpose, so the slot cannot hold a wrong purpose', async () => {
    const rows = await owner`
      select conrelid::regclass::text as t, pg_get_constraintdef(oid) as d
      from pg_constraint
      where contype = 'f' and confrelid = 'app.media_objects'::regclass`;
    const defs = rows.map((r) => `${r['t']} ${r['d']}`).join('\n');
    expect(defs).toMatch(/staff_cards[\s\S]*photo_media_id, photo_purpose/);
    expect(defs).toMatch(/staff_cards[\s\S]*background_media_id, background_purpose/);
    expect(defs).toMatch(/staff_certificates[\s\S]*file_media_id, file_purpose/);
    expect(defs).toMatch(/staff_certificates[\s\S]*preview_media_id, preview_purpose/);
    expect(defs).toMatch(/branch_profiles[\s\S]*background_media_id, background_purpose/);
  });

  it('guards the branch gallery array: purpose, state, branch, duplicates, limit and reuse', async () => {
    const b = await seedBranch();
    const manager = await staffOf(b, 'manager');
    const profile = await seedBranchProfile(b);
    const set = (ids: string[]) =>
      asApi(
        ctxOf(b, manager),
        (tx) => tx`update app.branch_profiles set gallery_media_ids = ${ids}::uuid[] where id = ${profile}`,
      );
    const g1 = await seedMedia(b, 'branch_gallery');
    const g2 = await seedMedia(b, 'branch_gallery');
    await set([g1.id, g2.id]);
    await set([g2.id, g1.id]);
    await expectRule(set([g2.id, (await seedMedia(b, 'staff_photo')).id]), 'MEDIA_INVALID');
    await expectRule(set([g2.id, (await seedMedia(b, 'branch_gallery', { state: 'pending' })).id]), 'MEDIA_INVALID');
    await expectRule(set([g2.id, randomUUID()]), 'MEDIA_INVALID');
    await expectSqlState(set([g1.id, g1.id]), '23514');
    const nine = await Promise.all(Array.from({ length: 9 }, () => seedMedia(b, 'branch_gallery')));
    await expectSqlState(set(nine.map((m) => m.id)), '23514');
    const eight = nine.slice(0, 8);
    await set(eight.map((m) => m.id));
    // a file listed in one branch's gallery cannot be listed by another branch's profile
    const b2 = await seedBranchIn(b.orgId);
    const manager2 = await staffOf(b2, 'manager');
    const profile2 = await seedBranchProfile(b2);
    await expectRule(
      asApi(
        ctxOf(b2, manager2),
        (tx) => tx`update app.branch_profiles set gallery_media_ids = ${[eight[0]?.id as string]}::uuid[] where id = ${profile2}`,
      ),
      'MEDIA_INVALID',
    );
  });

  it('a certificate slot needs attached rows of its own purposes', async () => {
    const w = await world();
    const cardId = await seedCard(w.b, w.trainer.staffId as string);
    const file = await seedMedia(w.b, 'certificate_file');
    const preview = await seedMedia(w.b, 'certificate_preview');
    const pendingPreview = await seedMedia(w.b, 'certificate_preview', { state: 'pending' });
    const add = (fileId: string, previewId: string, position = 1) =>
      asApi(
        ctxOf(w.b, w.trainer),
        (tx) => tx`
          insert into app.staff_certificates
            (organization_id, branch_id, card_id, title, file_media_id, preview_media_id, position)
          values (${w.b.orgId}, ${w.b.branchId}, ${cardId}, 'Cert', ${fileId}, ${previewId}, ${position})`,
      );
    await expectRule(add(file.id, pendingPreview.id), 'MEDIA_INVALID');
    await expectRule(add(preview.id, preview.id), 'MEDIA_INVALID');
    await add(file.id, preview.id);
  });
});

describe('small versions (D429)', () => {
  const run = async (q: PromiseLike<unknown>): Promise<void> => {
    await q;
  };
  const link = (mainId: string, smallId: string) =>
    run(owner`update app.media_objects set small_media_id = ${smallId} where id = ${mainId}`);
  const smallOf = async (id: string) => {
    const [row] = await owner`select small_media_id, small_purpose from app.media_objects where id = ${id}`;
    return row as { small_media_id: string | null; small_purpose: string | null };
  };
  // refused either by a foreign key (23503) or by the slot trigger (MEDIA_INVALID)
  const expectSlotRefusal = async (p: Promise<unknown>) => {
    await expect(p).rejects.toSatisfy(
      (e: { code?: string; message?: string }) => e.code === '23503' || e.message === 'MEDIA_INVALID',
    );
  };

  it('a main row may point at a pending small row of its purpose and branch', async () => {
    const b = await seedBranch();
    for (const purpose of ['staff_photo', 'staff_background', 'branch_background', 'branch_gallery'] as const) {
      const m = await seedMedia(b, purpose, { small: { state: 'pending' } });
      expect(m.smallId).toBeDefined();
      expect(await smallOf(m.id)).toEqual({ small_media_id: m.smallId, small_purpose: `${purpose}_small` });
      const [small] = await owner`select purpose, state from app.media_objects where id = ${m.smallId as string}`;
      expect(small).toMatchObject({ purpose: `${purpose}_small`, state: 'pending' });
    }
    const plain = await seedMedia(b, 'staff_photo');
    expect(await smallOf(plain.id)).toEqual({ small_media_id: null, small_purpose: 'staff_photo_small' });
  });

  it('a small of another purpose, of another branch, for a certificate, or the row itself is refused', async () => {
    const b = await seedBranch();
    const main = await seedMedia(b, 'staff_photo');
    // another purpose
    const wrongPurpose = await seedMedia(b, 'staff_background_small', { contentType: 'image/jpeg' });
    await expectSqlState(link(main.id, wrongPurpose.id), '23503', 'media_objects_small_fk');
    // another branch of the same organization, and another organization
    const b2 = await seedBranchIn(b.orgId);
    const otherBranch = await seedMedia(b2, 'staff_photo_small', { contentType: 'image/jpeg' });
    await expectSqlState(link(main.id, otherBranch.id), '23503', 'media_objects_small_fk');
    const b3 = await seedBranch();
    const otherOrg = await seedMedia(b3, 'staff_photo_small', { contentType: 'image/jpeg' });
    await expectSqlState(link(main.id, otherOrg.id), '23503', 'media_objects_small_fk');
    // a main row of a purpose that is not a picture: certificates have no small version
    const goodSmall = await seedMedia(b, 'staff_photo_small', { contentType: 'image/jpeg' });
    const cert = await seedMedia(b, 'certificate_file');
    await expectSqlState(link(cert.id, goodSmall.id), '23503', 'media_objects_small_fk');
    const preview = await seedMedia(b, 'certificate_preview');
    await expectSqlState(link(preview.id, goodSmall.id), '23503', 'media_objects_small_fk');
    // a small row cannot have a small of its own
    const smallToo = await seedMedia(b, 'staff_photo_small', { contentType: 'image/jpeg' });
    await expectSqlState(link(goodSmall.id, smallToo.id), '23503', 'media_objects_small_fk');
    // the row itself
    await expectSqlState(link(main.id, main.id), '23514');
    // none of the refusals left a link behind
    expect((await smallOf(main.id)).small_media_id).toBeNull();
    expect((await smallOf(cert.id)).small_media_id).toBeNull();
    // and a good link still works
    await link(main.id, goodSmall.id);
    expect((await smallOf(main.id)).small_media_id).toBe(goodSmall.id);
  });

  it('two main rows cannot share a small', async () => {
    const b = await seedBranch();
    const first = await seedMedia(b, 'staff_photo', { small: { state: 'pending' } });
    const second = await seedMedia(b, 'staff_photo');
    await expectSqlState(link(second.id, first.smallId as string), '23505');
    expect((await smallOf(second.id)).small_media_id).toBeNull();
  });

  it('app_api cannot change small_media_id', async () => {
    const w = await world();
    const m = await seedMedia(w.b, 'staff_photo', { state: 'pending', uploadedBy: w.trainer.accountId });
    const s = await seedMedia(w.b, 'staff_photo_small', {
      state: 'pending',
      uploadedBy: w.trainer.accountId,
      contentType: 'image/jpeg',
    });
    await expectRule(
      asApi(
        ctxOf(w.b, w.trainer),
        (tx) => tx`update app.media_objects set small_media_id = ${s.id} where id = ${m.id}`,
      ),
      'FORBIDDEN',
    );
    const linked = await seedMedia(w.b, 'staff_photo', {
      state: 'pending',
      uploadedBy: w.trainer.accountId,
      small: { state: 'pending' },
    });
    await expectRule(
      asApi(
        ctxOf(w.b, w.trainer),
        (tx) => tx`update app.media_objects set small_media_id = null where id = ${linked.id}`,
      ),
      'FORBIDDEN',
    );
    expect((await smallOf(m.id)).small_media_id).toBeNull();
    expect((await smallOf(linked.id)).small_media_id).toBe(linked.smallId);
    // other columns of a linked row still update as before (attaching it)
    await asApi(
      ctxOf(w.b, w.trainer),
      (tx) =>
        tx`update app.media_objects set state = 'attached', attached_at = now(), byte_size = 500 where id = ${linked.id}`,
    );
  });

  it('a small row cannot sit in a card slot or in the gallery', async () => {
    const w = await world();
    const cardId = await seedCard(w.b, w.trainer.staffId as string);
    const photoSmall = await seedMedia(w.b, 'staff_photo_small', { contentType: 'image/jpeg' });
    const backgroundSmall = await seedMedia(w.b, 'staff_background_small', { contentType: 'image/jpeg' });
    await expectSlotRefusal(
      asApi(
        ctxOf(w.b, w.trainer),
        (tx) => tx`update app.staff_cards set photo_media_id = ${photoSmall.id} where id = ${cardId}`,
      ),
    );
    await expectSlotRefusal(
      asApi(
        ctxOf(w.b, w.trainer),
        (tx) => tx`update app.staff_cards set background_media_id = ${backgroundSmall.id} where id = ${cardId}`,
      ),
    );
    const profile = await seedBranchProfile(w.b);
    const bgSmall = await seedMedia(w.b, 'branch_background_small', { contentType: 'image/jpeg' });
    const gallerySmall = await seedMedia(w.b, 'branch_gallery_small', { contentType: 'image/jpeg' });
    await expectSlotRefusal(
      asApi(
        ctxOf(w.b, w.manager),
        (tx) => tx`update app.branch_profiles set background_media_id = ${bgSmall.id} where id = ${profile}`,
      ),
    );
    await expectSlotRefusal(
      asApi(
        ctxOf(w.b, w.manager),
        (tx) =>
          tx`update app.branch_profiles set gallery_media_ids = ${[gallerySmall.id]}::uuid[] where id = ${profile}`,
      ),
    );
    const [card] = await owner`select photo_media_id, background_media_id from app.staff_cards where id = ${cardId}`;
    expect(card).toMatchObject({ photo_media_id: null, background_media_id: null });
  });

  it('public_branch_info returns small paths, null when none or not attached', async () => {
    const a = await seedBranch();
    const profileA = await seedBranchProfile(a);
    const bg = await seedMedia(a, 'branch_background', { contentType: 'image/jpeg', small: { state: 'attached' } });
    const g1 = await seedMedia(a, 'branch_gallery', { small: { state: 'attached' } });
    const g2 = await seedMedia(a, 'branch_gallery');
    const g3 = await seedMedia(a, 'branch_gallery', { small: { state: 'pending' } });
    await owner`
      update app.branch_profiles set background_media_id = ${bg.id},
        gallery_media_ids = ${[g1.id, g2.id, g3.id]}::uuid[]
      where id = ${profileA}`;
    const [rowA] = await asApiRaw((tx) => tx`select * from app.public_branch_info(${a.branchId})`);
    const ra = rowA as Record<string, unknown>;
    expect(ra['background_small_object_path']).toBe(bg.smallObjectPath);
    expect(ra['gallery']).toEqual([
      { id: g1.id, object_path: g1.objectPath, content_type: 'image/png', byte_size: 1000, small_object_path: g1.smallObjectPath },
      { id: g2.id, object_path: g2.objectPath, content_type: 'image/png', byte_size: 1000, small_object_path: null },
      { id: g3.id, object_path: g3.objectPath, content_type: 'image/png', byte_size: 1000, small_object_path: null },
    ]);
    // a background whose small is not attached, and a branch without a background
    const b = await seedBranch();
    const profileB = await seedBranchProfile(b);
    const bgB = await seedMedia(b, 'branch_background', { small: { state: 'pending' } });
    await owner`update app.branch_profiles set background_media_id = ${bgB.id} where id = ${profileB}`;
    const [rowB] = await asApiRaw((tx) => tx`select * from app.public_branch_info(${b.branchId})`);
    expect(rowB).toMatchObject({ background_media_id: bgB.id, background_small_object_path: null });
    const c = await seedBranch();
    await seedBranchProfile(c);
    const [rowC] = await asApiRaw((tx) => tx`select * from app.public_branch_info(${c.branchId})`);
    expect(rowC).toMatchObject({ background_media_id: null, background_small_object_path: null });
  });
});

describe('staff cards', () => {
  it('the owner saves their card; another trainer cannot; a manager can', async () => {
    const w = await world();
    const staffId = w.trainer.staffId as string;
    const insert = (actor: Actor) =>
      asApi(
        ctxOf(w.b, actor),
        (tx) => tx`
          insert into app.staff_cards (organization_id, branch_id, staff_id, bio)
          values (${w.b.orgId}, ${w.b.branchId}, ${staffId}, 'Hello')`,
      );
    await expectSqlState(insert(w.other), '42501');
    await insert(w.trainer);
    await asApi(
      ctxOf(w.b, w.trainer),
      (tx) => tx`update app.staff_cards set bio = 'Updated' where staff_id = ${staffId}`,
    );
    // another trainer's update matches no row under RLS
    const n = await asApi(
      ctxOf(w.b, w.other),
      (tx) => tx`update app.staff_cards set bio = 'Hijack' where staff_id = ${staffId} returning id`,
    );
    expect(n).toHaveLength(0);
    const [bio] = await asApi(
      ctxOf(w.b, w.manager),
      (tx) => tx`update app.staff_cards set bio = 'By manager' where staff_id = ${staffId} returning bio, version`,
    );
    expect(bio?.['bio']).toBe('By manager');
    expect(Number(bio?.['version'])).toBe(3);
  });

  it('one card per staff member and branch; bio and links are checked', async () => {
    const w = await world();
    const staffId = w.trainer.staffId as string;
    const cardId = await seedCard(w.b, staffId);
    await expectSqlState(seedCard(w.b, staffId), '23505');
    const upd = (set: string) =>
      asApi(ctxOf(w.b, w.trainer), (tx) => tx.unsafe(`update app.staff_cards set ${set} where id = '${cardId}'`));
    await expectSqlState(upd(`bio = '   '`), '23514');
    await expectSqlState(upd(`bio = '${'x'.repeat(1001)}'`), '23514');
    await upd(`bio = '${'x'.repeat(1000)}'`);
    await expectSqlState(upd(`social_links = '{"a":1}'::jsonb`), '23514');
    await expectSqlState(upd(`social_links = '[1,2,3,4,5,6,7,8,9]'::jsonb`), '23514');
    await upd(`social_links = '[{"platform":"instagram","url":"https://instagram.com/x"}]'::jsonb`);
  });

  it('phone_visible turns on only by the owner; a manager can turn it off (FORBIDDEN otherwise)', async () => {
    const w = await world();
    const staffId = w.trainer.staffId as string;
    const cardId = await seedCard(w.b, staffId);
    const set = (actor: Actor, v: boolean) =>
      asApi(ctxOf(w.b, actor), (tx) => tx`update app.staff_cards set phone_visible = ${v} where id = ${cardId}`);
    await expectRule(set(w.manager, true), 'FORBIDDEN');
    await set(w.trainer, true);
    await set(w.manager, false);
    await expectRule(set(w.manager, true), 'FORBIDDEN');
    // a manager creating the card with the flag already on is refused too
    const staff2 = w.other.staffId as string;
    await expectRule(
      asApi(
        ctxOf(w.b, w.manager),
        (tx) => tx`
          insert into app.staff_cards (organization_id, branch_id, staff_id, phone_visible)
          values (${w.b.orgId}, ${w.b.branchId}, ${staff2}, true)`,
      ),
      'FORBIDDEN',
    );
  });

  it('the owner cannot hide; a manager hides and unhides; hidden pairs are both or neither', async () => {
    const w = await world();
    const staffId = w.trainer.staffId as string;
    const cardId = await seedCard(w.b, staffId);
    const managerStaff = w.manager.staffId as string;
    await expectRule(
      asApi(
        ctxOf(w.b, w.trainer),
        (tx) => tx`
          update app.staff_cards set hidden_at = now(), hidden_by_staff_id = ${staffId} where id = ${cardId}`,
      ),
      'FORBIDDEN',
    );
    await expectSqlState(
      asApi(ctxOf(w.b, w.manager), (tx) => tx`update app.staff_cards set hidden_at = now() where id = ${cardId}`),
      '23514',
    );
    await asApi(ctxOf(w.b, w.manager), async (tx) => {
      await tx`
        update app.staff_cards set hidden_at = now(), hidden_by_staff_id = ${managerStaff},
          photo_hidden_at = now(), photo_hidden_by_staff_id = ${managerStaff} where id = ${cardId}`;
      await tx`
        update app.staff_cards set hidden_at = null, hidden_by_staff_id = null where id = ${cardId}`;
    });
  });

  it('the owner replaces a hidden photo, which clears its hidden flag; a manager flag still holds otherwise', async () => {
    const w = await world();
    const staffId = w.trainer.staffId as string;
    const cardId = await seedCard(w.b, staffId);
    const managerStaff = w.manager.staffId as string;
    const first = await seedMedia(w.b, 'staff_photo');
    await asApi(ctxOf(w.b, w.manager), async (tx) => {
      await tx`update app.staff_cards set photo_media_id = ${first.id} where id = ${cardId}`;
      await tx`
        update app.staff_cards set photo_hidden_at = now(), photo_hidden_by_staff_id = ${managerStaff}
        where id = ${cardId}`;
    });
    // clearing the flag without a new photo is the manager's alone
    await expectRule(
      asApi(
        ctxOf(w.b, w.trainer),
        (tx) => tx`
          update app.staff_cards set photo_hidden_at = null, photo_hidden_by_staff_id = null where id = ${cardId}`,
      ),
      'FORBIDDEN',
    );
    const second = await seedMedia(w.b, 'staff_photo');
    await asApi(
      ctxOf(w.b, w.trainer),
      (tx) => tx`
        update app.staff_cards set photo_media_id = ${second.id}, photo_hidden_at = null,
          photo_hidden_by_staff_id = null where id = ${cardId}`,
    );
    const [row] = await owner`select photo_media_id, photo_hidden_at from app.staff_cards where id = ${cardId}`;
    expect(row?.['photo_media_id']).toBe(second.id);
    expect(row?.['photo_hidden_at']).toBeNull();
  });

  it('organization, branch and staff of a card never change', async () => {
    const w = await world();
    const cardId = await seedCard(w.b, w.trainer.staffId as string);
    await expectRule(
      asApi(
        ctxOf(w.b, w.manager),
        (tx) => tx`update app.staff_cards set staff_id = ${w.other.staffId as string} where id = ${cardId}`,
      ),
      'FORBIDDEN',
    );
  });

  it('a member of the branch reads cards, certificates and attached media; another branch reads none', async () => {
    const w = await world();
    const member = await seedMemberActor(w.b);
    await owner`update app.member_records set active = false where id = ${member.memberId}`;
    const cardId = await seedCard(w.b, w.trainer.staffId as string);
    const certId = await seedCertificate(w.b, cardId, 1);
    const photo = await seedMedia(w.b, 'staff_photo');
    await owner`update app.staff_cards set photo_media_id = ${photo.id} where id = ${cardId}`;
    const read = (b: Branch, actor: Actor) =>
      asApi(ctxOf(b, actor), async (tx) => ({
        cards: await tx`select id from app.staff_cards`,
        certs: await tx`select id from app.staff_certificates`,
        media: await tx`select id from app.media_objects`,
      }));
    const mine = await read(w.b, member);
    expect(mine.cards.map((r) => r['id'])).toEqual([cardId]);
    expect(mine.certs.map((r) => r['id'])).toEqual([certId]);
    expect(mine.media.map((r) => r['id'])).toContain(photo.id);
    const b2 = await seedBranch();
    const member2 = await seedMemberActor(b2);
    const theirs = await read(b2, member2);
    expect([theirs.cards.length, theirs.certs.length, theirs.media.length]).toEqual([0, 0, 0]);
    // a member never writes
    await expect(
      asApi(ctxOf(w.b, member), (tx) => tx`update app.staff_cards set bio = 'x' where id = ${cardId} returning id`),
    ).resolves.toHaveLength(0);
  });
});

describe('certificates', () => {
  it('the 13th live certificate fails CERTIFICATE_LIMIT; removing one then adding one commits', async () => {
    const w = await world();
    const cardId = await seedCard(w.b, w.trainer.staffId as string);
    const ids: string[] = [];
    for (let p = 1; p <= 12; p++) ids.push(await seedCertificate(w.b, cardId, p));
    const file = await seedMedia(w.b, 'certificate_file');
    const preview = await seedMedia(w.b, 'certificate_preview');
    const add = (position: number, fileId = file.id, previewId = preview.id) =>
      asApi(
        ctxOf(w.b, w.trainer),
        (tx) => tx`
          insert into app.staff_certificates
            (organization_id, branch_id, card_id, title, file_media_id, preview_media_id, position)
          values (${w.b.orgId}, ${w.b.branchId}, ${cardId}, 'Extra', ${fileId}, ${previewId}, ${position})`,
      );
    await expectRule(add(12), 'CERTIFICATE_LIMIT');
    await expectRule(add(13), 'CERTIFICATE_LIMIT');
    await asApi(
      ctxOf(w.b, w.trainer),
      (tx) => tx`update app.staff_certificates set removed_at = now() where id = ${ids[11] as string}`,
    );
    await add(12);
    await expectRule(add(12, (await seedMedia(w.b, 'certificate_file')).id, (await seedMedia(w.b, 'certificate_preview')).id), 'CERTIFICATE_LIMIT');
  });

  it('live positions are unique, may be swapped in one transaction and are 1..12', async () => {
    const w = await world();
    const cardId = await seedCard(w.b, w.trainer.staffId as string);
    const a = await seedCertificate(w.b, cardId, 1);
    const c = await seedCertificate(w.b, cardId, 2);
    await expectSqlState(seedCertificate(w.b, cardId, 2), '23P01');
    await expectSqlState(seedCertificate(w.b, cardId, 0), '23514');
    await expectSqlState(seedCertificate(w.b, cardId, 13), '23514');
    await asApi(ctxOf(w.b, w.trainer), async (tx) => {
      await tx`update app.staff_certificates set position = 2 where id = ${a}`;
      await tx`update app.staff_certificates set position = 1 where id = ${c}`;
    });
    const rows = await owner`select id, position from app.staff_certificates where card_id = ${cardId} order by position`;
    expect(rows.map((r) => r['id'])).toEqual([c, a]);
    // a removed row frees its position
    await owner`update app.staff_certificates set removed_at = now() where id = ${a}`;
    await seedCertificate(w.b, cardId, 2);
  });

  it('title is 1..120 after trim; only the owner or a manager writes; hidden and removed are guarded', async () => {
    const w = await world();
    const cardId = await seedCard(w.b, w.trainer.staffId as string);
    await expectSqlState(seedCertificate(w.b, cardId, 1, '   '), '23514');
    await expectSqlState(seedCertificate(w.b, cardId, 1, 'x'.repeat(121)), '23514');
    const certId = await seedCertificate(w.b, cardId, 1, 'x'.repeat(120));
    const none = await asApi(
      ctxOf(w.b, w.other),
      (tx) => tx`update app.staff_certificates set title = 'Hijack' where id = ${certId} returning id`,
    );
    expect(none).toHaveLength(0);
    const managerStaff = w.manager.staffId as string;
    await expectRule(
      asApi(
        ctxOf(w.b, w.trainer),
        (tx) => tx`
          update app.staff_certificates set hidden_at = now(), hidden_by_staff_id = ${managerStaff} where id = ${certId}`,
      ),
      'FORBIDDEN',
    );
    await asApi(
      ctxOf(w.b, w.manager),
      (tx) => tx`
        update app.staff_certificates set hidden_at = now(), hidden_by_staff_id = ${managerStaff} where id = ${certId}`,
    );
    await asApi(
      ctxOf(w.b, w.trainer),
      (tx) => tx`update app.staff_certificates set removed_at = now() where id = ${certId}`,
    );
    await expectRule(
      asApi(
        ctxOf(w.b, w.trainer),
        (tx) => tx`update app.staff_certificates set removed_at = null where id = ${certId}`,
      ),
      'FORBIDDEN',
    );
  });
});

describe('branch information', () => {
  it('a manager writes the profile; others do not; coordinates and verification go together', async () => {
    const b = await seedBranch();
    const manager = await staffOf(b, 'manager');
    const trainer = await staffOf(b, 'trainer');
    const insert = (actor: Actor) =>
      asApi(
        ctxOf(b, actor),
        (tx) => tx`
          insert into app.branch_profiles (organization_id, branch_id, address_he, address_en)
          values (${b.orgId}, ${b.branchId}, 'כתובת', 'Address') returning id`,
      );
    await expectSqlState(insert(trainer), '42501');
    const [row] = await insert(manager);
    const id = row?.['id'] as string;
    const upd = (set: string) =>
      asApi(ctxOf(b, manager), (tx) => tx.unsafe(`update app.branch_profiles set ${set} where id = '${id}'`));
    const mgr = manager.staffId as string;
    await expectSqlState(upd(`latitude = 32.0`), '23514');
    await expectSqlState(upd(`latitude = 32.0, longitude = 34.8`), '23514');
    await expectSqlState(
      upd(`latitude = 91, longitude = 34.8, location_verified_by_staff_id = '${mgr}', location_verified_at = now()`),
      '23514',
    );
    await upd(`latitude = 32.0, longitude = 34.8, location_verified_by_staff_id = '${mgr}', location_verified_at = now()`);
    await expectSqlState(upd(`location_verified_at = null`), '23514');
    // the reception phone column is gone (D411); the same phone-shape check is now held by the customer-service phone
    await expectSqlState(upd(`customer_service_phone_e164 = '0501234567'`), '23514');
    await upd(`customer_service_phone_e164 = '+97235550100'`);
    await upd(`customer_service_phone_e164 = null`);
    await expectSqlState(upd(`address_en = '   '`), '23514');
    await expectSqlState(upd(`address_he = '${'x'.repeat(301)}'`), '23514');
    await expectRule(upd(`branch_id = '${randomUUID()}'`), 'FORBIDDEN');
    // one profile per branch
    await expectSqlState(insert(manager), '23505');
  });

  it('a member and staff of the branch read the profile; another branch does not', async () => {
    const b = await seedBranch();
    const member = await seedMemberActor(b);
    const trainer = await staffOf(b, 'trainer');
    const profile = await seedBranchProfile(b);
    for (const actor of [member, trainer]) {
      const rows = await asApi(ctxOf(b, actor), (tx) => tx`select id from app.branch_profiles`);
      expect(rows.map((r) => r['id'])).toEqual([profile]);
    }
    const b2 = await seedBranch();
    const member2 = await seedMemberActor(b2);
    expect(await asApi(ctxOf(b2, member2), (tx) => tx`select id from app.branch_profiles`)).toHaveLength(0);
  });

  it('a manager updates branches.whatsapp_phone_e164; the names, status and timezone stay locked', async () => {
    const b = await seedBranch();
    const manager = await staffOf(b, 'manager');
    const trainer = await staffOf(b, 'trainer');
    await asApi(
      ctxOf(b, manager),
      (tx) => tx`update app.branches set whatsapp_phone_e164 = '+972501112233' where id = ${b.branchId}`,
    );
    const [row] = await owner`select whatsapp_phone_e164 from app.branches where id = ${b.branchId}`;
    expect(row?.['whatsapp_phone_e164']).toBe('+972501112233');
    for (const set of [`name_he = 'שם אחר'`, `name_en = 'Other'`, `status = 'inactive'`]) {
      await expectRule(
        asApi(ctxOf(b, manager), (tx) => tx.unsafe(`update app.branches set ${set} where id = '${b.branchId}'`)),
        'FORBIDDEN',
      );
    }
    const none = await asApi(
      ctxOf(b, trainer),
      (tx) => tx`update app.branches set whatsapp_phone_e164 = '+972501112244' where id = ${b.branchId} returning id`,
    );
    expect(none).toHaveLength(0);
  });
});

describe('public definer reads', () => {
  it('public_branch_info returns no row for a branch without a profile, with no actor settings at all', async () => {
    const b = await seedBranch();
    const rows = await asApiRaw((tx) => tx`select * from app.public_branch_info(${b.branchId})`);
    expect(rows).toHaveLength(0);
    expect(await asApiRaw((tx) => tx`select * from app.public_branch_info(${randomUUID()})`)).toHaveLength(0);
  });

  it('public_branch_info returns the public fields only, with the gallery in order', async () => {
    const b = await seedBranch();
    const profile = await seedBranchProfile(b);
    const manager = await staffOf(b, 'manager');
    await staffOf(b, 'trainer');
    const bg = await seedMedia(b, 'branch_background', { contentType: 'image/jpeg', bytes: 4321 });
    const g1 = await seedMedia(b, 'branch_gallery', { bytes: 111 });
    const g2 = await seedMedia(b, 'branch_gallery', { bytes: 222 });
    const hiddenPending = await seedMedia(b, 'branch_gallery', { state: 'pending' });
    await owner`
      update app.branch_profiles set
        latitude = 32.0661, longitude = 34.7933, google_place_id = 'ChIJtest',
        location_verified_by_staff_id = ${manager.staffId as string}, location_verified_at = now(),
        customer_service_phone_e164 = '+97235550101',
        background_media_id = ${bg.id}, gallery_media_ids = ${[g2.id, g1.id]}::uuid[]
      where id = ${profile}`;
    await owner`update app.branches set name_en = 'Test Branch' where id = ${b.branchId}`;
    const rows = await asApiRaw((tx) => tx`select * from app.public_branch_info(${b.branchId})`);
    expect(rows).toHaveLength(1);
    const r = rows[0] as Record<string, unknown>;
    expect(Object.keys(r).sort()).toEqual(
      [
        'address_en',
        'address_he',
        'background_byte_size',
        'background_content_type',
        'background_media_id',
        'background_object_path',
        'background_small_object_path',
        'branch_id',
        'customer_service_phone_e164',
        'gallery',
        'google_place_id',
        'latitude',
        'longitude',
        'name_en',
        'name_he',
        'whatsapp_phone_e164',
        'version',
      ].sort(),
    );
    expect(r['branch_id']).toBe(b.branchId);
    expect(r['name_en']).toBe('Test Branch');
    expect(r['address_en']).toBe('1 Test Street, Tel Aviv');
    expect(Number(r['latitude'])).toBeCloseTo(32.0661, 4);
    expect(r['whatsapp_phone_e164']).toBe('+972500000001');
    expect(r['customer_service_phone_e164']).toBe('+97235550101');
    expect(r['background_media_id']).toBe(bg.id);
    expect(r['background_object_path']).toBe(bg.objectPath);
    expect(r['background_content_type']).toBe('image/jpeg');
    expect(Number(r['background_byte_size'])).toBe(4321);
    expect(r['gallery']).toEqual([
      { id: g2.id, object_path: g2.objectPath, content_type: 'image/png', byte_size: 222, small_object_path: null },
      { id: g1.id, object_path: g1.objectPath, content_type: 'image/png', byte_size: 111, small_object_path: null },
    ]);
    expect(JSON.stringify(rows)).not.toContain(hiddenPending.id);
    expect(JSON.stringify(rows)).not.toMatch(/staff-/);
  });

  it('public_branches lists active branches with a profile only', async () => {
    const withProfile = await seedBranch();
    await seedBranchProfile(withProfile);
    const without = await seedBranch();
    const inactive = await seedBranch();
    await seedBranchProfile(inactive);
    await owner`update app.branches set status = 'inactive' where id = ${inactive.branchId}`;
    const ids = (await asApiRaw((tx) => tx`select * from app.public_branches()`)).map((r) => r['branch_id']);
    expect(ids).toContain(withProfile.branchId);
    expect(ids).not.toContain(without.branchId);
    expect(ids).not.toContain(inactive.branchId);
    expect(await asApiRaw((tx) => tx`select * from app.public_branch_info(${inactive.branchId})`)).toHaveLength(0);
  });

  it('public_branch_hours returns regular and special windows and never the reason', async () => {
    const b = await seedBranch();
    await seedBranchProfile(b);
    await owner.begin(async (tx) => {
      await tx`
        insert into app.branch_opening_hours (organization_id, branch_id, weekday, local_start, local_end)
        values (${b.orgId}, ${b.branchId}, 0, '06:00', '23:00'), (${b.orgId}, ${b.branchId}, 6, '08:00', '13:00')`;
    });
    await seedSpecialHours(b, { date: '2027-03-01', closed: false, windows: [['08:00', '12:00'], ['16:00', '20:00']] });
    const closedId = await seedSpecialHours(b, { date: '2027-03-02', closed: true, windows: [] });
    await seedSpecialHours(b, { date: '2027-04-01', closed: true, windows: [] });
    await owner`
      update app.branch_special_hours set reason = 'secret-reason-text' where branch_id = ${b.branchId}`;
    expect(closedId).toBeTruthy();
    const rows = await asApiRaw(
      (tx) => tx`
        select kind, weekday, local_date::text as local_date, closed, local_start::text as local_start,
               local_end::text as local_end
        from app.public_branch_hours(${b.branchId}, '2027-03-01'::date, '2027-03-14'::date)`,
    );
    expect(Object.keys(rows[0] as object).sort()).toEqual(
      ['closed', 'kind', 'local_date', 'local_end', 'local_start', 'weekday'].sort(),
    );
    expect(JSON.stringify(rows)).not.toContain('secret-reason-text');
    const regular = rows.filter((r) => r['kind'] === 'regular');
    expect(regular).toHaveLength(2);
    const special = rows.filter((r) => r['kind'] === 'special');
    expect(special.map((r) => `${r['local_date']}|${r['closed']}|${r['local_start']}|${r['local_end']}`)).toEqual([
      '2027-03-01|false|08:00:00|12:00:00',
      '2027-03-01|false|16:00:00|20:00:00',
      '2027-03-02|true|null|null',
    ]);
    // the 2027-04-01 closure is outside the range; a branch without a profile returns nothing
    const bare = await seedBranch();
    await owner`
      insert into app.branch_opening_hours (organization_id, branch_id, weekday, local_start, local_end)
      values (${bare.orgId}, ${bare.branchId}, 0, '06:00', '23:00')`;
    expect(
      await asApiRaw(
        (tx) => tx`select * from app.public_branch_hours(${bare.branchId}, '2027-03-01'::date, '2027-03-14'::date)`,
      ),
    ).toHaveLength(0);
  });
});

describe('team and card phone', () => {
  it('branch_team lists trainers and consultants once with their roles and drops a revoked grant (Review Focus 5)', async () => {
    const w = await world();
    const receptionist = await staffOf(w.b, 'receptionist');
    const member = await seedMemberActor(w.b);
    await owner`update app.member_records set active = false where id = ${member.memberId}`;
    // the consultant also holds a trainer grant
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${w.b.orgId}, ${w.b.branchId}, ${w.consultant.staffId as string}, 'trainer', true, true)`;
    const team = (actor: Actor) =>
      asApi(ctxOf(w.b, actor), (tx) => tx`select staff_id, display_name, roles from app.branch_team()`);
    for (const actor of [member, receptionist, w.trainer]) {
      const rows = await team(actor);
      const ids = rows.map((r) => r['staff_id']);
      expect(ids.sort()).toEqual(
        [w.trainer.staffId, w.other.staffId, w.consultant.staffId].sort(),
      );
      expect(ids).not.toContain(receptionist.staffId);
      expect(ids).not.toContain(w.manager.staffId);
      const both = rows.find((r) => r['staff_id'] === w.consultant.staffId);
      expect([...(both?.['roles'] as string[])].sort()).toEqual(['consultant', 'trainer']);
      expect(both?.['display_name']).toBe(`staff-${w.consultant.staffId}`);
    }
    await owner`
      update app.staff_role_grants set revoked_at = now()
      where staff_id = ${w.other.staffId as string} and role = 'trainer'`;
    const after = (await team(member)).map((r) => r['staff_id']);
    expect(after).not.toContain(w.other.staffId);
    // a disabled staff member is dropped too
    await owner`update app.staff_members set state = 'disabled' where id = ${w.trainer.staffId as string}`;
    expect((await team(member)).map((r) => r['staff_id'])).not.toContain(w.trainer.staffId);
  });

  it('branch_team returns nothing without an actor', async () => {
    const w = await world();
    expect(await asApiRaw((tx) => tx`select * from app.branch_team()`)).toHaveLength(0);
    // an actor of another branch sees nothing of this one
    const b2 = await seedBranch();
    const member2 = await seedMemberActor(b2);
    expect(await asApi(ctxOf(b2, member2), (tx) => tx`select * from app.branch_team()`)).toHaveLength(0);
    expect(w.b.branchId).not.toBe(b2.branchId);
  });

  it('staff_card_phone returns the verified phone only while phone_visible is on', async () => {
    const w = await world();
    const member = await seedMemberActor(w.b);
    const staffId = w.trainer.staffId as string;
    const cardId = await seedCard(w.b, staffId);
    const read = (actor: Actor) =>
      asApi(ctxOf(w.b, actor), async (tx) => {
        const [r] = await tx`select app.staff_card_phone(${staffId}) as phone`;
        return r?.['phone'];
      });
    expect(await read(member)).toBeNull();
    await owner`update app.staff_cards set phone_visible = true where id = ${cardId}`;
    expect(await read(member)).toBe(w.trainer.phone);
    expect(await read(w.other)).toBe(w.trainer.phone);
    // an account with no verified phone yields null
    await owner`
      update app.app_accounts set verified_phone_e164 = null, phone_verified_at = null where id = ${w.trainer.accountId}`;
    expect(await read(member)).toBeNull();
    await owner`update app.staff_cards set phone_visible = false where id = ${cardId}`;
    expect(await read(member)).toBeNull();
    // a staff member without a card
    const noCard = await asApi(ctxOf(w.b, member), async (tx) => {
      const [r] = await tx`select app.staff_card_phone(${w.other.staffId as string}) as phone`;
      return r?.['phone'];
    });
    expect(noCard).toBeNull();
    // no actor, no phone
    const raw = await asApiRaw(async (tx) => {
      const [r] = await tx`select app.staff_card_phone(${staffId}) as phone`;
      return r?.['phone'];
    });
    expect(raw).toBeNull();
    expect(randomPhone()).toMatch(/^\+972500/);
  });
});

describe('media cleanup candidates (worker)', () => {
  it('lists retired rows and pending rows older than 24 hours, never fresh pending or attached rows', async () => {
    const b = await seedBranch();
    const retired = await seedMedia(b, 'staff_photo', { state: 'retired', retiredAgo: '9 days' });
    const stale = await seedMedia(b, 'staff_photo', { state: 'pending' });
    const fresh = await seedMedia(b, 'staff_photo', { state: 'pending' });
    const attached = await seedMedia(b, 'staff_photo');
    await owner`update app.media_objects set created_at = now() - interval '25 hours' where id = ${stale.id}`;
    await owner`update app.media_objects set created_at = now() - interval '23 hours' where id = ${fresh.id}`;
    const ids = await withWorker(async (tx) => {
      const rows = await tx`select id, object_path from app.media_cleanup_candidates(1000)`;
      for (const r of rows) {
        await tx`update app.media_objects set state = 'removed', removed_at = now() where id = ${r['id']}`;
      }
      return rows.map((r) => r['id'] as string);
    });
    expect(ids).toEqual(expect.arrayContaining([retired.id, stale.id]));
    expect(ids).not.toContain(fresh.id);
    expect(ids).not.toContain(attached.id);
    const rows = await owner`select id, state from app.media_objects where id in ${owner([retired.id, stale.id, fresh.id])}`;
    expect(Object.fromEntries(rows.map((r) => [r['id'], r['state']]))).toEqual({
      [retired.id]: 'removed',
      [stale.id]: 'removed',
      [fresh.id]: 'pending',
    });
  });

  it('a retired row is kept until 8 days have passed, then removed with its object', async () => {
    const b = await seedBranch();
    const recent = await seedMedia(b, 'staff_photo', { state: 'retired', retiredAgo: '7 days 23 hours' });
    const old = await seedMedia(b, 'staff_photo', { state: 'retired', retiredAgo: '8 days 1 minute' });
    const pending = await seedMedia(b, 'staff_photo', { state: 'pending' });
    await owner`update app.media_objects set created_at = now() - interval '25 hours' where id = ${pending.id}`;
    const ids = await withWorker(async (tx) => {
      const rows = await tx`select id from app.media_cleanup_candidates(100000)`;
      return rows.map((r) => r['id'] as string);
    });
    expect(ids).toContain(old.id);
    expect(ids).toContain(pending.id);
    expect(ids).not.toContain(recent.id);
  });

  it('a retired main and its retired small both become cleanup candidates after 8 days', async () => {
    const b = await seedBranch();
    const old = await seedMedia(b, 'staff_photo', { state: 'retired', retiredAgo: '9 days', small: {} });
    const recent = await seedMedia(b, 'staff_photo', { state: 'retired', retiredAgo: '7 days', small: {} });
    const ids = await withWorker(async (tx) => {
      const rows = await tx`select id from app.media_cleanup_candidates(100000)`;
      return rows.map((r) => r['id'] as string);
    });
    expect(ids).toEqual(expect.arrayContaining([old.id, old.smallId as string]));
    expect(ids).not.toContain(recent.id);
    expect(ids).not.toContain(recent.smallId as string);
  });

  it('the worker changes only state and removed_at, and only to removed; the limit applies', async () => {
    const b = await seedBranch();
    const m1 = await seedMedia(b, 'staff_photo', { state: 'retired' });
    await seedMedia(b, 'staff_photo', { state: 'retired' });
    await seedMedia(b, 'staff_photo', { state: 'retired' });
    const limited = await withWorker((tx) => tx`select id from app.media_cleanup_candidates(2)`);
    expect(limited).toHaveLength(2);
    await expectSqlState(
      withWorker((tx) => tx`update app.media_objects set object_path = 'x' where id = ${m1.id}`),
      '42501',
    );
    await expectRule(
      withWorker(
        (tx) => tx`update app.media_objects set state = 'attached', removed_at = null where id = ${m1.id}`,
      ),
      'FORBIDDEN',
    );
    await expectSqlState(
      withWorker((tx) => tx`delete from app.media_objects where id = ${m1.id}`),
      '42501',
    );
  });

  it('the API role cannot run the worker listing', async () => {
    const b = await seedBranch();
    const manager = await staffOf(b, 'manager');
    await expectRule(
      asApi(ctxOf(b, manager), (tx) => tx`select * from app.media_cleanup_candidates(10)`),
      'FORBIDDEN',
    );
  });
});
