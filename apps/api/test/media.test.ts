import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  seedBranch,
  seedMedia,
  seedMemberActor,
  seedStaffActor,
  type Actor,
  type Branch,
} from '../../../tests/integration/db/support/fixtures.js';
import { withActor, type ActorContext } from '../src/db/client.js';
import { ascii, concatBytes, jpegBytes, pngBytes } from '../../../tests/integration/db/support/image-bytes.js';
import { prepareMedia } from '../src/cards/save.js';
import { attachMedia, retireMedia, verifyUpload, type MediaRow } from '../src/media/uploads.js';
import { toMediaRefs } from '../src/media/sign.js';
import { disabledObjectStore, memoryObjectStore } from '../src/media/store.js';
import { testApp, tokenFor } from './support/harness.js';

// Plan 16, Task 3: the upload route, the pre-transaction object check (verifyUpload) and the attach step, against the
// real database and the in-memory object store. Review Focus 2: an upload that is not what it claims never attaches.

const { app, db, store } = testApp();
let b: Branch;
let trainer: Actor;
let consultant: Actor;
let receptionist: Actor;
let manager: Actor;
let readOnlyTrainer: Actor;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };

beforeAll(async () => {
  b = await seedBranch();
  trainer = await seedStaffActor(b, 'trainer', { write: true });
  consultant = await seedStaffActor(b, 'consultant', { write: true });
  receptionist = await seedStaffActor(b, 'receptionist', { write: true });
  manager = await seedStaffActor(b, 'manager', { write: true });
  readOnlyTrainer = await seedStaffActor(b, 'trainer', { write: false });
}, 120_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

async function requestUpload(
  actor: Actor,
  role: string,
  body: Record<string, unknown>,
  key: string = randomUUID(),
): Promise<Res> {
  const res = await app.request(`/api/v1/branches/${b.branchId}/media-uploads`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${await tokenFor(actor)}`,
      'x-acting-role': role,
      'content-type': 'application/json',
      'idempotency-key': key,
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Json };
}
const photo = { purpose: 'staff_photo', content_type: 'image/png', byte_size: 1000 };
const expectProblem = (res: Res, status: number, code: string): void => {
  expect({ status: res.status, code: res.body['code'] }).toEqual({ status, code });
};

const ctx = (a: Actor, role: ActorContext['role']): ActorContext => ({
  accountId: a.accountId,
  sessionId: a.sessionId,
  role,
  orgId: b.orgId,
  branchId: b.branchId,
});

const bytesOf = (head: number[], size: number): Uint8Array => {
  const out = new Uint8Array(size);
  out.set(head);
  return out;
};

async function rowOf(id: string): Promise<MediaRow & { state: string; byte_size: number | null; uploaded_by_account_id: string }> {
  const r = await owner`
    select id::text, purpose, content_type, declared_byte_size, object_path, state, byte_size,
           uploaded_by_account_id::text
    from app.media_objects where id = ${id}`;
  return r[0] as never;
}

describe('POST /branches/:branch_id/media-uploads', () => {
  it('a trainer gets a signed upload URL and a pending row for a staff photo', async () => {
    const res = await requestUpload(trainer, 'trainer', photo);
    expect(res.status).toBe(201);
    const { media_id, upload_url, expires_at } = res.body['data'] as Json;
    expect(typeof upload_url).toBe('string');
    expect(Date.parse(expires_at)).toBeGreaterThan(Date.now());

    const row = await rowOf(media_id);
    expect(row).toMatchObject({
      purpose: 'staff_photo',
      content_type: 'image/png',
      declared_byte_size: 1000,
      state: 'pending',
      byte_size: null,
      uploaded_by_account_id: trainer.accountId,
    });
    expect(row.object_path).toBe(`${b.orgId}/${b.branchId}/staff_photo/${media_id}`);
    expect(upload_url).toContain(row.object_path);
  });

  it('a consultant and a manager may request staff purposes; only a manager may request branch purposes', async () => {
    expect((await requestUpload(consultant, 'consultant', { ...photo, purpose: 'certificate_preview' })).status).toBe(201);
    expect((await requestUpload(manager, 'manager', photo)).status).toBe(201);
    expect((await requestUpload(manager, 'manager', { ...photo, purpose: 'branch_gallery' })).status).toBe(201);
  });

  it('a receptionist may request a staff photo for their own card (ruling 7) but not a background; a trainer requesting a gallery photo gets FORBIDDEN', async () => {
    expect((await requestUpload(receptionist, 'receptionist', photo)).status).toBe(201);
    expectProblem(await requestUpload(receptionist, 'receptionist', { ...photo, purpose: 'staff_background' }), 403, 'FORBIDDEN');
    expectProblem(await requestUpload(receptionist, 'receptionist', { ...photo, purpose: 'branch_gallery' }), 403, 'FORBIDDEN');
    expectProblem(await requestUpload(trainer, 'trainer', { ...photo, purpose: 'branch_gallery' }), 403, 'FORBIDDEN');
    expectProblem(await requestUpload(trainer, 'trainer', { ...photo, purpose: 'branch_background' }), 403, 'FORBIDDEN');
  });

  it('a trainer with a read-only grant, and a member, get FORBIDDEN', async () => {
    expectProblem(await requestUpload(readOnlyTrainer, 'trainer', photo), 403, 'FORBIDDEN');
    const member = await seedMemberActor(b);
    expectProblem(await requestUpload(member, 'member', photo), 403, 'FORBIDDEN');
  });

  it('a type outside the purpose and an oversize declaration are MEDIA_INVALID', async () => {
    expectProblem(await requestUpload(trainer, 'trainer', { ...photo, content_type: 'image/gif' }), 400, 'MEDIA_INVALID');
    expectProblem(await requestUpload(trainer, 'trainer', { ...photo, byte_size: 5_242_881 }), 400, 'MEDIA_INVALID');
    // a PDF is not a photo (Review Focus 2) but is a certificate file
    expectProblem(await requestUpload(trainer, 'trainer', { ...photo, content_type: 'application/pdf' }), 400, 'MEDIA_INVALID');
    expect(
      (await requestUpload(trainer, 'trainer', { purpose: 'certificate_file', content_type: 'application/pdf', byte_size: 9_000_000 }))
        .status,
    ).toBe(201);
  });

  it('a replay with the same Idempotency-Key returns the same media_id and adds no row', async () => {
    const key = randomUUID();
    const first = await requestUpload(trainer, 'trainer', photo, key);
    const before = (await owner`select count(*)::int as n from app.media_objects where uploaded_by_account_id = ${trainer.accountId}`)[0]!['n'];
    const second = await requestUpload(trainer, 'trainer', photo, key);
    const after = (await owner`select count(*)::int as n from app.media_objects where uploaded_by_account_id = ${trainer.accountId}`)[0]!['n'];
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.body['data'].media_id).toBe(first.body['data'].media_id);
    expect(after).toBe(before);
  });

  it('a store failure is STORAGE_UNAVAILABLE and leaves no row', async () => {
    const before = (await owner`select count(*)::int as n from app.media_objects where uploaded_by_account_id = ${trainer.accountId}`)[0]!['n'];
    store.fail(true);
    try {
      expectProblem(await requestUpload(trainer, 'trainer', photo), 503, 'STORAGE_UNAVAILABLE');
    } finally {
      store.fail(false);
    }
    const after = (await owner`select count(*)::int as n from app.media_objects where uploaded_by_account_id = ${trainer.accountId}`)[0]!['n'];
    expect(after).toBe(before);
  });
});

describe('POST media-uploads with a small version (D429)', () => {
  const small = { content_type: 'image/jpeg', byte_size: 20_000 };
  const smallRowsOf = async (mainId: string) =>
    (await owner`
      select m.id::text as id, m.purpose, m.state, m.small_media_id::text as small_media_id, m.object_path,
             s.id::text as sid, s.purpose as spurpose, s.state as sstate, s.content_type as stype,
             s.declared_byte_size as ssize, s.object_path as spath, s.uploaded_by_account_id::text as suploader
      from app.media_objects m left join app.media_objects s on s.id = m.small_media_id
      where m.id = ${mainId}`)[0] as Json;

  it('an upload with small gives two pending rows linked by small_media_id and a small upload_url', async () => {
    const res = await requestUpload(trainer, 'trainer', { ...photo, small });
    expect(res.status).toBe(201);
    const data = res.body['data'] as Json;
    expect(data['small']).toMatchObject({ media_id: expect.any(String), upload_url: expect.any(String), expires_at: expect.any(String) });
    expect(data['small'].media_id).not.toBe(data['media_id']);
    const row = await smallRowsOf(data['media_id']);
    expect(row).toMatchObject({
      purpose: 'staff_photo',
      state: 'pending',
      small_media_id: data['small'].media_id,
      sid: data['small'].media_id,
      spurpose: 'staff_photo_small',
      sstate: 'pending',
      stype: 'image/jpeg',
      ssize: 20_000,
      suploader: trainer.accountId,
    });
    expect(row['spath']).toBe(`${b.orgId}/${b.branchId}/staff_photo_small/${data['small'].media_id}`);
    expect(data['small'].upload_url).toContain(row['spath']);
    expect(data['upload_url']).toContain(row['object_path']);
  });

  it('an upload without small has no small block and no link', async () => {
    const res = await requestUpload(trainer, 'trainer', photo);
    expect(res.status).toBe(201);
    expect(res.body['data']).not.toHaveProperty('small');
    expect((await smallRowsOf(res.body['data'].media_id))['small_media_id']).toBeNull();
  });

  it.each([
    ['small on certificate_file', { purpose: 'certificate_file', content_type: 'application/pdf', byte_size: 5000, small }],
    ['small on certificate_preview', { purpose: 'certificate_preview', content_type: 'image/png', byte_size: 5000, small }],
    ['a PNG small', { ...photo, small: { content_type: 'image/png', byte_size: 20_000 } }],
    ['a small of 262,145 bytes', { ...photo, small: { content_type: 'image/jpeg', byte_size: 262_145 } }],
    ['a small of 0 bytes', { ...photo, small: { content_type: 'image/jpeg', byte_size: 0 } }],
  ])('small on certificate_file, a PNG small, and a small of 262,145 bytes are refused: %s', async (_name, body) => {
    const before = (await owner`select count(*)::int as n from app.media_objects where uploaded_by_account_id = ${trainer.accountId}`)[0]!['n'];
    const res = await requestUpload(trainer, 'trainer', body);
    expect(res.status).toBe(400);
    expect(['MEDIA_INVALID', 'INVALID_REQUEST']).toContain(res.body['code']);
    const after = (await owner`select count(*)::int as n from app.media_objects where uploaded_by_account_id = ${trainer.accountId}`)[0]!['n'];
    expect(after).toBe(before);
  });

  it('a small of exactly 262,144 bytes is accepted', async () => {
    expect((await requestUpload(trainer, 'trainer', { ...photo, small: { content_type: 'image/jpeg', byte_size: 262_144 } })).status).toBe(201);
  });

  it('a manager may reserve a small for each branch picture purpose', async () => {
    for (const purpose of ['branch_background', 'branch_gallery', 'staff_background']) {
      const res = await requestUpload(manager, 'manager', { ...photo, purpose, small });
      expect(res.status).toBe(201);
      expect((await smallRowsOf(res.body['data'].media_id))['spurpose']).toBe(`${purpose}_small`);
    }
  });

  it('a replay with the same key returns the same two ids', async () => {
    const key = randomUUID();
    const first = await requestUpload(trainer, 'trainer', { ...photo, small }, key);
    const before = (await owner`select count(*)::int as n from app.media_objects where uploaded_by_account_id = ${trainer.accountId}`)[0]!['n'];
    const second = await requestUpload(trainer, 'trainer', { ...photo, small }, key);
    const after = (await owner`select count(*)::int as n from app.media_objects where uploaded_by_account_id = ${trainer.accountId}`)[0]!['n'];
    expect(second.status).toBe(201);
    expect(second.body['data'].media_id).toBe(first.body['data'].media_id);
    expect(second.body['data'].small.media_id).toBe(first.body['data'].small.media_id);
    expect(after).toBe(before);
  });

  it('a store failure while signing the second URL leaves neither row', async () => {
    const before = (await owner`select count(*)::int as n from app.media_objects where uploaded_by_account_id = ${trainer.accountId}`)[0]!['n'];
    store.fail(true);
    try {
      expectProblem(await requestUpload(trainer, 'trainer', { ...photo, small }), 503, 'STORAGE_UNAVAILABLE');
    } finally {
      store.fail(false);
    }
    const after = (await owner`select count(*)::int as n from app.media_objects where uploaded_by_account_id = ${trainer.accountId}`)[0]!['n'];
    expect(after).toBe(before);
  });
});

describe('verifyUpload', () => {
  const rowFor =(over: Partial<MediaRow> = {}): MediaRow => ({
    purpose: 'staff_photo',
    content_type: 'image/png',
    declared_byte_size: 1_048_576,
    object_path: `p/${randomUUID()}`,
    ...over,
  });

  it('accepts a PNG that matches its declaration and returns its size', async () => {
    const row = rowFor();
    store.put(row.object_path, pngBytes({ size: 5000 }), 'image/png');
    await expect(verifyUpload(store, row)).resolves.toEqual({ byteSize: 5000 });
  });

  const seg = (marker: number, id: string, size = 8) => ({ marker, payload: concatBytes([ascii(id), new Uint8Array(size)]) });
  const jpegRow = (over: Partial<MediaRow> = {}): MediaRow => rowFor({ content_type: 'image/jpeg', ...over });

  it('a JPEG with an APP1 Exif segment is MEDIA_HAS_METADATA and the row stays pending', async () => {
    const m = await seedMedia(b, 'staff_photo', { state: 'pending', uploadedBy: trainer.accountId, contentType: 'image/jpeg', bytes: 5000 });
    store.put(m.objectPath, jpegBytes({ segments: [seg(0xe1, 'Exif\0\0')] }), 'image/jpeg');
    const c = ctx(trainer, 'trainer');
    await expect(
      withActor(db, c, (tx) => prepareMedia(tx, c, store, [{ id: m.id, purpose: 'staff_photo' }])),
    ).rejects.toMatchObject({ code: 'MEDIA_HAS_METADATA' });
    expect((await rowOf(m.id)).state).toBe('pending');
    expect(store.has(m.objectPath)).toBe(true);
  });

  it('a PNG with tEXt after IDAT is MEDIA_HAS_METADATA', async () => {
    const row = rowFor();
    store.put(row.object_path, pngBytes({ chunks: [{ type: 'tEXt', data: ascii('Comment\0hello') }] }), 'image/png');
    await expect(verifyUpload(store, row)).rejects.toMatchObject({ code: 'MEDIA_HAS_METADATA' });
  });

  it('a truncated JPEG is MEDIA_INVALID', async () => {
    const row = jpegRow();
    store.put(row.object_path, jpegBytes().subarray(0, 40), 'image/jpeg');
    await expect(verifyUpload(store, row)).rejects.toMatchObject({ code: 'MEDIA_INVALID' });
  });

  it('a JPEG with JFIF, ICC APP2 and Adobe APP14 is accepted', async () => {
    const row = jpegRow();
    const file = jpegBytes({ segments: [seg(0xe2, 'ICC_PROFILE\0'), seg(0xee, 'Adobe', 7)] });
    store.put(row.object_path, file, 'image/jpeg');
    await expect(verifyUpload(store, row)).resolves.toEqual({ byteSize: file.length });
  });

  it('a PDF certificate is never read whole', async () => {
    const row = rowFor({ purpose: 'certificate_file', content_type: 'application/pdf', declared_byte_size: 10_485_760 });
    store.put(row.object_path, bytesOf([0x25, 0x50, 0x44, 0x46, 0x2d], 5000), 'application/pdf');
    const read = vi.spyOn(store, 'read');
    try {
      await expect(verifyUpload(store, row)).resolves.toEqual({ byteSize: 5000 });
      expect(read).not.toHaveBeenCalled();
    } finally {
      read.mockRestore();
    }
  });

  it('a 10,485,760-byte clean certificate JPEG is accepted and one with COM is refused', async () => {
    const row = jpegRow({ purpose: 'certificate_file', declared_byte_size: 10_485_760 });
    store.put(row.object_path, jpegBytes({ size: 10_485_760 }), 'image/jpeg');
    await expect(verifyUpload(store, row)).resolves.toEqual({ byteSize: 10_485_760 });

    const dirty = jpegRow({ purpose: 'certificate_file', declared_byte_size: 10_485_760 });
    store.put(dirty.object_path, jpegBytes({ size: 10_485_760, segments: [{ marker: 0xfe, payload: ascii('note') }] }), 'image/jpeg');
    await expect(verifyUpload(store, dirty)).rejects.toMatchObject({ code: 'MEDIA_HAS_METADATA' });
  });

  it('an object larger than declared stops reading at the declared size and is MEDIA_INVALID', async () => {
    const row = rowFor({ declared_byte_size: 5000 });
    store.put(row.object_path, pngBytes({ size: 6000 }), 'image/png');
    const read = vi.spyOn(store, 'read');
    try {
      await expect(verifyUpload(store, row)).rejects.toMatchObject({ code: 'MEDIA_INVALID' });
      expect(read).toHaveBeenCalledTimes(1);
      expect(read).toHaveBeenCalledWith(row.object_path, 5000);
    } finally {
      read.mockRestore();
    }
  });

  it('a missing object is MEDIA_NOT_UPLOADED', async () => {
    await expect(verifyUpload(store, rowFor())).rejects.toMatchObject({ code: 'MEDIA_NOT_UPLOADED' });
  });

  it('bytes that start MZ declared as image/png are MEDIA_INVALID (Review Focus 2)', async () => {
    const row = rowFor();
    store.put(row.object_path, bytesOf([0x4d, 0x5a, 0x90, 0x00], 5000), 'image/png');
    await expect(verifyUpload(store, row)).rejects.toMatchObject({ code: 'MEDIA_INVALID' });
  });

  it('6 MiB under a 1 MiB declaration is MEDIA_INVALID, and so is a size over the purpose maximum', async () => {
    const row = rowFor();
    store.put(row.object_path, pngBytes({ size: 6 * 1_048_576 }), 'image/png');
    await expect(verifyUpload(store, row)).rejects.toMatchObject({ code: 'MEDIA_INVALID' });

    const big = rowFor({ declared_byte_size: 10_485_760 });
    store.put(big.object_path, pngBytes({ size: 6 * 1_048_576 }), 'image/png');
    await expect(verifyUpload(store, big)).rejects.toMatchObject({ code: 'MEDIA_INVALID' });
  });

  it('a PDF stored as a staff photo, and a stored type unlike the declared one, are MEDIA_INVALID', async () => {
    const pdf = rowFor();
    store.put(pdf.object_path, bytesOf([0x25, 0x50, 0x44, 0x46, 0x2d], 5000), 'application/pdf');
    await expect(verifyUpload(store, pdf)).rejects.toMatchObject({ code: 'MEDIA_INVALID' });

    const mislabelled = rowFor();
    store.put(mislabelled.object_path, pngBytes({ size: 5000 }), 'image/jpeg');
    await expect(verifyUpload(store, mislabelled)).rejects.toMatchObject({ code: 'MEDIA_INVALID' });
  });

  const smallRow = (over: Partial<MediaRow> = {}): MediaRow =>
    rowFor({ purpose: 'staff_photo_small', content_type: 'image/jpeg', declared_byte_size: 262_144, ...over });

  it('a small whose longest edge is 481 px is MEDIA_INVALID', async () => {
    for (const [width, height] of [
      [481, 100],
      [100, 481],
    ] as const) {
      const row = smallRow();
      store.put(row.object_path, jpegBytes({ width, height }), 'image/jpeg');
      await expect(verifyUpload(store, row)).rejects.toMatchObject({ code: 'MEDIA_INVALID' });
    }
  });

  it('a small whose longest edge is exactly 480 px is accepted, landscape or portrait', async () => {
    for (const [width, height] of [
      [480, 270],
      [270, 480],
    ] as const) {
      const row = smallRow();
      const file = jpegBytes({ width, height });
      store.put(row.object_path, file, 'image/jpeg');
      await expect(verifyUpload(store, row)).resolves.toEqual({ byteSize: file.length });
    }
  });

  it('a main picture of 4000 px is not held to the small edge', async () => {
    const row = jpegRow();
    store.put(row.object_path, jpegBytes({ width: 4000, height: 3000 }), 'image/jpeg');
    await expect(verifyUpload(store, row)).resolves.toMatchObject({ byteSize: expect.any(Number) });
  });

  it('a small with APP1 is MEDIA_HAS_METADATA', async () => {
    const row = smallRow();
    store.put(row.object_path, jpegBytes({ width: 48, height: 36, segments: [seg(0xe1, 'Exif\0\0')] }), 'image/jpeg');
    await expect(verifyUpload(store, row)).rejects.toMatchObject({ code: 'MEDIA_HAS_METADATA' });
  });

  it('a small over 262,144 bytes, and a missing small, are refused', async () => {
    const big = smallRow({ declared_byte_size: 300_000 });
    store.put(big.object_path, jpegBytes({ width: 48, height: 36, size: 262_145 }), 'image/jpeg');
    await expect(verifyUpload(store, big)).rejects.toMatchObject({ code: 'MEDIA_INVALID' });
    await expect(verifyUpload(store, smallRow())).rejects.toMatchObject({ code: 'MEDIA_NOT_UPLOADED' });
  });

  it('a store failure is STORAGE_UNAVAILABLE', async () => {
    store.fail(true);
    try {
      await expect(verifyUpload(store, rowFor())).rejects.toMatchObject({ code: 'STORAGE_UNAVAILABLE' });
    } finally {
      store.fail(false);
    }
  });
});

describe('attachMedia and retireMedia', () => {
  it('attaches the uploader\'s own pending row of that purpose, once', async () => {
    const m = await seedMedia(b, 'staff_photo', { state: 'pending', uploadedBy: trainer.accountId });
    const out = await withActor(db, ctx(trainer, 'trainer'), (tx) => attachMedia(tx, ctx(trainer, 'trainer'), m.id, 'staff_photo', 4321));
    expect(out).toEqual({ objectPath: m.objectPath });
    expect(await rowOf(m.id)).toMatchObject({ state: 'attached', byte_size: 4321 });
    expect(
      (await owner`select attached_at is not null as at from app.media_objects where id = ${m.id}`)[0]!['at'],
    ).toBe(true);

    // a second attach of the same row is refused
    await expect(
      withActor(db, ctx(trainer, 'trainer'), (tx) => attachMedia(tx, ctx(trainer, 'trainer'), m.id, 'staff_photo', 4321)),
    ).rejects.toMatchObject({ code: 'MEDIA_INVALID' });
  });

  it('another account\'s pending row is MEDIA_INVALID and stays pending (Review Focus 2)', async () => {
    const m = await seedMedia(b, 'staff_photo', { state: 'pending', uploadedBy: trainer.accountId });
    await expect(
      withActor(db, ctx(consultant, 'consultant'), (tx) => attachMedia(tx, ctx(consultant, 'consultant'), m.id, 'staff_photo', 100)),
    ).rejects.toMatchObject({ code: 'MEDIA_INVALID' });
    expect((await rowOf(m.id)).state).toBe('pending');
  });

  it('a row of another purpose, an unknown id and a row of another branch are MEDIA_INVALID', async () => {
    const wrongPurpose = await seedMedia(b, 'staff_background', { state: 'pending', uploadedBy: trainer.accountId });
    await expect(
      withActor(db, ctx(trainer, 'trainer'), (tx) => attachMedia(tx, ctx(trainer, 'trainer'), wrongPurpose.id, 'staff_photo', 100)),
    ).rejects.toMatchObject({ code: 'MEDIA_INVALID' });

    await expect(
      withActor(db, ctx(trainer, 'trainer'), (tx) => attachMedia(tx, ctx(trainer, 'trainer'), randomUUID(), 'staff_photo', 100)),
    ).rejects.toMatchObject({ code: 'MEDIA_INVALID' });

    const other = await seedBranch();
    const foreign = await seedMedia(other, 'staff_photo', { state: 'pending', uploadedBy: trainer.accountId });
    await expect(
      withActor(db, ctx(trainer, 'trainer'), (tx) => attachMedia(tx, ctx(trainer, 'trainer'), foreign.id, 'staff_photo', 100)),
    ).rejects.toMatchObject({ code: 'MEDIA_INVALID' });
  });

  it('retireMedia retires attached rows and leaves others alone', async () => {
    const a = await seedMedia(b, 'staff_photo', { state: 'attached' });
    const pending = await seedMedia(b, 'staff_photo', { state: 'pending', uploadedBy: trainer.accountId });
    await withActor(db, ctx(trainer, 'trainer'), (tx) => retireMedia(tx, [a.id, pending.id]));
    expect((await rowOf(a.id)).state).toBe('retired');
    expect((await rowOf(pending.id)).state).toBe('pending');
    await withActor(db, ctx(trainer, 'trainer'), (tx) => retireMedia(tx, []));
    // retiring a retired row again is a no-op
    await withActor(db, ctx(trainer, 'trainer'), (tx) => retireMedia(tx, [a.id]));
    expect((await rowOf(a.id)).state).toBe('retired');
  });
});

describe('retireMedia and a small version (D429)', () => {
  const retiredAt = async (id: string): Promise<string> =>
    String((await owner`select retired_at::text as t from app.media_objects where id = ${id}`)[0]!['t']);

  it('retireMedia retires a main row and its small in one statement with the same retired_at', async () => {
    const pair = await seedMedia(b, 'staff_photo', { state: 'attached', small: {} });
    const plain = await seedMedia(b, 'staff_photo', { state: 'attached' });
    await withActor(db, ctx(trainer, 'trainer'), (tx) => retireMedia(tx, [pair.id, plain.id]));
    expect((await rowOf(pair.id)).state).toBe('retired');
    expect((await rowOf(pair.smallId!)).state).toBe('retired');
    expect(await retiredAt(pair.smallId!)).toBe(await retiredAt(pair.id));
    expect((await rowOf(plain.id)).state).toBe('retired');
  });

  it('retiring a main row never leaves its small attached: a repeat, an already retired main and a pending small', async () => {
    const pair = await seedMedia(b, 'branch_gallery', { state: 'attached', small: {} });
    await withActor(db, ctx(manager, 'manager'), (tx) => retireMedia(tx, [pair.id]));
    const first = await retiredAt(pair.smallId!);
    await withActor(db, ctx(manager, 'manager'), (tx) => retireMedia(tx, [pair.id]));
    expect(await retiredAt(pair.smallId!)).toBe(first);

    // a small that is not attached is left as it is (only attached rows are retired)
    const half = await seedMedia(b, 'staff_background', { state: 'attached', small: { state: 'pending' } });
    await withActor(db, ctx(trainer, 'trainer'), (tx) => retireMedia(tx, [half.id]));
    expect((await rowOf(half.id)).state).toBe('retired');
    expect((await rowOf(half.smallId!)).state).toBe('pending');
  });
});

describe('toMediaRefs', () => {
  const mem = (): ReturnType<typeof memoryObjectStore> => memoryObjectStore();

  it('signs a main and its small in one call; small_url is null without a small path, and complete counts mains only', async () => {
    const s = mem();
    const withSmall = { id: randomUUID(), object_path: 'a/b/staff_photo/1', small_object_path: 'a/b/staff_photo_small/1', content_type: 'image/png', byte_size: 10 };
    const without = { id: randomUUID(), object_path: 'a/b/staff_photo/2', content_type: 'image/png', byte_size: 10 };
    const nullSmall = { id: randomUUID(), object_path: 'a/b/staff_photo/3', small_object_path: null, content_type: 'image/png', byte_size: 10 };
    const missingSmall = { id: randomUUID(), object_path: 'a/b/staff_photo/4', small_object_path: 'a/b/staff_photo_small/never', content_type: 'image/png', byte_size: 10 };
    for (const p of [withSmall.object_path, without.object_path, nullSmall.object_path, missingSmall.object_path, withSmall.small_object_path]) {
      s.put(p, new Uint8Array([1]), 'image/png');
    }
    const calls: (readonly string[])[] = [];
    const counting = { ...s, signUpload: s.signUpload.bind(s), stat: s.stat.bind(s), remove: s.remove.bind(s), signReads: async (paths: readonly string[], ttl: number) => { calls.push(paths); return s.signReads(paths, ttl); } };
    const { refs, complete } = await toMediaRefs(counting, [withSmall, without, nullSmall, missingSmall]);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual(expect.arrayContaining([withSmall.object_path, withSmall.small_object_path]));
    expect(refs.get(withSmall.id)!.small_url!.startsWith('memory://a/b/staff_photo_small/1?')).toBe(true);
    expect(refs.get(without.id)!.small_url).toBeNull();
    expect(refs.get(nullSmall.id)!.small_url).toBeNull();
    expect(refs.get(missingSmall.id)!.small_url).toBeNull();
    expect(complete).toBe(true);
  });

  it('a main that cannot be signed still makes complete false even when its small can', async () => {
    const s = mem();
    s.put('a/b/staff_photo_small/9', new Uint8Array([1]), 'image/jpeg');
    const row = { id: randomUUID(), object_path: 'a/b/staff_photo/9', small_object_path: 'a/b/staff_photo_small/9', content_type: 'image/png', byte_size: 1 };
    const { refs, complete } = await toMediaRefs(s, [row]);
    expect(refs.has(row.id)).toBe(false);
    expect(complete).toBe(false);
  });

  it('signs every row with one call, 900 s, and returns refs by media id', async () => {
    const s = memoryObjectStore();
    const rows = [
      { id: randomUUID(), object_path: 'a/b/staff_photo/1', content_type: 'image/png', byte_size: 10 },
      { id: randomUUID(), object_path: 'a/b/staff_photo/2', content_type: 'image/jpeg', byte_size: 20 },
    ];
    for (const r of rows) s.put(r.object_path, new Uint8Array([1]), r.content_type);
    let calls = 0;
    const counting = {
      ...s,
      signUpload: s.signUpload.bind(s),
      stat: s.stat.bind(s),
      remove: s.remove.bind(s),
      signReads: async (paths: readonly string[], ttl: number) => {
        calls += 1;
        expect(ttl).toBe(900);
        return s.signReads(paths, ttl);
      },
    };
    const now = new Date('2027-01-03T06:00:00Z');
    const { refs, complete } = await toMediaRefs(counting, rows, now);
    expect(calls).toBe(1);
    expect(complete).toBe(true);
    expect(refs.size).toBe(2);
    expect(refs.get(rows[0]!.id)).toMatchObject({
      media_id: rows[0]!.id,
      content_type: 'image/png',
      byte_size: 10,
      expires_at: '2027-01-03T06:15:00.000Z',
    });
    expect(refs.get(rows[0]!.id)!.url.startsWith('memory://a/b/staff_photo/1?')).toBe(true);
  });

  it('an empty list makes no call and an unsigned (missing) object is left out', async () => {
    const s = memoryObjectStore();
    expect(await toMediaRefs(s, [])).toMatchObject({ complete: true });
    expect((await toMediaRefs(s, [])).refs.size).toBe(0);
    const id = randomUUID();
    s.put('x/y/staff_photo/3', new Uint8Array([1]), 'image/png');
    s.fail(true);
    // Storage down: an empty map and one warning without the path; any other error still throws
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const row = { id, object_path: 'x/y/staff_photo/3', content_type: 'image/png', byte_size: 1 };
      const down = await toMediaRefs(s, [row]);
      expect(down.refs.size).toBe(0);
      expect(down.complete).toBe(false);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]![0])).not.toContain('x/y/staff_photo');
      const broken = { ...s, signReads: async () => Promise.reject(new Error('boom')) };
      await expect(toMediaRefs(broken, [row])).rejects.toThrow('boom');
    } finally {
      warn.mockRestore();
    }
    s.fail(false);
    const { refs, complete } = await toMediaRefs(s, [{ id, object_path: 'never/uploaded', content_type: 'image/png', byte_size: 1 }]);
    expect(refs.has(id)).toBe(false);
    expect(complete).toBe(false);
  });
});

describe('memoryObjectStore.read', () => {
  it('honours maxBytes and fail()', async () => {
    const s = memoryObjectStore();
    s.put('a/b/staff_photo/1', new Uint8Array([1, 2, 3, 4]), 'image/png');
    expect(await s.read('a/b/staff_photo/none', 10)).toBeNull();
    const whole = await s.read('a/b/staff_photo/1', 4);
    expect(whole).toMatchObject({ contentType: 'image/png' });
    expect([...(whole as { bytes: Uint8Array }).bytes]).toEqual([1, 2, 3, 4]);
    expect(await s.read('a/b/staff_photo/1', 3)).toBe('tooLarge');
    s.fail(true);
    await expect(s.read('a/b/staff_photo/1', 10)).rejects.toMatchObject({ code: 'STORAGE_UNAVAILABLE' });
  });
});

describe('disabledObjectStore (STORAGE_MODE unset or disabled)', () => {
  it('every method rejects with STORAGE_UNAVAILABLE', async () => {
    const s = disabledObjectStore();
    const calls = [
      () => s.signUpload('a/b'),
      () => s.stat('a/b'),
      () => s.read('a/b', 1000),
      () => s.signReads(['a/b'], 900),
      () => s.remove(['a/b']),
    ];
    for (const call of calls) await expect(call()).rejects.toMatchObject({ code: 'STORAGE_UNAVAILABLE' });
  });

  it('an app built with it answers an upload request with 503 STORAGE_UNAVAILABLE', async () => {
    const off = testApp({ store: disabledObjectStore() });
    try {
      const res = await off.app.request(`/api/v1/branches/${b.branchId}/media-uploads`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${await tokenFor(trainer)}`,
          'x-acting-role': 'trainer',
          'content-type': 'application/json',
          'idempotency-key': randomUUID(),
        },
        body: JSON.stringify(photo),
      });
      expectProblem({ status: res.status, body: (await res.json()) as Json }, 503, 'STORAGE_UNAVAILABLE');
    } finally {
      await off.db.$client.end({ timeout: 1 });
    }
  });
});
