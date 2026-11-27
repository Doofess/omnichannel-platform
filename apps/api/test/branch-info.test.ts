import { randomUUID } from 'node:crypto';
import { mapLinks, weekdaySun0 } from '@omni/booking-domain';
import { Temporal } from 'temporal-polyfill';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  seedBranch,
  seedBranchProfile,
  seedMedia,
  seedMemberActor,
  seedRegularHours,
  seedSpecialHours,
  seedStaffActor,
  type Actor,
  type Branch,
  type MediaPurposeName,
} from '../../../tests/integration/db/support/fixtures.js';
import { pngBytes } from '../../../tests/integration/db/support/image-bytes.js';
import { disabledObjectStore, memoryObjectStore } from '../src/media/store.js';
import { testApp, tokenFor } from './support/harness.js';
import { rowsOf, uploadPair, type PairPurpose } from './support/pairs.js';
import { signFailingStore } from './support/stores.js';

// Plan 16, Task 5: the branch information page (public read, manager edits) against the real database and the
// in-memory object store. Review Focus 3 (the public read leaks nothing else) and 4 (two managers on the gallery).

const { app, db, store } = testApp();

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json; headers: Headers };
type Manager = Actor & { phone: string | null; staffId: string };

let b: Branch;

const sunday = (): Temporal.PlainDate => {
  const today = Temporal.Now.zonedDateTimeISO('Asia/Jerusalem').toPlainDate();
  return today.subtract({ days: weekdaySun0(today) });
};

const SECRET_REASON = `SECRET-REASON-${randomUUID()}`;

beforeAll(async () => {
  b = await seedBranch();
  await seedRegularHours(b);
}, 120_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

async function pub(
  path: string,
  opts: { actor?: Actor; role?: string; method?: string; on?: { request: typeof app.request } } = {},
): Promise<Res> {
  const headers: Record<string, string> = {};
  if (opts.actor !== undefined) {
    headers['authorization'] = `Bearer ${await tokenFor(opts.actor)}`;
    if (opts.role !== undefined) headers['x-acting-role'] = opts.role;
  }
  const res = await (opts.on ?? app).request(`/api/v1/public${path}`, { method: opts.method ?? 'GET', headers });
  return { status: res.status, body: (await res.json()) as Json, headers: res.headers };
}

async function put(
  branch: Branch,
  actor: Actor,
  role: string,
  suffix: '' | '/location' | '/gallery',
  body: Record<string, unknown>,
  on: { request: typeof app.request } = app,
): Promise<Res> {
  const res = await on.request(`/api/v1/branches/${branch.branchId}/branch-info${suffix}`, {
    method: 'PUT',
    headers: {
      authorization: `Bearer ${await tokenFor(actor)}`,
      'x-acting-role': role,
      'content-type': 'application/json',
      'idempotency-key': randomUUID(),
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Json, headers: res.headers };
}

const expectProblem = (res: Res, status: number, code: string): void => {
  expect({ status: res.status, code: res.body['code'] }).toEqual({ status, code });
};

const bytesOf = (head: number[], size: number): Uint8Array => {
  const out = new Uint8Array(size);
  out.set(head);
  return out;
};

/** A pending upload of `purpose` by `actor`, with real-looking bytes in the object store. */
async function upload(
  branch: Branch,
  actor: Actor,
  purpose: MediaPurposeName,
  opts: { fake?: boolean } = {},
): Promise<{ id: string; objectPath: string }> {
  const m = await seedMedia(branch, purpose, { state: 'pending', uploadedBy: actor.accountId, bytes: 3000 });
  store.put(m.objectPath, opts.fake === true ? bytesOf([0x4d, 0x5a, 0x90, 0x00], 3000) : pngBytes(), 'image/png');
  return { id: m.id, objectPath: m.objectPath };
}

const stateOf = async (id: string): Promise<string> =>
  ((await owner`select state from app.media_objects where id = ${id}`)[0] as { state: string }).state;

const profileOf = async (branchId: string): Promise<Json> =>
  (await owner`
    select id::text as id, version::int as version, gallery_media_ids::text[] as gallery,
           background_media_id::text as background, latitude::float8 as lat, longitude::float8 as lng,
           google_place_id, location_verified_by_staff_id::text as verified_by, location_verified_at
    from app.branch_profiles where branch_id = ${branchId}`)[0] as Json;

/** Audit rows of one profile, by action: scoped to the profile, never to the action text alone. */
const auditOf = async (profileId: string, action: string): Promise<Json[]> =>
  (await owner`
    select action, actor_role, before_redacted, after_redacted from app.audit_log
    where subject_kind = 'branch_profile' and subject_id = ${profileId} and action = ${action}
    order by created_at, id`) as unknown as Json[];

const INFO = {
  address_he: 'רחוב הבדיקה 5, תל אביב',
  address_en: '5 Test Street, Tel Aviv',
  customer_service_phone_e164: '+97235550101',
  whatsapp_phone_e164: '+972500000009',
};

describe('GET /public/branches', () => {
  it('lists a branch once its profile exists, and not before', async () => {
    const lb = await seedBranch();
    const before = await pub('/branches');
    expect(before.status).toBe(200);
    expect(Array.isArray(before.body['data'])).toBe(true);
    expect((before.body['data'] as Json[]).filter((i) => i.branch_id === lb.branchId)).toHaveLength(0);

    await seedBranchProfile(lb);
    const after = await pub('/branches');
    const rows = (after.body['data'] as Json[]).filter((i) => i.branch_id === lb.branchId);
    expect(rows).toEqual([{ branch_id: lb.branchId, name_he: 'סניף בדיקה', name_en: 'סניף בדיקה' }]);
    expect(after.headers.get('cache-control')).toBe('public, max-age=60');
  });

  it('leaves out a branch of a demo organization, whose own page still answers (D492)', async () => {
    const demo = await seedBranch();
    await seedBranchProfile(demo);
    await owner`update app.organizations set is_demo = true where id = ${demo.orgId}`;
    const list = await pub('/branches');
    expect(list.status).toBe(200);
    expect((list.body['data'] as Json[]).filter((i) => i.branch_id === demo.branchId)).toHaveLength(0);
    const page = await pub(`/branches/${demo.branchId}`);
    expect(page.status).toBe(200);
    expect(page.body['data'].branch.branch_id).toBe(demo.branchId);
  });
});

describe('GET /public/branches/:branch_id', () => {
  it('returns the page with no token: names, addresses, phones, files, 14 hour days and a closure without its reason', async () => {
    const pb = await seedBranch();
    await seedRegularHours(pb);
    const pm = (await seedStaffActor(pb, 'manager', { write: true })) as Manager;
    const mon = sunday().add({ days: 1 });
    const closedId = await seedSpecialHours(pb, { date: sunday().add({ days: 3 }).toString(), closed: true, windows: [] });
    await owner`update app.branch_special_hours set reason = ${SECRET_REASON} where id = ${closedId}`;
    await seedSpecialHours(pb, { date: mon.toString(), closed: false, windows: [['10:00', '14:00']] });
    await owner`update app.branches set name_en = 'Public Test Branch' where id = ${pb.branchId}`;

    const bg = await upload(pb, pm, 'branch_background');
    const created = await put(pb, pm, 'manager', '', { ...INFO, background_media_id: bg.id, expected_version: 0 });
    expect(created.status).toBe(200);
    const g = [await upload(pb, pm, 'branch_gallery'), await upload(pb, pm, 'branch_gallery'), await upload(pb, pm, 'branch_gallery')];
    const gallery = await put(pb, pm, 'manager', '/gallery', {
      media_ids: [g[2]!.id, g[0]!.id, g[1]!.id],
      expected_version: 1,
    });
    expect(gallery.status).toBe(200);

    const res = await pub(`/branches/${pb.branchId}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('public, max-age=60');
    const branch = res.body['data'].branch as Json;
    expect(branch).toMatchObject({
      branch_id: pb.branchId,
      name_he: 'סניף בדיקה',
      name_en: 'Public Test Branch',
      address_he: INFO.address_he,
      address_en: INFO.address_en,
      location: null,
      map_links: null,
      version: 2,
      phones: {
        customer_service: { e164: '+97235550101', tel_url: 'tel:+97235550101', whatsapp_url: 'https://wa.me/97235550101' },
        whatsapp: { e164: '+972500000009', tel_url: 'tel:+972500000009', whatsapp_url: 'https://wa.me/972500000009' },
      },
      whatsapp_url: 'https://wa.me/972500000009',
    });
    expect(branch.background.url).toContain(bg.objectPath);
    expect(branch.background.media_id).toBe(bg.id);
    expect((branch.gallery as Json[]).map((x) => x.media_id)).toEqual([g[2]!.id, g[0]!.id, g[1]!.id]);
    expect((branch.gallery as Json[])[0]!.url).toContain(g[2]!.objectPath);

    expect(branch.hours.timezone).toBe('Asia/Jerusalem');
    const days = branch.hours.days as Json[];
    expect(days).toHaveLength(14);
    expect(days.map((d) => d.local_date)).toEqual(Array.from({ length: 14 }, (_, i) => sunday().add({ days: i }).toString()));
    expect(days.map((d) => d.weekday)).toEqual([0, 1, 2, 3, 4, 5, 6, 0, 1, 2, 3, 4, 5, 6]);
    // regular Sunday, a shortened Monday, a closed Wednesday, Friday and the two Saturday windows
    expect(days[0]).toEqual({
      local_date: sunday().toString(),
      weekday: 0,
      closed: false,
      windows: [{ local_start: '06:00', local_end: '23:00' }],
      special: false,
    });
    expect(days[1]).toMatchObject({ closed: false, special: true, windows: [{ local_start: '10:00', local_end: '14:00' }] });
    expect(days[3]).toMatchObject({ closed: true, special: true, windows: [] });
    expect(days[5]!.windows).toEqual([{ local_start: '07:00', local_end: '17:00' }]);
    expect(days[6]!.windows).toEqual([
      { local_start: '08:00', local_end: '13:00' },
      { local_start: '17:00', local_end: '22:00' },
    ]);

    // Review Focus 3: nothing but the page
    const text = JSON.stringify(res.body);
    expect(text).not.toContain(SECRET_REASON);
    expect(text).not.toMatch(/staff-/);
    expect(text).not.toContain(pm.staffId);
    expect(text).not.toContain(pm.accountId);
  });

  it('has no location or map links until a manager verifies a pin; then the links match the rules and the manager is recorded', async () => {
    const lb = await seedBranch();
    const lm = (await seedStaffActor(lb, 'manager', { write: true })) as Manager;
    await seedBranchProfile(lb);
    const first = (await pub(`/branches/${lb.branchId}`)).body['data'].branch as Json;
    expect(first.location).toBeNull();
    expect(first.map_links).toBeNull();

    const saved = await put(lb, lm, 'manager', '/location', {
      location: { lat: 32.0661, lng: 34.7933, google_place_id: 'ChIJtest' },
      expected_version: 1,
    });
    expect(saved.status).toBe(200);
    const branch = saved.body['data'].branch as Json;
    expect(branch.location).toEqual({ lat: 32.0661, lng: 34.7933, google_place_id: 'ChIJtest' });
    const expected = mapLinks({ lat: 32.0661, lng: 34.7933, placeId: 'ChIJtest', label: 'סניף בדיקה' });
    expect(branch.map_links).toEqual(expected);
    expect(branch.version).toBe(2);

    const p = await profileOf(lb.branchId);
    expect(p['verified_by']).toBe(lm.staffId);
    expect(p['location_verified_at']).toBeTruthy();
    const read = (await pub(`/branches/${lb.branchId}`)).body['data'].branch as Json;
    expect(read.map_links).toEqual(expected);
    expect(read.location).toEqual({ lat: 32.0661, lng: 34.7933, google_place_id: 'ChIJtest' });
    expect(JSON.stringify(read)).not.toContain(lm.staffId);
    const logged = await auditOf(p['id'], 'branch_info.location');
    expect(logged).toHaveLength(1);
    expect(logged[0]!['after_redacted']).toMatchObject({ lat: 32.0661, lng: 34.7933, google_place_id: 'ChIJtest' });

    // a stale version, then clearing the pin clears the verification too
    expectProblem(await put(lb, lm, 'manager', '/location', { location: null, expected_version: 1 }), 409, 'VERSION_CONFLICT');
    const cleared = await put(lb, lm, 'manager', '/location', { location: null, expected_version: 2 });
    expect(cleared.status).toBe(200);
    expect(cleared.body['data'].branch).toMatchObject({ location: null, map_links: null, version: 3 });
    const after = await profileOf(lb.branchId);
    expect(after).toMatchObject({ lat: null, lng: null, google_place_id: null, verified_by: null });
    expect(await auditOf(p['id'], 'branch_info.location')).toHaveLength(2);
  });

  it('answers INVALID_REQUEST for a non-uuid and NOT_FOUND for an unknown branch or one without a profile', async () => {
    expectProblem(await pub('/branches/not-a-uuid'), 400, 'INVALID_REQUEST');
    expectProblem(await pub(`/branches/${randomUUID()}`), 404, 'NOT_FOUND');
    const bare = await seedBranch();
    const res = await pub(`/branches/${bare.branchId}`);
    expectProblem(res, 404, 'NOT_FOUND');
    const text = JSON.stringify(res.body);
    expect(text).not.toContain('סניף');
    expect(text).not.toContain(bare.orgId);
  });

  it('keeps everything else under /public/ authenticated', async () => {
    for (const path of ['/anything-else', '/branches/x/y', '/branches/', '/branches/' + b.branchId + '/hours']) {
      expectProblem(await pub(path), 401, 'UNAUTHENTICATED');
    }
    expectProblem(await pub('/branches', { method: 'POST' }), 401, 'UNAUTHENTICATED');
    expectProblem(await pub(`/branches/${b.branchId}`, { method: 'DELETE' }), 401, 'UNAUTHENTICATED');
    const empty = await app.request('/api/v1/public');
    expect(empty.status).toBe(401);
  });

  it('is also readable by a signed-in member', async () => {
    const mb = await seedBranch();
    await seedBranchProfile(mb);
    const mem = await seedMemberActor(mb);
    const res = await pub(`/branches/${mb.branchId}`, { actor: mem, role: 'member' });
    expect(res.status).toBe(200);
    expect(res.body['data'].branch.branch_id).toBe(mb.branchId);
    expect((await pub('/branches', { actor: mem, role: 'member' })).status).toBe(200);
  });
});

describe('PUT /branches/:branch_id/branch-info', () => {
  it('is for managers only, and a stale version is VERSION_CONFLICT with current_version', async () => {
    const wb = await seedBranch();
    const wm = (await seedStaffActor(wb, 'manager', { write: true })) as Manager;
    const wt = await seedStaffActor(wb, 'trainer', { write: true });
    const wr = await seedStaffActor(wb, 'receptionist', { write: true });
    const wmember = await seedMemberActor(wb);
    const body = { ...INFO, background_media_id: null, expected_version: 0 };
    expectProblem(await put(wb, wt, 'trainer', '', body), 403, 'FORBIDDEN');
    expectProblem(await put(wb, wr, 'receptionist', '', body), 403, 'FORBIDDEN');
    expectProblem(await put(wb, wmember, 'member', '', body), 403, 'FORBIDDEN');
    expect(await owner`select 1 from app.branch_profiles where branch_id = ${wb.branchId}`).toHaveLength(0);

    expect((await put(wb, wm, 'manager', '', body)).status).toBe(200);
    // creating again, and an old version, both conflict
    const again = await put(wb, wm, 'manager', '', body);
    expectProblem(again, 409, 'VERSION_CONFLICT');
    expect(again.body['current_version']).toBe(1);
    const stale = await put(wb, wm, 'manager', '', { ...body, address_en: 'Another', expected_version: 5 });
    expectProblem(stale, 409, 'VERSION_CONFLICT');
    expect(stale.body['current_version']).toBe(1);
    expect((await profileOf(wb.branchId))['version']).toBe(1);
  });

  it('refuses reception_phone_e164 (D411), and the column and the page field are gone', async () => {
    const wb = await seedBranch();
    const wm = (await seedStaffActor(wb, 'manager', { write: true })) as Manager;
    const body = { ...INFO, background_media_id: null, expected_version: 0 };
    expectProblem(await put(wb, wm, 'manager', '', { ...body, reception_phone_e164: '+972501234567' }), 400, 'INVALID_REQUEST');
    expect(await owner`select 1 from app.branch_profiles where branch_id = ${wb.branchId}`).toHaveLength(0);

    const created = await put(wb, wm, 'manager', '', body);
    expect(created.status).toBe(200);
    expect(Object.keys(created.body['data'].branch.phones).sort()).toEqual(['customer_service', 'whatsapp']);

    // the column was dropped with the first-sign-in-details migration: nothing can hold a reception number any more
    expect(
      await owner`select 1 from information_schema.columns
                   where table_schema = 'app' and table_name = 'branch_profiles' and column_name = 'reception_phone_e164'`,
    ).toHaveLength(0);
    const version = (await profileOf(wb.branchId))['version'] as number;
    const saved = await put(wb, wm, 'manager', '', { ...body, address_en: '9 Third Street', expected_version: version });
    expect(saved.status).toBe(200);
    expect(saved.body['data'].branch).toMatchObject({ address_en: '9 Third Street', version: version + 1 });
    expect(saved.body['data'].branch.phones).not.toHaveProperty('reception');
    const read = await pub(`/branches/${wb.branchId}`);
    expect(read.body['data'].branch.phones).not.toHaveProperty('reception');
  });

  it('creates the page, writes the WhatsApp number to the branch and leaves one audit row per write with the right action', async () => {
    const wb = await seedBranch();
    const wm = (await seedStaffActor(wb, 'manager', { write: true })) as Manager;
    const created = await put(wb, wm, 'manager', '', { ...INFO, background_media_id: null, expected_version: 0 });
    expect(created.status).toBe(200);
    expect(created.body['data'].branch).toMatchObject({
      address_en: INFO.address_en,
      version: 1,
      whatsapp_url: 'https://wa.me/972500000009',
      phones: { whatsapp: { e164: '+972500000009' } },
    });
    expect(
      ((await owner`select whatsapp_phone_e164 from app.branches where id = ${wb.branchId}`)[0] as Json)['whatsapp_phone_e164'],
    ).toBe('+972500000009');
    const profile = (await profileOf(wb.branchId))['id'] as string;
    const first = await auditOf(profile, 'branch_info.update');
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ actor_role: 'manager', before_redacted: null });
    expect(first[0]!['after_redacted']).toMatchObject({ ...INFO, background_media_id: null });

    const second = await put(wb, wm, 'manager', '', {
      ...INFO,
      address_en: '7 Other Street',
      background_media_id: null,
      expected_version: 1,
    });
    expect(second.status).toBe(200);
    expect(second.body['data'].branch).toMatchObject({ address_en: '7 Other Street', version: 2 });
    expect(Object.keys(second.body['data'].branch.phones).sort()).toEqual(['customer_service', 'whatsapp']);
    const rows = await auditOf(profile, 'branch_info.update');
    expect(rows).toHaveLength(2);
    expect(rows[1]!['before_redacted']).toMatchObject({ address_en: INFO.address_en });
    expect(rows[1]!['after_redacted']).toMatchObject({ address_en: '7 Other Street' });
    expect(rows[1]!['after_redacted']).not.toHaveProperty('reception_phone_e164');

    // the other two actions leave their own rows and do not add to this one
    expect((await put(wb, wm, 'manager', '/location', { location: { lat: 32, lng: 34 }, expected_version: 2 })).status).toBe(200);
    const photo = await upload(wb, wm, 'branch_gallery');
    expect((await put(wb, wm, 'manager', '/gallery', { media_ids: [photo.id], expected_version: 3 })).status).toBe(200);
    expect(await auditOf(profile, 'branch_info.update')).toHaveLength(2);
    expect(await auditOf(profile, 'branch_info.location')).toHaveLength(1);
    expect(await auditOf(profile, 'branch_info.gallery')).toHaveLength(1);
  });

  it('refuses to clear the WhatsApp number, which the branch always has', async () => {
    const wb = await seedBranch();
    const wm = (await seedStaffActor(wb, 'manager', { write: true })) as Manager;
    const res = await put(wb, wm, 'manager', '', { ...INFO, whatsapp_phone_e164: null, background_media_id: null, expected_version: 0 });
    expectProblem(res, 400, 'INVALID_REQUEST');
    expect(await owner`select 1 from app.branch_profiles where branch_id = ${wb.branchId}`).toHaveLength(0);
  });

  it('swaps the background: attaches the new file, retires the old one, and a fake file changes nothing', async () => {
    const wb = await seedBranch();
    const wm = (await seedStaffActor(wb, 'manager', { write: true })) as Manager;
    const other = await seedStaffActor(wb, 'manager', { write: true });
    const one = await upload(wb, wm, 'branch_background');
    expect((await put(wb, wm, 'manager', '', { ...INFO, background_media_id: one.id, expected_version: 0 })).status).toBe(200);
    expect(await stateOf(one.id)).toBe('attached');

    const fake = await upload(wb, wm, 'branch_background', { fake: true });
    expectProblem(await put(wb, wm, 'manager', '', { ...INFO, background_media_id: fake.id, expected_version: 1 }), 400, 'MEDIA_INVALID');
    const theirs = await upload(wb, other, 'branch_background');
    expectProblem(await put(wb, wm, 'manager', '', { ...INFO, background_media_id: theirs.id, expected_version: 1 }), 400, 'MEDIA_INVALID');
    const photo = await upload(wb, wm, 'staff_photo');
    expectProblem(await put(wb, wm, 'manager', '', { ...INFO, background_media_id: photo.id, expected_version: 1 }), 400, 'MEDIA_INVALID');
    expect(await profileOf(wb.branchId)).toMatchObject({ version: 1, background: one.id });
    expect(await stateOf(one.id)).toBe('attached');

    const two = await upload(wb, wm, 'branch_background');
    const swapped = await put(wb, wm, 'manager', '', { ...INFO, background_media_id: two.id, expected_version: 1 });
    expect(swapped.status).toBe(200);
    expect(swapped.body['data'].branch.background.media_id).toBe(two.id);
    expect(await stateOf(one.id)).toBe('retired');
    expect(await stateOf(two.id)).toBe('attached');

    const removed = await put(wb, wm, 'manager', '', { ...INFO, background_media_id: null, expected_version: 2 });
    expect(removed.body['data'].branch.background).toBeNull();
    expect(await stateOf(two.id)).toBe('retired');
  });
});

describe('PUT /branches/:branch_id/branch-info without background_media_id (plan 17, ruling 2)', () => {
  it('PUT branch-info without background_media_id keeps the background', async () => {
    const wb = await seedBranch();
    const wm = (await seedStaffActor(wb, 'manager', { write: true })) as Manager;
    const bg = await upload(wb, wm, 'branch_background');
    expect((await put(wb, wm, 'manager', '', { ...INFO, background_media_id: bg.id, expected_version: 0 })).status).toBe(200);
    const profile = (await profileOf(wb.branchId))['id'] as string;

    const saved = await put(wb, wm, 'manager', '', { ...INFO, address_en: 'Changed Street 1', expected_version: 1 });
    expect(saved.status).toBe(200);
    expect(saved.body['data'].branch).toMatchObject({ address_en: 'Changed Street 1', version: 2 });
    expect(saved.body['data'].branch.background.media_id).toBe(bg.id);
    expect(await profileOf(wb.branchId)).toMatchObject({ version: 2, background: bg.id });
    expect(await stateOf(bg.id)).toBe('attached');
    // the audit rows name the background only as it was stored, and the omitted field did not change
    const rows = await auditOf(profile, 'branch_info.update');
    const last = rows[rows.length - 1]!;
    expect(last['before_redacted'].background_media_id).toBe(bg.id);
    expect(last['after_redacted'].background_media_id).toBe(bg.id);

    // an explicit null still clears it
    const cleared = await put(wb, wm, 'manager', '', { ...INFO, address_en: 'Changed Street 1', background_media_id: null, expected_version: 2 });
    expect(cleared.body['data'].branch.background).toBeNull();
    expect(await stateOf(bg.id)).toBe('retired');
  });

  it('omitting background_media_id on the first save creates the page with no background', async () => {
    const wb = await seedBranch();
    const wm = (await seedStaffActor(wb, 'manager', { write: true })) as Manager;
    const created = await put(wb, wm, 'manager', '', { ...INFO, expected_version: 0 });
    expect(created.status).toBe(200);
    expect(created.body['data'].branch.background).toBeNull();
  });
});

describe('PUT /branches/:branch_id/branch-info/gallery', () => {
  let gb: Branch;
  let gm: Manager;
  beforeAll(async () => {
    gb = await seedBranch();
    gm = (await seedStaffActor(gb, 'manager', { write: true })) as Manager;
    await seedBranchProfile(gb);
  });

  it('rejects 9 ids and a duplicate with INVALID_REQUEST, and a staff_photo file with MEDIA_INVALID', async () => {
    const version = (await profileOf(gb.branchId))['version'] as number;
    const nine = Array.from({ length: 9 }, () => randomUUID());
    expectProblem(await put(gb, gm, 'manager', '/gallery', { media_ids: nine, expected_version: version }), 400, 'INVALID_REQUEST');
    const dup = randomUUID();
    expectProblem(await put(gb, gm, 'manager', '/gallery', { media_ids: [dup, dup], expected_version: version }), 400, 'INVALID_REQUEST');
    const photo = await upload(gb, gm, 'staff_photo');
    expectProblem(await put(gb, gm, 'manager', '/gallery', { media_ids: [photo.id], expected_version: version }), 400, 'MEDIA_INVALID');
    expectProblem(await put(gb, gm, 'manager', '/gallery', { media_ids: [randomUUID()], expected_version: version }), 400, 'MEDIA_INVALID');
    expect((await profileOf(gb.branchId))['version']).toBe(version);
    expect(await stateOf(photo.id)).toBe('pending');
  });

  it('keeps the order, and replacing [a, b, c] with [c, a] retires b', async () => {
    const [a, bb, c] = [await upload(gb, gm, 'branch_gallery'), await upload(gb, gm, 'branch_gallery'), await upload(gb, gm, 'branch_gallery')] as const;
    let version = (await profileOf(gb.branchId))['version'] as number;
    const first = await put(gb, gm, 'manager', '/gallery', { media_ids: [a.id, bb.id, c.id], expected_version: version });
    expect(first.status).toBe(200);
    expect((first.body['data'].branch.gallery as Json[]).map((x) => x.media_id)).toEqual([a.id, bb.id, c.id]);
    version += 1;
    expect(first.body['data'].branch.version).toBe(version);

    const second = await put(gb, gm, 'manager', '/gallery', { media_ids: [c.id, a.id], expected_version: version });
    expect(second.status).toBe(200);
    expect((second.body['data'].branch.gallery as Json[]).map((x) => x.media_id)).toEqual([c.id, a.id]);
    expect(await stateOf(bb.id)).toBe('retired');
    expect(await stateOf(a.id)).toBe('attached');
    expect(await stateOf(c.id)).toBe('attached');
    expect((await profileOf(gb.branchId))['gallery']).toEqual([c.id, a.id]);
    // a retired file cannot come back
    expectProblem(await put(gb, gm, 'manager', '/gallery', { media_ids: [bb.id], expected_version: version + 1 }), 400, 'MEDIA_INVALID');
    const audit = await auditOf((await profileOf(gb.branchId))['id'], 'branch_info.gallery');
    expect(audit.length).toBeGreaterThanOrEqual(2);
    expect(audit.at(-1)!['after_redacted']).toMatchObject({ media_ids: [c.id, a.id] });
  });

  it('two managers sending the same version: one wins, the other VERSION_CONFLICT, and no retired file is still in the gallery', async () => {
    const cb = await seedBranch();
    const m1 = (await seedStaffActor(cb, 'manager', { write: true })) as Manager;
    const m2 = (await seedStaffActor(cb, 'manager', { write: true })) as Manager;
    const profile = await seedBranchProfile(cb);
    const seeded = [await seedMedia(cb, 'branch_gallery'), await seedMedia(cb, 'branch_gallery'), await seedMedia(cb, 'branch_gallery')];
    await owner`update app.branch_profiles set gallery_media_ids = ${seeded.map((s) => s.id)}::uuid[] where id = ${profile}`;
    const version = (await profileOf(cb.branchId))['version'] as number;
    const [x, y, z] = seeded as [(typeof seeded)[0], (typeof seeded)[0], (typeof seeded)[0]];
    const n1 = await upload(cb, m1, 'branch_gallery');
    const n2 = await upload(cb, m2, 'branch_gallery');

    const [r1, r2] = await Promise.all([
      put(cb, m1, 'manager', '/gallery', { media_ids: [x.id, y.id, n1.id], expected_version: version }), // retires z
      put(cb, m2, 'manager', '/gallery', { media_ids: [y.id, z.id, n2.id], expected_version: version }), // retires x
    ]);
    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([200, 409]);
    const loser = r1.status === 409 ? r1 : r2;
    expect(loser.body['code']).toBe('VERSION_CONFLICT');
    expect(loser.body['current_version']).toBe(version + 1);

    const final = (await profileOf(cb.branchId))['gallery'] as string[];
    const all = [x, y, z, n1, n2].map((m) => m.id);
    const states = new Map<string, string>();
    for (const id of all) states.set(id, await stateOf(id));
    for (const id of all) {
      if (states.get(id) === 'retired') expect(final).not.toContain(id);
      if (final.includes(id)) expect(states.get(id)).toBe('attached');
    }
    // exactly the winner's list, and the loser's new upload was never attached
    const winnerIds = r1.status === 200 ? [x.id, y.id, n1.id] : [y.id, z.id, n2.id];
    const loserNew = r1.status === 200 ? n2.id : n1.id;
    expect(final).toEqual(winnerIds);
    expect(states.get(loserNew)).toBe('pending');
    expect(await auditOf(profile, 'branch_info.gallery')).toHaveLength(1);
  });
});

describe('small versions (D429)', () => {
  let sb: Branch;
  let sm: Manager;
  beforeAll(async () => {
    sb = await seedBranch();
    await seedRegularHours(sb);
    sm = (await seedStaffActor(sb, 'manager', { write: true })) as Manager;
    await seedBranchProfile(sb);
  });
  const version = async (): Promise<number> => (await profileOf(sb.branchId))['version'] as number;
  const pair = (purpose: PairPurpose, opts: Parameters<typeof uploadPair>[6] = {}) => uploadPair(app, store, sb, sm, 'manager', purpose, opts);
  const states = async (...ids: string[]): Promise<string[]> => (await rowsOf(...ids)).map((r) => r.state);

  it('gallery add and remove carry smalls; the public page gives gallery small_url', async () => {
    const a = await pair('branch_gallery');
    const bb = await pair('branch_gallery');
    const plain = await upload(sb, sm, 'branch_gallery');
    const added = await put(sb, sm, 'manager', '/gallery', { media_ids: [a.id, plain.id, bb.id], expected_version: await version() });
    expect(added.status).toBe(200);
    for (const x of [a, bb]) expect((await states(x.id, x.smallId)).every((s) => s === 'attached')).toBe(true);

    const page = (await pub(`/branches/${sb.branchId}`)).body['data'].branch as Json;
    const gallery = page.gallery as Json[];
    expect(gallery.map((g) => g.media_id)).toEqual([a.id, plain.id, bb.id]);
    expect(gallery[0]!.small_url).toContain(a.smallObjectPath);
    expect(gallery[1]!.small_url).toBeNull();
    expect(gallery[2]!.small_url).toContain(bb.smallObjectPath);
    expect(gallery[0]).not.toHaveProperty('small_media_id');
    // a member reads the same page
    const asMember = await pub(`/branches/${sb.branchId}`, { actor: await seedMemberActor(sb), role: 'member' });
    expect((asMember.body['data'].branch.gallery as Json[])[0]!.small_url).toContain(a.smallObjectPath);

    // removing a picture retires it with its small
    const removed = await put(sb, sm, 'manager', '/gallery', { media_ids: [plain.id, bb.id], expected_version: await version() });
    expect(removed.status).toBe(200);
    expect(await states(a.id, a.smallId)).toEqual(['retired', 'retired']);
    expect(await states(bb.id, bb.smallId)).toEqual(['attached', 'attached']);
    expect(((await pub(`/branches/${sb.branchId}`)).body['data'].branch.gallery as Json[]).map((g) => g.media_id)).toEqual([plain.id, bb.id]);
  });

  it('the branch background carries its small on the manager page and the public page', async () => {
    const bg = await pair('branch_background');
    const saved = await put(sb, sm, 'manager', '', { ...INFO, background_media_id: bg.id, expected_version: await version() });
    expect(saved.status).toBe(200);
    expect(saved.body['data'].branch.background.small_url).toContain(bg.smallObjectPath);
    const page = (await pub(`/branches/${sb.branchId}`)).body['data'].branch as Json;
    expect(page.background.url).toContain(bg.objectPath);
    expect(page.background.small_url).toContain(bg.smallObjectPath);
    expect(await states(bg.id, bg.smallId)).toEqual(['attached', 'attached']);
  });

  it('a half-uploaded background or gallery pair is MEDIA_NOT_UPLOADED and both stay pending', async () => {
    const before = await version();
    const bg = await pair('branch_background', { putSmall: false });
    expectProblem(await put(sb, sm, 'manager', '', { ...INFO, background_media_id: bg.id, expected_version: before }), 409, 'MEDIA_NOT_UPLOADED');
    const g = await pair('branch_gallery', { putMain: false });
    const current = ((await profileOf(sb.branchId))['gallery'] as string[]) ?? [];
    expectProblem(await put(sb, sm, 'manager', '/gallery', { media_ids: [...current, g.id], expected_version: before }), 409, 'MEDIA_NOT_UPLOADED');
    for (const x of [bg, g]) expect(await states(x.id, x.smallId)).toEqual(['pending', 'pending']);
    expect(await version()).toBe(before);
  });

  it('retiring a main row never leaves its small attached: background replaced, background cleared, gallery removed', async () => {
    const wb = await seedBranch();
    await seedRegularHours(wb);
    const wm = (await seedStaffActor(wb, 'manager', { write: true })) as Manager;
    await seedBranchProfile(wb);
    const wpair = (purpose: PairPurpose) => uploadPair(app, store, wb, wm, 'manager', purpose);
    const ver = async (): Promise<number> => (await profileOf(wb.branchId))['version'] as number;

    const bg1 = await wpair('branch_background');
    expect((await put(wb, wm, 'manager', '', { ...INFO, background_media_id: bg1.id, expected_version: await ver() })).status).toBe(200);
    const bg2 = await wpair('branch_background');
    expect((await put(wb, wm, 'manager', '', { ...INFO, background_media_id: bg2.id, expected_version: await ver() })).status).toBe(200);
    expect(await states(bg1.id, bg1.smallId)).toEqual(['retired', 'retired']);
    const [m1, s1] = [(await rowsOf(bg1.id))[0]!, (await rowsOf(bg1.smallId))[0]!];
    expect(String(s1.retired_at)).toBe(String(m1.retired_at));
    expect(await states(bg2.id, bg2.smallId)).toEqual(['attached', 'attached']);
    expect((await put(wb, wm, 'manager', '', { ...INFO, background_media_id: null, expected_version: await ver() })).status).toBe(200);
    expect(await states(bg2.id, bg2.smallId)).toEqual(['retired', 'retired']);

    const g = [await wpair('branch_gallery'), await wpair('branch_gallery')];
    expect((await put(wb, wm, 'manager', '/gallery', { media_ids: g.map((x) => x.id), expected_version: await ver() })).status).toBe(200);
    expect((await put(wb, wm, 'manager', '/gallery', { media_ids: [], expected_version: await ver() })).status).toBe(200);
    for (const x of g) expect(await states(x.id, x.smallId)).toEqual(['retired', 'retired']);
  });
});

describe('Storage unavailable for signed links (I1, I3)', () => {
  // `locked` records, at each signing call, whether the profile row of `probeBranch` was locked by a running transaction.
  let probeBranch = '';
  const locked: boolean[] = [];
  const down = testApp({
    store: signFailingStore(memoryObjectStore(), async () => {
      if (probeBranch === '') return;
      const rows = await owner.begin(
        (tx) => tx`select id from app.branch_profiles where branch_id = ${probeBranch} for update skip locked`,
      );
      locked.push(rows.length === 0);
    }),
  });
  afterAll(async () => {
    await down.db.$client.end({ timeout: 1 });
  });

  async function pageWithFiles(): Promise<{ pb: Branch; pm: Manager }> {
    const pb = await seedBranch();
    await seedRegularHours(pb);
    const pm = (await seedStaffActor(pb, 'manager', { write: true })) as Manager;
    const bg = await upload(pb, pm, 'branch_background');
    expect((await put(pb, pm, 'manager', '', { ...INFO, background_media_id: bg.id, expected_version: 0 })).status).toBe(200);
    const g = await upload(pb, pm, 'branch_gallery');
    expect((await put(pb, pm, 'manager', '/gallery', { media_ids: [g.id], expected_version: 1 })).status).toBe(200);
    return { pb, pm };
  }

  it('the public page answers 200 with address and phones, no background and an empty gallery', async () => {
    const { pb } = await pageWithFiles();
    const res = await pub(`/branches/${pb.branchId}`, { on: down.app });
    expect(res.status).toBe(200);
    const branch = res.body['data'].branch as Json;
    expect(branch).toMatchObject({
      address_he: INFO.address_he,
      address_en: INFO.address_en,
      phones: { whatsapp: { e164: INFO.whatsapp_phone_e164 } },
      background: null,
      gallery: [],
      version: 2,
    });
    expect(branch.hours.days).toHaveLength(14);
    const healthy = await pub(`/branches/${pb.branchId}`);
    expect(healthy.body['data'].branch.background.url).toContain('memory://');
    expect(healthy.body['data'].branch.gallery).toHaveLength(1);
  });

  it('public branch reports media_complete false when signing fails', async () => {
    const { pb } = await pageWithFiles();
    const res = await pub(`/branches/${pb.branchId}`, { on: down.app });
    expect(res.status).toBe(200);
    expect(res.body['data'].branch).toMatchObject({ background: null, gallery: [], media_complete: false });
    const healthy = await pub(`/branches/${pb.branchId}`);
    expect(healthy.body['data'].branch.media_complete).toBe(true);
  });

  it('an address edit succeeds when signing is down: saved, version bumped', async () => {
    const { pb, pm } = await pageWithFiles();
    const bgId = ((await profileOf(pb.branchId)) as Json).background as string;
    probeBranch = pb.branchId;
    locked.length = 0;
    const res = await put(
      pb,
      pm,
      'manager',
      '',
      { ...INFO, address_en: '9 Changed Street', background_media_id: bgId, expected_version: 2 },
      down.app,
    );
    expect(res.status).toBe(200);
    expect(res.body['data'].branch).toMatchObject({ address_en: '9 Changed Street', version: 3, background: null, gallery: [] });
    // links are signed after the commit, never while the write holds the profile row
    expect(locked.length).toBeGreaterThan(0);
    expect(locked).not.toContain(true);
    const again = await pub(`/branches/${pb.branchId}`);
    expect(again.body['data'].branch).toMatchObject({ address_en: '9 Changed Street', version: 3 });
    expect(again.body['data'].branch.background.url).toContain('memory://');
  });

  it('a replayed PUT renders the stored page again: same hours and fields, a signed background, no stored link', async () => {
    const pb = await seedBranch();
    await seedRegularHours(pb);
    const pm = (await seedStaffActor(pb, 'manager', { write: true })) as Manager;
    const bg = await upload(pb, pm, 'branch_background');
    const key = randomUUID();
    const send = async (): Promise<Res> => {
      const res = await app.request(`/api/v1/branches/${pb.branchId}/branch-info`, {
        method: 'PUT',
        headers: {
          authorization: `Bearer ${await tokenFor(pm)}`,
          'x-acting-role': 'manager',
          'content-type': 'application/json',
          'idempotency-key': key,
        },
        body: JSON.stringify({ ...INFO, background_media_id: bg.id, expected_version: 0 }),
      });
      return { status: res.status, body: (await res.json()) as Json, headers: res.headers };
    };
    const first = await send();
    const second = await send();
    expect([first.status, second.status]).toEqual([200, 200]);
    expect(second.body['data'].branch.version).toBe(1);
    expect(second.body['data'].branch.hours).toEqual(first.body['data'].branch.hours);
    expect(second.body['data'].branch.background.url).toContain(bg.objectPath);
    const stored = await owner`select result_reference::text as r from app.api_operations where idempotency_key = ${key}`;
    expect((stored[0] as { r: string }).r).not.toContain('memory://');
    expect((stored[0] as { r: string }).r).not.toMatch(/"url"/);
  });
});

describe('STORAGE_MODE disabled (disabledObjectStore)', () => {
  it('the public page answers 200 with text and no images', async () => {
    const pb = await seedBranch();
    await seedRegularHours(pb);
    const pm = (await seedStaffActor(pb, 'manager', { write: true })) as Manager;
    const bg = await upload(pb, pm, 'branch_background');
    expect((await put(pb, pm, 'manager', '', { ...INFO, background_media_id: bg.id, expected_version: 0 })).status).toBe(200);
    const off = testApp({ store: disabledObjectStore() });
    try {
      const res = await pub(`/branches/${pb.branchId}`, { on: off.app });
      expect(res.status).toBe(200);
      expect(res.body['data'].branch).toMatchObject({ address_he: INFO.address_he, background: null, gallery: [] });
    } finally {
      await off.db.$client.end({ timeout: 1 });
    }
  });
});
