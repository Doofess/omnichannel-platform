import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import { seedMemberActor } from '../../../tests/integration/db/support/fixtures.js';
import { seedBookingWorld, type BookingWorld, type MemberPerson } from './support/booking.js';
import { priceIdOf } from './support/prices.js';
import { testApp, tokenFor } from './support/harness.js';

// Plan 31, Task 4 review gap: a sale's sold_on is the Asia/Jerusalem date of the API clock, not the UTC date.
// Task 5 review gap: a free workout's expires_on is checked against the same local date.
// 2027-01-02T22:30:00Z is 2027-01-03 00:30 in Jerusalem (UTC+2 in winter).

const { app, db } = testApp({ now: () => new Date('2027-01-02T22:30:00Z') });
let w: BookingWorld;
let P6: string;

beforeAll(async () => {
  w = await seedBookingWorld();
  P6 = await priceIdOf(w.b.branchId, 'personal', 6, 1);
}, 120_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

describe('sold_on', () => {
  it('is the Asia/Jerusalem local date of the sale, not the UTC date', async () => {
    const m = (await seedMemberActor(w.b)) as MemberPerson;
    const version = (await owner`select version::int as v from app.member_records where id = ${m.memberId}`)[0]!['v'] as number;
    const res = await app.request(`/api/v1/branches/${w.b.branchId}/members/${m.memberId}/packages`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${await tokenFor(w.consultant)}`,
        'x-acting-role': 'consultant',
        'content-type': 'application/json',
        'idempotency-key': randomUUID(),
      },
      body: JSON.stringify({
        price_id: P6,
        first_trainer_staff_id: w.trainerA.staffId,
        expected_member_version: version,
      }),
    });
    const text = await res.text();
    expect(res.status, text).toBe(201);
    const rows = await owner`select sold_on::text as sold_on from app.package_sales where member_id = ${m.memberId}`;
    expect(rows).toEqual([{ sold_on: '2027-01-03' }]);
  });
});

describe('free workout expires_on', () => {
  const give = async (memberId: string, expiresOn: string) => {
    const version = (await owner`select version::int as v from app.member_records where id = ${memberId}`)[0]!['v'] as number;
    const res = await app.request(`/api/v1/branches/${w.b.branchId}/members/${memberId}/free-workouts`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${await tokenFor(w.manager)}`,
        'x-acting-role': 'manager',
        'content-type': 'application/json',
        'idempotency-key': randomUUID(),
      },
      body: JSON.stringify({ kind: 'personal', reason: 'promo', expires_on: expiresOn, expected_member_version: version }),
    });
    return { status: res.status, body: (await res.json()) as { code?: string } };
  };

  it('refuses the UTC date that is already yesterday in Jerusalem, and accepts the local today', async () => {
    const m = (await seedMemberActor(w.b)) as MemberPerson;
    const past = await give(m.memberId, '2027-01-02');
    expect({ status: past.status, code: past.body.code }).toEqual({ status: 400, code: 'PACKAGE_INVALID' });
    expect((await give(m.memberId, '2027-01-03')).status).toBe(201);
  });
});
