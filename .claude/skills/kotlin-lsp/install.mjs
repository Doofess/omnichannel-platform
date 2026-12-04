// pnpm setup:kotlin-lsp: installs the pinned JetBrains Kotlin language server into %LOCALAPPDATA%\omni\kotlin-lsp\<version>.
// installServer (kotlin-lsp.mjs) downloads, checks and extracts it; an existing install is kept.
import fs from 'node:fs';
import { KOTLIN_LSP_VERSION, installDir, installServer, kotlinLspUrls, pinnedSha256, serverCommand } from './kotlin-lsp.mjs';

const version = KOTLIN_LSP_VERSION;

function fail(msg) {
  process.stderr.write(`${msg}\n`);
  process.exit(1);
}

if (!process.env.LOCALAPPDATA) fail('LOCALAPPDATA is not set; cannot choose an install folder');

const arch = process.env.PROCESSOR_ARCHITECTURE || process.arch;
const urls = kotlinLspUrls(version, arch);
if (!urls) fail(`Kotlin LSP has no Windows build for processor architecture '${process.env.PROCESSOR_ARCHITECTURE}'`);

const target = installDir();
const exe = serverCommand(target).command;

if (fs.existsSync(exe)) {
  console.log(`kotlin-lsp ${version} is already installed at ${target}`);
  process.exit(0);
}

try {
  await installServer({ urls, pinned: pinnedSha256(arch), target, version });
  console.log(`kotlin-lsp ${version} installed at ${target}`);
} catch (e) {
  fail(String(e.message || e));
}
