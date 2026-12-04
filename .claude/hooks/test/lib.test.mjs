import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import { cleanup, git, hook, makeRepo, shortPathOf, tmpDir } from './_helpers.mjs';

after(cleanup);

const lib = await import(pathToFileURL(hook('lib.mjs')).href);
// Compared through the OS's own real path: git names a folder by its long path, a test may hold its 8.3 short one (#288).
const real = (p) => fs.realpathSync.native(path.resolve(p)).toLowerCase();
const same = (a, b) => real(a) === real(b);

describe('lib.resolveRepo', () => {
  const repoA = makeRepo({ 'a.txt': 'a\n' });
  const repoB = makeRepo({ 'b.txt': 'b\n' });
  const fwd = (p) => p.replaceAll('\\', '/');

  it('uses cwd when the command names no directory', () => {
    assert.ok(same(lib.resolveRepo('git commit -m x', repoA), repoA));
  });
  it('uses the top level when cwd is a subdirectory', () => {
    const d = path.join(repoB, 'sub');
    fs.mkdirSync(d);
    assert.ok(same(lib.resolveRepo('git status', d), repoB));
  });
  it('follows a leading cd, plain and quoted', () => {
    assert.ok(same(lib.resolveRepo(`cd "${fwd(repoB)}" && git commit -m x`, repoA), repoB));
    assert.ok(same(lib.resolveRepo(`cd "${repoB}" && git commit -m x`, repoA), repoB));
    assert.ok(same(lib.resolveRepo(`cd '${repoB}'; git commit -m x`, repoA), repoB));
  });
  it('follows git -C', () => {
    assert.ok(same(lib.resolveRepo(`git -C "${fwd(repoB)}" commit -m x`, repoA), repoB));
    assert.ok(same(lib.resolveRepo(`git -C "${repoB}" commit -m x`, repoA), repoB));
  });
  it('resolves a relative cd against cwd', () => {
    assert.ok(same(lib.resolveRepo(`cd ${path.basename(repoB)} && git status`, path.dirname(repoB)), repoB));
  });
  it('accepts Git Bash /c/... paths on Windows', { skip: process.platform !== 'win32' && 'Windows-only path form' }, () => {
    const posix = '/' + repoB[0].toLowerCase() + fwd(repoB).slice(2);
    assert.ok(same(lib.resolveRepo(`cd "${posix}" && git commit -m x`, repoA), repoB));
  });
  it('returns null outside a repository', () => {
    assert.equal(lib.resolveRepo('ls', tmpDir()), null);
  });
});

describe('lib.analyze: ( and ) are command boundaries', () => {
  const repoA = makeRepo({ 'a.txt': 'a\n' });
  const repoB = makeRepo({ 'b.txt': 'b\n' });
  const gitDirs = (command) => lib.analyze(command, repoA).filter((s) => s.git).map((s) => s.git.dir);

  it('judges git inside a subshell in the folder its cd names', () => {
    const [dir] = gitDirs(`(cd "${repoB}" && git commit -am x)`);
    assert.ok(same(dir, repoB), dir);
  });
  it('restores the folder after the subshell closes', () => {
    const [dir] = gitDirs(`(cd "${repoB}") ; git reset --hard`);
    assert.ok(same(dir, repoA), dir);
  });
  it('reads git called directly inside parentheses', () => {
    const subs = lib.analyze('(git push --force origin x)', repoA).filter((s) => s.git).map((s) => s.git.sub);
    assert.deepEqual(subs, ['push']);
  });
  it('keeps parentheses inside quotes as text', () => {
    const segs = lib.analyze('git commit -m "fix (x) && y"', repoA);
    assert.equal(segs.length, 1);
    assert.deepEqual(segs[0].git.args, ['-m', 'fix (x) && y']);
  });
  it('splits only at a ( where a command starts; elsewhere ( and its ) stay in the word', () => {
    const words = lib.analyze('Get-Content (Join-Path apps .env.local)', repoA).map((s) => s.words);
    assert.deepEqual(words, [['Get-Content', '(Join-Path', 'apps', '.env.local)']]);
    assert.equal(lib.analyze('x=$(git status)', repoA).length, 1);
    const subs = lib.analyze('git status && ( cd docs ; git log )', repoA).filter((s) => s.git).map((s) => s.git.sub);
    assert.deepEqual(subs, ['status', 'log']);
  });
  it('ignores a ) with no ( before it', () => {
    const [dir] = gitDirs(`cd "${repoB}" ) ; git status`);
    assert.ok(same(dir, repoB), dir);
  });
  it("puts the operator after a subshell's ) on the subshell's last command, so a pipe out of it is seen (PR #290 review, item 1)", () => {
    const ops = (command) => lib.analyze(command, repoA).map((s) => [s.words.join(' '), s.op]);
    assert.deepEqual(ops('(cat x.sh) | bash'), [['cat x.sh', '|'], ['bash', null]]);
    assert.deepEqual(ops('(cd docs; cat x.sh) | bash'), [['cd docs', ';'], ['cat x.sh', '|'], ['bash', null]]);
    assert.deepEqual(ops('echo a && ( ) | bash'), [['echo a', '&&'], ['bash', null]]);
  });
  // Spec #279, story 19: a keyword before a cd (`time cd x`) still changes the folder.
  it('follows a cd after `time`', () => {
    const [dir] = gitDirs(`time cd "${repoB}" && git commit -am x`);
    assert.ok(same(dir, repoB), dir);
  });
});

describe('lib.commandName: the one program-name normaliser (#279 fix pass, item 8)', () => {
  for (const [word, name] of [
    ['git', 'git'],
    ['C:\\Program Files\\Git\\cmd\\GIT.EXE', 'git'],
    ['/usr/bin/rm', 'rm'],
    ['node_modules/.bin/rimraf.CMD', 'rimraf'],
    ['C:/tools/build.bat', 'build'],
    ['Remove-Item', 'remove-item'],
    ['pnpm@12.4.1', 'pnpm@12.4.1'],
    [undefined, ''],
  ]) {
    it(`${word} -> ${name}`, () => assert.equal(lib.commandName(word), name));
  }
});

describe('lib.parseCommand: heredocs and &> (#280 re-review, item 7)', () => {
  it("keeps a heredoc's body on an input redirect, out of the words", () => {
    const [seg] = lib.parseCommand("python3 <<'PY'\nprint(1)\nPY");
    assert.deepEqual(seg.words, ['python3']);
    assert.deepEqual(seg.redirects, [{ op: '<', target: 'HEREDOC', body: 'print(1)' }]);
  });
  it('reads &> and &>> as redirects, not a background step', () => {
    const segs = lib.parseCommand('git commit -m x &>/dev/null && git log &>> out.txt');
    assert.deepEqual(segs.map((s) => s.redirects), [[{ op: '>', target: '/dev/null' }], [{ op: '>>', target: 'out.txt' }]]);
    assert.deepEqual(segs.map((s) => s.op), ['&&', null]);
  });
  it("ends on a command holding the heredoc mark's character without its close", () => {
    const code = `import(${JSON.stringify(pathToFileURL(hook('lib.mjs')).href)}).then((l) => l.parseCommand('cat <<\\uE0007 x'))`;
    const r = spawnSync(process.execPath, ['-e', code], { timeout: 10000, windowsHide: true });
    assert.equal(r.status, 0, r.error ? String(r.error) : r.stderr.toString());
  });
});

describe('lib path helpers', () => {
  it('pathKey: one key for every spelling of a folder', () => {
    const repo = makeRepo({ 'a.txt': 'a\n' });
    const spellings = [repo, repo.replaceAll('\\', '/'), path.join(repo, 'sub', '..')];
    if (process.platform === 'win32') spellings.push(repo.toUpperCase());
    const short = shortPathOf(repo);
    if (short) spellings.push(short);
    assert.equal(new Set(spellings.map(lib.pathKey)).size, 1, spellings.join(' | '));
    assert.notEqual(lib.pathKey(repo), lib.pathKey(path.join(repo, 'sub')));
  });

  it('walkUp: the first answer from the start folder upward, else undefined', () => {
    const root = tmpDir();
    const deep = path.join(root, 'a', 'b', 'c');
    fs.mkdirSync(path.join(root, 'a', 'b'), { recursive: true });
    fs.writeFileSync(path.join(root, 'a', 'mark'), '');
    assert.equal(lib.walkUp(deep, (d) => (fs.existsSync(path.join(d, 'mark')) ? d : undefined)), path.join(root, 'a'));
    assert.equal(lib.walkUp(deep, () => undefined), undefined);
  });

  it('mainCheckoutOf: the main checkout from itself, a subfolder and a linked worktree; null outside a repo', () => {
    const main = makeRepo({ 'a.txt': 'a\n' });
    const wt = path.join(tmpDir(), 'wt');
    git(main, 'worktree', 'add', '-q', '-b', 'side', wt);
    fs.mkdirSync(path.join(wt, 'sub'));
    for (const from of [main, wt, path.join(wt, 'sub')]) assert.ok(same(lib.mainCheckoutOf(from), main), from);
    assert.equal(lib.mainCheckoutOf(tmpDir()), null);
  });
});
