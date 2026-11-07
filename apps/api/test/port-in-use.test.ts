import { createServer, type Server } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { portInUse } from '../src/port-in-use.js';

const open: Server[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((s) => new Promise((done) => s.close(done))));
});

/** Listens on one loopback address only; null when that address is unavailable here (no IPv6). */
function listen(host: string, port = 0): Promise<number | null> {
  return new Promise((resolve) => {
    const s = createServer();
    s.once('error', () => resolve(null));
    s.listen({ host, port, ipv6Only: host === '::1' }, () => {
      open.push(s);
      const a = s.address();
      resolve(typeof a === 'object' && a !== null ? a.port : null);
    });
  });
}

async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((done) => s.listen({ host: '127.0.0.1', port: 0 }, done));
  const a = s.address();
  await new Promise((done) => s.close(done));
  if (typeof a !== 'object' || a === null) throw new Error('no port');
  return a.port;
}

// The local API listens on every address. On Windows that succeeds while another program (a `wrangler dev`) holds
// 127.0.0.1 on the same port, and the clients reaching 127.0.0.1 (the emulator, `adb reverse`) get that program.
describe('portInUse', () => {
  it('is false when nothing listens', async () => {
    expect(await portInUse(await freePort())).toBe(false);
  });

  it('is true when another program holds 127.0.0.1 only', async () => {
    const port = await listen('127.0.0.1');
    expect(await portInUse(port!)).toBe(true);
  });

  it('is true when another program holds ::1 only', async (ctx) => {
    const port = await listen('::1');
    if (port === null) ctx.skip();
    expect(await portInUse(port!)).toBe(true);
  });
});
