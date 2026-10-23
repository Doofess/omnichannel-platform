import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { SCRIPTS, cleanup, git, makeRepo, manifestFor, sha, write } from './_helpers.mjs';

after(cleanup);

const SCRIPT = path.join(SCRIPTS, 'update-manifest.mjs');
const crlf = (s) => s.replaceAll('\n', '\r\n');

function fixture() {
  const repo = makeRepo({
    'docs/a.md': crlf('# a\n'),
    'docs/z.md': '# z\n',
    'package.json': '{"name":"x"}\n',
    'apps/x.ts': 'export {};\n',
  });
  write(repo, 'FILE_MANIFEST.json', manifestFor(repo, ['docs/z.md', 'docs/a.md', 'package.json'], { originalHandoffManifest: 'keep-me' }));
  git(repo, 'add', 'FILE_MANIFEST.json');
  git(repo, 'commit', '-q', '-m', 'manifest');
  return repo;
}

const update = (cwd, ...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: 'utf8', windowsHide: true });

describe('update-manifest', () => {
  it('updates listed staged paths from index blobs and appends new docs paths', () => {
    const repo = fixture();
    write(repo, 'docs/a.md', crlf('# a changed\nmore\n'));
    write(repo, 'docs/new.md', '# new\n');
    write(repo, 'apps/y.ts', 'export const y = 1;\n');
    write(repo, 'package.json', '{"name":"changed"}\n');
    git(repo, 'add', 'docs/a.md', 'docs/new.md', 'apps/y.ts');
    // package.json is changed but NOT staged: must stay untouched.
    const before = JSON.parse(fs.readFileSync(path.join(repo, 'FILE_MANIFEST.json'), 'utf8'));

    const r = update(repo);
    assert.equal(r.status, 0, r.stderr);

    const raw = fs.readFileSync(path.join(repo, 'FILE_MANIFEST.json'));
    const m = JSON.parse(raw.toString('utf8'));
    assert.equal(m.originalHandoffManifest, 'keep-me');
    assert.deepEqual(m.files.map((f) => f.path), ['docs/z.md', 'docs/a.md', 'package.json', 'docs/new.md']);

    const blob = (p) => Buffer.from(git(repo, 'show', `:${p}`), 'utf8');
    const a = m.files[1];
    const aBytes = Buffer.from(crlf('# a changed\nmore\n'));
    assert.equal(a.bytes, aBytes.length);
    assert.equal(a.sha256, sha(aBytes), 'CRLF bytes must be hashed as stored');
    assert.deepEqual(m.files[2], before.files[2], 'unstaged package.json entry unchanged');
    assert.deepEqual(m.files[0], before.files[0]);
    assert.deepEqual(m.files[3], { path: 'docs/new.md', bytes: 6, sha256: sha(blob('docs/new.md')) });
    assert.ok(!m.files.some((f) => f.path === 'apps/y.ts'), 'code files are not appended');

    // format: indent 2, LF only, one trailing newline, key order bytes then sha256
    assert.equal(raw.toString('utf8'), JSON.stringify(m, null, 2) + '\n');
    assert.ok(!raw.includes(13), 'no CR in the manifest');
    assert.deepEqual(Object.keys(m.files[3]), ['path', 'bytes', 'sha256']);
  });

  it('is idempotent', () => {
    const repo = fixture();
    write(repo, 'docs/a.md', '# once\n');
    git(repo, 'add', 'docs/a.md');
    update(repo);
    const first = fs.readFileSync(path.join(repo, 'FILE_MANIFEST.json'));
    update(repo);
    assert.ok(first.equals(fs.readFileSync(path.join(repo, 'FILE_MANIFEST.json'))));
  });

  it('never lists FILE_MANIFEST.json itself', () => {
    const repo = fixture();
    write(repo, 'docs/a.md', '# x\n');
    git(repo, 'add', 'docs/a.md');
    update(repo);
    git(repo, 'add', 'FILE_MANIFEST.json');
    update(repo);
    const m = JSON.parse(fs.readFileSync(path.join(repo, 'FILE_MANIFEST.json'), 'utf8'));
    assert.ok(!m.files.some((f) => f.path === 'FILE_MANIFEST.json'));
  });

  it('reports when nothing is staged', () => {
    const repo = fixture();
    const r = update(repo);
    assert.equal(r.status, 0);
    assert.match(r.stdout, /nothing/i);
  });
});
