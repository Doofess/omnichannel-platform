import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  randomPhone,
  seedAccount,
  seedBranch,
  seedMember,
  seedSession,
  seedStaffActor,
} from '../../../tests/integration/db/support/fixtures.js';
import { newUser, testApp, tokenFor } from './support/harness.js';

// Plan R, Task 2: the routes of the three removed sign-in flows (phone attach, the member desk request, the old Windows
// code step) are gone, and the staff approve route no longer approves the old `attach` kind.

const { app, db } = testApp();
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

describe('removed routes', () => {
  it('the old sign-in routes are gone', async () => {
    const u = await newUser();
    const id = randomUUID();
    const gone = [
      '/api/v1/auth/phone-challenges',
      `/api/v1/auth/phone-challenges/${id}/verify`,
      '/api/v1/auth/desk-verification',
      '/api/v1/auth/desk-verification/withdraw',
      '/api/v1/auth/desktop/sign-in-challenges',
      `/api/v1/auth/desktop/sign-in-challenges/${id}/verify`,
      '/api/v1/auth/desktop/devices',
    ];
    for (const path of gone) {
      const res = await app.request(path, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${u.token}`,
          'idempotency-key': randomUUID(),
        },
        body: JSON.stringify({}),
      });
      expect([path, res.status]).toEqual([path, 404]);
    }
  });

  it('an attach request cannot be approved', async () => {
    const b = await seedBranch();
    const accountId = await seedAccount();
    await seedSession(accountId);
    const { memberId } = await seedMember(b, { phone: randomPhone() });
    const rec = await seedStaffActor(b, 'receptionist', { write: true });
    const [row] = await owner<{ id: string }[]>`
      insert into app.desk_verification_requests (organization_id, branch_id, account_id, phone_e164, kind, state)
      values (${b.orgId}, ${b.branchId}, ${accountId}, ${randomPhone()}, 'attach', 'open')
      returning id`;
    const res = await app.request(`/api/v1/branches/${b.branchId}/desk-verifications/${row!.id}/approve`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${await tokenFor(rec)}`,
        'x-acting-role': 'receptionist',
        'idempotency-key': randomUUID(),
      },
      body: JSON.stringify({ member_id: memberId, staff_id: null, reference: 'A1B2C3' }),
    });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code?: string }).code).toBe('DESK_REQUEST_CLOSED');
    const after = await owner`select state from app.desk_verification_requests where id = ${row!.id}`;
    expect(after[0]!['state']).toBe('open');
  });
});
