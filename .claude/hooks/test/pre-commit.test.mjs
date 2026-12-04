import assert from 'node:assert/strict';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import {
  cleanup, decisionOf, fakeAwsKey, git, gitleaksAvailable, hook, makeRepo, manifestFor, pathWithoutGitleaks,
  reasonOf, run, tmpDir, write,
} from './_helpers.mjs';

after(cleanup);

const SCRIPT = hook('pre-commit.mjs');
const NO_SCAN = { CLAUDE_HOOK_SKIP_GITLEAKS: '1' }; // manifest tests do not need the scanner
const hasGitleaks = gitleaksAvailable();

/** A repo whose FILE_MANIFEST.json matches docs/a.md and package.json at HEAD. */
function manifestRepo() {
  const repo = makeRepo({ 'docs/a.md': '# a\n', 'package.json': '{"name":"x"}\n', 'apps/x.ts': 'export {};\n' });
  write(repo, 'FILE_MANIFEST.json', manifestFor(repo, ['docs/a.md', 'package.json']));
  git(repo, 'add', 'FILE_MANIFEST.json');
  git(repo, 'commit', '-q', '-m', 'manifest');
  return repo;
}

const commit = (cwd, command, { tool_name = 'Bash', env = NO_SCAN } = {}) =>
  run(SCRIPT, { tool_name, tool_input: { command }, cwd, hook_event_name: 'PreToolUse' }, { env });

describe('pre-commit: manifest', () => {
  it('denies when a staged listed file no longer matches its manifest entry', () => {
    const repo = manifestRepo();
    write(repo, 'docs/a.md', '# a changed\n');
    git(repo, 'add', 'docs/a.md');
    const r = commit(repo, 'git commit -m x');
    assert.equal(decisionOf(r), 'deny');
    assert.match(reasonOf(r), /docs\/a\.md/);
    assert.match(reasonOf(r), /node scripts\/update-manifest\.mjs/);
  });

  it('allows when the staged hashes match the staged manifest', () => {
    const repo = manifestRepo();
    write(repo, 'docs/a.md', '# a changed\n');
    write(repo, 'FILE_MANIFEST.json', manifestFor(repo, ['docs/a.md', 'package.json']));
    git(repo, 'add', 'docs/a.md', 'FILE_MANIFEST.json');
    assert.equal(decisionOf(commit(repo, 'git commit -m x')), null);
  });

  it('denies when the manifest was updated in the work tree but not staged', () => {
    const repo = manifestRepo();
    write(repo, 'docs/a.md', '# a changed\n');
    git(repo, 'add', 'docs/a.md');
    write(repo, 'FILE_MANIFEST.json', manifestFor(repo, ['docs/a.md', 'package.json']));
    const r = commit(repo, 'git commit -m x');
    assert.equal(decisionOf(r), 'deny');
    assert.match(reasonOf(r), /git add FILE_MANIFEST\.json/);
  });

  it('denies a new staged docs file that is missing from the manifest', () => {
    const repo = manifestRepo();
    write(repo, 'docs/b.md', '# b\n');
    git(repo, 'add', 'docs/b.md');
    const r = commit(repo, 'git commit -m x');
    assert.equal(decisionOf(r), 'deny');
    assert.match(reasonOf(r), /docs\/b\.md/);
  });

  it('does not check the manifest for a code-only commit', () => {
    const repo = manifestRepo();
    write(repo, 'docs/a.md', '# stale on disk, not staged\n');
    write(repo, 'apps/y.ts', 'export const y = 1;\n');
    write(repo, 'apps/x.ts', 'export const x = 2;\n');
    git(repo, 'add', 'apps/y.ts', 'apps/x.ts');
    assert.equal(decisionOf(commit(repo, 'git commit -m x')), null);
  });

  it('allows a code commit whose manifest entry is stale (code is outside the manifest check)', () => {
    const repo = makeRepo({ 'docs/a.md': '# a\n', 'package.json': '{"name":"x"}\n', 'apps/api/src/app.ts': 'export const a = 1;\n' });
    write(repo, 'FILE_MANIFEST.json', manifestFor(repo, ['docs/a.md', 'package.json', 'apps/api/src/app.ts']));
    git(repo, 'add', 'FILE_MANIFEST.json');
    git(repo, 'commit', '-q', '-m', 'manifest');
    write(repo, 'apps/api/src/app.ts', 'export const a = 2;\n');
    write(repo, 'package.json', '{"name":"y"}\n');
    git(repo, 'add', 'apps/api/src/app.ts', 'package.json');
    assert.equal(decisionOf(commit(repo, 'git commit -m x')), null);
  });

  it('denies a stale root-level markdown entry', () => {
    const repo = makeRepo({ 'AGENTS.md': '# agents\n', 'docs/a.md': '# a\n' });
    write(repo, 'FILE_MANIFEST.json', manifestFor(repo, ['AGENTS.md', 'docs/a.md']));
    git(repo, 'add', 'FILE_MANIFEST.json');
    git(repo, 'commit', '-q', '-m', 'manifest');
    write(repo, 'AGENTS.md', '# agents changed\n');
    git(repo, 'add', 'AGENTS.md');
    const r = commit(repo, 'git commit -m x');
    assert.equal(decisionOf(r), 'deny');
    assert.match(reasonOf(r), /AGENTS\.md/);
  });

  it('allows a repo without any manifest', () => {
    const repo = makeRepo({ 'docs/a.md': '# a\n' });
    write(repo, 'docs/b.md', '# b\n');
    git(repo, 'add', 'docs/b.md');
    assert.equal(decisionOf(commit(repo, 'git commit -m x')), null);
  });

  it('ignores commands that are not commits', () => {
    const repo = manifestRepo();
    write(repo, 'docs/a.md', '# a changed\n');
    git(repo, 'add', 'docs/a.md');
    assert.equal(decisionOf(commit(repo, 'git status')), null);
    assert.equal(decisionOf(commit(repo, 'echo "git commit later"')), null);
  });

  it('handles a heredoc commit message', () => {
    const repo = manifestRepo();
    write(repo, 'docs/a.md', '# a changed\n');
    git(repo, 'add', 'docs/a.md');
    const r = commit(repo, "git commit -m \"$(cat <<'EOF'\nfeat: x && y\n\nbody\nEOF\n)\"");
    assert.equal(decisionOf(r), 'deny');
  });

  it('works for PowerShell commands', () => {
    const repo = manifestRepo();
    write(repo, 'docs/a.md', '# a changed\n');
    git(repo, 'add', 'docs/a.md');
    assert.equal(decisionOf(commit(repo, 'git commit -m x', { tool_name: 'PowerShell' })), 'deny');
  });

  it('works for a commit run by the Monitor tool (review fix pass #251, A9)', () => {
    const repo = manifestRepo();
    write(repo, 'docs/a.md', '# a changed\n');
    git(repo, 'add', 'docs/a.md');
    assert.equal(decisionOf(commit(repo, 'git commit -m x', { tool_name: 'Monitor' })), 'deny');
  });
});

describe('pre-commit: target repo', () => {
  it('scans the worktree named by a leading cd, not the session checkout', () => {
    const repo = manifestRepo();
    const wt = path.join(tmpDir('hookwt-'), 'wt');
    git(repo, 'worktree', 'add', '-q', '-b', 'wt-branch', wt);
    write(wt, 'docs/a.md', '# changed in the worktree\n');
    git(wt, 'add', 'docs/a.md');
    // session cwd is the clean main checkout
    const r = commit(repo, `cd "${wt.replaceAll('\\', '/')}" && git commit -m x`);
    assert.equal(decisionOf(r), 'deny');
    assert.match(reasonOf(r), /docs\/a\.md/);
    // the same commit with no cd looks at the clean checkout
    assert.equal(decisionOf(commit(repo, 'git commit -m x')), null);
    // quoted and backslash forms
    assert.equal(decisionOf(commit(repo, `cd "${wt}" && git commit -m x`)), 'deny');
    assert.equal(decisionOf(commit(repo, `git -C "${wt}" commit -m x`)), 'deny');
  });

  it('accepts Git Bash /c/... paths on Windows', { skip: process.platform !== 'win32' && 'Windows-only path form' }, () => {
    const repo = manifestRepo();
    const wt = path.join(tmpDir('hookwt-'), 'wt');
    git(repo, 'worktree', 'add', '-q', '-b', 'wt2', wt);
    write(wt, 'docs/a.md', '# changed\n');
    git(wt, 'add', 'docs/a.md');
    const posix = '/' + wt[0].toLowerCase() + wt.slice(2).replaceAll('\\', '/');
    assert.equal(decisionOf(commit(repo, `cd "${posix}" && git commit -m x`)), 'deny');
  });

  it('refuses a commit in a folder it cannot know, rather than judge the session checkout (PR #290 review, item 3)', () => {
    const repo = manifestRepo(); // clean: judged in its place, every commit here would pass
    for (const cmd of ['cd ~ && git commit -m x', 'cd $X && git commit -m x', 'cd - && git commit -am x', 'cd C:/Users/Home Office/x && git commit -m x']) {
      const r = commit(repo, cmd);
      assert.equal(decisionOf(r), 'deny', cmd);
      assert.match(reasonOf(r), /cannot know/, cmd);
    }
    // A folder named after the unknown one is known again; a commit with nothing unknown is judged as before.
    assert.equal(decisionOf(commit(repo, `cd ~ && git -C "${repo.replaceAll('\\', '/')}" commit -m x`)), null);
    assert.equal(decisionOf(commit(repo, 'git commit -m x')), null);
  });
});

describe('pre-commit: forms that commit more than the index', () => {
  function dirty() {
    const repo = manifestRepo();
    write(repo, 'docs/a.md', '# modified but not staged\n');
    return repo;
  }

  it('git commit -a includes tracked unstaged changes', () => {
    const repo = dirty();
    const r = commit(repo, 'git commit -a -m x');
    assert.equal(decisionOf(r), 'deny');
    assert.match(reasonOf(r), /docs\/a\.md/);
  });

  for (const cmd of ['git commit -am x', 'git commit --all -m x', 'git commit -sa -m x']) {
    it(`${cmd} is treated as -a`, () => {
      assert.equal(decisionOf(commit(dirty(), cmd)), 'deny');
    });
  }

  it('git commit without -a ignores unstaged changes', () => {
    assert.equal(decisionOf(commit(dirty(), 'git commit -m x')), null);
    assert.equal(decisionOf(commit(dirty(), 'git commit -m "mentions -a and docs/a.md"')), null);
  });

  it('git commit <paths> includes those tracked paths', () => {
    const repo = dirty();
    assert.equal(decisionOf(commit(repo, 'git commit -m x docs/a.md')), 'deny');
    assert.equal(decisionOf(commit(repo, 'git commit -m x -- docs/a.md')), 'deny');
    assert.equal(decisionOf(commit(repo, 'git commit -m x apps/x.ts')), null);
  });

  it('git add <paths> && git commit sees the files the add would stage', () => {
    const repo = dirty();
    assert.equal(decisionOf(commit(repo, 'git add docs/a.md && git commit -m x')), 'deny');
    assert.equal(decisionOf(commit(repo, 'git add apps/x.ts && git commit -m x')), null);
    write(repo, 'docs/new.md', '# new\n');
    assert.equal(decisionOf(commit(repo, 'git add -A && git commit -m x')), 'deny');
  });

  it('does not touch the real index while simulating', () => {
    const repo = dirty();
    commit(repo, 'git commit -a -m x');
    assert.equal(git(repo, 'diff', '--cached', '--name-only').trim(), '');
  });
});

describe('pre-commit: secrets', () => {
  it('denies a staged secret', { skip: !hasGitleaks && 'gitleaks is not installed on this machine' }, () => {
    const repo = manifestRepo();
    write(repo, 'apps/config.ts', `export const key = "${fakeAwsKey()}";\n`);
    git(repo, 'add', 'apps/config.ts');
    const r = commit(repo, 'git commit -m x', { env: {} });
    assert.equal(decisionOf(r), 'deny');
    assert.match(reasonOf(r), /gitleaks|secret/i);
    assert.ok(!reasonOf(r).includes(fakeAwsKey()), 'the secret must not be echoed');
  });

  it('allows a clean commit', { skip: !hasGitleaks && 'gitleaks is not installed on this machine' }, () => {
    const repo = manifestRepo();
    write(repo, 'apps/clean.ts', 'export const a = 1;\n');
    git(repo, 'add', 'apps/clean.ts');
    assert.equal(decisionOf(commit(repo, 'git commit -m x', { env: {} })), null);
  });

  it('fails closed with the install command when gitleaks is missing', () => {
    const repo = manifestRepo();
    write(repo, 'apps/clean.ts', 'export const a = 1;\n');
    git(repo, 'add', 'apps/clean.ts');
    const r = commit(repo, 'git commit -m x', {
      env: { ...pathWithoutGitleaks(), CLAUDE_HOOK_NO_GITLEAKS_FALLBACK: '1' },
    });
    assert.equal(decisionOf(r), 'deny');
    assert.match(reasonOf(r), /winget install Gitleaks\.Gitleaks/);
  });
});

describe('pre-commit: robustness', () => {
  // It fails closed, so a payload it cannot read is refused rather than let through unchecked (#286; fail-closed.test.mjs).
  it('refuses garbage stdin with a reason instead of crashing', () => {
    const r = run(SCRIPT, null, { env: NO_SCAN, stdin: 'not json' });
    assert.equal(r.status, 0);
    assert.equal(decisionOf(r), 'deny');
  });
});
