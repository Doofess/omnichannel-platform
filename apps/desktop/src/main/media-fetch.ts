import { sniffContentType, type MediaContentType } from '@omni/booking-domain/profile';
import type { BridgeResult } from '../shared/bridge';
import { problemResult } from './api-bridge';
import { isUuid, warnCacheError, type DiskImageCache } from './image-cache';

/** A signed link is fetched for at most this long, headers and body together. */
export const MEDIA_FETCH_CAP_MS = 15_000;
/** The most bytes one remote picture or file may have (MEDIA_RULES allows less; this is the hard stop). */
export const MEDIA_FETCH_MAX_BYTES = 10_485_760;

const SIGNED_PATH = '/storage/v1/object/sign/';
const IMAGE_TYPES: readonly MediaContentType[] = ['image/jpeg', 'image/png'];

export interface MediaFetchDeps {
  /** `new URL(config.supabaseUrl).origin`: the only origin main will fetch from. */
  storageOrigin: string;
  fetch: typeof fetch;
  /** True while a staff session is signed in. */
  signedIn(): boolean;
  /** The pictures kept on this PC across sessions (D432); without it every picture is downloaded. */
  images?: DiskImageCache;
}

export interface MediaFetch {
  /**
   * A JPEG or PNG as a `data:` URL. With `keep === true` a stored copy is served without a request and a download is
   * stored; any other value downloads as before, stores nothing and deletes a stored copy of that object.
   */
  image(url: string, keep?: boolean): Promise<BridgeResult<string>>;
  /** A JPEG, PNG or PDF as bytes. The type comes from the bytes. */
  file(url: string): Promise<BridgeResult<{ contentType: MediaContentType; bytes: Uint8Array }>>;
}

const CONTROL_OR_BACKSLASH = /[\u0000-\u001f\u007f\\]/;
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['127.0.0.1', 'localhost', '[::1]']);

/**
 * The one origin main talks to for Storage: the configured one when it is https, or http on loopback (the local
 * Supabase stack). Null when the configured value is neither, so nothing is then trusted.
 */
export function trustedStorageOrigin(storageOrigin: string): string | null {
  const configured = URL.canParse(storageOrigin) ? new URL(storageOrigin) : null;
  return configured !== null &&
    (configured.protocol === 'https:' || (configured.protocol === 'http:' && LOOPBACK_HOSTS.has(configured.hostname)))
    ? configured.origin
    : null;
}

/** The normalised link when it is on the trusted origin under `pathPrefix`, without userinfo, else null. */
export function allowedStorageLink(trusted: string | null, raw: unknown, pathPrefix: string): string | null {
  if (trusted === null || typeof raw !== 'string' || raw === '' || CONTROL_OR_BACKSLASH.test(raw) || !URL.canParse(raw)) return null;
  const url = new URL(raw);
  if (url.username !== '' || url.password !== '') return null;
  if (url.origin !== trusted) return null;
  if (!url.pathname.startsWith(pathPrefix)) return null;
  return url.href;
}

const STORED_BUCKET = 'media';
const PURPOSE = /^[a-z]+(_[a-z]+)*$/;

/**
 * The organization and object id of a signed link whose path is `media/<org>/<branch>/<purpose>/<id>` after the
 * storage prefix, only for a link `allowedStorageLink` accepts. Organization, branch and id must be lowercase UUIDs,
 * so the values can name a file safely. A small version and its full picture are separate objects with separate ids.
 */
export function storedObject(trusted: string | null, url: string): { org: string; objectId: string } | null {
  const href = allowedStorageLink(trusted, url, SIGNED_PATH);
  if (href === null) return null;
  const parts = new URL(href).pathname.slice(SIGNED_PATH.length).split('/');
  if (parts.length !== 5 || parts[0] !== STORED_BUCKET) return null;
  const [, org = '', branch = '', purpose = '', objectId = ''] = parts;
  if (!isUuid(org) || !isUuid(branch) || !isUuid(objectId) || !PURPOSE.test(purpose)) return null;
  return { org, objectId };
}

const toDataUrl = (type: MediaContentType, bytes: Uint8Array): string => `data:${type};base64,${Buffer.from(bytes).toString('base64')}`;

const unreadable = () => problemResult(422, 'MEDIA_UNREADABLE');
const expired = () => problemResult(410, 'MEDIA_EXPIRED');

type Fetched = { ok: true; bytes: Uint8Array } | { ok: false; result: BridgeResult<never> };

export function createMediaFetch(deps: MediaFetchDeps): MediaFetch {
  const trusted = trustedStorageOrigin(deps.storageOrigin);
  const { images } = deps;

  /** The normalised link when it is a signed Storage link on the configured origin, else null. */
  const allowed = (raw: string): string | null => allowedStorageLink(trusted, raw, SIGNED_PATH);

  /** A cache step that fails is logged (no link, token or path) and reads as "nothing": a picture still loads. */
  async function guarded<T>(step: string, run: () => Promise<T>): Promise<T | null> {
    try {
      return await run();
    } catch (error) {
      warnCacheError(step, error);
      return null;
    }
  }

  async function fetchBytes(raw: string): Promise<Fetched> {
    if (!deps.signedIn()) return { ok: false, result: problemResult(401, 'UNAUTHENTICATED') };
    const href = allowed(raw);
    if (href === null) return { ok: false, result: problemResult(400, 'INVALID_REQUEST') };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), MEDIA_FETCH_CAP_MS);
    const network = (): Fetched => ({ ok: false, result: { ok: false, network: true } });
    try {
      // No headers and no credentials: a signed link carries its own token, and none of ours may ride along.
      const res = await deps.fetch(href, { signal: controller.signal, redirect: 'error', credentials: 'omit' });
      if (res.status === 400 || res.status === 403 || res.status === 404) return { ok: false, result: expired() };
      if (!res.ok) return network();
      const declared = Number(res.headers.get('content-length'));
      if (Number.isFinite(declared) && declared > MEDIA_FETCH_MAX_BYTES) {
        void res.body?.cancel().catch(() => {});
        return { ok: false, result: unreadable() };
      }
      const reader = res.body?.getReader();
      if (!reader) return { ok: false, result: unreadable() };
      // A stalled body must end with the timer too, whether or not the fetch implementation ties it to the signal.
      const onAbort = () => void reader.cancel().catch(() => {});
      controller.signal.addEventListener('abort', onAbort, { once: true });

      const chunks: Uint8Array[] = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (controller.signal.aborted) return network();
        if (done) break;
        total += value.byteLength;
        if (total > MEDIA_FETCH_MAX_BYTES) {
          void reader.cancel().catch(() => {});
          return { ok: false, result: unreadable() };
        }
        chunks.push(value);
      }
      if (total === 0) return { ok: false, result: unreadable() };
      const bytes = new Uint8Array(total);
      let at = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, at);
        at += chunk.byteLength;
      }
      return { ok: true, bytes };
    } catch {
      // A timeout, a refused redirect or a dropped connection. Nothing of the error reaches the renderer.
      return network();
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async image(url, keep) {
      const kept = keep === true;
      // Only a link `allowedStorageLink` accepts has an object; the cache is never touched for any other.
      const object = images ? storedObject(trusted, url) : null;
      if (images && object !== null) {
        if (!kept) {
          // A picture that is no longer kept (it became hidden) must not stay on disk.
          await guarded('delete', () => images.drop(object.objectId));
        } else if (deps.signedIn()) {
          const onDisk = await guarded('read', () => images.get(object.org, object.objectId));
          if (onDisk) {
            const stored = sniffContentType(onDisk);
            if (stored !== null && IMAGE_TYPES.includes(stored)) return { ok: true, data: toDataUrl(stored, onDisk) };
            await guarded('delete', () => images.drop(object.objectId));
          }
        }
      }
      const got = await fetchBytes(url);
      if (!got.ok) return got.result;
      const type = sniffContentType(got.bytes);
      if (type === null || !IMAGE_TYPES.includes(type)) return unreadable();
      if (images && object !== null && kept && deps.signedIn()) {
        await guarded('write', () => images.put(object.org, object.objectId, got.bytes));
      }
      return { ok: true, data: toDataUrl(type, got.bytes) };
    },
    async file(url) {
      const got = await fetchBytes(url);
      if (!got.ok) return got.result;
      const type = sniffContentType(got.bytes);
      if (type === null) return unreadable();
      return { ok: true, data: { contentType: type, bytes: got.bytes } };
    },
  };
}
