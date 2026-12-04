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
let copy;
before(() => {
  main = makeRepo({ 'a.txt': 'a\n' });
  // A branch of the shared repo, which a branch -D in a copied worktree would delete.
  git(main, 'branch', 'other');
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
  // A copy of the writer's worktree in its scratch folder: its top level is in scratch, but its .git file points at the
  // shared repo's .git/worktrees/w1, so its refs, index and config are the main checkout's (r303b, finding 1).
  copy = path.join(scratch, 'copy');
  fs.cpSync(wt, copy, { recursive: true });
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

  // r303b finding 1: each of these, run, changed the shared repo (a branch deleted, a commit on the ticket branch with
  // a file outside the area, the shared config rewritten, the real worktree switched to main, the repo reinitialised).
  it('a copy of the worktree in scratch shares the real repo, so git there is judged as outside the worktree', () =>
    expectAll(
      [
        ['Bash', `git -C ${q(copy)} add -A`],
        ['Bash', `git -C ${q(copy)} commit -m probe`],
        ['Bash', `cd ${q(copy)} && git commit -m probe`],
        ['Bash', `git -C ${q(copy)} switch --ignore-other-worktrees main`],
        ['Bash', `git -C ${q(copy)} branch -D other`],
        ['Bash', `git -C ${q(copy)} reset --hard HEAD~1`],
        ['Bash', `git -C ${q(copy)} config user.email probe@example.invalid`],
        ['PowerShell', `Set-Location ${q(copy)}; git commit -m probe`],
        ['Bash', `cd ${q(copy)} && git init`, /shared|scratch folder/],
        ['Bash', `git init ${q(path.join(copy, 'sub'))}`, /shared|scratch folder/],
        ['Bash', `git -C ${q(scratch)} init copy`, /shared|scratch folder/],
      ],
      { deny: true },
    ));

  // r303b finding 2: the shell expands these, and the $CLAUDE_PROJECT_DIR one made a repo inside the main checkout.
  it('init at a target holding a variable or ~ is refused from the scratch folder, as its folder cannot be known', () =>
    expectAll(
      [
        ['Bash', `cd ${q(scratch)} && git init "$TEMP/elsewhere"`, /can't know/],
        ['Bash', `git -C ${q(scratch)} init "$CLAUDE_PROJECT_DIR/stray"`, /can't know/],
        ['Bash', `cd ${q(scratch)} && git init ~/stray`, /can't know/],
        ['PowerShell', `Set-Location ${q(scratch)}; git init $env:CLAUDE_PROJECT_DIR\\stray`, /can't know/],
        ['PowerShell', `Set-Location ${q(scratch)}; git init "$env:TEMP\\elsewhere"`, /can't know/],
        ['Bash', `git -C ${q(scratch)} init %TEMP%\\elsewhere`, /can't know/],
      ],
      { deny: true },
    ));

  // r303b minor: git took `--separate=` as --separate-git-dir and read `-qb main <dir>` as -q -b main, so <dir> was the
  // target. --template is off the list too (owner, 2026-12-04): it would copy the checkout's remote config in.
  it('init options off its list, abbreviated or clustered are refused, and every operand must be in scratch', () =>
    expectAll(
      [
        ['Bash', `git -C ${q(scratch)} init --separate=${q(path.join(wt, 'gd'))} p3`, /--separate=/],
        ['Bash', `git -C ${q(scratch)} init -qb main ${q(path.join(main, 'qb'))}`, /-qb/],
        ['Bash', `git -C ${q(scratch)} init -bmain fresh`, /-bmain/],
        ['Bash', `git -C ${q(scratch)} init --template=${q(path.join(main, '.git'))} fresh`, /--template/],
        ['Bash', `git -C ${q(scratch)} init --template ${q(path.join(main, '.git'))} fresh`, /--template/],
        // --template by its other spellings: git's variable and config key for the template folder.
        ['Bash', `GIT_TEMPLATE_DIR=${q(path.join(main, '.git'))} git -C ${q(scratch)} init fresh`, /template/],
        ['Bash', `git -c init.templateDir=${q(path.join(main, '.git'))} -C ${q(scratch)} init fresh`, /template/],
        ['Bash', `git -c Init.TemplateDir=${q(path.join(main, '.git'))} -C ${q(scratch)} init fresh`, /template/],
        ['Bash', `git --config-env=init.templateDir=T -C ${q(scratch)} init fresh`, /config/],
        ['Bash', `git -C ${q(scratch)} init --initial=main fresh`, /--initial=/],
        ['Bash', `git -C ${q(scratch)} init fresh ${q(path.join(main, 'two'))}`, NAMES_SCRATCH()],
        // A bare repo has no top level, so every write in it is refused anyway (r303c, minor c).
        ['Bash', `git -C ${q(scratch)} init --bare fresh.git`, /--bare/],
      ],
      { deny: true },
    ));

  it('init options on its list, spelled out in full, pass in scratch', () =>
    expectAll(
      [
        ['Bash', `git -C ${q(scratch)} init -q -b main fresh`],
        ['Bash', `git -C ${q(scratch)} init -b main -q fresh`],
        ['Bash', `git -C ${q(scratch)} init --quiet --initial-branch=main fresh`],
        ['Bash', `git -C ${q(scratch)} init --initial-branch main fresh`],
        ['Bash', `git -C ${q(scratch)} init --object-format=sha1 fresh`],
        ['Bash', `git -C ${q(scratch)} init --ref-format files --shared=group fresh`],
        ['Bash', `git -C ${q(scratch)} init -- fresh`],
      ],
      { deny: false },
    ));

  // r303c, criticals 1 and 2: the guard judges the scratch repo before the command runs, so an earlier step (a swap
  // for a worktree copy, or core.worktree aimed at a checkout) changed what the git after it acted on.
  it('scratch git after another step in the same command is refused, git steps included: run it as a call of its own', () => {
    const tail = (verb) => `git -C ${q(probe)} ${verb}`;
    const swap = `mv ${q(probe)} ${q(`${probe}.old`)} && cp -r ${q(wt)} ${q(probe)} && `;
    const own = /call of its own/;
    return expectAll(
      [
        ['Bash', swap + tail('branch -D other'), own],
        ['Bash', swap + tail('switch --ignore-other-worktrees main'), own],
        ['Bash', swap + tail('commit -m probe'), own],
        ['Bash', swap + tail('config user.email probe@example.invalid'), own],
        ['Bash', `mv ${q(path.join(probe, '.git'))} ${q(path.join(probe, 'old.git'))} && cp ${q(path.join(wt, '.git'))} ${q(path.join(probe, '.git'))} && ${tail('branch -D other')}`, own],
        ['PowerShell', `Move-Item ${q(probe)} ${q(`${probe}.old`)}; Copy-Item -Recurse ${q(wt)} ${q(probe)}; ${tail('branch -D other')}`, own],
        ['Bash', `${tail(`config core.worktree ${q(main)}`)} && ${tail('clean -fdx')}`],
        ['Bash', `${tail(`config core.worktree ${q(main)}`)} && ${tail('reset --hard')}`],
        ['PowerShell', `${tail(`config core.worktree ${q(main)}`)}; ${tail('checkout -- .')}`],
        ['Bash', `${tail('add -A')} && ${tail('commit -m probe')}`, own],
        ['Bash', `cd ${q(probe)} && git add -A && git commit -m probe`, own],
        // r303d: init too, which reinitialised the main checkout's repo through a copied worktree's .git file (it
        // wrote the shared config), and with an exported GIT_TEMPLATE_DIR planted a hook there.
        ['Bash', `cp -r ${q(wt)} ${q(path.join(scratch, 'x1'))} && git -C ${q(path.join(scratch, 'x1'))} init`, own],
        ['Bash', `cp -r ${q(wt)} ${q(path.join(scratch, 'x1'))} && cd ${q(path.join(scratch, 'x1'))} && git init --shared=group`, own],
        ['PowerShell', `Copy-Item -Recurse ${q(wt)} ${q(path.join(scratch, 'x2'))}; git -C ${q(path.join(scratch, 'x2'))} init --shared=all`, own],
        ['Bash', `export GIT_TEMPLATE_DIR=${q(path.join(scratch, 'tpl'))} && git -C ${q(scratch)} init x4`, own],
      ],
      { deny: true },
    );
  });

  it('a plain cd before scratch git is no step: it still passes', () =>
    expectAll(
      [
        ['Bash', `cd ${q(probe)} && git add -A`],
        ['PowerShell', `Set-Location ${q(probe)}; git commit -m probe`],
      ],
      { deny: false },
    ));

  // Owner's ruling (2026-12-04): another shell or env running git in scratch is refused, as a script is.
  it('scratch git run by another shell, env or xargs is refused', () =>
    expectAll(
      [
        ['Bash', `bash -c ${q(`git -C '${probe}' commit -m x`)}`, /another shell/],
        ['Bash', `bash -c ${q(`git -C '${probe}' add -A`)}`, /another shell/],
        ['PowerShell', `pwsh -c ${q(`git -C '${probe}' commit -m x`)}`, /another shell/],
        ['Bash', `env GIT_TEMPLATE_DIR=${q(path.join(main, '.git'))} git -C ${q(scratch)} init fresh`, /another shell/],
        ['Bash', `bash -c ${q(`GIT_TEMPLATE_DIR='${path.join(main, '.git')}' git -C '${scratch}' init fresh`)}`, /another shell/],
      ],
      { deny: true },
    ));

  // r303c: core.worktree aims the scratch repo's discards at a checkout (clean -fdx deleted one's files), and git took
  // GIT_CONFIG= and the abbreviation --fil as another config file to write.
  it('scratch config writes core.worktree, or another config file by any spelling, refused', () =>
    expectAll(
      [
        ['Bash', `git -C ${q(probe)} config core.worktree ${q(main)}`, /core\.worktree/],
        ['Bash', `git -C ${q(probe)} config set core.worktree ${q(main)}`, /core\.worktree/],
        ['Bash', `git -C ${q(probe)} config --local Core.WorkTree ${q(main)}`, /core\.worktree/i],
        ['Bash', `GIT_CONFIG=${q(path.join(main, '.git', 'config'))} git -C ${q(probe)} config user.email x@example.invalid`, /GIT_CONFIG/],
        ['Bash', `git -C ${q(probe)} config --fil ${q(path.join(main, '.git', 'config'))} user.email x@example.invalid`, /--fil/],
        ['Bash', `git -C ${q(probe)} config --file=${q(path.join(main, '.git', 'config'))} user.email x@example.invalid`, /--file/],
        ['Bash', `git -C ${q(probe)} config --worktree user.name X`, /--worktree/],
        // r303d (a): the section a rename-section or remove-section subcommand writes is read as its key.
        ['Bash', `git -C ${q(probe)} config rename-section foo core`, /core/],
        ['Bash', `git -C ${q(probe)} config rename-section foo remote.origin`, /remote/],
        ['Bash', `git -C ${q(probe)} config rename-section foo branch.main`, /remote/],
        ['Bash', `git -C ${q(probe)} config remove-section core`, /core/],
      ],
      { deny: true },
    ));

  // r303c records, routed by the lead: each runs a command no guard reads, as a writer's rebase -x is refused for
  // outside scratch (#280).
  it('scratch git that runs a command of its own choosing is refused: rebase -x, -i or --exec, bisect run, hook or config swaps', () =>
    expectAll(
      [
        ['Bash', `git -C ${q(probe)} rebase -x "echo hi" HEAD`, /--exec/],
        ['Bash', `git -C ${q(probe)} rebase --exec "echo hi" HEAD`, /--exec/],
        ['Bash', `git -C ${q(probe)} rebase --exe "echo hi" HEAD`, /--exe/],
        ['Bash', `git -C ${q(probe)} rebase -i HEAD`, /--interactive/],
        ['Bash', `git -C ${q(probe)} rebase --interactive HEAD`, /--interactive/],
        ['Bash', `git -C ${q(probe)} bisect run echo hi`, /bisect run/],
        ['Bash', `git -C ${q(probe)} -c core.hooksPath=x commit -m x`, /core\.hooksPath/],
        ['Bash', `git -C ${q(probe)} -c core.fsmonitor=x switch -c t2`, /core\.fsmonitor/],
        ['Bash', `git -C ${q(probe)} --config-env=core.hooksPath=X commit -m x`, /--config-env/],
        ['Bash', `GIT_CONFIG_GLOBAL=${q(path.join(temp, 'g.cfg'))} git -C ${q(probe)} commit -m x`, /GIT_CONFIG_GLOBAL/],
        ['Bash', `HOME=${q(temp)} git -C ${q(probe)} am x.patch`, /HOME/],
      ],
      { deny: true },
    ));

  it('rebase and bisect without a command pass in scratch', () =>
    expectAll(
      [
        ['Bash', `git -C ${q(probe)} rebase main`],
        ['Bash', `git -C ${q(probe)} rebase --abort`],
        ['Bash', `git -C ${q(probe)} bisect start`],
        ['Bash', `git -C ${q(probe)} bisect good HEAD`],
      ],
      { deny: false },
    ));

  it('scratch config with options on its list passes', () =>
    expectAll(
      [
        ['Bash', `git -C ${q(probe)} config --local user.email t@example.com`],
        ['Bash', `git -C ${q(probe)} config --get user.name`],
        ['Bash', `git -C ${q(probe)} config --type=bool commit.gpgsign false`],
        ['Bash', `git -C ${q(probe)} config --unset user.email`],
        ['Bash', `git -C ${q(probe)} config rename-section foo bar`],
        ['Bash', `git -C ${q(probe)} config remove-section foo`],
      ],
      { deny: false },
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
