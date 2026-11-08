import { describe, expect, it } from 'vitest';
import { asApi, expectSqlState, owner } from './support/db.js';
import { randomPhone, seedAccount, seedBranch, seedSession, seedVerifiedActor } from './support/fixtures.js';

// Plan R, Task 2: phone attach, the member desk request and the old Windows code step are removed from the database.
// Ruling 2: admit_account keeps its pending answer.

const DROPPED = [
  'app.complete_phone_attach(uuid)',
  'app.desktop_device_issue(uuid, bytea, interval)',
  'app.desk_request_open(uuid, text)',
  'app.desk_request_withdraw()',
  'app.desk_request_approve(uuid, uuid, uuid)',
  'app.desk_request_mine()',
  'app.phone_code_eligible(text)',
  'app.phone_bound_elsewhere(text)',
  'app.mark_session_assured()',
  'app.code_issue_wait(text, text, integer)',
  'app.code_check_wait(uuid, integer)',
  'app.code_phone_check_wait(text, integer)',
];

describe('sign-in removal (plan R, Task 2)', () => {
  it('the old functions are gone', async () => {
    for (const fn of DROPPED) {
      const [r] = await owner`select to_regprocedure(${fn}) as f`;
      expect([fn, r!['f']]).toEqual([fn, null]);
    }
  });

  it('phone challenges refuse the old purposes', async () => {
    const accountId = await seedAccount();
    const sessionId = await seedSession(accountId);
    for (const purpose of ['phone_attach', 'desktop_sign_in']) {
      await expectSqlState(
        owner`
          insert into app.phone_challenges (account_id, session_id, purpose, phone_e164, state, expires_at, resend_after)
          values (${accountId}, ${sessionId}, ${purpose}, ${randomPhone()}, 'open',
                  now() + interval '5 minutes', now() - interval '1 minute')`,
        '23514',
        'phone_challenges_purpose_check',
      );
    }
  });

  it('auth methods hold passkeys only', async () => {
    const accountId = await seedAccount();
    await expectSqlState(
      owner`insert into app.account_auth_methods (account_id, provider_method_id, kind)
            values (${accountId}, ${'google-' + accountId}, 'google')`,
      '23514',
      'account_auth_methods_kind_check',
    );
    await owner`insert into app.account_auth_methods (account_id, provider_method_id, kind)
                values (${accountId}, ${'passkey-' + accountId}, 'passkey')`;
  });

  it('auth_flow_contexts is gone', async () => {
    const [r] = await owner`select to_regclass('app.auth_flow_contexts') as t`;
    expect(r!['t']).toBeNull();
  });

  it('admission still answers pending for an unlisted branch', async () => {
    const b = await seedBranch();
    const actor = await seedVerifiedActor();
    const answer = await asApi({ orgId: b.orgId, branchId: b.branchId, actor }, async (tx) => {
      const [r] = await tx`select app.admit_account(${b.branchId}::uuid) as r`;
      return r!['r'] as { state: string };
    });
    expect(answer.state).toBe('pending');
  });
});
