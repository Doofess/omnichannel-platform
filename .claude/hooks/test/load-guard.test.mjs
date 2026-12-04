// The guard loader (#300, sim 0029): every guard registration runs load-guard.mjs with the guard's name. A guard that
// fails to load (a merge left conflict markers in it) must not lock every shell, the way out included.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { HOOKS, cleanup, decisionOf, hook, isWin, makeRepo, reasonOf, run } from './_helpers.mjs';

after(cleanup);

const HOOKS_REPO = makeRepo({ 'README.md': 'x\n' });

// A file as a merge with a conflict leaves it. Built here and written only into the temp copies below, never into a
// real hook file: a real one would lock this checkout's shells (sim 0029).
const CONFLICTED = ['// a guard', '<<<<<<< HEAD', "const side = 'ours';", '=======', "const side = 'theirs';", '>>>>>>> t1', ''].join('\n');

/** A temp repo whose .claude/hooks holds a copy of the loader and `broken` (a file name) with conflict markers. */
function brokenCheckout(broken = 'git-guard.mjs') {
  const repo = makeRepo({ 'README.md': 'x\n' });
  const hooks = path.join(repo, '.claude', 'hooks');
  fs.mkdirSync(hooks, { recursive: true });
  fs.copyFileSync(hook('load-guard.mjs'), path.join(hooks, 'load-guard.mjs'));
  fs.writeFileSync(path.join(hooks, broken), CONFLICTED);
  return { repo, loader: path.join(hooks, 'load-guard.mjs') };
}

const bash = (command, cwd) => ({ tool_name: 'Bash', tool_input: { command }, cwd });

describe('the loader, when its guard loads, passes the verdict through unchanged', () => {
  const repo = makeRepo({ '.claude/x.md': 'x\n', 'apps/api/x.ts': 'x\n' });
  const edit = (rel) => ({ tool_name: 'Edit', tool_input: { file_path: path.join(repo, rel) }, cwd: repo });
  // [guard, its args, payload, the verdict the guard gives run directly]. Payload text only, piped on stdin.
  const CASES = [
    ['git-guard', ['setup-writer'], bash('git push', repo), 'deny'],
    ['git-guard', ['setup-writer'], bash('git status', repo), null],
    ['git-guard', [], bash('git push --force origin main', repo), 'deny'],
    ['git-guard', [], bash('git status', repo), null],
    ['guard-bash', [], bash('taskkill /IM node.exe /F', repo), 'deny'],
    ['guard-bash', [], bash('git status', repo), null],
    ['agent-scope', ['setup-writer'], edit('apps/api/x.ts'), 'deny'],
    ['agent-scope', ['setup-writer'], edit('.claude/x.md'), null],
    ['guard-files', [], { tool_name: 'Read', tool_input: { file_path: path.join(repo, '.env') }, cwd: repo }, 'deny'],
    ['guard-files', [], { tool_name: 'Read', tool_input: { file_path: path.join(repo, '.claude/x.md') }, cwd: repo }, null],
    ['pre-commit', [], bash('git status', repo), null],
  ];
  for (const [guard, args, input, verdict] of CASES) {
    it(`${guard}${args.length ? ` (${args.join(' ')})` : ''}: ${verdict ?? 'allow'} on ${input.tool_input.command ?? input.tool_name}`, () => {
      const direct = run(hook(`${guard}.mjs`), input, { args, cwd: repo });
      const loaded = run(hook('load-guard.mjs'), input, { args: [guard, ...args], cwd: repo });
      assert.equal(decisionOf(direct), verdict, reasonOf(direct));
      assert.equal(loaded.stdout, direct.stdout);
      assert.equal(loaded.status, direct.status);
    });
  }
});

describe('the loader fails closed when anything else goes wrong', () => {
  it('refuses even read-only git when the registration names no guard, or a path', () => {
    for (const args of [[], [''], ['../hooks/git-guard'], ['C:/x/git-guard'], ['git-guard.mjs']]) {
      const r = run(hook('load-guard.mjs'), bash('git status', HOOKS_REPO), { args, cwd: HOOKS_REPO });
      assert.equal(decisionOf(r), 'deny', `args ${JSON.stringify(args)}: ${r.stdout} ${r.stderr}`);
    }
  });

  it("drops a guard's output from before it threw, so its one verdict is the loader's", () => {
    const { repo, loader } = brokenCheckout();
    fs.writeFileSync(path.join(repo, '.claude', 'hooks', 'noisy.mjs'), "process.stdout.write('{\"half\":');\nthrow new Error('boom');\n");
    const refused = run(loader, bash('git push', repo), { args: ['noisy'], cwd: repo });
    assert.equal(decisionOf(refused), 'deny', refused.stdout);
    assert.match(reasonOf(refused), /noisy\.mjs.*boom/);
    const passed = run(loader, bash('git status', repo), { args: ['noisy'], cwd: repo });
    assert.equal(passed.stdout, '');
  });

  it('refuses, naming the crash, when it crashes judging the way out', () => {
    const { repo, loader } = brokenCheckout();
    const probe = pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), '_crash-probe.mjs')).href;
    const r = run(loader, bash('git status', repo), { args: ['git-guard'], cwd: repo, env: { NODE_OPTIONS: `--import=${probe}` } });
    assert.equal(decisionOf(r), 'deny', r.stderr);
    assert.match(reasonOf(r), /crash/i);
  });
});

// Config test: it reads the real .claude/settings.json and agent files, so a guard registered straight to its file,
// which a merge could break past any way out, fails here.
describe('every guard registration runs the loader', () => {
  const ROOT = path.resolve(HOOKS, '..', '..');
  const LOADER = '${CLAUDE_PROJECT_DIR}/.claude/hooks/load-guard.mjs';
  /** Is `args` the loader with the name of a guard in .claude/hooks? */
  const viaLoader = (args) => Array.isArray(args) && args[0] === LOADER && /^[a-z][a-z0-9-]*$/.test(args[1] ?? '') && fs.existsSync(path.join(HOOKS, `${args[1]}.mjs`));

  it('in .claude/settings.json', () => {
    const settings = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude', 'settings.json'), 'utf8'));
    const hooks = (settings.hooks?.PreToolUse ?? []).flatMap((group) => group.hooks ?? []);
    assert.ok(hooks.length > 0, 'no PreToolUse hooks found');
    // The pre-merge gate is the user-level skill's Python script, outside .claude/hooks and this loader.
    const direct = hooks.filter((h) => !(h.command === 'node' ? viaLoader(h.args) : !JSON.stringify(h).includes('.claude/hooks')));
    assert.deepEqual(direct, []);
  });

  it("in every agent's frontmatter", () => {
    const AGENTS = path.join(ROOT, '.claude', 'agents');
    const found = [];
    for (const f of fs.readdirSync(AGENTS).filter((n) => n.endsWith('.md'))) {
      const fm = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(fs.readFileSync(path.join(AGENTS, f), 'utf8'))?.[1] ?? '';
      for (const line of fm.split(/\r?\n/).filter((l) => !/^\s*#/.test(l) && l.includes('.claude/hooks'))) {
        const args = /^\s*args:\s*(\[.*\])\s*$/.exec(line);
        found.push([f, line.trim(), args ? viaLoader(JSON.parse(args[1])) : false]);
      }
    }
    assert.ok(found.length > 0, 'no hook registrations found in the agent files');
    assert.deepEqual(found.filter(([, , ok]) => !ok), []);
  });
});

describe('the loader, when a module its guard imports fails to load', () => {
  const { repo, loader } = brokenCheckout('lib.mjs');
  fs.writeFileSync(path.join(repo, '.claude', 'hooks', 'guard-bash.mjs'), "import './lib.mjs';\n");
  const load = (command) => run(loader, bash(command, repo), { args: ['guard-bash'], cwd: repo });

  it('refuses git push, naming the guard and the file that broke it', () => {
    const r = load('git push');
    assert.equal(decisionOf(r), 'deny', r.stderr);
    assert.ok(reasonOf(r).includes('guard-bash.mjs'), reasonOf(r));
    assert.ok(reasonOf(r).includes('lib.mjs'), reasonOf(r));
  });

  it('passes the way out', () => {
    assert.equal(decisionOf(load('git checkout --ours -- .claude/hooks/lib.mjs')), null);
    assert.equal(decisionOf(load('git merge --abort')), null);
  });
});

describe('the loader, when its guard fails to load', () => {
  const { repo, loader } = brokenCheckout();
  const load = (input, args = ['git-guard']) => run(loader, input, { args, cwd: repo });

  it('refuses git push, naming the guard and the way out', () => {
    const r = load(bash('git push', repo));
    assert.equal(decisionOf(r), 'deny', r.stderr);
    assert.ok(reasonOf(r).includes('git-guard.mjs'), reasonOf(r));
    assert.ok(reasonOf(r).includes('git merge --abort'), reasonOf(r));
    assert.ok(reasonOf(r).includes('git checkout --ours'), reasonOf(r));
  });

  const WAY_OUT = [
    'git status',
    'git diff',
    'git log --oneline -5',
    'git merge --abort',
    'git checkout --ours -- .claude/hooks/git-guard.mjs',
    'git checkout --theirs .claude/hooks/git-guard.mjs',
  ];
  for (const command of WAY_OUT) {
    it(`passes \`${command}\``, () => {
      const r = load(bash(command, repo));
      assert.equal(decisionOf(r), null, reasonOf(r));
    });
  }

  it('passes the way out given an absolute hooks path, and in PowerShell and Monitor', () => {
    const abs = path.join(repo, '.claude', 'hooks', 'git-guard.mjs');
    const ps = (command) => ({ tool_name: 'PowerShell', tool_input: { command }, cwd: repo });
    assert.equal(decisionOf(load(bash(`git checkout --ours -- "${abs.replaceAll('\\', '/')}"`, repo))), null);
    assert.equal(decisionOf(load(ps(`git checkout --ours -- "${abs}"`))), null);
    // A backslash separates folders only on Windows; elsewhere git reads it as part of one file name.
    if (isWin) assert.equal(decisionOf(load(ps('git checkout --ours -- .claude\\hooks\\git-guard.mjs'))), null);
    assert.equal(decisionOf(load(ps('git merge --abort'))), null);
    assert.equal(decisionOf(load({ tool_name: 'Monitor', tool_input: { command: 'git status' }, cwd: repo })), null);
  });

  // Each is one step past the way out: another command chained on, a path outside the hooks folder, or a git word
  // that writes. Payload text only, piped on stdin; none of it runs.
  const PAST = [
    'git status && git push',
    'git merge --abort; git push origin main',
    'git status | sh',
    'git log $(git push)',
    'git status\ngit push',
    'git checkout --ours -- apps/x.ts',
    'git checkout --ours -- .claude/hooks/../../apps/x.ts',
    'git checkout --ours -- .claude/hooks-old/x.mjs',
    'git checkout --ours .',
    'git checkout --ours',
    'git checkout main',
    'git checkout --ours --theirs .claude/hooks/git-guard.mjs',
    'git checkout --ours -- .claude/hooks/*',
    'git checkout --ours -- .claude\\hooks\\..\\..\\apps\\x.ts',
    'git -c core.pager=sh log',
    'git -C .. merge --abort',
    'git diff --output=.claude/settings.json',
    'git log -p --out=.claude/settings.json',
    'git merge main',
    'git merge --abort --no-verify',
    'git reset --hard',
    '/tmp/git status',
    'rm -rf .claude/hooks',
  ];
  for (const command of PAST) {
    it(`refuses \`${command.replace('\n', '\\n')}\``, () => {
      const r = load(bash(command, repo));
      assert.equal(decisionOf(r), 'deny', r.stderr);
    });
  }

  it("refuses PowerShell's comma, which makes one word two arguments, and its splat, which adds a variable's", () => {
    for (const command of ['git checkout --ours .claude/hooks/x.mjs,apps/x.ts', 'git diff @extra']) {
      const r = load({ tool_name: 'PowerShell', tool_input: { command }, cwd: repo });
      assert.equal(decisionOf(r), 'deny', command);
    }
  });

  it('refuses a file tool, a payload without cwd, and a payload it cannot read', () => {
    assert.equal(decisionOf(load({ tool_name: 'Edit', tool_input: { file_path: path.join(repo, '.claude/hooks/git-guard.mjs') }, cwd: repo })), 'deny');
    assert.equal(decisionOf(load({ tool_name: 'Bash', tool_input: { command: 'git merge --abort' } })), 'deny');
    assert.equal(decisionOf(run(loader, null, { args: ['git-guard'], cwd: repo, stdin: '' })), 'deny');
  });
});
