import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { cleanup, decisionOf, git, hook, makeRepo, run, tmpDir, write } from './_helpers.mjs';

after(cleanup);

const SCRIPT = hook('line-endings.mjs');
const crlf = (s) => s.replaceAll('\n', '\r\n');

function repo() {
  return makeRepo({
    'docs/a.md': crlf('# a\n\nline one\nline two\n'),
    'docs/data.json': crlf('{\n  "a": 1\n}\n'),
    'apps/x.ts': crlf('export {};\n'),
  });
}

const after_ = (cwd, file, tool_name = 'Edit') =>
  run(SCRIPT, { tool_name, tool_input: { file_path: path.join(cwd, file) }, tool_response: {}, cwd, hook_event_name: 'PostToolUse' });

describe('line-endings', () => {
  it('blocks a tracked CRLF .md rewritten with LF', () => {
    const r = repo();
    write(r, 'docs/a.md', '# a\n\nline one\nline two changed\n');
    const out = after_(r, 'docs/a.md', 'Write');
    assert.equal(out.json?.decision, 'block');
    assert.match(out.json.reason, /docs\/a\.md/);
    assert.match(out.json.reason, /line endings/);
    // #293: Edit and Write are the one docs edit route; the way back is git's copy, then the change again with Edit.
    assert.match(out.json.reason, /git diff --ignore-cr-at-eol -- docs\/a\.md/);
    assert.match(out.json.reason, /\bEdit\b/);
    assert.doesNotMatch(out.json.reason, /python|byte-preserving/i);
  });

  // The advised way back must work for whoever is blocked: git-guard refuses a working-tree checkout or restore in the
  // lead's checkout, so advice a writer could follow in its worktree left the lead with no route (#291 fix pass).
  describe('the way back it advises', () => {
    const SHELLS = ['Bash', 'PowerShell'];
    const lead = repo();
    const wt = path.join(tmpDir(), 'wt');
    git(lead, 'worktree', 'add', '-q', '-b', 't1-docs', wt);
    const advised = (cwd) => {
      write(cwd, 'docs/a.md', '# a\n\nline one\nline two changed\n');
      const reason = after_(cwd, 'docs/a.md', 'Write').json?.reason ?? '';
      // The command that takes the file back: the backticked one that writes docs/a.md.
      return [...reason.matchAll(/`([^`]+)`/g)].map((m) => m[1]).find((c) => c.startsWith('git ') && c.includes('docs/a.md') && !c.startsWith('git diff'));
    };
    const verdict = (guard, input, args = []) => {
      const r = run(hook(guard), input, { env: { CLAUDE_PROJECT_DIR: lead }, args });
      return decisionOf(r) ?? (r.status === 0 ? 'allow' : `exit ${r.status}: ${r.stderr}`);
    };

    it('passes git-guard and guard-bash for the lead in its own checkout', () => {
      const cmd = advised(lead);
      assert.ok(cmd, 'no take-back command in the block message');
      for (const tool_name of SHELLS) {
        const input = { tool_name, tool_input: { command: cmd }, cwd: lead };
        assert.equal(verdict('git-guard.mjs', input), 'allow', `${tool_name}: ${cmd}`);
        assert.equal(verdict('guard-bash.mjs', input), 'allow', `${tool_name}: ${cmd}`);
      }
    });

    it('passes git-guard (unnamed and named) and guard-bash for a writer in its worktree', () => {
      const cmd = advised(wt);
      assert.ok(cmd, 'no take-back command in the block message');
      for (const tool_name of SHELLS) {
        const input = { tool_name, tool_input: { command: cmd }, cwd: wt, agent_id: 'a1', agent_type: 'docs-writer' };
        assert.equal(verdict('git-guard.mjs', input), 'allow', `${tool_name}: ${cmd}`);
        assert.equal(verdict('git-guard.mjs', input, ['docs-writer']), 'allow', `${tool_name} (docs-writer): ${cmd}`);
        assert.equal(verdict('guard-bash.mjs', input), 'allow', `${tool_name}: ${cmd}`);
      }
    });

    it("takes the file back to HEAD's bytes when run from the repo root", () => {
      const r = repo();
      const cmd = advised(r);
      assert.ok(cmd, 'no take-back command in the block message');
      const ran = spawnSync('bash', ['-c', cmd], { cwd: r, encoding: 'utf8', windowsHide: true });
      assert.equal(ran.status, 0, ran.stderr);
      const head = spawnSync('git', ['cat-file', 'blob', 'HEAD:docs/a.md'], { cwd: r, windowsHide: true }).stdout;
      assert.deepEqual(fs.readFileSync(path.join(r, 'docs/a.md')), head);
    });
  });

  it('blocks a tracked CRLF .json rewritten with LF', () => {
    const r = repo();
    write(r, 'docs/data.json', '{\n  "a": 2\n}\n');
    assert.equal(after_(r, 'docs/data.json').json?.decision, 'block');
  });

  it('blocks a pure line-ending flip with no content change', () => {
    const r = repo();
    write(r, 'docs/a.md', '# a\n\nline one\nline two\n');
    assert.equal(after_(r, 'docs/a.md').json?.decision, 'block');
  });

  it('does nothing when CRLF is kept', () => {
    const r = repo();
    write(r, 'docs/a.md', crlf('# a\n\nline one\nline two changed\n'));
    const out = after_(r, 'docs/a.md');
    assert.equal(out.stdout, '');
    assert.equal(out.status, 0);
  });

  it('does nothing for an untracked new .md', () => {
    const r = repo();
    write(r, 'docs/new.md', '# new\nlf only\n');
    assert.equal(after_(r, 'docs/new.md').stdout, '');
  });

  it('does nothing for an LF file that stays LF', () => {
    const r = makeRepo({ 'docs/lf.md': '# a\nb\n' });
    write(r, 'docs/lf.md', '# a\nb\nc\n');
    assert.equal(after_(r, 'docs/lf.md').stdout, '');
  });

  it('does nothing for other extensions', () => {
    const r = repo();
    write(r, 'apps/x.ts', 'export {};\n');
    assert.equal(after_(r, 'apps/x.ts').stdout, '');
  });

  it('does nothing when the file is outside any git repo or missing', () => {
    const r = repo();
    assert.equal(after_(r, 'docs/missing.md').stdout, '');
    assert.equal(run(SCRIPT, { tool_name: 'Edit', tool_input: {}, cwd: r }).stdout, '');
  });

  it('judges a staged file against HEAD too', () => {
    const r = repo();
    write(r, 'docs/a.md', '# a\n\nline one\nline two changed\n');
    git(r, 'add', 'docs/a.md');
    assert.equal(after_(r, 'docs/a.md').json?.decision, 'block');
  });
});
