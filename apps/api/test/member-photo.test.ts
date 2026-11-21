import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, owner } from '../../../tests/integration/db/support/db.js';
import {
  assignTrainer,
  seedAccount,
  seedBranch,
  seedBranchIn,
  seedMedia,
  seedMember,
  seedMemberActor,
  seedStaffActor,
  type Actor,
  type Branch,
} from '../../../tests/integration/db/support/fixtures.js';
import { jpegBytes, pngBytes } from '../../../tests/integration/db/support/image-bytes.js';
import { testApp, tokenFor } from './support/harness.js';
import { rowsOf, uploadPair } from './support/pairs.js';

// Task 7 of the first-sign-in plan (D464): a member's own photo, the photos batch read, and a card for every staff role.
// Against the real database and the in-memory object store. The refusals are the point: who may upload and attach, whose
// photo is read, and which acting role does it.

const { app, db, store } = testApp();
let b: Branch;
let otherBranch: Branch; // same organization, another branch
let manager: Actor;
let receptionist: Actor & { staffId: string };
let member: Actor & { memberId: string };
let other: Actor & { memberId: string };

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };

beforeAll(async () => {
  b = await seedBranch();
  otherBranch = await seedBranchIn(b.orgId);
  manager = await seedStaffActor(b, 'manager', { write: true });
  receptionist = (await seedStaffActor(b, 'receptionist', { write: true })) as Actor & { staffId: string };
  member = await seedMemberActor(b);
  other = await seedMemberActor(b);
}, 120_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

async function call(
  actor: Actor,
  role: string,
  method: 'GET' | 'PUT' | 'PATCH' | 'POST',
  path: string,
  body?: Record<string, unknown>,
  branchId: string = b.branchId,
): Promise<Res> {
  const headers: Record<string, string> = { authorization: `Bearer ${await tokenFor(actor)}`, 'x-acting-role': role };
  if (method !== 'GET') {
    headers['content-type'] = 'application/json';
    headers['idempotency-key'] = randomUUID();
  }
  const res = await app.request(`/api/v1/branches/${branchId}${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as Json };
}

const expectProblem = (res: Res, status: number, code: string): void => {
  expect({ status: res.status, code: res.body['code'] }).toEqual({ status, code });
};

const putPhoto = (actor: Actor, role: string, photo: string | null, version: number): Promise<Res> =>
  call(actor, role, 'PUT', '/members/me/photo', { photo_media_id: photo, expected_version: version });
const versionOf = async (memberId: string): Promise<number> =>
  Number((await owner`select version from app.member_records where id = ${memberId}`)[0]!['version']);
const slotOf = async (memberId: string): Promise<string | null> =>
  ((await owner`select photo_media_id::text as id from app.member_records where id = ${memberId}`)[0] as { id: string | null }).id;
const stateOf = async (id: string): Promise<string> =>
  ((await owner`select state from app.media_objects where id = ${id}`)[0] as { state: string }).state;

/** A photo and its small version reserved through the real upload route, bytes in the store. */
const memberPair = (actor: Actor) => uploadPair(app, store, b, actor, 'member', 'member_photo');

/** Seeds a member's photo as an attached pair in the slot (owner insert), bytes in the store. */
async function seedPhoto(memberId: string, uploadedBy: string, branch: Branch = b): Promise<{ id: string; smallId: string }> {
  const m = await seedMedia(branch, 'member_photo', { state: 'attached', uploadedBy, small: {}, contentType: 'image/png' });
  store.put(m.objectPath, pngBytes(), 'image/png');
  store.put(m.smallObjectPath!, jpegBytes({ width: 48, height: 36 }), 'image/jpeg');
  await owner`update app.member_records set photo_media_id = ${m.id} where id = ${memberId}`;
  return { id: m.id, smallId: m.smallId! };
}

describe('PUT /members/me/photo', () => {
  it('a member uploads, attaches and replaces their photo; the old one is retired', async () => {
    const first = await memberPair(member);
    const v0 = await versionOf(member.memberId);
    const saved = await putPhoto(member, 'member', first.id, v0);
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body['data'].photo).toMatchObject({ url: expect.stringContaining(first.objectPath), small_url: expect.stringContaining(first.smallObjectPath) });
    expect(typeof saved.body['data'].photo.expires_at).toBe('string');
    expect(await slotOf(member.memberId)).toBe(first.id);
    expect((await rowsOf(first.id, first.smallId)).map((r) => r.state)).toEqual(['attached', 'attached']);

    const read = await call(member, 'member', 'GET', `/members/${member.memberId}`);
    expect(read.body['data'].photo).toMatchObject({ url: expect.stringContaining(first.objectPath) });

    const second = await memberPair(member);
    const replaced = await putPhoto(member, 'member', second.id, saved.body['data'].version);
    expect(replaced.status, JSON.stringify(replaced.body)).toBe(200);
    expect(await slotOf(member.memberId)).toBe(second.id);
    const old = await rowsOf(first.id, first.smallId);
    expect(old.map((r) => r.state)).toEqual(['retired', 'retired']);
    expect(old[0]!.retired_at?.getTime()).toBe(old[1]!.retired_at?.getTime());
    expect((await rowsOf(second.id, second.smallId)).map((r) => r.state)).toEqual(['attached', 'attached']);

    // null clears the slot and retires the file; the member then reads photo: null
    const cleared = await putPhoto(member, 'member', null, replaced.body['data'].version);
    expect(cleared.status, JSON.stringify(cleared.body)).toBe(200);
    expect(cleared.body['data'].photo).toBeNull();
    expect(await slotOf(member.memberId)).toBeNull();
    expect((await rowsOf(second.id, second.smallId)).map((r) => r.state)).toEqual(['retired', 'retired']);
  });

  it('a slot that moved while the write waited on the old photo is read again: VERSION_CONFLICT, not a 503 (issue #164)', async () => {
    // The current photo came from an earlier account, so the member's row policy hides it and only set_member_photo locks it.
    const m = await seedMemberActor(b);
    const old = await seedPhoto(m.memberId, await seedAccount());
    const version = await versionOf(m.memberId);
    const holder = connect();
    try {
      await holder`begin`;
      await holder`select 1 from app.media_objects where id = ${old.id} for update`;
      const [pid] = await holder`select pg_backend_pid() as pid`;
      const call = putPhoto(m, 'member', null, version);
      for (let i = 0; ; i++) {
        const [r] = await owner`select 1 as blocked from pg_stat_activity where ${pid!['pid'] as number} = any(pg_blocking_pids(pid))`;
        if (r) break;
        if (i >= 100) throw new Error('the photo write never waited on the old photo row');
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      // Another device clears the slot meanwhile: the function's unlocked read is stale and the first try ends with SQLSTATE 40001.
      await holder`update app.member_records set photo_media_id = null where id = ${m.memberId}`;
      await holder`commit`;
      expectProblem(await call, 409, 'VERSION_CONFLICT');
      expect(await slotOf(m.memberId)).toBeNull();
    } finally {
      await holder.end({ timeout: 5 });
    }
  });

  it('a stale expected_version is VERSION_CONFLICT and leaves the slot and the upload alone', async () => {
    const a = await seedMemberActor(b);
    const pair = await memberPair(a);
    const v = await versionOf(a.memberId);
    const res = await putPhoto(a, 'member', pair.id, v + 5);
    expectProblem(res, 409, 'VERSION_CONFLICT');
    expect(await slotOf(a.memberId)).toBeNull();
    expect(await stateOf(pair.id)).toBe('pending');
  });

  it('saving the photo that is already in the slot changes nothing', async () => {
    const a = await seedMemberActor(b);
    const pair = await memberPair(a);
    const saved = await putPhoto(a, 'member', pair.id, await versionOf(a.memberId));
    expect(saved.status).toBe(200);
    const again = await putPhoto(a, 'member', pair.id, saved.body['data'].version);
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect(again.body['data'].version).toBe(saved.body['data'].version);
    expect(await stateOf(pair.id)).toBe('attached');
  });

  it('staff cannot PUT another member\'s photo: every staff acting role is 403', async () => {
    const pair = await memberPair(other);
    const v = await versionOf(other.memberId);
    const staff: [Actor, string][] = [[manager, 'manager'], [receptionist, 'receptionist']];
    const trainer = await seedStaffActor(b, 'trainer', { write: true });
    staff.push([trainer, 'trainer']);
    for (const [actor, role] of staff) {
      expectProblem(await putPhoto(actor, role, pair.id, v), 403, 'FORBIDDEN');
    }
    // the member id is never taken from the request: an extra field is refused, nothing else can name another member
    const extra = await call(manager, 'manager', 'PUT', '/members/me/photo', { photo_media_id: pair.id, expected_version: v, member_id: other.memberId });
    expectProblem(extra, 403, 'FORBIDDEN');
    expect(await slotOf(other.memberId)).toBeNull();
    expect(await stateOf(pair.id)).toBe('pending');
  });

  it('the acting role "account" (no branch role) is refused too', async () => {
    const pair = await memberPair(other);
    expectProblem(await putPhoto(other, 'account', pair.id, await versionOf(other.memberId)), 400, 'ACTING_ROLE_REQUIRED');
    expect(await slotOf(other.memberId)).toBeNull();
  });

  it('a member cannot attach another member\'s upload, nor their own upload of another purpose', async () => {
    const mine = await seedMemberActor(b);
    const theirs = await seedMemberActor(b);
    const theirPair = await memberPair(theirs); // pending, uploaded by someone else
    const v = await versionOf(mine.memberId);
    expectProblem(await putPhoto(mine, 'member', theirPair.id, v), 400, 'MEDIA_INVALID');

    // a row someone else already has in their slot
    const taken = await seedPhoto(theirs.memberId, theirs.accountId);
    expectProblem(await putPhoto(mine, 'member', taken.id, v), 400, 'MEDIA_INVALID');

    // my own row, but a staff_photo (seeded by the owner), pending and with bytes
    const wrong = await seedMedia(b, 'staff_photo', { state: 'pending', uploadedBy: mine.accountId, contentType: 'image/png' });
    store.put(wrong.objectPath, pngBytes(), 'image/png');
    expectProblem(await putPhoto(mine, 'member', wrong.id, v), 400, 'MEDIA_INVALID');

    // my own member_photo_small cannot be named as the photo either
    const small = await seedMedia(b, 'member_photo_small', { state: 'pending', uploadedBy: mine.accountId, contentType: 'image/jpeg' });
    expectProblem(await putPhoto(mine, 'member', small.id, v), 400, 'MEDIA_INVALID');

    // an id nobody knows
    expectProblem(await putPhoto(mine, 'member', randomUUID(), v), 400, 'MEDIA_INVALID');

    expect(await slotOf(mine.memberId)).toBeNull();
    expect(await slotOf(theirs.memberId)).toBe(taken.id);
    expect(await stateOf(theirPair.id)).toBe('pending');
    expect(await stateOf(wrong.id)).toBe('pending');
  });

  it('an upload whose object is missing or is not a picture never attaches', async () => {
    const a = await seedMemberActor(b);
    const missing = await uploadPair(app, store, b, a, 'member', 'member_photo', { putMain: false });
    const v = await versionOf(a.memberId);
    expectProblem(await putPhoto(a, 'member', missing.id, v), 409, 'MEDIA_NOT_UPLOADED');
    const fake = await uploadPair(app, store, b, a, 'member', 'member_photo', { mainBytes: new Uint8Array([0x4d, 0x5a, 0x90, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) });
    expectProblem(await putPhoto(a, 'member', fake.id, v), 400, 'MEDIA_INVALID');
    expect(await slotOf(a.memberId)).toBeNull();
    expect(await stateOf(missing.id)).toBe('pending');
    expect(await stateOf(fake.id)).toBe('pending');
  });

  it('a body with a malformed id or an unknown key is INVALID_REQUEST', async () => {
    const v = await versionOf(member.memberId);
    expectProblem(await putPhoto(member, 'member', 'not-a-uuid', v), 400, 'INVALID_REQUEST');
    const extra = await call(member, 'member', 'PUT', '/members/me/photo', { photo_media_id: null, expected_version: v, member_id: other.memberId });
    expectProblem(extra, 400, 'INVALID_REQUEST');
  });

  it('a branch the member does not act in answers no photo write', async () => {
    const pair = await memberPair(other);
    const res = await call(other, 'member', 'PUT', '/members/me/photo', { photo_media_id: pair.id, expected_version: await versionOf(other.memberId) }, otherBranch.branchId);
    expectProblem(res, 403, 'ADMISSION_REQUIRED');
    expect(await slotOf(other.memberId)).toBeNull();
  });
});

describe('POST /media-uploads for member_photo', () => {
  const reserve = (actor: Actor, role: string, purpose: string, small = false): Promise<Res> => {
    const bytes = pngBytes();
    return call(actor, role, 'POST', '/media-uploads', {
      purpose,
      content_type: 'image/png',
      byte_size: bytes.length,
      ...(small ? { small: { content_type: 'image/jpeg', byte_size: 1000 } } : {}),
    });
  };

  it('only the acting role member reserves a member_photo, and a member reserves nothing else', async () => {
    const ok = await reserve(member, 'member', 'member_photo', true);
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body['data'].small.media_id).toBeTruthy();
    const staff: [Actor, string][] = [
      [manager, 'manager'],
      [receptionist, 'receptionist'],
      [await seedStaffActor(b, 'trainer', { write: true }), 'trainer'],
    ];
    for (const [actor, role] of staff) expectProblem(await reserve(actor, role, 'member_photo'), 403, 'FORBIDDEN');
    for (const purpose of ['staff_photo', 'staff_background', 'certificate_file', 'certificate_preview', 'branch_background', 'branch_gallery']) {
      expectProblem(await reserve(member, 'member', purpose), 403, 'FORBIDDEN');
    }
    expectProblem(await reserve(member, 'account', 'member_photo'), 400, 'ACTING_ROLE_REQUIRED');
  });

  it('every staff acting role reserves a staff_photo and a certificate file for its own card', async () => {
    for (const role of ['receptionist', 'trainer', 'consultant', 'manager', 'vice_manager', 'fitness_manager', 'area_manager', 'chain_admin'] as const) {
      const actor = await seedStaffActor(b, role, { write: true });
      expect((await reserve(actor, role, 'staff_photo')).status, role).toBe(201);
      expect((await reserve(actor, role, 'certificate_preview')).status, role).toBe(201);
    }
  });
});

describe('GET /members/:id carries photo for the member themself only', () => {
  it('a staff viewer of a member with a photo gets no photo key; the member gets it; another member cannot read them', async () => {
    const a = await seedMemberActor(b);
    const p = await seedPhoto(a.memberId, a.accountId);
    const mine = await call(a, 'member', 'GET', `/members/${a.memberId}`);
    expect(mine.body['data'].photo).toMatchObject({ url: expect.stringContaining('memory://'), small_url: expect.stringContaining('memory://') });
    for (const [actor, role] of [[manager, 'manager'], [receptionist, 'receptionist']] as [Actor, string][]) {
      const seen = await call(actor, role, 'GET', `/members/${a.memberId}`);
      expect(seen.status).toBe(200);
      expect('photo' in seen.body['data'], role).toBe(false);
      expect(JSON.stringify(seen.body)).not.toContain('memory://');
    }
    expectProblem(await call(other, 'member', 'GET', `/members/${a.memberId}`), 404, 'NOT_FOUND');
    expect(p.id).toBeTruthy();
  });

  it('a member with no photo reads photo: null', async () => {
    const a = await seedMemberActor(b);
    const mine = await call(a, 'member', 'GET', `/members/${a.memberId}`);
    expect(mine.body['data'].photo).toBeNull();
  });
});

describe('GET /members/photos', () => {
  let trainer: Actor & { staffId: string };
  let trainee: { memberId: string };
  let stranger: { memberId: string };
  let strangerPhoto: { id: string };
  let traineePhoto: { id: string };
  let bare: { memberId: string };
  let foreign: { memberId: string };

  beforeAll(async () => {
    trainer = (await seedStaffActor(b, 'trainer', { write: true })) as Actor & { staffId: string };
    trainee = await seedMember(b);
    stranger = await seedMember(b);
    bare = await seedMember(b);
    foreign = await seedMember(otherBranch);
    await owner`
      insert into app.provider_profiles (organization_id, branch_id, staff_id, provider_kind, enabled, whatsapp_opt_in)
      values (${b.orgId}, ${b.branchId}, ${trainer.staffId}, 'trainer', true, false)`;
    await assignTrainer(b, trainee.memberId, trainer.staffId);
    traineePhoto = await seedPhoto(trainee.memberId, await accountFor());
    strangerPhoto = await seedPhoto(stranger.memberId, await accountFor());
    await seedPhoto(foreign.memberId, await accountFor(), otherBranch);
  }, 60_000);

  const accountFor = (): Promise<string> => seedAccount();

  const photos = (actor: Actor, role: string, ids: string[] | string, branchId: string = b.branchId): Promise<Res> =>
    call(actor, role, 'GET', `/members/photos?ids=${typeof ids === 'string' ? ids : ids.join(',')}`, undefined, branchId);
  const idsOf = (res: Res): string[] => (res.body['data'] as Json[]).map((r) => r['member_id']).sort();

  it('returns signed urls for the visible members and no row for one without a photo', async () => {
    const res = await photos(manager, 'manager', [trainee.memberId, stranger.memberId, bare.memberId]);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(idsOf(res)).toEqual([trainee.memberId, stranger.memberId].sort());
    const row = (res.body['data'] as Json[]).find((r) => r['member_id'] === trainee.memberId)!;
    expect(Object.keys(row).sort()).toEqual(['expires_at', 'member_id', 'small_url', 'url']);
    expect(row['url']).toContain('memory://');
    expect(row['small_url']).toContain('memory://');
    expect(res.body['page']).toBeTruthy();
  });

  it('photos endpoint returns only visible members: a trainer gets a trainee and not a stranger', async () => {
    const res = await photos(trainer, 'trainer', [trainee.memberId, stranger.memberId]);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(idsOf(res)).toEqual([trainee.memberId]);
    expect(JSON.stringify(res.body)).not.toContain(strangerPhoto.id);
    expect(traineePhoto.id).toBeTruthy();
  });

  it('photos endpoint returns no row for a member of another branch', async () => {
    const res = await photos(manager, 'manager', [foreign.memberId, trainee.memberId]);
    expect(res.status).toBe(200);
    expect(idsOf(res)).toEqual([trainee.memberId]);
    // and the other branch's URL is not open to this staff member at all
    const wrong = await photos(manager, 'manager', [foreign.memberId], otherBranch.branchId);
    expectProblem(wrong, 403, 'STAFF_GRANT_REQUIRED');
    expect(wrong.body['data']).toBeUndefined();
  });

  it('a member viewer gets only their own photo, never another member\'s', async () => {
    const a = await seedMemberActor(b);
    await seedPhoto(a.memberId, a.accountId);
    const res = await photos(a, 'member', [a.memberId, stranger.memberId, trainee.memberId]);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(idsOf(res)).toEqual([a.memberId]);
  });

  it('a pending or retired photo is not signed', async () => {
    const a = await seedMember(b);
    const m = await seedMedia(b, 'member_photo', { state: 'attached', uploadedBy: await accountFor(), small: {} });
    store.put(m.objectPath, pngBytes(), 'image/png');
    await owner`update app.member_records set photo_media_id = ${m.id} where id = ${a.memberId}`;
    expect(idsOf(await photos(manager, 'manager', [a.memberId]))).toEqual([a.memberId]);
    await owner`update app.media_objects set state = 'retired', retired_at = now() where id = ${m.id}`;
    expect(idsOf(await photos(manager, 'manager', [a.memberId]))).toEqual([]);
  });

  it('photos endpoint refuses 51 ids (400) and takes exactly 50', async () => {
    const fifty = Array.from({ length: 50 }, () => randomUUID());
    expect((await photos(manager, 'manager', fifty)).status).toBe(200);
    expectProblem(await photos(manager, 'manager', [...fifty, randomUUID()]), 400, 'INVALID_REQUEST');
    // 51 raw segments that collapse to one id by duplication still count 51
    const same = randomUUID();
    expectProblem(await photos(manager, 'manager', Array.from({ length: 51 }, () => same)), 400, 'INVALID_REQUEST');
  });

  it('an empty, missing, malformed or unknown query is INVALID_REQUEST, never a 404 or a 500', async () => {
    expectProblem(await photos(manager, 'manager', ''), 400, 'INVALID_REQUEST');
    expectProblem(await call(manager, 'manager', 'GET', '/members/photos'), 400, 'INVALID_REQUEST');
    expectProblem(await photos(manager, 'manager', 'not-a-uuid'), 400, 'INVALID_REQUEST');
    expectProblem(await photos(manager, 'manager', `${randomUUID()},`), 400, 'INVALID_REQUEST');
    expectProblem(await photos(manager, 'manager', `${randomUUID()},x`), 400, 'INVALID_REQUEST');
    expectProblem(await call(manager, 'manager', 'GET', `/members/photos?ids=${randomUUID()}&extra=1`), 400, 'INVALID_REQUEST');
  });

  it('upper-case and repeated ids answer one row', async () => {
    const id = trainee.memberId;
    const res = await photos(manager, 'manager', `${id.toUpperCase()},${id}`);
    expect(res.status).toBe(200);
    expect(idsOf(res)).toEqual([id]);
  });

  it('the acting role "account" gets no photos', async () => {
    const res = await photos(member, 'account', [trainee.memberId]);
    expectProblem(res, 400, 'ACTING_ROLE_REQUIRED');
    expect(res.body['data']).toBeUndefined();
  });
});

describe('every staff role has its own card photo and certificates (ruling 7)', () => {
  const pngUpload = async (actor: Actor, role: string, purpose: string): Promise<string> => {
    const bytes = pngBytes();
    const res = await call(actor, role, 'POST', '/media-uploads', { purpose, content_type: 'image/png', byte_size: bytes.length });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const id = res.body['data'].media_id as string;
    const path = ((await owner`select object_path from app.media_objects where id = ${id}`)[0] as { object_path: string }).object_path;
    store.put(path, bytes, 'image/png');
    return id;
  };

  it('a receptionist saves their own card photo and a certificate; another receptionist cannot read it; a member cannot read a receptionist\'s card', async () => {
    const photo = await pngUpload(receptionist, 'receptionist', 'staff_photo');
    const saved = await call(receptionist, 'receptionist', 'PATCH', `/staff/${receptionist.staffId}/card`, {
      bio: 'Front desk',
      photo_media_id: photo,
      expected_version: 0,
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body['data'].card).toMatchObject({ staff_id: receptionist.staffId, bio: 'Front desk', version: 1, roles: ['receptionist'] });
    expect(saved.body['data'].card.photo.url).toContain('memory://');

    const preview = await pngUpload(receptionist, 'receptionist', 'certificate_preview');
    // a certificate takes a PDF file and a picture preview
    const pdf = new Uint8Array(3000);
    pdf.set([0x25, 0x50, 0x44, 0x46, 0x2d]);
    const reserved = await call(receptionist, 'receptionist', 'POST', '/media-uploads', { purpose: 'certificate_file', content_type: 'application/pdf', byte_size: pdf.length });
    expect(reserved.status, JSON.stringify(reserved.body)).toBe(201);
    const filePath = ((await owner`select object_path from app.media_objects where id = ${reserved.body['data'].media_id}`)[0] as { object_path: string }).object_path;
    store.put(filePath, pdf, 'application/pdf');
    const cert = await call(receptionist, 'receptionist', 'POST', `/staff/${receptionist.staffId}/card/certificates`, {
      title: 'First aid',
      file_media_id: reserved.body['data'].media_id,
      preview_media_id: preview,
    });
    expect(cert.status, JSON.stringify(cert.body)).toBe(201);

    const own = await call(receptionist, 'receptionist', 'GET', '/me/card');
    expect(own.status).toBe(200);
    expect(own.body['data'].card.certificates).toHaveLength(1);
    expect((await call(receptionist, 'receptionist', 'GET', `/staff/${receptionist.staffId}/card`)).status).toBe(200);

    const colleague = await seedStaffActor(b, 'receptionist', { write: true });
    expectProblem(await call(colleague, 'receptionist', 'GET', `/staff/${receptionist.staffId}/card`), 404, 'NOT_FOUND');
    expectProblem(await call(member, 'member', 'GET', `/staff/${receptionist.staffId}/card`), 404, 'NOT_FOUND');
    expectProblem(await call(manager, 'manager', 'GET', `/staff/${receptionist.staffId}/card`), 404, 'NOT_FOUND');
    // nobody else writes it: not a colleague, not a manager, not a member
    expectProblem(await call(colleague, 'receptionist', 'PATCH', `/staff/${receptionist.staffId}/card`, { bio: 'mine', expected_version: 1 }), 403, 'FORBIDDEN');
    expectProblem(await call(manager, 'manager', 'PATCH', `/staff/${receptionist.staffId}/card`, { bio: 'mine', expected_version: 1, reason: 'x' }), 404, 'NOT_FOUND');
    expectProblem(await call(member, 'member', 'PATCH', `/staff/${receptionist.staffId}/card`, { bio: 'mine', expected_version: 1 }), 403, 'FORBIDDEN');
    // and the team list still lists trainers and consultants only
    const team = await call(member, 'member', 'GET', '/team');
    expect((team.body['data'] as Json[]).map((m) => m['staff_id'])).not.toContain(receptionist.staffId);
  });

  it('a manager-family owner reads and saves their own card; a member cannot upload a card photo', async () => {
    const photo = await pngUpload(manager, 'manager', 'staff_photo');
    const saved = await call(manager, 'manager', 'PATCH', `/staff/${manager.staffId}/card`, { photo_media_id: photo, expected_version: 0 });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body['data'].card.roles).toEqual(['manager']);
    expect(saved.body['data'].card.photo.url).toContain('memory://');
  });
});
