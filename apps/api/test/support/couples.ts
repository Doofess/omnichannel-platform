import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import type { Actor } from '../../../../tests/integration/db/support/fixtures.js';
import { tokenFor } from './harness.js';

// Tests that only need a live couple go through linkDirect (plan 33: staff link directly, D315). linkViaRequest stays
// until couple-requests.test.ts is deleted with the request flow.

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

/** The current version of a member card, read as the requester. */
async function versionOf(app: Requestable, branchId: string, r: Requester, m: MemberActor): Promise<number> {
  const res = await callApi(app, branchId, r.actor, r.role, 'GET', `members/${m.memberId}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body['data']['version'] as number;
}

/**
 * A consultant (or manager) links two members directly (D315): reads both versions, posts the link and reads the couple
 * back as the requester. Fails the test if any step is refused.
 */
export async function linkDirect(
  app: Requestable,
  branchId: string,
  requester: Requester,
  a: MemberActor,
  b: MemberActor,
): Promise<{ coupleId: string; couple: Json }> {
  const versions = [await versionOf(app, branchId, requester, a), await versionOf(app, branchId, requester, b)];
  const res = await callApi(app, branchId, requester.actor, requester.role, 'POST', 'couples', {
    member_ids: [a.memberId, b.memberId],
    expected_member_versions: versions,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const coupleId = res.body['data']['couple']['id'] as string;
  const read = await callApi(app, branchId, requester.actor, requester.role, 'GET', `couples/${coupleId}`);
  expect(read.status, JSON.stringify(read.body)).toBe(200);
  return { coupleId, couple: read.body['data'] as Json };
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
