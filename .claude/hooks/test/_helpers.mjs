// Shared test helpers: temp git repos and a hook runner. Node built-ins only.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const HOOKS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SCRIPTS = path.resolve(HOOKS, '..', '..', 'scripts');
export const isWin = process.platform === 'win32';

const made = [];

export function cleanup() {
  for (const d of made.splice(0)) {
    try {
      fs.rmSync(d, { recursive: true, force: true });
    } catch {
      /* best effort */
    }
  }
}

/**
 * A new temp folder, resolved through links and short names; under HOOKTEST_PATH_FORM (set by path-forms.test.mjs,
 * which also points TEMP there) it stays in the spelling the OS temp folder has, so the hooks see that form.
 */
export function tmpDir(prefix = 'hooktest-') {
  const made1 = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const d = process.env.HOOKTEST_PATH_FORM ? made1 : fs.realpathSync.native(made1);
  made.push(d);
  return d;
}

export function git(cwd, ...args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr}`);
  return r.stdout;
}

export function write(repo, rel, content) {
  const p = path.join(repo, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
  return p;
}

export const sha = (buf) => createHash('sha256').update(buf).digest('hex');

/** A temp repo on branch `main` with an initial commit of `files` ({rel: content}). */
export function makeRepo(files = {}, { branch = 'main' } = {}) {
  const dir = tmpDir();
  git(dir, 'init', '-q', '-b', branch);
  git(dir, 'config', 'user.email', 't@example.com');
  git(dir, 'config', 'user.name', 'T');
  git(dir, 'config', 'core.autocrlf', 'false');
  git(dir, 'config', 'commit.gpgsign', 'false');
  write(dir, '.gitattributes', '*.md -text\n*.json -text\n');
  for (const [rel, c] of Object.entries(files)) write(dir, rel, c);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'init');
  return dir;
}

export function manifestFor(repo, rels, extra = {}) {
  const files = rels.map((rel) => {
    const b = fs.readFileSync(path.join(repo, rel));
    return { path: rel, bytes: b.length, sha256: sha(b) };
  });
  return JSON.stringify({ date: '2026-10-23', scope: 'test', files, ...extra }, null, 2) + '\n';
}

/**
 * Run a hook script with the hook JSON on stdin; `args` follow the script, as a frontmatter registration's do, and
 * `stdin` sends raw text instead of the JSON (an empty or cut-off payload).
 */
export function run(script, input, { env = {}, cwd, args = [], stdin } = {}) {
  const r = spawnSync(process.execPath, [script, ...args], {
    input: stdin ?? JSON.stringify(input),
    encoding: 'utf8',
    env: { ...process.env, ...env },
    cwd,
    windowsHide: true,
  });
  let json = null;
  try {
    json = r.stdout.trim() ? JSON.parse(r.stdout) : null;
  } catch {
    /* leave null */
  }
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, json };
}

export const hook = (name) => path.join(HOOKS, name);

export const decisionOf = (r) => r.json?.hookSpecificOutput?.permissionDecision ?? null;
export const reasonOf = (r) => r.json?.hookSpecificOutput?.permissionDecisionReason ?? '';

/** PATH with every directory that contains a gitleaks binary removed. */
export function pathWithoutGitleaks() {
  const key = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') ?? 'PATH';
  const kept = (process.env[key] ?? '')
    .split(path.delimiter)
    .filter((d) => d && !fs.existsSync(path.join(d, 'gitleaks')) && !fs.existsSync(path.join(d, 'gitleaks.exe')));
  return { [key]: kept.join(path.delimiter) };
}

export function gitleaksAvailable() {
  const r = spawnSync('gitleaks', ['version'], { encoding: 'utf8', windowsHide: true });
  if (!r.error && r.status === 0) return true;
  if (isWin && process.env.LOCALAPPDATA) {
    const base = path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Packages');
    try {
      return fs.readdirSync(base).some((d) => d.startsWith('Gitleaks.Gitleaks') && fs.existsSync(path.join(base, d, 'gitleaks.exe')));
    } catch {
      return false;
    }
  }
  return false;
}

/** Fake AWS-style key assembled at runtime so no literal key is in this repo. */
export const fakeAwsKey = () => 'AKIA' + 'QYLPMN5HFIQ' + 'R7XYZ'.padEnd(5, 'A');

/** The Windows 8.3 short form of an existing path, or null where there is none (not Windows, 8.3 names off). */
export function shortPathOf(p) {
  if (!isWin) return null;
  const r = spawnSync('cmd.exe', ['/d', '/s', '/c', `"for %I in ("${p}") do @echo %~sI"`], {
    encoding: 'utf8',
    windowsHide: true,
    windowsVerbatimArguments: true,
  });
  const s = r.status === 0 ? r.stdout.trim() : '';
  return s && s.toLowerCase() !== p.toLowerCase() && s.includes('~') ? s : null;
}
