// The repo's .gitattributes lets `git diff --check` pass a CR before the newline in the *.md and *.json files it
// keeps byte for byte in CRLF (docs/history and the CRLF docs), so no agent converts one to LF to get past it, and a
// real trailing space or tab is still reported (#287, sim 0022).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { HOOKS, cleanup, git, makeRepo, write } from './_helpers.mjs';

after(cleanup);

const ATTRIBUTES = fs.readFileSync(path.resolve(HOOKS, '..', '..', '.gitattributes'));

/** A temp repo with the real .gitattributes and `files` staged; returns `git diff --cached --check`'s exit and output. */
function check(files) {
  const repo = makeRepo();
  write(repo, '.gitattributes', ATTRIBUTES);
  git(repo, 'add', '.gitattributes');
  git(repo, 'commit', '-q', '-m', 'attributes');
  for (const [rel, content] of Object.entries(files)) write(repo, rel, content);
  git(repo, 'add', '--', ...Object.keys(files));
  const r = spawnSync('git', ['diff', '--cached', '--check'], { cwd: repo, encoding: 'utf8', windowsHide: true });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

describe('.gitattributes: CRLF line endings are not trailing whitespace', () => {
  for (const rel of ['docs/COSTS.md', 'docs/history/x.json']) {
    it(`passes a clean CRLF ${path.extname(rel)} file`, () => {
      const r = check({ [rel]: 'a\r\n\r\nb\r\n' });
      assert.equal(r.status, 0, r.out);
    });

    it(`still reports a space or tab before the CR in a ${path.extname(rel)} file, and only those lines`, () => {
      const r = check({ [rel]: 'a\r\nb \r\nc\t\r\n' });
      assert.equal(r.status, 2, r.out);
      assert.match(r.out, new RegExp(`${rel.replace('.', '\\.')}:2: trailing whitespace`));
      assert.match(r.out, new RegExp(`${rel.replace('.', '\\.')}:3: trailing whitespace`));
      assert.doesNotMatch(r.out, new RegExp(`${rel.replace('.', '\\.')}:1:`));
    });
  }
});
