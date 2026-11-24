import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  seedBranch,
  seedMedia,
  seedMemberActor,
  seedStaffActor,
  type Actor,
  type Branch,
} from '../../../tests/integration/db/support/fixtures.js';
import { ascii, concatBytes, jpegBytes, pngBytes } from '../../../tests/integration/db/support/image-bytes.js';
import { memoryObjectStore, type MemoryObjectStore } from '../src/media/store.js';
import { testApp, tokenFor } from './support/harness.js';
import { rowsOf, uploadPair } from './support/pairs.js';
import { signFailingStore } from './support/stores.js';
import { renderCard, type CardData } from '../src/cards/load.js';

// Plan 16, Task 4: staff profile cards, certificates, hiding and the team list, against the real database and the
// in-memory object store. Review Focus 1 (hidden media never signed), 2 (a fake file never attaches), 5 (revoked grant).

const { app, db, store } = testApp();
let b: Branch;
let manager: Actor;
let receptionist: Actor;
let member: Actor & { memberId: string };
let inactiveMember: Actor & { memberId: string };

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };
type Staff = Actor & { phone: string | null; staffId: string };

beforeAll(async () => {
  b = await seedBranch();
  manager = await seedStaffActor(b, 'manager', { write: true });
  receptionist = await seedStaffActor(b, 'receptionist', { write: true });
  member = await seedMemberActor(b);
  inactiveMember = await seedMemberActor(b);
  await owner`update app.member_records set active = false where id = ${inactiveMember.memberId}`;
}, 120_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

const trainer = (): Promise<Staff> => seedStaffActor(b, 'trainer', { write: true }) as Promise<Staff>;

async function call(
  actor: Actor,
  role: string,
  method: 'GET' | 'PATCH' | 'POST',
  path: string,
  body?: Record<string, unknown>,
  key: string = randomUUID(),
  on: { request: typeof app.request } = app,
): Promise<Res> {
  const headers: Record<string, string> = {
    authorization: `Bearer ${await tokenFor(actor)}`,
    'x-acting-role': role,
  };
  if (method !== 'GET') {
    headers['content-type'] = 'application/json';
    headers['idempotency-key'] = key;
  }
  const res = await on.request(`/api/v1/branches/${b.branchId}${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as Json };
}

const cardPath = (staffId: string): string => `/staff/${staffId}/card`;
const getCard = (viewer: Actor, role: string, staffId: string): Promise<Res> =>
  call(viewer, role, 'GET', cardPath(staffId));
const patchCard = (actor: Actor, role: string, staffId: string, body: Record<string, unknown>): Promise<Res> =>
  call(actor, role, 'PATCH', cardPath(staffId), body);
const team = (viewer: Actor, role: string): Promise<Res> => call(viewer, role, 'GET', '/team');

const expectProblem = (res: Res, status: number, code: string): void => {
  expect({ status: res.status, code: res.body['code'] }).toEqual({ status, code });
};

const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d];
const bytesOf = (head: number[], size: number): Uint8Array => {
  const out = new Uint8Array(size);
  out.set(head);
  return out;
};

/** A pending upload of `purpose` by `actor`, with real-looking bytes in the object store. */
async function upload(
  actor: Actor,
  purpose: 'staff_photo' | 'staff_background' | 'certificate_file' | 'certificate_preview',
  opts: { fake?: boolean; exif?: boolean; into?: MemoryObjectStore } = {},
): Promise<{ id: string; objectPath: string }> {
  const pdf = purpose === 'certificate_file';
  const exif = opts.exif === true;
  const contentType = pdf ? 'application/pdf' : exif ? 'image/jpeg' : 'image/png';
  const m = await seedMedia(b, purpose, { state: 'pending', uploadedBy: actor.accountId, bytes: 3000, contentType });
  const bytes =
    opts.fake === true
      ? bytesOf([0x4d, 0x5a, 0x90, 0x00], 3000)
      : pdf
        ? bytesOf(PDF, 3000)
        : exif
          ? jpegBytes({ segments: [{ marker: 0xe1, payload: concatBytes([ascii('Exif\0\0'), new Uint8Array(20)]) }] })
          : pngBytes();
  (opts.into ?? store).put(m.objectPath, bytes, contentType);
  return { id: m.id, objectPath: m.objectPath };
}

async function addCertificate(actor: Actor, role: string, staffId: string, title: string): Promise<Res> {
  const file = await upload(actor, 'certificate_file');
  const preview = await upload(actor, 'certificate_preview');
  return call(actor, role, 'POST', `${cardPath(staffId)}/certificates`, {
    title,
    file_media_id: file.id,
    preview_media_id: preview.id,
  });
}

const stateOf = async (id: string): Promise<string> =>
  ((await owner`select state from app.media_objects where id = ${id}`)[0] as { state: string }).state;

describe('GET and PATCH /staff/:staff_id/card', () => {
  it('a trainer saves a card with bio, two links and a photo; a member and an inactive member read it', async () => {
    const t = await trainer();
    const photo = await upload(t, 'staff_photo');
    const saved = await patchCard(t, 'trainer', t.staffId, {
      bio: '  Strength coach  ',
      social_links: [
        { platform: 'instagram', url: 'https://www.instagram.com/coach' },
        { platform: 'website', url: 'https://coach.example.com/' },
      ],
      photo_media_id: photo.id,
      expected_version: 0,
    });
    expect(saved.status).toBe(200);
    const card = saved.body['data'].card as Json;
    expect(card).toMatchObject({ staff_id: t.staffId, bio: 'Strength coach', version: 1, roles: ['trainer'] });
    expect(card.photo.url).toContain(photo.objectPath);
    expect(card.social_links).toHaveLength(2);
    expect(await stateOf(photo.id)).toBe('attached');

    for (const [viewer, role] of [
      [member, 'member'],
      [inactiveMember, 'member'],
    ] as const) {
      const read = await getCard(viewer, role, t.staffId);
      expect(read.status).toBe(200);
      const seen = read.body['data'].card as Json;
      expect(seen).toMatchObject({ bio: 'Strength coach', version: 1 });
      expect(seen.photo.url).toContain(photo.objectPath);
      for (const hiddenField of ['phone_visible', 'hidden', 'photo_hidden', 'background_hidden']) {
        expect(seen).not.toHaveProperty(hiddenField);
      }
    }
    const own = (await getCard(t, 'trainer', t.staffId)).body['data'].card as Json;
    expect(own).toMatchObject({ phone_visible: false, hidden: false, photo_hidden: false, background_hidden: false });
  });

  it('a card nobody saved yet reads as an empty card at version 0', async () => {
    const t = await trainer();
    const read = await getCard(member, 'member', t.staffId);
    expect(read.status).toBe(200);
    expect(read.body['data'].card).toMatchObject({
      staff_id: t.staffId,
      bio: null,
      photo: null,
      background: null,
      certificates: [],
      social_links: [],
      phone: null,
      version: 0,
    });
  });

  it('the owner shows the verified phone with a WhatsApp link; a manager cannot switch it on, and can switch it off', async () => {
    const t = await trainer();
    const on = await patchCard(t, 'trainer', t.staffId, { phone_visible: true, expected_version: 0 });
    expect(on.status).toBe(200);
    const digits = t.phone!.replace(/\D/g, '');
    expect(on.body['data'].card.phone).toEqual({ e164: t.phone, whatsapp_url: `https://wa.me/${digits}` });
    expect((await getCard(member, 'member', t.staffId)).body['data'].card.phone.e164).toBe(t.phone);

    const other = await trainer();
    await patchCard(other, 'trainer', other.staffId, { bio: 'x', expected_version: 0 });
    const refused = await patchCard(manager, 'manager', other.staffId, {
      phone_visible: true,
      reason: 'help',
      expected_version: 1,
    });
    expectProblem(refused, 403, 'FORBIDDEN');

    const off = await patchCard(manager, 'manager', t.staffId, { phone_visible: false, reason: 'privacy', expected_version: 1 });
    expect(off.status).toBe(200);
    expect(off.body['data'].card.phone).toBeNull();
    expect((await getCard(member, 'member', t.staffId)).body['data'].card.phone).toBeNull();
  });

  it("a receptionist's card is read by its owner only (others NOT_FOUND) and a trainer cannot edit another trainer's card (FORBIDDEN)", async () => {
    expectProblem(await getCard(member, 'member', receptionist.staffId!), 404, 'NOT_FOUND');
    expectProblem(await getCard(manager, 'manager', receptionist.staffId!), 404, 'NOT_FOUND');
    expectProblem(await getCard(member, 'member', randomUUID()), 404, 'NOT_FOUND');
    expectProblem(await getCard(member, 'member', 'not-a-uuid'), 404, 'NOT_FOUND');
    const a = await trainer();
    const c = await trainer();
    expectProblem(await patchCard(a, 'trainer', c.staffId, { bio: 'mine now', expected_version: 0 }), 403, 'FORBIDDEN');
    const own = await seedStaffActor(b, 'receptionist', { write: true });
    const saved = await patchCard(own, 'receptionist', own.staffId!, { bio: 'x', expected_version: 0 });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body['data'].card.roles).toEqual(['receptionist']);
    expectProblem(await patchCard(member, 'member', c.staffId, { bio: 'x', expected_version: 0 }), 403, 'FORBIDDEN');
  });

  it('a manager editing another trainer\'s bio needs a reason; with one it saves and leaves one audit row without the values', async () => {
    const t = await trainer();
    await patchCard(t, 'trainer', t.staffId, { bio: 'before text', expected_version: 0 });

    const noReason = await patchCard(manager, 'manager', t.staffId, { bio: 'after text', expected_version: 1 });
    expectProblem(noReason, 400, 'INVALID_REQUEST');
    expect(noReason.body['field_errors']).toEqual(expect.arrayContaining([expect.objectContaining({ field: 'reason' })]));

    const done = await patchCard(manager, 'manager', t.staffId, {
      bio: 'after text',
      reason: 'typo fix',
      expected_version: 1,
    });
    expect(done.status).toBe(200);
    expect(done.body['data'].card).toMatchObject({ bio: 'after text', version: 2 });

    const rows = await owner`
      select action, reason, before_redacted, after_redacted, actor_role
      from app.audit_log where action = 'staff_card.update' and subject_id = ${
        (await owner`select id from app.staff_cards where staff_id = ${t.staffId}`)[0]!['id'] as string
      }`;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ reason: 'typo fix', actor_role: 'manager' });
    const dump = JSON.stringify(rows[0]);
    expect(dump).toContain('bio');
    expect(dump).not.toContain('after text');
    expect(dump).not.toContain('before text');

    // the owner's own edits are not audited
    await patchCard(t, 'trainer', t.staffId, { bio: 'owner text', expected_version: 2 });
    const again = await owner`
      select count(*)::int as n from app.audit_log where action = 'staff_card.update' and subject_id = ${
        (await owner`select id from app.staff_cards where staff_id = ${t.staffId}`)[0]!['id'] as string
      }`;
    expect(again[0]!['n']).toBe(1);
  });

  it('a link on a look-alike host is LINK_INVALID with the index, and two links of one platform are INVALID_REQUEST', async () => {
    const t = await trainer();
    const evil = await patchCard(t, 'trainer', t.staffId, {
      social_links: [{ platform: 'instagram', url: 'https://instagram.com.evil.io/x' }],
      expected_version: 0,
    });
    expectProblem(evil, 400, 'LINK_INVALID');
    expect(evil.body['field_errors']).toEqual([expect.objectContaining({ field: 'social_links.0.url' })]);

    const second = await patchCard(t, 'trainer', t.staffId, {
      social_links: [
        { platform: 'website', url: 'https://ok.example.com' },
        { platform: 'instagram', url: 'http://instagram.com/x' },
      ],
      expected_version: 0,
    });
    expectProblem(second, 400, 'LINK_INVALID');
    expect(second.body['field_errors'][0].field).toBe('social_links.1.url');

    const dup = await patchCard(t, 'trainer', t.staffId, {
      social_links: [
        { platform: 'instagram', url: 'https://instagram.com/a' },
        { platform: 'instagram', url: 'https://instagram.com/b' },
      ],
      expected_version: 0,
    });
    expectProblem(dup, 400, 'INVALID_REQUEST');
    expect((await getCard(member, 'member', t.staffId)).body['data'].card.version).toBe(0);
  });

  it('a stale expected_version is VERSION_CONFLICT with current_version; a second create at version 0 loses too', async () => {
    const t = await trainer();
    expect((await patchCard(t, 'trainer', t.staffId, { bio: 'one', expected_version: 0 })).status).toBe(200);
    const stale = await patchCard(t, 'trainer', t.staffId, { bio: 'two', expected_version: 0 });
    expectProblem(stale, 409, 'VERSION_CONFLICT');
    expect(stale.body['current_version']).toBe(1);
    expect((await patchCard(t, 'trainer', t.staffId, { bio: 'two', expected_version: 1 })).body['data'].card.version).toBe(2);
  });

  it('saving a photo whose object carries EXIF answers 400 MEDIA_HAS_METADATA, leaves the card unchanged and the upload pending', async () => {
    const t = await trainer();
    const good = await upload(t, 'staff_photo');
    await patchCard(t, 'trainer', t.staffId, { photo_media_id: good.id, expected_version: 0 });

    const dirty = await upload(t, 'staff_photo', { exif: true });
    expectProblem(await patchCard(t, 'trainer', t.staffId, { photo_media_id: dirty.id, expected_version: 1 }), 400, 'MEDIA_HAS_METADATA');
    const card = (await getCard(member, 'member', t.staffId)).body['data'].card as Json;
    expect(card.photo.media_id).toBe(good.id);
    expect(card.version).toBe(1);
    expect(await stateOf(good.id)).toBe('attached');
    expect(await stateOf(dirty.id)).toBe('pending');
  });

  it('a fake PNG as the photo is MEDIA_INVALID and the card keeps its photo; a missing object is MEDIA_NOT_UPLOADED', async () => {
    const t = await trainer();
    const good = await upload(t, 'staff_photo');
    await patchCard(t, 'trainer', t.staffId, { photo_media_id: good.id, expected_version: 0 });

    const fake = await upload(t, 'staff_photo', { fake: true });
    expectProblem(await patchCard(t, 'trainer', t.staffId, { photo_media_id: fake.id, expected_version: 1 }), 400, 'MEDIA_INVALID');
    const card = (await getCard(member, 'member', t.staffId)).body['data'].card as Json;
    expect(card.photo.media_id).toBe(good.id);
    expect(card.version).toBe(1);
    expect(await stateOf(good.id)).toBe('attached');
    expect(await stateOf(fake.id)).toBe('pending');

    const never = await seedMedia(b, 'staff_photo', { state: 'pending', uploadedBy: t.accountId });
    expectProblem(await patchCard(t, 'trainer', t.staffId, { photo_media_id: never.id, expected_version: 1 }), 409, 'MEDIA_NOT_UPLOADED');

    // another account's pending upload, and a file of another purpose
    const others = await trainer();
    const theirs = await upload(others, 'staff_photo');
    expectProblem(await patchCard(t, 'trainer', t.staffId, { photo_media_id: theirs.id, expected_version: 1 }), 400, 'MEDIA_INVALID');
    const bg = await upload(t, 'staff_background');
    expectProblem(await patchCard(t, 'trainer', t.staffId, { photo_media_id: bg.id, expected_version: 1 }), 400, 'MEDIA_INVALID');
    expectProblem(await patchCard(t, 'trainer', t.staffId, { photo_media_id: randomUUID(), expected_version: 1 }), 400, 'MEDIA_INVALID');
  });

  it('replacing the photo retires the old file; clearing a stored photo is 403 FORBIDDEN and keeps it', async () => {
    const t = await trainer();
    const first = await upload(t, 'staff_photo');
    await patchCard(t, 'trainer', t.staffId, { photo_media_id: first.id, expected_version: 0 });
    const second = await upload(t, 'staff_photo');
    const replaced = await patchCard(t, 'trainer', t.staffId, { photo_media_id: second.id, expected_version: 1 });
    expect(replaced.body['data'].card.photo.media_id).toBe(second.id);
    expect(await stateOf(first.id)).toBe('retired');
    expectProblem(await patchCard(t, 'trainer', t.staffId, { photo_media_id: null, expected_version: 2 }), 403, 'FORBIDDEN');
    const card = (await getCard(t, 'trainer', t.staffId)).body['data'].card as Json;
    expect(card.photo.media_id).toBe(second.id);
    expect(card.version).toBe(2);
    expect(await stateOf(second.id)).toBe('attached');
  });

  it("a manager clearing a trainer's stored photo with a reason is 403 FORBIDDEN and writes no audit row", async () => {
    const t = await trainer();
    const photo = await upload(t, 'staff_photo');
    expect((await patchCard(t, 'trainer', t.staffId, { photo_media_id: photo.id, expected_version: 0 })).status).toBe(200);
    const cardId = (await owner`select id from app.staff_cards where staff_id = ${t.staffId}`)[0]!['id'] as string;
    const auditRows = async (): Promise<number> =>
      Number((await owner`select count(*)::int as n from app.audit_log where subject_id = ${cardId}`)[0]!['n']);
    const before = await auditRows();
    expectProblem(
      await patchCard(manager, 'manager', t.staffId, { photo_media_id: null, reason: 'remove it', expected_version: 1 }),
      403,
      'FORBIDDEN',
    );
    expect(await auditRows()).toBe(before);
    const card = (await getCard(t, 'trainer', t.staffId)).body['data'].card as Json;
    expect(card.photo.media_id).toBe(photo.id);
    expect(card.version).toBe(1);
    expect(await stateOf(photo.id)).toBe('attached');
  });

  it('photo_media_id null on a card with no photo is a no-op 200 at the same version', async () => {
    const t = await trainer();
    expect((await patchCard(t, 'trainer', t.staffId, { bio: 'Coach', expected_version: 0 })).status).toBe(200);
    const res = await patchCard(t, 'trainer', t.staffId, { photo_media_id: null, expected_version: 1 });
    expect(res.status).toBe(200);
    expect(res.body['data'].card.photo).toBeNull();
    expect(res.body['data'].card.version).toBe(1);
  });

  it('the same media id sent again with the new version and a fresh key is 200, nothing retired, version unchanged', async () => {
    const t = await trainer();
    const photo = await upload(t, 'staff_photo');
    expect((await patchCard(t, 'trainer', t.staffId, { photo_media_id: photo.id, expected_version: 0 })).status).toBe(200);
    const again = await patchCard(t, 'trainer', t.staffId, { photo_media_id: photo.id, expected_version: 1 });
    expect(again.status).toBe(200);
    expect(again.body['data'].card.photo.media_id).toBe(photo.id);
    expect(again.body['data'].card.version).toBe(1);
    expect(await stateOf(photo.id)).toBe('attached');
    // a replay with the same Idempotency-Key returns the stored card
    const key = randomUUID();
    const body = { bio: 'Replay', expected_version: 1 };
    const first = await call(t, 'trainer', 'PATCH', cardPath(t.staffId), body, key);
    const replay = await call(t, 'trainer', 'PATCH', cardPath(t.staffId), body, key);
    expect(first.status).toBe(200);
    // the card is rendered (and its links signed) again, so compare what the save decided, not the signatures
    expect(replay.status).toBe(200);
    expect(replay.body['data'].operation_id).toBe(first.body['data'].operation_id);
    expect(replay.body['data'].card.version).toBe(first.body['data'].card.version);
    expect(replay.body['data'].card.photo.media_id).toBe(photo.id);
  });

  it('a storage outage while checking an upload is STORAGE_UNAVAILABLE and the card is unchanged', async () => {
    const t = await trainer();
    const photo = await upload(t, 'staff_photo');
    store.fail(true);
    try {
      expectProblem(await patchCard(t, 'trainer', t.staffId, { photo_media_id: photo.id, expected_version: 0 }), 503, 'STORAGE_UNAVAILABLE');
    } finally {
      store.fail(false);
    }
    expect((await getCard(member, 'member', t.staffId)).body['data'].card.version).toBe(0);
  });
});

describe('small versions (D429)', () => {
  const hideTarget = (staffId: string, body: Record<string, unknown>): Promise<Res> =>
    call(manager, 'manager', 'POST', `${cardPath(staffId)}/visibility`, body);
  const retiredAt = async (id: string): Promise<string> =>
    String((await owner`select retired_at::text as t from app.media_objects where id = ${id}`)[0]!['t']);

  it('saving a photo attaches it and its small; card, team list and member reads carry small_url', async () => {
    const t = await trainer();
    const p = await uploadPair(app, store, b, t, 'trainer', 'staff_photo');
    const saved = await patchCard(t, 'trainer', t.staffId, { photo_media_id: p.id, expected_version: 0 });
    expect(saved.status).toBe(200);
    expect(await stateOf(p.id)).toBe('attached');
    expect(await stateOf(p.smallId)).toBe('attached');
    const seenBy = (card: Json): void => {
      expect(card.photo.url).toContain(p.objectPath);
      expect(card.photo.small_url).toContain(p.smallObjectPath);
      expect(card.photo.small_url).not.toBe(card.photo.url);
      expect(card.photo).not.toHaveProperty('small_media_id');
    };
    seenBy(saved.body['data'].card);
    seenBy((await getCard(member, 'member', t.staffId)).body['data'].card);
    seenBy((await getCard(inactiveMember, 'member', t.staffId)).body['data'].card);
    seenBy((await getCard(t, 'trainer', t.staffId)).body['data'].card);
    const item = (await team(member, 'member')).body['data'].find((m: Json) => m.staff_id === t.staffId);
    expect(item.photo.small_url).toContain(p.smallObjectPath);
    expect(item.photo.url).toContain(p.objectPath);
  });

  it('a staff background carries its small too', async () => {
    const t = await trainer();
    const bg = await uploadPair(app, store, b, t, 'trainer', 'staff_background');
    const saved = await patchCard(t, 'trainer', t.staffId, { background_media_id: bg.id, expected_version: 0 });
    expect(saved.status).toBe(200);
    expect(saved.body['data'].card.background.small_url).toContain(bg.smallObjectPath);
    expect(await stateOf(bg.smallId)).toBe('attached');
  });

  it('an upload without small still saves and reads small_url null', async () => {
    const t = await trainer();
    const photo = await upload(t, 'staff_photo');
    const saved = await patchCard(t, 'trainer', t.staffId, { photo_media_id: photo.id, expected_version: 0 });
    expect(saved.status).toBe(200);
    expect(saved.body['data'].card.photo.small_url).toBeNull();
    expect((await getCard(member, 'member', t.staffId)).body['data'].card.photo.small_url).toBeNull();
    const item = (await team(member, 'member')).body['data'].find((m: Json) => m.staff_id === t.staffId);
    expect(item.photo.small_url).toBeNull();
  });

  it('replacing a photo retires it and its small at the same retired_at', async () => {
    const t = await trainer();
    const first = await uploadPair(app, store, b, t, 'trainer', 'staff_photo');
    await patchCard(t, 'trainer', t.staffId, { photo_media_id: first.id, expected_version: 0 });
    const second = await uploadPair(app, store, b, t, 'trainer', 'staff_photo');
    const replaced = await patchCard(t, 'trainer', t.staffId, { photo_media_id: second.id, expected_version: 1 });
    expect(replaced.status).toBe(200);
    expect(replaced.body['data'].card.photo.small_url).toContain(second.smallObjectPath);
    expect(await stateOf(first.id)).toBe('retired');
    expect(await stateOf(first.smallId)).toBe('retired');
    expect(await retiredAt(first.smallId)).toBe(await retiredAt(first.id));
    expect(await stateOf(second.smallId)).toBe('attached');
  });

  it.each([
    ['the main object', { putMain: false }],
    ['the small object', { putSmall: false }],
    ['both objects', { putMain: false, putSmall: false }],
  ])('a save whose main or small object is missing is MEDIA_NOT_UPLOADED and leaves both pending: %s', async (_name, opts) => {
    const t = await trainer();
    const good = await uploadPair(app, store, b, t, 'trainer', 'staff_photo');
    await patchCard(t, 'trainer', t.staffId, { photo_media_id: good.id, expected_version: 0 });
    const half = await uploadPair(app, store, b, t, 'trainer', 'staff_photo', opts);
    expectProblem(await patchCard(t, 'trainer', t.staffId, { photo_media_id: half.id, expected_version: 1 }), 409, 'MEDIA_NOT_UPLOADED');
    expect(await stateOf(half.id)).toBe('pending');
    expect(await stateOf(half.smallId)).toBe('pending');
    // the card keeps its photo, and the pair it had stays attached
    const card = (await getCard(member, 'member', t.staffId)).body['data'].card as Json;
    expect(card).toMatchObject({ version: 1 });
    expect(card.photo.media_id).toBe(good.id);
    expect(await stateOf(good.id)).toBe('attached');
    expect(await stateOf(good.smallId)).toBe('attached');
  });

  it('a small with metadata or an edge over 480 px refuses the save and leaves both pending', async () => {
    const t = await trainer();
    const dirty = await uploadPair(app, store, b, t, 'trainer', 'staff_photo', {
      smallBytes: jpegBytes({ width: 48, height: 36, segments: [{ marker: 0xe1, payload: concatBytes([ascii('Exif\0\0'), new Uint8Array(8)]) }] }),
    });
    expectProblem(await patchCard(t, 'trainer', t.staffId, { photo_media_id: dirty.id, expected_version: 0 }), 400, 'MEDIA_HAS_METADATA');
    const wide = await uploadPair(app, store, b, t, 'trainer', 'staff_photo', { smallBytes: jpegBytes({ width: 481, height: 100 }) });
    expectProblem(await patchCard(t, 'trainer', t.staffId, { photo_media_id: wide.id, expected_version: 0 }), 400, 'MEDIA_INVALID');
    for (const x of [dirty, wide]) {
      expect(await stateOf(x.id)).toBe('pending');
      expect(await stateOf(x.smallId)).toBe('pending');
    }
    expect((await getCard(member, 'member', t.staffId)).body['data'].card.version).toBe(0);
  });

  it('a main whose small was uploaded by another account, or is not pending, is MEDIA_INVALID and nothing attaches', async () => {
    const t = await trainer();
    const other = await trainer();
    const foreign = await uploadPair(app, store, b, t, 'trainer', 'staff_photo');
    await owner`update app.media_objects set uploaded_by_account_id = ${other.accountId} where id = ${foreign.smallId}`;
    expectProblem(await patchCard(t, 'trainer', t.staffId, { photo_media_id: foreign.id, expected_version: 0 }), 400, 'MEDIA_INVALID');

    const gone = await uploadPair(app, store, b, t, 'trainer', 'staff_photo');
    await owner`update app.media_objects set state = 'retired', byte_size = 100, attached_at = now(), retired_at = now() where id = ${gone.smallId}`;
    expectProblem(await patchCard(t, 'trainer', t.staffId, { photo_media_id: gone.id, expected_version: 0 }), 400, 'MEDIA_INVALID');

    expect(await stateOf(foreign.id)).toBe('pending');
    expect(await stateOf(gone.id)).toBe('pending');
    expect(await stateOf(foreign.smallId)).toBe('pending');
  });

  it('a client cannot name the small: a small id as the photo is MEDIA_INVALID and an extra field is INVALID_REQUEST', async () => {
    const t = await trainer();
    const p = await uploadPair(app, store, b, t, 'trainer', 'staff_photo');
    expectProblem(await patchCard(t, 'trainer', t.staffId, { photo_media_id: p.smallId, expected_version: 0 }), 400, 'MEDIA_INVALID');
    const swapped = await patchCard(t, 'trainer', t.staffId, { photo_media_id: p.id, small_media_id: randomUUID(), expected_version: 0 });
    expectProblem(swapped, 400, 'INVALID_REQUEST');
    // a plain upload of the same purpose is not given the other pair's small
    const plain = await upload(t, 'staff_photo');
    const saved = await patchCard(t, 'trainer', t.staffId, { photo_media_id: plain.id, expected_version: 0 });
    expect(saved.body['data'].card.photo.small_url).toBeNull();
    expect(await stateOf(p.smallId)).toBe('pending');
  });

  it('a hidden photo gives a member neither url nor small_url', async () => {
    const t = await trainer();
    const p = await uploadPair(app, store, b, t, 'trainer', 'staff_photo');
    await patchCard(t, 'trainer', t.staffId, { bio: 'bio', photo_media_id: p.id, expected_version: 0 });
    expect((await hideTarget(t.staffId, { target: 'photo', hidden: true, reason: 'r', expected_version: 1 })).status).toBe(200);

    const seen = await getCard(member, 'member', t.staffId);
    expect(seen.body['data'].card.photo).toBeNull();
    const dump = JSON.stringify(seen.body);
    for (const secret of [p.id, p.smallId, p.objectPath, p.smallObjectPath]) expect(dump).not.toContain(secret);
    const asTeam = (await team(member, 'member')).body['data'].find((m: Json) => m.staff_id === t.staffId);
    expect(asTeam.photo).toBeNull();
    expect(JSON.stringify(asTeam)).not.toContain(p.smallObjectPath);

    // the owner and a manager still see both
    const mine = (await getCard(t, 'trainer', t.staffId)).body['data'].card as Json;
    expect(mine.photo.small_url).toContain(p.smallObjectPath);
    expect((await getCard(manager, 'manager', t.staffId)).body['data'].card.photo.small_url).toContain(p.smallObjectPath);
  });

  it('renderCard of a stored row without small_object_path gives small_url null', async () => {
    const path = `x/y/staff_photo/${randomUUID()}`;
    store.put(path, new Uint8Array([1]), 'image/png');
    const id = randomUUID();
    const data = {
      staffId: randomUUID(),
      displayName: 'Stored',
      roles: ['trainer'],
      access: { privileged: false, isOwner: false, viewerStaffId: null },
      row: null,
      certificates: [],
      // a row stored before D429: the key is absent altogether
      photo: { id, object_path: path, content_type: 'image/png', byte_size: 1 },
      background: null,
      phone: null,
    } as unknown as CardData;
    const card = await renderCard(store, data);
    expect(card.photo).toMatchObject({ media_id: id, small_url: null });
    expect(card.photo!.url).toContain(path);
  });

  it('retiring a main row never leaves its small attached: photo replaced, photo clear refused, background replaced and cleared and certificate paths', async () => {
    const t = await trainer();
    const ph1 = await uploadPair(app, store, b, t, 'trainer', 'staff_photo');
    const bg1 = await uploadPair(app, store, b, t, 'trainer', 'staff_background');
    expect((await patchCard(t, 'trainer', t.staffId, { photo_media_id: ph1.id, background_media_id: bg1.id, expected_version: 0 })).status).toBe(200);
    const ph2 = await uploadPair(app, store, b, t, 'trainer', 'staff_photo');
    const bg2 = await uploadPair(app, store, b, t, 'trainer', 'staff_background');
    // photo replaced and background replaced in one save
    expect((await patchCard(t, 'trainer', t.staffId, { photo_media_id: ph2.id, background_media_id: bg2.id, expected_version: 1 })).status).toBe(200);
    for (const old of [ph1, bg1]) {
      const rows = await rowsOf(old.id, old.smallId);
      const m = rows.find((x) => x.id === old.id)!;
      const s = rows.find((x) => x.id === old.smallId)!;
      expect([m.state, s.state]).toEqual(['retired', 'retired']);
      expect(String(s.retired_at)).toBe(String(m.retired_at));
    }
    for (const live of [ph2, bg2]) expect((await rowsOf(live.id, live.smallId)).map((r) => r.state)).toEqual(['attached', 'attached']);
    // photo cleared: refused, the pair stays attached
    expectProblem(await patchCard(t, 'trainer', t.staffId, { photo_media_id: null, expected_version: 2 }), 403, 'FORBIDDEN');
    expect((await rowsOf(ph2.id, ph2.smallId)).map((r) => r.state)).toEqual(['attached', 'attached']);
    // background cleared
    expect((await patchCard(t, 'trainer', t.staffId, { background_media_id: null, expected_version: 2 })).body['data'].card.background).toBeNull();
    expect((await rowsOf(bg2.id, bg2.smallId)).map((r) => r.state)).toEqual(['retired', 'retired']);

    // certificate files have no small and retire as before
    const c = await addCertificate(t, 'trainer', t.staffId, 'CPT');
    const cert = c.body['data'].certificate as Json;
    const files = await owner`select file_media_id::text as f, preview_media_id::text as p from app.staff_certificates where id = ${cert.id}`;
    const ids = [files[0]!['f'] as string, files[0]!['p'] as string];
    expect((await rowsOf(...ids)).map((r) => r.small_media_id)).toEqual([null, null]);
    const removed = await call(t, 'trainer', 'POST', `${cardPath(t.staffId)}/certificates/${cert.id}/remove`, { expected_version: cert.version });
    expect(removed.status).toBe(200);
    expect((await rowsOf(...ids)).map((r) => r.state)).toEqual(['retired', 'retired']);
  });

  it('two saves of the same pair at once attach it once and the loser is refused cleanly', async () => {
    // A manager's one upload offered to two trainers' cards at the same time, photo and background both, so the two
    // saves need the same four rows. Whoever locks first attaches them; the other finds them attached and is refused
    // MEDIA_INVALID with its card unchanged. Rows are locked in id order, so neither save can deadlock (no 500).
    for (let round = 0; round < 3; round += 1) {
      const a = await trainer();
      const c = await trainer();
      const photo = await uploadPair(app, store, b, manager, 'manager', 'staff_photo');
      const bg = await uploadPair(app, store, b, manager, 'manager', 'staff_background');
      const body = (version: number) => ({ photo_media_id: photo.id, background_media_id: bg.id, reason: 'race', expected_version: version });
      const results = await Promise.all([
        patchCard(manager, 'manager', a.staffId, body(0)),
        patchCard(manager, 'manager', c.staffId, body(0)),
      ]);
      const statuses = results.map((r) => r.status).sort();
      expect(statuses).toEqual([200, 400]);
      const loser = results.find((r) => r.status === 400)!;
      expect(loser.body['code']).toBe('MEDIA_INVALID');
      expect((await rowsOf(photo.id, photo.smallId, bg.id, bg.smallId)).map((r) => r.state)).toEqual(['attached', 'attached', 'attached', 'attached']);
      const owners = await owner`
        select count(*)::int as n from app.staff_cards where photo_media_id = ${photo.id} or background_media_id = ${bg.id}`;
      expect(owners[0]!['n']).toBe(1);
    }
  }, 60_000);
});

describe('certificates', () => {
  it('adds a PDF with a PNG preview (201), lists it with both URLs, and a read-only reader sees it', async () => {
    const t = await trainer();
    const added = await addCertificate(t, 'trainer', t.staffId, 'CPT');
    expect(added.status).toBe(201);
    const { certificate, card } = added.body['data'] as Json;
    expect(certificate).toMatchObject({ title: 'CPT', position: 1 });
    expect(certificate.file.url).toContain('certificate_file');
    expect(certificate.preview.url).toContain('certificate_preview');
    expect(card.certificates).toHaveLength(1);
    // the card did not exist: it was created
    expect(card).toMatchObject({ staff_id: t.staffId });
    const read = (await getCard(member, 'member', t.staffId)).body['data'].card as Json;
    expect(read.certificates[0].file.content_type).toBe('application/pdf');
    expect(read.certificates[0].preview.content_type).toBe('image/png');
  });

  it('the 13th live certificate is CERTIFICATE_LIMIT', async () => {
    const t = await trainer();
    for (let i = 1; i <= 12; i += 1) {
      expect((await addCertificate(t, 'trainer', t.staffId, `C${i}`)).status).toBe(201);
    }
    expectProblem(await addCertificate(t, 'trainer', t.staffId, 'C13'), 409, 'CERTIFICATE_LIMIT');
    const card = (await getCard(t, 'trainer', t.staffId)).body['data'].card as Json;
    expect(card.certificates.map((c: Json) => c.position)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  }, 60_000);

  it('moving #3 to position 1 renumbers to 1..n; removing one leaves no gap and retires both files', async () => {
    const t = await trainer();
    const ids: string[] = [];
    for (const title of ['A', 'B', 'C', 'D']) {
      const r = await addCertificate(t, 'trainer', t.staffId, title);
      ids.push(r.body['data'].certificate.id);
    }
    const moved = await call(t, 'trainer', 'PATCH', `${cardPath(t.staffId)}/certificates/${ids[2]}`, { position: 1, expected_version: 1 });
    expect(moved.status).toBe(200);
    const order = (c: Json): string[] => c.certificates.map((x: Json) => `${x.title}${x.position}`);
    expect(order(moved.body['data'].card)).toEqual(['C1', 'A2', 'B3', 'D4']);

    const stale = await call(t, 'trainer', 'PATCH', `${cardPath(t.staffId)}/certificates/${ids[2]}`, { title: 'C2', expected_version: 1 });
    expectProblem(stale, 409, 'VERSION_CONFLICT');
    const titled = await call(t, 'trainer', 'PATCH', `${cardPath(t.staffId)}/certificates/${ids[0]}`, { title: 'A+', expected_version: 2 });
    expect(order(titled.body['data'].card)).toEqual(['C1', 'A+2', 'B3', 'D4']);

    const media = await owner`select file_media_id::text as f, preview_media_id::text as p from app.staff_certificates where id = ${ids[1]!}`;
    const removed = await call(t, 'trainer', 'POST', `${cardPath(t.staffId)}/certificates/${ids[1]}/remove`, { expected_version: 2 });
    expect(removed.status).toBe(200);
    expect(order(removed.body['data'].card)).toEqual(['C1', 'A+2', 'D3']);
    expect(await stateOf(media[0]!['f'] as string)).toBe('retired');
    expect(await stateOf(media[0]!['p'] as string)).toBe('retired');
    expectProblem(
      await call(t, 'trainer', 'POST', `${cardPath(t.staffId)}/certificates/${ids[1]}/remove`, { expected_version: 3 }),
      404,
      'NOT_FOUND',
    );
  });

  it('a manager removing from another\'s card needs a reason and is audited; a trainer cannot add to another\'s card', async () => {
    const t = await trainer();
    const other = await trainer();
    const added = await addCertificate(t, 'trainer', t.staffId, 'Mine');
    const id = added.body['data'].certificate.id as string;
    expectProblem(await addCertificate(other, 'trainer', t.staffId, 'Theirs'), 403, 'FORBIDDEN');

    const noReason = await call(manager, 'manager', 'POST', `${cardPath(t.staffId)}/certificates/${id}/remove`, { expected_version: 1 });
    expectProblem(noReason, 400, 'INVALID_REQUEST');
    const done = await call(manager, 'manager', 'POST', `${cardPath(t.staffId)}/certificates/${id}/remove`, {
      expected_version: 1,
      reason: 'expired licence',
    });
    expect(done.status).toBe(200);
    const rows = await owner`select count(*)::int as n from app.audit_log where action = 'staff_certificate.remove' and reason = 'expired licence' and subject_id = ${(await owner`select id from app.staff_cards where staff_id = ${t.staffId}`)[0]!['id'] as string}`;
    expect(rows[0]!['n']).toBe(1);
  });

  it('a file that is not a PDF or image, or an upload of the wrong purpose, never attaches', async () => {
    const t = await trainer();
    const fake = await upload(t, 'certificate_file', { fake: true });
    const preview = await upload(t, 'certificate_preview');
    const bad = await call(t, 'trainer', 'POST', `${cardPath(t.staffId)}/certificates`, {
      title: 'x',
      file_media_id: fake.id,
      preview_media_id: preview.id,
    });
    expectProblem(bad, 400, 'MEDIA_INVALID');
    expect(await stateOf(preview.id)).toBe('pending');
    const swapped = await call(t, 'trainer', 'POST', `${cardPath(t.staffId)}/certificates`, {
      title: 'x',
      file_media_id: preview.id,
      preview_media_id: preview.id,
    });
    expectProblem(swapped, 400, 'MEDIA_INVALID');
  });
});

describe('hiding (Review Focus 1)', () => {
  const hide = (actor: Actor, role: string, staffId: string, body: Record<string, unknown>): Promise<Res> =>
    call(actor, role, 'POST', `${cardPath(staffId)}/visibility`, body);

  it('only a manager hides; the target and certificate id must go together', async () => {
    const t = await trainer();
    await patchCard(t, 'trainer', t.staffId, { bio: 'b', expected_version: 0 });
    expectProblem(await hide(t, 'trainer', t.staffId, { target: 'card', hidden: true, reason: 'r', expected_version: 1 }), 403, 'FORBIDDEN');
    expectProblem(await hide(receptionist, 'receptionist', t.staffId, { target: 'card', hidden: true, reason: 'r', expected_version: 1 }), 403, 'FORBIDDEN');
    expectProblem(await hide(manager, 'manager', t.staffId, { target: 'card', hidden: true, expected_version: 1 }), 400, 'INVALID_REQUEST');
    expectProblem(await hide(manager, 'manager', t.staffId, { target: 'certificate', hidden: true, reason: 'r', expected_version: 1 }), 400, 'INVALID_REQUEST');
    expectProblem(await hide(manager, 'manager', t.staffId, { target: 'photo', hidden: true, reason: 'r', expected_version: 9 }), 409, 'VERSION_CONFLICT');
  });

  it('a hidden photo is null for a member with no URL for that file anywhere in the body; the owner sees photo_hidden', async () => {
    const t = await trainer();
    const photo = await upload(t, 'staff_photo');
    await patchCard(t, 'trainer', t.staffId, { bio: 'bio', photo_media_id: photo.id, expected_version: 0 });
    const hidden = await hide(manager, 'manager', t.staffId, { target: 'photo', hidden: true, reason: 'inappropriate', expected_version: 1 });
    expect(hidden.status).toBe(200);
    expect(hidden.body['data'].card.photo_hidden).toBe(true);

    const seen = await getCard(member, 'member', t.staffId);
    expect(seen.body['data'].card.photo).toBeNull();
    const dump = JSON.stringify(seen.body);
    expect(dump).not.toContain(photo.id);
    expect(dump).not.toContain(photo.objectPath);
    const asTeam = (await team(member, 'member')).body['data'].find((m: Json) => m.staff_id === t.staffId);
    expect(asTeam.photo).toBeNull();
    expect(JSON.stringify(asTeam)).not.toContain(photo.id);

    const mine = (await getCard(t, 'trainer', t.staffId)).body['data'].card as Json;
    expect(mine).toMatchObject({ photo_hidden: true });
    expect(mine.photo.url).toContain(photo.objectPath);
    const theirs = (await getCard(manager, 'manager', t.staffId)).body['data'].card as Json;
    expect(theirs.photo_hidden).toBe(true);

    // audited with the target
    const rows = await owner`select after_redacted, reason from app.audit_log where action = 'staff_card.hide' and reason = 'inappropriate' and subject_id = ${(await owner`select id from app.staff_cards where staff_id = ${t.staffId}`)[0]!['id'] as string}`;
    expect(rows).toHaveLength(1);
    expect(rows[0]!['after_redacted']).toMatchObject({ target: 'photo' });

    // the owner replaces the hidden photo: the new one shows and is no longer hidden
    const fresh = await upload(t, 'staff_photo');
    const replaced = await patchCard(t, 'trainer', t.staffId, { photo_media_id: fresh.id, expected_version: 2 });
    expect(replaced.status).toBe(200);
    expect(replaced.body['data'].card.photo_hidden).toBe(false);
    expect((await getCard(member, 'member', t.staffId)).body['data'].card.photo.media_id).toBe(fresh.id);

    // the manager unhides, and hides the (new) photo again
    const again = await hide(manager, 'manager', t.staffId, { target: 'photo', hidden: true, reason: 'again', expected_version: 3 });
    expect(again.body['data'].card.photo_hidden).toBe(true);
    const un = await hide(manager, 'manager', t.staffId, { target: 'photo', hidden: false, reason: 'ok now', expected_version: 4 });
    expect(un.body['data'].card.photo_hidden).toBe(false);
    expect(await owner`select 1 from app.audit_log where action = 'staff_card.unhide' and reason = 'ok now' and subject_id = ${(await owner`select id from app.staff_cards where staff_id = ${t.staffId}`)[0]!['id'] as string}`).toHaveLength(1);
  });

  it('the team list marks hidden cards and hidden photos for a manager and for the owner only', async () => {
    const a = await trainer();
    const b = await trainer();
    const c = await trainer();
    const d = await trainer(); // another trainer, with no card of their own
    const photoA = await upload(a, 'staff_photo');
    const photoC = await upload(c, 'staff_photo');
    await patchCard(a, 'trainer', a.staffId, { bio: 'a', photo_media_id: photoA.id, expected_version: 0 });
    await patchCard(b, 'trainer', b.staffId, { bio: 'b', expected_version: 0 });
    await patchCard(c, 'trainer', c.staffId, { bio: 'c', photo_media_id: photoC.id, expected_version: 0 });
    expect((await hide(manager, 'manager', a.staffId, { target: 'photo', hidden: true, reason: 'r', expected_version: 1 })).status).toBe(200);
    expect((await hide(manager, 'manager', b.staffId, { target: 'card', hidden: true, reason: 'r', expected_version: 1 })).status).toBe(200);

    const row = (res: Res, id: string): Json | undefined => (res.body['data'] as Json[]).find((m) => m.staff_id === id);
    const marks = (m: Json | undefined) => (m === undefined ? undefined : { hidden: m.hidden, photo_hidden: m.photo_hidden });

    const asManager = await team(manager, 'manager');
    expect(marks(row(asManager, a.staffId))).toEqual({ hidden: false, photo_hidden: true });
    expect(marks(row(asManager, b.staffId))).toEqual({ hidden: true, photo_hidden: false });
    expect(marks(row(asManager, c.staffId))).toEqual({ hidden: false, photo_hidden: false });

    // The owner sees the marks on their own row only; the hidden card of another trainer is not in the list at all.
    const asOwner = await team(a, 'trainer');
    expect(marks(row(asOwner, a.staffId))).toEqual({ hidden: false, photo_hidden: true });
    expect(row(asOwner, b.staffId)).toBeUndefined();
    expect(Object.keys(row(asOwner, c.staffId)!)).not.toContain('hidden');
    expect(Object.keys(row(asOwner, c.staffId)!)).not.toContain('photo_hidden');

    // Everyone else gets rows without either key, no hidden card and no hidden photo.
    for (const [viewer, role] of [[member, 'member'], [d, 'trainer'], [receptionist, 'receptionist']] as const) {
      const res = await team(viewer, role);
      expect(row(res, b.staffId), `${role} sees no hidden card`).toBeUndefined();
      for (const m of res.body['data'] as Json[]) {
        if (m.staff_id === viewer.staffId) continue; // a person's own row is theirs to see marked
        expect(Object.keys(m), `${role} ${m.staff_id}`).not.toContain('hidden');
        expect(Object.keys(m), `${role} ${m.staff_id}`).not.toContain('photo_hidden');
      }
      expect(row(res, a.staffId)!.photo, `${role} sees no hidden photo`).toBeNull();
      expect(JSON.stringify(res.body)).not.toContain(photoA.id);
    }
  });

  it('a hidden background and a hidden certificate are left out for a member', async () => {
    const t = await trainer();
    const bg = await upload(t, 'staff_background');
    await patchCard(t, 'trainer', t.staffId, { background_media_id: bg.id, expected_version: 0 });
    const cert = await addCertificate(t, 'trainer', t.staffId, 'Hide me');
    await addCertificate(t, 'trainer', t.staffId, 'Keep me');
    const certId = cert.body['data'].certificate.id as string;
    const certFile = (await owner`select o.object_path from app.staff_certificates c join app.media_objects o on o.id = c.file_media_id where c.id = ${certId}`)[0]!['object_path'] as string;

    expect((await hide(manager, 'manager', t.staffId, { target: 'background', hidden: true, reason: 'r', expected_version: 1 })).status).toBe(200);
    expect(
      (await hide(manager, 'manager', t.staffId, { target: 'certificate', certificate_id: certId, hidden: true, reason: 'r2', expected_version: 1 })).status,
    ).toBe(200);

    const seen = await getCard(member, 'member', t.staffId);
    const card = seen.body['data'].card as Json;
    expect(card.background).toBeNull();
    expect(card.certificates.map((c: Json) => `${c.title}${c.position}`)).toEqual(['Keep me1']);
    const dump = JSON.stringify(seen.body);
    expect(dump).not.toContain(bg.id);
    expect(dump).not.toContain(certFile);
    expect(dump).not.toContain(certId);

    const mine = (await getCard(t, 'trainer', t.staffId)).body['data'].card as Json;
    expect(mine.background_hidden).toBe(true);
    expect(mine.certificates.map((c: Json) => `${c.title}${c.position}${c.hidden}`)).toEqual(['Hide me1true', 'Keep me2false']);
    expect(mine.certificates[0].file.url).toContain(certFile);
  });

  it('a hidden card is NOT_FOUND for a member, gone from the team list, and still readable by the owner and a manager', async () => {
    const t = await trainer();
    await patchCard(t, 'trainer', t.staffId, { bio: 'visible', expected_version: 0 });
    expect((await team(member, 'member')).body['data'].map((m: Json) => m.staff_id)).toContain(t.staffId);

    expect((await hide(manager, 'manager', t.staffId, { target: 'card', hidden: true, reason: 'review', expected_version: 1 })).status).toBe(200);
    expectProblem(await getCard(member, 'member', t.staffId), 404, 'NOT_FOUND');
    expectProblem(await getCard(inactiveMember, 'member', t.staffId), 404, 'NOT_FOUND');
    expectProblem(await getCard(receptionist, 'receptionist', t.staffId), 404, 'NOT_FOUND');
    expect((await team(member, 'member')).body['data'].map((m: Json) => m.staff_id)).not.toContain(t.staffId);
    expect((await team(receptionist, 'receptionist')).body['data'].map((m: Json) => m.staff_id)).not.toContain(t.staffId);

    const own = await getCard(t, 'trainer', t.staffId);
    expect(own.body['data'].card).toMatchObject({ hidden: true, bio: 'visible' });
    expect((await getCard(manager, 'manager', t.staffId)).body['data'].card.hidden).toBe(true);
    expect((await team(t, 'trainer')).body['data'].map((m: Json) => m.staff_id)).toContain(t.staffId);
    expect((await team(manager, 'manager')).body['data'].map((m: Json) => m.staff_id)).toContain(t.staffId);

    expect((await hide(manager, 'manager', t.staffId, { target: 'card', hidden: false, reason: 'fine', expected_version: 2 })).status).toBe(200);
    expect((await getCard(member, 'member', t.staffId)).status).toBe(200);
  });
});

describe('GET /me/card (plan 17, ruling 1)', () => {
  it('GET /me/card returns the owner view for a trainer acting as manager', async () => {
    const t = await trainer();
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${b.orgId}, ${b.branchId}, ${t.staffId}, 'manager', true, true)`;
    const saved = await patchCard(t, 'trainer', t.staffId, { bio: 'mine', expected_version: 0 });
    expect(saved.status).toBe(200);
    const res = await call(t, 'manager', 'GET', '/me/card');
    expect(res.status).toBe(200);
    const card = res.body['data'].card as Json;
    expect(card.staff_id).toBe(t.staffId);
    expect(card.phone_visible).toBeDefined();
    expect(card.bio).toBe('mine');
    // a trainer acting as trainer reads the same card
    expect((await call(t, 'trainer', 'GET', '/me/card')).body['data'].card.staff_id).toBe(t.staffId);
  });

  it('GET /me/card is the owner view for a receptionist-only and a manager-only account (ruling 7), and NOT_FOUND for a member', async () => {
    const mine = await seedStaffActor(b, 'receptionist', { write: true });
    const desk = await call(mine, 'receptionist', 'GET', '/me/card');
    expect(desk.status, JSON.stringify(desk.body)).toBe(200);
    expect(desk.body['data'].card).toMatchObject({ staff_id: mine.staffId, roles: ['receptionist'], version: 0, phone_visible: false });
    const boss = await call(manager, 'manager', 'GET', '/me/card');
    expect(boss.status).toBe(200);
    expect(boss.body['data'].card).toMatchObject({ staff_id: manager.staffId, roles: ['manager'], version: 0 });
    expectProblem(await call(member, 'member', 'GET', '/me/card'), 404, 'NOT_FOUND');
  });
});

describe('GET /team and a revoked grant (Review Focus 5)', () => {
  it('lists trainers and consultants by display name with roles and photo; not receptionists or managers', async () => {
    const t = await trainer();
    const c = (await seedStaffActor(b, 'consultant', { write: true })) as Staff;
    const photo = await upload(t, 'staff_photo');
    await patchCard(t, 'trainer', t.staffId, { photo_media_id: photo.id, expected_version: 0 });

    const res = await team(member, 'member');
    expect(res.status).toBe(200);
    const items = res.body['data'] as Json[];
    const ids = items.map((m) => m.staff_id);
    expect(ids).toEqual(expect.arrayContaining([t.staffId, c.staffId]));
    expect(ids).not.toContain(receptionist.staffId);
    expect(ids).not.toContain(manager.staffId);
    const names = items.map((m) => m.display_name as string);
    expect(names).toEqual([...names].sort());
    expect(items.find((m) => m.staff_id === t.staffId)).toMatchObject({ roles: ['trainer'] });
    expect(items.find((m) => m.staff_id === t.staffId)!.photo.url).toContain(photo.objectPath);
    expect(items.find((m) => m.staff_id === c.staffId)).toMatchObject({ roles: ['consultant'], photo: null });
    expect(res.body['page']).toMatchObject({ has_more: false, next_cursor: null });
    expect((await team(inactiveMember, 'member')).status).toBe(200);
  });

  it('after the trainer grant is revoked the member gets NOT_FOUND and the team list drops them; the data is kept', async () => {
    const t = await trainer();
    await patchCard(t, 'trainer', t.staffId, { bio: 'still here', expected_version: 0 });
    expect((await getCard(member, 'member', t.staffId)).status).toBe(200);

    await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${t.staffId} and role = 'trainer' and branch_id = ${b.branchId}`;
    expectProblem(await getCard(member, 'member', t.staffId), 404, 'NOT_FOUND');
    expect((await team(member, 'member')).body['data'].map((m: Json) => m.staff_id)).not.toContain(t.staffId);
    const kept = await owner`select bio from app.staff_cards where staff_id = ${t.staffId}`;
    expect(kept[0]).toMatchObject({ bio: 'still here' });
  });

  it('a replayed PATCH with the same Idempotency-Key returns the stored result and writes once', async () => {
    const t = await trainer();
    const key = randomUUID();
    const first = await call(t, 'trainer', 'PATCH', cardPath(t.staffId), { bio: 'once', expected_version: 0 }, key);
    const second = await call(t, 'trainer', 'PATCH', cardPath(t.staffId), { bio: 'once', expected_version: 0 }, key);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(second.body['data'].card.version).toBe(1);
    const noKey = await app.request(`/api/v1/branches/${b.branchId}${cardPath(t.staffId)}`, {
      method: 'PATCH',
      headers: { authorization: `Bearer ${await tokenFor(t)}`, 'x-acting-role': 'trainer', 'content-type': 'application/json' },
      body: JSON.stringify({ bio: 'x', expected_version: 1 }),
    });
    expect(noKey.status).toBe(400);
    expect(((await noKey.json()) as Json)['code']).toBe('IDEMPOTENCY_KEY_REQUIRED');
  });
});

describe('Storage unavailable for signed links (I1, I3)', () => {
  // `locked` records, at each signing call, whether the card row of `probeStaff` was locked by a running transaction.
  let probeStaff = '';
  const locked: boolean[] = [];
  const failing = signFailingStore(memoryObjectStore(), async () => {
    if (probeStaff === '') return;
    const rows = await owner.begin(
      (tx) => tx`select id from app.staff_cards where staff_id = ${probeStaff} for update skip locked`,
    );
    locked.push(rows.length === 0);
  });
  const down = testApp({ store: failing });
  let clock = new Date();
  const timed = testApp({ now: () => clock });
  afterAll(async () => {
    await down.db.$client.end({ timeout: 1 });
    await timed.db.$client.end({ timeout: 1 });
  });

  async function cardWithPhoto(): Promise<Staff> {
    const t = await trainer();
    const photo = await upload(t, 'staff_photo');
    const saved = await patchCard(t, 'trainer', t.staffId, { bio: 'before', photo_media_id: photo.id, expected_version: 0 });
    expect(saved.status).toBe(200);
    return t;
  }

  it('GET card answers 200 with the text and no files when signing is down', async () => {
    const t = await cardWithPhoto();
    expect((await addCertificate(t, 'trainer', t.staffId, 'Level 1')).status).toBe(201);
    const res = await call(member, 'member', 'GET', cardPath(t.staffId), undefined, undefined, down.app);
    expect(res.status).toBe(200);
    const card = res.body['data'].card as Json;
    expect(card).toMatchObject({ staff_id: t.staffId, bio: 'before', photo: null, background: null, version: 1 });
    // a certificate needs both file links by contract, so it is left out like a file that failed to sign
    expect(card.certificates).toEqual([]);
    const healthy = await getCard(member, 'member', t.staffId);
    expect(healthy.body['data'].card.photo.url).toContain('memory://');
    expect(healthy.body['data'].card.certificates).toHaveLength(1);
  });

  it('card reports media_complete false when signing fails', async () => {
    const t = await cardWithPhoto();
    const res = await call(member, 'member', 'GET', cardPath(t.staffId), undefined, undefined, down.app);
    expect(res.status).toBe(200);
    expect(res.body['data'].card).toMatchObject({ photo: null, media_complete: false });
    const healthy = await getCard(member, 'member', t.staffId);
    expect(healthy.body['data'].card.media_complete).toBe(true);
    // a card with no files is complete even when signing is down: nothing was left out
    const bare = await trainer();
    const none = await call(member, 'member', 'GET', cardPath(bare.staffId), undefined, undefined, down.app);
    expect(none.body['data'].card.media_complete).toBe(true);
  });

  it('GET team answers 200 with the names and no photos when signing is down', async () => {
    const t = await cardWithPhoto();
    const res = await call(member, 'member', 'GET', '/team', undefined, undefined, down.app);
    expect(res.status).toBe(200);
    const mine = (res.body['data'] as Json[]).find((m) => m.staff_id === t.staffId);
    expect(mine).toMatchObject({ staff_id: t.staffId, display_name: expect.any(String), photo: null });
  });

  it('a bio edit succeeds when signing is down: saved, version bumped, files shown as null', async () => {
    const t = await cardWithPhoto();
    probeStaff = t.staffId;
    locked.length = 0;
    const res = await call(t, 'trainer', 'PATCH', cardPath(t.staffId), { bio: 'after', expected_version: 1 }, undefined, down.app);
    expect(res.status).toBe(200);
    expect(res.body['data'].card).toMatchObject({ bio: 'after', version: 2, photo: null });
    // links are signed after the commit, never while the write holds the card row
    expect(locked.length).toBeGreaterThan(0);
    expect(locked).not.toContain(true);
    const again = await getCard(t, 'trainer', t.staffId);
    expect(again.body['data'].card).toMatchObject({ bio: 'after', version: 2 });
    expect(again.body['data'].card.photo.url).toContain('memory://');
  });

  it('the stored result holds no signed link, and a replay signs again with a fresh expiry', async () => {
    clock = new Date();
    const t = await trainer();
    const photo = await upload(t, 'staff_photo', { into: timed.store });
    const key = randomUUID();
    const body = { bio: 'photo card', photo_media_id: photo.id, expected_version: 0 };
    const first = await call(t, 'trainer', 'PATCH', cardPath(t.staffId), body, key, timed.app);
    expect(first.status).toBe(200);
    expect(first.body['data'].card.photo.url).toContain('memory://');

    const stored = await owner`select result_reference::text as r from app.api_operations where idempotency_key = ${key}`;
    const text = (stored[0] as { r: string }).r;
    expect(text).not.toContain('/object/sign/');
    expect(text).not.toContain('memory://');
    expect(text).not.toMatch(/"url"/);

    clock = new Date(clock.getTime() + 3600_000);
    const replay = await call(t, 'trainer', 'PATCH', cardPath(t.staffId), body, key, timed.app);
    expect(replay.status).toBe(200);
    expect(replay.body['data'].card.version).toBe(1);
    const firstAt = Date.parse(first.body['data'].card.photo.expires_at as string);
    const replayAt = Date.parse(replay.body['data'].card.photo.expires_at as string);
    expect(replayAt).toBeGreaterThan(firstAt);
  });
});
