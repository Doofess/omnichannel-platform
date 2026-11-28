// Starts the repo-pinned Kotlin language server, passing our arguments (--stdio) through. Never waits when it is missing.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { installDir, serverCommand, KOTLIN_LSP_VERSION } from './kotlin-lsp.mjs';

const dir = installDir();
const { command, args } = serverCommand(dir);

if (!process.env.LOCALAPPDATA || !fs.existsSync(command)) {
  process.stderr.write(
    `kotlin-lsp ${KOTLIN_LSP_VERSION} is not installed (expected ${command}). Run: npx -y pnpm@12.4.1 setup:kotlin-lsp\n`,
  );
  process.exit(1);
}

const child = spawn(command, [...args, ...process.argv.slice(2)], { stdio: 'inherit', windowsHide: true });
child.on('error', (e) => {
  process.stderr.write(`kotlin-lsp failed to start: ${e.message}\n`);
  process.exit(1);
});
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
