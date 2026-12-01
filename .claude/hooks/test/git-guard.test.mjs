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

/** Run the guard as `role` (none: the every-session registration) on `command`, sent by `tool` from `cwd`. */
function guard(command, { role, tool = 'Bash', cwd = lead, agent = Boolean(role), projectDir = lead } = {}) {
  const input = { tool_name: tool, tool_input: { command }, cwd };
  if (agent) Object.assign(input, { agent_id: 'a1', agent_type: role ?? 'general-purpose' });
  const env = { ...process.env, CLAUDE_PROJECT_DIR: projectDir };
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SCRIPT, ...(role ? [role] : [])], { env, windowsHide: true });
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
    'git merge --abort',
    'git rm --cached a.txt',
  ]) {
    it(`allows: ${cmd}`, () => allowedEverywhere(cmd, {}));
  }

  it("refuses a subagent's discard aimed at the lead's checkout with -C", () =>
    refusedEverywhere(`git -C "${lead}" checkout -- .`, { cwd: wt, agent: true }, /lead's checkout/));

  it("allows a subagent's discard in its own worktree", () => allowedEverywhere('git restore a.txt', { cwd: wt, agent: true }));

  it("protects the lead's own folder too when the lead works outside the project folder", () =>
    refusedEverywhere('git checkout -- a.txt', { cwd: wt, projectDir: mainWt }, /lead's checkout/));
});

const WRITERS = ['clients', 'server', 'setup-writer', 'docs-writer', 'scout'];
const READERS = ['omni-reviewer', 'test-runner', 'live-checker'];

describe('git-guard, writers: commit only on their own ticket branch, in their own worktree; never push', PARALLEL, () => {
  for (const role of WRITERS) {
    it(`${role}: allows a commit in its own worktree and refuses a push`, async () => {
      await allowedEverywhere('git commit -m "feat(x): a change, as a sentence"', { role, cwd: wt });
      await refusedEverywhere('git push origin t1-ticket', { role, cwd: wt }, new RegExp(`\\(${role}\\).*push`));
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

  it('refuses a commit when its worktree is on main', () => refusedEverywhere('git commit -m x', { role: 'server', cwd: mainWt }, /main/));
  it("refuses a commit from the lead's checkout (no worktree of its own)", () =>
    refusedEverywhere('git commit -m x', { role: 'clients', cwd: lead }, /own worktree/));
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
    'git config user.name X',
    'git merge integ',
    'git push origin integ',
    'git restore a.txt',
    'pwsh -c "git reset --hard"',
  ]) {
    it(`refuses: ${cmd}`, () => refusedEverywhere(cmd, { role: 'test-runner', cwd: wt }, /read/));
  }
});

describe('git-guard: fails closed', PARALLEL, () => {
  it('refuses git for a role it does not know', () => refusedEverywhere('git status', { role: 'nobody', cwd: wt }, /nobody/));
  it('lets a command without git through for any role', () => allowedEverywhere('npx -y pnpm@12.4.1 test:hooks', { role: 'nobody', cwd: wt }));
});
