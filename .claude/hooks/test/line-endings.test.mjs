import assert from 'node:assert/strict';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { cleanup, git, hook, makeRepo, run, write } from './_helpers.mjs';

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
    assert.match(out.json.reason, /git checkout HEAD -- docs\/a\.md/);
    assert.match(out.json.reason, /\bEdit\b/);
    assert.doesNotMatch(out.json.reason, /python|byte-preserving/i);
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
