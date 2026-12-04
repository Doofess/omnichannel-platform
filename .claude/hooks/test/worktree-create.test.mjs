import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { cleanup, git, hook, isWin, makeRepo, run, tmpDir, write } from './_helpers.mjs';

after(cleanup);

const SCRIPT = hook('worktree-create.mjs');

// The hook prints git's long path; a caller may hold the 8.3 short one (#288), so both are compared as the OS resolves them.
const real = (p) => fs.realpathSync.native(p);

// The installer. By default a fake `npx` goes first on the hook's PATH: it checks the frozen lockfile and lays out
// node_modules as pnpm does, in milliseconds, and logs each call, so the suite runs no real pnpm install (#307: on a
// loaded machine the real ones made this file three to four times slower). Opt-in: HOOKTEST_REAL_INSTALL=1 puts no
// fake on PATH, so every test runs the real `npx -y pnpm@... install` the hook runs in a real worktree, as before #307:
//   HOOKTEST_REAL_INSTALL=1 node --test .claude/hooks/test/worktree-create.test.mjs
// Run it after a change to the hook's install steps or a pnpm bump.
const REAL_INSTALL = process.env.HOOKTEST_REAL_INSTALL === '1';

// The fake: `npx -y pnpm@<v> install --frozen-lockfile` in the worktree. Like pnpm's frozen install, it refuses a
// dependency the lockfile doesn't list; it copies each `file:` dependency to node_modules/.pnpm/<name>@<version>/
// node_modules/<name>, as pnpm does (without electron's binary), and writes node_modules/.modules.yaml.
const FAKE_NPX = `import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const args = process.argv.slice(2);
fs.appendFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'calls.jsonl'), JSON.stringify({ args, cwd: process.cwd() }) + '\\n');
if (!/^pnpm@/.test(args[1] ?? '') || args[2] !== 'install') process.exit(0);
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const lock = fs.existsSync('pnpm-lock.yaml') ? fs.readFileSync('pnpm-lock.yaml', 'utf8') : '';
for (const [name, spec] of Object.entries(pkg.dependencies ?? {})) {
  if (!lock.split(/\\r?\\n/).includes('  ' + name + ': ' + spec)) {
    process.stderr.write('ERR_PNPM_OUTDATED_LOCKFILE ' + name + '\\n');
    process.exit(1);
  }
  if (!spec.startsWith('file:')) continue;
  const from = path.resolve(spec.slice(5));
  const version = JSON.parse(fs.readFileSync(path.join(from, 'package.json'), 'utf8')).version;
  fs.cpSync(from, path.join('node_modules', '.pnpm', name + '@' + version, 'node_modules', name), { recursive: true });
}
fs.mkdirSync('node_modules', { recursive: true });
fs.writeFileSync(path.join('node_modules', '.modules.yaml'), 'fake: true\\n');
`;

let fakeBin;
/** The folder holding the fake `npx` (npx.cmd on Windows, where cmd finds it by PATHEXT), made once. */
function fakeNpxDir() {
  if (fakeBin) return fakeBin;
  fakeBin = tmpDir('wc-npx-');
  fs.writeFileSync(path.join(fakeBin, 'fake-npx.mjs'), FAKE_NPX);
  if (isWin) fs.writeFileSync(path.join(fakeBin, 'npx.cmd'), `@"${process.execPath}" "%~dp0fake-npx.mjs" %*\r\n`);
  else fs.writeFileSync(path.join(fakeBin, 'npx'), `#!/bin/sh\nexec "${process.execPath}" "$(dirname "$0")/fake-npx.mjs" "$@"\n`, { mode: 0o755 });
  return fakeBin;
}

/** The installer calls the fake logged with `cwd` as their folder. */
const installCalls = (cwd) =>
  fs.existsSync(path.join(fakeNpxDir(), 'calls.jsonl'))
    ? fs
        .readFileSync(path.join(fakeNpxDir(), 'calls.jsonl'), 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l))
        .filter((c) => real(c.cwd) === real(cwd))
    : [];

/** PATH with the fake `npx` first, under the key this OS's environment uses for it. */
function fakeInstallerPath() {
  const key = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') ?? 'PATH';
  return { [key]: [fakeNpxDir(), process.env[key] ?? ''].join(path.delimiter) };
}

// A project with no dependencies, so even the opt-in real install takes only a few seconds.
const PACKAGE_JSON = '{"name":"t","private":true,"packageManager":"pnpm@12.4.1"}\n';
const GITIGNORE = 'node_modules/\n.claude/worktrees/\n.claude/settings.local.json\n';

// A stand-in for the electron package: like the real one, it is installed without its binary, and its install.js writes path.txt.
const FAKE_ELECTRON = {
  'fake-electron/package.json': '{"name":"electron","version":"1.0.0"}\n',
  'fake-electron/install.js': "require('fs').writeFileSync(require('path').join(__dirname, 'path.txt'), 'electron.exe');\n",
};
const ELECTRON_PACKAGE_JSON =
  '{"name":"t","private":true,"packageManager":"pnpm@12.4.1","dependencies":{"electron":"file:./fake-electron"}}\n';

const lockfiles = new Map();
/**
 * The lockfile for `files` (package.json and any local packages). The fake installer's lists each dependency as
 * `  <name>: <spec>`; the opt-in real one is made once by a real install, so it matches the pnpm the hook runs.
 */
function lockfileFor(files) {
  const id = JSON.stringify(files);
  if (!REAL_INSTALL) {
    const deps = Object.entries(JSON.parse(files['package.json']).dependencies ?? {});
    return `# fake lockfile (worktree-create.test.mjs)\ndependencies:\n${deps.map(([n, s]) => `  ${n}: ${s}\n`).join('')}`;
  }
  if (!lockfiles.has(id)) {
    const dir = tmpDir('wc-lock-');
    for (const [rel, c] of Object.entries(files)) write(dir, rel, c);
    const r = spawnSync('npx -y pnpm@12.4.1 install --silent', { cwd: dir, shell: true, encoding: 'utf8', windowsHide: true });
    if (r.status !== 0) throw new Error(`pnpm install failed: ${r.stderr}`);
    lockfiles.set(id, fs.readFileSync(path.join(dir, 'pnpm-lock.yaml'), 'utf8'));
  }
  return lockfiles.get(id);
}

/** A repo whose checked-out branch `work` is one commit ahead of `main`, as the lead's integration branch is. */
function leadRepo(files = {}, { lockedWith = { 'package.json': PACKAGE_JSON } } = {}) {
  const project = { 'package.json': PACKAGE_JSON, 'pnpm-lock.yaml': lockfileFor(lockedWith), '.gitignore': GITIGNORE };
  const dir = makeRepo({ ...project, ...lockedWith, ...files });
  git(dir, 'switch', '-q', '-c', 'work');
  write(dir, 'work.txt', 'work\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'work');
  return dir;
}

// A stand-in OS temp folder, so the writers' scratch folders the hook makes stay out of the real one.
let temp;
/** Run the hook as Claude Code does: the payload on stdin, the session's checkout as cwd. */
function create(cwd, name, osTemp = (temp ??= tmpDir('wc-temp-'))) {
  const env = { TEMP: osTemp, TMP: osTemp, TMPDIR: osTemp, ...(REAL_INSTALL ? {} : fakeInstallerPath()) };
  const r = run(SCRIPT, { session_id: 's', cwd, hook_event_name: 'WorktreeCreate', name }, { cwd, env });
  const lines = r.stdout.split(/\r?\n/).filter((l) => l.trim());
  return { ...r, path: lines.at(-1) ?? '' };
}

describe('worktree-create', () => {
  it("makes the worktree from the caller's HEAD on its own branch and prints its path last", () => {
    const repo = leadRepo();
    const r = create(repo, 'agent-a1');
    assert.equal(r.status, 0, r.stderr);
    assert.equal(real(r.path), real(path.join(repo, '.claude', 'worktrees', 'agent-a1')));
    assert.equal(git(r.path, 'rev-parse', 'HEAD'), git(repo, 'rev-parse', 'HEAD'));
    assert.equal(git(r.path, 'branch', '--show-current').trim(), 'worktree-agent-a1');
  });

  it("makes the writer's scratch folder, <OS temp>/omni-scratch/<worktree folder name>, the only temp place its recursive deletes reach (#282)", () => {
    const repo = leadRepo();
    const r = create(repo, 'agent-c1');
    assert.equal(r.status, 0, r.stderr);
    assert.ok(fs.statSync(path.join(temp, 'omni-scratch', 'agent-c1')).isDirectory(), 'the scratch folder was not made');
    const again = create(repo, 'agent-c1');
    assert.equal(again.status, 0, again.stderr);
  });

  it('fails the creation, printing no path, with a line naming the scratch folder when it cannot be made', () => {
    const repo = leadRepo();
    const blocked = tmpDir('wc-temp-blocked-');
    write(blocked, 'omni-scratch', 'a file where the folder goes\n');
    const r = create(repo, 'agent-c2', blocked);
    assert.equal(r.status, 1);
    assert.equal(r.stdout.trim(), '');
    assert.match(r.stderr, /^\[worktree-create\] .*omni-scratch[\\/]agent-c2.*: E[A-Z]+/m);
  });

  it('installs the dependencies before it returns', () => {
    const repo = leadRepo();
    const r = create(repo, 'agent-a2');
    assert.equal(r.status, 0, r.stderr);
    assert.ok(fs.existsSync(path.join(r.path, 'node_modules', '.modules.yaml')), 'node_modules was not installed');
    if (!REAL_INSTALL)
      assert.deepEqual(installCalls(r.path).map((c) => c.args), [['-y', 'pnpm@12.4.1', 'install', '--frozen-lockfile']]);
  });

  it("runs electron's install.js when the install left it without its binary (CLAUDE.md's \"Electron uninstall\" step)", () => {
    const repo = leadRepo({}, { lockedWith: { 'package.json': ELECTRON_PACKAGE_JSON, ...FAKE_ELECTRON } });
    const r = create(repo, 'agent-a7');
    assert.equal(r.status, 0, r.stderr);
    const store = path.join(r.path, 'node_modules', '.pnpm');
    const pkg = fs.readdirSync(store).find((d) => d.startsWith('electron@'));
    assert.ok(pkg, 'the stand-in electron was not installed');
    assert.ok(fs.existsSync(path.join(store, pkg, 'node_modules', 'electron', 'path.txt')), "electron's install.js did not run");
  });

  it('fails the creation, printing no path, when the install fails', () => {
    // A dependency the lockfile lacks: the frozen install CI also runs refuses it.
    const repo = leadRepo({ 'package.json': '{"name":"t","private":true,"packageManager":"pnpm@12.4.1","dependencies":{"left-pad":"1.3.0"}}\n' });
    const r = create(repo, 'agent-a3');
    assert.notEqual(r.status, 0);
    assert.equal(r.stdout.trim(), '');
    assert.match(r.stderr, /pnpm install failed/);
  });

  it(".worktreeinclude's gitignored files are copied in, and a tracked one keeps its committed text", () => {
    const repo = leadRepo({ '.worktreeinclude': '# local files\n.claude/settings.local.json\nnotes.txt\n', 'notes.txt': 'committed\n' });
    write(repo, '.claude/settings.local.json', '{"local":true}\n');
    write(repo, 'notes.txt', 'edited, not committed\n');
    const r = create(repo, 'agent-a4');
    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.readFileSync(path.join(r.path, '.claude', 'settings.local.json'), 'utf8'), '{"local":true}\n');
    assert.equal(fs.readFileSync(path.join(r.path, 'notes.txt'), 'utf8'), 'committed\n');
  });

  it("from a lead's linked worktree: under the main checkout, at the lead's HEAD, with the main checkout's local settings", () => {
    const main = leadRepo({ '.worktreeinclude': '.claude/settings.local.json\n' });
    write(main, '.claude/settings.local.json', '{"main":true}\n');
    const lead = path.join(main, '.claude', 'worktrees', 'rollout');
    git(main, 'worktree', 'add', '-q', '-b', 'rollout', lead, 'main');
    write(lead, 'rollout.txt', 'rollout\n');
    git(lead, 'add', '-A');
    git(lead, 'commit', '-q', '-m', 'rollout');
    const r = create(lead, 'agent-a5');
    assert.equal(r.status, 0, r.stderr);
    assert.equal(real(r.path), real(path.join(main, '.claude', 'worktrees', 'agent-a5')));
    assert.equal(git(r.path, 'rev-parse', 'HEAD'), git(lead, 'rev-parse', 'HEAD'));
    assert.equal(fs.readFileSync(path.join(r.path, '.claude', 'settings.local.json'), 'utf8'), '{"main":true}\n');
  });

  it('reopens an existing worktree of that name with its work, as Claude Code does for a known name', () => {
    const repo = leadRepo();
    const first = create(repo, 'agent-a6');
    assert.equal(first.status, 0, first.stderr);
    write(first.path, 'done.txt', 'done\n');
    git(first.path, 'add', 'done.txt');
    git(first.path, 'commit', '-q', '-m', 'done');
    const head = git(first.path, 'rev-parse', 'HEAD');
    const again = create(repo, 'agent-a6');
    assert.equal(again.status, 0, again.stderr);
    assert.equal(again.path, first.path);
    assert.equal(git(again.path, 'rev-parse', 'HEAD'), head);
  });

  it("recreates a removed worktree whose branch has no work of its own at the caller's HEAD (review fix pass #251, A11)", () => {
    const repo = leadRepo();
    const first = create(repo, 'agent-a8');
    assert.equal(first.status, 0, first.stderr);
    git(repo, 'worktree', 'remove', '--force', first.path);
    write(repo, 'later.txt', 'later\n');
    git(repo, 'add', 'later.txt');
    git(repo, 'commit', '-q', '-m', 'later');
    const again = create(repo, 'agent-a8');
    assert.equal(again.status, 0, again.stderr);
    assert.equal(again.path, first.path);
    assert.equal(git(again.path, 'branch', '--show-current').trim(), 'worktree-agent-a8');
    assert.equal(git(again.path, 'rev-parse', 'HEAD'), git(repo, 'rev-parse', 'HEAD'));
  });

  it('recreates a removed worktree whose branch has commits of its own on that branch, keeping them (A11)', () => {
    const repo = leadRepo();
    const first = create(repo, 'agent-a9');
    assert.equal(first.status, 0, first.stderr);
    write(first.path, 'mine.txt', 'mine\n');
    git(first.path, 'add', 'mine.txt');
    git(first.path, 'commit', '-q', '-m', 'mine');
    const mine = git(first.path, 'rev-parse', 'HEAD');
    git(repo, 'worktree', 'remove', '--force', first.path);
    const again = create(repo, 'agent-a9');
    assert.equal(again.status, 0, again.stderr);
    assert.equal(git(again.path, 'branch', '--show-current').trim(), 'worktree-agent-a9');
    assert.equal(git(again.path, 'rev-parse', 'HEAD'), mine);
  });

  it('recreates a worktree whose folder was deleted by hand (prunable), at the caller\'s HEAD and installed (PR #240 review, 2)', () => {
    const repo = leadRepo();
    const first = create(repo, 'agent-b1');
    assert.equal(first.status, 0, first.stderr);
    fs.rmSync(first.path, { recursive: true, force: true });
    assert.match(git(repo, 'worktree', 'list', '--porcelain'), /^prunable /m);
    const again = create(repo, 'agent-b1');
    assert.equal(again.status, 0, again.stderr);
    assert.equal(again.path, first.path);
    assert.ok(fs.existsSync(path.join(again.path, '.git')), 'the folder is not a checkout');
    assert.equal(git(again.path, 'branch', '--show-current').trim(), 'worktree-agent-b1');
    assert.equal(git(again.path, 'rev-parse', 'HEAD'), git(repo, 'rev-parse', 'HEAD'));
    assert.ok(fs.existsSync(path.join(again.path, 'node_modules', '.modules.yaml')), 'node_modules was not installed');
  });

  it('recreates a deleted-by-hand worktree whose branch has commits of its own, keeping them (PR #240 review, 2)', () => {
    const repo = leadRepo();
    const first = create(repo, 'agent-b2');
    assert.equal(first.status, 0, first.stderr);
    write(first.path, 'mine.txt', 'mine\n');
    git(first.path, 'add', 'mine.txt');
    git(first.path, 'commit', '-q', '-m', 'mine');
    const mine = git(first.path, 'rev-parse', 'HEAD');
    fs.rmSync(first.path, { recursive: true, force: true });
    const again = create(repo, 'agent-b2');
    assert.equal(again.status, 0, again.stderr);
    assert.ok(fs.existsSync(path.join(again.path, '.git')), 'the folder is not a checkout');
    assert.equal(git(again.path, 'rev-parse', 'HEAD'), mine);
  });

  it('fails the creation, printing no path, when a deleted worktree left a folder that is not a checkout (PR #240 review, 2)', () => {
    const repo = leadRepo();
    const first = create(repo, 'agent-b3');
    assert.equal(first.status, 0, first.stderr);
    fs.rmSync(first.path, { recursive: true, force: true });
    write(first.path, '.claude/settings.local.json', '{}\n');
    const again = create(repo, 'agent-b3');
    assert.notEqual(again.status, 0);
    assert.equal(again.stdout.trim(), '');
    assert.match(again.stderr, /already exists/);
  });

  let refusing;
  for (const name of ['../escape', '..', 'a/../../b', 'C:\\x', '/abs', '']) {
    it(`refuses the name ${JSON.stringify(name)}, making nothing`, () => {
      const repo = (refusing ??= leadRepo());
      const before = git(repo, 'worktree', 'list', '--porcelain');
      const r = create(repo, name);
      assert.notEqual(r.status, 0);
      assert.equal(r.stdout.trim(), '');
      assert.equal(git(repo, 'worktree', 'list', '--porcelain'), before);
    });
  }
});
