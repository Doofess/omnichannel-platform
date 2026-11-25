import { randomUUID } from 'node:crypto';
import type { ActingRole } from '@omni/api-client';
import { SMALL_MEDIA, STAFF_ROLES } from '@omni/booking-domain';
import { checkUploadRequest, MEDIA_RULES, sniffContentType, type MediaContentType, type MediaPurpose } from '@omni/booking-domain/profile';
import { MAX_INPUT_BYTES, type BridgeResult, type Chosen, type FileKind, type PreparedRef } from '../shared/bridge';
import { problemResult, toBridgeResult, type ApiClientLike } from './api-bridge';
import { readOrientation } from './exif';
import { allowedStorageLink, trustedStorageOrigin } from './media-fetch';

export { MAX_INPUT_BYTES };
/** A prepared file is forgotten this long after it was prepared. */
export const TOKEN_TTL_MS = 30 * 60_000;
/** At most this many prepared files are kept; the oldest goes first. */
export const MAX_TOKENS = 24;
/** The PUT of a file (at most 10 MiB) gets this long. */
export const PUT_CAP_MS = 60_000;

const UPLOAD_PATH = '/storage/v1/object/upload/sign/';

const PURPOSES_OF: Record<FileKind, readonly MediaPurpose[]> = {
  photo: ['staff_photo', 'staff_background', 'branch_background', 'branch_gallery'],
  certificate: ['certificate_file'],
  preview: ['certificate_preview'],
};
const KINDS = Object.keys(PURPOSES_OF);
const ROLES: readonly string[] = ['member', ...STAFF_ROLES] satisfies ActingRole[];
const IMAGE_TYPES: readonly MediaContentType[] = ['image/jpeg', 'image/png'];

const invalid = () => problemResult(400, 'MEDIA_INVALID');
const tooLarge = () => problemResult(413, 'MEDIA_TOO_LARGE');
const uploadFailed = () => problemResult(502, 'UPLOAD_FAILED');
const unauthenticated = () => problemResult(401, 'UNAUTHENTICATED');
const badRequest = () => problemResult(400, 'INVALID_REQUEST');

export interface ImageCodec {
  /**
   * The image as a JPEG whose longest edge is at most `maxEdge` px (never enlarged), at `quality` 0 to 1; null when
   * the bytes do not decode. A JPEG drops EXIF, including location, so the codec turns the picture upright by the
   * EXIF `orientation` (1 to 8) it is given; the decoder does not.
   */
  toJpeg(bytes: Uint8Array, maxEdge: number, quality: number, orientation: number): Uint8Array | null;
}

export interface MediaUploadDeps {
  /** `new URL(config.supabaseUrl).origin`: the only origin an upload may go to. */
  storageOrigin: string;
  /** The branch the signed-in session works in, read at each upload. */
  branchId(): string;
  fetch: typeof fetch;
  /** The signed-in session's API client, or null. `reserveUpload` is called on it directly; it is not a bridge method. */
  getClient(): ApiClientLike | null;
  /** The Windows file window on the main window; the chosen path, or null when cancelled. */
  pickFile(kind: Exclude<FileKind, 'preview'>): Promise<string | null>;
  files: { stat(path: string): Promise<number>; read(path: string): Promise<Uint8Array> };
  images: ImageCodec;
  now(): number;
}

export interface MediaUpload {
  choose(kind: Exclude<FileKind, 'preview'>): Promise<BridgeResult<Chosen | null>>;
  /** `bytes` come from the renderer and are untrusted. */
  fromBytes(kind: FileKind, bytes: Uint8Array): Promise<BridgeResult<Chosen>>;
  upload(token: string, purpose: MediaPurpose, role: ActingRole): Promise<BridgeResult<{ media_id: string }>>;
  discard(token: string): void;
  /** Drops every prepared file and ends every upload in flight. Called at each session end. */
  clear(): void;
}

/** `small` is the D429 small version of a photo (a JPEG, 480 px, within SMALL_MEDIA.maxBytes); null for everything else. */
type Held = { kind: FileKind; contentType: MediaContentType; bytes: Uint8Array; at: number; companion: string | null; small: Uint8Array | null };
type Sized = { jpeg: Uint8Array } | 'invalid' | 'tooLarge';

export function createMediaUpload(deps: MediaUploadDeps): MediaUpload {
  const trusted = trustedStorageOrigin(deps.storageOrigin);
  const held = new Map<string, Held>();
  // Bumped at every session end. Work that began under an older number gives up, so a file chosen or reserved for one
  // account can never be stored for, or sent as, the next.
  let epoch = 0;

  const purge = () => {
    const cutoff = deps.now() - TOKEN_TTL_MS;
    for (const [token, entry] of held) if (entry.at < cutoff) held.delete(token);
  };
  function remember(entry: Omit<Held, 'at' | 'companion' | 'small'> & { small?: Uint8Array }, companion: string | null = null): string {
    const token = randomUUID();
    held.set(token, { ...entry, small: entry.small ?? null, at: deps.now(), companion });
    // A Map iterates in insertion order, so the first key is the oldest.
    while (held.size > MAX_TOKENS) held.delete(held.keys().next().value as string);
    return token;
  }

  /** The image as a JPEG within `cap` bytes, trying each quality in turn. */
  function shrink(bytes: Uint8Array, maxEdge: number, qualities: readonly number[], cap: number): Sized {
    let big = false;
    const orientation = readOrientation(bytes);
    for (const quality of qualities) {
      const jpeg = deps.images.toJpeg(bytes, maxEdge, quality, orientation);
      if (jpeg === null || jpeg.byteLength === 0) return 'invalid';
      if (jpeg.byteLength <= cap) return { jpeg };
      big = true;
    }
    return big ? 'tooLarge' : 'invalid';
  }
  const thumbOf = (jpeg: Uint8Array): string | null => {
    const small = deps.images.toJpeg(jpeg, 400, 0.8, 1);
    return small ? `data:image/jpeg;base64,${Buffer.from(small).toString('base64')}` : null;
  };
  const refOf = (token: string, contentType: MediaContentType, byteSize: number, thumbDataUrl: string | null): PreparedRef => ({
    token,
    contentType,
    byteSize,
    thumbDataUrl,
  });
  const refused = (r: 'invalid' | 'tooLarge') => (r === 'invalid' ? invalid() : tooLarge());

  /** Checks and shrinks the bytes, then keeps the result in main. Sync: nothing can end the session in between. */
  function prepare(kind: FileKind, bytes: unknown): BridgeResult<Chosen> {
    if (!KINDS.includes(kind) || !(bytes instanceof Uint8Array) || bytes.byteLength === 0) return invalid();
    // Size first: a huge input is never sniffed or decoded.
    if (bytes.byteLength > MAX_INPUT_BYTES) return tooLarge();
    const type = sniffContentType(bytes);
    if (type === null) return invalid();

    if (kind === 'certificate' && type === 'application/pdf') {
      if (bytes.byteLength > MEDIA_RULES.certificate_file.maxBytes) return tooLarge();
      // Copied: the renderer's buffer is not ours to keep, and the copy is what the renderer draws page 1 from.
      const pdf = Uint8Array.from(bytes);
      const token = remember({ kind, contentType: type, bytes: pdf });
      return { ok: true, data: { file: refOf(token, type, pdf.byteLength, null), preview: null, pdf } };
    }
    // A PDF is only for a certificate.
    if (!IMAGE_TYPES.includes(type)) return invalid();

    if (kind === 'photo') {
      const sized = shrink(bytes, 2000, [0.8, 0.6], MEDIA_RULES.staff_photo.maxBytes);
      if (typeof sized === 'string') return refused(sized);
      // D429: the small version comes from the finished picture through the same encoder; if it cannot be made, the photo fails.
      const small = shrink(sized.jpeg, SMALL_MEDIA.maxEdgePx, [0.8, 0.6], SMALL_MEDIA.maxBytes);
      if (typeof small === 'string') return refused(small);
      const token = remember({ kind, contentType: 'image/jpeg', bytes: sized.jpeg, small: small.jpeg });
      return { ok: true, data: { file: refOf(token, 'image/jpeg', sized.jpeg.byteLength, thumbOf(sized.jpeg)), preview: null, pdf: null } };
    }
    if (kind === 'preview') {
      const sized = shrink(bytes, 800, [0.8, 0.6], MEDIA_RULES.certificate_preview.maxBytes);
      if (typeof sized === 'string') return refused(sized);
      const token = remember({ kind, contentType: 'image/jpeg', bytes: sized.jpeg });
      return { ok: true, data: { file: refOf(token, 'image/jpeg', sized.jpeg.byteLength, thumbOf(sized.jpeg)), preview: null, pdf: null } };
    }
    // An image certificate: 3000 px at 0.85, and its 800 px preview made from that.
    const file = shrink(bytes, 3000, [0.85], MEDIA_RULES.certificate_file.maxBytes);
    if (typeof file === 'string') return refused(file);
    const preview = shrink(file.jpeg, 800, [0.8, 0.6], MEDIA_RULES.certificate_preview.maxBytes);
    if (typeof preview === 'string') return refused(preview);
    const previewToken = remember({ kind: 'preview', contentType: 'image/jpeg', bytes: preview.jpeg });
    const fileToken = remember({ kind, contentType: 'image/jpeg', bytes: file.jpeg }, previewToken);
    return {
      ok: true,
      data: {
        file: refOf(fileToken, 'image/jpeg', file.jpeg.byteLength, thumbOf(preview.jpeg)),
        preview: refOf(previewToken, 'image/jpeg', preview.jpeg.byteLength, null),
        pdf: null,
      },
    };
  }

  /** PUTs the bytes to a signed link that already passed `allowedStorageLink`; null when it went through. */
  async function put(href: string, bytes: Uint8Array, contentType: string, began: number): Promise<BridgeResult<never> | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PUT_CAP_MS);
    let status: number;
    try {
      // No credentials: the signed URL carries its own token and none of ours may ride along.
      const res = await deps.fetch(href, {
        method: 'PUT',
        headers: { 'content-type': contentType },
        body: bytes as NonNullable<RequestInit['body']>,
        redirect: 'error',
        credentials: 'omit',
        signal: controller.signal,
      });
      status = res.status;
      void res.body?.cancel().catch(() => {});
    } catch {
      return began !== epoch ? unauthenticated() : uploadFailed();
    } finally {
      clearTimeout(timer);
    }
    if (began !== epoch) return unauthenticated();
    if (status < 200 || status > 299) return uploadFailed();
    return null;
  }

  return {
    async choose(kind) {
      if (deps.getClient() === null) return unauthenticated();
      if (kind !== 'photo' && kind !== 'certificate') return badRequest();
      const began = epoch;
      let bytes: Uint8Array;
      try {
        const path = await deps.pickFile(kind);
        if (began !== epoch) return unauthenticated();
        if (path === null) return { ok: true, data: null };
        // Stat first: a file over the limit is never read.
        const size = await deps.files.stat(path);
        if (size > MAX_INPUT_BYTES) return tooLarge();
        if (!(size > 0)) return invalid();
        bytes = await deps.files.read(path);
      } catch {
        return invalid();
      }
      if (began !== epoch) return unauthenticated();
      return prepare(kind, bytes);
    },

    async fromBytes(kind, bytes) {
      if (deps.getClient() === null) return unauthenticated();
      return prepare(kind, bytes);
    },

    async upload(token, purpose, role) {
      if (typeof token !== 'string' || !Object.hasOwn(MEDIA_RULES, purpose) || !ROLES.includes(role)) return badRequest();
      const client = deps.getClient();
      if (client === null) return unauthenticated();
      purge();
      const entry = held.get(token);
      if (!entry) return invalid();
      if (!PURPOSES_OF[entry.kind].includes(purpose)) return badRequest();
      if (!checkUploadRequest(purpose, entry.contentType, entry.bytes.byteLength).ok) return invalid();

      const began = epoch;
      const reserve = client.reserveUpload as unknown as (branchId: string, body: unknown, role: ActingRole) => Promise<unknown>;
      const body: Record<string, unknown> = { purpose, content_type: entry.contentType, byte_size: entry.bytes.byteLength };
      if (entry.small !== null) body.small = { content_type: 'image/jpeg', byte_size: entry.small.byteLength };
      // Fresh on every call: a retry never reuses an upload URL.
      const reserved = await toBridgeResult(() => reserve.call(client, deps.branchId(), body, role));
      if (began !== epoch) return unauthenticated();
      if (!reserved.ok) return reserved;
      const data = (reserved.data ?? {}) as { media_id?: unknown; upload_url?: unknown; small?: { upload_url?: unknown } | null };
      const mediaId = data.media_id;
      const href = allowedStorageLink(trusted, data.upload_url, UPLOAD_PATH);
      // Both links are checked before anything is PUT. The small's media_id stays in main: the server pairs it with the photo.
      const smallHref = entry.small === null ? null : allowedStorageLink(trusted, data.small?.upload_url, UPLOAD_PATH);
      if (typeof mediaId !== 'string' || href === null || (entry.small !== null && smallHref === null)) return uploadFailed();

      // The small first: a failed small stops here, before the photo is sent.
      if (entry.small !== null && smallHref !== null) {
        const failed = await put(smallHref, entry.small, 'image/jpeg', began);
        if (failed !== null) return failed;
      }
      const failed = await put(href, entry.bytes, entry.contentType, began);
      if (failed !== null) return failed;
      return { ok: true, data: { media_id: mediaId } };
    },

    discard(token) {
      if (typeof token !== 'string') return;
      const entry = held.get(token);
      if (!entry) return;
      held.delete(token);
      if (entry.companion !== null) held.delete(entry.companion);
    },

    clear() {
      epoch += 1;
      held.clear();
    },
  };
}
