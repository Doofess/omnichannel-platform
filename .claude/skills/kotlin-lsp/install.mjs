// pnpm setup:kotlin-lsp: installs the pinned JetBrains Kotlin language server into %LOCALAPPDATA%\omni\kotlin-lsp\<version>.
// Downloads to a scratch folder beside the target, verifies the published SHA-256, extracts with tar, checks the
// archive, then moves it into place, so nothing is left half-installed. An existing install is kept.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { KOTLIN_LSP_VERSION, installDir, kotlinLspUrls, moveIntoPlace, serverCommand, sha256FromText } from './kotlin-lsp.mjs';

const version = KOTLIN_LSP_VERSION;

function fail(msg) {
  process.stderr.write(`${msg}\n`);
  process.exit(1);
}

async function get(url) {
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`GET ${url} failed: HTTP ${res.status}`);
  return res;
}

async function download(url, file) {
  const res = await get(url);
  const total = Number(res.headers.get('content-length')) || 0;
  const hash = createHash('sha256');
  let seen = 0;
  let nextMark = 10;
  const body = Readable.fromWeb(res.body);
  body.on('data', (chunk) => {
    hash.update(chunk);
    seen += chunk.length;
    if (total && (seen / total) * 100 >= nextMark) {
      process.stdout.write(`  downloaded ${nextMark}%\n`);
      nextMark += 10;
    }
  });
  await pipeline(body, fs.createWriteStream(file));
  return hash.digest('hex');
}

function tarCommand() {
  // Windows' own bsdtar reads zip; a GNU tar earlier on PATH (Git Bash) does not.
  const sys = path.join(process.env.SystemRoot || 'C:/Windows', 'System32', 'tar.exe');
  return fs.existsSync(sys) ? sys : 'tar';
}

if (!process.env.LOCALAPPDATA) fail('LOCALAPPDATA is not set; cannot choose an install folder');

const urls = kotlinLspUrls(version, process.env.PROCESSOR_ARCHITECTURE || process.arch);
if (!urls) fail(`Kotlin LSP has no Windows build for processor architecture '${process.env.PROCESSOR_ARCHITECTURE}'`);

const target = installDir();
const exe = serverCommand(target).command;

if (fs.existsSync(exe)) {
  console.log(`kotlin-lsp ${version} is already installed at ${target}`);
  process.exit(0);
}

const parent = path.dirname(target);
fs.mkdirSync(parent, { recursive: true });
const tmp = fs.mkdtempSync(path.join(parent, '.install-'));
let failure = null;
try {
  const zipPath = path.join(tmp, 'kotlin-lsp.zip');
  const want = sha256FromText(await (await get(urls.sha256)).text());
  if (!want) throw new Error(`could not read a SHA-256 from ${urls.sha256}`);
  console.log(`Downloading ${urls.zip}`);
  const got = await download(urls.zip, zipPath);
  if (got !== want) {
    throw new Error(`Kotlin LSP ${version} download failed its SHA-256 check (published: ${want}, downloaded: ${got}); nothing was installed`);
  }
  const stage = path.join(tmp, 'extract');
  fs.mkdirSync(stage);
  const r = spawnSync(tarCommand(), ['-xf', zipPath, '-C', stage], { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`extracting the archive failed: ${r.stderr || r.error?.message}`);
  for (const need of ['product-info.json', path.join('bin', 'intellij-server.exe')]) {
    if (!fs.existsSync(path.join(stage, need))) {
      throw new Error(`Kotlin LSP ${version} archive is incomplete (no ${need}); nothing was installed`);
    }
  }
  moveIntoPlace(stage, target);
  console.log(`kotlin-lsp ${version} installed at ${target}`);
} catch (e) {
  failure = String(e.message || e);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
if (failure) fail(failure);
