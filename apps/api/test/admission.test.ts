import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  randomPhone,
  registerPhone,
  seedBranch,
  seedBranchIn,
  seedMember,
  seedStaffActor,
  seedVerifiedActor,
  type Actor,
  type Branch,
} from '../../../tests/integration/db/support/fixtures.js';
import { withActor } from '../src/db/client.js';
import { tokenFor, testApp } from './support/harness.js';

const { app, db } = testApp();
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

const PATH = '/api/v1/me/admission-checks';

interface Body {
  data?: { state?: string; member?: { id: string; branch_id: string; active: boolean }; branch_whatsapp_url?: string | null };
  code?: string;
}

/** An account with a verified phone and a session the API knows. */
async function user(phone?: string): Promise<Actor & { phone: string; token: string }> {
  const actor = await seedVerifiedActor(phone);
  return { ...actor, token: await tokenFor(actor) };
}
async function listed(b: Branch, phone = randomPhone()) {
  const { memberId } = await seedMember(b, { phone });
  await registerPhone(b, memberId);
  return { memberId, phone };
}
function check(token: string, body: unknown, key: string | null = randomUUID()) {
  const headers: Record<string, string> = { 'content-type': 'application/json', authorization: `Bearer ${token}` };
  if (key !== null) headers['idempotency-key'] = key;
  return app.request(PATH, { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) });
}
async function expectProblem(res: Response, status: number, code: string) {
  expect(res.status).toBe(status);
  expect(res.headers.get('content-type')).toMatch(/^application\/problem\+json/);
  expect(((await res.json()) as Body).code).toBe(code);
}

describe('POST /me/admission-checks', () => {
  it('an unverified phone is 403 PHONE_NOT_VERIFIED', async () => {
    const b = await seedBranch();
    const u = await user();
    await owner`update app.app_accounts set verified_phone_e164 = null, phone_verified_at = null where id = ${u.accountId}`;
    await expectProblem(await check(u.token, { branch_id: b.branchId }), 403, 'PHONE_NOT_VERIFIED');
  });

  it('an unregistered phone is pending, with no member and the branch WhatsApp link', async () => {
    const b = await seedBranch();
    const u = await user();
    const res = await check(u.token, { branch_id: b.branchId });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Body;
    expect(body.data).toEqual({ state: 'pending', branch_whatsapp_url: 'https://wa.me/972500000001' });
  });

  it('a session behind the phone proof revision is 403 PHONE_NOT_VERIFIED', async () => {
    const b = await seedBranch();
    const m = await listed(b);
    const u = await user(m.phone);
    await owner`update app.app_accounts set phone_proof_revision = 2 where id = ${u.accountId}`;
    await expectProblem(await check(u.token, { branch_id: b.branchId }), 403, 'PHONE_NOT_VERIFIED');
  });

  it('a registered phone is admitted with the member', async () => {
    const b = await seedBranch();
    const m = await listed(b);
    const u = await user(m.phone);
    const res = await check(u.token, { branch_id: b.branchId });
    expect(res.status).toBe(200);
    expect(((await res.json()) as Body).data).toEqual({
      state: 'admitted',
      member: { id: m.memberId, branch_id: b.branchId, active: true },
      branch_whatsapp_url: 'https://wa.me/972500000001',
    });
  });

  it('is idempotent: the same key replays, a new key still answers admitted', async () => {
    const b = await seedBranch();
    const m = await listed(b);
    const u = await user(m.phone);
    const key = randomUUID();
    const first = await check(u.token, { branch_id: b.branchId }, key);
    const replay = await check(u.token, { branch_id: b.branchId }, key);
    const again = await check(u.token, { branch_id: b.branchId });
    expect(((await replay.json()) as Body).data).toEqual(((await first.json()) as Body).data);
    expect(((await again.json()) as Body).data?.state).toBe('admitted');
    const [n] = await owner`select count(*)::int as n from app.member_auth_bindings where account_id = ${u.accountId}`;
    expect(n?.['n']).toBe(1);
  });

  it('a recovery-locked account is 409 RECOVERY_IN_PROGRESS', async () => {
    const b = await seedBranch();
    const m = await listed(b);
    const u = await user(m.phone);
    await owner`update app.app_accounts set access_state = 'recovery_locked' where id = ${u.accountId}`;
    await expectProblem(await check(u.token, { branch_id: b.branchId }), 409, 'RECOVERY_IN_PROGRESS');
  });

  it('a revoked binding answers revoked, with no member', async () => {
    const b = await seedBranch();
    const m = await listed(b);
    const u = await user(m.phone);
    await check(u.token, { branch_id: b.branchId });
    await owner`update app.member_auth_bindings set revoked_at = now(), revocation_reason = 'test' where account_id = ${u.accountId}`;
    const res = await check(u.token, { branch_id: b.branchId });
    expect(((await res.json()) as Body).data).toEqual({ state: 'revoked', branch_whatsapp_url: 'https://wa.me/972500000001' });
  });

  it('an unknown branch answers 200 pending, like a branch that does not know the phone (no 404 oracle)', async () => {
    const u = await user();
    const res = await check(u.token, { branch_id: randomUUID() });
    expect(res.status).toBe(200);
    expect(((await res.json()) as Body).data).toEqual({ state: 'pending', branch_whatsapp_url: null });
  });

  it('an unknown branch hits the same preconditions as a real one', async () => {
    const u = await user();
    await owner`update app.app_accounts set verified_phone_e164 = null, phone_verified_at = null where id = ${u.accountId}`;
    await expectProblem(await check(u.token, { branch_id: randomUUID() }), 403, 'PHONE_NOT_VERIFIED');
    const locked = await user();
    await owner`update app.app_accounts set access_state = 'recovery_locked' where id = ${locked.accountId}`;
    await expectProblem(await check(locked.token, { branch_id: randomUUID() }), 409, 'RECOVERY_IN_PROGRESS');
  });

  it('checks are rate limited per account whether the branch is known or not', async () => {
    const b = await seedBranch();
    const u = await user();
    const other = await user();
    let limited = 0;
    for (let i = 0; i < 14; i += 1) {
      const res = await check(u.token, { branch_id: i % 2 === 0 ? randomUUID() : b.branchId });
      if (res.status === 429) {
        limited += 1;
        expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0);
      }
    }
    expect(limited).toBeGreaterThan(0);
    // another account is not affected
    expect((await check(other.token, { branch_id: randomUUID() })).status).toBe(200);
    // and the limited account is limited for a real branch too
    expect((await check(u.token, { branch_id: b.branchId })).status).toBe(429);
  });

  it('known and unknown branches reach 429 at the same request (no cap oracle)', async () => {
    const b = await seedBranch();
    const statuses = async (pick: () => string) => {
      const u = await user();
      const out: number[] = [];
      for (let i = 0; i < 13; i += 1) out.push((await check(u.token, { branch_id: pick() })).status);
      return out;
    };
    const known = await statuses(() => b.branchId);
    const unknown = await statuses(() => randomUUID());
    expect(known).toEqual(unknown);
    expect(known.indexOf(429)).toBeGreaterThan(0);
  });

  it('an unknown branch replays under its idempotency key and still needs one', async () => {
    const u = await user();
    const branch_id = randomUUID();
    const key = randomUUID();
    const first = await check(u.token, { branch_id }, key);
    const replay = await check(u.token, { branch_id }, key);
    expect(first.status).toBe(200);
    expect(await replay.json()).toMatchObject({ data: { state: 'pending' } });
    await expectProblem(await check(u.token, { branch_id }, null), 400, 'IDEMPOTENCY_KEY_REQUIRED');
  });

  it('rejects a bad body: missing, malformed or unknown fields, and extra actor fields', async () => {
    const b = await seedBranch();
    const u = await user();
    await expectProblem(await check(u.token, {}), 400, 'INVALID_REQUEST');
    await expectProblem(await check(u.token, { branch_id: 'nope' }), 400, 'INVALID_REQUEST');
    await expectProblem(await check(u.token, { branch_id: b.branchId, organization_id: b.orgId }), 400, 'INVALID_REQUEST');
    await expectProblem(await check(u.token, { branch_id: b.branchId, phone_e164: randomPhone() }), 400, 'INVALID_REQUEST');
    await expectProblem(await check(u.token, '[]'), 400, 'INVALID_REQUEST');
  });

  it('needs an Idempotency-Key and a bearer token', async () => {
    const b = await seedBranch();
    const u = await user();
    await expectProblem(await check(u.token, { branch_id: b.branchId }, null), 400, 'IDEMPOTENCY_KEY_REQUIRED');
    const res = await app.request(PATH, { method: 'POST', body: '{}' });
    expect(res.status).toBe(401);
  });

  it('a phone registered in another branch of the organization stays pending', async () => {
    const b = await seedBranch();
    const other = await seedBranchIn(b.orgId);
    const m = await listed(other);
    const u = await user(m.phone);
    const res = await check(u.token, { branch_id: b.branchId });
    expect(((await res.json()) as Body).data?.state).toBe('pending');
  });

  it('pending is identical whether or not the phone is registered elsewhere, and never carries an org id', async () => {
    const b = await seedBranch();
    const elsewhere = await seedBranch();
    const m = await listed(elsewhere);
    const hit = await check((await user(m.phone)).token, { branch_id: b.branchId });
    const miss = await check((await user()).token, { branch_id: b.branchId });
    const hitText = await hit.text();
    const missText = await miss.text();
    const strip = (t: string) => JSON.stringify((JSON.parse(t) as { data: unknown }).data);
    expect(strip(hitText)).toBe(strip(missText));
    for (const text of [hitText, missText]) {
      expect(text).not.toContain(b.orgId);
      expect(text).not.toContain(elsewhere.orgId);
      expect(text).not.toContain(m.memberId);
    }
    expect(hit.status).toBe(miss.status);
  });

  it('never returns the org id of the branch', async () => {
    const b = await seedBranch();
    const m = await listed(b);
    const res = await check((await user(m.phone)).token, { branch_id: b.branchId });
    expect(await res.text()).not.toContain(b.orgId);
  });

  it('a second account that takes the phone later: the first stays admitted, the other gets 409 without the winner id', async () => {
    // One live account holds a phone (app_accounts_verified_phone_live_key), so the second claim comes after the first
    // account's phone changed; its binding to the member stays.
    const b = await seedBranch();
    const m = await listed(b);
    const x = await user(m.phone);
    const rx = await check(x.token, { branch_id: b.branchId });
    expect(rx.status).toBe(200);
    await owner`update app.app_accounts set verified_phone_e164 = ${randomPhone()} where id = ${x.accountId}`;
    const y = await user(m.phone);
    const ry = await check(y.token, { branch_id: b.branchId });
    expect(ry.status).toBe(409);
    const loserText = await ry.text();
    expect(JSON.parse(loserText)).toMatchObject({ code: 'IDENTITY_BINDING_CONFLICT' });
    expect(loserText).not.toContain(x.accountId);
    expect(loserText).not.toContain(m.memberId);
  });

  it('an admitted member then sees their own member_record through RLS', async () => {
    const b = await seedBranch();
    const m = await listed(b);
    const other = await listed(b);
    const u = await user(m.phone);
    expect(((await (await check(u.token, { branch_id: b.branchId })).json()) as Body).data?.state).toBe('admitted');
    const ctx = { accountId: u.accountId, sessionId: u.sessionId, role: 'member' as const, orgId: b.orgId, branchId: b.branchId };
    const seen = await withActor(db, ctx, (tx) =>
      tx.execute<{ id: string }>(sql`select id from app.member_records where organization_id = ${b.orgId}::uuid`),
    );
    expect(seen.map((r) => r.id)).toEqual([m.memberId]);
    expect(seen.map((r) => r.id)).not.toContain(other.memberId);
  });

  // S03 part 2: the lookup of a staff member's client cards runs after the admission answer is settled
  async function meBranches(token: string): Promise<{ branch_id: string; admission?: string; member_id?: string }[]> {
    const res = await app.request('/api/v1/me', { headers: { authorization: `Bearer ${token}` } });
    expect(res.status).toBe(200);
    return ((await res.json()) as { data: { branches: { branch_id: string; admission?: string; member_id?: string }[] } }).data.branches;
  }

  it("a staff member's client card in another branch is bound at the check", async () => {
    const a = await seedBranch();
    const b = await seedBranchIn(a.orgId);
    const person = await seedStaffActor(a, 'trainer');
    const token = await tokenFor(person);
    const card = await listed(b, person.phone!);

    const res = await check(token, { branch_id: a.branchId });
    expect(res.status).toBe(200);
    // the answer for the branch asked about keeps its shape: this phone is not a client of A
    expect(((await res.json()) as Body).data).toEqual({ state: 'pending', branch_whatsapp_url: 'https://wa.me/972500000001' });

    const branches = await meBranches(token);
    const other = branches.find((e) => e.branch_id === b.branchId);
    expect(other).toMatchObject({ admission: 'admitted', member_id: card.memberId });
    expect(branches.find((e) => e.branch_id === a.branchId)?.member_id).toBeUndefined(); // the asked branch stays as it was
  });

  it('a member with no staff role: no other branch is bound', async () => {
    const a = await seedBranch();
    const b = await seedBranchIn(a.orgId);
    const phone = randomPhone();
    await listed(a, phone);
    await listed(b, phone);
    const u = await user(phone);
    const res = await check(u.token, { branch_id: a.branchId });
    expect(((await res.json()) as Body).data?.state).toBe('admitted');
    const [n] = await owner`select count(*)::int as n from app.member_auth_bindings where account_id = ${u.accountId} and branch_id = ${b.branchId}`;
    expect(n?.['n']).toBe(0);
  });
});
