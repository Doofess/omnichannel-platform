import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { cleanup, git, hook, isWin, makeRepo, shortPathOf, tmpDir } from './_helpers.mjs';

after(cleanup);

// A main checkout with a writer's worktree under its .claude/worktrees/, a stand-in home folder holding .claude, and a
// stand-in OS temp folder: the guards read home and temp from the environment, so the real ones are never named.
let main;
let wt;
let home;
let temp;
before(() => {
  main = makeRepo({ 'a.txt': 'a\n', 'apps/x/b.txt': 'b\n' });
  wt = path.join(main, '.claude', 'worktrees', 'w1');
  git(main, 'worktree', 'add', '-q', '-b', 'worktree-w1', wt);
  home = tmpDir('home-');
  fs.mkdirSync(path.join(home, '.claude', 'skills'), { recursive: true });
  temp = tmpDir('temp-');
  fs.mkdirSync(path.join(temp, 't282', 'x'), { recursive: true });
});

/** Run `script` (with `name` as its argument, as an agent's frontmatter does) on `command` from `cwd`. */
function guard(script, command, { tool = 'Bash', cwd = wt, name } = {}) {
  const input = { tool_name: tool, tool_input: { command }, cwd };
  if (name) Object.assign(input, { agent_id: 'a1', agent_type: name });
  const env = { ...process.env, CLAUDE_PROJECT_DIR: main, HOME: home, USERPROFILE: home, TEMP: temp, TMP: temp, TMPDIR: temp };
  const r = spawnSync(process.execPath, [hook(script), ...(name ? [name] : [])], { input: JSON.stringify(input), encoding: 'utf8', env, windowsHide: true });
  let json = null;
  try {
    json = r.stdout.trim() ? JSON.parse(r.stdout) : null;
  } catch {
    /* leave null */
  }
  return { decision: json?.hookSpecificOutput?.permissionDecision ?? null, reason: json?.hookSpecificOutput?.permissionDecisionReason ?? '', stderr: r.stderr };
}
const everySession = (command, opts) => guard('guard-bash.mjs', command, opts);

function expectDenied(r, command, why) {
  assert.equal(r.decision, 'deny', `${command} should be refused (${r.stderr})`);
  assert.match(r.reason, why, command);
}
function expectAllowed(r, command) {
  assert.equal(r.decision, null, `${command} should pass, got: ${r.reason}`);
}

describe('recursive delete, every session: an empty or variable-built target', () => {
  const denied = [
    ['Bash', 'rm -rf ""'],
    ['Bash', 'rm -rf "$SCRATCH"'],
    ['Bash', 'rm -rf "$SCRATCH/"*'],
    ['Bash', 'rm -r ${OUT}/build'],
    ['Bash', 'rm -Rf -- "$X"'],
    ['Bash', 'rm --recursive --force "$X"'],
    ['Bash', 'rm -rf'],
    ['PowerShell', 'Remove-Item -Recurse -Force $env:SCRATCH'],
    ['PowerShell', 'Remove-Item -Path "$dir\\*" -Recurse'],
    ['PowerShell', 'rm -r -fo $x'],
    ['PowerShell', 'ri -Recurse -LiteralPath $p'],
    ['PowerShell', 'Get-ChildItem build | Remove-Item -Recurse -Force'],
    ['PowerShell', 'Get-ChildItem dist | ForEach-Object { Remove-Item -Recurse -Force $_.FullName }'],
    ['PowerShell', 'rd /s /q %SCRATCH%'],
    ['PowerShell', 'rmdir /S %OUT%\\build'],
  ];
  for (const [tool, cmd] of denied) {
    it(`denies ${tool}: ${cmd}`, () => expectDenied(everySession(cmd, { tool }), cmd, /variable|no target|empty/i));
  }
  const allowed = [
    ['Bash', 'rm -f "$X"'],
    ['Bash', 'rm -rf node_modules'],
    ['PowerShell', 'Remove-Item -Force $x'],
    ['PowerShell', 'Remove-Item -Recurse -Force apps\\x\\dist'],
    ['PowerShell', 'rd /s /q build'],
    ['Bash', 'echo "rm -rf $X"'],
    ['Bash', 'git commit -q -m "rm -rf $X is refused"'],
  ];
  for (const [tool, cmd] of allowed) {
    it(`allows ${tool}: ${cmd}`, () => expectAllowed(everySession(cmd, { tool }), cmd));
  }
});

describe('recursive delete, every session: a checkout, its .git, the main checkout or ~/.claude', () => {
  const posix = (p) => p.replaceAll('\\', '/');
  const gitBash = (p) => posix(p).replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`);
  const cases = () => [
    ['Bash', 'rm -rf .', /checkout/i],
    ['Bash', `rm -rf "${posix(wt)}"`, /checkout/i],
    ['Bash', 'rm -rf ./*', /checkout/i],
    ['Bash', 'rm -rf .git', /\.git/],
    ['PowerShell', `Remove-Item -Recurse -Force "${wt}\\.git\\refs"`, /\.git/],
    ['PowerShell', `Remove-Item -Recurse -Force "${main}"`, /main checkout/i],
    ['Bash', `rm -rf "${posix(main)}"`, /main checkout/i],
    ['Bash', `rm -rf "${gitBash(main)}/"`, /main checkout/i],
    ['PowerShell', `rd /s /q "${main.toUpperCase()}"`, /main checkout/i],
    ['PowerShell', `rmdir /s "${main}"`, /main checkout/i],
    ['Bash', `rm -rf "${posix(main)}"/*`, /main checkout/i],
    // The stand-in home is in the same temp folder, so either place may be named.
    ['Bash', `rm -rf "${posix(path.dirname(main))}"`, /main checkout|\.claude/i],
    ['Bash', `rm -rf "${posix(main)}/.claude/worktrees"`, /checkout/i],
    ['Bash', 'rm -rf ~/.claude', /\.claude/],
    ['Bash', 'rm -rf ~/.claude/skills', /\.claude/],
    ['PowerShell', `Remove-Item -Recurse "${home}\\.claude\\skills"`, /\.claude/],
    ['Bash', 'rm -rf ~', /\.claude/],
    ['Bash', 'rm -rf ~/*', /\.claude/],
    ['Bash', 'rm -rf ~/.cl*', /\.claude/],
    ['Bash', 'rm -rf .g*', /checkout/i],
    ['Bash', 'rm -rf apps/*/.git', /\.git/],
    ['Bash', `rm -rf "${posix(main)}"/?*`, /main checkout/i],
  ];
  it('denies each, by every path form', () => {
    for (const [tool, cmd, why] of cases()) expectDenied(everySession(cmd, { tool }), cmd, why);
  });
  it('denies the main checkout by its Windows short path', (t) => {
    const short = shortPathOf(main);
    if (!short) return t.skip('no 8.3 short name here');
    expectDenied(everySession(`rd /s /q "${short}"`, { tool: 'PowerShell' }), short, /main checkout/i);
  });
  it('allows a literal folder inside a checkout or the temp folder', () => {
    const allowed = [
      ['Bash', `rm -rf "${posix(main)}/apps/x"`],
      ['Bash', 'rm -rf apps/x/dist'],
      ['PowerShell', `Remove-Item -Recurse -Force "${wt}\\apps\\x"`],
      ['Bash', `rm -rf "${posix(temp)}/t282/x"`],
      ['Bash', 'rm -rf ~/projects/old'],
      // A glob that can't match every name, .git or .claude leaves the folder it is in.
      ['Bash', 'rm -rf *.egg-info'],
      ['PowerShell', 'del /s /q *.log'],
      ['Bash', 'rm -rf ~/*.bak'],
    ];
    for (const [tool, cmd] of allowed) expectAllowed(everySession(cmd, { tool }), cmd);
  });
});

describe('recursive delete, every session: wrapped shells and computed targets', () => {
  const denied = [
    ['Bash', `bash -c 'rm -rf "$SCRATCH/"*'`, /variable/i],
    ['PowerShell', 'pwsh -NoProfile -Command "Remove-Item -Recurse -Force $env:OUT"', /variable/i],
    ['PowerShell', 'powershell -EncodedCommand ' + Buffer.from('Remove-Item -Recurse -Force $env:OUT', 'utf16le').toString('base64'), /variable/i],
    ['Bash', 'cmd //c rd /s /q .git', /\.git/],
    ['Bash', `eval "rm -rf ~/.claude"`, /\.claude/],
    ['Bash', 'cd apps && bash -c "rm -rf .."', /checkout/i],
    // Guard reason (decided for xargs, which #281 left open): stdin supplies the targets, which this guard can't read.
    ['Bash', 'ls -d */ | xargs rm -rf', /another command/i],
    ['Bash', 'find . -name node_modules -prune | xargs -0 rm -r', /another command/i],
    ['Bash', 'find . -name dist -exec rm -rf {} +', /another command/i],
  ];
  for (const [tool, cmd, why] of denied) {
    it(`denies ${tool}: ${cmd}`, () => expectDenied(everySession(cmd, { tool }), cmd, why));
  }
  const allowed = [
    ['Bash', `bash -c 'rm -rf apps/x/dist'`],
    ['PowerShell', 'pwsh -Command "Remove-Item -Recurse -Force apps\\x\\dist"'],
    ['Bash', 'git ls-files -z | xargs -0 rm -f'],
    ['Bash', 'find . -name "*.log" -exec rm -f {} +'],
  ];
  for (const [tool, cmd] of allowed) {
    it(`allows ${tool}: ${cmd}`, () => expectAllowed(everySession(cmd, { tool }), cmd));
  }
});

describe('recursive delete, a writer: only inside its own worktree or the OS temp folder', () => {
  const posix = (p) => p.replaceAll('\\', '/');
  const asAgent = (name, command, tool = 'Bash') => guard('git-guard.mjs', command, { tool, name });
  it('denies a writer a folder outside both, however it is spelled or wrapped', () => {
    const denied = [
      ['Bash', `rm -rf "${posix(main)}/apps/x"`],
      ['PowerShell', `Remove-Item -Recurse -Force "${main}\\apps\\x"`],
      ['Bash', 'rm -rf ../w2'],
      ['Bash', 'rm -rf ~/projects/old'],
      ['Bash', `bash -c 'rm -rf "${posix(main)}/apps/x"'`],
      ['PowerShell', `cmd /c rd /s /q "${main}\\apps\\x"`],
      ['Bash', `rm -rf "${posix(temp)}"`],
    ];
    for (const [tool, cmd] of denied) expectDenied(asAgent('setup-writer', cmd, tool), cmd, /own worktree/i);
  });
  it('denies an agent name with no role, failing closed', () => {
    const cmd = `rm -rf "${posix(main)}/apps/x"`;
    expectDenied(asAgent('newcomer', cmd), cmd, /own worktree/i);
  });
  it('allows a writer a literal folder inside its worktree or the OS temp folder', () => {
    const allowed = [
      ['Bash', 'rm -rf node_modules'],
      ['Bash', `rm -rf "${posix(wt)}/apps/x"`],
      ['PowerShell', 'Remove-Item -Recurse -Force apps\\x'],
      ['Bash', `rm -rf "${posix(temp)}/t282/x"`],
      ['PowerShell', `Remove-Item -Recurse -Force "${temp}\\t282\\x"`],
      ...(isWin ? [['Bash', 'rm -rf /tmp/t282/x']] : []),
    ];
    for (const [tool, cmd] of allowed) expectAllowed(asAgent('api', cmd, tool), cmd);
  });
  it('leaves the merger, the readers and the lead to the every-session rules', () => {
    const cmd = `rm -rf "${posix(main)}/apps/x"`;
    for (const name of ['merger', 'omni-reviewer', undefined]) expectAllowed(asAgent(name, cmd), `${name ?? 'the lead'}: ${cmd}`);
  });
});
