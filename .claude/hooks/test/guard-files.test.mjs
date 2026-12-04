import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { cleanup, decisionOf, git, hook, makeRepo, reasonOf, run, shortPathOf, write } from './_helpers.mjs';

after(cleanup);

const SCRIPT = hook('guard-files.mjs');
const APPLIED = 'supabase/migrations/20261019000100_foundation.sql';
const NEW = 'supabase/migrations/20261030000100_new_thing.sql';

function repoWithApplied() {
  const repo = makeRepo({
    [APPLIED]: 'create table a();\n',
    '.env.example': 'KEY=\n',
    'apps/api/.env.op': 'KEY=op://Projects/x/y\n',
    'docs/x.md': '# x\n',
  });
  git(repo, 'checkout', '-q', '-b', 'feature');
  return repo;
}

const call = (repo, tool_name, tool_input) =>
  run(SCRIPT, { tool_name, tool_input, cwd: repo, hook_event_name: 'PreToolUse' });

describe('guard-files: migrations', () => {
  it('denies a migration path that is a dangling link (the write lands somewhere unknown)', (t) => {
    const repo = repoWithApplied();
    const link = path.join(repo, NEW);
    fs.mkdirSync(path.dirname(link), { recursive: true });
    try {
      fs.symlinkSync(path.join(repo, 'does-not-exist.sql'), link, 'file');
    } catch {
      // no symlink right (plain Windows): a junction to a folder removed afterwards dangles the same way
      try {
        const gone = path.join(repo, 'gone-folder');
        fs.mkdirSync(gone);
        fs.symlinkSync(gone, link, 'junction');
        fs.rmdirSync(gone);
      } catch {
        return t.skip('cannot create links here');
      }
    }
    const r = call(repo, 'Write', { file_path: link, content: 'x' });
    assert.equal(decisionOf(r), 'deny');
    assert.match(reasonOf(r), /link/i);
  });

  it('denies Edit of an applied migration written by its Windows short path', (t) => {
    const repo = repoWithApplied();
    const short = shortPathOf(repo);
    if (!short) return t.skip('no 8.3 short names here');
    const r = call(repo, 'Edit', { file_path: path.join(short, APPLIED), old_string: 'a', new_string: 'b' });
    assert.equal(decisionOf(r), 'deny');
    assert.match(reasonOf(r), /add a new migration/i);
  });

  it('allows a new migration written by its Windows short path', (t) => {
    const repo = repoWithApplied();
    const short = shortPathOf(repo);
    if (!short) return t.skip('no 8.3 short names here');
    const r = call(repo, 'Write', { file_path: path.join(short, NEW), content: 'x' });
    assert.notEqual(decisionOf(r), 'deny');
  });

  it('denies Edit of a migration that exists on main', () => {
    const repo = repoWithApplied();
    const r = call(repo, 'Edit', { file_path: path.join(repo, APPLIED), old_string: 'a', new_string: 'b' });
    assert.equal(decisionOf(r), 'deny');
    assert.match(reasonOf(r), /add a new migration/i);
  });

  it('denies Write over an applied migration', () => {
    const repo = repoWithApplied();
    assert.equal(decisionOf(call(repo, 'Write', { file_path: path.join(repo, APPLIED), content: 'x' })), 'deny');
  });

  it('denies NotebookEdit-style notebook_path on an applied migration', () => {
    const repo = repoWithApplied();
    assert.equal(decisionOf(call(repo, 'NotebookEdit', { notebook_path: path.join(repo, APPLIED) })), 'deny');
  });

  it('denies a relative path resolved against cwd', () => {
    const repo = repoWithApplied();
    assert.equal(decisionOf(call(repo, 'Edit', { file_path: APPLIED })), 'deny');
  });

  it('allows creating or editing a new, unmerged migration', () => {
    const repo = repoWithApplied();
    const p = write(repo, NEW, 'create table b();\n');
    assert.equal(decisionOf(call(repo, 'Write', { file_path: p, content: 'x' })), null);
    assert.equal(decisionOf(call(repo, 'Edit', { file_path: p, old_string: 'b', new_string: 'c' })), null);
    git(repo, 'add', NEW);
    git(repo, 'commit', '-q', '-m', 'new migration on branch');
    assert.equal(decisionOf(call(repo, 'Edit', { file_path: p, old_string: 'b', new_string: 'c' })), null);
  });

  it('allows creating a migration in a directory that does not exist yet', () => {
    const repo = makeRepo({ 'a.txt': 'x\n' });
    const p = path.join(repo, NEW);
    assert.equal(decisionOf(call(repo, 'Write', { file_path: p, content: 'x' })), null);
  });

  it('prefers origin/main over local main', () => {
    const repo = repoWithApplied();
    // local main gains a migration that origin/main does not have
    git(repo, 'checkout', '-q', 'main');
    write(repo, NEW, 'create table b();\n');
    git(repo, 'add', NEW);
    git(repo, 'commit', '-q', '-m', 'local only');
    git(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD~1');
    git(repo, 'checkout', '-q', 'feature');
    assert.equal(decisionOf(call(repo, 'Edit', { file_path: path.join(repo, NEW) })), null);
    assert.equal(decisionOf(call(repo, 'Edit', { file_path: path.join(repo, APPLIED) })), 'deny');
  });

  it('allows with a warning when neither origin/main nor main exists', () => {
    const repo = makeRepo({ [APPLIED]: 'x\n' }, { branch: 'trunk' });
    const r = call(repo, 'Edit', { file_path: path.join(repo, APPLIED) });
    assert.equal(decisionOf(r), null);
    assert.equal(r.status, 0);
    assert.match(r.stderr, /warning/i);
  });

  it('judges the repo the file is in, not cwd', () => {
    const repo = repoWithApplied();
    const other = makeRepo({ 'a.txt': 'x\n' });
    const r = run(SCRIPT, { tool_name: 'Edit', tool_input: { file_path: path.join(repo, APPLIED) }, cwd: other });
    assert.equal(decisionOf(r), 'deny');
  });

  it('allows Read of an applied migration', () => {
    const repo = repoWithApplied();
    assert.equal(decisionOf(call(repo, 'Read', { file_path: path.join(repo, APPLIED) })), null);
  });
});

describe('guard-files: .env files', () => {
  for (const name of ['.env', '.env.local', '.env.staging', 'apps/api/.env', 'apps/mobile/.env.production']) {
    it(`denies Read of ${name}`, () => {
      const repo = repoWithApplied();
      const r = call(repo, 'Read', { file_path: path.join(repo, name) });
      assert.equal(decisionOf(r), 'deny');
      assert.match(reasonOf(r), /\.env\.example|op/);
    });
  }

  it('denies Edit of .env (the Edit result would echo its contents)', () => {
    const repo = repoWithApplied();
    assert.equal(decisionOf(call(repo, 'Edit', { file_path: path.join(repo, '.env.local') })), 'deny');
  });

  for (const name of ['.env.example', '.env.staging.example', 'apps/api/.env.op', 'docs/x.md', 'apps/api/environment.ts']) {
    it(`allows Read of ${name}`, () => {
      const repo = repoWithApplied();
      assert.equal(decisionOf(call(repo, 'Read', { file_path: path.join(repo, name) })), null);
    });
  }

  // #286: the tracked `.env.<anything>.op` reference files hold op:// references only, like .env.op (.gitignore's `!.env.*.op`).
  for (const name of ['apps/desktop/.env.staging.op', '.env.production.op', 'apps/api/.env.local.op']) {
    it(`allows Read, Edit and Grep of the reference file ${name}`, () => {
      const repo = repoWithApplied();
      const file = path.join(repo, name);
      assert.equal(decisionOf(call(repo, 'Read', { file_path: file })), null);
      assert.equal(decisionOf(call(repo, 'Edit', { file_path: file, old_string: 'a', new_string: 'b' })), null);
      assert.equal(decisionOf(call(repo, 'Grep', { pattern: 'KEY', path: file })), null);
    });
  }
  for (const name of ['apps/desktop/.env.staging.op.local', 'apps/desktop/.env.op.staging', '.env.opx']) {
    it(`still denies Read of ${name}, which is no reference file`, () => {
      const repo = repoWithApplied();
      assert.equal(decisionOf(call(repo, 'Read', { file_path: path.join(repo, name) })), 'deny');
    });
  }
});

describe('guard-files: Grep and .env files', () => {
  for (const name of ['.env', '.env.local', 'apps/api/.env', 'apps/mobile/.env.production']) {
    it(`denies Grep with path ${name}`, () => {
      const repo = repoWithApplied();
      for (const output_mode of ['content', 'count', 'files_with_matches']) {
        const r = call(repo, 'Grep', { pattern: 'KEY', path: path.join(repo, name), output_mode });
        assert.equal(decisionOf(r), 'deny');
        assert.match(reasonOf(r), /\.env\.example|op/);
      }
    });
  }

  for (const glob of ['.env*', '*.env', '**/.env.local', '.env', '**/.env.*', '{.env,.env.local}', '*.{ts,env}']) {
    it(`denies Grep over a directory with glob ${glob}`, () => {
      const repo = repoWithApplied();
      for (const output_mode of ['content', 'count', 'files_with_matches']) {
        assert.equal(decisionOf(call(repo, 'Grep', { pattern: 'KEY', path: repo, glob, output_mode })), 'deny');
      }
    });
  }

  it('denies Grep with a targeting glob when no path is given (cwd)', () => {
    const repo = repoWithApplied();
    assert.equal(decisionOf(call(repo, 'Grep', { pattern: 'KEY', glob: '.env*', output_mode: 'content' })), 'deny');
  });

  for (const name of ['.env.example', '.env.staging.example', 'apps/api/.env.op', 'docs/x.md']) {
    it(`allows Grep with path ${name}`, () => {
      const repo = repoWithApplied();
      assert.equal(decisionOf(call(repo, 'Grep', { pattern: 'KEY', path: path.join(repo, name), output_mode: 'content' })), null);
    });
  }

  for (const glob of ['*.ts', '**/*.md', '.env.example', '.env.*.example', 'src/**/*.{ts,tsx}', '!.env']) {
    it(`allows Grep over a directory with glob ${glob}`, () => {
      const repo = repoWithApplied();
      assert.equal(decisionOf(call(repo, 'Grep', { pattern: 'KEY', path: repo, glob, output_mode: 'content' })), null);
    });
  }

  it('allows Grep without a glob or with a plain directory', () => {
    const repo = repoWithApplied();
    assert.equal(decisionOf(call(repo, 'Grep', { pattern: 'KEY' })), null);
    assert.equal(decisionOf(call(repo, 'Grep', { pattern: 'KEY', path: path.join(repo, 'docs') })), null);
  });
});

describe('guard-files: robustness', () => {
  it('ignores input without a path', () => {
    const r = run(SCRIPT, { tool_name: 'Read', tool_input: {}, cwd: process.cwd() });
    assert.equal(r.status, 0);
    assert.equal(r.stdout, '');
  });
  // The owner's ruling (2026-12-04): a payload it cannot read is refused (fail-closed.test.mjs holds the other forms).
  it('refuses garbage stdin without crashing', () => {
    const r = run(SCRIPT, 'not json');
    assert.equal(r.status, 0);
    assert.equal(decisionOf(r), 'deny');
  });
});
