import { randomUUID } from 'node:crypto';
import { DomainError } from '@omni/booking-domain';
import { owner } from '../../../../tests/integration/db/support/db.js';
import { seedAuthSession } from '../../../../tests/integration/db/support/fixtures.js';
import { accountEmail, type MintedSession, type SessionMinter } from '../../src/auth/session-minter.js';
import { signToken } from './harness.js';

/**
 * A minter that makes a real, signed token for a real Auth session row, so the minted access token works on /me.
 * createUser and deleteUser write the auth.users row itself (as the Auth server would), so the sweep and the
 * account foreign key behave as in production.
 */
export class FakeMinter implements SessionMinter {
  readonly minted: string[] = [];
  /** Access tokens handed to revoke(). */
  readonly revoked: string[] = [];
  /** Account ids handed to createUser() and deleteUser(). */
  readonly created: string[] = [];
  readonly deleted: string[] = [];
  failWith: DomainError | undefined;
  revokeFails = false;
  /** Runs after a session was made, before mint returns: lets a test break the step that follows. */
  afterMint: ((accountId: string, sessionId: string) => Promise<void>) | undefined;
  lastAccessToken: string | undefined;
  private barrier: { n: number; arrived: number; open: Promise<void>; release: () => void } | undefined;

  /**
   * From now on every createUser waits until `n` calls have arrived (counting from this call). After 5 s without them
   * it rejects, so a missed second call fails the test instead of hanging it. 0 removes the barrier.
   */
  createUserBarrier(n: number): void {
    if (n <= 0) {
      this.barrier = undefined;
      return;
    }
    let release!: () => void;
    const open = new Promise<void>((resolve) => (release = resolve));
    this.barrier = { n, arrived: 0, open, release };
  }

  async createUser(accountId: string): Promise<void> {
    this.created.push(accountId);
    await owner`insert into auth.users (id, email) values (${accountId}::uuid, ${accountEmail(accountId)})`;
    const b = this.barrier;
    if (b === undefined) return;
    b.arrived += 1;
    if (b.arrived >= b.n) b.release();
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`createUserBarrier: fewer than ${b.n} createUser calls within 5 s`)), 5000);
    });
    try {
      await Promise.race([b.open, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  async deleteUser(accountId: string): Promise<void> {
    this.deleted.push(accountId);
    await owner`delete from auth.users where id = ${accountId}::uuid`;
  }

  async mint(accountId: string): Promise<MintedSession> {
    if (this.failWith !== undefined) throw this.failWith;
    this.minted.push(accountId);
    const sessionId = await seedAuthSession(accountId);
    const access = await signToken({ sub: accountId, session_id: sessionId });
    this.lastAccessToken = access;
    await this.afterMint?.(accountId, sessionId);
    return {
      access_token: access,
      refresh_token: `refresh-${randomUUID()}`,
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      session_id: sessionId,
    };
  }

  async revoke(accessToken: string): Promise<void> {
    this.revoked.push(accessToken);
    if (this.revokeFails) throw new Error('auth server down');
  }
}
