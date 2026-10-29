import { sniffContentType } from '@omni/booking-domain/profile';
import type { BridgeResult } from '../shared/bridge';
import { invalidRequest, problemResult } from './api-bridge';

/** The map is the only thing main fetches from OpenStreetMap, and only through this module (D264). */
const TILE_HOST = 'https://tile.openstreetmap.org';
export const TILE_MAX_ZOOM = 19;
/** At most this many tiles are fetched at a time (the OSM tile usage policy asks clients to stay modest). */
export const TILE_CONCURRENCY = 4;
/** Tiles held in memory, oldest dropped first. There is no disk cache. */
export const TILE_CACHE_MAX = 400;
export const TILE_FETCH_CAP_MS = 15_000;
/** A real tile is a few tens of KiB; anything bigger is not one. */
const TILE_MAX_BYTES = 1_048_576;

export interface TilesDeps {
  fetch: typeof fetch;
  /** `OmniStaffDesktop/<appVersion>`: OSM asks every client to identify itself. */
  userAgent: string;
  /** True while a staff session is signed in. */
  signedIn(): boolean;
}

export interface Tiles {
  /** One map tile as a `data:image/png` URL. */
  tile(z: number, x: number, y: number): Promise<BridgeResult<string>>;
}

const inRange = (n: unknown, below: number): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n < below;

export function createTiles(deps: TilesDeps): Tiles {
  const cache = new Map<string, string>();
  const inflight = new Map<string, Promise<BridgeResult<string>>>();
  const waiting: Array<() => void> = [];
  let active = 0;

  /** Waits for a free slot of the four. */
  async function slot(): Promise<void> {
    if (active < TILE_CONCURRENCY) {
      active += 1;
      return;
    }
    await new Promise<void>((resolve) => waiting.push(resolve));
  }
  function release(): void {
    const next = waiting.shift();
    // The slot passes straight to the next waiter, so `active` stays at four.
    if (next) next();
    else active -= 1;
  }

  async function load(z: number, x: number, y: number): Promise<BridgeResult<string>> {
    await slot();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TILE_FETCH_CAP_MS);
    try {
      const res = await deps.fetch(`${TILE_HOST}/${z}/${x}/${y}.png`, {
        signal: controller.signal,
        redirect: 'error',
        credentials: 'omit',
        headers: { 'User-Agent': deps.userAgent },
      });
      if (!res.ok) return { ok: false, network: true };
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.byteLength === 0 || bytes.byteLength > TILE_MAX_BYTES || sniffContentType(bytes) !== 'image/png') {
        return problemResult(422, 'MEDIA_UNREADABLE');
      }
      return { ok: true, data: `data:image/png;base64,${Buffer.from(bytes).toString('base64')}` };
    } catch {
      // A timeout, a refused redirect or a dropped connection. Nothing of the error reaches the renderer.
      return { ok: false, network: true };
    } finally {
      clearTimeout(timer);
      release();
    }
  }

  return {
    async tile(z, x, y) {
      if (!inRange(z, TILE_MAX_ZOOM + 1) || !inRange(x, 2 ** z) || !inRange(y, 2 ** z)) return invalidRequest();
      if (!deps.signedIn()) return problemResult(401, 'UNAUTHENTICATED');
      const key = `${z}/${x}/${y}`;
      const hit = cache.get(key);
      if (hit !== undefined) return { ok: true, data: hit };
      let pending = inflight.get(key);
      if (!pending) {
        pending = load(z, x, y)
          .then((result) => {
            if (result.ok) {
              cache.set(key, result.data);
              if (cache.size > TILE_CACHE_MAX) cache.delete(cache.keys().next().value as string);
            }
            return result;
          })
          .finally(() => inflight.delete(key));
        inflight.set(key, pending);
      }
      return pending;
    },
  };
}
