// Shared by launch.mjs and install.mjs: where the pinned Kotlin language server lives and how to start it.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const KOTLIN_LSP_VERSION = '271.2085.0';

/** Download URLs for a Windows build, or null when JetBrains ships none for this architecture. */
export function kotlinLspUrls(version, arch) {
  const a = String(arch).toUpperCase();
  const suffix = a === 'AMD64' || a === 'X64' ? '' : a === 'ARM64' ? '-aarch64' : null;
  if (suffix === null) return null;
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
    child.stderr.resume();
  });
  child.stderr.on('data', (chunk) => {
    // The text may arrive split across chunks, so the end of the previous one is kept.
    const text = tail + chunk.toString('latin1');
    if (EXPIRED_TEXT.test(text)) expired = true;
    tail = text.slice(-64); // longer than the phrase, so a split one is still seen whole
    if (!stderrOpen || process.stderr.destroyed) return;
    // Backpressure: hold the server's stderr until the parent has taken what is queued.
    if (!process.stderr.write(chunk)) {
      child.stderr.pause();
      process.stderr.once('drain', () => child.stderr.resume());
    }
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
    if (expired) {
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
