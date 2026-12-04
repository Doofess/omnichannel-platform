// The hooks registered to fail closed refuse a payload they cannot read (#286), and a call they crash judging: either
// would otherwise judge nothing and let the tool call through.
import assert from 'node:assert/strict';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cleanup, decisionOf, hook, makeRepo, reasonOf, run } from './_helpers.mjs';

after(cleanup);

const DIRECT = [
  ['git-guard.mjs (every session)', 'git-guard.mjs', []],
  ['git-guard.mjs (a writer)', 'git-guard.mjs', ['setup-writer']],
  ['agent-scope.mjs', 'agent-scope.mjs', ['setup-writer']],
  ['pre-commit.mjs', 'pre-commit.mjs', []],
  // The owner's ruling (2026-12-04): the shell and file guards refuse a payload they cannot read, too.
  ['guard-bash.mjs', 'guard-bash.mjs', []],
  ['guard-files.mjs', 'guard-files.mjs', []],
];
// [label, script run, its args, the guard's file]: each guard run directly and as its registrations run it, through
// load-guard.mjs (#300).
const HOOKS = DIRECT.flatMap(([label, script, args]) => [
  [label, script, args, script],
  [`${label} through load-guard.mjs`, 'load-guard.mjs', [script.replace(/\.mjs$/, ''), ...args], script],
]);

const BAD = [
  ['an empty payload', ''],
  ['a blank payload', ' \n'],
  ['cut-off JSON', '{"tool_name":"Bash","tool_input":{"command":"git pu'],
  ['JSON that is not an object', '"git push"'],
  ['JSON null', 'null'],
  ['a payload with no tool_input', '{"tool_name":"Bash","cwd":"."}'],
  ['a tool_input that is not an object', '{"tool_name":"Bash","tool_input":"git push"}'],
];

describe('fail-closed hooks refuse a payload they cannot read', () => {
  for (const [label, script, args] of HOOKS) {
    for (const [what, stdin] of BAD) {
      it(`${label} refuses ${what}`, () => {
        const r = run(hook(script), null, { args, stdin });
        assert.equal(decisionOf(r), 'deny');
        assert.match(reasonOf(r), /payload/i);
      });
    }
  }
});

// The owner's ruling (2026-12-04): a guard that crashes while judging a readable payload refuses the call, too. The
// test-owned preload makes every tool_input field read throw, so no real bug in a guard is needed to crash it.
describe('fail-closed hooks refuse a readable payload whose judging crashes', () => {
  const repo = makeRepo({ '.claude/x.md': 'x\n' });
  const probe = pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), '_crash-probe.mjs')).href;
  for (const [label, script, args, guard] of HOOKS) {
    for (const tool_name of ['Bash', 'Edit']) {
      it(`${label} refuses a ${tool_name} call it crashes on, naming the crash`, () => {
        const input = { tool_name, tool_input: { command: 'git status', file_path: path.join(repo, '.claude/x.md') }, cwd: repo };
        const r = run(hook(script), input, { args, cwd: repo, env: { NODE_OPTIONS: `--import=${probe}` } });
        assert.equal(decisionOf(r), 'deny', r.stderr);
        assert.match(reasonOf(r), /crash/i);
        assert.ok(reasonOf(r).includes(guard), reasonOf(r));
      });
    }
  }
});

describe('fail-closed hooks still pass a well-formed payload', () => {
  const repo = makeRepo({ '.claude/x.md': 'x\n' });
  const allowed = [
    ['git-guard.mjs (every session)', 'git-guard.mjs', [], { tool_name: 'Bash', tool_input: { command: 'git status' }, cwd: repo }],
    ['git-guard.mjs (a writer)', 'git-guard.mjs', ['setup-writer'], { tool_name: 'Bash', tool_input: { command: 'git status' }, cwd: repo }],
    ['agent-scope.mjs', 'agent-scope.mjs', ['setup-writer'], { tool_name: 'Edit', tool_input: { file_path: path.join(repo, '.claude/x.md') }, cwd: repo }],
    ['pre-commit.mjs', 'pre-commit.mjs', [], { tool_name: 'Bash', tool_input: { command: 'git status' }, cwd: repo }],
    ['guard-bash.mjs', 'guard-bash.mjs', [], { tool_name: 'Bash', tool_input: { command: 'git status' }, cwd: repo }],
    ['guard-files.mjs', 'guard-files.mjs', [], { tool_name: 'Read', tool_input: { file_path: path.join(repo, '.claude/x.md') }, cwd: repo }],
  ];
  for (const [label, script, args, input] of allowed) {
    it(`${label} passes an ordinary call`, () => {
      const r = run(hook(script), input, { args, cwd: repo });
      assert.equal(decisionOf(r), null, reasonOf(r));
    });
    it(`${label} through load-guard.mjs passes an ordinary call`, () => {
      const r = run(hook('load-guard.mjs'), input, { args: [script.replace(/\.mjs$/, ''), ...args], cwd: repo });
      assert.equal(decisionOf(r), null, reasonOf(r));
    });
  }
});
