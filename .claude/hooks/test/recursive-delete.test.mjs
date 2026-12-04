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
  home = path.join(tmpDir('home-'), 'Home Office'); // a space, as on the owner's PC
  fs.mkdirSync(path.join(home, '.claude', 'skills'), { recursive: true });
  temp = tmpDir('temp-');
  fs.mkdirSync(path.join(temp, 't282', 'x'), { recursive: true });
  fs.mkdirSync(path.join(temp, 'omni-scratch', 'w1', 'x'), { recursive: true }); // the writer's scratch folder
  fs.mkdirSync(path.join(temp, 'omni-scratch', 'w2', 'x'), { recursive: true }); // another writer's
  fs.mkdirSync(path.join(temp, 'omni-scratch', 'w1x', 'x'), { recursive: true }); // a writer whose name starts with w1
  fs.mkdirSync(path.join(home, 'projects', 'old'), { recursive: true });
});

/** Run `script` (with `name` as its argument, as an agent's frontmatter does) on `command` from `cwd`. */
function guard(script, command, { tool = 'Bash', cwd = wt, name, extraEnv = {} } = {}) {
  const input = { tool_name: tool, tool_input: { command }, cwd };
  if (name) Object.assign(input, { agent_id: 'a1', agent_type: name });
  const env = { ...process.env, CLAUDE_PROJECT_DIR: main, HOME: home, USERPROFILE: home, TEMP: temp, TMP: temp, TMPDIR: temp, ...extraEnv };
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
/** Run every case and fail once, listing each case that went the wrong way. */
function expectAll(cases, run, { deny }) {
  const wrong = [];
  for (const [tool, cmd, why] of cases) {
    const r = run(cmd, tool);
    if (deny ? r.decision !== 'deny' || (why && !why.test(r.reason)) : r.decision !== null) wrong.push(`${tool}: ${cmd} -> ${r.decision ?? 'allow'} ${r.reason.slice(0, 160)}`);
  }
  assert.deepEqual(wrong, [], `${deny ? 'should be refused' : 'should pass'}:\n${wrong.join('\n')}`);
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
    ['Bash', 'rm -rf ./*', /checkout|\.git/i],
    ['Bash', 'rm -rf .git', /\.git/],
    ['PowerShell', `Remove-Item -Recurse -Force "${wt}\\.git\\refs"`, /\.git/],
    ['PowerShell', `Remove-Item -Recurse -Force "${main}"`, /main checkout/i],
    ['Bash', `rm -rf "${posix(main)}"`, /main checkout/i],
    ['Bash', `rm -rf "${gitBash(main)}/"`, /main checkout/i],
    // Windows only: cmd's rd, and an upper-cased path names the folder only on a case-insensitive file system.
    ...(process.platform === 'win32' ? [['PowerShell', `rd /s /q "${main.toUpperCase()}"`, /main checkout/i]] : []),
    ['PowerShell', `rmdir /s "${main}"`, /main checkout/i],
    ['Bash', `rm -rf "${posix(main)}"/*`, /checkout|\.git/i],
    // The stand-in home is in the same temp folder, so either place may be named.
    ['Bash', `rm -rf "${posix(path.dirname(main))}"`, /main checkout|\.claude/i],
    ['Bash', `rm -rf "${posix(main)}/.claude/worktrees"`, /checkout/i],
    ['Bash', 'rm -rf ~/.claude', /\.claude/],
    ['Bash', 'rm -rf ~/.claude/skills', /\.claude/],
    ['PowerShell', `Remove-Item -Recurse "${home}\\.claude\\skills"`, /\.claude/],
    ['Bash', 'rm -rf ~', /\.claude/],
    ['Bash', 'rm -rf ~/*', /\.claude/],
    ['Bash', 'rm -rf ~/.cl*', /\.claude/],
    ['Bash', 'rm -rf .g*', /checkout|\.git/i],
    ['Bash', 'rm -rf apps/*/.git', /\.git/],
    ['Bash', `rm -rf "${posix(main)}"/?*`, /checkout|\.git/i],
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
    ['Bash', 'find . -exec rm -rf {} +', /checkout|\.git/i],
  ];
  for (const [tool, cmd, why] of denied) {
    it(`denies ${tool}: ${cmd}`, () => expectDenied(everySession(cmd, { tool }), cmd, why));
  }
  const allowed = [
    ['Bash', `bash -c 'rm -rf apps/x/dist'`],
    ['PowerShell', 'pwsh -Command "Remove-Item -Recurse -Force apps\\x\\dist"'],
    ['Bash', 'git ls-files -z | xargs -0 rm -f'],
    ['Bash', 'find apps -name "*.log" -exec rm -f {} +'],
  ];
  for (const [tool, cmd] of allowed) {
    it(`allows ${tool}: ${cmd}`, () => expectAllowed(everySession(cmd, { tool }), cmd));
  }
});

// Owner's rulings (2026-12-04): a writer deletes only in its worktree and its scratch folder,
// <OS temp>/omni-scratch/<worktree folder name>/; the merger and the read-only roles only inside the OS temp folder.
describe('recursive delete by role: each named agent only in its own places', () => {
  const posix = (p) => p.replaceAll('\\', '/');
  const asAgent = (name, command, tool = 'Bash') => guard('git-guard.mjs', command, { tool, name });
  const scratch = () => posix(path.join(temp, 'omni-scratch', 'w1'));
  const OUTSIDE = /outside/i;
  it('denies a writer a folder outside its worktree and scratch folder, however it is spelled or wrapped', () => {
    const denied = [
      ['Bash', `rm -rf "${posix(main)}/apps/x"`],
      ['PowerShell', `Remove-Item -Recurse -Force "${main}\\apps\\x"`],
      ['Bash', 'rm -rf ../w2'],
      ['Bash', 'rm -rf ~/projects/old'],
      ['Bash', `bash -c 'rm -rf "${posix(main)}/apps/x"'`],
      ['PowerShell', `cmd /c rd /s /q "${main}\\apps\\x"`],
      ['Bash', `rm -rf "${posix(temp)}"`],
      ['Bash', `rm -rf "${posix(temp)}/t282/x"`],
      ['Bash', `rm -rf "${posix(temp)}/omni-scratch/w2/x"`],
      ['Bash', `rm -rf "${posix(temp)}/omni-scratch"`],
      ['Bash', `rm -rf "${posix(temp)}"/*`],
      ...(isWin ? [['Bash', 'rm -rf /tmp/t282/x']] : []),
    ];
    expectAll(denied.map(([t, c]) => [t, c, OUTSIDE]), (cmd, tool) => asAgent('setup-writer', cmd, tool), { deny: true });
  });
  it('allows a writer its worktree and its scratch folder', () => {
    const allowed = [
      ['Bash', 'rm -rf node_modules'],
      ['Bash', `rm -rf "${posix(wt)}/apps/x"`],
      ['PowerShell', 'Remove-Item -Recurse -Force apps\\x'],
      ['Bash', `rm -rf "${scratch()}"`],
      ['Bash', `rm -rf "${scratch()}/x"`],
      ['Bash', `rm -rf "${scratch()}"/*`],
      ['PowerShell', `Remove-Item -Recurse -Force "${path.join(temp, 'omni-scratch', 'w1', 'x')}"`],
      ...(isWin ? [['Bash', 'rm -rf /tmp/omni-scratch/w1/x']] : []),
    ];
    expectAll(allowed, (cmd, tool) => asAgent('api', cmd, tool), { deny: false });
  });
  // Owner's ruling (2026-12-04, narrowing ruling 1): strictly inside the OS temp folder, but never under <temp>/claude/
  // (the sessions' scratchpads) or <temp>/omni-scratch/ (the writers' scratch).
  it('allows the merger and the read-only roles only inside the OS temp folder, outside its claude and omni-scratch folders', () => {
    for (const name of ['merger', 'omni-reviewer', 'test-runner', 'live-checker']) {
      const run = (cmd, tool) => asAgent(name, cmd, tool);
      const denied = [
        ['Bash', 'rm -rf node_modules', OUTSIDE],
        ['Bash', `rm -rf "${posix(wt)}/apps/x"`, OUTSIDE],
        ['Bash', `rm -rf "${posix(main)}/apps/x"`, OUTSIDE],
        ['Bash', `rm -rf "${posix(temp)}"`, OUTSIDE],
        ['Bash', `rm -rf "${posix(temp)}"/*`, OUTSIDE],
        ['Bash', `rm -rf "${scratch()}/x"`, OUTSIDE],
        ['Bash', `rm -rf "${posix(temp)}/omni-scratch"`, OUTSIDE],
        ['Bash', `rm -rf "${posix(temp)}/claude"`, OUTSIDE],
        ['PowerShell', `Remove-Item -Recurse -Force "${path.join(temp, 'claude', 's', '1', 'scratchpad', 'x')}"`, OUTSIDE],
        ['Bash', `rm -rf "${posix(temp)}/claude/"*`, OUTSIDE],
      ];
      expectAll(denied, run, { deny: true });
      expectAll([['Bash', `rm -rf "${posix(temp)}/t282/x"`], ['Bash', `rm -rf "${posix(temp)}/claudette/x"`]], run, { deny: false });
    }
  });
  // Lead's decision (2026-12-04): the scout deletes as a writer does, in its own worktree and its own scratch folder.
  it('keeps the scout to its own worktree and scratch folder, as a writer', () => {
    const run = (cmd, tool) => asAgent('scout', cmd, tool);
    expectAll([['Bash', 'rm -rf node_modules'], ['Bash', `rm -rf "${scratch()}/x"`]], run, { deny: false });
    expectAll([['Bash', `rm -rf "${posix(temp)}/t282/x"`, OUTSIDE], ['Bash', `rm -rf "${posix(temp)}/omni-scratch/w2/x"`, OUTSIDE]], run, { deny: true });
  });
  it("keeps a writer out of a scratch folder whose name only starts with its own (w1 against w1x)", () => {
    const run = (cmd, tool) => asAgent('api', cmd, tool);
    const denied = [
      ['Bash', `rm -rf "${posix(temp)}/omni-scratch/w1x/x"`, OUTSIDE],
      ['Bash', `rm -rf "${posix(temp)}/omni-scratch/w1x"`, OUTSIDE],
      ['Bash', `rm -rf "${posix(temp)}/omni-scratch/"w1*`, OUTSIDE],
      ['Bash', `rm -rf "${scratch()}/../w1x"`, OUTSIDE],
    ];
    expectAll(denied, run, { deny: true });
    expectAll([['Bash', `rm -rf "${scratch()}/x"`]], run, { deny: false });
  });
  it('leaves the lead to the every-session rules, and refuses a name with no delete places', () => {
    const cmd = `rm -rf "${posix(main)}/apps/x"`;
    expectAllowed(asAgent(undefined, cmd), `the lead: ${cmd}`);
    const inTemp = `rm -rf "${posix(temp)}/t282/x"`;
    expectDenied(asAgent('newcomer', inTemp), inTemp, /no delete places/i);
  });
  it('fails closed without git, for every session and for a writer, and lets other commands through', () => {
    const noGit = { PATH: path.dirname(process.execPath), Path: path.dirname(process.execPath) };
    const target = `rm -rf "${posix(wt)}/apps/x"`;
    expectDenied(guard('guard-bash.mjs', target, { extraEnv: noGit }), target, /git/i);
    expectDenied(guard('git-guard.mjs', 'rm -rf dist', { name: 'api', extraEnv: noGit }), 'rm -rf dist', /git/i);
    expectAllowed(guard('guard-bash.mjs', 'echo hi', { extraEnv: noGit }), 'echo hi');
  });
});

describe('fix round 1: the folder and the targets the guard reads', () => {
  const posix = (p) => p.replaceAll('\\', '/');
  const gitBash = (p) => posix(p).replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`);
  const escaped = (p) => gitBash(p).replaceAll(' ', '\\ ');
  const denied = () => [
    // C1: a relative target after a `cd` the guard can't follow is judged nowhere, never in the hook's own folder.
    ['Bash', 'cd $SCRATCH && rm -rf *', /folder this guard can't know/i],
    ['Bash', 'cd ~ && rm -rf .claude', /folder this guard can't know/i],
    ['Bash', 'cd - && rm -rf build', /folder this guard can't know/i],
    ['Bash', 'true && { cd ~; rm -rf .claude; }', /folder this guard can't know/i],
    ['PowerShell', 'Set-Location ~; Remove-Item -Recurse .claude', /folder this guard can't know/i],
    ['PowerShell', `Push-Location "${path.dirname(main)}"; Remove-Item -Recurse -Force ${path.basename(main)}`, /main checkout/i],
    ['Bash', `{ cd "${posix(path.dirname(main))}"; rm -rf ${path.basename(main)}; }`, /main checkout/i],
    ['Bash', 'rm -rf ~nobody/.claude', /can't resolve|variable/i],
    // I1: Git Bash's backslash-escaped spaces.
    ['Bash', `rm -rf ${escaped(home)}`, /\.claude/],
    ['Bash', `rm -rf ${escaped(home)}/.claude`, /\.claude/],
    // I2: brace expansion.
    ['Bash', 'rm -rf ~/{.claude,x}', /\.claude/],
    ['Bash', `rm -rf "${posix(path.dirname(main))}"/{${path.basename(main)},x}`, /main checkout/i],
    ['Bash', 'rm -rf {.git,dist}', /\.git/],
    // I3: cmd's spellings from Git Bash and glued switches.
    ['Bash', `cmd //c rd //s //q "${main}"`, /main checkout/i],
    ['PowerShell', `cmd /c rmdir /S/Q "${main}"`, /main checkout/i],
    ['PowerShell', `cmd /c rd/s/q "${main}"`, /main checkout/i],
    // I4: PowerShell expressions and arrays.
    ['PowerShell', `Remove-Item (Join-Path "${path.dirname(main)}" ${path.basename(main)}) -Recurse`, /can't resolve/i],
    ['PowerShell', `Remove-Item ('${main}') -Recurse`, /main checkout/i],
    ['PowerShell', `Remove-Item @('${temp}\\t282\\x','${main}') -Recurse`, /main checkout/i],
    ['PowerShell', 'Remove-Item -Recurse -Force (Resolve-Path ..\\..)', /can't resolve/i],
    // Minors: a lone `/c` is the C: drive to rm, and prefixes run the delete all the same.
    // Windows only: Git Bash's `/c` is the C: drive; on Linux it is a folder at the root (lib.mjs normalizePath).
    ...(process.platform === 'win32' ? [['Bash', 'rm -rf dist /c', /\.claude|main checkout/i]] : []),
    ['Bash', `env X=1 rm -rf "${posix(main)}"`, /main checkout/i],
    ['Bash', `command rm -rf "${posix(main)}"`, /main checkout/i],
    ['Bash', `time -p rm -rf "${posix(main)}"`, /main checkout/i],
    ['Bash', `nohup rm -rf "${posix(main)}"`, /main checkout/i],
    ['Bash', `timeout -s KILL 60 rm -rf "${posix(main)}"`, /main checkout/i],
    ['Bash', `sudo -u root rm -rf "${posix(main)}"`, /main checkout/i],
    ['Bash', `busybox rm -rf "${posix(main)}"`, /main checkout/i],
    ['Bash', `r''m -rf "${posix(main)}"`, /main checkout/i],
    ['PowerShell', `& rm -r "${main}"`, /main checkout/i],
    ['PowerShell', `. rm -r "${main}"`, /main checkout/i],
    ['PowerShell', `iex "Remove-Item -Recurse '${main}'"`, /main checkout/i],
  ];
  const run = (cmd, tool) => everySession(cmd, { tool });
  it('denies each', () => expectAll(denied(), run, { deny: true }));
  it('allows the ordinary forms of the same', () => {
    const allowed = [
      ['Bash', 'cd apps && rm -rf x/dist'],
      ['Bash', `cd "$SCRATCH" && rm -rf "${posix(temp)}/t282/x"`],
      ['Bash', 'rm -rf apps/{x,y}/dist'],
      ['Bash', `rm -rf ${escaped(temp)}/t282/x`],
      ['Bash', 'cmd //c rd //s //q apps\\x\\dist'],
      ['PowerShell', `Remove-Item ('${temp}\\t282\\x') -Recurse`],
      ['Bash', 'env rm -rf apps/x/dist'],
    ];
    expectAll(allowed, run, { deny: false });
  });
});

describe('fix round 1: a glob is judged by what it can match', () => {
  const posix = (p) => p.replaceAll('\\', '/');
  const run = (cmd, tool, cwd = wt) => everySession(cmd, { tool, cwd });
  const parent = () => posix(path.dirname(main));
  const base = () => path.basename(main);
  it('denies a glob that can match a checkout, the main checkout or ~/.claude', () => {
    const denied = [
      ['Bash', 'rm -rf ../w*', /checkout/i],
      ['Bash', `rm -rf "${posix(main)}/.claude/worktrees/"*`, /checkout/i],
      ['PowerShell', `Remove-Item -Recurse -Force "${main}\\.claude\\worktrees\\w*"`, /checkout/i],
      ['Bash', `rm -rf "${parent()}/${base().slice(0, -3)}"*`, /main checkout/i],
      ['Bash', `rm -rf "${parent()}/${base().slice(0, -1)}"?`, /main checkout/i],
      ['Bash', `rm -rf "${parent()}/[${base()[0]}]${base().slice(1)}"`, /main checkout/i],
      ['Bash', `rm -rf "${posix(path.dirname(home))}/Home"*`, /\.claude/],
      ['Bash', 'rm -rf ~/.cla[u]de', /\.claude/],
      ['Bash', 'rm -rf ~/.[a-z]*', /\.claude/],
      ['Bash', 'rm -rf ~/.c*/skills', /\.claude/],
    ];
    expectAll(denied, run, { deny: true });
    const fromMain = [['Bash', 'rm -rf .claude/worktrees/w*', /checkout/i]];
    expectAll(fromMain, (cmd, tool) => run(cmd, tool, main), { deny: true });
  });
  it('allows a glob whose matches are all ordinary', () => {
    const allowed = [
      ['Bash', 'rm -rf apps/*/node_modules'],
      ['Bash', 'rm -rf apps/x/*'],
      ['Bash', 'rm -rf *.egg-info'],
      ['Bash', `rm -rf "${posix(temp)}/t28"*`],
      ['Bash', 'rm -rf ~/*.bak'],
      ['PowerShell', 'Remove-Item -Recurse -Force apps\\*\\dist'],
    ];
    expectAll(allowed, run, { deny: false });
  });
});

// Fix round 2, item 7: find from a checkout root is refused because it walks the checkout's .git as well.
const FIND_ROOT = /find from a checkout root also walks its \.git, so start it from a subfolder/;
const FIND_NO_TEST = /names no -name or -path test/;

describe('fix round 1: find, judged by its start folders, and interpreter deletes', () => {
  const posix = (p) => p.replaceAll('\\', '/');
  const run = (cmd, tool) => everySession(cmd, { tool });
  it('denies find -delete or -exec/-execdir with a delete from a protected start, or an unknown one', () => {
    const denied = [
      ['Bash', `find "${posix(main)}" -delete`, FIND_ROOT],
      ['Bash', 'find ~/.claude -delete', /\.claude/],
      ['Bash', `find "${posix(main)}" -name "*.orig" -delete`, FIND_ROOT],
      // Lead's decision (round 3): from a worktree root (its .git a file) only a find that names what it deletes passes.
      ['Bash', 'find . -delete', FIND_NO_TEST],
      ['Bash', 'find -delete', FIND_NO_TEST],
      ['Bash', 'find . -type f -delete', FIND_NO_TEST],
      ['Bash', 'find . -name x -o -delete', FIND_NO_TEST],
      ['Bash', 'find . -name ".g*" -delete', /can match \.git/],
      ['Bash', 'find ~/.claude -mindepth 1 -exec rm -f {} +', /\.claude/],
      ['Bash', 'find "$X" -name "*.tmp" -delete', /variable/i],
    ];
    expectAll(denied, run, { deny: true });
  });
  it("allows a find that names what it deletes from a worktree root, whose .git is a file (lead's decision, round 3)", () => {
    const allowed = [
      ['Bash', 'find . -name "*.orig" -delete'],
      ['Bash', 'find -L . -name dist -execdir rm -rf {} +'],
      ['Bash', 'find . -name dist -exec rm -rf {} +'],
    ];
    expectAll(allowed, run, { deny: false });
    expectAll(allowed, (cmd, tool) => guard('git-guard.mjs', cmd, { tool, name: 'api' }), { deny: false });
  });
  it('allows find from an ordinary folder, and find without a delete', () => {
    const allowed = [
      ['Bash', 'find apps -name "*.log" -delete'],
      ['Bash', 'find apps/x -type d -name dist -exec rm -rf {} +'],
      ['Bash', 'find . -name "*.log"'],
      ['Bash', 'find . -name "*.ts" -exec grep -l rm {} +'],
    ];
    expectAll(allowed, run, { deny: false });
  });
  // Owner's ruling (2026-12-04): an interpreter's inline recursive delete is refused for every session.
  it('denies an inline recursive delete in node, python, rimraf or .NET', () => {
    const denied = [
      ['Bash', `node -e "require('fs').rmSync('apps/x',{recursive:true})"`],
      ['Bash', `node --eval "fs.rmSync(p, { recursive: true, force: true })"`],
      ['Bash', `node -e "require('fs').rmdirSync('apps/x', {recursive:true})"`],
      ['Bash', `node -e "require('fs').rm('apps/x', {recursive:true}, () => {})"`],
      ['Bash', `python -c "import shutil; shutil.rmtree('apps/x')"`],
      ['PowerShell', `python3 -c "import shutil; shutil.rmtree('apps/x')"`],
      ['Bash', 'npx rimraf apps/x'],
      ['Bash', 'npx -y rimraf@5 apps/x'],
      ['Bash', 'rimraf apps/x'],
      ['PowerShell', `[IO.Directory]::Delete('${temp}\\t282\\x', $true)`],
      ['PowerShell', `[System.IO.Directory]::Delete('${temp}\\t282\\x', $true)`],
      ['Bash', `bash -c "node -e \\"require('fs').rmSync('x',{recursive:true})\\""`],
    ];
    expectAll(denied.map(([t, c]) => [t, c, /plain recursive delete/i]), run, { deny: true });
  });
  it('allows interpreter code that deletes nothing recursively, and text that mentions it', () => {
    const allowed = [
      ['Bash', 'node -e "console.log(1)"'],
      ['Bash', `node -e "require('fs').rmSync('apps/x/a.txt')"`],
      ['Bash', 'python -c "print(1)"'],
      ['PowerShell', `[IO.Directory]::Delete('${temp}\\t282\\x')`],
      ['Bash', 'git commit -q -m "shutil.rmtree and rimraf are refused"'],
      ['Bash', 'npx -y pnpm@12.4.1 test:hooks'],
    ];
    expectAll(allowed, run, { deny: false });
  });
});

describe('fix round 2: path spellings, spaced cd, common parameters and interpreter forms', () => {
  const posix = (p) => p.replaceAll('\\', '/');
  const run = (cmd, tool) => everySession(cmd, { tool });
  // Item 1: cmd and PowerShell drop a path part's trailing dots and spaces, and read a FileSystem:: provider path.
  it('denies a protected place spelled with trailing dots or spaces (Windows)', (t) => {
    if (!isWin) return t.skip('Windows path rule');
    const denied = [
      ['PowerShell', `Remove-Item -Recurse -Force '${main}.'`, /main checkout/i],
      ['PowerShell', `Remove-Item -Recurse -Force "${main}. ."`, /main checkout/i],
      ['PowerShell', `cmd /c rd /s /q "${main}..."`, /main checkout/i],
      ['PowerShell', 'Remove-Item -Recurse -Force "~\\.claude."', /\.claude/],
      ['PowerShell', `Remove-Item -Recurse -Force '${main}\\.git.'`, /\.git/],
      ['PowerShell', `Remove-Item -Recurse -Force "${main}\\.claude\\worktrees\\w1 "`, /checkout/i],
      ['PowerShell', `Set-Location "${main}."; Remove-Item -Recurse -Force .`, /main checkout/i],
    ];
    expectAll(denied, run, { deny: true });
    expectAll([['PowerShell', `Remove-Item -Recurse -Force "${wt}\\apps\\x."`]], run, { deny: false });
  });
  it('denies a protected place behind a FileSystem:: provider prefix, and refuses any other provider path', () => {
    const denied = [
      ['PowerShell', `Remove-Item -Recurse -Force 'Microsoft.PowerShell.Core\\FileSystem::${main}'`, /main checkout/i],
      ['PowerShell', `Remove-Item -Recurse -Force 'FileSystem::${main}'`, /main checkout/i],
      ['PowerShell', `Remove-Item -Recurse -Force -LiteralPath 'FileSystem::${home}\\.claude'`, /\.claude/],
      ['PowerShell', 'Remove-Item -Recurse -Force Registry::HKEY_CURRENT_USER\\Software\\x', /provider/i],
    ];
    expectAll(denied, run, { deny: true });
    expectAll([['PowerShell', `Remove-Item -Recurse -Force 'FileSystem::${path.join(temp, 't282', 'x')}'`]], run, { deny: false });
    const writer = (cmd, tool) => guard('git-guard.mjs', cmd, { tool, name: 'api' });
    expectAll([['PowerShell', `Remove-Item -Recurse -Force 'FileSystem::${main}\\apps\\x'`, /outside/i]], writer, { deny: true });
    expectAll([['PowerShell', `Remove-Item -Recurse -Force 'FileSystem::${wt}\\apps\\x'`]], writer, { deny: false });
  });
  // Item 2: cmd's cd takes the rest of its line as one folder; other shells fail a cd with two words.
  it("judges cmd's cd /d with a spaced folder as that folder, and a spaced cd elsewhere as an unknown folder", () => {
    const denied = [
      ['PowerShell', `cmd /c "cd /d ${home} && rd /s /q .claude"`, /\.claude/],
      ['Bash', `cmd //c "cd /d ${home} && rd /s /q .claude"`, /\.claude/],
      ['Bash', `cd ${posix(home)} && rm -rf .claude`, /folder this guard can't know/i],
      ['PowerShell', `cd ${home}; Remove-Item -Recurse .claude`, /folder this guard can't know/i],
    ];
    expectAll(denied, run, { deny: true });
    const allowed = [
      ['PowerShell', `cmd /c "cd /d ${home} && rd /s /q projects\\old"`],
      // A block's closing brace after the folder is no second word.
      ['PowerShell', `if ($true) { cd "${temp}" }; Remove-Item -Recurse t282\\x`],
    ];
    expectAll(allowed, run, { deny: false });
  });
  // Item 6: PowerShell's common parameters take a value, which is no target.
  it("reads PowerShell's common parameters and their values as no target", () => {
    const merger = (cmd, tool) => guard('git-guard.mjs', cmd, { tool, name: 'merger' });
    const x = path.join(temp, 't282', 'x');
    const allowed = [
      ['PowerShell', `Remove-Item -Recurse -Force "${x}" -ErrorAction SilentlyContinue`],
      ['PowerShell', `Remove-Item -Recurse -Force "${x}" -ea 0`],
      ['PowerShell', `Remove-Item -Recurse "${x}" -ErrorVariable ev -WarningAction Ignore`],
      ['PowerShell', `Remove-Item -Recurse "${x}" -ev err -wa 0 -OutVariable o -InformationAction Ignore`],
      ['PowerShell', `Remove-Item -Recurse "${x}" -ErrorA Stop`],
    ];
    expectAll(allowed, merger, { deny: false });
    expectAll([['PowerShell', `Remove-Item -Recurse -ErrorAction Stop "${main}"`, /main checkout/i]], run, { deny: true });
  });
  // Item 8: the cheap interpreter forms of ruling 3.
  it('denies combined interpreter flags, .Delete($true) on a folder object, and judges a shell-out by its inner command', () => {
    const PLAIN = /plain recursive delete/i;
    const denied = [
      ['Bash', `node -pe "require('fs').rmSync('apps/x',{recursive:true})"`, PLAIN],
      ['Bash', `node --eval="require('fs').rmSync('apps/x',{recursive:true})"`, PLAIN],
      ['Bash', `python -Ic "import shutil; shutil.rmtree('apps/x')"`, PLAIN],
      ['PowerShell', `(Get-Item '${temp}\\t282\\x').Delete($true)`, PLAIN],
      ['PowerShell', `[System.IO.DirectoryInfo]::new('${temp}\\t282\\x').Delete($true)`, PLAIN],
      ['PowerShell', `$d = Get-Item '${temp}\\t282\\x'; $d.Delete($true)`, PLAIN],
      // A string command splits at spaces as its shell would, so these name a place without one.
      ['Bash', `node -e "require('child_process').execSync('rm -rf ~/.claude')"`, /\.claude/],
      ['Bash', `node -e "require('child_process').spawnSync('rm', ['-rf', '${posix(main)}'])"`, /main checkout/i],
      ['Bash', `python -c "import os; os.system('rm -rf ~/.claude')"`, /\.claude/],
      ['Bash', `python3 -c "import subprocess; subprocess.run(['rm', '-rf', '${posix(main)}'])"`, /main checkout/i],
    ];
    expectAll(denied, run, { deny: true });
    const allowed = [
      ['Bash', `node -e "require('child_process').execSync('rm -rf apps/x/dist', { stdio: 'inherit' })"`],
      ['Bash', `python -c "import os; os.system('rm -rf apps/x/dist')"`],
      ['PowerShell', '(Get-Item apps\\x\\b.txt).Delete()'],
      ['Bash', 'git commit -q -m "(Get-Item x).Delete($true) is refused"'],
    ];
    expectAll(allowed, run, { deny: false });
  });
});

describe('fix round 3: PowerShell lists, package runners, the refusal texts and redirects', () => {
  const run = (cmd, tool) => everySession(cmd, { tool });
  // Item 1: a PowerShell list written with a space after each comma is one list, with no empty target in it.
  it('reads a PowerShell list with spaces after its commas, and a simple @(...) of literals, as its items', () => {
    const allowed = [
      ['PowerShell', 'Remove-Item -Recurse -Force dist, build -ErrorAction SilentlyContinue'],
      ['PowerShell', 'Remove-Item "dist", "build" -Recurse -Force'],
      ['PowerShell', 'Remove-Item -Path dist, build -Recurse -Force'],
      ['PowerShell', 'Remove-Item @("dist", "build") -Recurse -Force'],
      ['PowerShell', 'Remove-Item -Recurse -Force apps\\x\\dist,'],
    ];
    expectAll(allowed, run, { deny: false });
    const denied = [
      ['PowerShell', `Remove-Item -Recurse -Force dist, '${main}'`, /main checkout/i],
      ['PowerShell', 'Remove-Item -Recurse -Force dist, .git', /\.git/],
      ['PowerShell', 'Remove-Item @("dist", ".git") -Recurse', /\.git/],
      ['PowerShell', 'Remove-Item @("dist", (Join-Path a b)) -Recurse', /can't resolve/i],
      ['Bash', 'rm -rf ""', /empty/i],
    ];
    expectAll(denied, run, { deny: true });
  });
  // Item 2: rimraf is refused only as the program a package runner runs.
  it('refuses rimraf only as the program a package runner runs', () => {
    const allowed = [
      ['Bash', 'npx -y pnpm@12.4.1 why rimraf'],
      ['Bash', 'npm view rimraf version'],
      ['PowerShell', 'npx -y pnpm@12.4.1 add -D rimraf'],
    ];
    expectAll(allowed, run, { deny: false });
    const denied = ['npx rimraf apps/x', 'npx -y rimraf@5 apps/x', 'pnpm exec rimraf apps/x', 'pnpm dlx rimraf apps/x', 'npx -y pnpm@12.4.1 exec rimraf apps/x', 'npm exec -- rimraf apps/x'];
    expectAll(denied.map((c) => ['Bash', c, /plain recursive delete/i]), run, { deny: true });
  });
  // Item 5: the unknown-folder reason names the unquoted spaced cd; PowerShell's `*>` is a redirect, and keeps the `*` of a delete.
  it('names a cd whose folder has a space and no quotes in the unknown-folder reason', () => {
    expectAll([['Bash', `cd ${home} && rm -rf .claude`, /a `cd` whose folder has a space and no quotes/]], run, { deny: true });
  });
  it('reads `*> $null` and `*>&1` as redirects, and still judges the `*` of a Bash delete written `*>`', () => {
    const allowed = [
      ['PowerShell', `cd "${wt}\\apps" *> $null; Remove-Item -Recurse -Force x\\dist`],
      ['PowerShell', `cd "${wt}\\apps" *>&1; Remove-Item -Recurse -Force x\\dist`],
    ];
    expectAll(allowed, run, { deny: false });
    expectAll([['Bash', 'rm -rf dist *>/dev/null', /checkout|\.git/i]], run, { deny: true });
  });
  // Item 6: the temp-only roles are told where they may delete, not about a worktree they don't have.
  it("tells the merger and the read-only roles their own place in the refusal", () => {
    for (const name of ['merger', 'omni-reviewer', 'test-runner', 'live-checker']) {
      const r = guard('git-guard.mjs', 'rm -rf node_modules', { name });
      expectDenied(r, `${name}: rm -rf node_modules`, /Name the literal path of a folder inside the OS temp folder, outside its claude and omni-scratch folders/);
      assert.doesNotMatch(r.reason, /your own worktree|your scratch folder/, name);
    }
  });
});

describe("fix pass #279: the every-session refusal names no role's places (item 2), and an escaped space joins (item 4)", () => {
  it('tells the lead and test-runner to name a literal path, not about a worktree or scratch folder they may not have', () => {
    for (const name of [undefined, 'test-runner']) {
      const r = everySession('rm -rf "$X"', { name });
      expectDenied(r, `${name ?? 'lead'}: rm -rf "$X"`, /Name the literal path of the folder to delete\./);
      assert.doesNotMatch(r.reason, /your own worktree|your scratch folder/, name ?? 'lead');
    }
  });
  it('joins a backslash-escaped space in a / path, so a writer may delete in its scratch folder under a spaced temp (item 4)', () => {
    const spaced = path.join(tmpDir('spaced-'), 'Home Office'); // the owner's temp folder has a space
    for (const w of ['w1', 'w2']) fs.mkdirSync(path.join(spaced, 'omni-scratch', w, 'probe'), { recursive: true });
    const extraEnv = { TEMP: spaced, TMP: spaced, TMPDIR: spaced };
    const escapedIn = (w) => `rm -rf ${path.join(spaced, 'omni-scratch', w, 'probe').replaceAll('\\', '/').replaceAll(' ', '\\ ')}`;
    const own = escapedIn('w1');
    expectAllowed(guard('git-guard.mjs', own, { name: 'android', extraEnv }), own);
    expectAllowed(guard('guard-bash.mjs', own, { extraEnv }), own);
    expectDenied(guard('git-guard.mjs', escapedIn('w2'), { name: 'android', extraEnv }), escapedIn('w2'), /Home Office[\\/]omni-scratch[\\/]w2/);
  });
  it('reads a deleter named with .cmd or .bat as that deleter (item 8)', () => {
    for (const cmd of ['ls | xargs C:/tools/RM.CMD -rf', 'ls | xargs rmdir.bat -r']) {
      expectDenied(everySession(cmd), cmd, /computes \(xargs, parallel\)/);
    }
  });
  it("keeps the writer's own places in git-guard's role refusal", () => {
    const r = guard('git-guard.mjs', `rm -rf "${main}"`, { name: 'android' });
    expectDenied(r, 'android: rm -rf <main>', /your own worktree .* and your scratch folder/);
  });
});
