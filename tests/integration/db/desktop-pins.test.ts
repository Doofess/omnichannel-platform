import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import { afterEach, describe, expect, it } from 'vitest';
import { applyApiContext, asApiRaw, connect, expectRule, owner } from './support/db.js';
import {
  seedAuthSession,
  seedBranch,
  seedBranchIn,
  seedMemberActor,
  seedSession,
  seedStaffActor,
  type Actor,
  type Branch,
} from './support/fixtures.js';

// The Windows PIN (plan P1, Task 5): one four-digit PIN per person, held as an HMAC the API computes. The database
// keeps the count of wrong tries and the lock, and registers the session a correct PIN mints.

const sha = (s: string): Buffer => createHash('sha256').update(s).digest();
const token = (): Buffer => sha(randomBytes(32).toString('base64url'));
const digest32 = (): Buffer => randomBytes(32);
const salt16 = (): Buffer => randomBytes(16);

/** Runs `fn` as `app_api` with the account and session GUCs set (the routes that carry a session). */
async function inCtx<T>(actor: Actor, fn: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
  return (await owner.begin(async (tx) => {
    await tx`SET LOCAL ROLE app_api`;
    await tx`select set_config('app.account_id', ${actor.accountId}, true)`;
    await tx`select set_config('app.session_id', ${actor.sessionId}, true)`;
    await tx`select set_config('app.acting_role', 'account', true)`;
    return fn(tx);
  })) as T;
}

// A session that has just proved a code: seeded through the owner connection (the function that did it went with the
// old Windows code step; the phone and desk sign-ins register their sessions assured).
const assure = (a: Actor) => owner`update app.session_access set assured_at = now() where id = ${a.sessionId} and account_id = ${a.accountId}`;
const pinSet = (a: Actor, d: Buffer = digest32(), s: Buffer = salt16()) =>
  inCtx(a, (tx) => tx`select app.desktop_pin_set(${d}, ${s})`);
const pinIsSet = (a: Actor) => inCtx(a, async (tx) => (await tx`select app.desktop_pin_is_set() as s`)[0]?.['s'] as boolean);

async function issueFor(a: Actor, install: string, digest: Buffer, session: string = a.sessionId) {
  const rows = await asApiRaw(
    (tx) => tx`select app.desktop_device_issue_for(${a.accountId}::uuid, ${session}::uuid, ${install}::uuid, ${digest},
                                                   ${'90 days'}::interval) as expires_at`,
  );
  return rows[0]?.['expires_at'] as Date;
}

const attempt = (deviceDigest: Buffer) =>
  asApiRaw((tx) => tx`select * from app.desktop_pin_attempt(${deviceDigest})`);

const complete = (deviceDigest: Buffer, next: Buffer, session: string) =>
  asApiRaw(
    (tx) => tx`select * from app.desktop_pin_complete(${deviceDigest}, ${next}, ${session}::uuid, ${'90 days'}::interval)`,
  );

const pinRow = async (accountId: string) =>
  (await owner`select * from app.desktop_pins where account_id = ${accountId}`)[0];

/** A trainer with an assured session, a PIN and a device. */
async function trainerWithPin() {
  const b = await seedBranch();
  const actor = await seedStaffActor(b, 'trainer');
  await assure(actor);
  const digest = digest32();
  const salt = salt16();
  await pinSet(actor, digest, salt);
  const device = token();
  const expiresAt = await issueFor(actor, randomUUID(), device);
  return { b, actor, digest, salt, device, expiresAt };
}

describe('app.desktop_pin_set', () => {
  it('desktop_pin_set needs a session assured in the last 10 minutes and a staff grant', async () => {
    const b = await seedBranch();
    const trainer = await seedStaffActor(b, 'trainer');
    await expectRule(pinSet(trainer), 'DESKTOP_CODE_REQUIRED');
    await owner`update app.session_access set assured_at = now() - interval '11 minutes' where id = ${trainer.sessionId}`;
    await expectRule(pinSet(trainer), 'DESKTOP_CODE_REQUIRED');

    const member = await seedMemberActor(b);
    await assure(member);
    await expectRule(pinSet(member), 'STAFF_GRANT_REQUIRED');

    await assure(trainer);
    const d = digest32();
    const s = salt16();
    await pinSet(trainer, d, s);
    const row = await pinRow(trainer.accountId);
    expect(Buffer.from(row?.['pin_digest'] as Buffer).equals(d)).toBe(true);
    expect(Buffer.from(row?.['salt'] as Buffer).equals(s)).toBe(true);
    expect(row?.['failed_count']).toBe(0);
    expect(row?.['locked_at']).toBeNull();
    expect(await pinIsSet(trainer)).toBe(true);
  });

  it('desktop_pin_is_set is false until a PIN is set', async () => {
    const b = await seedBranch();
    const trainer = await seedStaffActor(b, 'trainer');
    expect(await pinIsSet(trainer)).toBe(false);
  });

  it('setting the PIN again replaces it and clears a lock', async () => {
    const { actor } = await trainerWithPin();
    await owner`update app.desktop_pins set failed_count = 5, locked_at = now() where account_id = ${actor.accountId}`;
    const d = digest32();
    await pinSet(actor, d, salt16());
    const row = await pinRow(actor.accountId);
    expect(row?.['failed_count']).toBe(0);
    expect(row?.['locked_at']).toBeNull();
    expect(Buffer.from(row?.['pin_digest'] as Buffer).equals(d)).toBe(true);
  });

  it('desktop_pin_set writes one desktop.pin_set audit row per branch the account holds a live grant in, with no digest', async () => {
    const b = await seedBranch();
    const trainer = await seedStaffActor(b, 'trainer');
    const second: Branch = await seedBranchIn(b.orgId);
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${second.orgId}, ${second.branchId}, ${trainer.staffId as string}, 'trainer', true, false)`;
    // A revoked grant in a third branch writes nothing.
    const third = await seedBranchIn(b.orgId);
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write, revoked_at)
      values (${third.orgId}, ${third.branchId}, ${trainer.staffId as string}, 'trainer', true, false, now())`;
    await assure(trainer);
    await pinSet(trainer);
    const rows = await owner`
      select branch_id, actor_role, actor_user_id, after_redacted from app.audit_log
       where subject_id = ${trainer.accountId} and action = 'desktop.pin_set'`;
    expect(rows.map((r) => r['branch_id'] as string).sort()).toEqual([b.branchId, second.branchId].sort());
    for (const r of rows) {
      expect(r['actor_role']).toBe('system');
      expect(r['actor_user_id']).toBe(trainer.accountId);
      const keys = Object.keys((r['after_redacted'] ?? {}) as object);
      expect(keys).not.toContain('pin_digest');
      expect(keys).not.toContain('salt');
    }
  });
});

describe('app.desktop_pin_attempt', () => {
  it('each attempt reserves a try: attempts_left 4, 3, 2, 1, 0; the fifth sets locked_at; the next is DESKTOP_CODE_REQUIRED on another of the person\'s devices', async () => {
    const { actor, digest, device } = await trainerWithPin();
    const other = token();
    await issueFor(actor, randomUUID(), other);
    const lefts: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      const rows = await attempt(device);
      expect(Buffer.from(rows[0]?.['pin_digest'] as Buffer).equals(digest)).toBe(true);
      expect((rows[0]?.['salt'] as Buffer).length).toBe(16);
      expect(rows[0]?.['account_id']).toBe(actor.accountId);
      lefts.push(Number(rows[0]?.['attempts_left']));
    }
    expect(lefts).toEqual([4, 3, 2, 1, 0]);
    const row = await pinRow(actor.accountId);
    expect(row?.['failed_count']).toBe(5);
    expect(row?.['locked_at']).not.toBeNull();
    await expectRule(attempt(other), 'DESKTOP_CODE_REQUIRED');
    await expectRule(attempt(device), 'DESKTOP_CODE_REQUIRED');
  });

  it('an attempt without a PIN is PIN_NOT_SET; a device past expires_at is DESKTOP_DEVICE_UNKNOWN', async () => {
    const b = await seedBranch();
    const actor = await seedStaffActor(b, 'trainer');
    await assure(actor);
    const device = token();
    await issueFor(actor, randomUUID(), device);
    await expectRule(attempt(device), 'PIN_NOT_SET');
    await expectRule(attempt(token()), 'DESKTOP_DEVICE_UNKNOWN');

    await pinSet(actor);
    await owner`update app.desktop_devices set expires_at = now() - interval '1 second', created_at = now() - interval '2 days'
                 where account_id = ${actor.accountId}`;
    await expectRule(attempt(device), 'DESKTOP_DEVICE_UNKNOWN');
  });

  it('the fifth attempt itself writes no desktop.pin_locked audit; desktop_pin_locked_audit writes one row per granted branch once the PIN is locked', async () => {
    const { b, actor, device } = await trainerWithPin();
    const second = await seedBranchIn(b.orgId);
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${second.orgId}, ${second.branchId}, ${actor.staffId as string}, 'trainer', true, false)`;
    const locked = () =>
      owner`select branch_id, actor_role, actor_user_id, after_redacted from app.audit_log
             where subject_id = ${actor.accountId} and action = 'desktop.pin_locked'`;
    const audit = () => asApiRaw((tx) => tx`select app.desktop_pin_locked_audit(${device})`);
    for (let i = 0; i < 4; i += 1) await attempt(device);
    // Not locked yet: the audit function writes nothing.
    await audit();
    expect(await locked()).toHaveLength(0);
    await attempt(device);
    expect((await pinRow(actor.accountId))?.['locked_at']).not.toBeNull();
    expect(await locked()).toHaveLength(0);
    await audit();
    const rows = await locked();
    expect(rows.map((r) => r['branch_id'] as string).sort()).toEqual([b.branchId, second.branchId].sort());
    for (const r of rows) {
      expect(r['actor_role']).toBe('system');
      expect(r['actor_user_id']).toBeNull();
      const keys = Object.keys((r['after_redacted'] ?? {}) as object);
      expect(keys).not.toContain('pin_digest');
      expect(keys).not.toContain('salt');
    }
  });

  it('desktop_pin_locked_audit is for app_api only and writes nothing for an unknown device', async () => {
    const [g] = await owner`
      select has_function_privilege('public', 'app.desktop_pin_locked_audit(bytea)', 'execute') as p,
             has_function_privilege('app_api', 'app.desktop_pin_locked_audit(bytea)', 'execute') as a`;
    expect(g).toEqual({ p: false, a: true });
    const [before] = await owner`select count(*)::int as n from app.audit_log where action = 'desktop.pin_locked'`;
    await asApiRaw((tx) => tx`select app.desktop_pin_locked_audit(${token()})`);
    const [after] = await owner`select count(*)::int as n from app.audit_log where action = 'desktop.pin_locked'`;
    expect(after?.['n']).toBe(before?.['n']);
  });
});

describe('app.desktop_pin_complete', () => {
  it('complete resets the count, rotates the token, slides the device 90 days and registers the session with proof pin and no assured_at', async () => {
    const { actor, device } = await trainerWithPin();
    await attempt(device);
    await attempt(device);
    const next = token();
    const session = await seedAuthSession(actor.accountId);
    const rows = await complete(device, next, session);
    expect(rows[0]?.['account_id']).toBe(actor.accountId);
    const expires = rows[0]?.['expires_at'] as Date;
    expect(Math.abs(expires.getTime() - (Date.now() + 90 * 24 * 3600 * 1000))).toBeLessThan(60_000);

    const pin = await pinRow(actor.accountId);
    expect(pin?.['failed_count']).toBe(0);
    expect(pin?.['locked_at']).toBeNull();

    // The old token is dead and the new one is the device.
    const found = (d: Buffer) => asApiRaw((tx) => tx`select * from app.desktop_device_find(${d})`);
    expect(await found(device)).toHaveLength(0);
    expect(await found(next)).toHaveLength(1);

    const [s] = await owner`select proof, assured_at, expires_at from app.session_access where id = ${session}`;
    expect(s?.['proof']).toBe('pin');
    expect(s?.['assured_at']).toBeNull();
  });

  it('complete refuses an unknown device and a session that is not the account\'s', async () => {
    const { device, actor } = await trainerWithPin();
    await expectRule(complete(token(), token(), await seedAuthSession(actor.accountId)), 'DESKTOP_DEVICE_UNKNOWN');
    const stranger = await seedAuthSession((await seedStaffActor(await seedBranch(), 'trainer')).accountId);
    await expectRule(complete(device, token(), stranger), 'SESSION_REVOKED');
  });
});

describe('app.desktop_pin_unlock', () => {
  /** A desktop_quick challenge for the device, verified through the existing quick functions. */
  async function verifiedQuick(device: Buffer, next: Buffer): Promise<string> {
    const id = randomUUID();
    await asApiRaw(
      (tx) => tx`select * from app.desktop_quick_start(${device}, ${sha('c')}, ${'5 minutes'}::interval, ${'0 seconds'}::interval,
                                                       5, 10, ${id}::uuid)`,
    );
    await asApiRaw((tx) => tx`select * from app.desktop_quick_attempt(${id}::uuid, ${device}, 10)`);
    await asApiRaw(
      (tx) => tx`select * from app.desktop_quick_complete(${id}::uuid, ${device}, ${next}, ${'90 days'}::interval)`,
    );
    return id;
  }
  // A touch trigger keeps updated_at current; the replica role skips it.
  const backdate = (id: string, age: string) =>
    owner.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update app.phone_challenges set updated_at = now() - ${age}::interval where id = ${id}`;
    });
  const unlock = (id: string) => asApiRaw((tx) => tx`select app.desktop_pin_unlock(${id}::uuid)`);

  it('desktop_pin_unlock clears the lock only for a desktop_quick challenge verified in the last 5 minutes', async () => {
    const { actor, device } = await trainerWithPin();
    for (let i = 0; i < 5; i += 1) await attempt(device);
    expect((await pinRow(actor.accountId))?.['locked_at']).not.toBeNull();

    // An unknown challenge, and an open one, do nothing.
    await expectRule(unlock(randomUUID()), 'CHALLENGE_INVALID');
    const open = randomUUID();
    await asApiRaw(
      (tx) => tx`select * from app.desktop_quick_start(${device}, ${sha('c')}, ${'5 minutes'}::interval, ${'0 seconds'}::interval,
                                                       5, 10, ${open}::uuid)`,
    );
    await expectRule(unlock(open), 'CHALLENGE_INVALID');
    expect((await pinRow(actor.accountId))?.['locked_at']).not.toBeNull();

    // A verified one older than five minutes does nothing; a fresh one clears the lock and the count.
    const next = token();
    const verified = await verifiedQuick(device, next);
    await backdate(verified, '6 minutes');
    await expectRule(unlock(verified), 'CHALLENGE_INVALID');
    await backdate(verified, '4 minutes');
    await unlock(verified);
    const row = await pinRow(actor.accountId);
    expect(row?.['locked_at']).toBeNull();
    expect(row?.['failed_count']).toBe(0);
  });

  it('unlock does not touch the PIN of another account', async () => {
    const one = await trainerWithPin();
    const two = await trainerWithPin();
    await owner`update app.desktop_pins set failed_count = 5, locked_at = now() where account_id = ${two.actor.accountId}`;
    await unlock(await verifiedQuick(one.device, token()));
    expect((await pinRow(two.actor.accountId))?.['locked_at']).not.toBeNull();
  });
});

describe('app.desktop_device_issue_for', () => {
  it('desktop_device_issue_for issues a device for an assured staff session and replaces the live row for the same install with reason replaced', async () => {
    const b = await seedBranch();
    const actor = await seedStaffActor(b, 'trainer');
    const install = randomUUID();
    await expectRule(issueFor(actor, install, token()), 'DESKTOP_CODE_REQUIRED');
    await assure(actor);
    const first = token();
    const expires = await issueFor(actor, install, first);
    expect(Math.abs(expires.getTime() - (Date.now() + 90 * 24 * 3600 * 1000))).toBeLessThan(60_000);
    const second = token();
    await issueFor(actor, install, second);
    const rows = await owner`
      select token_digest, revoked_reason from app.desktop_devices where account_id = ${actor.accountId} order by created_at`;
    expect(rows).toHaveLength(2);
    expect(rows[0]?.['revoked_reason']).toBe('replaced');
    expect(rows[1]?.['revoked_reason']).toBeNull();
    const [acc] = await owner`select security_epoch::text as e from app.app_accounts where id = ${actor.accountId}`;
    const [dev] = await owner`select security_epoch::text as e from app.desktop_devices where token_digest = ${second}`;
    expect(dev?.['e']).toBe(acc?.['e']);
  });

  it('issue_for refuses a member, a session of another account, a revoked session and a stale assurance', async () => {
    const b = await seedBranch();
    const member = await seedMemberActor(b);
    await assure(member);
    await expectRule(issueFor(member, randomUUID(), token()), 'STAFF_GRANT_REQUIRED');

    const trainer = await seedStaffActor(b, 'trainer');
    await assure(trainer);
    const other = await seedStaffActor(b, 'trainer');
    await assure(other);
    await expectRule(issueFor(trainer, randomUUID(), token(), other.sessionId), 'DESKTOP_CODE_REQUIRED');

    await owner`update app.session_access set assured_at = now() - interval '11 minutes' where id = ${trainer.sessionId}`;
    await expectRule(issueFor(trainer, randomUUID(), token()), 'DESKTOP_CODE_REQUIRED');

    await assure(trainer);
    await owner`update app.session_access set state = 'revoked' where id = ${trainer.sessionId}`;
    await expectRule(issueFor(trainer, randomUUID(), token()), 'DESKTOP_CODE_REQUIRED');
  });
});

// Lock order (plan sign-in minors, Task 5). A real deadlock cannot be forced reliably with row locks, so these check
// the order itself: connection C holds the account row FOR UPDATE; the function under test parks behind it on
// connection A; while A waits, a probe with NOWAIT must find the rows A has no business holding yet.
const held: postgres.Sql[] = [];
afterEach(async () => {
  await Promise.all(held.splice(0).map((c) => c.end({ timeout: 5 })));
});

/** Polls until backend `pid` waits on a heavyweight lock; bounded so a broken test fails instead of hanging. */
async function waitUntilBlocked(pid: number): Promise<void> {
  for (let i = 0; i < 200; i++) {
    const [r] = await owner`select 1 as blocked from pg_stat_activity where pid = ${pid} and wait_event_type = 'Lock'`;
    if (r) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`backend ${pid} never waited on a lock`);
}

/** Connection C: an open transaction that holds the account row FOR UPDATE. */
async function holdAccount(accountId: string) {
  const c = connect();
  held.push(c);
  await c`begin`;
  await c`select 1 from app.app_accounts where id = ${accountId} for update`;
  return c;
}

/** Connection A: runs `fn` in a transaction; resolves its pid at once and its result later. */
async function parked<T>(fn: (tx: postgres.TransactionSql) => Promise<T>) {
  const a = connect();
  held.push(a);
  const [r] = await a`select pg_backend_pid() as pid`;
  const result = a.begin(fn) as Promise<T>;
  result.catch(() => {});
  return { pid: Number(r?.['pid']), result };
}

/** The probe: one NOWAIT lock attempt on its own connection, so it fails at once with 55P03 when A holds the row. */
const probe = (query: (tx: postgres.TransactionSql) => Promise<unknown>) => owner.begin(async (tx) => void (await query(tx)));

describe('lock order: the account row comes first', () => {
  it('pin_complete_waits_for_the_account_before_the_device', async () => {
    const { actor, device } = await trainerWithPin();
    const session = await seedAuthSession(actor.accountId);
    const [dev] = await owner`select id from app.desktop_devices where account_id = ${actor.accountId} and revoked_at is null`;
    const deviceId = dev?.['id'] as string;
    const c = await holdAccount(actor.accountId);
    const a = await parked(async (tx) => {
      await tx`SET LOCAL ROLE app_api`;
      return tx`select * from app.desktop_pin_complete(${device}, ${token()}, ${session}::uuid, ${'90 days'}::interval)`;
    });
    await waitUntilBlocked(a.pid);
    // A waits for the account and holds neither the device row nor the PIN row yet.
    await probe((tx) => tx`select 1 from app.desktop_devices where id = ${deviceId} for update nowait`);
    await probe((tx) => tx`select 1 from app.desktop_pins where account_id = ${actor.accountId} for update nowait`);
    await c`commit`;
    expect((await a.result)[0]?.['account_id']).toBe(actor.accountId);
  });

  it('quick_complete_waits_for_the_account_before_the_device', async () => {
    const { actor, device } = await trainerWithPin();
    const challenge = randomUUID();
    await asApiRaw(
      (tx) => tx`select * from app.desktop_quick_start(${device}, ${sha('c')}, ${'5 minutes'}::interval, ${'0 seconds'}::interval,
                                                       5, 10, ${challenge}::uuid)`,
    );
    await asApiRaw((tx) => tx`select * from app.desktop_quick_attempt(${challenge}::uuid, ${device}, 10)`);
    const [dev] = await owner`select id from app.desktop_devices where account_id = ${actor.accountId} and revoked_at is null`;
    const deviceId = dev?.['id'] as string;
    const c = await holdAccount(actor.accountId);
    const next = token();
    const session = await seedAuthSession(actor.accountId);
    // The three calls of POST /quick-sessions step 4, in one transaction and in the route's order.
    const a = await parked(async (tx) => {
      await tx`SET LOCAL ROLE app_api`;
      const rows = await tx`select * from app.desktop_quick_complete(${challenge}::uuid, ${device}, ${next}, ${'90 days'}::interval)`;
      await tx`select app.session_register_for(${actor.accountId}::uuid, ${session}::uuid, 'desktop_code')`;
      await tx`select app.desktop_pin_unlock(${challenge}::uuid)`;
      return rows;
    });
    await waitUntilBlocked(a.pid);
    // A waits for the account and holds neither the device row nor the challenge row yet.
    await probe((tx) => tx`select 1 from app.desktop_devices where id = ${deviceId} for update nowait`);
    await probe((tx) => tx`select 1 from app.phone_challenges where id = ${challenge} for update nowait`);
    await c`commit`;
    expect((await a.result)[0]?.['account_id']).toBe(actor.accountId);
  });

  it('revoke_waits_for_the_account_before_the_sessions', async () => {
    const b = await seedBranch();
    const actor = await seedStaffActor(b, 'trainer');
    // A live Auth session: with no rows the delete locks nothing and the probe would pass for the wrong reason.
    const live = await seedAuthSession(actor.accountId);
    const [n] = await owner`select count(*)::int as n from auth.sessions where user_id = ${actor.accountId}`;
    expect(n?.['n']).toBeGreaterThanOrEqual(1);
    const c = await holdAccount(actor.accountId);
    const a = await parked(
      (tx) => tx`select * from app.account_revoke_sessions(${actor.accountId}::uuid, ${'test'})`,
    );
    await waitUntilBlocked(a.pid);
    await probe((tx) => tx`select 1 from auth.sessions where user_id = ${actor.accountId} for update nowait`);
    await probe((tx) => tx`select 1 from auth.sessions where id = ${live} for update nowait`);
    await c`commit`;
    const rows = await a.result;
    expect(Number(rows[0]?.['revoked_sessions'])).toBeGreaterThanOrEqual(0);
    const [left] = await owner`select count(*)::int as n from auth.sessions where user_id = ${actor.accountId}`;
    expect(left?.['n']).toBe(0);
  });
});

// S03 part 1: a sign-in against the branch sign-out. Whichever takes the account row second decides: a sign-in that
// stamped before the revoke is signed out of the branch, one that stamped after it gets in. Both stamp with
// clock_timestamp() read after the account row is held, and the revoke does the same for the marker.
describe('lock order: the branch sign-out and a sign-in on the same account', () => {
  /** A trainer in two branches with a code session, a PIN and a device, and a manager of the first branch. */
  async function twoBranchWorld() {
    const a = await seedBranch();
    const b = await seedBranchIn(a.orgId);
    const manager = await seedStaffActor(a, 'manager', { write: true });
    const person = await seedStaffActor(a, 'trainer');
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${b.orgId}, ${b.branchId}, ${person.staffId as string}, 'trainer', true, false)`;
    const first = await seedAuthSession(person.accountId);
    await asApiRaw((tx) => tx`select app.session_register_for(${person.accountId}::uuid, ${first}::uuid, 'code')`);
    const code: Actor = { ...person, sessionId: first };
    await pinSet(code);
    const device = token();
    await issueFor(code, randomUUID(), device, first);
    return { a, b, manager, person, device };
  }

  const roleAt = (br: Branch, actor: Actor, session: string) =>
    owner.begin(async (tx) => {
      await tx`SET LOCAL ROLE app_api`;
      await applyApiContext(tx, { orgId: br.orgId, branchId: br.branchId, actor: { ...actor, sessionId: session } });
      return (await tx`select app.actor_has_role('trainer') as ok`)[0]!['ok'] as boolean;
    });

  /** The revoke as the manager's route runs it, on connection `c`: the transaction stays open until the caller commits. */
  async function openRevoke(c: postgres.Sql, br: Branch, manager: Actor, staffId: string) {
    await c`begin`;
    await c`SET LOCAL ROLE app_api`;
    await c`select set_config('app.org_id', ${br.orgId}, true)`;
    await c`select set_config('app.branch_id', ${br.branchId}, true)`;
    await c`select set_config('app.account_id', ${manager.accountId}, true)`;
    await c`select set_config('app.session_id', ${manager.sessionId}, true)`;
    await c`select set_config('app.acting_role', ${manager.role}, true)`;
    await c`select set_config('app.operator_id', '', true)`;
    await c`select app.staff_sessions_revoke(${staffId}::uuid, 'race')`;
  }

  const signedOutAt = async (accountId: string, branchId: string) =>
    (await owner`select signed_out_at from app.account_branch_signouts where account_id = ${accountId} and branch_id = ${branchId}`)[0]!['signed_out_at'] as Date;

  it('revoke waits for a PIN sign-in that holds the account row, and that session is signed out', async () => {
    const { a, b, manager, person, device } = await twoBranchWorld();
    const session = await seedAuthSession(person.accountId);
    // The PIN sign-in holds the account row FOR SHARE (and its session row, uncommitted) in an open transaction.
    const c = connect();
    held.push(c);
    await c`begin`;
    await c`SET LOCAL ROLE app_api`;
    await c`select * from app.desktop_pin_complete(${device}, ${token()}, ${session}::uuid, ${'90 days'}::interval)`;

    const revoker = connect();
    held.push(revoker);
    const [r] = await revoker`select pg_backend_pid() as pid`;
    const result = revoker
      .begin(async (tx) => {
        await tx`SET LOCAL ROLE app_api`;
        await applyApiContext(tx, { orgId: a.orgId, branchId: a.branchId, actor: manager });
        return tx`select app.staff_sessions_revoke(${person.staffId as string}::uuid, 'race') as r`;
      })
      .then((rows) => rows[0]!['r'] as Record<string, number>);
    result.catch(() => {});
    await waitUntilBlocked(Number(r?.['pid']));
    // Parked: no marker yet.
    expect(await owner`select 1 from app.account_branch_signouts where account_id = ${person.accountId}`).toHaveLength(0);
    await c`commit`;
    const answer = await result;
    // The revoke saw the PIN session the sign-in committed: the seeded session, the code session and the PIN session.
    expect(answer['revoked_sessions']).toBe(3);
    expect(await roleAt(a, person, session)).toBe(false);
    expect(await roleAt(b, person, session)).toBe(true);
  });

  /** A sign-in transaction whose clock starts now, before the revoke below stamps its marker: begun, as app_api, with `now()` read. */
  async function beginEarly() {
    const conn = connect();
    held.push(conn);
    await conn`begin`;
    await conn`SET LOCAL ROLE app_api`;
    const [t] = await conn`select now() as started, pg_backend_pid() as pid`;
    return { conn, started: t?.['started'] as Date, pid: Number(t?.['pid']) };
  }

  it('a code sign-in waiting behind the revoke gets in, though its transaction started before the revoke', async () => {
    const { a, b, manager, person } = await twoBranchWorld();
    const session = await seedAuthSession(person.accountId);
    const early = await beginEarly();
    const c = connect();
    held.push(c);
    await openRevoke(c, a, manager, person.staffId as string);

    const registered = early.conn`select app.session_register_for(${person.accountId}::uuid, ${session}::uuid, 'code')`;
    registered.catch(() => {});
    await waitUntilBlocked(early.pid);
    await c`commit`;
    await registered;
    await early.conn`commit`;
    const marker = await signedOutAt(person.accountId, a.branchId);
    // The setup proves itself: the sign-in's transaction clock is older than the marker, so only clock_timestamp() lets it in.
    expect(early.started.getTime()).toBeLessThan(marker.getTime());
    const [row] = await owner`select code_proved_at from app.session_access where id = ${session}`;
    expect((row?.['code_proved_at'] as Date).getTime()).toBeGreaterThan(marker.getTime());
    expect(await roleAt(a, person, session)).toBe(true);
    expect(await roleAt(b, person, session)).toBe(true);
  });

  it('a quick code waiting behind the revoke reopens the branch, though its transaction started before the revoke', async () => {
    const { a, b, manager, person, device } = await twoBranchWorld();
    const challenge = randomUUID();
    await asApiRaw(
      (tx) => tx`select * from app.desktop_quick_start(${device}, ${sha('c')}, ${'5 minutes'}::interval, ${'0 seconds'}::interval,
                                                       5, 10, ${challenge}::uuid)`,
    );
    await asApiRaw((tx) => tx`select * from app.desktop_quick_attempt(${challenge}::uuid, ${device}, 10)`);
    const early = await beginEarly();
    const c = connect();
    held.push(c);
    await openRevoke(c, a, manager, person.staffId as string);

    const next = token();
    const done = early.conn`select * from app.desktop_quick_complete(${challenge}::uuid, ${device}, ${next}, ${'90 days'}::interval)`;
    done.catch(() => {});
    await waitUntilBlocked(early.pid);
    await c`commit`;
    await done;
    await early.conn`commit`;
    const marker = await signedOutAt(person.accountId, a.branchId);
    expect(early.started.getTime()).toBeLessThan(marker.getTime());
    const [dev] = await owner`select code_proved_at from app.desktop_devices where account_id = ${person.accountId} and revoked_at is null`;
    expect((dev?.['code_proved_at'] as Date).getTime()).toBeGreaterThan(marker.getTime());

    const pinSession = await seedAuthSession(person.accountId);
    await complete(next, token(), pinSession);
    expect(await roleAt(a, person, pinSession)).toBe(true);
    expect(await roleAt(b, person, pinSession)).toBe(true);
  });

  it('a code sign-in that stamped before the revoke is signed out, though the revoke\'s transaction started earlier', async () => {
    const { a, b, manager, person } = await twoBranchWorld();
    const session = await seedAuthSession(person.accountId);
    // The revoke's transaction begins first and reads its clock...
    const c = connect();
    held.push(c);
    await c`begin`;
    await c`SET LOCAL ROLE app_api`;
    const [t] = await c`select now() as started, pg_backend_pid() as pid`;
    await c`select set_config('app.org_id', ${a.orgId}, true)`;
    await c`select set_config('app.branch_id', ${a.branchId}, true)`;
    await c`select set_config('app.account_id', ${manager.accountId}, true)`;
    await c`select set_config('app.session_id', ${manager.sessionId}, true)`;
    await c`select set_config('app.acting_role', ${manager.role}, true)`;
    await c`select set_config('app.operator_id', '', true)`;
    // ...then a code sign-in registers and stays open, holding the account row FOR SHARE...
    const signIn = connect();
    held.push(signIn);
    await signIn`begin`;
    await signIn`SET LOCAL ROLE app_api`;
    await signIn`select app.session_register_for(${person.accountId}::uuid, ${session}::uuid, 'code')`;
    // ...and the revoke now queues for FOR UPDATE behind it.
    const revoked = c`select app.staff_sessions_revoke(${person.staffId as string}::uuid, 'race') as r`;
    revoked.catch(() => {});
    await waitUntilBlocked(Number(t?.['pid']));
    await signIn`commit`;
    await revoked;
    await c`commit`;
    const marker = await signedOutAt(person.accountId, a.branchId);
    const [row] = await owner`select code_proved_at from app.session_access where id = ${session}`;
    // The sign-in stamped first (after the revoke's transaction began, before its marker): only the clock makes it older.
    expect((t?.['started'] as Date).getTime()).toBeLessThan((row?.['code_proved_at'] as Date).getTime());
    expect((row?.['code_proved_at'] as Date).getTime()).toBeLessThan(marker.getTime());
    expect(await roleAt(a, person, session)).toBe(false);
    expect(await roleAt(b, person, session)).toBe(true);
  });
});

// Changing the PIN with the current PIN (plan P3, Task 2, D391). The attempt reserves a try exactly as the tile sign-in
// does (one shared count); the change itself replaces the digest if nothing replaced it since the attempt.
const changeAttempt = (a: Actor) => inCtx(a, (tx) => tx`select * from app.desktop_pin_change_attempt()`);
const change = (a: Actor, seen: Buffer, d: Buffer = digest32(), s: Buffer = salt16()) =>
  inCtx(a, (tx) => tx`select app.desktop_pin_change(${seen}, ${d}, ${s})`);
const changeLockedAudit = (a: Actor) => inCtx(a, (tx) => tx`select app.desktop_pin_change_locked_audit()`);

/** A staff actor with a PIN and an ordinary (not assured) valid session, as a PIN session is. */
async function trainerWithPinSession() {
  const { b, actor, digest, salt } = await trainerWithPin();
  const sessionId = await seedAuthSession(actor.accountId);
  await asApiRaw((tx) => tx`select app.session_register_for(${actor.accountId}::uuid, ${sessionId}::uuid, 'pin')`);
  return { b, actor: { ...actor, sessionId }, digest, salt };
}

describe('change PIN', () => {
  it('change_attempt_counts_a_try_and_locks_at_five', async () => {
    const { actor, digest, salt } = await trainerWithPin();
    const lefts: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      const rows = await changeAttempt(actor);
      expect(rows[0]?.['account_id']).toBe(actor.accountId);
      expect(Buffer.from(rows[0]?.['pin_digest'] as Buffer).equals(digest)).toBe(true);
      expect(Buffer.from(rows[0]?.['salt'] as Buffer).equals(salt)).toBe(true);
      lefts.push(Number(rows[0]?.['attempts_left']));
    }
    expect(lefts).toEqual([4, 3, 2, 1, 0]);
    const row = await pinRow(actor.accountId);
    expect(row?.['failed_count']).toBe(5);
    expect(row?.['locked_at']).not.toBeNull();
    await expectRule(changeAttempt(actor), 'DESKTOP_CODE_REQUIRED');
  });

  it('change_attempt_needs_a_live_session_and_a_staff_grant', async () => {
    const { b, actor } = await trainerWithPin();
    const countOf = async () => (await pinRow(actor.accountId))?.['failed_count'];
    await owner`update app.session_access set state = 'revoked' where id = ${actor.sessionId}`;
    await expectRule(changeAttempt(actor), 'UNAUTHENTICATED');
    expect(await countOf()).toBe(0);

    const live = { ...actor, sessionId: await seedSession(actor.accountId) };
    await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${actor.staffId as string}`;
    await expectRule(changeAttempt(live), 'STAFF_GRANT_REQUIRED');
    expect(await countOf()).toBe(0);

    const member = await seedMemberActor(b);
    await expectRule(changeAttempt(member), 'STAFF_GRANT_REQUIRED');
  });

  it('change_attempt_without_a_pin_is_pin_not_set', async () => {
    const b = await seedBranch();
    const actor = await seedStaffActor(b, 'trainer');
    await expectRule(changeAttempt(actor), 'PIN_NOT_SET');
  });

  it('a_pin_session_may_change_the_pin', async () => {
    const { actor, digest } = await trainerWithPinSession();
    const [s] = await owner`select proof, assured_at from app.session_access where id = ${actor.sessionId}`;
    expect(s?.['proof']).toBe('pin');
    expect(s?.['assured_at']).toBeNull();
    await changeAttempt(actor);
    const next = digest32();
    await change(actor, digest, next, salt16());
    expect(Buffer.from((await pinRow(actor.accountId))?.['pin_digest'] as Buffer).equals(next)).toBe(true);
  });

  it('change_replaces_the_digest_clears_the_count_and_audits', async () => {
    const { b, actor, digest } = await trainerWithPin();
    const second: Branch = await seedBranchIn(b.orgId);
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${second.orgId}, ${second.branchId}, ${actor.staffId as string}, 'trainer', true, false)`;
    // A revoked grant in a third branch writes nothing.
    const third = await seedBranchIn(b.orgId);
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write, revoked_at)
      values (${third.orgId}, ${third.branchId}, ${actor.staffId as string}, 'trainer', true, false, now())`;
    await changeAttempt(actor);
    await changeAttempt(actor);
    const d = digest32();
    const s = salt16();
    await change(actor, digest, d, s);
    const row = await pinRow(actor.accountId);
    expect(Buffer.from(row?.['pin_digest'] as Buffer).equals(d)).toBe(true);
    expect(Buffer.from(row?.['salt'] as Buffer).equals(s)).toBe(true);
    expect(row?.['failed_count']).toBe(0);
    expect(row?.['locked_at']).toBeNull();
    const rows = await owner`
      select branch_id, actor_role, actor_user_id, actor_session_id, after_redacted from app.audit_log
       where subject_id = ${actor.accountId} and action = 'desktop.pin_changed'`;
    expect(rows.map((r) => r['branch_id'] as string).sort()).toEqual([b.branchId, second.branchId].sort());
    for (const r of rows) {
      expect(r['actor_role']).toBe('system');
      expect(r['actor_user_id']).toBe(actor.accountId);
      expect(r['actor_session_id']).toBe(actor.sessionId);
      expect(r['after_redacted']).toEqual({ changed: true });
    }
  });

  it('change_ignores_a_lock_so_a_correct_fifth_try_succeeds', async () => {
    const { actor, digest } = await trainerWithPin();
    for (let i = 0; i < 5; i += 1) await changeAttempt(actor);
    expect((await pinRow(actor.accountId))?.['locked_at']).not.toBeNull();
    const d = digest32();
    await change(actor, digest, d, salt16());
    const row = await pinRow(actor.accountId);
    expect(row?.['locked_at']).toBeNull();
    expect(row?.['failed_count']).toBe(0);
    expect(Buffer.from(row?.['pin_digest'] as Buffer).equals(d)).toBe(true);
  });

  it('change_without_a_pin_is_pin_not_set', async () => {
    const b = await seedBranch();
    const actor = await seedStaffActor(b, 'trainer');
    await expectRule(change(actor, digest32()), 'PIN_NOT_SET');
  });

  it('change_refuses_a_pin_replaced_since_the_attempt', async () => {
    const { actor, digest } = await trainerWithPin();
    await changeAttempt(actor);
    // Another session set a new PIN between the attempt and the change.
    await assure(actor);
    const replaced = digest32();
    await pinSet(actor, replaced, salt16());
    await expectRule(change(actor, digest, digest32(), salt16()), 'VERSION_CONFLICT');
    const row = await pinRow(actor.accountId);
    expect(Buffer.from(row?.['pin_digest'] as Buffer).equals(replaced)).toBe(true);
    const audit = await owner`select 1 from app.audit_log where subject_id = ${actor.accountId} and action = 'desktop.pin_changed'`;
    expect(audit).toHaveLength(0);
  });

  it('change_waits_for_the_account_before_the_pin', async () => {
    const { actor, digest } = await trainerWithPin();
    const c = await holdAccount(actor.accountId);
    const next = digest32();
    const a = await parked(async (tx) => {
      await tx`SET LOCAL ROLE app_api`;
      await tx`select set_config('app.account_id', ${actor.accountId}, true)`;
      await tx`select set_config('app.session_id', ${actor.sessionId}, true)`;
      await tx`select set_config('app.acting_role', 'account', true)`;
      await tx`select app.desktop_pin_change(${digest}, ${next}, ${salt16()})`;
    });
    await waitUntilBlocked(a.pid);
    // A waits for the account and holds the PIN row not yet.
    await probe((tx) => tx`select 1 from app.desktop_pins where account_id = ${actor.accountId} for update nowait`);
    await c`commit`;
    await a.result;
    expect(Buffer.from((await pinRow(actor.accountId))?.['pin_digest'] as Buffer).equals(next)).toBe(true);
  });

  it('change_locked_audit_writes_only_while_locked', async () => {
    const { b, actor } = await trainerWithPin();
    const second = await seedBranchIn(b.orgId);
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${second.orgId}, ${second.branchId}, ${actor.staffId as string}, 'trainer', true, false)`;
    const locked = () =>
      owner`select branch_id, actor_role, actor_user_id, after_redacted from app.audit_log
             where subject_id = ${actor.accountId} and action = 'desktop.pin_locked'`;
    for (let i = 0; i < 4; i += 1) await changeAttempt(actor);
    await changeLockedAudit(actor);
    expect(await locked()).toHaveLength(0);
    await changeAttempt(actor);
    expect(await locked()).toHaveLength(0);
    await changeLockedAudit(actor);
    const rows = await locked();
    expect(rows.map((r) => r['branch_id'] as string).sort()).toEqual([b.branchId, second.branchId].sort());
    for (const r of rows) {
      expect(r['actor_role']).toBe('system');
      expect(r['actor_user_id']).toBeNull();
      expect(r['after_redacted']).toEqual({ locked: true });
    }
  });

  it('the_change_functions_are_for_app_api_only', async () => {
    const fns = [
      'app.desktop_pin_change_attempt()',
      'app.desktop_pin_change(bytea, bytea, bytea)',
      'app.desktop_pin_change_locked_audit()',
    ];
    for (const f of fns) {
      const [g] = await owner`
        select has_function_privilege('authenticated', ${f}, 'execute') as authenticated,
               has_function_privilege('anon', ${f}, 'execute') as anon,
               has_function_privilege('public', ${f}, 'execute') as pub,
               has_function_privilege('app_api', ${f}, 'execute') as app_api`;
      expect({ f, ...g }).toEqual({ f, authenticated: false, anon: false, pub: false, app_api: true });
    }
  });
});
