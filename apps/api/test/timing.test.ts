import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { assignTrainer, seedBranch, seedMember, seedStaffActor, type Actor, type Branch } from '../../../tests/integration/db/support/fixtures.js';
import { createDb } from '../src/db/client.js';
import { countStatement, serverTimingHeader } from '../src/obs/timing.js';
import { addProfile } from './support/booking.js';
import { API_DATABASE_URL, testApp, testEnv, tokenFor } from './support/harness.js';

// L28 Task 1a: opt-in request timing (API_TIMING=1). Synthetic data only; the output never holds names, tokens or the query string.

const timed = testApp({ env: { ...testEnv, API_TIMING: '1' }, db: createDb(API_DATABASE_URL, { max: 4, onQuery: countStatement }) });
const plain = testApp();
let b: Branch;
let trainer: Actor;

beforeAll(async () => {
  b = await seedBranch();
  trainer = await seedStaffActor(b, 'trainer');
  // A trainee, so the list reaches its credit phase (an empty list returns before it).
  await addProfile(b, trainer.staffId!, 'trainer');
  await assignTrainer(b, (await seedMember(b)).memberId, trainer.staffId!);
}, 120_000);
afterAll(async () => {
  await timed.db.$client.end({ timeout: 1 });
  await plain.db.$client.end({ timeout: 1 });
});

async function getMembers(app: typeof timed.app, query = ''): Promise<Response> {
  return app.request(`/api/v1/branches/${b.branchId}/members${query}`, {
    headers: { authorization: `Bearer ${await tokenFor(trainer)}`, 'x-acting-role': 'trainer' },
  });
}

function phasesOf(header: string): string[] {
  return header.split(', ').map((p) => p.split(';')[0] ?? '');
}

describe('timing', () => {
  it('serverTimingHeader formats phases, statements and total', () => {
    expect(
      serverTimingHeader(
        [
          { name: 'verify', ms: 0.4 },
          { name: 'session', ms: 6.1 },
        ],
        27,
        45.1,
      ),
    ).toBe('verify;dur=0.4, session;dur=6.1, stmts;desc="27", total;dur=45.1');
  });

  it('no Server-Timing header without API_TIMING', async () => {
    const res = await getMembers(plain.app);
    expect(res.status).toBe(200);
    expect(res.headers.get('server-timing')).toBeNull();
  });

  it('GET members as a trainer with timing on returns verify, pre, main, credit phases and a statement count above 0', async () => {
    const res = await getMembers(timed.app);
    expect(res.status).toBe(200);
    const header = res.headers.get('server-timing') ?? '';
    const names = phasesOf(header);
    for (const n of ['verify', 'pre', 'main', 'credit', 'total']) expect(names).toContain(n);
    const stmts = /stmts;desc="(\d+)/.exec(header);
    expect(Number(stmts?.[1])).toBeGreaterThan(0);
  });

  it('the log line holds no query string', async () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      const res = await getMembers(timed.app, '?search=' + encodeURIComponent('דנה'));
      expect(res.status).toBe(200);
      const out = spy.mock.calls.map((c) => c.join(' ')).join('\n');
      expect(out).toContain('"t":"timing"');
      expect(out).not.toContain('דנה');
      expect(out).not.toContain('search');
    } finally {
      spy.mockRestore();
    }
  });

  // The header is a side channel: on a public route its statement count could tell a registered phone from an
  // unknown one (D181). Only a request that passed authentication gets it; the log line stays on the server.
  it('a public sign-in request gets no Server-Timing header with timing on', async () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      const res = await timed.app.request('/api/v1/auth/sign-in/codes', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() },
        body: JSON.stringify({ phone_e164: '+972500000999', install_id: crypto.randomUUID(), locale: 'he', client: 'android' }),
      });
      expect(res.headers.get('server-timing')).toBeNull();
      expect(spy.mock.calls.map((c) => c.join(' ')).join('\n')).toContain('"t":"timing"');
    } finally {
      spy.mockRestore();
    }
  });

  it('a branch request without a session gets no Server-Timing header with timing on', async () => {
    const res = await timed.app.request(`/api/v1/branches/${b.branchId}/members`, { headers: { 'x-acting-role': 'trainer' } });
    expect(res.status).toBe(401);
    expect(res.headers.get('server-timing')).toBeNull();
  });

  it('two concurrent timed requests each report only their own phases', async () => {
    const token = await tokenFor(trainer);
    const [me, list] = await Promise.all([
      timed.app.request('/api/v1/me', { headers: { authorization: `Bearer ${token}` } }),
      getMembers(timed.app),
    ]);
    expect(me.status).toBe(200);
    expect(list.status).toBe(200);
    const meNames = phasesOf(me.headers.get('server-timing') ?? '');
    expect(meNames).not.toContain('viewer');
    expect(meNames).not.toContain('main');
    expect(phasesOf(list.headers.get('server-timing') ?? '')).toContain('main');
  });
});
