import { beforeEach, describe, expect, it, vi } from 'vitest';
import { orientBitmap, type Raster } from '../../src/main/exif';
import { createMediaUpload, MAX_INPUT_BYTES, MAX_TOKENS, TOKEN_TTL_MS } from '../../src/main/media-upload';

const ORIGIN = 'https://abc.supabase.co';
const UPLOAD_URL = `${ORIGIN}/storage/v1/object/upload/sign/profile-media/staff/1/photo.jpg?token=t0k3n`;
const SMALL_URL = `${ORIGIN}/storage/v1/object/upload/sign/profile-media/staff/1/photo-small.jpg?token=sm4ll`;
const BRANCH = '00000000-0000-4000-8000-000000000001';
const MIB = 1_048_576;

const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00];
const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37];
const EXE = [0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00];
const bytesOf = (head: number[], size = head.length) => {
  const out = new Uint8Array(size);
  out.set(head);
  return out;
};

const problem = (status: number, code: string) => ({ ok: false, problem: { status, code, fieldErrors: [] } });
const tooLarge = problem(413, 'MEDIA_TOO_LARGE');
const invalid = problem(400, 'MEDIA_INVALID');

type Encode = (bytes: Uint8Array, maxEdge: number, quality: number, orientation?: number) => Uint8Array | null;

/** A fake image codec: the encoded size is whatever the test says for that (edge, quality). */
function codec(size: (edge: number, quality: number) => number = () => 1000) {
  const calls: { edge: number; quality: number }[] = [];
  const toJpeg = vi.fn<Encode>((_bytes, edge, quality) => {
    calls.push({ edge, quality });
    return bytesOf(JPEG, size(edge, quality));
  });
  return { toJpeg, calls };
}

function setup(over: {
  fetch?: typeof fetch;
  size?: (edge: number, quality: number) => number;
  images?: { toJpeg: ReturnType<typeof vi.fn<Encode>> };
  picked?: string | null;
  file?: Uint8Array;
  fileSize?: number;
  reserve?: (...a: unknown[]) => Promise<unknown>;
  upload_url?: string;
  small_url?: string;
  signedIn?: boolean;
} = {}) {
  let now = 1_000_000;
  const images: ReturnType<typeof codec> = over.images ? { toJpeg: over.images.toJpeg, calls: [] } : codec(over.size);
  const fetch = vi.fn(over.fetch ?? (async () => new Response(null, { status: 200 })));
  const reserveUpload = vi.fn(
    over.reserve ??
      (async (_branch: unknown, body: unknown) => ({
        media_id: 'media-1',
        upload_url: over.upload_url ?? UPLOAD_URL,
        expires_at: '2026-10-28T12:00:00.000Z',
        ...((body as { small?: unknown }).small
          ? { small: { media_id: 'small-1', upload_url: over.small_url ?? SMALL_URL, expires_at: '2026-10-28T12:00:00.000Z' } }
          : {}),
      })),
  );
  let signedIn = over.signedIn ?? true;
  let branchNow = BRANCH;
  const read = vi.fn(async () => over.file ?? bytesOf(JPEG, 100));
  const stat = vi.fn(async () => over.fileSize ?? (over.file ?? bytesOf(JPEG, 100)).byteLength);
  const pickFile = vi.fn(async () => (over.picked === undefined ? 'C:\\pics\\a.jpg' : over.picked));
  const media = createMediaUpload({
    storageOrigin: ORIGIN,
    branchId: () => branchNow,
    fetch: fetch as unknown as typeof globalThis.fetch,
    getClient: () => (signedIn ? ({ reserveUpload } as never) : null),
    pickFile,
    files: { stat, read },
    images,
    now: () => now,
  });
  return {
    media,
    fetch,
    reserveUpload,
    read,
    stat,
    pickFile,
    images,
    advance: (ms: number) => void (now += ms),
    signOut: () => {
      signedIn = false;
      media.clear();
    },
    signIn: () => void (signedIn = true),
    setBranch: (id: string) => void (branchNow = id),
  };
}

const chosen = async (r: Promise<{ ok: boolean; data?: unknown }>) => {
  const res = await r;
  if (!res.ok) throw new Error(`expected ok, got ${JSON.stringify(res)}`);
  return res.data as { file: { token: string; contentType: string; byteSize: number; thumbDataUrl: string | null }; preview: { token: string } | null; pdf: Uint8Array | null };
};

describe('media upload: refusals by content', () => {
  it('a .jpg name with PDF bytes is a certificate, but refused as photo', async () => {
    const pdf = bytesOf(PDF, 2000);
    const { media, images } = setup();
    // The name never reaches main: bytes only. As a photo it is MEDIA_INVALID...
    expect(await media.fromBytes('photo', pdf)).toEqual(invalid);
    expect(images.toJpeg).not.toHaveBeenCalled();
    // ...and as a certificate it is a PDF, kept as it is.
    const c = await chosen(media.fromBytes('certificate', pdf));
    expect(c.file.contentType).toBe('application/pdf');
    expect(c.file.byteSize).toBe(2000);
    expect(c.file.thumbDataUrl).toBeNull();
    expect(c.preview).toBeNull();
    expect(Array.from(c.pdf!.slice(0, 5))).toEqual(PDF.slice(0, 5));
  });

  it('a PDF from the dialog is refused as a photo too', async () => {
    const { media } = setup({ file: bytesOf(PDF, 500), picked: 'C:\\x\\cv.jpg' });
    expect(await media.choose('photo')).toEqual(invalid);
  });

  it('EXE bytes are MEDIA_INVALID', async () => {
    const { media, images } = setup();
    for (const kind of ['photo', 'certificate', 'preview'] as const) {
      expect(await media.fromBytes(kind, bytesOf(EXE, 4000))).toEqual(invalid);
    }
    expect(images.toJpeg).not.toHaveBeenCalled();
  });

  it('an empty file is MEDIA_INVALID', async () => {
    const { media, read } = setup({ file: new Uint8Array(0), fileSize: 0 });
    expect(await media.fromBytes('photo', new Uint8Array(0))).toEqual(invalid);
    expect(await media.choose('photo')).toEqual(invalid);
    expect(read).not.toHaveBeenCalled();
  });

  it('bytes that sniff as an image but do not decode are MEDIA_INVALID', async () => {
    const { media, images } = setup();
    images.toJpeg.mockReturnValueOnce(null);
    expect(await media.fromBytes('photo', bytesOf(PNG, 300))).toEqual(invalid);
  });

  it('anything that is not a Uint8Array is MEDIA_INVALID', async () => {
    const { media } = setup();
    expect(await media.fromBytes('photo', 'JFIF' as never)).toEqual(invalid);
    expect(await media.fromBytes('nope' as never, bytesOf(JPEG, 10))).toEqual(invalid);
  });
});

describe('media upload: size', () => {
  it('60 MiB is MEDIA_TOO_LARGE without reading it all', async () => {
    const { media, read, stat, images } = setup({ fileSize: 60 * MIB, picked: 'C:\\big.jpg' });
    expect(await media.choose('photo')).toEqual(tooLarge);
    expect(stat).toHaveBeenCalledTimes(1);
    expect(read).not.toHaveBeenCalled();
    expect(images.toJpeg).not.toHaveBeenCalled();
  });

  it('a 60 MiB drop is refused before sniffing or decoding', async () => {
    const { media, images } = setup();
    expect(MAX_INPUT_BYTES).toBe(52_428_800);
    expect(await media.fromBytes('certificate', bytesOf(JPEG, 60 * MIB))).toEqual(tooLarge);
    expect(images.toJpeg).not.toHaveBeenCalled();
  });

  it('a photo over 5 MiB after 0.8 retries at 0.6 and then is MEDIA_TOO_LARGE', async () => {
    const { media, images } = setup({ size: () => 6 * MIB });
    expect(await media.fromBytes('photo', bytesOf(JPEG, 9 * MIB))).toEqual(tooLarge);
    expect(images.calls).toEqual([
      { edge: 2000, quality: 0.8 },
      { edge: 2000, quality: 0.6 },
    ]);
  });

  it('a photo that fits at 0.6 is accepted, with a 400 px thumb', async () => {
    const { media, images } = setup({ size: (edge, q) => (edge === 480 ? 5000 : q === 0.8 ? 6 * MIB : 2 * MIB) });
    const c = await chosen(media.fromBytes('photo', bytesOf(PNG, 3 * MIB)));
    expect(c.file.contentType).toBe('image/jpeg');
    expect(c.file.byteSize).toBe(2 * MIB);
    expect(c.file.thumbDataUrl).toMatch(/^data:image\/jpeg;base64,/);
    expect(images.calls.map((x) => x.edge)).toEqual([2000, 2000, 480, 400]);
  });

  it('an image certificate is 3000 px at 0.85 with an 800 px preview token', async () => {
    const { media, images } = setup();
    const c = await chosen(media.fromBytes('certificate', bytesOf(PNG, 1000)));
    expect(c.file.contentType).toBe('image/jpeg');
    expect(c.preview).not.toBeNull();
    expect(c.preview!.token).not.toBe(c.file.token);
    expect(c.pdf).toBeNull();
    expect(images.calls[0]).toEqual({ edge: 3000, quality: 0.85 });
    expect(images.calls).toContainEqual({ edge: 800, quality: 0.8 });
  });

  it('an image certificate over 10 MiB and a PDF over 10 MiB are MEDIA_TOO_LARGE', async () => {
    const big = setup({ size: () => 11 * MIB });
    expect(await big.media.fromBytes('certificate', bytesOf(JPEG, 1000))).toEqual(tooLarge);
    const pdf = setup();
    expect(await pdf.media.fromBytes('certificate', bytesOf(PDF, 11 * MIB))).toEqual(tooLarge);
  });

  it('a certificate preview is an image of at most 1 MiB, re-encoded at 800 px', async () => {
    const { media, images } = setup();
    const c = await chosen(media.fromBytes('preview', bytesOf(PNG, 5000)));
    expect(c.file.contentType).toBe('image/jpeg');
    expect(c.preview).toBeNull();
    expect(c.pdf).toBeNull();
    expect(images.calls[0]).toEqual({ edge: 800, quality: 0.8 });
    const huge = setup({ size: () => 2 * MIB });
    expect(await huge.media.fromBytes('preview', bytesOf(PNG, 5000))).toEqual(tooLarge);
    expect(await huge.media.fromBytes('preview', bytesOf(PDF, 5000))).toEqual(invalid);
  });
});

describe('media upload: the dialog', () => {
  it('resolves null when the dialog is cancelled', async () => {
    const { media, stat } = setup({ picked: null });
    expect(await media.choose('photo')).toEqual({ ok: true, data: null });
    expect(stat).not.toHaveBeenCalled();
  });

  it('asks the dialog for the right kind and reads the chosen file', async () => {
    const { media, pickFile, read } = setup();
    await chosen(media.choose('certificate'));
    expect(pickFile).toHaveBeenCalledWith('certificate');
    expect(read).toHaveBeenCalledWith('C:\\pics\\a.jpg');
  });

  it('a file that cannot be read is MEDIA_INVALID', async () => {
    const s = setup();
    s.read.mockRejectedValueOnce(new Error('EBUSY'));
    expect(await s.media.choose('photo')).toEqual(invalid);
  });

  it('is refused when nobody is signed in', async () => {
    const s = setup({ signedIn: false });
    expect(await s.media.choose('photo')).toEqual(problem(401, 'UNAUTHENTICATED'));
    expect(await s.media.fromBytes('photo', bytesOf(JPEG, 10))).toEqual(problem(401, 'UNAUTHENTICATED'));
    expect(s.pickFile).not.toHaveBeenCalled();
  });
});

describe('media upload: uploading', () => {
  it('reserves at the chosen branch', async () => {
    const OTHER = '00000000-0000-4000-8000-000000000002';
    const s = setup({ size: () => 4321 });
    const c = await chosen(s.media.fromBytes('photo', bytesOf(PNG, 9000)));
    expect((await s.media.upload(c.file.token, 'staff_photo', 'trainer')).ok).toBe(true);
    expect(s.reserveUpload.mock.calls[0]?.[0]).toBe(BRANCH);
    // The branch is read at each upload, so a switch takes effect at once.
    s.setBranch(OTHER);
    expect((await s.media.upload(c.file.token, 'staff_photo', 'trainer')).ok).toBe(true);
    expect(s.reserveUpload.mock.calls[1]?.[0]).toBe(OTHER);
  });

  it('upload PUTs the prepared bytes to upload_url with the sniffed content-type', async () => {
    const s = setup({ size: () => 4321 });
    const c = await chosen(s.media.fromBytes('photo', bytesOf(PNG, 9000)));
    const res = await s.media.upload(c.file.token, 'staff_photo', 'trainer');
    expect(res).toEqual({ ok: true, data: { media_id: 'media-1' } });
    expect(s.reserveUpload).toHaveBeenCalledWith(
      BRANCH,
      { purpose: 'staff_photo', content_type: 'image/jpeg', byte_size: 4321, small: { content_type: 'image/jpeg', byte_size: 4321 } },
      'trainer',
    );
    expect(s.fetch).toHaveBeenCalledTimes(2);
    const [url, init] = s.fetch.mock.calls[1] as unknown as [string, RequestInit];
    expect(url).toBe(UPLOAD_URL);
    expect(init.method).toBe('PUT');
    expect(init.redirect).toBe('error');
    expect(init.credentials).toBe('omit');
    expect(new Headers(init.headers).get('content-type')).toBe('image/jpeg');
    expect(new Headers(init.headers).get('authorization')).toBeNull();
    expect((init.body as Uint8Array).byteLength).toBe(4321);
  });

  it('puts a PDF certificate with application/pdf', async () => {
    const s = setup();
    const c = await chosen(s.media.fromBytes('certificate', bytesOf(PDF, 700)));
    expect(await s.media.upload(c.file.token, 'certificate_file', 'manager')).toEqual({ ok: true, data: { media_id: 'media-1' } });
    expect(new Headers((s.fetch.mock.calls[0]![1] as RequestInit).headers).get('content-type')).toBe('application/pdf');
    expect(s.reserveUpload.mock.calls[0]![1]).toEqual({ purpose: 'certificate_file', content_type: 'application/pdf', byte_size: 700 });
  });

  it('a certificate reserves without small', async () => {
    const s = setup();
    const c = await chosen(s.media.fromBytes('certificate', bytesOf(JPEG, 80)));
    await s.media.upload(c.file.token, 'certificate_file', 'manager');
    await s.media.upload(c.preview!.token, 'certificate_preview', 'manager');
    for (const call of s.reserveUpload.mock.calls) expect(call[1]).not.toHaveProperty('small');
    expect(s.fetch).toHaveBeenCalledTimes(2);
  });

  it('a photo carries a 480 px small within 262,144 bytes', async () => {
    const s = setup({ size: (edge, quality) => (edge === 480 && quality === 0.8 ? 300_000 : 4000) });
    const c = await chosen(s.media.fromBytes('photo', bytesOf(PNG, 9000)));
    expect(c.file.byteSize).toBe(4000);
    expect(s.images.calls.filter((k) => k.edge === 480)).toEqual([
      { edge: 480, quality: 0.8 },
      { edge: 480, quality: 0.6 },
    ]);
    await s.media.upload(c.file.token, 'staff_photo', 'trainer');
    expect((s.reserveUpload.mock.calls[0]![1] as { small: unknown }).small).toEqual({ content_type: 'image/jpeg', byte_size: 4000 });
    expect(((s.fetch.mock.calls[0]![1] as RequestInit).body as Uint8Array).byteLength).toBeLessThanOrEqual(262_144);
    // A small that cannot be made within the cap fails the whole photo.
    const big = setup({ size: (edge) => (edge === 480 ? 300_000 : 4000) });
    expect(await big.media.fromBytes('photo', bytesOf(PNG, 9000))).toEqual(tooLarge);
  });

  it('upload reserves with small and PUTs the small, then the photo', async () => {
    const s = setup({ size: (edge) => (edge === 480 ? 700 : 4321) });
    const c = await chosen(s.media.fromBytes('photo', bytesOf(PNG, 9000)));
    const res = await s.media.upload(c.file.token, 'staff_photo', 'trainer');
    expect(res).toEqual({ ok: true, data: { media_id: 'media-1' } });
    expect(s.fetch.mock.calls.map((k) => k[0])).toEqual([SMALL_URL, UPLOAD_URL]);
    const sizes = s.fetch.mock.calls.map((k) => ((k[1] as RequestInit).body as Uint8Array).byteLength);
    expect(sizes).toEqual([700, 4321]);
    for (const k of s.fetch.mock.calls) expect(new Headers((k[1] as RequestInit).headers).get('content-type')).toBe('image/jpeg');
  });

  it('a failed small PUT stops before the photo PUT', async () => {
    let n = 0;
    const s = setup({ fetch: (async () => new Response(null, { status: n++ === 0 ? 500 : 200 })) as unknown as typeof fetch });
    const c = await chosen(s.media.fromBytes('photo', bytesOf(JPEG, 50)));
    expect(await s.media.upload(c.file.token, 'staff_photo', 'trainer')).toEqual(problem(502, 'UPLOAD_FAILED'));
    expect(s.fetch).toHaveBeenCalledTimes(1);
  });

  it('a reserve without the small that was asked for fails and PUTs nothing', async () => {
    const s = setup({ reserve: async () => ({ media_id: 'media-1', upload_url: UPLOAD_URL, expires_at: 'x' }) });
    const c = await chosen(s.media.fromBytes('photo', bytesOf(JPEG, 50)));
    expect(await s.media.upload(c.file.token, 'staff_photo', 'trainer')).toEqual(problem(502, 'UPLOAD_FAILED'));
    expect(s.fetch).not.toHaveBeenCalled();
  });

  it('a small upload_url on another origin is refused and nothing is PUT', async () => {
    for (const bad of [
      'https://evil.example/storage/v1/object/upload/sign/a/b.jpg?token=t',
      'http://abc.supabase.co/storage/v1/object/upload/sign/a/b.jpg',
      `${ORIGIN}/storage/v1/object/sign/a/b.jpg`,
      'not a url',
      '',
    ]) {
      const s = setup({ small_url: bad });
      const c = await chosen(s.media.fromBytes('photo', bytesOf(JPEG, 50)));
      expect(await s.media.upload(c.file.token, 'staff_photo', 'trainer')).toEqual(problem(502, 'UPLOAD_FAILED'));
      expect(s.fetch).not.toHaveBeenCalled();
    }
  });

  it('reserves fresh on every call', async () => {
    const s = setup();
    const c = await chosen(s.media.fromBytes('photo', bytesOf(JPEG, 50)));
    await s.media.upload(c.file.token, 'staff_photo', 'trainer');
    await s.media.upload(c.file.token, 'staff_background', 'trainer');
    expect(s.reserveUpload).toHaveBeenCalledTimes(2);
    expect(s.fetch).toHaveBeenCalledTimes(4);
  });

  it('an upload_url on another origin is refused and nothing is PUT', async () => {
    for (const bad of [
      'https://evil.example/storage/v1/object/upload/sign/a/b.jpg?token=t',
      'https://abc.supabase.co.evil.example/storage/v1/object/upload/sign/a/b.jpg',
      'http://abc.supabase.co/storage/v1/object/upload/sign/a/b.jpg',
      `${ORIGIN}/storage/v1/object/sign/a/b.jpg`,
      `${ORIGIN}/storage/v1/object/upload/sign/../../public/b.jpg`,
      'https://x@abc.supabase.co/storage/v1/object/upload/sign/a/b.jpg',
      'not a url',
      '',
    ]) {
      const s = setup({ upload_url: bad });
      const c = await chosen(s.media.fromBytes('photo', bytesOf(JPEG, 50)));
      expect(await s.media.upload(c.file.token, 'staff_photo', 'trainer')).toEqual(problem(502, 'UPLOAD_FAILED'));
      expect(s.fetch).not.toHaveBeenCalled();
    }
  });

  it('a failed PUT is UPLOAD_FAILED (502): a bad status, a thrown error, a refused redirect', async () => {
    for (const f of [
      async () => new Response('no', { status: 403 }),
      async () => new Response('no', { status: 500 }),
      async () => {
        throw new TypeError('fetch failed');
      },
    ]) {
      const s = setup({ fetch: f as unknown as typeof fetch });
      const c = await chosen(s.media.fromBytes('photo', bytesOf(JPEG, 50)));
      expect(await s.media.upload(c.file.token, 'staff_photo', 'trainer')).toEqual(problem(502, 'UPLOAD_FAILED'));
    }
  });

  it('a reserve failure is the API problem itself; a network failure stays network', async () => {
    const { ApiProblem, ApiNetworkError } = await import('@omni/api-client');
    const p = setup({
      reserve: async () => {
        throw new ApiProblem({ status: 400, code: 'MEDIA_INVALID', message: 'm' });
      },
    });
    const c1 = await chosen(p.media.fromBytes('photo', bytesOf(JPEG, 50)));
    expect(await p.media.upload(c1.file.token, 'staff_photo', 'trainer')).toMatchObject({ ok: false, problem: { status: 400, code: 'MEDIA_INVALID' } });
    expect(p.fetch).not.toHaveBeenCalled();
    const n = setup({
      reserve: async () => {
        throw new ApiNetworkError('down');
      },
    });
    const c2 = await chosen(n.media.fromBytes('photo', bytesOf(JPEG, 50)));
    expect(await n.media.upload(c2.file.token, 'staff_photo', 'trainer')).toEqual({ ok: false, network: true });
  });

  it('a staff_photo upload with a certificate token is refused', async () => {
    const s = setup();
    const cert = await chosen(s.media.fromBytes('certificate', bytesOf(JPEG, 80)));
    const photo = await chosen(s.media.fromBytes('photo', bytesOf(JPEG, 80)));
    expect(await s.media.upload(cert.file.token, 'staff_photo', 'trainer')).toMatchObject({ ok: false, problem: { code: 'INVALID_REQUEST' } });
    expect(await s.media.upload(cert.preview!.token, 'certificate_file', 'trainer')).toMatchObject({ ok: false, problem: { code: 'INVALID_REQUEST' } });
    expect(await s.media.upload(photo.file.token, 'certificate_file', 'trainer')).toMatchObject({ ok: false, problem: { code: 'INVALID_REQUEST' } });
    expect(await s.media.upload(photo.file.token, 'certificate_preview', 'trainer')).toMatchObject({ ok: false, problem: { code: 'INVALID_REQUEST' } });
    expect(await s.media.upload(photo.file.token, 'nonsense' as never, 'trainer')).toMatchObject({ ok: false, problem: { code: 'INVALID_REQUEST' } });
    expect(s.reserveUpload).not.toHaveBeenCalled();
    expect(s.fetch).not.toHaveBeenCalled();
    // The fitting purposes work: a certificate token for certificate_file, its preview token for certificate_preview.
    expect((await s.media.upload(cert.file.token, 'certificate_file', 'trainer')).ok).toBe(true);
    expect((await s.media.upload(cert.preview!.token, 'certificate_preview', 'trainer')).ok).toBe(true);
    for (const purpose of ['staff_photo', 'staff_background', 'branch_background', 'branch_gallery'] as const) {
      expect((await s.media.upload(photo.file.token, purpose, 'manager')).ok).toBe(true);
    }
  });

  it('accepts every staff role, the new ones included', async () => {
    const s = setup();
    const c = await chosen(s.media.fromBytes('photo', bytesOf(JPEG, 80)));
    for (const role of ['vice_manager', 'fitness_manager', 'area_manager', 'chain_admin'] as const) {
      expect((await s.media.upload(c.file.token, 'staff_photo', role)).ok).toBe(true);
    }
  });

  it('refuses a role that is not an acting role', async () => {
    const s = setup();
    const c = await chosen(s.media.fromBytes('photo', bytesOf(JPEG, 80)));
    expect(await s.media.upload(c.file.token, 'staff_photo', 'admin' as never)).toMatchObject({ ok: false, problem: { code: 'INVALID_REQUEST' } });
    expect(s.reserveUpload).not.toHaveBeenCalled();
  });
});

describe('media upload: how long a token lives', () => {
  it('a token from before sign-out is unknown', async () => {
    const s = setup();
    const c = await chosen(s.media.fromBytes('photo', bytesOf(JPEG, 80)));
    s.signOut();
    s.signIn();
    expect(await s.media.upload(c.file.token, 'staff_photo', 'trainer')).toEqual(invalid);
    expect(s.reserveUpload).not.toHaveBeenCalled();
    expect(s.fetch).not.toHaveBeenCalled();
  });

  it('an unknown token and a discarded one are unknown', async () => {
    const s = setup();
    expect(await s.media.upload('nope', 'staff_photo', 'trainer')).toEqual(invalid);
    const c = await chosen(s.media.fromBytes('photo', bytesOf(JPEG, 80)));
    s.media.discard(c.file.token);
    expect(await s.media.upload(c.file.token, 'staff_photo', 'trainer')).toEqual(invalid);
    // Discarding a token that is not there, or not a string, does nothing.
    s.media.discard('nope');
    s.media.discard(5 as never);
  });

  it('discarding a certificate also drops its preview token', async () => {
    const s = setup();
    const c = await chosen(s.media.fromBytes('certificate', bytesOf(JPEG, 80)));
    s.media.discard(c.file.token);
    expect(await s.media.upload(c.preview!.token, 'certificate_preview', 'trainer')).toEqual(invalid);
  });

  it('a token expires after 30 minutes', async () => {
    expect(TOKEN_TTL_MS).toBe(30 * 60_000);
    const s = setup();
    const c = await chosen(s.media.fromBytes('photo', bytesOf(JPEG, 80)));
    s.advance(TOKEN_TTL_MS - 1);
    expect((await s.media.upload(c.file.token, 'staff_photo', 'trainer')).ok).toBe(true);
    s.advance(2);
    expect(await s.media.upload(c.file.token, 'staff_photo', 'trainer')).toEqual(invalid);
  });

  it('keeps at most 24 tokens and drops the oldest first', async () => {
    expect(MAX_TOKENS).toBe(24);
    const s = setup();
    const tokens: string[] = [];
    for (let i = 0; i < 25; i += 1) tokens.push((await chosen(s.media.fromBytes('photo', bytesOf(JPEG, 80)))).file.token);
    expect(await s.media.upload(tokens[0]!, 'staff_photo', 'trainer')).toEqual(invalid);
    expect((await s.media.upload(tokens[1]!, 'staff_photo', 'trainer')).ok).toBe(true);
    expect((await s.media.upload(tokens[24]!, 'staff_photo', 'trainer')).ok).toBe(true);
  });

  it('tokens are random and not guessable from each other', async () => {
    const s = setup();
    const a = (await chosen(s.media.fromBytes('photo', bytesOf(JPEG, 80)))).file.token;
    const b = (await chosen(s.media.fromBytes('photo', bytesOf(JPEG, 80)))).file.token;
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[0-9a-f-]{32,}$/);
  });
});

describe('media upload: the session ends mid-way', () => {
  let s: ReturnType<typeof setup>;
  beforeEach(() => {
    s = setup();
  });

  it('a session that ends while the URL is being reserved sends no PUT', async () => {
    const c = await chosen(s.media.fromBytes('photo', bytesOf(JPEG, 80)));
    let release!: () => void;
    s.reserveUpload.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ media_id: 'm', upload_url: UPLOAD_URL, expires_at: 'x' });
        }),
    );
    const pending = s.media.upload(c.file.token, 'staff_photo', 'trainer');
    await Promise.resolve();
    s.signOut();
    release();
    expect(await pending).toEqual(problem(401, 'UNAUTHENTICATED'));
    expect(s.fetch).not.toHaveBeenCalled();
  });

  it('a session that ends during the PUT gives no media_id', async () => {
    const c = await chosen(s.media.fromBytes('photo', bytesOf(JPEG, 80)));
    let release!: () => void;
    s.fetch.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve(new Response(null, { status: 200 }));
        }),
    );
    const pending = s.media.upload(c.file.token, 'staff_photo', 'trainer');
    await vi.waitFor(() => expect(s.fetch).toHaveBeenCalled());
    s.signOut();
    release();
    expect(await pending).toEqual(problem(401, 'UNAUTHENTICATED'));
  });

  it('a file chosen after the session ended is not kept for the next account', async () => {
    let release!: (b: Uint8Array) => void;
    s.read.mockImplementationOnce(
      () =>
        new Promise<Uint8Array>((resolve) => {
          release = resolve;
        }),
    );
    const pending = s.media.choose('photo');
    await vi.waitFor(() => expect(s.read).toHaveBeenCalled());
    s.signOut();
    s.signIn();
    release(bytesOf(JPEG, 80));
    expect(await pending).toEqual(problem(401, 'UNAUTHENTICATED'));
  });
});

describe('media upload: EXIF orientation', () => {
  /** A JPEG head whose APP1 Exif segment says Orientation = `o` (big-endian), then padding. */
  const tagged = (o: number) =>
    bytesOf(
      [
        0xff, 0xd8, 0xff, 0xe1, 0x00, 0x22, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0x00, 0x2a, 0, 0, 0, 8, 0x00, 0x01, 0x01, 0x12, 0x00, 0x03, 0, 0, 0, 1, 0, o, 0, 0, 0, 0, 0, 0,
        0xff, 0xd9,
      ],
      200,
    );

  /**
   * A fake codec over a 2 x 3 picture whose pixel n is [n, n, n, 255]. It applies the orientation it is given and
   * "encodes" the result as a JPEG head, width, height and the pixels, so a test can read what was stored.
   */
  function pictureCodec() {
    const toJpeg = vi.fn<Encode>((_bytes, _edge, _quality, orientation = 1) => {
      const src: Raster = { width: 2, height: 3, data: Uint8Array.from([1, 2, 3, 4, 5, 6].flatMap((n) => [n, n, n, 255])) };
      const out = orientBitmap(src, orientation);
      return Uint8Array.from([...JPEG, out.width, out.height, ...out.data]);
    });
    return { toJpeg };
  }
  const stored = async (s: ReturnType<typeof setup>, bytes: Uint8Array) => {
    const c = await chosen(s.media.fromBytes('photo', bytes));
    await s.media.upload(c.file.token, 'staff_photo', 'trainer');
    // The small goes first; the photo is the second PUT.
    const body = (s.fetch.mock.calls[1]?.[1] as { body: Uint8Array }).body;
    const at = JPEG.length;
    return { width: body[at], height: body[at + 1], ids: Array.from({ length: 6 }, (_, i) => body[at + 2 + i * 4]) };
  };

  it('a portrait JPEG with orientation 6 is stored upright', async () => {
    const s = setup({ images: pictureCodec() });
    expect(await stored(s, tagged(6))).toEqual({ width: 3, height: 2, ids: [5, 3, 1, 6, 4, 2] });
    expect(s.images.toJpeg.mock.calls[0]?.[3]).toBe(6);
  });

  it('orientation 8 is stored upright too', async () => {
    const s = setup({ images: pictureCodec() });
    expect(await stored(s, tagged(8))).toEqual({ width: 3, height: 2, ids: [2, 4, 6, 1, 3, 5] });
  });

  it('orientation 1, no EXIF and a PNG are untouched', async () => {
    for (const bytes of [tagged(1), bytesOf(JPEG, 200), bytesOf(PNG, 200)]) {
      const s = setup({ images: pictureCodec() });
      expect(await stored(s, bytes)).toEqual({ width: 2, height: 3, ids: [1, 2, 3, 4, 5, 6] });
      expect(s.images.toJpeg.mock.calls[0]?.[3] ?? 1).toBe(1);
    }
  });

  it('an image certificate is turned upright once, not again for its preview', async () => {
    const s = setup({ images: pictureCodec() });
    await chosen(s.media.fromBytes('certificate', tagged(6)));
    const orientations = s.images.toJpeg.mock.calls.map((c) => c[3] ?? 1);
    expect(orientations[0]).toBe(6);
    // The preview is made from the upright JPEG, which carries no EXIF.
    expect(orientations.slice(1).every((o) => o === 1)).toBe(true);
  });
});
