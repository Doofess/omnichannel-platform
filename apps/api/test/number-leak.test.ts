import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import { seedBranch, seedMember, seedMemberActor, type Actor, type Branch } from '../../../tests/integration/db/support/fixtures.js';
import { assignTrainer, seedBookingWorld, type BookingWorld, type MemberPerson } from './support/booking.js';
import { linkDirect } from './support/couples.js';
import { testApp, tokenFor } from './support/harness.js';

// Plan 30, Task 6 (D286, D287): neither the client number nor the staff number reaches a member. The raw HTTP JSON is
// walked key by key (responses go out without schema validation), for a plain member and for an account that is both
// member and manager acting as member.

const { app, db } = testApp({ now: () => new Date('2027-01-04T10:00:00Z') });
let w: BookingWorld;
let dual: MemberPerson;
let dualPartner: MemberPerson;
let plain: MemberPerson;
let plainPartner: MemberPerson;
/** The organization where the dual account is a manager, and a member of it. */
let otherBranch: Branch;
let otherMember: string;
/** The live couple of each member, so the partner reads have content. */
const coupleOf = new Map<string, string>();

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const SECRET_KEYS = new Set(['client_number', 'staff_number']);

/** Every path at which a secret key appears anywhere in the JSON. */
function leaks(value: unknown, path = '$'): string[] {
  if (Array.isArray(value)) return value.flatMap((v, i) => leaks(v, `${path}[${i}]`));
  if (typeof value === 'object' && value !== null) {
    return Object.entries(value).flatMap(([k, v]) => (SECRET_KEYS.has(k) ? [`${path}.${k}`] : []).concat(leaks(v, `${path}.${k}`)));
  }
  return [];
}

async function get(actor: Actor, role: string, path: string): Promise<{ status: number; body: Json; raw: string }> {
  const res = await app.request(`/api/v1/${path}`, {
    headers: { authorization: `Bearer ${await tokenFor(actor)}`, 'x-acting-role': role },
  });
  const raw = await res.text();
  return { status: res.status, body: JSON.parse(raw) as Json, raw };
}

beforeAll(async () => {
  w = await seedBookingWorld();
  // the dual account: the member mB (trainer B, has an appointment) is also a manager. D473: a phone is a client's or a
  // staff member's of one organization, never both, so it is a manager in another organization (allowed: the rule is per
  // organization), on the same verified phone.
  dual = w.mB;
  otherBranch = await seedBranch();
  otherMember = (await seedMember(otherBranch)).memberId;
  const [acct] = await owner`select verified_phone_e164 as phone from app.app_accounts where id = ${dual.accountId}`;
  await owner.begin(async (tx) => {
    const staffId = randomUUID();
    await tx`insert into app.staff_members (id, organization_id, account_id, display_name, state, phone_e164)
             values (${staffId}, ${otherBranch.orgId}, ${dual.accountId}, 'dual manager', 'active', ${acct?.['phone'] as string})`;
    await tx`insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
             values (${otherBranch.orgId}, ${otherBranch.branchId}, ${staffId}, 'manager', true, true)`;
  });
  plain = w.mA;
  // a linked pair for each member, so the member-side reads have content
  plainPartner = w.mOther;
  dualPartner = (await seedMemberActor(w.b)) as MemberPerson;
  await assignTrainer(w.b, dualPartner.memberId, w.trainerB.staffId);
  for (const [a, b] of [
    [plain, plainPartner],
    [dual, dualPartner],
  ] as const) {
    const { coupleId } = await linkDirect(app, w.b.branchId, { actor: w.consultant, role: 'consultant' }, a, b);
    coupleOf.set(a.memberId, coupleId);
  }
}, 120_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

describe('the walker', () => {
  it('finds the keys in nested objects and arrays', () => {
    expect(leaks({ a: [{ b: { client_number: '1234' } }], staff_number: 3 })).toEqual(['$.a[0].b.client_number', '$.staff_number']);
    expect(leaks({ a: 'client_number' })).toEqual([]);
  });

  it('control: staff do get the client number on member detail', async () => {
    const res = await get(w.manager, 'manager', `branches/${w.b.branchId}/members/${plain.memberId}`);
    expect(res.status, res.raw).toBe(200);
    expect(leaks(res.body)).toEqual(['$.data.client_number']);
  });
});

describe('member-facing responses carry no client_number or staff_number', () => {
  const reads = (m: MemberPerson): [string, string][] => [
    ['GET /me', 'me'],
    ['member detail', `branches/${w.b.branchId}/members/${m.memberId}`],
    ['own appointments', `branches/${w.b.branchId}/appointments`],
    ['team', `branches/${w.b.branchId}/team`],
    ['a trainer card', `branches/${w.b.branchId}/staff/${w.trainerA.staffId}/card`],
    ['a trainer card (other trainer)', `branches/${w.b.branchId}/staff/${w.trainerB.staffId}/card`],
    ['a consultant card', `branches/${w.b.branchId}/staff/${w.consultant.staffId}/card`],
    ['the couple', `branches/${w.b.branchId}/couples/${coupleOf.get(m.memberId)}`],
    ['providers', `branches/${w.b.branchId}/providers`],
  ];

  for (const [label, who] of [
    ['a member', 'plain'],
    ['a member + manager account acting as member', 'dual'],
  ] as const) {
    it(`for ${label}`, async () => {
      const actor = who === 'plain' ? plain : dual;
      const checked: string[] = [];
      for (const [name, path] of reads(actor)) {
        const res = await get(actor, 'member', path);
        // a read the member is refused or has no row for is fine; it must still not leak
        expect(leaks(res.body), `${name} (${res.status}): ${res.raw.slice(0, 300)}`).toEqual([]);
        if (res.status === 200) checked.push(name);
      }
      // the walk is only meaningful when the main reads really answered
      for (const name of ['GET /me', 'member detail', 'own appointments', 'team', 'the couple']) {
        expect(checked, `${name} answered 200`).toContain(name);
      }
    });
  }

  it('the couple the member reads has content', async () => {
    const res = await get(plain, 'member', `branches/${w.b.branchId}/couples/${coupleOf.get(plain.memberId)}`);
    expect(res.status, res.raw).toBe(200);
    expect(res.body['data']['member_b']).toBeDefined();
  });

  it('control: the dual account acting as manager (in its other organization) does see the client number', async () => {
    const res = await get(dual, 'manager', `branches/${otherBranch.branchId}/members/${otherMember}`);
    expect(res.status, res.raw).toBe(200);
    expect(leaks(res.body)).toEqual(['$.data.client_number']);
  });
});
