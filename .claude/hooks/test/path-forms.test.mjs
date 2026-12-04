// sim 0023 (#288): the path-handling tests run again from a temp folder whose name has a space, by its Windows 8.3
// short path, and by its long path where the normal run's temp folder has no space, so the path spellings that broke
// tools before are tested.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { HOOKS, isWin, shortPathOf } from './_helpers.mjs';

// Area and checkout resolution, and the applied-migration and .env paths from tool input. Only these three: every
// re-run repeats its files beside the rest of the suite, and the parallel re-runs of more files doubled its time.
const PATH_TESTS = ['agent-scope.test.mjs', 'lib.test.mjs', 'guard-files.test.mjs'].map((f) => path.join(HOOKS, 'test', f));

const spaced = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'with space-')));
after(() => fs.rmSync(spaced, { recursive: true, force: true }));
const short = shortPathOf(spaced);
const longTemp = fs.realpathSync.native(os.tmpdir());
// The normal run already works under a long temp path with a space (C:\Users\Home Office\...), so it is not re-run.
const longCovered = longTemp.includes(' ')
  ? `the temp folder's long path (${longTemp}) already has a space, so the normal run covers the long form`
  : null;

/** Run the path tests with `base` as the OS temp folder, so every temp repo, worktree and scratch folder sits under it. */
function runFrom(base) {
  const env = { ...process.env, TEMP: base, TMP: base, TMPDIR: base, HOOKTEST_PATH_FORM: base };
  // Under `node --test` this is set, and a nested `node --test` that inherits it runs no files at all.
  delete env.NODE_TEST_CONTEXT;
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--test', '--test-reporter=spec', ...PATH_TESTS], { env, windowsHide: true });
    let out = '';
    child.stdout.on('data', (b) => (out += b));
    child.stderr.on('data', (b) => (out += b));
    child.on('close', (status) => {
      const count = (k) => Number(new RegExp(`^ℹ ${k} (\\d+)`, 'm').exec(out)?.[1] ?? 0);
      // The summary after "failing tests:" names each failure and its assertion; stack lines are left out.
      const failures = out
        .slice(Math.max(0, out.indexOf('failing tests:')))
        .split('\n')
        .filter((l) => !/^\s+at /.test(l))
        .slice(0, 120)
        .join('\n');
      resolve({ status, pass: count('pass'), fail: count('fail'), failures });
    });
  });
}

// The runs start at once, so the suite waits for the slower one rather than their sum.
const longRun = longCovered ? null : runFrom(spaced);
const shortRun = isWin && short ? runFrom(short) : null;

async function assertPassed(run, base) {
  const r = await run;
  assert.equal(r.fail, 0, `${r.fail} failed from ${base}:\n${r.failures}`);
  assert.equal(r.status, 0, `exit ${r.status} from ${base}:\n${r.failures}`);
  assert.ok(r.pass > 50, `only ${r.pass} tests ran from ${base}`);
}

describe('the path-handling tests from a folder with a space (sim 0023)', () => {
  it('pass from its long path', async (t) => {
    if (longCovered) return t.skip(longCovered);
    assert.ok(path.basename(spaced).includes(' '));
    await assertPassed(longRun, spaced);
  });

  it('pass from its 8.3 short path', async (t) => {
    if (!isWin) return t.skip('8.3 short paths exist only on Windows');
    if (!short) return t.skip(`8.3 short names are off on this volume (${path.parse(spaced).root}), so there is no short path to test`);
    assert.ok(!path.basename(short).includes(' ') && path.basename(short).includes('~'));
    await assertPassed(shortRun, short);
  });
});
