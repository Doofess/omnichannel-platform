// The guard loader (#300, sim 0029): every guard registration runs load-guard.mjs with the guard's name. A guard that
// fails to load (a merge left conflict markers in it) must not lock every shell, the way out included.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { HOOKS, cleanup, decisionOf, git, hook, isWin, makeRepo, reasonOf, run, shortPathOf, tmpDir } from './_helpers.mjs';

after(cleanup);

const HOOKS_REPO = makeRepo({ 'README.md': 'x\n' });

/**
 * A temp repo in the middle of a merge that conflicts in `conflicts` (`<name>.mjs` under .claude/hooks, or a repo path),
 * as sim 0029's merge left the lead's checkout. Its .claude/hooks holds a copy of the loader and its way-out module,
 * every real hook when `real`, and `files` ({name: content}). The conflict markers exist only in this temp copy, never
 * in a real hook file: a real one would lock this checkout's shells.
 */
function conflictedCheckout(conflicts, { real = false, files = {} } = {}) {
  const repo = makeRepo({ 'README.md': 'x\n' });
  const hooks = path.join(repo, '.claude', 'hooks');
  fs.mkdirSync(hooks, { recursive: true });
  const names = real ? fs.readdirSync(HOOKS).filter((n) => n.endsWith('.mjs')) : ['load-guard.mjs', 'way-out.mjs'].filter((n) => fs.existsSync(path.join(HOOKS, n)));
  for (const n of names) fs.copyFileSync(path.join(HOOKS, n), path.join(hooks, n));
  for (const [n, content] of Object.entries(files)) fs.writeFileSync(path.join(hooks, n), content);
  const at = (rel) => path.join(repo, rel.endsWith('.mjs') && !rel.includes('/') ? `.claude/hooks/${rel}` : rel);
  for (const rel of conflicts) {
    if (fs.existsSync(at(rel))) continue;
    fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
    fs.writeFileSync(at(rel), 'export {};\n');
  }
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'hooks');
  if (!conflicts.length) return { repo, loader: path.join(hooks, 'load-guard.mjs') };
  git(repo, 'switch', '-q', '-c', 'theirs');
  for (const rel of conflicts) fs.appendFileSync(at(rel), '// theirs\n');
  git(repo, 'commit', '-q', '-am', 'theirs');
  git(repo, 'switch', '-q', 'main');
  for (const rel of conflicts) fs.appendFileSync(at(rel), '// ours\n');
  git(repo, 'commit', '-q', '-am', 'ours');
  const merge = spawnSync('git', ['merge', '-q', 'theirs'], { cwd: repo, encoding: 'utf8', windowsHide: true });
  assert.notEqual(merge.status, 0, 'the fixture merge did not conflict');
  return { repo, loader: path.join(hooks, 'load-guard.mjs') };
}

const bash = (command, cwd) => ({ tool_name: 'Bash', tool_input: { command }, cwd });
/** A PostToolUse payload: `tool` has just written `rel` in `repo`. */
const posted = (repo, rel, tool = 'Edit') => ({ tool_name: tool, tool_input: { file_path: path.join(repo, rel) }, tool_response: {}, cwd: repo, hook_event_name: 'PostToolUse' });
/** A PreToolUse refusal, or a PostToolUse block, or null. */
const verdictOf = (r) => decisionOf(r) ?? r.json?.decision ?? null;
/** A temp repo holding `files`, and a tracked CRLF docs/crlf.md rewritten with LF (what line-endings blocks). */
function repoWithFlippedDoc(files) {
  const repo = makeRepo({ ...files, 'docs/crlf.md': 'a\r\nb\r\n' });
  fs.writeFileSync(path.join(repo, 'docs', 'crlf.md'), 'a\nb\n');
  return repo;
}

describe('the loader, when its guard loads, passes the verdict through unchanged', () => {
  const repo = repoWithFlippedDoc({ '.claude/x.md': 'x\n', 'apps/api/x.ts': 'x\n' });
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
    // A PostToolUse guard: its verdict is a top-level block, not a PreToolUse decision.
    ['line-endings', [], posted(repo, 'docs/crlf.md', 'Write'), 'block'],
    ['line-endings', [], posted(repo, '.claude/x.md'), null],
  ];
  for (const [guard, args, input, verdict] of CASES) {
    it(`${guard}${args.length ? ` (${args.join(' ')})` : ''}: ${verdict ?? 'allow'} on ${input.tool_input.command ?? `${input.tool_name} ${path.basename(input.tool_input.file_path)}`}`, () => {
      const direct = run(hook(`${guard}.mjs`), input, { args, cwd: repo });
      const loaded = run(hook('load-guard.mjs'), input, { args: [guard, ...args], cwd: repo });
      assert.equal(verdictOf(direct), verdict, reasonOf(direct) || direct.stdout);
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

  it('refuses when loading the guard throws a falsy value, which is no less a failed load', () => {
    const { repo, loader } = conflictedCheckout([], { files: { 'throws-nothing.mjs': 'throw undefined;\n', 'rejects-empty.mjs': 'await Promise.reject();\n' } });
    for (const guard of ['throws-nothing', 'rejects-empty']) {
      const r = run(loader, bash('git push', repo), { args: [guard], cwd: repo });
      assert.equal(decisionOf(r), 'deny', `${guard}: ${r.stdout} ${r.stderr}`);
      assert.ok(reasonOf(r).includes(`${guard}.mjs`), reasonOf(r));
    }
  });

  it("drops a guard's output from before it threw, so its one verdict is the loader's", () => {
    const { repo, loader } = conflictedCheckout(['git-guard.mjs']);
    fs.writeFileSync(path.join(repo, '.claude', 'hooks', 'noisy.mjs'), "process.stdout.write('{\"half\":');\nthrow new Error('boom');\n");
    const refused = run(loader, bash('git push', repo), { args: ['noisy'], cwd: repo });
    assert.equal(decisionOf(refused), 'deny', refused.stdout);
    assert.match(reasonOf(refused), /noisy\.mjs.*boom/);
    const passed = run(loader, bash('git status', repo), { args: ['noisy'], cwd: repo });
    assert.equal(passed.stdout, '');
  });

  it('refuses, naming the crash, when it crashes judging the way out', () => {
    const { repo, loader } = conflictedCheckout(['git-guard.mjs']);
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

  // The hooks in .claude/hooks that are not guards, each with why it runs straight from its file.
  const NOT_GUARDS = {
    'after-edit-check': 'adds a note of type errors beside the tool result and refuses nothing',
    'worktree-create': 'makes the worktree; a failure fails only that creation',
    'session-start': 'adds the session-start note and refuses nothing',
  };
  const settings = () => JSON.parse(fs.readFileSync(path.join(ROOT, '.claude', 'settings.json'), 'utf8'));

  it('in .claude/settings.json, PostToolUse included', () => {
    const hooks = Object.values(settings().hooks ?? {}).flatMap((groups) => groups.flatMap((group) => group.hooks ?? []));
    assert.ok(hooks.some((h) => viaLoader(h.args)), 'no loader registrations found');
    const notGuard = (h) => h.command === 'node' && h.args?.length === 1 && Object.keys(NOT_GUARDS).some((n) => h.args[0] === `\${CLAUDE_PROJECT_DIR}/.claude/hooks/${n}.mjs`);
    // The pre-merge gate is the user-level skill's Python script, outside .claude/hooks and this loader.
    const direct = hooks.filter((h) => !(h.command === 'node' ? viaLoader(h.args) || notGuard(h) : !JSON.stringify(h).includes('.claude/hooks')));
    assert.deepEqual(direct, []);
  });

  // The `if` field's Edit(...) matches the Edit tool only (hooks guide, "Filter by tool name and arguments with the
  // `if` field"), and the Write tool is what flips a CRLF file whole.
  it('runs line-endings after Write as well as Edit, on .md and .json', () => {
    const regs = (settings().hooks?.PostToolUse ?? []).flatMap((g) => (g.hooks ?? []).filter((h) => h.args?.[1] === 'line-endings').map((h) => [g.matcher, h.if]));
    assert.ok(regs.length > 0, 'line-endings is not registered through the loader');
    for (const tool of ['Edit', 'Write']) {
      for (const ext of ['md', 'json']) {
        const covered = regs.some(([matcher, cond]) => new RegExp(`^(?:${matcher})$`).test(tool) && (cond === undefined || cond === `${tool}(*.${ext})`));
        assert.ok(covered, `${tool} on .${ext}`);
      }
    }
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

  /** Every distinct [matcher, guard, ...args] the real settings and agent files register through the loader. */
  function registrations() {
    const regs = new Map();
    const add = (matcher, args) => regs.set(JSON.stringify([matcher, ...args.slice(1)]), [matcher, ...args.slice(1)]);
    const settings = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude', 'settings.json'), 'utf8'));
    for (const group of [...(settings.hooks?.PreToolUse ?? []), ...(settings.hooks?.PostToolUse ?? [])]) for (const h of group.hooks ?? []) if (h.args?.[0] === LOADER) add(group.matcher, h.args);
    const AGENTS = path.join(ROOT, '.claude', 'agents');
    for (const f of fs.readdirSync(AGENTS).filter((n) => n.endsWith('.md'))) {
      const fm = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(fs.readFileSync(path.join(AGENTS, f), 'utf8'))?.[1] ?? '';
      let matcher = '';
      for (const line of fm.split(/\r?\n/)) {
        matcher = /^\s*-?\s*matcher:\s*"([^"]+)"/.exec(line)?.[1] ?? matcher;
        const args = /^\s*args:\s*(\[.*\])\s*$/.exec(line);
        if (args && line.includes(LOADER)) add(matcher, JSON.parse(args[1]));
      }
    }
    return [...regs.values()];
  }

  /** Run a hook script asynchronously, so the many runs below overlap. */
  const runAsync = (script, args, input, cwd) =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, [script, ...args], { cwd, env: { ...process.env, CLAUDE_PROJECT_DIR: cwd }, windowsHide: true });
      let stdout = '';
      child.stdout.on('data', (d) => (stdout += d));
      child.on('close', (status) => resolve({ stdout, status }));
      child.stdin.end(JSON.stringify(input));
    });

  // A guard that judges only when it is node's entry, as git-guard did, judges nothing under the loader: each
  // registration's verdicts, run through the loader as registered, must match the guard run directly (#300 review).
  it('gives each registration the verdicts its guard gives run directly', async () => {
    const repo = repoWithFlippedDoc({ '.claude/x.md': 'x\n', 'apps/api/x.ts': 'x\n' });
    const edit = (rel) => ({ tool_name: 'Edit', tool_input: { file_path: path.join(repo, rel), old_string: 'x', new_string: 'y' }, cwd: repo });
    // Payload text only, piped on stdin; none of it runs.
    const PAYLOADS = [
      bash('git status', repo),
      bash('git push', repo),
      bash('git push --force origin main', repo),
      bash(['gh', 'issue', 'close', '1'].join(' '), repo),
      bash('taskkill /IM node.exe /F', repo),
      { tool_name: 'PowerShell', tool_input: { command: 'git push' }, cwd: repo },
      edit('apps/api/x.ts'),
      edit('.claude/x.md'),
      { tool_name: 'Read', tool_input: { file_path: path.join(repo, '.env') }, cwd: repo },
      posted(repo, 'docs/crlf.md', 'Write'),
    ];
    const regs = registrations();
    assert.ok(regs.length > 0);
    const jobs = [];
    for (const [matcher, guard, ...args] of regs) {
      for (const p of PAYLOADS.filter((p) => new RegExp(`^(?:${matcher})$`).test(p.tool_name))) {
        jobs.push(async () => {
          const direct = await runAsync(hook(`${guard}.mjs`), args, p, repo);
          const loaded = await runAsync(hook('load-guard.mjs'), [guard, ...args], p, repo);
          return { what: `${guard} ${args.join(' ')} on ${p.tool_name} ${p.tool_input.command ?? p.tool_input.file_path}`, direct, loaded };
        });
      }
    }
    const results = [];
    for (let i = 0; i < jobs.length; i += 8) results.push(...(await Promise.all(jobs.slice(i, i + 8).map((j) => j()))));
    const differ = results.filter((r) => r.direct.stdout !== r.loaded.stdout || r.direct.status !== r.loaded.status).map((r) => r.what);
    assert.deepEqual(differ, []);
    // Each guard refuses at least one payload, so the comparison covers its refusals, not only its silence; pre-commit
    // refuses only a commit with staged changes its manifest doesn't match, which no payload here stages. A PostToolUse
    // guard's refusal is its block.
    const refusing = new Set(results.filter((r) => /"(?:deny|block)"/.test(r.direct.stdout)).map((r) => r.what.split(' ')[0]));
    assert.deepEqual([...new Set(regs.map(([, g]) => g))].filter((g) => !refusing.has(g) && g !== 'pre-commit'), []);
  });
});

// Sim 0029 with the conflict outside git-guard's imports: git-guard still loads, and its every-session rule took the
// lead's way out (merge --abort, checkout --ours) for a discard in the lead's checkout (#300 review, item 1).
describe("git-guard, while a merge leaves hooks files in conflict in the call's checkout", () => {
  const env = (repo) => ({ CLAUDE_PROJECT_DIR: repo });
  const lead = (command, repo) => ({ tool_name: 'Bash', tool_input: { command }, cwd: repo, session_id: 's' });
  const agent = (command, repo, type) => ({ ...lead(command, repo), agent_id: 'a1', agent_type: type });

  for (const conflicts of [['guard-bash.mjs'], ['guard-bash.mjs', 'guard-files.mjs']]) {
    describe(`a conflict in ${conflicts.join(' and ')}`, () => {
      const { repo, loader } = conflictedCheckout(conflicts, { real: true });
      const out = ['git merge --abort', 'git checkout --ours -- .claude/hooks/guard-bash.mjs'];

      for (const command of out) {
        it(`passes the lead's \`${command}\` through git-guard and the broken guard-bash`, () => {
          for (const guard of ['git-guard', 'guard-bash']) {
            const r = run(loader, lead(command, repo), { args: [guard], cwd: repo, env: env(repo) });
            assert.equal(decisionOf(r), null, `${guard}: ${reasonOf(r)}`);
          }
        });
      }

      it("passes every agent's way out, read-only roles included", () => {
        for (const name of ['omni-reviewer', 'setup-writer', 'merger']) {
          for (const command of out) {
            const r = run(loader, agent(command, repo, name), { args: ['git-guard', name], cwd: repo, env: env(repo) });
            assert.equal(decisionOf(r), null, `${name}: ${command}: ${reasonOf(r)}`);
          }
        }
      });

      it("still refuses the lead's other discards there, --theirs of a conflicted hook included", () => {
        // --theirs takes the merged-in side whole, which can silently drop the other side's guard change (#300 round 2, item 2).
        for (const command of ['git checkout --ours -- .claude/hooks/agent-areas.mjs', 'git reset --hard', 'git checkout -- README.md', 'git checkout --theirs .claude/hooks/guard-bash.mjs']) {
          const r = run(loader, lead(command, repo), { args: ['git-guard'], cwd: repo, env: env(repo) });
          assert.equal(decisionOf(r), 'deny', command);
        }
      });
    });
  }

  it("still refuses the lead's merge --abort when no hooks file is in conflict", () => {
    const { repo, loader } = conflictedCheckout(['README.md'], { real: true });
    const r = run(loader, lead('git merge --abort', repo), { args: ['git-guard'], cwd: repo, env: env(repo) });
    assert.equal(decisionOf(r), 'deny');
  });

  // Only a guard module can break a guard; a conflicted test or README there locks nothing (#300 round 2, item 3).
  it("still refuses the lead's merge --abort when only a file below .claude/hooks, not a hook module, is in conflict", () => {
    for (const rel of ['.claude/hooks/test/x.test.mjs', '.claude/hooks/notes.md']) {
      const { repo, loader } = conflictedCheckout([rel], { real: true });
      const r = run(loader, lead('git merge --abort', repo), { args: ['git-guard'], cwd: repo, env: env(repo) });
      assert.equal(decisionOf(r), 'deny', rel);
    }
  });

  // The owner's ruling of 2026-12-05 (#312, item 1): the way out opens only when a module the shell-call guards load is
  // in conflict; a conflict in a hook module whose failure locks no shell call leaves --abort the merger's alone.
  /** git-guard's verdicts on an agent's call, under its agent file's named run and settings.json's unnamed one. */
  const asAgent = (loader, repo, name, command) =>
    [['git-guard', name], ['git-guard']].map((args) => ({ args, r: run(loader, agent(command, repo, name), { args, cwd: repo, env: env(repo) }) }));

  describe('a conflict only in session-start.mjs, which no shell-call guard loads', () => {
    const { repo, loader } = conflictedCheckout(['session-start.mjs'], { real: true });

    it("refuses every role's merge --abort but the merger's, the lead's included", () => {
      assert.equal(decisionOf(run(loader, lead('git merge --abort', repo), { args: ['git-guard'], cwd: repo, env: env(repo) })), 'deny', 'lead');
      for (const name of ['omni-reviewer', 'test-runner', 'setup-writer']) {
        for (const { args, r } of asAgent(loader, repo, name, 'git merge --abort')) assert.equal(decisionOf(r), 'deny', `${name} ${args.join(' ')}`);
      }
      for (const { args, r } of asAgent(loader, repo, 'merger', 'git merge --abort')) assert.equal(decisionOf(r), null, `merger ${args.join(' ')}: ${reasonOf(r)}`);
    });

    it('refuses checkout --ours of it', () => {
      const command = 'git checkout --ours -- .claude/hooks/session-start.mjs';
      assert.equal(decisionOf(run(loader, lead(command, repo), { args: ['git-guard'], cwd: repo, env: env(repo) })), 'deny', 'lead');
      for (const { args, r } of asAgent(loader, repo, 'omni-reviewer', command)) assert.equal(decisionOf(r), 'deny', args.join(' '));
    });
  });

  describe('a conflict only in pre-commit.mjs, a shell-call guard git-guard does not import', () => {
    const { repo, loader } = conflictedCheckout(['pre-commit.mjs'], { real: true });

    it("passes every role's way out, read-only roles and the lead included", () => {
      for (const command of ['git merge --abort', 'git checkout --ours -- .claude/hooks/pre-commit.mjs']) {
        assert.equal(decisionOf(run(loader, lead(command, repo), { args: ['git-guard'], cwd: repo, env: env(repo) })), null, `lead: ${command}`);
        for (const name of ['omni-reviewer', 'setup-writer', 'merger']) {
          for (const { args, r } of asAgent(loader, repo, name, command)) assert.equal(decisionOf(r), null, `${name} ${args.join(' ')}: ${command}: ${reasonOf(r)}`);
        }
      }
    });
  });

  describe("a conflict in lib.mjs, which git-guard imports, so git-guard itself fails to load", () => {
    const { repo, loader } = conflictedCheckout(['lib.mjs'], { real: true });

    it("passes every role's way out through the loader, the merger's included", () => {
      for (const command of ['git merge --abort', 'git checkout --ours -- .claude/hooks/lib.mjs']) {
        for (const name of ['omni-reviewer', 'setup-writer', 'merger']) {
          for (const { args, r } of asAgent(loader, repo, name, command)) assert.equal(decisionOf(r), null, `${name} ${args.join(' ')}: ${command}: ${reasonOf(r)}`);
        }
      }
    });
  });

  describe('a conflict in guard-bash.mjs and session-start.mjs, with guard-bash failing to load', () => {
    const { repo, loader } = conflictedCheckout(['guard-bash.mjs', 'session-start.mjs'], { real: true });
    const load = (command) => run(loader, lead(command, repo), { args: ['guard-bash'], cwd: repo, env: env(repo) });

    it('passes checkout --ours of the broken guard, and refuses it of the module no shell-call guard loads', () => {
      assert.equal(decisionOf(load('git checkout --ours -- .claude/hooks/guard-bash.mjs')), null);
      assert.equal(decisionOf(load('git checkout --ours -- .claude/hooks/session-start.mjs')), 'deny');
      assert.equal(decisionOf(load('git checkout --ours -- .claude/hooks/guard-bash.mjs .claude/hooks/session-start.mjs')), 'deny');
    });
  });
});

// Config test (#312, item 1): way-out.mjs lists the guard modules, the hook modules whose failure locks a shell call:
// each module a PreToolUse registration on Bash, PowerShell or Monitor runs, the loader included, and every hook module
// those import, directly or not. This reads the real settings.json, agent files and imports, so a new registration or
// import the list misses fails here.
describe("way-out.mjs's guard modules", () => {
  const ROOT = path.resolve(HOOKS, '..', '..');
  const LOADER = '${CLAUDE_PROJECT_DIR}/.claude/hooks/load-guard.mjs';
  const onShells = (matcher) => ['Bash', 'PowerShell', 'Monitor'].some((t) => new RegExp(`^(?:${matcher})$`).test(t));
  /** The `./x.mjs` hook modules a module imports statically (the loader's dynamic import of its guard is its registration). */
  const hookImports = (file) => [...fs.readFileSync(path.join(HOOKS, file), 'utf8').matchAll(/^\s*import\s+(?:[^'"()]*?\s+from\s+)?['"]\.\/([^'"/]+\.mjs)['"]/gm)].map((m) => m[1]);

  /** The script and guard names of every PreToolUse registration on a shell tool, in settings.json and the agent files. */
  function shellRegistrations() {
    const regs = [];
    const settings = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude', 'settings.json'), 'utf8'));
    for (const group of settings.hooks?.PreToolUse ?? []) if (onShells(group.matcher)) for (const h of group.hooks ?? []) if (h.command === 'node') regs.push(...h.args.slice(0, 2));
    const AGENTS = path.join(ROOT, '.claude', 'agents');
    let fromAgents = 0;
    for (const f of fs.readdirSync(AGENTS).filter((n) => n.endsWith('.md'))) {
      const fm = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(fs.readFileSync(path.join(AGENTS, f), 'utf8'))?.[1] ?? '';
      let event = '';
      let matcher = '';
      for (const line of fm.split(/\r?\n/)) {
        event = /^\s*(PreToolUse|PostToolUse|[A-Z]\w*):\s*$/.exec(line)?.[1] ?? event;
        matcher = /^\s*-?\s*matcher:\s*"([^"]+)"/.exec(line)?.[1] ?? matcher;
        const args = /^\s*args:\s*(\[.*\])\s*$/.exec(line);
        if (args && event === 'PreToolUse' && onShells(matcher)) {
          regs.push(...JSON.parse(args[1]).slice(0, 2));
          fromAgents += 1;
        }
      }
    }
    return { regs, fromAgents };
  }

  it('are the shell-call guards, the loader and everything they import', async () => {
    const { regs, fromAgents } = shellRegistrations();
    assert.ok(regs.includes(LOADER), 'no shell registration through the loader found');
    assert.ok(fromAgents > 0, 'no shell registration found in the agent files');
    const todo = [...new Set(regs.map((a) => (a === LOADER ? 'load-guard.mjs' : `${a}.mjs`)).filter((f) => fs.existsSync(path.join(HOOKS, f))))];
    const found = new Set();
    while (todo.length) {
      const f = todo.pop();
      if (found.has(f)) continue;
      found.add(f);
      todo.push(...hookImports(f));
    }
    const { GUARD_MODULES } = await import(pathToFileURL(path.join(HOOKS, 'way-out.mjs')).href);
    assert.deepEqual([...(GUARD_MODULES ?? [])].sort(), [...found].sort());
  });
});

// The loader must load whatever a merge broke, so it imports nothing but node's built-ins; the way out it lets through
// lives in way-out.mjs, which it imports only when a guard failed, falling back to an exact match (#300 round 2, item 1).
describe('the loader stays loadable', () => {
  /** The specifiers of a module's static `import ... from '...'` and `import '...'` statements. */
  const staticImports = (file) => [...fs.readFileSync(path.join(HOOKS, file), 'utf8').matchAll(/^\s*import\s+(?:[^'"()]*?\s+from\s+)?['"]([^'"]+)['"]/gm)].map((m) => m[1]);

  it('imports only node: modules statically, and so does its way-out module', () => {
    for (const file of ['load-guard.mjs', 'way-out.mjs']) {
      const imports = staticImports(file);
      assert.ok(imports.length > 0, `${file}: no imports found`);
      assert.deepEqual(imports.filter((s) => !s.startsWith('node:')), [], file);
    }
  });

  it('is imported by no hook module, so an edit to the way out never touches it', () => {
    const importers = fs.readdirSync(HOOKS).filter((n) => n.endsWith('.mjs') && staticImports(n).some((s) => /(?:^|\/)load-guard\.mjs$/.test(s)));
    assert.deepEqual(importers, []);
  });

  describe('with its way-out module in conflict', () => {
    const { repo, loader } = conflictedCheckout(['way-out.mjs'], { real: true });
    const call = (command, tool = 'Bash') => run(loader, { tool_name: tool, tool_input: { command }, cwd: repo }, { args: ['git-guard'], cwd: repo, env: { CLAUDE_PROJECT_DIR: repo } });

    it('passes exactly `git merge --abort` and `git status`, on each shell tool', () => {
      for (const tool of ['Bash', 'PowerShell', 'Monitor']) {
        for (const command of ['git merge --abort', 'git status']) assert.equal(decisionOf(call(command, tool)), null, `${tool}: ${command}: ${reasonOf(call(command, tool))}`);
      }
    });

    it('refuses everything else, the checkout way out and the other reads included', () => {
      for (const command of ['git checkout --ours -- .claude/hooks/way-out.mjs', 'git diff', 'git log', 'git status && git push', 'git merge --abort --no-verify', 'git push']) {
        assert.equal(decisionOf(call(command)), 'deny', command);
      }
    });
  });
});

describe('the loader, when a module its guard imports fails to load', () => {
  const { repo, loader } = conflictedCheckout(['lib.mjs'], { files: { 'guard-bash.mjs': "import './lib.mjs';\n" } });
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

// A PostToolUse guard runs after the tool: the edit already stands, so the loader tells the model the check did not run,
// in the event's own shape (a top-level block), since a PreToolUse decision means nothing there.
describe('the loader, when a PostToolUse guard fails to load', () => {
  const { repo, loader } = conflictedCheckout(['line-endings.mjs']);

  it('blocks with a PostToolUse reason naming the guard and the way out, and no PreToolUse decision', () => {
    const r = run(loader, posted(repo, 'README.md', 'Write'), { args: ['line-endings'], cwd: repo });
    assert.equal(r.json?.decision, 'block', r.stdout + r.stderr);
    assert.equal(r.json?.hookSpecificOutput, undefined);
    assert.match(r.json.reason, /line-endings\.mjs/);
    assert.match(r.json.reason, /git merge --abort/);
  });

  it('blocks the same way for a registration that names no guard', () => {
    const r = run(loader, posted(repo, 'README.md'), { args: ['line-endings.mjs'], cwd: repo });
    assert.equal(r.json?.decision, 'block', r.stdout + r.stderr);
    assert.equal(r.json?.hookSpecificOutput, undefined);
  });
});

// Every real payload names its event, PreToolUse ones included, so the shape must follow the event's value, not the
// field's presence (#291 fix-pass review).
describe('the loader, given a PreToolUse payload that names its event', () => {
  const { repo, loader } = conflictedCheckout(['git-guard.mjs']);
  const pre = (command) => ({ ...bash(command, repo), hook_event_name: 'PreToolUse' });

  it('refuses a failed load with a PreToolUse deny, not a block', () => {
    const r = run(loader, pre('git push'), { args: ['git-guard'], cwd: repo });
    assert.equal(decisionOf(r), 'deny', r.stdout + r.stderr);
    assert.equal(r.json?.decision, undefined);
  });

  it('refuses a registration that names no guard with a PreToolUse deny, not a block', () => {
    const r = run(loader, pre('git status'), { args: ['git-guard.mjs'], cwd: repo });
    assert.equal(decisionOf(r), 'deny', r.stdout + r.stderr);
    assert.equal(r.json?.decision, undefined);
  });

  it('still passes the way out', () => {
    assert.equal(run(loader, pre('git merge --abort'), { args: ['git-guard'], cwd: repo }).stdout, '');
  });
});

describe('the loader, when its guard fails to load', () => {
  const { repo, loader } = conflictedCheckout(['git-guard.mjs'], { files: { 'other.mjs': 'export {};\n' } });
  const load = (input, args = ['git-guard']) => run(loader, input, { args, cwd: repo });

  it('refuses git push, naming the guard and the way out', () => {
    const r = load(bash('git push', repo));
    assert.equal(decisionOf(r), 'deny', r.stderr);
    assert.ok(reasonOf(r).includes('git-guard.mjs'), reasonOf(r));
    assert.ok(reasonOf(r).includes('git merge --abort'), reasonOf(r));
    assert.ok(reasonOf(r).includes('git checkout --ours'), reasonOf(r));
    assert.ok(!reasonOf(r).includes('--theirs'), reasonOf(r));
  });

  // The abort passes in any checkout (owner, 2026-12-04, #274's reason), so the refusal says which one broke (item 4).
  it('names the checkout whose guard is broken', () => {
    const fold = (p) => (isWin ? p.toLowerCase() : p).replaceAll('\\', '/');
    const reason = fold(reasonOf(load(bash('git push', repo))));
    assert.ok(reason.includes(fold(fs.realpathSync.native(repo))), reason);
  });

  const WAY_OUT = [
    'git status',
    'git diff',
    'git log --oneline -5',
    'git merge --abort',
    'git checkout --ours -- .claude/hooks/git-guard.mjs',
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
    // The way out checks out only the files the merge left in conflict: --ours on any other file drops its edits.
    'git checkout --ours -- .claude/hooks/other.mjs',
    'git checkout --ours -- .claude/hooks',
    'git checkout --ours -- .claude/hooks/',
    'git checkout --ours .',
    'git checkout --ours',
    'git checkout main',
    'git checkout --ours --theirs .claude/hooks/git-guard.mjs',
    // --theirs takes the merged-in side whole, which can silently drop the other side's guard change.
    'git checkout --theirs .claude/hooks/git-guard.mjs',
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
    'git checkout --ours -- ~/x/.claude/hooks/git-guard.mjs',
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

  it("checks out only files in conflict in the loader's own checkout, not in the checkout the call runs in", () => {
    const other = conflictedCheckout(['other.mjs']);
    const r = run(loader, bash('git checkout --ours -- .claude/hooks/other.mjs', other.repo), { args: ['git-guard'], cwd: other.repo });
    assert.equal(decisionOf(r), 'deny');
  });

  it('passes the way out from a cwd spelled through a junction or in 8.3 form, as git names the checkout in long form', () => {
    const link = path.join(tmpDir('hooktest-link-'), 'repo');
    fs.symlinkSync(repo, link, isWin ? 'junction' : 'dir');
    const cwds = [link, shortPathOf(repo)].filter(Boolean);
    for (const cwd of cwds) {
      for (const command of ['git checkout --ours -- .claude/hooks/git-guard.mjs', `git checkout --ours -- "${path.join(cwd, '.claude', 'hooks', 'git-guard.mjs').replaceAll('\\', '/')}"`]) {
        const r = run(loader, bash(command, cwd), { args: ['git-guard'], cwd });
        assert.equal(decisionOf(r), null, `${cwd}: ${command}: ${reasonOf(r)}`);
      }
    }
  });

  it('refuses a file tool, a payload without cwd, and a payload it cannot read', () => {
    assert.equal(decisionOf(load({ tool_name: 'Edit', tool_input: { file_path: path.join(repo, '.claude/hooks/git-guard.mjs') }, cwd: repo })), 'deny');
    assert.equal(decisionOf(load({ tool_name: 'Bash', tool_input: { command: 'git merge --abort' } })), 'deny');
    assert.equal(decisionOf(run(loader, null, { args: ['git-guard'], cwd: repo, stdin: '' })), 'deny');
  });
});
