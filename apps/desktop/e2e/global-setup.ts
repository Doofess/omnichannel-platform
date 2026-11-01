import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

// Build the app in `test` mode (synthetic MAIN_VITE_* defaults, see electron.vite.config.ts) before launching it.
export default function globalSetup(): void {
  const require = createRequire(__filename);
  const bin = join(dirname(require.resolve('electron-vite/package.json')), 'bin', 'electron-vite.js');
  execFileSync(process.execPath, [bin, 'build', '--mode', 'test'], { cwd: join(__dirname, '..'), stdio: 'inherit' });
}
