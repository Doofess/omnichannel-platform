// #303 (spec #291, stories 36-37 and 52): a writer may build a throwaway git repo for a probe, but only in its own
// scratch folder, <OS temp>/omni-scratch/<its worktree's folder name>/, the folder the recursive-delete guard derives.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { cleanup, git, hook, isWin, makeRepo, shortPathOf, tmpDir, write } from './_helpers.mjs';

after(cleanup);

const SCRIPT = hook('git-guard.mjs');
const WRITERS = ['android', 'windows', 'api', 'database', 'setup-writer', 'docs-writer', 'scout'];

// A main checkout with a writer's worktree w1 under its .claude/worktrees/, and a stand-in OS temp folder holding
// w1's scratch folder (with a probe repo whose index holds files outside every writer's area but one), another
// writer's (w2), one whose name only starts with w1's (w1x), and a folder elsewhere in temp.
let main;
let wt;
let temp;
let scratch;
let probe;
before(() => {
  main = makeRepo({ 'a.txt': 'a\n' });
  wt = path.join(main, '.claude', 'worktrees', 'w1');
  git(main, 'worktree', 'add', '-q', '-b', 'worktree-w1', wt);
  temp = tmpDir('temp-');
  scratch = path.join(temp, 'omni-scratch', 'w1');
  for (const d of [scratch, path.join(temp, 'omni-scratch', 'w2'), path.join(temp, 'omni-scratch', 'w1x'), path.join(temp, 't303')]) {
    fs.mkdirSync(d, { recursive: true });
  }
  probe = path.join(scratch, 'probe');
  fs.mkdirSync(probe);
  git(probe, 'init', '-q', '-b', 'main');
  git(probe, 'config', 'user.email', 't@example.com');
  git(probe, 'config', 'user.name', 'T');
  write(probe, 'a.txt', 'a\n');
  git(probe, 'add', '-A');
  git(probe, 'commit', '-q', '-m', 'init');
  // Staged and uncommitted: an area check run here would name these files as outside the writer's area.
  write(probe, 'docs/x.md', 'x\n');
  write(probe, 'apps/api/y.ts', 'y\n');
  write(probe, '.claude/z.mjs', 'z\n');
  git(probe, 'add', '-A');
});

/** Run the guard as the roster agent `name` on `command`, sent by `tool` from the writer's worktree. */
function guard(command, { name = 'setup-writer', tool = 'Bash', cwd = wt } = {}) {
  const input = { tool_name: tool, tool_input: { command }, cwd, agent_id: 'a1', agent_type: name };
  const env = { ...process.env, CLAUDE_PROJECT_DIR: main, TEMP: temp, TMP: temp, TMPDIR: temp };
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SCRIPT, name], { env, windowsHide: true });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', reject);
    child.on('close', () => {
      let json = null;
      try {
        json = stdout.trim() ? JSON.parse(stdout) : null;
      } catch {
        /* leave null */
      }
      const out = json?.hookSpecificOutput ?? {};
      resolve({ decision: out.permissionDecision ?? null, reason: out.permissionDecisionReason ?? '', stderr });
    });
    child.stdin.end(JSON.stringify(input));
  });
}

/** Run every case side by side and fail once, listing each case that went the wrong way. */
async function expectAll(cases, { deny, name }) {
  const results = await Promise.all(cases.map(([tool, cmd]) => guard(cmd, { name, tool })));
  const wrong = [];
  results.forEach((r, i) => {
    const [tool, cmd, why] = cases[i];
    if (deny ? r.decision !== 'deny' || (why && !why.test(r.reason)) : r.decision !== null) {
      wrong.push(`${tool}: ${cmd} -> ${r.decision ?? 'allow'} ${r.reason.slice(0, 240)}${r.stderr}`);
    }
  });
  assert.deepEqual(wrong, [], `${deny ? 'should be refused' : 'should pass'}:\n${wrong.join('\n')}`);
}

const q = (p) => `"${p}"`;
/** The reason a refused init gives: it names the writer's own scratch folder. */
const NAMES_SCRATCH = () => new RegExp(`scratch folder \\(${scratch.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')}\\)`);

describe('git-guard, writers: git init and local git in their own scratch folder (#303)', { concurrency: 4 }, () => {
  for (const name of WRITERS) {
    it(`${name}: init, add and commit in its own scratch folder pass, by cd and by -C`, () =>
      expectAll(
        [
          ['Bash', `cd ${q(scratch)} && git init -q fresh`],
          ['Bash', `cd ${q(path.join(scratch, 'fresh'))} && git init`],
          ['Bash', `git -C ${q(scratch)} init -q -b main fresh`],
          ['Bash', `git init ${q(path.join(scratch, 'fresh'))}`],
          ['PowerShell', `Set-Location ${q(scratch)}; git init fresh`],
          ['Bash', `cd ${q(probe)} && git add -A`],
          ['Bash', `git -C ${q(probe)} add a.txt`],
          ['Bash', `cd ${q(probe)} && git commit -q -m "probe"`],
          ['Bash', `git -C ${q(probe)} commit -m "probe"`],
          ['PowerShell', `git -C ${q(probe)} commit -m "probe"`],
        ],
        { deny: false, name },
      ));
  }

  it('the local verbs a probe needs pass there, on the scratch repo main branch too', () =>
    expectAll(
      [
        ['Bash', `git -C ${q(probe)} switch -c t1`],
        ['Bash', `git -C ${q(probe)} switch main`],
        ['Bash', `git -C ${q(probe)} branch -D t1`],
        ['Bash', `git -C ${q(probe)} tag v1`],
        ['Bash', `git -C ${q(probe)} config user.name T`],
        ['Bash', `git -C ${q(probe)} reset --hard`],
        ['Bash', `git -C ${q(probe)} stash push -m probe`],
        ['Bash', `git -C ${q(probe)} merge t1`],
        ['Bash', `git -C ${q(probe)} cherry-pick t1`],
      ],
      { deny: false },
    ));

  // The commit-area check (#280) judges a commit on the writer's ticket branch; the probe's index holds files of
  // several areas, and none is the integration branch's.
  it('the commit-area check does not misfire on a commit in the scratch repo', () =>
    expectAll(
      [
        ['Bash', `git -C ${q(probe)} commit -m "probe"`],
        ['Bash', `cd ${q(probe)} && git commit -am "probe"`],
      ],
      { deny: false, name: 'docs-writer' },
    ));

  it('push, remote and global config stay refused there', () =>
    expectAll(
      [
        ['Bash', `git -C ${q(probe)} push origin main`, /push/],
        ['Bash', `cd ${q(probe)} && git push`, /push/],
        ['Bash', `git -C ${q(probe)} remote add origin https://example.invalid/x.git`, /remote/],
        ['PowerShell', `Set-Location ${q(probe)}; git remote add origin https://example.invalid/x.git`, /remote/],
        ['Bash', `git -C ${q(probe)} remote set-url origin https://example.invalid/y.git`, /remote/],
        ['Bash', `git -C ${q(probe)} config remote.origin.url https://example.invalid/x.git`, /remote/],
        ['Bash', `git -C ${q(probe)} config --global user.name X`, /global/],
        ['Bash', `cd ${q(probe)} && git config --global user.name X`, /global/],
        ['Bash', `git -C ${q(probe)} fetch https://example.invalid/x.git`, /fetch|refspec/],
        ['Bash', `git -C ${q(probe)} pull`, /pull/],
        ['Bash', `git -C ${q(scratch)} clone https://example.invalid/x.git`, /clone/],
        ['Bash', `git -C ${q(probe)} worktree add ${q(path.join(scratch, 'w'))}`, /worktree/],
      ],
      { deny: true },
    ));

  it('init anywhere else is refused, with a reason that names the scratch folder', () =>
    expectAll(
      [
        ['Bash', 'git init', NAMES_SCRATCH()],
        ['Bash', 'git init sub', NAMES_SCRATCH()],
        ['PowerShell', 'git init', NAMES_SCRATCH()],
        ['Bash', `git -C ${q(main)} init`, NAMES_SCRATCH()],
        ['Bash', `cd ${q(main)} && git init x`, NAMES_SCRATCH()],
        ['Bash', `git -C ${q(path.join(temp, 'omni-scratch', 'w2'))} init probe`, NAMES_SCRATCH()],
        ['Bash', `git init ${q(path.join(temp, 'omni-scratch', 'w1x', 'probe'))}`, NAMES_SCRATCH()],
        ['Bash', `git init ${q(path.join(temp, 'omni-scratch'))}`, NAMES_SCRATCH()],
        ['Bash', `git init ${q(path.join(temp, 't303', 'r'))}`, NAMES_SCRATCH()],
        ['Bash', `git -C ${q(scratch)} init ../w2/probe`, NAMES_SCRATCH()],
        // --separate-git-dir puts the repo's .git outside the scratch folder.
        ['Bash', `git -C ${q(scratch)} init --separate-git-dir ${q(path.join(wt, 'g'))} fresh`, /separate-git-dir/],
      ],
      { deny: true },
    ));

  it('local git in another writer\'s scratch folder or elsewhere in temp stays refused', () =>
    expectAll(
      [
        ['Bash', `git -C ${q(path.join(temp, 'omni-scratch', 'w2'))} commit -m x`],
        ['Bash', `git -C ${q(path.join(temp, 't303'))} add -A`],
      ],
      { deny: true },
    ));

  it('the scratch folder is found however its path is spelled: Git Bash /c/ form, forward slashes, 8.3 short names', () => {
    const forms = [scratch.replaceAll('\\', '/')];
    if (isWin) forms.push(scratch.replace(/^([A-Za-z]):\\/, (_, d) => `/${d.toLowerCase()}/`).replaceAll('\\', '/'));
    const short = shortPathOf(scratch);
    if (short) forms.push(short);
    return expectAll(
      forms.flatMap((f) => [
        ['Bash', `cd ${q(f)} && git init fresh`],
        ['Bash', `git -C ${q(`${f}/probe`)} commit -m "probe"`],
      ]),
      { deny: false },
    );
  });

  it('the merger and the read-only roles have no scratch folder, so their git init is refused', async () => {
    for (const name of ['merger', 'omni-reviewer', 'test-runner', 'live-checker']) {
      await expectAll([['Bash', `git -C ${q(scratch)} init fresh`]], { deny: true, name });
    }
  });
});
