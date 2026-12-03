// Shared by launch.mjs and install.mjs: where the pinned Kotlin language server lives and how to start it.
import fs from 'node:fs';
import path from 'node:path';

export const KOTLIN_LSP_VERSION = '271.3588.0';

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
