import { connect } from 'node:net';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Whether anything answers on the port at 127.0.0.1 or ::1. The local API listens on every address, which on Windows
 * succeeds even while another program (a `wrangler dev`) holds 127.0.0.1 on that port; clients that reach 127.0.0.1
 * (the emulator's 10.0.2.2, `adb reverse`) would then get that program. So the runner checks both addresses first.
 */
export async function portInUse(port: number): Promise<boolean> {
  const answers = (host: string) =>
    new Promise<boolean>((done) => {
      const s = connect({ host, port });
      const end = (open: boolean) => {
        s.destroy();
        done(open);
      };
      s.setTimeout(1500, () => end(false));
      s.once('connect', () => end(true));
      s.once('error', () => end(false));
    });
  const [v4, v6] = await Promise.all([answers('127.0.0.1'), answers('::1')]);
  return v4 || v6;
}

// `tsx apps/api/src/port-in-use.ts <port>`: exit 1 when the port is taken (scripts/android-device.sh checks it before
// its build).
const fold = (p: string): string => (process.platform === 'win32' ? p.toLowerCase() : p);
const entry = process.argv[1];
if (entry !== undefined && fold(resolve(entry)) === fold(fileURLToPath(import.meta.url))) {
  process.exitCode = (await portInUse(Number(process.argv[2]))) ? 1 : 0;
}
