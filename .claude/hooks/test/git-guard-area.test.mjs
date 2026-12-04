// git-guard's area check at commit (#280): a writer's commit may record only files in its own area (agent-areas.mjs).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { cleanup, decisionOf, git, hook, makeRepo, reasonOf, run, tmpDir, write } from './_helpers.mjs';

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

/** The guard's verdict on `command`, run as `role` (none: the every-session registration) from `cwd`. */
function guard(command, { role, cwd, lead }) {
  const input = { tool_name: 'Bash', tool_input: { command }, cwd };
  if (role) Object.assign(input, { agent_id: 'a1', agent_type: role });
  const r = run(SCRIPT, input, { args: role ? [role] : [], env: { CLAUDE_PROJECT_DIR: lead } });
  return { decision: decisionOf(r), reason: reasonOf(r), stderr: r.stderr };
}

const refused = (r, ...why) => {
  assert.equal(r.decision, 'deny', `should be refused (${r.stderr})`);
  for (const w of why) assert.match(r.reason, w);
};
const allowed = (r) => assert.equal(r.decision, null, `should pass, got: ${r.reason}${r.stderr}`);

describe('git-guard, writers: a commit records only files in the writer\'s area', () => {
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

  it('refuses -a, -am and --all when a tracked file outside the area changed; passes the plain commit beside it', () => {
    const { lead, wt } = checkouts();
    write(wt, 'apps/android/a.kt', 'a2\n');
    git(wt, 'add', 'apps/android/a.kt');
    write(wt, 'apps/desktop/b.ts', 'written by a shell\n'); // tracked, changed, not staged
    allowed(guard('git commit -m x', { role: 'android', cwd: wt, lead }));
    for (const cmd of ['git commit -am x', 'git commit -a -m x', 'git commit --all -m x', 'git commit -qam x']) {
      refused(guard(cmd, { role: 'android', cwd: wt, lead }), /apps\/desktop\/b\.ts/, /windows/);
    }
  });

  it('refuses a commit of a pathspec outside the area; passes an in-area pathspec while that file stays changed', () => {
    const { lead, wt } = checkouts();
    write(wt, 'apps/android/a.kt', 'a2\n');
    write(wt, 'docs/x.md', 'written by a shell\n');
    allowed(guard('git commit -m x apps/android/a.kt', { role: 'android', cwd: wt, lead }));
    allowed(guard('git commit -m x -- apps/android', { role: 'android', cwd: wt, lead }));
    for (const cmd of ['git commit -m x docs/x.md', 'git commit -m x -- docs', 'git commit -i -m x docs/x.md', 'git commit -m "docs/x.md" .']) {
      refused(guard(cmd, { role: 'android', cwd: wt, lead }), /docs\/x\.md/, /docs-writer/);
    }
  });

  it("passes the generated output an area owns, and refuses it to the area around it", () => {
    const { lead, wt } = checkouts();
    write(wt, 'apps/android/app/src/main/kotlin/dev/omni/pilot/strings/Generated.kt', 'g2\n');
    write(wt, 'apps/android/app/src/main/kotlin/dev/omni/pilot/api/model/M.kt', 'm2\n');
    write(wt, 'FILE_MANIFEST.json', '{"n":2}\n');
    allowed(guard('git commit -m x apps/android/app/src/main/kotlin/dev/omni/pilot/strings/Generated.kt FILE_MANIFEST.json', { role: 'windows', cwd: wt, lead }));
    allowed(guard('git commit -m x apps/android/app/src/main/kotlin/dev/omni/pilot/api/model FILE_MANIFEST.json', { role: 'api', cwd: wt, lead }));
    refused(guard('git commit -am x', { role: 'android', cwd: wt, lead }), /strings\/Generated\.kt \(windows's\)/, /model\/M\.kt \(api's\)/);
  });

  it("passes docs-writer's script edit inside docs/, and refuses its script edit outside", () => {
    const { lead, wt } = checkouts();
    write(wt, 'docs/x.md', 'edited by a script\n');
    write(wt, 'docs/new.md', 'new\n');
    git(wt, 'add', '-A');
    allowed(guard('git commit -m x', { role: 'docs-writer', cwd: wt, lead }));
    write(wt, 'scripts/s.mjs', 'edited by a script\n');
    git(wt, 'add', '-A');
    refused(guard('git commit -m x', { role: 'docs-writer', cwd: wt, lead }), /scripts\/s\.mjs \(setup-writer's\)/);
  });

  it('refuses a commit after another step in the same command, which could change what it records; passes a leading cd', () => {
    const { lead, wt } = checkouts();
    write(wt, 'apps/android/a.kt', 'a2\n');
    git(wt, 'add', 'apps/android/a.kt');
    write(wt, 'docs/x.md', 'written by a shell\n');
    for (const cmd of [
      'git add docs/x.md && git commit -m x',
      'git add docs/x.md; git commit -m x',
      'echo y > docs/x.md && git commit -m x',
      'bash -c "git add -A && git commit -m x"',
    ]) {
      refused(guard(cmd, { role: 'android', cwd: wt, lead }), /call of its own/);
    }
    for (const cmd of [`cd "${wt}" && git commit -m x`, 'git commit -m x && git log --oneline -1', 'bash -c "git commit -m x"']) {
      allowed(guard(cmd, { role: 'android', cwd: wt, lead }));
    }
  });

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

  it("passes the commit that ends a merge of the integration branch, whose other areas' files come from that branch", () => {
    const { lead, wt } = conflicted();
    settle(wt, 'merge');
    for (const cmd of ['git commit --no-edit', 'git merge --continue']) allowed(guard(cmd, { role: 'android', cwd: wt, lead }));
    write(wt, 'docs/x.md', 'written by a shell during the merge\n');
    git(wt, 'add', 'docs/x.md');
    for (const cmd of ['git commit --no-edit', 'git merge --continue']) {
      refused(guard(cmd, { role: 'android', cwd: wt, lead }), /docs\/x\.md \(docs-writer's\)/);
    }
  });

  it('refuses the --continue that ends a cherry-pick bringing another area\'s file', () => {
    const { lead, wt } = conflicted();
    settle(wt, 'cherry-pick');
    refused(guard('git cherry-pick --continue', { role: 'android', cwd: wt, lead }), /docs\/x\.md \(docs-writer's\)/);
    git(wt, 'restore', '--staged', '--worktree', '--source=HEAD', 'docs/x.md');
    allowed(guard('git cherry-pick --continue', { role: 'android', cwd: wt, lead }));
  });

  it('leaves the merger and the lead unaffected', () => {
    const { lead } = checkouts();
    write(lead, 'docs/x.md', 'x2\n');
    write(lead, 'apps/android/a.kt', 'a2\n');
    git(lead, 'add', '-A');
    allowed(guard('git commit -m x', { role: 'merger', cwd: lead, lead }));
    allowed(guard('git commit -am x', { cwd: lead, lead }));
  });
});
