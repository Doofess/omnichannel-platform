import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { type ApiContext, asApi, expectRule, expectSqlState, owner } from './support/db.js';
import { randomPhone, seedAccount, seedBranch, seedStaffActor, type Actor, type Branch } from './support/fixtures.js';

// D167: staff step-up works only when the account's verified phone equals the staff phone a manager recorded.

const MIGRATION = new URL('../../../supabase/migrations/20261019002500_staff_phone.sql', import.meta.url);
const account = (a: Actor): ApiContext => ({ orgId: '', branchId: '', actor: { ...a, role: 'account' } });
const ctxOf = (b: Branch, actor: Actor): ApiContext => ({ orgId: b.orgId, branchId: b.branchId, actor });

class Rollback extends Error {}

describe('staff_members.phone_e164 (D167)', () => {
  it("migration backfill copies the account's verified phone to existing staff", async () => {
    const text = readFileSync(MIGRATION, 'utf8');
    const m = /-- backfill:begin\n([\s\S]*?)-- backfill:end/.exec(text);
    expect(m, 'the migration marks its backfill statement').not.toBeNull();
    const backfill = m![1]!;
    const b = await seedBranch();
    const phone = randomPhone();
    const accountId = await seedAccount();
    await owner`update app.app_accounts set verified_phone_e164 = ${phone}, phone_verified_at = now(),
      phone_proof_revision = 1 where id = ${accountId}`;
    const staffId = randomUUID();
    const unlinkedId = randomUUID();
    await owner`insert into app.staff_members (id, organization_id, account_id, display_name, state)
      values (${staffId}, ${b.orgId}, ${accountId}, 'pre-migration staff', 'active')`;
    await owner`insert into app.staff_members (id, organization_id, display_name, state)
      values (${unlinkedId}, ${b.orgId}, 'unlinked staff', 'active')`;
    const phones: Record<string, unknown> = {};
    try {
      await owner.begin(async (tx) => {
        await tx`update app.staff_members set phone_e164 = null where id in (${staffId}, ${unlinkedId})`;
        await tx.unsafe(backfill);
        const rows = await tx`select id, phone_e164 from app.staff_members where id in (${staffId}, ${unlinkedId})`;
        for (const r of rows) phones[r['id'] as string] = r['phone_e164'];
        throw new Rollback();
      });
    } catch (e) {
      if (!(e instanceof Rollback)) throw e;
    }
    expect(phones[staffId]).toBe(phone);
    // a staff row without an account has nothing to copy
    expect(phones[unlinkedId]).toBeNull();
  });

  it('rejects a value that is not E.164', async () => {
    const b = await seedBranch();
    const s = await seedStaffActor(b, 'manager', { write: true });
    for (const bad of ['0501234567', '+0123', '972500000000', '+97250000000a']) {
      await expectSqlState(
        owner`update app.staff_members set phone_e164 = ${bad} where id = ${s.staffId!}`,
        '23514',
        'staff_members_phone_e164',
      );
    }
  });

  it('app_api manager cannot change or clear a staff phone, nor insert one; other columns stay editable', async () => {
    const b = await seedBranch();
    const manager = await seedStaffActor(b, 'manager', { write: true });
    const other = await seedStaffActor(b, 'trainer');
    const ctx = ctxOf(b, manager);
    await expectRule(
      asApi(ctx, (tx) => tx`update app.staff_members set phone_e164 = ${randomPhone()} where id = ${other.staffId!}`),
      'FORBIDDEN',
    );
    await expectRule(
      asApi(ctx, (tx) => tx`update app.staff_members set phone_e164 = ${randomPhone()} where id = ${manager.staffId!}`),
      'FORBIDDEN',
    );
    await expectRule(
      asApi(ctx, (tx) => tx`update app.staff_members set phone_e164 = null where id = ${other.staffId!}`),
      'FORBIDDEN',
    );
    await expectRule(
      asApi(
        ctx,
        (tx) => tx`insert into app.staff_members (organization_id, display_name, state, phone_e164)
          values (${b.orgId}, 'new staff', 'invited', ${randomPhone()})`,
      ),
      'FORBIDDEN',
    );
    const [row] = await owner`select phone_e164 from app.staff_members where id = ${other.staffId!}`;
    expect(row?.['phone_e164']).toBe(other.phone);
    // unrelated writes still work, and an unchanged phone in the same statement is not a change
    await asApi(ctx, (tx) => tx`update app.staff_members set display_name = 'renamed' where id = ${other.staffId!}`);
    await asApi(
      ctx,
      (tx) => tx`update app.staff_members set phone_e164 = phone_e164, display_name = 'renamed again' where id = ${other.staffId!}`,
    );
    await asApi(
      ctx,
      (tx) => tx`insert into app.staff_members (organization_id, display_name, state) values (${b.orgId}, 'new staff', 'invited')`,
    );
    // the owner (operator SQL, D167) can record it
    const next = randomPhone();
    await owner`update app.staff_members set phone_e164 = ${next} where id = ${other.staffId!}`;
    const [after] = await owner`select phone_e164 from app.staff_members where id = ${other.staffId!}`;
    expect(after?.['phone_e164']).toBe(next);
  });
});

describe('app.complete_staff_step_up and the staff phone (D167)', () => {
  /** A challenge row as the API leaves it after a successful code check. */
  async function verifiedChallenge(a: Actor, branchId: string, phone: string): Promise<string> {
    const id = randomUUID();
    await owner`
      insert into app.sms_challenges
        (id, account_id, session_id, purpose, branch_id, phone_e164, state, expires_at, resend_after, updated_at)
      values (${id}, ${a.accountId}, ${a.sessionId}, 'staff_step_up', ${branchId}, ${phone},
              'verified', now() + interval '5 minutes', now(), now())`;
    return id;
  }
  const call = (a: Actor, id: string) =>
    asApi(account(a), async (tx) => {
      await tx`select app.complete_staff_step_up(${id}::uuid)`;
    });
  const assurance = async (sessionId: string) => {
    const [r] = await owner`select staff_assurance as a from app.session_access where id = ${sessionId}`;
    return r?.['a'];
  };

  it('complete_staff_step_up refuses when the staff phone changed after issue', async () => {
    const b = await seedBranch();
    const s = await seedStaffActor(b, 'manager', { write: true, assurance: 'none' });
    const id = await verifiedChallenge(s, b.branchId, s.phone!);
    await owner`update app.staff_members set phone_e164 = ${randomPhone()} where id = ${s.staffId!}`;
    await expectRule(call(s, id), 'STAFF_PHONE_MISMATCH');
    expect(await assurance(s.sessionId)).toBe('none');
  });

  it('refuses when no staff phone is recorded, and when the account has no verified phone', async () => {
    const b = await seedBranch();
    const s = await seedStaffActor(b, 'manager', { write: true, assurance: 'none' });
    const id = await verifiedChallenge(s, b.branchId, s.phone!);
    await owner`update app.staff_members set phone_e164 = null where id = ${s.staffId!}`;
    await expectRule(call(s, id), 'STAFF_PHONE_MISMATCH');
    const t = await seedStaffActor(b, 'manager', { write: true, assurance: 'none', phone: null, staffPhone: randomPhone() });
    await expectRule(call(t, await verifiedChallenge(t, b.branchId, randomPhone())), 'STAFF_PHONE_MISMATCH');
    expect(await assurance(s.sessionId)).toBe('none');
    expect(await assurance(t.sessionId)).toBe('none');
  });

  it('still raises the assurance when the phones agree', async () => {
    const b = await seedBranch();
    const s = await seedStaffActor(b, 'manager', { write: true, assurance: 'none' });
    await call(s, await verifiedChallenge(s, b.branchId, s.phone!));
    expect(await assurance(s.sessionId)).toBe('sms');
  });
});
