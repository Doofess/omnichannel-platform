import { randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import { asApiRaw, expectRule, expectSqlState, owner } from './support/db.js';
import {
  randomPhone,
  registerPhone,
  seedAccount,
  seedBranch,
  seedMember,
  seedStaff,
  seedStaffActor,
} from './support/fixtures.js';

// Phone sign-in challenges (phone sign-in server plan, Task 1): a sign_in challenge has no account and no session. It
// belongs to an install, is found again by (install, client key), counts its own failed checks apart from the Windows
// PIN-unlock code (desktop_quick), and stores the real digest only for a number that may receive a code (D181).

const REAL = Buffer.alloc(32, 1);
const DECOY = Buffer.alloc(32, 2);
const IP = Buffer.alloc(32, 3);

type StartOpts = { phone: string; client?: 'android' | 'windows'; install?: string; key?: string };

function start(tx: postgres.TransactionSql, o: StartOpts) {
  return tx`
    select * from app.sign_in_code_start(
      ${randomUUID()}::uuid, ${o.phone}, ${o.client ?? 'android'}, ${o.install ?? randomUUID()}::uuid,
      ${o.key ?? randomUUID()}, ${REAL}, ${DECOY}, ${IP}, ${'5 minutes'}::interval, ${'60 seconds'}::interval, 5, 10)`;
}

const attempt = (challenge: string, install: string, maxFailed = 10) =>
  asApiRaw((tx) => tx`select * from app.sign_in_code_attempt(${challenge}::uuid, ${install}::uuid, ${maxFailed})`);

async function registeredPhone() {
  const b = await seedBranch();
  const phone = randomPhone();
  const { memberId } = await seedMember(b, { phone });
  await registerPhone(b, memberId, phone);
  return { b, phone };
}

describe('sign_in_code_start', () => {
  it('a registered member phone stores the real digest and is sent; an unlisted phone stores the decoy and is not', async () => {
    const { phone } = await registeredPhone();
    const [hit] = await asApiRaw((tx) => start(tx, { phone }));
    const [miss] = await asApiRaw((tx) => start(tx, { phone: randomPhone() }));
    expect(Object.keys(hit!).sort()).toEqual(['challenge_id', 'expires_at', 'resend_after', 'send', 'wait_seconds']);
    expect([hit!.send, miss!.send, hit!.wait_seconds, miss!.wait_seconds]).toEqual([true, false, 0, 0]);
    const [h] = await owner`select code_digest, account_id, session_id, purpose from app.phone_challenges where id = ${hit!.challenge_id}`;
    expect(Buffer.from(h!.code_digest).equals(REAL)).toBe(true);
    expect([h!.account_id, h!.session_id, h!.purpose]).toEqual([null, null, 'sign_in']);
    const [m] = await owner`select code_digest from app.phone_challenges where id = ${miss!.challenge_id}`;
    expect(Buffer.from(m!.code_digest).equals(DECOY)).toBe(true);
  });

  it('windows: a member-only phone is not sent a code; an invited staff phone is', async () => {
    const { phone } = await registeredPhone();
    const [member] = await asApiRaw((tx) => start(tx, { phone, client: 'windows' }));
    expect(member!.send).toBe(false);

    const b = await seedBranch();
    const staffPhone = randomPhone();
    const id = await seedStaff(b.orgId, staffPhone);
    await owner`update app.staff_members set state = 'invited' where id = ${id}`;
    const [staff] = await asApiRaw((tx) => start(tx, { phone: staffPhone, client: 'windows' }));
    expect(staff!.send).toBe(true);
  });

  it('the same install and client key return the same challenge and send nothing', async () => {
    const { phone } = await registeredPhone();
    const install = randomUUID();
    const key = randomUUID();
    const [first] = await asApiRaw((tx) => start(tx, { phone, install, key }));
    const [again] = await asApiRaw((tx) => start(tx, { phone, install, key }));
    expect(first!.send).toBe(true);
    expect([again!.challenge_id, again!.send, again!.wait_seconds]).toEqual([first!.challenge_id, false, 0]);
    const [n] = await owner`select count(*)::int as n from app.phone_challenges where install_id = ${install}::uuid`;
    expect(n!.n).toBe(1);
  });

  it('the same key with another phone is refused', async () => {
    const install = randomUUID();
    const key = randomUUID();
    const phone = randomPhone();
    await asApiRaw((tx) => start(tx, { phone, install, key }));
    await expectRule(asApiRaw((tx) => start(tx, { phone: randomPhone(), install, key })), 'IDEMPOTENCY_CONFLICT');
    const [n] = await owner`select count(*)::int as n from app.phone_challenges where install_id = ${install}::uuid`;
    expect(n!.n).toBe(1);
  });

  it('the sixth request in an hour for one phone waits and inserts nothing', async () => {
    const phone = randomPhone();
    for (let i = 0; i < 5; i++) {
      const [r] = await asApiRaw((tx) => start(tx, { phone }));
      expect(r!.wait_seconds).toBe(0);
    }
    const [sixth] = await asApiRaw((tx) => start(tx, { phone }));
    expect(sixth!.challenge_id).toBeNull();
    expect(sixth!.send).toBe(false);
    expect(sixth!.wait_seconds).toBeGreaterThan(0);
    const [n] = await owner`select count(*)::int as n from app.phone_challenges where phone_e164 = ${phone}`;
    expect(n!.n).toBe(5);
  });

  it('a second request from the same install within 60 s waits', async () => {
    const phone = randomPhone();
    const install = randomUUID();
    await asApiRaw((tx) => start(tx, { phone, install }));
    const [second] = await asApiRaw((tx) => start(tx, { phone, install }));
    expect(second!.challenge_id).toBeNull();
    expect(second!.wait_seconds).toBeGreaterThanOrEqual(1);
    expect(second!.wait_seconds).toBeLessThanOrEqual(60);
  });

  it('ten failed sign_in checks pause sign_in for the phone, but do not pause desktop_quick', async () => {
    const phone = randomPhone();
    const [a] = await asApiRaw((tx) => start(tx, { phone }));
    const [b] = await asApiRaw((tx) => start(tx, { phone }));
    // the owner bypasses the guard
    await owner`update app.phone_challenges set attempts = 5 where id in (${a!.challenge_id}, ${b!.challenge_id})`;
    expect((await owner`select app.phone_failed_check_wait(${phone}, 10, false) as w`)[0]!.w).toBeGreaterThanOrEqual(3600);
    expect((await owner`select app.phone_failed_check_wait(${phone}, 10, true) as w`)[0]!.w).toBe(0);
    const [paused] = await asApiRaw((tx) => start(tx, { phone }));
    expect(paused!.challenge_id).toBeNull();
    expect(paused!.wait_seconds).toBeGreaterThanOrEqual(3600);
  });

  it('sign_in requests do not use up the desktop_quick hourly cap', async () => {
    const b = await seedBranch();
    const actor = await seedStaffActor(b, 'trainer');
    const phone = actor.phone as string;
    for (let i = 0; i < 5; i++) await asApiRaw((tx) => start(tx, { phone }));
    const [w] = await asApiRaw(
      (tx) => tx`select app.code_send_wait(${actor.accountId}::uuid, 'desktop_quick', ${phone}, 5) as w`,
    );
    expect(w!.w).toBe(0);
  });
});

describe('sign_in_code_attempt', () => {
  it('counts one try and returns the digest; another install is CHALLENGE_INVALID; expired is CHALLENGE_EXPIRED; a sixth try is CHALLENGE_INVALID', async () => {
    const { phone } = await registeredPhone();
    const install = randomUUID();
    const [c] = await asApiRaw((tx) => start(tx, { phone, install }));
    const id = c!.challenge_id as string;

    const [first] = await attempt(id, install);
    expect(Buffer.from(first!.code_digest).equals(REAL)).toBe(true);
    expect([first!.phone_e164, first!.client, first!.wait_seconds]).toEqual([phone, 'android', 0]);
    expect((await owner`select attempts from app.phone_challenges where id = ${id}`)[0]!.attempts).toBe(1);

    await expectRule(attempt(id, randomUUID()), 'CHALLENGE_INVALID');
    expect((await owner`select attempts from app.phone_challenges where id = ${id}`)[0]!.attempts).toBe(1);

    for (let i = 0; i < 4; i++) await attempt(id, install);
    await expectRule(attempt(id, install), 'CHALLENGE_INVALID');

    const [d] = await asApiRaw((tx) => start(tx, { phone: randomPhone() }));
    const installD = (await owner`select install_id from app.phone_challenges where id = ${d!.challenge_id}`)[0]!.install_id as string;
    await owner`update app.phone_challenges set expires_at = now() - interval '1 second' where id = ${d!.challenge_id}`;
    await expectRule(attempt(d!.challenge_id as string, installD), 'CHALLENGE_EXPIRED');
  });

  it('a phone paused by the failed-check cap gets the wait and counts nothing', async () => {
    const phone = randomPhone();
    const install = randomUUID();
    const [c] = await asApiRaw((tx) => start(tx, { phone, install }));
    await owner`update app.phone_challenges set attempts = 3 where id = ${c!.challenge_id}`;
    const [r] = await attempt(c!.challenge_id as string, install, 3);
    expect(r!.code_digest).toBeNull();
    expect(r!.wait_seconds).toBeGreaterThanOrEqual(3600);
    expect((await owner`select attempts from app.phone_challenges where id = ${c!.challenge_id}`)[0]!.attempts).toBe(3);
  });
});

describe('sign_in_code_matched', () => {
  const matched = (challenge: string, install: string) =>
    asApiRaw((tx) => tx`select app.sign_in_code_matched(${challenge}::uuid, ${install}::uuid)`);
  const row = async (id: string) =>
    (await owner`select attempts, code_matched_at is not null as matched, state from app.phone_challenges where id = ${id}`)[0]!;

  it('sign_in_code_matched gives the attempt back and marks the challenge; sign_in_consume accepts a matched challenge with no attempts left counted', async () => {
    const { phone } = await registeredPhone();
    const install = randomUUID();
    const [c] = await asApiRaw((tx) => start(tx, { phone, install }));
    const id = c!.challenge_id as string;

    await attempt(id, install);
    expect(await row(id)).toMatchObject({ attempts: 1, matched: false });
    await matched(id, randomUUID()); // another install: nothing happens
    expect(await row(id)).toMatchObject({ attempts: 1, matched: false });
    await matched(id, install);
    expect(await row(id)).toMatchObject({ attempts: 0, matched: true, state: 'open' });
    await matched(id, install); // asked again: the attempt is not given back twice
    expect(await row(id)).toMatchObject({ attempts: 0, matched: true });
    await matched(randomUUID(), install); // an unknown challenge is not an error

    await asApiRaw((tx) => tx`select app.sign_in_consume(${id}::uuid)`);
    expect(await row(id)).toMatchObject({ state: 'verified' });
  });

  it('sign_in_consume still refuses a challenge nobody checked', async () => {
    const { phone } = await registeredPhone();
    const install = randomUUID();
    const [c] = await asApiRaw((tx) => start(tx, { phone, install }));
    await expectRule(asApiRaw((tx) => tx`select app.sign_in_consume(${c!.challenge_id}::uuid)`), 'CHALLENGE_INVALID');
  });
});

describe('phone_challenges shape', () => {
  it('a sign_in row with an account is refused by the shape CHECK', async () => {
    const acct = await seedAccount();
    await expectSqlState(
      owner`
        insert into app.phone_challenges
          (account_id, purpose, phone_e164, install_id, client, client_key, expires_at, resend_after)
        values (${acct}, 'sign_in', ${randomPhone()}, ${randomUUID()}, 'android', ${randomUUID()},
                now() + interval '5 minutes', now() + interval '1 minute')`,
      '23514',
      'phone_challenges_account_purpose',
    );
  });

  it('app_api cannot read the challenge table at all (no policy, no grant)', async () => {
    await asApiRaw((tx) => start(tx, { phone: randomPhone() }));
    await expectSqlState(
      asApiRaw((tx) => tx`select count(*)::int as n from app.phone_challenges where purpose = 'sign_in'`),
      '42501',
    );
  });
});
