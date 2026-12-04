// Config test: every `pnpm@<version>` in a tracked text file names the version in package.json's `packageManager`, so a
// pnpm bump can't miss a copy (#305; story 44 of #291). It reads the real files through `git grep` (the working tree's
// tracked files, binary files skipped). A regex-escaped copy (`pnpm@12\.4\.1` in a test) counts as a copy too.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { HOOKS } from './_helpers.mjs';

const ROOT = path.resolve(HOOKS, '..', '..');

// Records of the past keep the version they ran with: docs.md leaves `docs/history/` and the frozen status docs as they
// are, and the dated plans, specs and research notes record what was run on their day. A bump doesn't rewrite them.
const RECORDS = [
  ':(exclude)docs/history/',
  ':(exclude)docs/STATUS.md',
  ':(exclude)docs/WORKLOG.md',
  ':(exclude)docs/COLLABORATION.md',
  ':(exclude)docs/superpowers/',
  ':(exclude)docs/research/',
];

// A version: digits and dots (a dot may be regex-escaped), with an optional semver pre-release and build. A `pnpm@` not
// followed by a digit (`pnpm@<v>`, `pnpm@...`, a regex like `/^pnpm@/`) names no version and is not a copy.
const COPY = /pnpm@(\d+(?:\\?\.\d+)*(?:-[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)?(?:\+[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)?)/g;
// The build part (`+sha512.…` in a packageManager pin) doesn't change which pnpm runs.
const release = (v) => v.replace(/\\/g, '').split('+')[0];

function pinned() {
  const pm = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).packageManager;
  assert.match(pm ?? '', /^pnpm@\d/, `package.json's packageManager is not a pnpm version: ${pm}`);
  return release(pm.slice('pnpm@'.length));
}

/** Every pnpm@<version> in the tracked text files, as { file, line, version }. */
function copies() {
  const r = spawnSync('git', ['grep', '-I', '-n', '-z', '-e', 'pnpm@', '--', '.', ...RECORDS], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  assert.ifError(r.error);
  // git grep exits 1 when nothing matches, which would mean this test checks nothing.
  assert.equal(r.status, 0, `git grep failed (${r.status}): ${r.stderr}`);
  const found = [];
  for (const row of r.stdout.split('\n')) {
    if (!row) continue;
    const [file, line, ...rest] = row.split('\0');
    for (const m of rest.join('\0').matchAll(COPY)) found.push({ file, line: Number(line), version: release(m[1]) });
  }
  return found;
}

describe('the pnpm pin', () => {
  it('every tracked pnpm@<version> outside the records names package.json\'s packageManager', () => {
    const want = pinned();
    const found = copies();
    // package.json alone would make this pass with no copy checked; the instruction files hold copies today.
    assert.ok(found.some((c) => c.file === 'CLAUDE.md'), 'no pnpm@<version> found in CLAUDE.md: is git grep reading the tree?');
    const drifted = found.filter((c) => c.version !== want).map((c) => `${c.file}:${c.line}: pnpm@${c.version}`);
    assert.deepEqual(drifted, [], `these copies don't name pnpm@${want} (package.json's packageManager)`);
  });
});
