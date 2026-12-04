// git-guard's area check at commit (#280): a writer's commit may record only files in its own area (agent-areas.mjs).
// The hook seam (the first describe) runs the hook on a temp repo and proves the wiring end to end; the command cases
// call git-guard.mjs's exported rules directly, in the order the hook applies them, so only the hook's own spawn goes.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { areaProblem, commitVerbProblem, concurrentWrite, gitCalls, records, scriptProblem } from '../git-guard.mjs';
import { HOOKS, cleanup, decisionOf, git, hook, makeRepo, reasonOf, run, tmpDir, write } from './_helpers.mjs';

after(cleanup);

const SCRIPT = hook('git-guard.mjs');

const FILES = {
  'apps/android/a.kt': 'a\n',
  'apps/android/app/src/main/kotlin/dev/omni/pilot/strings/Generated.kt': 'g\n',
  'apps/android/app/src/main/kotlin/dev/omni/pilot/api/model/M.kt': 'm\n',
  'apps/desktop/b.ts': 'b\n',
  'docs/x.md': 'x\n',
  'scripts/s.mjs': 's\n',
  'FILE_MANIFEST.json': '{}\n',
  'package.json': '{}\n',
};

/** The lead's checkout (on `integ`) and a writer's worktree on its ticket branch, fresh for each case. */
function checkouts() {
  const lead = makeRepo(FILES);
  git(lead, 'checkout', '-q', '-b', 'integ');
  const wt = path.join(tmpDir(), 'wt');
  git(lead, 'worktree', 'add', '-q', '-b', 't1-ticket', wt);
  return { lead, wt };
}

/** Checkouts where `integ` and the ticket branch both changed apps/android/a.kt, and `integ` also changed docs/x.md. */
function conflicted() {
  const { lead, wt } = checkouts();
  write(lead, 'docs/x.md', 'x from integ\n');
  write(lead, 'apps/android/a.kt', 'a from integ\n');
  git(lead, 'commit', '-qam', 'integ work');
  write(wt, 'apps/android/a.kt', 'a from the ticket\n');
  git(wt, 'commit', '-qam', 'ticket work');
  return { lead, wt };
}
const settle = (wt, verb) => {
  assert.notEqual(spawnSync('git', [verb, 'integ'], { cwd: wt, windowsHide: true }).status, 0, `${verb} should stop on the conflict`);
  write(wt, 'apps/android/a.kt', 'a settled\n');
  git(wt, 'add', 'apps/android/a.kt');
};

// ---------- the hook seam ----------

/** The hook's verdict on `command`, run as `role` (none: the every-session registration) from `cwd`. */
function guard(command, { role, cwd, lead }) {
  const input = { tool_name: 'Bash', tool_input: { command }, cwd };
  if (role) Object.assign(input, { agent_id: 'a1', agent_type: role });
  const r = run(SCRIPT, input, { args: role ? [role] : [], env: { CLAUDE_PROJECT_DIR: lead } });
  return { problem: decisionOf(r) === 'deny' ? reasonOf(r) : null, stderr: r.stderr };
}

// ---------- the rules, called directly ----------

/**
 * A writer's verdict on `command` from `dir` by the exported rules, in the hook's order: its scripts, then each git
 * call's commit-verb rules and, for a call that records the index, the area check. Null when it passes. The rules the
 * hook applies around these (own worktree, ticket branch, the verb list) are the seam's and git-guard.test.mjs's.
 */
function verdict(command, { dir, name = 'android' }) {
  const scripted = scriptProblem(command, dir);
  if (scripted) return { problem: scripted, stderr: '' };
  const concurrent = concurrentWrite(command);
  for (const call of gitCalls(command, dir)) {
    const problem = commitVerbProblem(call) ?? (records(call) ? areaProblem(call, { name, concurrent }) : null);
    if (problem) return { problem, stderr: '' };
  }
  return { problem: null, stderr: '' };
}

const refused = (r, ...why) => {
  assert.ok(r.problem, `should be refused (${r.stderr})`);
  for (const w of why) assert.match(r.problem, w);
};
const allowed = (r) => assert.equal(r.problem, null, `should pass, got: ${r.problem}${r.stderr}`);

describe('git-guard, writers, through the hook: the area check is wired for each role', () => {
  it('refuses a commit with a staged file outside the area, naming the file and its owner; passes the in-area commit', () => {
    const { lead, wt } = checkouts();
    write(wt, 'apps/android/a.kt', 'a2\n');
    write(wt, 'FILE_MANIFEST.json', '{"n":1}\n');
    git(wt, 'add', '-A');
    allowed(guard('git commit -m "feat(x): a change"', { role: 'android', cwd: wt, lead }));
    write(wt, 'docs/x.md', 'written by a shell\n');
    git(wt, 'add', 'docs/x.md');
    refused(guard('git commit -m "feat(x): a change"', { role: 'android', cwd: wt, lead }), /docs\/x\.md/, /docs-writer/);
  });

  it('refuses -a and an out-of-area pathspec, passes an in-area pathspec, and refuses a pipe that can write a file', () => {
    const { lead, wt } = checkouts();
    write(wt, 'apps/android/a.kt', 'a2\n');
    write(wt, 'docs/x.md', 'written by a shell\n');
    refused(guard('git commit -am x', { role: 'android', cwd: wt, lead }), /docs\/x\.md \(docs-writer's\)/);
    refused(guard('git commit -m x -- docs', { role: 'android', cwd: wt, lead }), /docs\/x\.md \(docs-writer's\)/);
    allowed(guard('git commit -m x apps/android/a.kt', { role: 'android', cwd: wt, lead }));
    refused(guard('git commit -m x apps/android/a.kt | tee docs/x.md', { role: 'android', cwd: wt, lead }), /pipe/);
  });

  it("passes the commit that ends a merge of the integration branch, and refuses it with another area's file added", () => {
    const { lead, wt } = conflicted();
    settle(wt, 'merge');
    allowed(guard('git commit --no-edit', { role: 'android', cwd: wt, lead }));
    write(wt, 'docs/x.md', 'written by a shell during the merge\n');
    git(wt, 'add', 'docs/x.md');
    refused(guard('git commit --no-edit', { role: 'android', cwd: wt, lead }), /docs\/x\.md \(docs-writer's\)/);
  });

  it('refuses a script that commits, a commit another shell runs, and a cherry-pick without -n', () => {
    const { lead, wt } = checkouts();
    const script = write(tmpDir(), 'commit-all.sh', 'git add -A\ngit commit -qm x\n').replaceAll('\\', '/');
    refused(guard(`bash "${script}"`, { role: 'android', cwd: wt, lead }), /plain call/);
    refused(guard('bash -c "git commit -m x"', { role: 'android', cwd: wt, lead }), /plain call/);
    refused(guard('git cherry-pick integ', { role: 'android', cwd: wt, lead }), /-n|--no-commit/);
  });

  it('leaves the merger and the lead unaffected', () => {
    const { lead } = checkouts();
    write(lead, 'docs/x.md', 'x2\n');
    write(lead, 'apps/android/a.kt', 'a2\n');
    git(lead, 'add', '-A');
    allowed(guard('git commit -m x', { role: 'merger', cwd: lead, lead }));
    allowed(guard('git commit -am x', { cwd: lead, lead }));
    const script = write(tmpDir(), 'commit-all2.sh', 'git commit -qm x\n').replaceAll('\\', '/');
    allowed(guard(`bash "${script}"`, { role: 'merger', cwd: lead, lead }));
  });
});

describe("git-guard, writers: a commit records only files in the writer's area", () => {
  // A clean worktree for the cases that read only the command; no case writes to it.
  let clean;
  before(() => {
    clean = checkouts().wt;
  });
  const g = (command, opts = {}) => verdict(command, { dir: clean, ...opts });

  it('refuses -a, -am and --all when a tracked file outside the area changed; passes the plain commit beside it', () => {
    const { wt } = checkouts();
    write(wt, 'apps/android/a.kt', 'a2\n');
    git(wt, 'add', 'apps/android/a.kt');
    write(wt, 'apps/desktop/b.ts', 'written by a shell\n'); // tracked, changed, not staged
    allowed(verdict('git commit -m x', { dir: wt }));
    for (const cmd of ['git commit -am x', 'git commit -a -m x', 'git commit --all -m x', 'git commit -qam x']) {
      refused(verdict(cmd, { dir: wt }), /apps\/desktop\/b\.ts/, /windows/);
    }
  });

  it('refuses a commit of a pathspec outside the area; passes an in-area pathspec while that file stays changed', () => {
    const { wt } = checkouts();
    write(wt, 'apps/android/a.kt', 'a2\n');
    write(wt, 'docs/x.md', 'written by a shell\n');
    allowed(verdict('git commit -m x apps/android/a.kt', { dir: wt }));
    allowed(verdict('git commit -m x -- apps/android', { dir: wt }));
    for (const cmd of ['git commit -m x docs/x.md', 'git commit -m x -- docs', 'git commit -i -m x docs/x.md', 'git commit -m "docs/x.md" .']) {
      refused(verdict(cmd, { dir: wt }), /docs\/x\.md/, /docs-writer/);
    }
  });

  it('passes the generated output an area owns, and refuses it to the area around it', () => {
    const { wt } = checkouts();
    write(wt, 'apps/android/app/src/main/kotlin/dev/omni/pilot/strings/Generated.kt', 'g2\n');
    write(wt, 'apps/android/app/src/main/kotlin/dev/omni/pilot/api/model/M.kt', 'm2\n');
    write(wt, 'FILE_MANIFEST.json', '{"n":2}\n');
    allowed(verdict('git commit -m x apps/android/app/src/main/kotlin/dev/omni/pilot/strings/Generated.kt FILE_MANIFEST.json', { dir: wt, name: 'windows' }));
    allowed(verdict('git commit -m x apps/android/app/src/main/kotlin/dev/omni/pilot/api/model FILE_MANIFEST.json', { dir: wt, name: 'api' }));
    refused(verdict('git commit -am x', { dir: wt }), /strings\/Generated\.kt \(windows's\)/, /model\/M\.kt \(api's\)/);
  });

  it("passes docs-writer's script edit inside docs/, and refuses its script edit outside", () => {
    const { wt } = checkouts();
    write(wt, 'docs/x.md', 'edited by a script\n');
    write(wt, 'docs/new.md', 'new\n');
    git(wt, 'add', '-A');
    allowed(verdict('git commit -m x', { dir: wt, name: 'docs-writer' }));
    write(wt, 'scripts/s.mjs', 'edited by a script\n');
    git(wt, 'add', '-A');
    refused(verdict('git commit -m x', { dir: wt, name: 'docs-writer' }), /scripts\/s\.mjs \(setup-writer's\)/);
  });

  it('refuses a commit after another step in the same command, which could change what it records; passes a leading cd', () => {
    const { wt } = checkouts();
    write(wt, 'apps/android/a.kt', 'a2\n');
    git(wt, 'add', 'apps/android/a.kt');
    write(wt, 'docs/x.md', 'written by a shell\n');
    for (const cmd of [
      'git add docs/x.md && git commit -m x',
      'git add docs/x.md; git commit -m x',
      'echo y > docs/x.md && git commit -m x',
      'bash -c "git add -A && git commit -m x"',
    ]) {
      refused(verdict(cmd, { dir: wt }), /call of its own|plain call/);
    }
    for (const cmd of [`cd "${wt}" && git commit -m x`, 'git commit -m x && git log --oneline -1']) {
      allowed(verdict(cmd, { dir: wt }));
    }
  });

  it('refuses a commit whose redirect, or a pipe or background step beside it, can write a file as it runs (#280 review, finding 3)', () => {
    const { wt } = checkouts();
    write(wt, 'apps/android/a.kt', 'a2\n');
    for (const cmd of [
      'git commit -am x > docs/x.md',
      'git commit -am x >> docs/x.md',
      'cd . > docs/x.md && git commit -am x',
      'git commit -am x | tee docs/x.md',
      'git commit -am x 2>&1 | tail -3 > docs/x.md',
      'git commit -am x & echo y > docs/x.md',
      'git commit -am x &',
      '(git commit -am x) > docs/x.md',
      'git commit -am x 2>&1 | ForEach-Object { $_ }', // round 3, item 4: a script block can write a file
    ]) {
      refused(verdict(cmd, { dir: wt }), /redirect|pipe|background|call of its own/);
    }
    for (const cmd of ['git commit -am x 2>&1', 'git commit -am x > /dev/null', 'git commit -am x 2>$null', 'git commit -am x 2>&1 | tail -3', 'git commit -qam x | Out-Null', 'git commit -am x 2>&1 | Out-String']) {
      allowed(verdict(cmd, { dir: wt }));
    }
  });

  it("refuses a commit with git settings the guard's own listing would not share: another index, a pathspec mode (#280 review, finding 4)", () => {
    for (const cmd of [
      'GIT_INDEX_FILE=../alt.idx git commit -m x',
      'git --icase-pathspecs commit -m x -- DOCS/X.MD',
      'git --glob-pathspecs commit -m x -- "docs/*"',
      'git --noglob-pathspecs commit -m x -- apps',
      'git --literal-pathspecs commit -m x -- apps',
      'GIT_ICASE_PATHSPECS=1 git commit -m x -- DOCS/X.MD',
      'GIT_GLOB_PATHSPECS=1 git commit -m x',
      'GIT_NOGLOB_PATHSPECS=1 git commit -m x',
      'GIT_LITERAL_PATHSPECS=1 git commit -m x',
      'GIT_INDEX_FILE=../alt.idx git merge --continue',
    ]) {
      refused(g(cmd), /GIT_INDEX_FILE|pathspec/i);
    }
    for (const cmd of ['GIT_EDITOR=true git commit --no-edit -m x', 'git -c core.quotepath=false commit -m x', 'git --no-pager commit -m x']) {
      allowed(g(cmd));
    }
  });

  it('refuses git settings that run a program or swap the config on a committing verb (#280 re-review, item 4)', () => {
    for (const cmd of [
      'git -c core.hooksPath=../hooks commit -qm x',
      'git -c CORE.HOOKSPATH=../hooks merge integ',
      'git -c core.fsmonitor=../fsm.sh commit -qm x',
      'HP=../hooks git --config-env=core.hooksPath=HP commit -qm x',
      'git --config-env=core.editor=ED rebase integ',
      'GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.hooksPath GIT_CONFIG_VALUE_0=../hooks git commit -qm x',
      "GIT_CONFIG_PARAMETERS=\"'core.hooksPath'='../hooks'\" git commit -m x",
      'GIT_CONFIG_GLOBAL=../g.cfg git cherry-pick -n integ',
      'GIT_CONFIG=../g.cfg git revert -n HEAD',
      'git -c include.path=../inc.cfg commit -qm x', // round 3, item 3: an included file can set core.hooksPath
      'git -c includeIf.gitdir:C:/x/.path=../inc.cfg merge integ',
      'HOME=../home git commit -m x',
      'XDG_CONFIG_HOME=../cfg git rebase integ',
    ]) {
      refused(g(cmd), /hooksPath|fsmonitor|include|config-env|GIT_CONFIG|HOME/i);
    }
    for (const cmd of ['git -c core.quotepath=false commit -m x', 'HOME=../home git status', 'git -c core.hooksPath=../hooks log -1', 'git -c merge.conflictstyle=diff3 merge integ']) {
      allowed(g(cmd));
    }
  });

  it('refuses a rebase that runs commands or a todo list, whose commits the guard never sees (#280 review, finding 4)', () => {
    for (const cmd of ['git rebase --exec "git commit -qam y" HEAD~1', 'git rebase -x "make" integ', 'git rebase --exec=true integ', 'git rebase -i integ', 'git rebase --interactive integ']) {
      refused(g(cmd), /exec|interactive/);
    }
    for (const cmd of ['git rebase integ', 'git rebase --abort', 'git rebase --skip']) allowed(g(cmd));
  });

  it('refuses an abbreviated or unknown long option on a merge, rebase, cherry-pick or revert (#280 re-review, item 3)', () => {
    for (const cmd of [
      'git rebase --exe "echo y > docs/x.md && git commit -qam y" HEAD~1',
      'git rebase --int integ',
      'git merge --strategy-opt=ours integ',
      'git merge --strat ours integ',
      'git merge --autostash integ',
      'git cherry-pick --no-comm integ',
      'git revert --no-com HEAD',
      'git rebase --strategy-option=theirs integ',
      'git rebase -Xtheirs integ',
      'git rebase --update-refs integ',
    ]) {
      refused(g(cmd), /list|exec|interactive|strategy|-n/);
    }
    for (const cmd of [
      'git merge --no-ff --no-edit -m "merge: --strat in a message" integ',
      'git merge --cleanup=scissors --log integ',
      'git rebase --onto integ HEAD~1',
      'git rebase -q --empty=drop integ',
      'git cherry-pick -n --strategy-option=theirs integ',
      'git revert -n --mainline 1 HEAD',
    ]) {
      allowed(g(cmd));
    }
  });

  it("refuses a commit, merge, cherry-pick, revert or rebase that another shell or xargs runs (owner's ruling, 2026-12-04)", () => {
    for (const cmd of [
      'bash -c "git commit -m x"',
      'sh -c "git merge --no-edit integ"',
      'pwsh -Command "git commit -am x"',
      'powershell -c "git rebase integ"',
      'cmd /c "git commit -am x"',
      'eval "git cherry-pick -n integ"',
      'xargs git commit -m',
    ]) {
      refused(g(cmd), /plain call/);
    }
    for (const cmd of ['bash -c "git status"', 'pwsh -Command "git log --oneline -1"']) allowed(g(cmd));
  });

  it("refuses a script file or inline code that holds a commit, merge, cherry-pick, revert or rebase (owner's ruling, 2026-12-04)", () => {
    const scratch = tmpDir();
    const file = (name, text) => write(scratch, name, text).replaceAll('\\', '/');
    const cases = [
      `bash "${file('commit-all.sh', 'git add -A\ngit commit -qm x\n')}"`,
      `sh "${file('merge.sh', 'set -e\ngit -C . merge --no-edit integ\n')}"`,
      `source "${file('src.sh', 'git rebase integ\n')}"`,
      `pwsh -File "${file('c.ps1', 'git commit -m x\n')}"`,
      `pwsh "${file('d.ps1', 'git revert -n HEAD\n')}"`,
      // A script path starting with `/` is the script, not a /Switch: Git Bash hands pwsh `/tmp/x.ps1` as a Windows path,
      // and Linux paths all start so. Its drive is dropped here so it starts with `/` on Windows too (CI, PR #290).
      `pwsh "${file('d2.ps1', 'git revert -n HEAD\n').replace(/^[A-Za-z]:/, '')}"`,
      `node "${file('e.mjs', "import { execSync } from 'node:child_process';\nexecSync('git commit -qam x');\n")}"`,
      `node "${file('f.mjs', "import { execFileSync } from 'node:child_process';\nexecFileSync('git', ['commit', '-m', 'x']);\n")}"`,
      `python "${file('g.py', "import subprocess\nsubprocess.run(['git', 'cherry-pick', '-n', 'integ'])\n")}"`,
      `"${file('h.sh', 'git commit -qam x\n')}"`,
      `node -e "require('child_process').execSync('git commit -qam x')"`,
      `node --eval "require('child_process').execFileSync('git', ['merge', 'integ'])"`,
      `python3 -c "import subprocess; subprocess.run(['git', 'commit', '-am', 'x'])"`,
    ];
    for (const cmd of cases) refused(g(cmd), /plain call/);
    refused(g(`bash "${scratch.replaceAll('\\', '/')}/missing.sh"`), /could not be read/);
    for (const cmd of [
      `bash "${file('ok.sh', 'git status\nls\n')}"`,
      `node "${file('ok.mjs', "console.log('no git here');\n")}"`,
      `node --test "${file('t.test.mjs', '// a test that commits in a temp repo: git commit -m x\n')}"`,
      'node --version',
      'python -c "print(1)"',
      'npx -y pnpm@12.4.1 test:hooks',
    ]) {
      allowed(g(cmd));
    }
  });

  it('reads only code that runs git in a script, not its comments, prose or test fixtures (#280 re-review, item 1)', () => {
    const repo = path.resolve(HOOKS, '..', '..'); // this checkout: the hooks and their tests are scripts a writer runs
    for (const cmd of [
      'node .claude/hooks/git-guard.mjs android < input.json',
      `echo '{"tool_input":{"command":"git status"}}' | node .claude/hooks/git-guard.mjs android`,
      'node .claude/hooks/pre-commit.mjs < input.json',
      'node .claude/hooks/test/git-guard-area.test.mjs',
    ]) {
      allowed(verdict(cmd, { dir: repo, name: 'setup-writer' }));
    }
    const scratch = tmpDir();
    const file = (name, text) => write(scratch, name, text).replaceAll('\\', '/');
    for (const cmd of [
      `bash "${file('prose.sh', '# then git commit -qam x by hand\necho "run git commit -am x yourself"\necho then git commit it\nWrite-Host git merge next\ngit status\n')}"`,
      `node "${file('prose.mjs', "// execSync('git commit -qam x') would commit\nconst hint = 'git commit -m x';\nconsole.log(hint, ['git', 'merge']);\n")}"`,
      `python "${file('prose.py', "# subprocess.run(['git', 'commit'])\nprint('git commit -m x')\n")}"`,
    ]) {
      allowed(g(cmd));
    }
  });

  it('passes &>/dev/null, node --run, shell options with values, a folder for node, and heredoc scripts it reads (#280 re-review, item 7)', () => {
    const scratch = tmpDir();
    const dir = scratch.replaceAll('\\', '/');
    const file = (name, text) => write(scratch, name, text).replaceAll('\\', '/');
    const ok = file('ok.sh', 'git status\n');
    file('pkg/package.json', '{ "main": "main.mjs" }\n');
    file('pkg/main.mjs', "import { execSync } from 'node:child_process';\nexecSync('git commit -qam x');\n");
    for (const cmd of [
      'git commit -m x &>/dev/null',
      'git commit -m x &>> /dev/null',
      'node --run test:hooks',
      `bash -o pipefail "${ok}"`,
      `bash +O extglob "${ok}"`,
      'node .',
      "python3 <<'PY'\nprint(1)\nPY",
      "python - <<'PY'\nprint(open('docs/x.md').read())\nPY",
      "node <<'EOF'\nconsole.log('git commit -m x')\nEOF",
    ]) {
      allowed(g(cmd));
    }
    for (const cmd of [
      `node "${dir}/pkg"`,
      "python3 <<'PY'\nimport subprocess\nsubprocess.run(['git', 'commit', '-qam', 'x'])\nPY",
      "bash <<'EOF'\ngit commit -qam x\nEOF",
    ]) {
      refused(g(cmd), /plain call/);
    }
    for (const cmd of ['git commit -am x &> docs/x.md', 'git commit -am x &>> docs/x.md']) {
      refused(g(cmd), /redirect/);
    }
  });

  it('reads the right word as the script: clustered -e, valued node options, tsx watch, -Command text, bash -s, wrapped heredocs (#280 round 3, item 1)', () => {
    const dir = tmpDir(); // the folder the commands run in, holding the scripts they name
    write(dir, 'scripts/ok.mjs', "console.log('no git here');\n");
    write(dir, 'scripts/ok.ps1', "Write-Output 'no git here'\n");
    write(dir, 'scripts/ok.sh', 'echo "no commit here"\n');
    write(dir, 'apps/api/src/index.ts', "console.log('api');\n");
    write(dir, 'notes.txt', 'aaa\n');
    write(dir, 'scripts/c.mjs', "import { execSync } from 'node:child_process';\nexecSync('git commit -qam x');\n");
    for (const cmd of [
      'node -pe "1+1"',
      "perl -pe 's/a/b/' notes.txt",
      "perl -ne 'print if /a/' notes.txt",
      "perl -i -pe 's/a/b/' notes.txt",
      "perl -pi -e 's/a/b/' notes.txt",
      'node --disable-warning ExperimentalWarning scripts/ok.mjs',
      'node --unhandled-rejections strict scripts/ok.mjs',
      'node --title api scripts/ok.mjs',
      'npx tsx watch apps/api/src/index.ts',
      'npx -y pnpm@12.4.1 exec tsx watch apps/api/src/index.ts',
      'pwsh -c "node scripts/ok.mjs"',
      'pwsh -NoProfile -Command "node scripts/ok.mjs"',
      'powershell -NoProfile -Command "node scripts/ok.mjs"',
      'pwsh -NoProfile -File scripts/ok.ps1',
      'bash -s -- arg',
      'bash -s -- arg < scripts/ok.sh',
      "bash -c \"python3 <<'PY'\nprint(1)\nPY\n\"",
    ]) {
      allowed(verdict(cmd, { dir, name: 'api' }));
    }
    for (const cmd of [
      `node -pe "require('child_process').execSync('git commit -qam x')"`,
      `perl -ne "system('git commit -qam x')" notes.txt`,
      'node --disable-warning ExperimentalWarning scripts/c.mjs',
      'npx tsx watch scripts/c.mjs',
      'pwsh -c "node scripts/c.mjs"',
      "bash -c \"python3 <<'PY'\nimport subprocess\nsubprocess.run(['git', 'commit', '-qam', 'x'])\nPY\n\"",
    ]) {
      refused(verdict(cmd, { dir, name: 'api' }), /plain call/);
    }
  });

  it('reads no prose after an exec-family import as a call, in linear time (#280 round 3, item 2)', () => {
    const dir = tmpDir();
    const files = {
      'scripts/p1.mjs': "import { execSync } from 'node:child_process';\nconsole.log('Done. Next: git commit -am \"your message\"');\n",
      'scripts/p2.mjs': "import { execSync } from 'node:child_process'\nconst out = execSync('git status --short').toString()\nif (out) console.log('Uncommitted work: run git commit first')\n",
      'scripts/p3.mjs': "import { execFileSync } from 'node:child_process';\nfunction main() {\n  console.log(execFileSync('git', ['log', '-1']).toString());\n}\nconst HELP = 'usage: after this, git merge origin/integ';\nmain();\n",
      'scripts/p4.py': "import subprocess\nprint(subprocess.check_output(['git', 'status']).decode())\nprint('then run: git commit -am x')\n",
      'scripts/p5.mjs': "import { spawnSync } from 'node:child_process';\nconst r = spawnSync('git', ['status'], { encoding: 'utf8' });\nconsole.log('git commit when ready');\n",
      'scripts/many.mjs': "exec\n'a b'\n".repeat(4000),
      'scripts/unclosed.mjs': "exec('a', ".repeat(4000), // calls that never close, each holding all the rest
    };
    for (const [f, body] of Object.entries(files)) write(dir, f, body);
    for (const f of Object.keys(files)) {
      const started = Date.now();
      allowed(verdict(`${f.endsWith('.py') ? 'python' : 'node'} ${f}`, { dir }));
      assert.ok(Date.now() - started < 5000, `${f} took ${Date.now() - started} ms`);
    }
  });

  it("passes a commit whose output PowerShell sends to $null with *>, beside another area's unstaged edit (#280 round 3 with #282)", () => {
    const { wt } = checkouts();
    write(wt, 'apps/android/a.kt', 'a2\n');
    git(wt, 'add', 'apps/android/a.kt');
    write(wt, 'docs/x.md', 'unstaged docs edit\n');
    for (const cmd of ['git commit -m x *> $null', 'git commit -m x *>&1 | Out-Null']) allowed(verdict(cmd, { dir: wt }));
    refused(verdict('git commit -m x *> docs/x.md', { dir: wt }), /redirect/);
  });

  it('reads a script with long runs of git options in linear time (#280 re-review, item 6)', () => {
    const scratch = tmpDir();
    const file = (name, text) => write(scratch, name, text).replaceAll('\\', '/');
    const opts = '--no-x '.repeat(40);
    const sh = file('long.sh', `git ${opts}status\n`.repeat(20));
    const js = file('long.mjs', `import { execSync } from 'node:child_process';\nexecSync('git ${opts}status');\n`);
    for (const cmd of [`bash "${sh}"`, `node "${js}"`]) {
      const started = Date.now();
      allowed(g(cmd));
      assert.ok(Date.now() - started < 5000, `${cmd} took ${Date.now() - started} ms`);
    }
  });

  it('reads the scripts that launchers, perl, python -m and node - run (#280 re-review, item 5)', () => {
    const scratch = tmpDir();
    const dir = scratch.replaceAll('\\', '/');
    const file = (name, text) => write(scratch, name, text).replaceAll('\\', '/');
    const commits = "import { execSync } from 'node:child_process';\nexecSync('git commit -qam x');\n";
    const mjs = file('c.mjs', commits);
    const ts = file('c.ts', commits);
    file('commit_all.py', "import subprocess\nsubprocess.run(['git', 'commit', '-qam', 'x'])\n");
    for (const cmd of [
      `npx tsx "${ts}"`,
      `npx -y pnpm@12.4.1 exec tsx "${ts}"`,
      `pnpm exec tsx "${ts}"`,
      `pnpm exec node "${mjs}"`,
      `env node "${mjs}"`,
      `env FOO=1 node "${mjs}"`,
      `perl -e "system('git commit -qam x')"`,
      `node - < "${mjs}"`,
      `node < "${mjs}"`,
      `cd "${dir}" && python -m commit_all`,
    ]) {
      refused(g(cmd), /plain call/);
    }
    refused(g(`cat "${mjs}" | node -`), /pipe/);
    // PR #290 review, item 1: a subshell piped into a shell feeds it a script just the same.
    for (const cmd of ['(echo "git commit -am x") | sh', `(cat "${mjs}") | node -`, '(cd docs; cat commit.sh) | bash']) refused(g(cmd), /pipe/);
    const ok = file('ok.mjs', "console.log('no git here');\n");
    for (const cmd of [`npx tsx "${ok}"`, `env node "${ok}"`, 'perl -e "print 1"', `node - < "${ok}"`, `cd "${dir}" && python -m pytest -q`, 'npx -y pnpm@12.4.1 test:hooks']) {
      allowed(g(cmd));
    }
  });

  it('covers the forms the review showed working: unknown options, amend, reuse, fixup, and -C into a subfolder (#280 review, item 5)', () => {
    const { wt } = checkouts();
    write(wt, 'apps/android/a.kt', 'a2\n');
    git(wt, 'add', 'apps/android/a.kt');
    write(wt, 'docs/x.md', 'written by a shell\n'); // tracked, changed, not staged
    for (const cmd of ['git commit --mess x', 'git commit --al -m x', 'git -C apps/android commit -am x', 'git -C apps/android commit -m x -- ../../docs/x.md']) {
      refused(verdict(cmd, { dir: wt }), /docs\/x\.md \(docs-writer's\)/);
    }
    for (const cmd of ['git commit --amend --no-edit', 'git commit -C HEAD', 'git commit --fixup HEAD', 'git commit -c HEAD --no-edit', 'git commit -F msg.txt']) {
      allowed(verdict(cmd, { dir: wt }));
    }
  });

  it("passes the commit that ends a merge of the integration branch, whose other areas' files come from that branch", () => {
    const { wt } = conflicted();
    settle(wt, 'merge');
    for (const cmd of ['git commit --no-edit', 'git merge --continue']) allowed(verdict(cmd, { dir: wt }));
    write(wt, 'docs/x.md', 'written by a shell during the merge\n');
    git(wt, 'add', 'docs/x.md');
    for (const cmd of ['git commit --no-edit', 'git merge --continue']) {
      refused(verdict(cmd, { dir: wt }), /docs\/x\.md \(docs-writer's\)/);
    }
  });

  it("refuses a settled merge that drops the merged branch's change to another area's file (#280 review, finding 1)", () => {
    const { wt } = conflicted();
    settle(wt, 'merge');
    git(wt, 'restore', '--source=HEAD', '--staged', '--worktree', 'docs/x.md'); // keeps HEAD's docs/x.md
    for (const cmd of ['git commit --no-edit', 'git merge --continue']) {
      refused(verdict(cmd, { dir: wt }), /docs\/x\.md \(docs-writer's\)/);
    }
  });

  it('passes a second merge of the integration branch, after an earlier one brought its first change', () => {
    const { lead, wt } = conflicted();
    settle(wt, 'merge');
    git(wt, 'commit', '-q', '--no-edit');
    write(lead, 'docs/x.md', 'x v2\n');
    write(lead, 'apps/android/a.kt', 'a integ v2\n');
    git(lead, 'commit', '-qam', 'integ v2');
    write(wt, 'apps/android/a.kt', 'a ticket v2\n');
    git(wt, 'commit', '-qam', 'ticket v2');
    settle(wt, 'merge');
    allowed(verdict('git commit --no-edit', { dir: wt }));
  });

  it("refuses a writer's merge with a strategy option, which settles conflicts by dropping one side's work", () => {
    for (const cmd of ['git merge -s ours integ', 'git merge --strategy=ours integ', 'git merge -X theirs integ', 'git merge -Xours integ', 'git merge --strategy-option ours integ']) {
      refused(g(cmd), /strategy/);
    }
    for (const cmd of ['git merge --no-edit integ', 'git merge --ff-only integ', 'git merge --squash integ']) allowed(g(cmd));
  });

  it("refuses the --continue that ends a cherry-pick bringing another area's file", () => {
    const { wt } = conflicted();
    settle(wt, 'cherry-pick');
    refused(verdict('git cherry-pick --continue', { dir: wt }), /docs\/x\.md \(docs-writer's\)/);
    git(wt, 'restore', '--staged', '--worktree', '--source=HEAD', 'docs/x.md');
    allowed(verdict('git cherry-pick --continue', { dir: wt }));
  });

  it('refuses a cherry-pick or revert that commits by itself; passes the -n form, whose commit is checked (#280 review, finding 2)', () => {
    for (const cmd of [
      'git cherry-pick integ',
      'git cherry-pick -x integ',
      'git revert --no-edit HEAD',
      'git revert HEAD',
      'git cherry-pick -m 1 integ',
      // #280 re-review, item 2: an -X value holding the letter n is no -n.
      'git cherry-pick -Xpatience integ',
      'git revert -Xrenormalize --no-edit HEAD',
    ]) {
      refused(g(cmd), /-n|--no-commit/);
    }
    for (const cmd of [
      'git cherry-pick -n integ',
      'git cherry-pick --no-commit integ',
      'git revert -n HEAD',
      'git revert --no-commit HEAD',
      'git cherry-pick --abort',
      'git cherry-pick --quit',
      'git revert --abort',
      'git cherry-pick -xn integ',
      'git cherry-pick -n -Xpatience integ',
    ]) {
      allowed(g(cmd));
    }
  });

  it('checks the --continue that ends a revert or a rebase, as a commit', () => {
    const { wt } = conflicted();
    assert.notEqual(spawnSync('git', ['rebase', 'integ'], { cwd: wt, windowsHide: true }).status, 0, 'rebase should stop on the conflict');
    write(wt, 'apps/android/a.kt', 'a settled\n');
    git(wt, 'add', 'apps/android/a.kt');
    allowed(verdict('git rebase --continue', { dir: wt }));
    write(wt, 'docs/x.md', 'written by a shell during the rebase\n');
    git(wt, 'add', 'docs/x.md');
    refused(verdict('git rebase --continue', { dir: wt }), /docs\/x\.md \(docs-writer's\)/);
    refused(verdict('git revert --continue', { dir: wt }), /docs\/x\.md \(docs-writer's\)/);
  });
});
