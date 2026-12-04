// #302 (spec #291 stories 34-35, #289): the rest of a heredoc's opener line is command text. Bash runs what follows
// `<<'EOF'` on that line (`cat <<'EOF' && pkill node`), so each guard that strips heredocs must judge it as it would
// the same command without the heredoc, while a heredoc's body stays text for any command that isn't a shell.
// Every probe string lives here, never on a shell line (sim 0028).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { cleanup, git, hook, makeRepo, tmpDir } from './_helpers.mjs';

after(cleanup);

// A main checkout with a writer's worktree, a stand-in home and a stand-in OS temp folder, as recursive-delete's tests
// set up: the guards read home and temp from the environment, so the real ones are never named.
let main;
let wt;
let home;
let temp;
before(() => {
  main = makeRepo({ 'a.txt': 'a\n', 'apps/x/b.txt': 'b\n' });
  wt = path.join(main, '.claude', 'worktrees', 'w1');
  git(main, 'worktree', 'add', '-q', '-b', 'worktree-w1', wt);
  home = path.join(tmpDir('home-'), 'Home Office');
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  temp = tmpDir('temp-');
  fs.mkdirSync(path.join(temp, 'omni-scratch', 'w1'), { recursive: true });
});

/** The decision and reason of `script` (run as the agent `name`, or as the lead with none) on `command` from `cwd`. */
function guard(script, command, { name, cwd = wt } = {}) {
  const input = { tool_name: 'Bash', tool_input: { command }, cwd };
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

const show = (cmd) => cmd.replaceAll('\n', ' / ');
/** Run every case and fail once, listing each case that went the wrong way. */
function expectAll(cases, judge, { deny }) {
  const wrong = [];
  for (const [cmd, why] of cases) {
    const r = judge(cmd);
    const ok = deny ? r.decision === 'deny' && (!why || why.test(r.reason)) : r.decision === null;
    if (!ok) wrong.push(`${show(cmd)} -> ${r.decision ?? 'allow'} ${r.reason.slice(0, 160)}${r.stderr.slice(0, 160)}`);
  }
  assert.deepEqual(wrong, [], `${deny ? 'should be refused' : 'should pass'}:\n${wrong.join('\n')}`);
}

const KILL = /stop the specific PID/i;
const DELETE = /recursive-delete guard/i;
const FORCE = /forced push/i;
const GH = /gh pr close/;

describe('guard-bash (every session): what follows a heredoc opener is judged', () => {
  const everySession = (cmd) => guard('guard-bash.mjs', cmd);
  it('refuses a kill by name or a variable-built recursive delete chained after the opener', () => {
    expectAll([
      ["cat <<'EOF' && taskkill /IM node.exe /F\nnotes\nEOF", KILL],
      ["git commit -F - <<'EOF' && pkill node\nfeat: x\nEOF", KILL],
      ["cat <<EOF; killall node\nnotes\nEOF", KILL],
      ["cat <<-'EOF' || pkill -f vite\n\tnotes\n\tEOF", KILL],
      // Two heredocs on one line: their bodies follow in order, and the line's tail still runs.
      ["cat <<'A' <<'B' && pkill node\na\nA\nb\nB", KILL],
      ["cat <<'EOF' && rm -rf \"$SCRATCH\"\nnotes\nEOF", DELETE],
    ], everySession, { deny: true });
  });
  it('passes a plain heredoc commit and a heredoc whose body only mentions a kill or delete', () => {
    expectAll([
      ["git commit -F - <<'EOF'\nfeat: x\n\nnever pkill node or rm -rf \"$X\"\nEOF"],
      ["cat > notes.txt <<'EOF'\ntaskkill /IM node.exe is refused\nEOF"],
      ["cat <<'EOF' > notes.txt\ntaskkill /IM node.exe is refused\nEOF"],
      ["git commit -m \"$(cat <<'EOF'\nfeat: x && pkill node\nEOF\n)\""],
      ["cat <<'A' <<'B' && git status\npkill node\nA\nkillall node\nB"],
    ], everySession, { deny: false });
  });
});

describe('git-guard (every session): what follows a heredoc opener is judged', () => {
  const lead = (cmd) => guard('git-guard.mjs', cmd);
  it('refuses a force push chained after a heredoc commit', () => {
    expectAll([
      ["git commit -F - <<'EOF' && git push --force origin t1\nfeat: x\nEOF", FORCE],
      ["git commit -F - <<EOF; git push -f origin t1\nfeat: x\nEOF", FORCE],
      ["cat <<'A' <<'B' && git push origin +t1\na\nA\nb\nB", FORCE],
    ], lead, { deny: true });
  });
  it("passes the lead's plain heredoc commit and a heredoc fed to gh issue create --body-file -", () => {
    expectAll([
      ["git commit -F - <<'EOF'\nfeat: x\n\nwhy git push --force is refused\nEOF"],
      ["gh issue create --title t --body-file - <<'EOF'\nwhy git push --force and gh pr close 5 are refused\nEOF"],
    ], lead, { deny: false });
  });
});

describe('git-guard (by role): what follows a heredoc opener is judged', () => {
  it('refuses a read-only role a gh write chained after the opener', () => {
    for (const name of ['omni-reviewer', 'merger']) {
      expectAll([
        ["cat <<'EOF' && gh pr close 5\nnotes\nEOF", GH],
        ["gh pr view 5 --json body <<'EOF' | cat; gh pr close 5\nx\nEOF", GH],
        // An unquoted second heredoc on the line runs its substitutions.
        ["cat <<'A' <<B\na\nA\n$(gh pr close 5)\nB", GH],
      ], (cmd) => guard('git-guard.mjs', cmd, { name }), { deny: true });
    }
  });
  it('passes a read-only role a heredoc whose body only mentions a gh write', () => {
    expectAll([
      ["cat > notes.txt <<'EOF'\ngh pr close 5 is refused\nEOF"],
      // A quoted second heredoc's body is text, substitutions included.
      ["cat <<'A' <<'B'\na\nA\n$(gh pr close 5)\nB"],
    ], (cmd) => guard('git-guard.mjs', cmd, { name: 'omni-reviewer' }), { deny: false });
  });
  it("refuses a writer a recursive delete outside its places chained after the opener", () => {
    const outside = `${main.replaceAll('\\', '/')}/apps/x`;
    expectAll([[`cat <<'EOF' && rm -rf "${outside}"\nnotes\nEOF`, /outside/i]], (cmd) => guard('git-guard.mjs', cmd, { name: 'setup-writer' }), { deny: true });
  });
  it("passes a writer's plain heredoc commit", () => {
    expectAll([["git commit -F - <<'EOF'\nfeat: x\n\nwhy gh pr close 5 and git push --force are refused\nEOF"]], (cmd) => guard('git-guard.mjs', cmd, { name: 'setup-writer' }), { deny: false });
  });
});
