import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import { cleanup, git, hook, makeRepo, tmpDir } from './_helpers.mjs';

after(cleanup);

const lib = await import(pathToFileURL(hook('lib.mjs')).href);
const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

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
