import { inflateSync } from 'node:zlib';
import { Temporal } from 'temporal-polyfill';
import { beforeAll, describe, expect, it } from 'vitest';
import { MEDIA_RULES, sniffContentType } from '@omni/booking-domain/profile';
import { owner, roleUrl } from '../../../../tests/integration/db/support/db.js';
import {
  randomPhone,
  seedBranch,
  seedBranchProfile,
  seedRegularHours,
  type Branch,
} from '../../../../tests/integration/db/support/fixtures.js';
import { createDb } from '../../src/db/client.js';
import { localSeedMain } from '../../src/local-seed/cli.js';
import { branchPictureFiles, seedBranchPictures } from '../../src/local-seed/pictures.js';
import { buildRoster, LOCAL_PHONES, type RosterPhones } from '../../src/local-seed/roster.js';
import { emptyReport, seedPeopleAndAvailability } from '../../src/local-seed/write.js';
import { memoryObjectStore, type MemoryObjectStore } from '../../src/media/store.js';

const today = Temporal.Now.instant().toZonedDateTimeISO('Asia/Jerusalem').toPlainDate();
const roster = buildRoster({ today, phones: LOCAL_PHONES });

/** The injected upload: what a Storage PUT to the signed URL would do, against the in-memory store. */
const memoryPut = (store: MemoryObjectStore) => async (url: string, bytes: Uint8Array, contentType: string) => {
  store.put(url.replace('memory://', '').split('?')[0]!, bytes, contentType);
};

type Row = { id: string; purpose: string; content_type: string; byte_size: number; object_path: string; state: string };
const mediaRows = (branchId: string) => owner<Row[]>`
  select id::text, purpose, content_type, byte_size, object_path, state from app.media_objects
   where branch_id = ${branchId} order by created_at, id`;
const page = async (branchId: string) =>
  (
    await owner`select background_media_id::text as bg, gallery_media_ids::text[] as gallery, version::int as version
                  from app.branch_profiles where branch_id = ${branchId}`
  )[0] as { bg: string | null; gallery: string[]; version: number } | undefined;

async function freshBranch(withPage = true): Promise<Branch> {
  const b = await seedBranch();
  if (withPage) await seedBranchProfile(b);
  return b;
}

/** The seed account (the uploader) is global; one branch's people step creates it. */
beforeAll(async () => {
  const wdb = createDb(roleUrl('app_worker_authenticator', 'local-only-worker'), { max: 2 });
  try {
    const b = await seedBranch();
    await seedRegularHours(b);
    const phones: RosterPhones = {
      signIn: Object.fromEntries(Object.keys(LOCAL_PHONES.signIn).map((k) => [k, randomPhone()])) as RosterPhones['signIn'],
      staff: () => randomPhone(),
      member: () => randomPhone(),
    };
    const small = buildRoster({ today, phones, memberCount: 4 });
    await seedPeopleAndAvailability(owner, wdb, b, small, today);
  } finally {
    await wdb.$client.end({ timeout: 1 });
  }
}, 180_000);

describe('branchPictureFiles', () => {
  it('makes one background and six gallery PNG files, byte-identical between two calls, within limits', () => {
    const a = branchPictureFiles();
    const b = branchPictureFiles();
    expect(a.background.width).toBe(1600);
    expect(a.background.height).toBe(900);
    expect(a.gallery).toHaveLength(6);
    expect(Buffer.compare(Buffer.from(a.background.bytes), Buffer.from(b.background.bytes))).toBe(0);
    a.gallery.forEach((g, i) => expect(Buffer.compare(Buffer.from(g.bytes), Buffer.from(b.gallery[i]!.bytes))).toBe(0));
    expect(new Set(a.gallery.map((g) => Buffer.from(g.bytes).toString('base64'))).size).toBe(6);
    for (const f of [a.background, ...a.gallery]) {
      expect(sniffContentType(f.bytes)).toBe('image/png');
      expect(f.bytes.length).toBeLessThanOrEqual(MEDIA_RULES.branch_gallery.maxBytes);
      const dv = new DataView(f.bytes.buffer, f.bytes.byteOffset, f.bytes.byteLength);
      expect(dv.getUint32(16)).toBe(f.width);
      expect(dv.getUint32(20)).toBe(f.height);
    }
    expect(a.gallery.every((g) => g.width === 800 && g.height === 800)).toBe(true);
  });

  it('is a decodable PNG: the inflated data is height rows of one filter byte plus width RGB pixels', () => {
    const f = branchPictureFiles().gallery[0]!;
    const b = Buffer.from(f.bytes);
    let at = 8;
    const idat: Buffer[] = [];
    while (at < b.length) {
      const len = b.readUInt32BE(at);
      const type = b.toString('ascii', at + 4, at + 8);
      if (type === 'IDAT') idat.push(b.subarray(at + 8, at + 8 + len));
      at += 12 + len;
    }
    expect(inflateSync(Buffer.concat(idat)).length).toBe(f.height * (1 + f.width * 3));
  });
});

describe('seedBranchPictures', () => {
  it('fills an empty page with one background and six gallery pictures, stored and attached', async () => {
    const b = await freshBranch();
    const store = memoryObjectStore();
    const report = await seedBranchPictures(owner, b, roster, emptyReport(), store, memoryPut(store));
    expect(report.created['branch_pictures']).toBe(7);
    const p = (await page(b.branchId))!;
    expect(p.bg).not.toBeNull();
    expect(p.gallery).toHaveLength(6);
    const rows = await mediaRows(b.branchId);
    expect(rows).toHaveLength(7);
    for (const r of rows) {
      expect(r.state).toBe('attached');
      expect(r.content_type).toBe('image/png');
      expect(r.object_path).toBe(`${b.orgId}/${b.branchId}/${r.purpose}/${r.id}`);
      const stat = await store.stat(r.object_path);
      expect(stat).not.toBeNull();
      expect(r.byte_size).toBe(stat!.byteSize);
      expect(stat!.contentType).toBe('image/png');
      expect(sniffContentType(stat!.head)).toBe('image/png');
      expect(stat!.byteSize).toBeLessThanOrEqual(MEDIA_RULES[r.purpose as 'branch_gallery'].maxBytes);
    }
    expect(rows.filter((r) => r.purpose === 'branch_background').map((r) => r.id)).toEqual([p.bg]);
    expect(rows.filter((r) => r.purpose === 'branch_gallery').map((r) => r.id).sort()).toEqual([...p.gallery].sort());
  }, 60_000);

  it('a second run stores nothing and changes nothing', async () => {
    const b = await freshBranch();
    const store = memoryObjectStore();
    await seedBranchPictures(owner, b, roster, emptyReport(), store, memoryPut(store));
    const before = { page: await page(b.branchId), rows: await mediaRows(b.branchId) };
    let puts = 0;
    const counting = async () => {
      puts++;
    };
    const again = await seedBranchPictures(owner, b, roster, emptyReport(), store, counting);
    expect(again.created['branch_pictures']).toBe(0);
    expect(puts).toBe(0);
    expect(await page(b.branchId)).toEqual(before.page);
    expect(await mediaRows(b.branchId)).toEqual(before.rows);
  }, 60_000);

  it('keeps a gallery that already has a picture and still gives the background (and the reverse)', async () => {
    const b = await freshBranch();
    const store = memoryObjectStore();
    // a picture a manager added: an attached gallery row in the page's gallery
    await seedBranchPictures(owner, b, roster, emptyReport(), store, memoryPut(store));
    const done = (await page(b.branchId))!;
    const keep = done.gallery[0]!;
    await owner`update app.branch_profiles set background_media_id = null, gallery_media_ids = ${[keep]}::uuid[] where branch_id = ${b.branchId}`;
    const rowsBefore = (await mediaRows(b.branchId)).length;
    const report = await seedBranchPictures(owner, b, roster, emptyReport(), store, memoryPut(store));
    expect(report.created['branch_pictures']).toBe(1);
    const p = (await page(b.branchId))!;
    expect(p.gallery).toEqual([keep]);
    expect(p.bg).not.toBeNull();
    expect(await mediaRows(b.branchId)).toHaveLength(rowsBefore + 1);

    // the reverse: a background stays, an empty gallery is filled
    const bg = p.bg!;
    await owner`update app.branch_profiles set gallery_media_ids = '{}' where branch_id = ${b.branchId}`;
    const rev = await seedBranchPictures(owner, b, roster, emptyReport(), store, memoryPut(store));
    expect(rev.created['branch_pictures']).toBe(6);
    const q = (await page(b.branchId))!;
    expect(q.bg).toBe(bg);
    expect(q.gallery).toHaveLength(6);
  }, 60_000);

  it('gives a branch with no page row nothing and stores nothing', async () => {
    const b = await freshBranch(false);
    let puts = 0;
    const store = memoryObjectStore();
    const report = await seedBranchPictures(owner, b, roster, emptyReport(), store, async () => {
      puts++;
    });
    expect(report.created['branch_pictures']).toBe(0);
    expect(puts).toBe(0);
    expect(await mediaRows(b.branchId)).toHaveLength(0);
  }, 60_000);

  it('a store that fails reports the skip and leaves the page unchanged', async () => {
    const b = await freshBranch();
    const store = memoryObjectStore();
    store.fail();
    const before = await page(b.branchId);
    const report = await seedBranchPictures(owner, b, roster, emptyReport(), store, memoryPut(store));
    expect(report.created['branch_pictures']).toBe(0);
    expect(report.skipped['branch_pictures_storage']).toBe(1);
    expect(await page(b.branchId)).toEqual(before);
    expect(await mediaRows(b.branchId)).toHaveLength(0);
  }, 60_000);

  it('a failing upload (not only a failing signature) also skips and leaves the page unchanged', async () => {
    const b = await freshBranch();
    const store = memoryObjectStore();
    const report = await seedBranchPictures(owner, b, roster, emptyReport(), store, async () => {
      throw new Error('PUT 500');
    });
    expect(report.skipped['branch_pictures_storage']).toBe(1);
    expect((await page(b.branchId))!.bg).toBeNull();
    expect(await mediaRows(b.branchId)).toHaveLength(0);
  }, 60_000);
});

describe('localSeedMain with a failing store', () => {
  it('prints one skip line, finishes the rest of the seed and exits 0', async () => {
    const b = await seedBranch();
    await seedRegularHours(b);
    await seedBranchProfile(b);
    const pool = new Map<string, string>();
    const phone = (kind: string) => (i: number) => {
      const k = `${kind}${i}`;
      const have = pool.get(k);
      if (have) return have;
      const p = randomPhone();
      pool.set(k, p);
      return p;
    };
    const phones: RosterPhones = {
      signIn: Object.fromEntries(Object.keys(LOCAL_PHONES.signIn).map((k) => [k, randomPhone()])) as RosterPhones['signIn'],
      staff: phone('s'),
      member: phone('m'),
    };
    const store = memoryObjectStore();
    store.fail();
    const lines: string[] = [];
    const before = await page(b.branchId);
    const code = await localSeedMain((l) => lines.push(l), { target: b, phones, store, putObject: memoryPut(store) });
    const text = lines.join('\n');
    expect(code).toBe(0);
    expect(text).toMatch(/pictures were skipped/i);
    expect(text).toContain('Seeded Landmark TLV');
    expect(await page(b.branchId)).toMatchObject({ bg: before!.bg, gallery: before!.gallery });
    const [row] = await owner<{ n: number }[]>`select count(*)::int as n from app.branch_profiles where branch_id = ${b.branchId} and latitude is not null`;
    expect(row!.n).toBe(1); // seedBranchLocation, which runs before the pictures, still did its work
  }, 300_000);
});
