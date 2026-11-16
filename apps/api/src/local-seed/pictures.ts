import { randomUUID } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { MEDIA_RULES } from '@omni/booking-domain/profile';
import type postgres from 'postgres';
import type { ObjectStore } from '../media/store.js';
import { seedId } from './ids.js';
import type { Roster } from './roster.js';
import { SEED_ACCOUNT_KEY, type SeedReport, type SeedTarget } from './write.js';

/** Uploads the bytes to a signed Storage URL. A non-2xx answer or a network error throws. */
export type PutObject = (url: string, bytes: Uint8Array, contentType: string) => Promise<void>;

/**
 * The PUT the API's clients make (apps/desktop/src/main/media-upload.ts): method PUT, only a content-type header (the
 * signed URL carries its own token), no redirects, a 30 s cap.
 */
export const putSignedObject: PutObject = async (url, bytes, contentType) => {
  const res = await fetch(url, {
    method: 'PUT',
    headers: { 'content-type': contentType },
    body: bytes as NonNullable<RequestInit['body']>,
    redirect: 'error',
    credentials: 'omit',
    signal: AbortSignal.timeout(30_000),
  });
  void res.body?.cancel().catch(() => undefined);
  if (res.status < 200 || res.status > 299) throw new Error(`PUT ${res.status}`);
};

export interface PictureFile {
  width: number;
  height: number;
  bytes: Uint8Array;
}

// PNG by hand: signature, IHDR, one IDAT (zlib) and IEND; 8-bit RGB, filter type 0 on every row. Deterministic: the same
// input gives the same bytes on one Node/zlib build.

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  out.set(data, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

type Rgb = readonly [number, number, number];

/** A diagonal two-colour gradient cut into square blocks of one flat colour each, so it is plainly synthetic. */
function picture(width: number, height: number, from: Rgb, to: Rgb, block: number): PictureFile {
  const raw = Buffer.alloc(height * (1 + width * 3));
  const span = Math.max(1, Math.floor((width - 1) / block) + Math.floor((height - 1) / block));
  let at = 0;
  for (let y = 0; y < height; y++) {
    raw[at++] = 0; // filter: none
    const by = Math.floor(y / block);
    for (let x = 0; x < width; x++) {
      const t = (Math.floor(x / block) + by) / span;
      for (let c = 0; c < 3; c++) raw[at++] = Math.round(from[c]! + (to[c]! - from[c]!) * t);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: RGB
  const bytes = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', new Uint8Array(0)),
  ]);
  return { width, height, bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length) };
}

const GALLERY_COLOURS: readonly [Rgb, Rgb][] = [
  [[250, 204, 21], [24, 24, 27]],
  [[37, 99, 235], [250, 250, 250]],
  [[22, 163, 74], [20, 83, 45]],
  [[220, 38, 38], [254, 202, 202]],
  [[147, 51, 234], [243, 232, 255]],
  [[234, 88, 12], [67, 20, 7]],
];

/** The seeded pictures: one 1600 x 900 background and six 800 x 800 gallery pictures, each a different gradient. */
export function branchPictureFiles(): { background: PictureFile; gallery: PictureFile[] } {
  return {
    background: picture(1600, 900, [24, 24, 27], [250, 204, 21], 100),
    gallery: GALLERY_COLOURS.map(([a, b], i) => picture(800, 800, a, b, 80 + i * 10)),
  };
}

type PageState = { id: string; background_media_id: string | null; gallery_media_ids: string[] };

/**
 * Gives the branch page one background and six gallery pictures, stored as the API stores uploads (object in Storage,
 * `app.media_objects` row `attached`, slot on `app.branch_profiles`). Like seedBranchLocation it only fills what is empty: a
 * background that is there stays, a gallery with any picture stays, and a branch with no page row gets nothing.
 *
 * The objects are written first, then the rows and the page in one transaction, so the page never points at a missing
 * object. If a store step fails nothing is written to the database and the step reports the skip; if the transaction
 * fails after the uploads, the objects are orphans in local Storage, which is acceptable here. The uploader is the seed
 * account, which seedPeopleAndAvailability creates.
 */
export async function seedBranchPictures(
  owner: postgres.Sql,
  target: SeedTarget,
  _roster: Roster,
  report: SeedReport,
  store: ObjectStore,
  put: PutObject = putSignedObject,
): Promise<SeedReport> {
  report.created['branch_pictures'] ??= 0;
  const { orgId, branchId } = target;
  const read = async (): Promise<PageState | undefined> =>
    (
      await owner<PageState[]>`
        select id::text, background_media_id::text, gallery_media_ids::text[]
          from app.branch_profiles where organization_id = ${orgId} and branch_id = ${branchId}`
    )[0];
  const page = await read();
  if (page === undefined) return report;
  const needBackground = page.background_media_id === null;
  const needGallery = page.gallery_media_ids.length === 0;
  if (!needBackground && !needGallery) return report;

  const files = branchPictureFiles();
  const wanted: { id: string; purpose: 'branch_background' | 'branch_gallery'; file: PictureFile; path: string }[] = [];
  const want = (purpose: 'branch_background' | 'branch_gallery', file: PictureFile): void => {
    const id = randomUUID();
    wanted.push({ id, purpose, file, path: `${orgId}/${branchId}/${purpose}/${id}` });
  };
  if (needBackground) want('branch_background', files.background);
  if (needGallery) for (const g of files.gallery) want('branch_gallery', g);
  for (const w of wanted) {
    if (w.file.bytes.length > MEDIA_RULES[w.purpose].maxBytes) throw new Error('SEED_PICTURE_TOO_LARGE');
  }

  try {
    for (const w of wanted) {
      const signed = await store.signUpload(w.path);
      await put(signed.url, w.file.bytes, 'image/png');
    }
  } catch {
    report.skipped['branch_pictures_storage'] = (report.skipped['branch_pictures_storage'] ?? 0) + 1;
    return report;
  }

  const accountId = seedId(SEED_ACCOUNT_KEY);
  const written = await owner.begin(async (tx) => {
    // Lock the page and look again: a manager may have filled a slot while the files were uploading.
    const [locked] = await tx<PageState[]>`
      select id::text, background_media_id::text, gallery_media_ids::text[]
        from app.branch_profiles where organization_id = ${orgId} and branch_id = ${branchId} for update`;
    if (locked === undefined) return 0;
    const useBackground = needBackground && locked.background_media_id === null;
    const useGallery = needGallery && locked.gallery_media_ids.length === 0;
    const used = wanted.filter((w) => (w.purpose === 'branch_background' ? useBackground : useGallery));
    if (used.length === 0) return 0;
    for (const w of used) {
      await tx`
        insert into app.media_objects
          (id, organization_id, branch_id, purpose, content_type, declared_byte_size, byte_size, object_path, state,
           uploaded_by_account_id, attached_at)
        values (${w.id}::uuid, ${orgId}::uuid, ${branchId}::uuid, ${w.purpose}, 'image/png', ${w.file.bytes.length},
                ${w.file.bytes.length}, ${w.path}, 'attached', ${accountId}::uuid, pg_catalog.now())`;
    }
    const bg = used.find((w) => w.purpose === 'branch_background')?.id ?? null;
    const gallery = used.filter((w) => w.purpose === 'branch_gallery').map((w) => w.id);
    await tx`
      update app.branch_profiles
         set background_media_id = coalesce(${bg}::uuid, background_media_id),
             gallery_media_ids = case when ${useGallery} then ${gallery}::uuid[] else gallery_media_ids end
       where id = ${locked.id}::uuid`;
    return used.length;
  });
  report.created['branch_pictures'] = (report.created['branch_pictures'] ?? 0) + written;
  return report;
}
