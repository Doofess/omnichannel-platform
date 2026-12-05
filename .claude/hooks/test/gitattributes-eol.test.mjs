// The repo's .gitattributes pins each doc's line ending, so the Edit and Write tools are the one docs edit route
// (#293): git stores an LF doc as LF whatever the editor wrote, and checks it out as LF under any core.autocrlf;
// docs/history and the docs kept in CRLF are stored byte for byte. Driven through git on a temp repo.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { HOOKS, cleanup, git, makeRepo, tmpDir, write } from './_helpers.mjs';

after(cleanup);

const ROOT = path.resolve(HOOKS, '..', '..');
const ATTRIBUTES = fs.readFileSync(path.join(ROOT, '.gitattributes'));

/** A temp repo with the real .gitattributes and `files` committed. */
function repoWith(files) {
  const repo = makeRepo();
  write(repo, '.gitattributes', ATTRIBUTES);
  for (const [rel, content] of Object.entries(files)) write(repo, rel, content);
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'files');
  return repo;
}

const blob = (repo, rel) => spawnSync('git', ['show', `HEAD:${rel}`], { cwd: repo, windowsHide: true }).stdout.toString('latin1');

describe('.gitattributes pins doc line endings', () => {
  for (const rel of ['CLAUDE.md', 'docs/DATABASE.md', '.claude/agents/x.md', 'FILE_MANIFEST.json', 'apps/x/package.json']) {
    it(`stores ${rel} as LF when the editor wrote CRLF`, () => {
      const repo = repoWith({ [rel]: 'a\r\nb\nc\r\n' });
      assert.equal(blob(repo, rel), 'a\nb\nc\n');
    });
  }

  for (const rel of ['docs/history/x.md', 'docs/history/x.json', 'docs/COSTS.md', '.claude/skills/s/SKILL.md']) {
    it(`stores ${rel} byte for byte`, () => {
      const repo = repoWith({ [rel]: 'a\r\nb\nc\r\n' });
      assert.equal(blob(repo, rel), 'a\r\nb\nc\r\n');
    });
  }

  it('keeps a lone CR inside a line of an LF doc', () => {
    const repo = repoWith({ 'docs/API.md': 'a\rb\nc\n' });
    assert.equal(blob(repo, 'docs/API.md'), 'a\rb\nc\n');
  });

  it('checks out the same bytes in a fresh clone with core.autocrlf on, as on Windows', () => {
    const files = { 'docs/DATABASE.md': 'a\nb\n', 'docs/COSTS.md': 'a\r\nb\r\n', 'docs/history/x.md': 'a\r\nb\n' };
    const src = repoWith(files);
    const dest = path.join(tmpDir(), 'clone');
    git(path.dirname(dest), '-c', 'core.autocrlf=true', 'clone', '-q', '--config', 'core.autocrlf=true', src, dest);
    for (const [rel, content] of Object.entries(files)) {
      assert.equal(fs.readFileSync(path.join(dest, rel), 'latin1'), content, rel);
    }
  });
});

describe('tracked docs have one line ending each', () => {
  it('no tracked file outside docs/history mixes CRLF and LF', () => {
    const r = spawnSync('git', ['ls-files', '--eol'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true });
    assert.equal(r.status, 0, r.stderr);
    const mixed = r.stdout
      .split('\n')
      .filter((line) => /^i\/mixed\b/.test(line))
      .map((line) => line.split('\t').pop())
      .filter((rel) => !rel.startsWith('docs/history/'));
    assert.deepEqual(mixed, []);
  });
});
