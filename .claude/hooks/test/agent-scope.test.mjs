import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { ownerOf, scopeVerdict } from '../agent-areas.mjs';
import { cleanup, decisionOf, git, hook, isWin, makeRepo, reasonOf, shortPathOf, tmpDir } from './_helpers.mjs';

after(cleanup);

const SCRIPT = hook('agent-scope.mjs');

/** Run agent-scope.mjs with `args` and the hook JSON on stdin. */
function run(script, input, { args = [], cwd, env } = {}) {
  const r = spawnSync(process.execPath, [script, ...args], { input: JSON.stringify(input), encoding: 'utf8', cwd, env, windowsHide: true });
  let json = null;
  try {
    json = r.stdout.trim() ? JSON.parse(r.stdout) : null;
  } catch {
    /* leave null */
  }
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, json };
}

const LEAD = 'the lead';

const repoFor = () =>
  makeRepo({
    'apps/android/app/src/main/x.kt': 'x\n',
    'apps/desktop/src/x.tsx': 'x\n',
    'apps/api/src/x.ts': 'x\n',
    'packages/strings/he.json': '{}\n',
    'supabase/migrations/x.sql': 'select 1;\n',
    'package.json': '{}\n',
  });

describe('ownerOf', () => {
  it('names the first area whose own paths match, else the lead', () => {
    assert.equal(ownerOf('apps/android/app/x.kt'), 'clients');
    assert.equal(ownerOf('apps/desktop/src/x.tsx'), 'clients');
    assert.equal(ownerOf('packages/strings/he.json'), 'clients');
    assert.equal(ownerOf('supabase/migrations/x.sql'), 'server');
    assert.equal(ownerOf('docs/research/2026-12-01-x.md'), 'docs-writer');
    assert.equal(ownerOf('package.json'), 'setup-writer');
    assert.equal(ownerOf('README.md'), 'docs-writer');
    assert.equal(ownerOf('tests/e2e/x.ts'), LEAD);
  });

  it('does not treat apps/android-tools/ as apps/android/', () => {
    assert.equal(ownerOf('apps/android-tools/x.kt'), LEAD);
  });
});

/** Run agent-scope.mjs as `role` on an Edit of `rel` inside `repo`. */
const editAs = (role, repo, rel) =>
  run(SCRIPT, { tool_name: 'Edit', tool_input: { file_path: path.join(repo, rel) }, cwd: repo }, { args: [role], cwd: repo });

const rosterRepo = () =>
  makeRepo({
    'apps/android/app/src/main/kotlin/dev/omni/pilot/api/ApiClient.kt': 'x\n',
    'apps/android/app/src/main/kotlin/dev/omni/pilot/api/model/Booking.kt': 'x\n',
    'apps/desktop/src/x.tsx': 'x\n',
    'apps/api/src/x.ts': 'x\n',
    'docs/STATUS.md': 'x\n',
    'package.json': '{}\n',
  });

describe('the roster areas, through the hook (spec #251, Seam 1)', () => {
  it('clients: allowed in the Android app, the Windows app, client-core and strings; refused in the API', () => {
    const repo = rosterRepo();
    for (const rel of ['apps/android/app/src/main/kotlin/dev/omni/pilot/Main.kt', 'apps/desktop/src/x.tsx', 'packages/client-core/src/x.ts', 'packages/strings/src/he.ts']) {
      assert.equal(decisionOf(editAs('clients', repo, rel)), null, rel);
    }
    const r = editAs('clients', repo, 'apps/api/src/x.ts');
    assert.equal(decisionOf(r), 'deny');
    assert.match(reasonOf(r), /apps\/api\/src\/x\.ts belongs to server/);
  });

  it('server: allowed in the API, Supabase, integration tests and its packages; refused in a docs file', () => {
    const repo = rosterRepo();
    for (const rel of ['apps/api/src/x.ts', 'supabase/migrations/x.sql', 'tests/integration/x.test.ts', 'packages/api-contract/openapi.json', 'packages/booking-domain/src/x.ts']) {
      assert.equal(decisionOf(editAs('server', repo, rel)), null, rel);
    }
    const r = editAs('server', repo, 'docs/STATUS.md');
    assert.equal(decisionOf(r), 'deny');
    assert.match(reasonOf(r), /docs\/STATUS\.md belongs to docs-writer/);
  });

  it('server: allowed on the Kotlin models openapi:kotlin generates, refused on hand-written client code', () => {
    const repo = rosterRepo();
    assert.equal(decisionOf(editAs('server', repo, 'apps/android/app/src/main/kotlin/dev/omni/pilot/api/model/Booking.kt')), null);
    for (const rel of ['apps/android/app/src/main/kotlin/dev/omni/pilot/api/ApiClient.kt', 'apps/desktop/src/x.tsx', 'packages/strings/src/errors.ts']) {
      const r = editAs('server', repo, rel);
      assert.equal(decisionOf(r), 'deny', rel);
      assert.match(reasonOf(r), /belongs to clients/, rel);
    }
  });

  it('docs-writer: allowed in docs/, GLOSSARY.md and README.md; refused in a root config file', () => {
    const repo = rosterRepo();
    for (const rel of ['docs/STATUS.md', 'docs/DECISIONS.md', 'GLOSSARY.md', 'README.md']) {
      assert.equal(decisionOf(editAs('docs-writer', repo, rel)), null, rel);
    }
    const r = editAs('docs-writer', repo, 'package.json');
    assert.equal(decisionOf(r), 'deny');
    assert.match(reasonOf(r), /package\.json belongs to setup-writer/);
  });

  it('setup-writer: allowed in .claude/, scripts/, .github/, deploy/ and root config and instruction files; refused in README.md and an app', () => {
    const repo = rosterRepo();
    for (const rel of ['.claude/agents/clients.md', 'scripts/x.mjs', '.github/workflows/ci.yml', 'deploy/x.sh', 'package.json', '.mcp.json', 'CLAUDE.md', 'AGENTS.md']) {
      assert.equal(decisionOf(editAs('setup-writer', repo, rel)), null, rel);
    }
    const readme = editAs('setup-writer', repo, 'README.md');
    assert.equal(decisionOf(readme), 'deny');
    assert.match(reasonOf(readme), /README\.md belongs to docs-writer/);
    const app = editAs('setup-writer', repo, 'apps/desktop/src/x.tsx');
    assert.equal(decisionOf(app), 'deny');
    assert.match(reasonOf(app), /belongs to clients/);
  });

  it('scout: allowed a dated note in docs/research/; refused an undated one, a note in a subfolder and other docs', () => {
    const repo = rosterRepo();
    assert.equal(decisionOf(editAs('scout', repo, 'docs/research/2026-12-01-emulator-options.md')), null);
    for (const rel of ['docs/research/EMULATOR.md', 'docs/research/sub/2026-12-01-x.md', 'docs/STATUS.md']) {
      const r = editAs('scout', repo, rel);
      assert.equal(decisionOf(r), 'deny', rel);
      assert.match(reasonOf(r), /belongs to docs-writer/, rel);
    }
  });

  it('every writer may regenerate FILE_MANIFEST.json; a role outside the area map is refused', () => {
    const repo = rosterRepo();
    for (const role of ['clients', 'server', 'setup-writer', 'docs-writer', 'scout']) {
      assert.equal(decisionOf(editAs(role, repo, 'FILE_MANIFEST.json')), null, role);
    }
    for (const role of ['merger', 'test-runner', 'live-checker', 'android', 'worker']) {
      const r = editAs(role, repo, 'docs/STATUS.md');
      assert.equal(decisionOf(r), 'deny', role);
      assert.match(reasonOf(r), /Unknown agent area/, role);
    }
  });
});

describe('scopeVerdict', () => {
  it('names the lead for a path no area owns', () => {
    const repo = repoFor();
    assert.match(scopeVerdict('clients', path.join(repo, 'tests/e2e/x.ts'), repo), /belongs to the lead/);
  });

  it('leaves the old plan-ledger folder, which no area names, to the lead', () => {
    const repo = repoFor();
    for (const area of ['clients', 'server', 'setup-writer', 'docs-writer', 'scout']) {
      assert.match(scopeVerdict(area, path.join(repo, '.superpowers/sdd/p/progress.md'), repo), /belongs to the lead/, area);
    }
  });

  it('denies an unknown area, and an inherited property name is not an area', () => {
    const repo = repoFor();
    assert.match(scopeVerdict('nope', path.join(repo, 'apps/android/x.kt'), repo), /nope/);
    assert.match(scopeVerdict('constructor', path.join(repo, 'apps/android/x.kt'), repo), /Unknown agent area/);
  });

  it('does not let apps/android-tools/ pass as apps/android/', () => {
    const repo = repoFor();
    assert.match(scopeVerdict('clients', path.join(repo, 'apps/android-tools/x.kt'), repo), /belongs to the lead/);
  });

  it('allows a not-yet-existing file in a not-yet-existing folder inside the area', () => {
    const repo = repoFor();
    assert.equal(scopeVerdict('clients', path.join(repo, 'apps/android/new/dir/x.kt'), repo), undefined);
    assert.match(scopeVerdict('clients', path.join(repo, 'apps/api/new/dir/x.ts'), repo), /belongs to server/);
  });

  it('gives one verdict for backslash, forward-slash, Git Bash and relative spellings', () => {
    const repo = repoFor();
    const abs = path.join(repo, 'apps/api/src/x.ts');
    const spellings = [abs, abs.replaceAll('\\', '/'), 'apps/api/src/x.ts', 'apps\\api\\src\\x.ts'];
    if (isWin) spellings.push(abs.replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`).replaceAll('\\', '/'));
    const verdicts = spellings.map((s) => scopeVerdict('clients', s, repo));
    for (const v of verdicts) assert.match(v, /apps\/api\/src\/x\.ts belongs to server/);
    assert.equal(new Set(verdicts).size, 1);
    const ok = path.join(repo, 'apps/android/app/src/main/x.kt');
    const okSpellings = [ok, ok.replaceAll('\\', '/'), 'apps/android/app/src/main/x.kt'];
    if (isWin) okSpellings.push(ok.replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`).replaceAll('\\', '/'));
    for (const s of okSpellings) assert.equal(scopeVerdict('clients', s, repo), undefined, s);
  });

  it('refuses a file in another repo than the one cwd is in, even inside the area (review fix pass #251, A1)', () => {
    const main = repoFor();
    const other = repoFor();
    for (const rel of ['apps/android/app/src/main/x.kt', 'apps/api/src/x.ts']) {
      assert.match(scopeVerdict('clients', path.join(other, rel), main) ?? '', /outside your own worktree/, rel);
    }
  });

  it('resolves a file inside a real git worktree under .claude/worktrees/ against the worktree, when cwd is that worktree', () => {
    const main = repoFor();
    const wt = path.join(main, '.claude', 'worktrees', 'feat');
    fs.mkdirSync(path.dirname(wt), { recursive: true });
    git(main, 'worktree', 'add', '-q', '-b', 'feat', wt);
    // Were the main checkout the root, this would read `.claude/worktrees/feat/apps/android/...` and go to setup-writer.
    assert.equal(scopeVerdict('clients', path.join(wt, 'apps/android/app/src/main/x.kt'), wt), undefined);
    assert.match(scopeVerdict('clients', path.join(wt, 'apps/api/src/x.ts'), wt), /apps\/api\/src\/x\.ts belongs to server/);
    assert.equal(scopeVerdict('clients', path.join(wt, 'apps/android/new/y.kt'), path.join(wt, 'apps')), undefined);
    // From the main checkout, the worktree is someone else's.
    assert.match(scopeVerdict('clients', path.join(wt, 'apps/android/app/src/main/x.kt'), main) ?? '', /outside your own worktree/);
  });

  it('allows a scratch file under the OS temp dir (outside any git repo)', () => {
    const scratch = path.join(tmpDir('scope-scratch-'), 'scratch', 'x.txt');
    assert.equal(scopeVerdict('clients', scratch, os.tmpdir()), undefined);
  });
});

describe("a writer edits only its own worktree and its scratch folder (review fix pass #251, A1)", () => {
  // The layout the hooks see: a main checkout, the writer's worktree and a sibling writer's, both under .claude/worktrees/.
  const layout = () => {
    const main = repoFor();
    fs.mkdirSync(path.join(main, '.claude', 'worktrees'), { recursive: true });
    const own = path.join(main, '.claude', 'worktrees', 'agent-own');
    const sibling = path.join(main, '.claude', 'worktrees', 'agent-sib');
    git(main, 'worktree', 'add', '-q', '-b', 'worktree-agent-own', own);
    git(main, 'worktree', 'add', '-q', '-b', 'worktree-agent-sib', sibling);
    return { main, own, sibling };
  };
  const writeAs = (role, cwd, file) =>
    run(SCRIPT, { tool_name: 'Write', tool_input: { file_path: file, content: 'x' }, cwd, agent_id: 'a1', agent_type: role }, { args: [role], cwd });

  it('allows a Write inside its own area of its own worktree', () => {
    const { own } = layout();
    assert.equal(decisionOf(writeAs('clients', own, path.join(own, 'apps/desktop/src/x.tsx'))), null);
  });

  it('refuses a Write into the main checkout or a sibling worktree, naming its own worktree', () => {
    const { main, own, sibling } = layout();
    for (const file of [path.join(main, 'apps/desktop/src/x.tsx'), path.join(sibling, 'apps/desktop/src/x.tsx')]) {
      const r = writeAs('clients', own, file);
      assert.equal(decisionOf(r), 'deny', file);
      assert.match(reasonOf(r), /outside your own worktree/, file);
    }
  });

  it('allows a Write into its scratch folder under Temp, in the long and the 8.3 short spelling', () => {
    const { own } = layout();
    const scratch = tmpDir('scope-scratch-');
    const spellings = [path.join(scratch, 'fix-a', 'note.txt')];
    const short = shortPathOf(scratch);
    if (short) spellings.push(path.join(short, 'fix-a', 'note.txt'));
    for (const file of spellings) assert.equal(decisionOf(writeAs('setup-writer', own, file)), null, file);
  });
});

describe('agent-scope.mjs', () => {
  it('reads notebook_path for NotebookEdit', () => {
    const repo = repoFor();
    const r = run(SCRIPT, { tool_name: 'NotebookEdit', tool_input: { notebook_path: path.join(repo, 'apps/api/n.ipynb') }, cwd: repo }, { args: ['clients'], cwd: repo });
    assert.equal(decisionOf(r), 'deny');
  });

  it('prints nothing for a Write to a new file in the area', () => {
    const repo = repoFor();
    const r = run(SCRIPT, { tool_name: 'Write', tool_input: { file_path: path.join(repo, 'apps/android/new/dir/x.kt'), content: 'x' }, cwd: repo }, { args: ['clients'], cwd: repo });
    assert.equal(r.stdout, '');
    assert.equal(decisionOf(r), null);
  });

  it('allows (prints nothing) when the tool input has no path', () => {
    const repo = repoFor();
    const r = run(SCRIPT, { tool_name: 'Edit', tool_input: {}, cwd: repo }, { args: ['clients'], cwd: repo });
    assert.equal(r.stdout, '');
    assert.equal(r.status, 0);
  });

  it('denies when no area argument is given (fail closed)', () => {
    const repo = repoFor();
    const r = run(SCRIPT, { tool_name: 'Edit', tool_input: { file_path: path.join(repo, 'apps/android/x.kt') }, cwd: repo }, { cwd: repo });
    assert.equal(decisionOf(r), 'deny');
  });
});

describe('fails closed when the repo is unknown (final review I-1)', () => {
  it('denies an edit inside .git, whose hooks and config every worktree shares', () => {
    const repo = repoFor();
    const reason = scopeVerdict('setup-writer', path.join(repo, '.git', 'hooks', 'pre-commit'), repo);
    assert.match(reason ?? '', /\.git/);
  });

  it('judges a file link by its target, not by its own path (pre-merge review round 3)', (t) => {
    const repo = repoFor();
    const link = path.join(repo, 'apps/android/link.ts');
    try {
      fs.symlinkSync(path.join(repo, 'apps/api/src/x.ts'), link, 'file');
    } catch {
      t.skip('this PC cannot create file symlinks (Windows without Developer Mode)');
      return;
    }
    assert.match(scopeVerdict('clients', link, repo) ?? '', /belongs to server/);
  });

  it('denies a path outside any repo that is not under the temp folder', () => {
    const outside = path.join(path.parse(os.tmpdir()).root, `agent-scope-no-repo-${process.pid}`, 'x.txt');
    assert.match(scopeVerdict('clients', outside, os.tmpdir()) ?? '', /cannot tell which repository/);
  });

  it('the script denies when no repo can be found outside the temp folder (git missing or failing lands here too)', () => {
    const outside = path.join(path.parse(os.tmpdir()).root, `agent-scope-no-repo-${process.pid}`, 'x.kt');
    const r = run(SCRIPT, { tool_name: 'Write', tool_input: { file_path: outside }, cwd: os.tmpdir() }, { args: ['clients'] });
    assert.equal(decisionOf(r), 'deny');
    assert.match(reasonOf(r), /cannot tell which repository/);
  });
});
