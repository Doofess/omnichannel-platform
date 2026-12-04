import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { cleanup, git, hook, makeRepo, tmpDir, write } from './_helpers.mjs';

after(cleanup);

const SCRIPT = hook('git-guard.mjs');
const SHELLS = ['Bash', 'PowerShell', 'Monitor'];

// The lead's checkout on the integration branch `integ`, with a ticket branch checked out in a writer's worktree.
let lead;
let wt;
let mainWt;
before(() => {
  lead = makeRepo({ 'a.txt': 'a\n', 'docs/b.md': 'b\n' });
  git(lead, 'branch', 'other');
  wt = path.join(tmpDir(), 'wt');
  git(lead, 'worktree', 'add', '-q', '-b', 't1-ticket', wt);
  git(lead, 'checkout', '-q', '-b', 'integ');
  write(lead, 'a.txt', 'lead edit\n'); // uncommitted work in the lead's checkout
  mainWt = path.join(tmpDir(), 'main-wt');
  git(lead, 'worktree', 'add', '-q', mainWt, 'main');
});

/**
 * Run the guard as `role` (none: the every-session registration) on `command`, sent by `tool` from `cwd`. `unnamed`:
 * the every-session registration on `role`'s payload, as settings.json runs it beside the agent file's named one.
 */
function guard(command, { role, tool = 'Bash', cwd = lead, agent = Boolean(role), projectDir = lead, unnamed = false } = {}) {
  const input = { tool_name: tool, tool_input: { command }, cwd };
  if (agent) Object.assign(input, { agent_id: 'a1', agent_type: role ?? 'general-purpose' });
  const env = { ...process.env, CLAUDE_PROJECT_DIR: projectDir };
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SCRIPT, ...(role && !unnamed ? [role] : [])], { env, windowsHide: true });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', reject);
    child.on('close', (status) => {
      let json = null;
      try {
        json = stdout.trim() ? JSON.parse(stdout) : null;
      } catch {
        /* leave null */
      }
      const out = json?.hookSpecificOutput ?? {};
      resolve({ status, decision: out.permissionDecision ?? null, reason: out.permissionDecisionReason ?? '', stderr });
    });
    child.stdin.end(JSON.stringify(input));
  });
}

/** Assert `command` is refused on every shell tool, with a reason matching `why`. */
async function refusedEverywhere(command, opts, why) {
  const results = await Promise.all(SHELLS.map((tool) => guard(command, { ...opts, tool })));
  results.forEach((r, i) => {
    assert.equal(r.decision, 'deny', `${SHELLS[i]}: ${command} should be refused (${r.stderr})`);
    if (why) assert.match(r.reason, why, `${SHELLS[i]}: ${command}`);
  });
}

/** Assert `command` passes on every shell tool. */
async function allowedEverywhere(command, opts) {
  const results = await Promise.all(SHELLS.map((tool) => guard(command, { ...opts, tool })));
  results.forEach((r, i) => {
    assert.equal(r.decision, null, `${SHELLS[i]}: ${command} should pass, got: ${r.reason}${r.stderr}`);
    assert.equal(r.status, 0, `${SHELLS[i]}: ${command} exit`);
  });
}

// Each case spawns the hook once per shell tool; cases run side by side to keep the suite quick.
const PARALLEL = { concurrency: 8 };

describe('git-guard, every session: no force push', PARALLEL, () => {
  for (const cmd of [
    'git push --force origin integ',
    'git push -f',
    'git push -uf origin integ',
    'git push --force-with-lease origin integ',
    'git push origin +integ',
    'git push --mirror',
    'cd docs && git push --force',
    'bash -c "git push --force"',
    'echo integ | xargs git push -f origin',
  ]) {
    it(`refuses: ${cmd}`, () => refusedEverywhere(cmd, {}, /force/i));
  }
  for (const cmd of ['git push origin integ', 'git push -u origin integ', 'git status', 'git commit -m "never git push --force"', 'npx -y pnpm@12.4.1 test:hooks']) {
    it(`allows: ${cmd}`, () => allowedEverywhere(cmd, {}));
  }
});

describe('git-guard, every session: no global or system git config writes', PARALLEL, () => {
  for (const cmd of [
    'git config --global user.name X',
    'git config --system core.autocrlf false',
    'git config --global --unset user.name',
    'git config set --global user.name X',
    'git config --global -e',
  ]) {
    it(`refuses: ${cmd}`, () => refusedEverywhere(cmd, {}, /global|system/i));
  }
  for (const cmd of [
    'git config --global --get user.name',
    'git config --global user.name',
    'git config --global --list',
    'git config get --global user.name',
    'git config --global --type bool core.autocrlf',
    'git config user.name X',
  ]) {
    it(`allows: ${cmd}`, () => allowedEverywhere(cmd, {}));
  }
});

describe("git-guard, every session: no discards in the lead's checkout", PARALLEL, () => {
  for (const cmd of [
    'git checkout -- a.txt',
    'git checkout .',
    'git checkout a.txt',
    'git checkout -f other',
    'git restore a.txt',
    'git restore -SW a.txt',
    'git reset --hard',
    'git reset --merge HEAD~1',
    'git clean -fd',
    'git stash',
    'git stash push -m wip',
    'git stash drop',
    'git switch --discard-changes other',
    'git rm -f a.txt',
    'git rm -rf docs',
    'cd docs && git checkout -- .',
  ]) {
    it(`refuses: ${cmd}`, () => refusedEverywhere(cmd, {}, /lead's checkout/));
  }
  for (const cmd of [
    'git restore --staged a.txt',
    'git reset HEAD a.txt',
    'git reset --soft HEAD~1',
    'git clean -n',
    'git stash list',
    'git switch other',
    'git checkout other',
    'git checkout -b fresh',
    'git rm --cached a.txt',
    // PR #240 round-2 finding 7: with --cached, rm touches only the index, forced or not.
    'git rm --cached -f a.txt',
    'git rm -f --cached a.txt',
  ]) {
    it(`allows: ${cmd}`, () => allowedEverywhere(cmd, {}));
  }

  it("refuses a subagent's discard aimed at the lead's checkout with -C", () =>
    refusedEverywhere(`git -C "${lead}" checkout -- .`, { cwd: wt, agent: true }, /lead's checkout/));

  it("allows a subagent's discard in its own worktree", () => allowedEverywhere('git restore a.txt', { cwd: wt, agent: true }));

  it("protects the lead's own folder too when the lead works outside the project folder", () =>
    refusedEverywhere('git checkout -- a.txt', { cwd: wt, projectDir: mainWt }, /lead's checkout/));
});

const WRITERS = ['android', 'windows', 'api', 'database', 'setup-writer', 'docs-writer', 'scout'];
const READERS = ['omni-reviewer', 'test-runner', 'live-checker'];

describe('git-guard, writers: commit only on their own ticket branch, in their own worktree; never push', PARALLEL, () => {
  for (const role of WRITERS) {
    it(`${role}: allows a commit and a new branch in its own worktree; refuses a push, main, another branch and another checkout`, async () => {
      await allowedEverywhere('git commit -m "feat(x): a change, as a sentence"', { role, cwd: wt });
      await allowedEverywhere('git switch -c t9-next', { role, cwd: wt });
      await refusedEverywhere('git push origin t1-ticket', { role, cwd: wt }, new RegExp(`\\(${role}\\).*push`));
      await refusedEverywhere('git switch main', { role, cwd: wt }, new RegExp(`\\(${role}\\).*main`));
      await refusedEverywhere('git switch other', { role, cwd: wt }, new RegExp(`\\(${role}\\).*other`));
      await refusedEverywhere(`git -C "${lead}" commit -m x`, { role, cwd: wt }, new RegExp(`\\(${role}\\).*own worktree`));
    });
  }
  const allowed = [
    'git status',
    'git log --oneline -3',
    'git diff integ...HEAD',
    'git add -A',
    'git commit --amend --no-edit',
    'git switch -c t2-next',
    'git checkout -b t3-next integ',
    'git merge --ff-only integ',
    'git restore a.txt',
    'git reset --hard integ',
    'git rebase integ',
    'git rm a.txt',
    'git mv a.txt c.txt',
    'git update-index --chmod=+x a.txt',
    'git fetch origin',
    'git branch',
    'git branch --show-current',
    'git branch t4-next',
    'git config --get user.name',
    'git stash list',
    'git worktree list',
  ];
  for (const cmd of allowed) it(`allows in its own worktree: ${cmd}`, () => allowedEverywhere(cmd, { role: 'setup-writer', cwd: wt }));
  const refused = [
    ['git push', /push/],
    ['git push -u origin t1-ticket', /push/],
    ['bash -c "git push origin t1-ticket"', /push/],
    [`git -C "${lead}" commit -m x`, /own worktree/],
    [`git -C "${mainWt}" commit -m x`, /own worktree/],
    ['git switch main', /main/],
    ['git checkout master', /main/],
    ['git branch -D other', /branch/],
    ['git branch -f other HEAD', /branch/],
    ['git config user.name X', /config/],
    ['git stash push -m wip', /stash/],
    ['git tag v1', /tag/],
    ['git worktree add ../x', /worktree/],
    ['git pull', /pull/],
    ['git clean -fdx', /clean/],
    ['git ci -m x', /ci/],
  ];
  for (const [cmd, why] of refused) it(`refuses: ${cmd}`, () => refusedEverywhere(cmd, { role: 'setup-writer', cwd: wt }, why));

  it('refuses a commit when its worktree is on main', () => refusedEverywhere('git commit -m x', { role: 'database', cwd: mainWt }, /main/));
  it("refuses a commit from the lead's checkout (no worktree of its own)", () =>
    refusedEverywhere('git commit -m x', { role: 'api', cwd: lead }, /own worktree/));
});

describe('git-guard, merger: merges into the integration branch and pushes only it', PARALLEL, () => {
  const allowed = [
    'git status -sb',
    'git merge --no-ff t1-ticket',
    'git merge --abort',
    'git add -A',
    'git commit --no-edit',
    'git push origin integ',
    'git push -u origin integ',
    'git fetch origin',
    'git show :2:FILE_MANIFEST.json',
    'git diff --name-only --diff-filter=U',
  ];
  for (const cmd of allowed) it(`allows on the integration branch: ${cmd}`, () => allowedEverywhere(cmd, { role: 'merger' }));
  const refused = [
    ['git push origin main', /push/],
    ['git push origin other', /push/],
    ['git push origin integ:main', /push/],
    ['git push origin +integ', /force/],
    ['git push --force origin integ', /force/],
    ['git push upstream integ', /push/],
    ['git push', /push/],
    ['git rebase main', /rebase/],
    ['git reset --hard', /reset/],
    ['git switch main', /switch/],
    ['git checkout main', /checkout/],
    ['git branch -d t1-ticket', /branch/],
    ['git worktree remove x', /worktree/],
    ['git cherry-pick abc123', /cherry-pick/],
    ['git tag v1', /tag/],
  ];
  for (const [cmd, why] of refused) it(`refuses: ${cmd}`, () => refusedEverywhere(cmd, { role: 'merger' }, why));

  for (const cmd of ['git merge t1-ticket', 'git commit --no-edit', 'git push origin main']) {
    it(`refuses on main: ${cmd}`, () => refusedEverywhere(cmd, { role: 'merger', cwd: mainWt }, /main/));
  }
});

describe('git-guard, read-only roles: git reads only', PARALLEL, () => {
  for (const role of READERS) {
    it(`${role}: allows git log and refuses git commit`, async () => {
      await allowedEverywhere('git log --oneline -5', { role, cwd: wt });
      await refusedEverywhere('git commit -m x', { role, cwd: wt }, new RegExp(`\\(${role}\\).*read`));
    });
  }
  const allowed = [
    'git status',
    'git diff integ...t1-ticket',
    'git show HEAD',
    'git branch -a',
    'git branch --contains HEAD',
    'git tag',
    'git tag -l "v*"',
    // PR #240 round-2 finding 6: the options that imply --list take an operand, and stay reads.
    'git tag --contains HEAD',
    'git tag --contains=HEAD',
    'git tag --no-contains HEAD',
    'git tag --points-at HEAD',
    'git tag --merged integ',
    'git tag --no-merged integ',
    'git tag --sort refname',
    'git tag --sort=-v:refname --merged integ "v*"',
    'git stash list',
    'git config --get user.name',
    'git worktree list',
    'git rev-parse HEAD',
    'git ls-files',
    'git grep -n foo',
    'git blame a.txt',
    'git reflog',
  ];
  for (const cmd of allowed) it(`allows: ${cmd}`, () => allowedEverywhere(cmd, { role: 'omni-reviewer', cwd: wt }));
  for (const cmd of [
    'git add a.txt',
    'git fetch origin',
    'git checkout other',
    'git switch other',
    'git stash',
    'git branch new-one',
    'git tag v1',
    'git tag -d v1 --contains x',
    'git tag --contains x -fa v1',
    'git tag --sort=refname v9', // --sort does not imply --list, so git creates v9
    'git config user.name X',
    'git merge integ',
    'git push origin integ',
    'git restore a.txt',
    'pwsh -c "git reset --hard"',
  ]) {
    it(`refuses: ${cmd}`, () => refusedEverywhere(cmd, { role: 'test-runner', cwd: wt }, /read/));
  }
});

describe('git-guard: ( and ) bound a subshell, so its git is judged in the folder it runs in (review fix pass #251, A2)', PARALLEL, () => {
  it("refuses a writer's commit in a subshell that cds to the lead's checkout", () =>
    refusedEverywhere(`(cd "${lead}" && git commit -am x)`, { role: 'android', cwd: wt }, /own worktree/));
  it("refuses the merger's merge in a subshell that cds to a checkout on main", () =>
    refusedEverywhere(`(cd "${mainWt}" && git merge --no-ff t1-ticket)`, { role: 'merger' }, /main/));
  it("refuses the lead's discard in a subshell that cds to a subfolder", () =>
    refusedEverywhere('(cd docs && git reset --hard)', {}, /lead's checkout/));
  it('refuses a forced push in parentheses', () => refusedEverywhere('(git push --force origin integ)', {}, /force/));
  it("judges git after the subshell closes in the outer folder again (the lead's checkout)", () =>
    refusedEverywhere(`(cd "${wt}") ; git reset --hard`, {}, /lead's checkout/));
  it("lets a writer's subshell commit in its own worktree through", () =>
    allowedEverywhere(`(cd "${wt}" && git commit -m x)`, { role: 'android', cwd: wt }));
});

describe('git-guard, every session: the main checkout is always protected (review fix pass #251, A4)', PARALLEL, () => {
  // `lead` is the main checkout; here the lead works in the linked worktree `mainWt`.
  it("refuses the lead's discard aimed at the main checkout from its own worktree", () =>
    refusedEverywhere(`git -C "${lead}" checkout -- a.txt`, { cwd: mainWt, projectDir: mainWt }, /main checkout|lead's checkout/));
  it("refuses a subagent's discard aimed at the main checkout", () =>
    refusedEverywhere(`git -C "${lead}" reset --hard`, { cwd: wt, agent: true, projectDir: mainWt }, /main checkout|lead's checkout/));
  it("still lets a subagent discard in its own worktree", () =>
    allowedEverywhere('git restore a.txt', { cwd: wt, agent: true, projectDir: mainWt }));
});

describe('git-guard, writers: switch only to a branch they create or the one their worktree started on (A5)', PARALLEL, () => {
  // A worktree made as worktree-create.mjs makes it: folder <name>, branch worktree-<name>; the writer then makes its ticket branch.
  let hookWt;
  before(() => {
    hookWt = path.join(tmpDir(), 'agent-w5');
    git(lead, 'worktree', 'add', '-q', '-b', 'worktree-agent-w5', hookWt, 'integ');
    git(hookWt, 'switch', '-q', '-c', 't5-ticket');
  });
  for (const cmd of ['git switch worktree-agent-w5', 'git checkout worktree-agent-w5', 'git switch -c t5-more', 'git checkout -b t5-other']) {
    it(`allows: ${cmd}`, () => allowedEverywhere(cmd, { role: 'android', cwd: hookWt }));
  }
  for (const [cmd, why] of [
    ['git switch integ', /integ/],
    ['git checkout other', /other/],
    ['git switch -C other', /-C|reset/],
    ['git checkout -B integ', /-B|reset/],
    ['git switch --force-create other', /reset/],
    ['git switch --ignore-other-worktrees integ', /ignore-other-worktrees/],
    ['git checkout --ignore-other-worktrees -b t5-x', /ignore-other-worktrees/],
    ['git switch --detach', /detach|branch/],
    ['git checkout HEAD~1', /HEAD~1/],
  ]) {
    it(`refuses: ${cmd}`, () => refusedEverywhere(cmd, { role: 'android', cwd: hookWt }, why));
  }
});

describe('git-guard, merger: no merge strategy options; conflicts go back to the builder (A6)', PARALLEL, () => {
  for (const cmd of [
    'git merge -X ours --no-ff t1-ticket',
    'git merge -Xtheirs t1-ticket',
    'git merge --strategy-option=ours t1-ticket',
    'git merge -s ours t1-ticket',
    'git merge --strategy=ours t1-ticket',
    'git merge --strategy ort t1-ticket',
  ]) {
    it(`refuses: ${cmd}`, () => refusedEverywhere(cmd, { role: 'merger' }, /strateg/));
  }
});

describe("git-guard, writers: a fetch takes no refspec (A7)", PARALLEL, () => {
  for (const cmd of ['git fetch', 'git fetch origin', 'git fetch --prune origin', 'git fetch -q --all']) {
    it(`allows: ${cmd}`, () => allowedEverywhere(cmd, { role: 'windows', cwd: wt }));
  }
  for (const cmd of ['git fetch . +HEAD:refs/heads/x', 'git fetch origin main:main', 'git fetch origin +main', 'git fetch origin main', 'git fetch --refmap=x origin']) {
    it(`refuses: ${cmd}`, () => refusedEverywhere(cmd, { role: 'windows', cwd: wt }, /fetch/));
  }
});

describe('git-guard, merger: a fetch takes no refspec either (A7)', PARALLEL, () => {
  for (const cmd of ['git fetch', 'git fetch origin', 'git fetch --prune origin']) {
    it(`allows: ${cmd}`, () => allowedEverywhere(cmd, { role: 'merger' }));
  }
  for (const cmd of ['git fetch . +HEAD:refs/heads/main', 'git fetch origin main:main', 'git fetch origin +integ']) {
    it(`refuses: ${cmd}`, () => refusedEverywhere(cmd, { role: 'merger' }, /fetch/));
  }
});

describe('git-guard: false refusals end (A8)', PARALLEL, () => {
  it("allows the lead's git checkout - (back to the previous branch)", () => allowedEverywhere('git checkout -', {}));
  it("allows the lead's git checkout @{-1}", () => allowedEverywhere('git checkout @{-1}', {}));
  it("allows the lead's git checkout - in a checkout with no previous branch (git refuses it then; it discards nothing)", () =>
    allowedEverywhere('git checkout -', { cwd: mainWt, projectDir: mainWt }));
  for (const cmd of ['git symbolic-ref --short HEAD', 'git symbolic-ref -q HEAD']) {
    it(`allows a read-only role's ${cmd}`, () => allowedEverywhere(cmd, { role: 'omni-reviewer', cwd: wt }));
  }
  for (const cmd of ['git symbolic-ref HEAD refs/heads/other', 'git symbolic-ref -d HEAD']) {
    it(`refuses a read-only role's ${cmd}`, () => refusedEverywhere(cmd, { role: 'omni-reviewer', cwd: wt }, /read/));
  }
  for (const cmd of ['git checkout main -- a.txt', 'git checkout integ -- docs/b.md']) {
    it(`allows a writer's file restore in its own worktree: ${cmd}`, () => allowedEverywhere(cmd, { role: 'windows', cwd: wt }));
  }
  it("still refuses a writer's file restore aimed at the lead's checkout", () =>
    refusedEverywhere(`git -C "${lead}" checkout main -- a.txt`, { role: 'windows', cwd: wt }, /lead's checkout|own worktree/));
});

describe('git-guard: fails closed', PARALLEL, () => {
  it('refuses git for a role it does not know', () => refusedEverywhere('git status', { role: 'nobody', cwd: wt }, /nobody/));
  for (const role of ['clients', 'server']) {
    it(`refuses git for the retired ${role} builder`, () => refusedEverywhere('git status', { role, cwd: wt }, new RegExp(`${role}.*no git role`)));
  }
  it('lets a command without git through for any role', () => allowedEverywhere('npx -y pnpm@12.4.1 test:hooks', { role: 'nobody', cwd: wt }));
});

describe('git-guard: --git-dir, --work-tree and GIT_DIR/GIT_WORK_TREE point git at another checkout (PR #240 review, finding 1)', PARALLEL, () => {
  let outside; // a folder in no repo, as in the review's probe
  before(() => {
    outside = tmpDir();
  });
  const gd = () => `"${lead}/.git"`;
  for (const cmd of [
    () => `git --work-tree="${lead}" --git-dir=${gd()} reset --hard`,
    () => `git --work-tree "${lead}" --git-dir ${gd()} checkout -- a.txt`,
    () => `GIT_DIR=${gd()} GIT_WORK_TREE="${lead}" git reset --hard`,
    () => `env GIT_DIR=${gd()} GIT_WORK_TREE="${lead}" git clean -fd`,
    () => `git -c core.worktree="${lead}" --git-dir=${gd()} restore a.txt`,
    () => `$env:GIT_DIR = ${gd()}; $env:GIT_WORK_TREE = "${lead}"; git reset --hard`,
    () => `export GIT_DIR=${gd()} GIT_WORK_TREE="${lead}" && git stash`,
    () => `GIT_DIR=${gd()} GIT_WORK_TREE="${lead}" bash -c "git reset --hard"`,
  ]) {
    it(`refuses a discard from outside any repo: ${cmd.toString().replace(/^\(\) => /, '')}`, () => refusedEverywhere(cmd(), { cwd: outside, agent: true }, /--git-dir|--work-tree|GIT_DIR/));
  }
  it("refuses a writer's commit aimed at the main checkout with --git-dir and --work-tree", () =>
    refusedEverywhere(`git --git-dir=${gd()} --work-tree="${lead}" commit -m x`, { role: 'setup-writer', cwd: wt }, /--git-dir|--work-tree/));
  it("refuses a writer's commit with a GIT_DIR prefix", () =>
    refusedEverywhere(`GIT_DIR=${gd()} git commit -m x`, { role: 'android', cwd: wt }, /GIT_DIR/));
  it("refuses the merger's commit from the integration branch aimed at the checkout on main", () =>
    refusedEverywhere(`git --git-dir="${lead}/.git/worktrees/main-wt" --work-tree="${mainWt}" commit -m x`, { role: 'merger' }, /--git-dir/));
  for (const [cmd, opts] of [
    [() => `git --git-dir=${gd()} log --oneline -1`, {}],
    [() => `git --git-dir=${gd()} log --oneline -1`, { role: 'setup-writer' }],
    [() => 'git -c core.quotepath=false status', { role: 'setup-writer' }],
    [() => 'git commit -m "never set GIT_DIR=x or --git-dir"', { role: 'setup-writer' }],
  ]) {
    it(`allows: ${cmd.toString().replace(/^\(\) => /, '')} (${opts.role ?? 'every session'})`, () => allowedEverywhere(cmd(), { ...opts, cwd: opts.role ? wt : outside }));
  }
});

describe('git-guard, every session: worktree remove --force, checkout-index -f and read-tree -u --reset discard (PR #240 review, finding 4)', PARALLEL, () => {
  // The checkout a forced removal deletes is its path operand, not the folder git runs in, so it is refused anywhere.
  it("refuses a subagent's forced removal of the main checkout's worktree from its own worktree", () =>
    refusedEverywhere(`git worktree remove --force "${mainWt}"`, { cwd: wt, agent: true }, /worktree remove/));
  for (const cmd of ['git worktree remove -f ../x', 'git worktree remove -ff ../x', 'git worktree remove --force --force ../x', 'git worktree remove ../x --force']) {
    it(`refuses: ${cmd}`, () => refusedEverywhere(cmd, {}, /worktree remove/));
  }
  for (const cmd of ['git checkout-index -a -f', 'git checkout-index --force --all', 'git checkout-index -fa', 'git read-tree -u --reset HEAD', 'git read-tree --reset -u HEAD']) {
    it(`refuses in the lead's checkout: ${cmd}`, () => refusedEverywhere(cmd, {}, /lead's checkout/));
  }
  for (const cmd of ['git worktree remove ../x', 'git worktree list', 'git worktree prune', 'git checkout-index -a', 'git read-tree --reset HEAD', 'git read-tree -m -u HEAD']) {
    it(`allows: ${cmd}`, () => allowedEverywhere(cmd, {}));
  }
  it("allows a subagent's forced checkout-index in its own worktree", () => allowedEverywhere('git checkout-index -a -f', { cwd: wt, agent: true }));
});

describe('git-guard: a cd after a keyword, Push-Location and popd move git too (#274, item 1)', PARALLEL, () => {
  const sub = { cwd: wt, agent: true }; // a subagent in its worktree, aiming at the lead's checkout
  for (const cmd of [
    () => `Push-Location "${lead}"; git reset --hard`,
    () => `if [ -d "${lead}" ]; then cd "${lead}" && git reset --hard; fi`,
    () => `while true; do cd "${lead}"; git reset --hard; break; done`,
    () => `{ cd "${lead}"; git reset --hard; }`,
    () => `true || ! cd "${lead}"; git reset --hard`,
    () => `if (Test-Path x) { cd "${lead}"; git reset --hard }`,
    () => `if (Test-Path x) { } else { Set-Location "${lead}"; git reset --hard }`,
    () => `cmd /c "cd /d \\"${lead}\\" && git reset --hard"`,
  ]) {
    it(`refuses: ${cmd.toString().replace(/^\(\) => /, '')}`, () => refusedEverywhere(cmd(), sub, /lead's checkout/));
  }
  it("refuses the android writer's Push-Location to the lead's checkout and commit", () =>
    refusedEverywhere(`Push-Location "${lead}"; git commit -m x`, { role: 'android', cwd: wt }, /own worktree/));
  for (const cmd of [
    () => `pushd "${wt}" && popd && git reset --hard`,
    () => `Push-Location "${wt}"; Pop-Location; git reset --hard`,
  ]) {
    it(`refuses, back in the lead's checkout after the pop: ${cmd.toString().replace(/^\(\) => /, '')}`, () => refusedEverywhere(cmd(), {}, /lead's checkout/));
  }
  for (const cmd of [
    () => `Push-Location "${wt}"; git commit -m x`,
    // An add, since a writer's commit after another step (`[ -d docs ]`) is refused (#280).
    () => `if [ -d docs ]; then cd "${wt}" && git add a.txt; fi`,
  ]) {
    it(`allows a writer in its own worktree: ${cmd.toString().replace(/^\(\) => /, '')}`, () => allowedEverywhere(cmd(), { role: 'android', cwd: wt }));
  }
  it('allows a subagent back in its own worktree after the pop', () =>
    allowedEverywhere(`Push-Location "${lead}"; Pop-Location; git reset --hard`, sub));
});

describe('git-guard: a cd to a folder it cannot resolve makes git writes there refused (#274, item 1)', PARALLEL, () => {
  const sub = { cwd: wt, agent: true };
  for (const cmd of [
    'cd ~ && git reset --hard',
    'cd ~/x && git reset --hard',
    'cd - && git reset --hard',
    'cd && git reset --hard',
    'cd "$CHECKOUT" && git reset --hard',
    'cd ${CHECKOUT}/x && git clean -fd',
    'Set-Location $env:CHECKOUT; git reset --hard',
    'cd %CHECKOUT% && git reset --hard',
    'popd && git reset --hard',
    'cd ~ && git -C sub reset --hard',
    'bash -c "cd ~ && git reset --hard"',
  ]) {
    it(`refuses: ${cmd}`, () => refusedEverywhere(cmd, sub, /cannot resolve/));
  }
  for (const [cmd, role] of [
    ['cd "$CHECKOUT" && git commit -m x', 'android'],
    ['cd ~ && git add -A', 'setup-writer'],
    ['cd "$CHECKOUT" && git merge --no-ff t1-ticket', 'merger'],
  ]) {
    it(`refuses ${role}: ${cmd}`, () => refusedEverywhere(cmd, { role, cwd: role === 'merger' ? lead : wt }, /cannot resolve/));
  }
  for (const [cmd, opts] of [
    ['cd ~ && git status', sub],
    ['cd "$CHECKOUT" && git log --oneline -1', { role: 'android', cwd: wt }],
    [`cd ~ && git -C "${wt}" reset --hard`, sub],
    [`cd "$X"; cd "${wt}"; git commit -m x`, { role: 'android', cwd: wt }],
  ]) {
    it(`allows: ${cmd} (${opts.role ?? 'subagent'})`, () => allowedEverywhere(cmd, opts));
  }
});

describe('git-guard: an unquoted spaced cd is named in the reason, and `*>` is a redirect (#282, review round 3)', PARALLEL, () => {
  it('names a cd whose folder has a space and no quotes when it refuses', () =>
    refusedEverywhere(`cd ${path.join(wt, 'sub folder')} && git add a.txt`, { role: 'android', cwd: wt }, /a `cd` whose folder has a space and no quotes/));
  for (const cmd of [
    () => `cd "${wt}" *> $null; git add a.txt`,
    () => `cd "${wt}" *>&1; git add a.txt`,
    // Git Bash's backslash-escaped space keeps the folder one word.
    () => `cd ${wt.replaceAll('\\', '/').replaceAll(' ', '\\ ')} && git add a.txt`,
  ]) {
    it(`allows a writer: ${cmd.toString().replace(/^\(\) => /, '')}`, () => allowedEverywhere(cmd(), { role: 'android', cwd: wt }));
  }
});

describe("git-guard, every session: the --abort forms discard in the lead's checkout (#274, item 2)", PARALLEL, () => {
  for (const cmd of ['git merge --abort', 'git rebase --abort', 'git cherry-pick --abort', 'git revert --abort', 'git am --abort']) {
    it(`refuses: ${cmd}`, () => refusedEverywhere(cmd, {}, /--abort.*lead's checkout/));
    it(`allows a subagent's ${cmd} in its own worktree`, () => allowedEverywhere(cmd, { cwd: wt, agent: true }));
  }
  for (const cmd of ['git merge --continue', 'git rebase --continue', 'git cherry-pick --continue', 'git merge other']) {
    it(`allows: ${cmd}`, () => allowedEverywhere(cmd, {}));
  }
  it("keeps the merger's own merge --abort in the checkout it merges in", () => allowedEverywhere('git merge --abort', { role: 'merger' }));
  // settings.json's unnamed registration and the merger's named one both fire on each of its calls (#279 fix pass, item 1).
  it("keeps the merger's merge --abort under both registrations, named and unnamed", async () => {
    await allowedEverywhere('git merge --abort', { role: 'merger' });
    await allowedEverywhere('git merge --abort', { role: 'merger', unnamed: true });
  });
  it("still refuses the merger's other --abort forms under the unnamed registration", () =>
    refusedEverywhere('git rebase --abort', { role: 'merger', unnamed: true }, /--abort.*lead's checkout/));
  it("still refuses another agent's merge --abort in the lead's checkout under the unnamed registration", () =>
    refusedEverywhere('git merge --abort', { role: 'omni-reviewer', unnamed: true }, /--abort.*lead's checkout/));
  it("still refuses the merger's merge --abort in a folder it cannot resolve", () =>
    refusedEverywhere('cd "$X" && git merge --abort', { role: 'merger' }, /cannot resolve/));
});

// PR #290 review round 2, item 1: --skip resets the work tree as --abort does (a hard reset for rebase and am).
describe("git-guard, every session: the --skip forms discard in the lead's checkout (PR #290 review round 2, item 1)", PARALLEL, () => {
  for (const cmd of ['git rebase --skip', 'git cherry-pick --skip', 'git revert --skip', 'git am --skip']) {
    it(`refuses: ${cmd}`, () => refusedEverywhere(cmd, {}, /--skip.*lead's checkout/));
    it(`allows a subagent's ${cmd} in its own worktree`, () => allowedEverywhere(cmd, { cwd: wt, agent: true }));
  }
  for (const cmd of ['git rebase --quit', 'git cherry-pick --quit']) {
    it(`allows: ${cmd}`, () => allowedEverywhere(cmd, {}));
  }
});

describe("git-guard, scout: its agent file's branch step passes (#274, item 3)", PARALLEL, () => {
  // Two calls, as a writer's commit runs in a call of its own (#280).
  it('allows the scout to create its branch from a base, then commit', async () => {
    await allowedEverywhere('git switch -c r1-note integ', { role: 'scout', cwd: wt });
    await allowedEverywhere('git commit -m "docs(research): a note"', { role: 'scout', cwd: wt });
  });
  it('refuses the scout a switch to a branch that already exists', () => refusedEverywhere('git switch other', { role: 'scout', cwd: wt }, /other/));
});

describe("git-guard, every session: a checkout with no operands is not a path checkout (#274, item 4)", PARALLEL, () => {
  for (const cmd of ['git checkout', 'git checkout -q', 'git checkout --detach', 'git checkout --detach -q']) {
    it(`allows in the lead's checkout: ${cmd}`, () => allowedEverywhere(cmd, {}));
  }
  for (const cmd of ['git checkout -f', 'git checkout --force', 'git checkout -fq', 'git checkout --detach -f', 'git checkout --']) {
    it(`refuses in the lead's checkout: ${cmd}`, () => refusedEverywhere(cmd, {}, /lead's checkout/));
  }
});
