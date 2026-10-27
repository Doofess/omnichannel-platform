import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import type { Actor } from '../../../../tests/integration/db/support/fixtures.js';
import { tokenFor } from './harness.js';

// Plan 21, Task 7: linking is a request that both members confirm. Tests that only need a live couple go through here.

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export type Requester = { actor: Actor; role: 'consultant' | 'manager' };
type MemberActor = Actor & { memberId: string };
/** What `testApp()` returns as `app`: only `request` is used. */
export type Requestable = { request: (input: string, init?: RequestInit) => Response | Promise<Response> };

/** One call under an actor and acting role; the Idempotency-Key is fresh unless given. */
export async function callApi(
  app: Requestable,
  branchId: string,
  actor: Actor,
  role: string,
  method: 'GET' | 'POST',
  path: string,
  body?: Record<string, unknown>,
  key: string = randomUUID(),
): Promise<{ status: number; body: Json }> {
  const headers: Record<string, string> = { authorization: `Bearer ${await tokenFor(actor)}`, 'x-acting-role': role };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET') headers['idempotency-key'] = key;
  const res = await app.request(`/api/v1/branches/${branchId}/${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as Json };
}

/**
 * A consultant (or manager) asks to link two members and each confirms in the app; returns the request and the new
 * couple (read back as the requester). Fails the test if any step is refused.
 */
export async function linkViaRequest(
  app: Requestable,
  branchId: string,
  requester: Requester,
  a: MemberActor,
  b: MemberActor,
): Promise<{ requestId: string; coupleId: string; couple: Json }> {
  const created = await callApi(app, branchId, requester.actor, requester.role, 'POST', 'couple-requests', {
    member_ids: [a.memberId, b.memberId],
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const requestId = created.body['data']['id'] as string;
  let coupleId: string | null = null;
  for (const m of [a, b]) {
    const res = await callApi(app, branchId, m, 'member', 'POST', `me/couple-requests/${requestId}/confirm`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    coupleId = (res.body['data']['couple_id'] as string | null) ?? coupleId;
  }
  expect(coupleId).not.toBeNull();
  const read = await callApi(app, branchId, requester.actor, requester.role, 'GET', `couples/${coupleId}`);
  expect(read.status, JSON.stringify(read.body)).toBe(200);
  return { requestId, coupleId: coupleId!, couple: read.body['data'] as Json };
}
