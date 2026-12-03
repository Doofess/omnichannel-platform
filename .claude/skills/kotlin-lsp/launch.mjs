// Starts the repo-pinned Kotlin language server, passing our arguments (--stdio) through. Never waits when it is missing,
// and marks the install expired when the server says so (runServer).
import fs from 'node:fs';
import { installDir, runServer, serverCommand, KOTLIN_LSP_VERSION } from './kotlin-lsp.mjs';

const dir = installDir();
const { command, args } = serverCommand(dir);

if (!process.env.LOCALAPPDATA || !fs.existsSync(command)) {
  process.stderr.write(
    `kotlin-lsp ${KOTLIN_LSP_VERSION} is not installed (expected ${command}). Run: npx -y pnpm@12.4.1 setup:kotlin-lsp\n`,
  );
  process.exit(1);
}

runServer(command, [...args, ...process.argv.slice(2)], dir);
