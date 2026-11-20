import { randomUUID } from 'node:crypto';
import { owner } from '../../../../tests/integration/db/support/db.js';
import type { Actor, Branch } from '../../../../tests/integration/db/support/fixtures.js';
import { jpegBytes, pngBytes } from '../../../../tests/integration/db/support/image-bytes.js';
import type { MemoryObjectStore } from '../../src/media/store.js';
import { tokenFor } from './harness.js';

// D429 tests: a picture and its small version reserved through the real upload route, then written to the in-memory
// store, so every later step (save, read, retire) runs on rows the API itself made.

export type PairPurpose = 'staff_photo' | 'staff_background' | 'branch_background' | 'branch_gallery' | 'member_photo';

export interface Pair {
  id: string;
  smallId: string;
  objectPath: string;
  smallObjectPath: string;
}

/** POST media-uploads with a `small` block. `putMain` / `putSmall` false leave that object out of the store. */
export async function uploadPair(
  on: { request: (input: string, init?: RequestInit) => Response | Promise<Response> },
  store: MemoryObjectStore,
  b: Branch,
  actor: Actor,
  role: string,
  purpose: PairPurpose,
  opts: { putMain?: boolean; putSmall?: boolean; smallBytes?: Uint8Array; mainBytes?: Uint8Array } = {},
): Promise<Pair> {
  const mainBytes = opts.mainBytes ?? pngBytes();
  const smallBytes = opts.smallBytes ?? jpegBytes({ width: 48, height: 36 });
  const res = await on.request(`/api/v1/branches/${b.branchId}/media-uploads`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${await tokenFor(actor)}`,
      'x-acting-role': role,
      'content-type': 'application/json',
      'idempotency-key': randomUUID(),
    },
    body: JSON.stringify({
      purpose,
      content_type: 'image/png',
      byte_size: mainBytes.length,
      small: { content_type: 'image/jpeg', byte_size: smallBytes.length },
    }),
  });
  const body = (await res.json()) as { data: { media_id: string; small: { media_id: string } } };
  if (res.status !== 201) throw new Error(`upload with small answered ${res.status}: ${JSON.stringify(body)}`);
  const id = body.data.media_id;
  const smallId = body.data.small.media_id;
  const paths = await owner`select id::text as id, object_path from app.media_objects where id in (${id}, ${smallId})`;
  const pathOf = (x: string): string => paths.find((p) => p['id'] === x)!['object_path'] as string;
  if (opts.putMain !== false) store.put(pathOf(id), mainBytes, 'image/png');
  if (opts.putSmall !== false) store.put(pathOf(smallId), smallBytes, 'image/jpeg');
  return { id, smallId, objectPath: pathOf(id), smallObjectPath: pathOf(smallId) };
}

export const rowsOf = async (...ids: string[]): Promise<{ id: string; state: string; retired_at: Date | null; small_media_id: string | null }[]> =>
  (await owner`
    select id::text as id, state, retired_at, small_media_id::text as small_media_id
    from app.media_objects where id in ${owner(ids)} order by id`) as never;
