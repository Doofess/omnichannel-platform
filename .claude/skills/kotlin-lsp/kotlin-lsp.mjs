// Shared by launch.mjs and install.mjs: where the pinned Kotlin language server lives, how to install it and how to
// start it.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export const KOTLIN_LSP_VERSION = '271.3588.0';

// The SHA-256 of each Windows build at KOTLIN_LSP_VERSION, from JetBrains' published <zip>.sha256 files and the zips
// hashed on download (2026-12-04). The installer accepts only these: a swapped archive could be served with a
// matching .sha256 from the same server (#277). A version bump records the new ones (VENDOR.md).
export const KOTLIN_LSP_SHA256 = {
  AMD64: 'ef08ed2c0453e34a99214e6f1185de300c83a11971ad232762cad745f37f46ec',
  ARM64: '854479efc0dca4b79812f44259fce14933346f990cb1187e8edc3ed914590fdd',
};

/** 'AMD64' or 'ARM64' for a processor architecture JetBrains builds for on Windows, else null. */
function windowsArch(arch) {
  const a = String(arch).toUpperCase();
  return a === 'AMD64' || a === 'X64' ? 'AMD64' : a === 'ARM64' ? 'ARM64' : null;
}

/** The pinned SHA-256 of the KOTLIN_LSP_VERSION build for this architecture, or null when there is none. */
export function pinnedSha256(arch) {
  return KOTLIN_LSP_SHA256[windowsArch(arch)] ?? null;
}

/** Download URLs for a Windows build, or null when JetBrains ships none for this architecture. */
export function kotlinLspUrls(version, arch) {
  const a = windowsArch(arch);
  if (a === null) return null;
  const suffix = a === 'ARM64' ? '-aarch64' : '';
  const zip = `https://download.jetbrains.com/language-server/kotlin-server/${version}/kotlin-server-${version}${suffix}.win.zip`;
  return { zip, sha256: `${zip}.sha256` };
}

/** The first 64-hex token at the start of a line, lower case; null when there is none. */
export function sha256FromText(text) {
  const m = /^\s*([0-9a-fA-F]{64})(?![0-9a-fA-F])/m.exec(String(text));
  return m ? m[1].toLowerCase() : null;
}

/** <LOCALAPPDATA>\omni\kotlin-lsp\<version> */
export function installDir(env = process.env, version = KOTLIN_LSP_VERSION) {
  const base = env.LOCALAPPDATA || '';
  return path.join(base, 'omni', 'kotlin-lsp', version);
}

/**
 * Moves a checked, extracted build (`stage`) to `target`. The installer calls this only when `target` has no server
 * binary, so anything already at `target` is an incomplete install (interrupted, quarantined): it is removed first,
 * since Windows can't rename onto an existing folder.
 */
export function moveIntoPlace(stage, target) {
  fs.rmSync(target, { recursive: true, force: true });
  fs.renameSync(stage, target);
}

async function get(url) {
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`GET ${url} failed: HTTP ${res.status}`);
  return res;
}

async function download(url, file, log) {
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
      log(`  downloaded ${nextMark}%`);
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

/**
 * Downloads `urls.zip` into a scratch folder beside `target`, checks its SHA-256 against `pinned` (and the served
 * `.sha256`), extracts it with tar, checks the archive, then moves it into place, so nothing is left half-installed.
 * Throws, with nothing installed, on any failure.
 */
export async function installServer({ urls, pinned, target, version = KOTLIN_LSP_VERSION, log = console.log }) {
  // No pin, no install: the served .sha256 alone can't tell a swapped archive from the reviewed one (#277).
  if (!/^[0-9a-f]{64}$/.test(String(pinned))) throw new Error(`Kotlin LSP ${version} has no pinned SHA-256 for this build; nothing was installed`);
  const parent = path.dirname(target);
  fs.mkdirSync(parent, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(parent, '.install-'));
  try {
    const zipPath = path.join(tmp, 'kotlin-lsp.zip');
    const want = sha256FromText(await (await get(urls.sha256)).text());
    if (!want) throw new Error(`could not read a SHA-256 from ${urls.sha256}`);
    log(`Downloading ${urls.zip}`);
    const got = await download(urls.zip, zipPath, log);
    // The pin decides; a matching served .sha256 is no proof, since the same server could swap both (#277).
    if (got !== pinned) {
      throw new Error(`Kotlin LSP ${version} download does not match its pinned SHA-256 (pinned: ${pinned}, downloaded: ${got}); nothing was installed`);
    }
    // Second check: the server's own .sha256 still has to agree.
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
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** The command line of claude-setup's old kotlin-lsp.cmd shim: `"<dir>\bin\intellij-server.exe" %*`. */
export function serverCommand(dir) {
  return { command: path.join(dir, 'bin', 'intellij-server.exe'), args: [] };
}

/**
 * The file runServer leaves in an install folder whose build reported that it has expired. session-start warns while
 * it is there; a bumped pin installs a new folder, which has none, and a clean run (exit 0) removes it.
 */
export function expiryMarker(dir) {
  return path.join(dir, 'omni-expired.txt');
}

// An expired build prints "This build of kotlin-server has expired." on stderr and exits 7 (271.2085.0, 2026-12-03).
// Only the server's own phrase counts: a working server may log that a token or session has expired, and IntelliJ
// launchers exit 7 for other start-up errors too, so neither alone leaves a marker.
const EXPIRED_TEXT = /build of kotlin-server has expired/i;

/**
 * Runs the server with stdin and stdout inherited, so the LSP stream never passes through this process. Its stderr is
 * copied through unchanged and watched for the expiry text; on expiry, the marker goes into `dir`. Exits with the
 * server's code.
 */
export function runServer(command, args, dir) {
  const child = spawn(command, args, { stdio: ['inherit', 'inherit', 'pipe'], windowsHide: true });
  let expired = false;
  let tail = '';
  let stderrOpen = true;
  // A parent that closes our stderr must not crash the launcher (EPIPE) and take the LSP session down with it; the
  // server's log is then dropped, and its stderr is still read, so the server never blocks on a full pipe.
  process.stderr.on('error', () => {
    stderrOpen = false;
  });
  child.stderr.on('data', (chunk) => {
    // The text may arrive split across chunks, so the end of the previous one is kept.
    const text = tail + chunk.toString('latin1');
    if (EXPIRED_TEXT.test(text)) expired = true;
    tail = text.slice(-64); // longer than the phrase, so a split one is still seen whole
    // No backpressure pause: a paused stream could wedge the server or be cut off before the phrase is read.
    if (stderrOpen && !process.stderr.destroyed) process.stderr.write(chunk);
  });
  child.on('error', (e) => {
    process.stderr.write(`kotlin-lsp failed to start: ${e.message}\n`);
    process.exit(1);
  });
  let code = null;
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    // An expired build fails to start; a server that logged the phrase and still exited 0 works.
    if (expired && code !== 0) {
      try {
        fs.writeFileSync(expiryMarker(dir), `This build reported on ${new Date().toISOString()} that it has expired.\n`);
      } catch {
        // Best effort: an unwritable install folder only loses the SessionStart warning, never the server's exit code.
      }
    } else if (code === 0) {
      // A clean run proves the build works, so an earlier marker (a false alarm) goes; a failed run proves nothing.
      try {
        fs.rmSync(expiryMarker(dir), { force: true });
      } catch {
        // Best effort, as above.
      }
    }
    process.exitCode = code;
    child.stderr.destroy();
  };
  child.on('exit', (exitCode, signal) => {
    code = exitCode ?? (signal ? 1 : 0);
    // 'close' waits for stderr to drain; a grandchild still holding the pipe must not keep the launcher alive.
    setTimeout(finish, 2000).unref();
  });
  child.on('close', finish);
}
