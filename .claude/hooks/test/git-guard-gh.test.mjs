// git-guard's gh rule (#283, #299): every named roster role reads GitHub through gh and never writes to it; the lead does.
// The hook seam (the first describes) proves each role reaches the rule; the command cases call gh-reads.mjs's ghWrite
// directly, once each, since the rule reads only the command and not the role or the shell tool.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { ghWrite } from '../gh-reads.mjs';
import { cleanup, decisionOf, hook, makeRepo, reasonOf, run } from './_helpers.mjs';

after(cleanup);

const SCRIPT = hook('git-guard.mjs');
const SHELLS = ['Bash', 'PowerShell', 'Monitor'];
const GH_READERS = ['omni-reviewer', 'test-runner', 'live-checker', 'merger', 'scout'];

let repo;
before(() => {
  repo = makeRepo({ 'a.txt': 'a\n' });
});

/** The guard's result for `command`, sent by `tool` from the temp repo, as the agent `role`, or as the lead with none. */
function guard(command, { role, tool = 'Bash' } = {}) {
  const input = { tool_name: tool, tool_input: { command }, cwd: repo };
  if (role) Object.assign(input, { agent_id: 'a1', agent_type: role });
  return run(SCRIPT, input, { env: { CLAUDE_PROJECT_DIR: repo }, args: role ? [role] : [] });
}

// Through the hook, as `role` on each of `tools`.
function hookRefused(command, role, why, tools = ['Bash']) {
  for (const tool of tools) {
    const r = guard(command, { role, tool });
    assert.equal(decisionOf(r), 'deny', `${role} ${tool}: ${command} should be refused (${r.stderr})`);
    if (why) assert.match(reasonOf(r), why, `${role} ${tool}: ${command}`);
  }
}

function hookAllowed(command, role, tools = ['Bash']) {
  for (const tool of tools) {
    const r = guard(command, { role, tool });
    assert.equal(decisionOf(r), null, `${role ?? 'lead'} ${tool}: ${command} should pass, got: ${reasonOf(r)}${r.stderr}`);
    assert.equal(r.status, 0, `${role ?? 'lead'} ${tool}: ${command} exit`);
  }
}

// The rule itself: ghWrite's refusal reason, or null when every gh call in the command only reads.
function refused(command, why) {
  const reason = ghWrite(command, repo);
  assert.ok(reason, `${command} should be refused`);
  if (why) assert.match(reason, why, command);
}

function allowed(command) {
  assert.equal(ghWrite(command, repo), null, `${command} should pass`);
}

// The hook seam: each role reaches the rule on every shell tool, with a write, a wrapped write, an api write and reads.
const SEAM_WRITES = [
  ['timeout 30 bash -c "gh pr close 5"', /gh pr close/],
  ['gh api -X POST repos/{owner}/{repo}/issues/5/comments -f body=x', /gh api/],
  ['GH_PAGER="gh pr close 5" gh pr view 5', /pager/i],
];
const SEAM_READS = ['gh api repos/{owner}/{repo}/issues/283 --jq .author_association', 'git log -1 && gh run list --limit 3'];

describe('git-guard, gh: the read-only roles, the merger and the scout write nothing to GitHub', () => {
  for (const role of GH_READERS) {
    it(`${role} is refused gh pr close on every shell tool`, () => hookRefused('gh pr close 5', role, /gh pr close/, SHELLS));
    it(`${role} may run gh pr view on every shell tool`, () => hookAllowed('gh pr view 5 --json title,state', role, SHELLS));
    for (const [cmd, why] of SEAM_WRITES) it(`${role} is refused: ${cmd}`, () => hookRefused(cmd, role, why));
    for (const cmd of SEAM_READS) it(`${role} may run: ${cmd}`, () => hookAllowed(cmd, role));
  }
});

// #279 fix pass, item 3: a refusal suggests no route the same role is refused.
describe('git-guard: a gh read-only role is not told to use gh --body-file', () => {
  for (const role of GH_READERS) {
    it(`${role}'s refusals leave out gh --body-file`, () => {
      for (const cmd of ['gh pr close 5', 'git push --force origin x']) {
        const r = guard(cmd, { role });
        assert.equal(decisionOf(r), 'deny', `${role}: ${cmd}`);
        assert.doesNotMatch(reasonOf(r), /--body-file/, `${role}: ${cmd}`);
      }
    });
  }
  it('still tells the lead about gh --body-file', () => assert.match(reasonOf(guard('git push --force origin x')), /gh \.\.\. --body-file/));
  it('tells a read-only role no git commit -F either, and a committing role still', () => {
    assert.doesNotMatch(reasonOf(guard('git push origin x', { role: 'omni-reviewer' })), /git commit -F/);
    for (const role of ['merger', 'scout']) assert.match(reasonOf(guard('git push --force origin x', { role })), /git commit -F/, role);
  });
});

// #299 (sim 0028): only the lead writes to GitHub. Each writer is refused a gh write with a reason that sends the
// change to its report, reads still pass, and its refusals stop suggesting gh --body-file.
const WRITERS = ['database', 'api', 'windows', 'android', 'setup-writer', 'docs-writer'];
const WRITER_WRITES = [
  ['gh pr close 5', /gh pr close/],
  ['gh issue create --title t --body b', /gh issue create/],
  ['gh api -X POST repos/{owner}/{repo}/issues -f title=t', /gh api/],
];
const WRITER_READS = ['gh issue view 299 --json number,title,author,body,labels,comments', 'gh api repos/{owner}/{repo}/issues/299 --jq .author_association'];
const LEAD_FILES = /the lead files GitHub changes.*report/i;

describe('git-guard, gh: the writers read GitHub and leave its changes to the lead', () => {
  for (const role of WRITERS) {
    for (const [cmd, what] of WRITER_WRITES) {
      it(`${role} is refused, the lead filing it: ${cmd}`, () => {
        hookRefused(cmd, role, what);
        hookRefused(cmd, role, LEAD_FILES);
      });
    }
    for (const cmd of WRITER_READS) it(`${role} may run: ${cmd}`, () => hookAllowed(cmd, role));
    it(`${role}'s refusals leave out gh --body-file`, () => {
      for (const cmd of ['gh pr close 5', 'git push --force origin x']) {
        const r = guard(cmd, { role });
        assert.equal(decisionOf(r), 'deny', `${role}: ${cmd}`);
        assert.doesNotMatch(reasonOf(r), /--body-file/, `${role}: ${cmd}`);
      }
    });
    // settings.json's unnamed run fires on the writer's calls too, knowing it only by the payload's agent_type.
    it(`${role}'s refusal by the every-session run leaves out gh --body-file`, () => {
      const input = { tool_name: 'Bash', tool_input: { command: 'git push --force origin x' }, cwd: repo, agent_id: 'a1', agent_type: role };
      const r = run(SCRIPT, input, { env: { CLAUDE_PROJECT_DIR: repo } });
      assert.equal(decisionOf(r), 'deny', role);
      assert.doesNotMatch(reasonOf(r), /--body-file/, role);
      assert.match(reasonOf(r), /git commit -F/, role);
    });
  }
});

describe('git-guard, gh: the lead keeps its gh', () => {
  for (const cmd of ['gh pr close 5', 'gh issue comment 283 --body x', 'gh issue create --title t --body b', 'gh api -X POST repos/{owner}/{repo}/issues -f title=t', 'timeout 30 bash -c "gh pr close 5"']) {
    it(`the lead may run: ${cmd}`, () => hookAllowed(cmd, undefined));
  }
});

// The owner's ruling (2026-12-05): a subagent is a payload with agent_id. Claude Code also sets agent_type on a main
// session started with `claude --agent <name>` (hooks docs, "Common input fields"), and that session writes like the lead.
describe('git-guard, gh: the every-session run takes agent_id, not agent_type, as the mark of a subagent', () => {
  /** The unnamed run's result for `command`, with exactly the payload fields `fields`. */
  const payload = (command, fields, tool) => run(SCRIPT, { tool_name: tool, tool_input: { command }, cwd: repo, ...fields }, { env: { CLAUDE_PROJECT_DIR: repo } });
  const CASES = [
    ['a subagent (agent_type and agent_id)', { agent_type: 'general-purpose', agent_id: 'a1' }, 'deny'],
    ['a subagent whose payload lacks agent_type (agent_id only)', { agent_id: 'a1' }, 'deny'],
    ['a main session started with --agent (agent_type only)', { agent_type: 'fleetview' }, null],
    ['the lead (neither)', {}, null],
  ];
  for (const [who, fields, decision] of CASES) {
    it(`${decision ? 'refuses' : 'lets'} ${who} gh pr close, on every shell tool`, () => {
      for (const tool of SHELLS) {
        const r = payload('gh pr close 5', fields, tool);
        assert.equal(decisionOf(r), decision, `${who} ${tool}: ${reasonOf(r)}${r.stderr}`);
        assert.equal(r.status, 0, `${who} ${tool} exit`);
      }
    });
  }
  it("labels a subagent's gh refusal with its type, not every session", () => {
    const r = payload('gh pr close 5', { agent_type: 'general-purpose', agent_id: 'a1' }, 'Bash');
    assert.match(reasonOf(r), /^Refused by git-guard \(general-purpose\): /);
  });
});

// The owner's ruling (2026-12-04): every subagent is GitHub read-only, built-in ones included; only the lead, whose
// payload has no agent_id, writes.
describe('git-guard, gh: the every-session run keeps every subagent GitHub read-only', () => {
  /** The unnamed run's result for `command`, as a subagent of type `type` (none: the lead). */
  const unnamed = (command, type, tool = 'Bash') => {
    const input = { tool_name: tool, tool_input: { command }, cwd: repo };
    if (type) Object.assign(input, { agent_id: 'a1', agent_type: type });
    return run(SCRIPT, input, { env: { CLAUDE_PROJECT_DIR: repo } });
  };
  for (const type of ['general-purpose', 'Explore', 'Plan', 'setup-writer', 'omni-reviewer']) {
    it(`${type} is refused gh pr close and may run gh pr view, on every shell tool`, () => {
      for (const tool of SHELLS) {
        const closed = unnamed('gh pr close 5', type, tool);
        assert.equal(decisionOf(closed), 'deny', `${type} ${tool}: ${closed.stderr}`);
        assert.match(reasonOf(closed), LEAD_FILES, `${type} ${tool}`);
        assert.equal(decisionOf(unnamed('gh pr view 5 --json title,state', type, tool)), null, `${type} ${tool}`);
      }
    });
  }
  it('lets the lead, with no agent_id, write', () => {
    for (const tool of SHELLS) assert.equal(decisionOf(unnamed('gh pr close 5', undefined, tool)), null, tool);
  });
  it("leaves gh --body-file out of a built-in subagent's git refusal, and keeps git commit -F", () => {
    const r = unnamed('git push --force origin x', 'general-purpose');
    assert.equal(decisionOf(r), 'deny');
    assert.doesNotMatch(reasonOf(r), /--body-file/);
    assert.match(reasonOf(r), /git commit -F/);
  });
});

// #299 review: PowerShell's backtick is its escape character, never a substitution, so a commit message quoting a gh
// command in backticks is text there; Bash runs the same backticks, and PowerShell runs `$(...)`.
describe('git-guard, gh: backticks are substitution in Bash, an escape in PowerShell', () => {
  const as = (command, tool) => run(SCRIPT, { tool_name: tool, tool_input: { command }, cwd: repo, agent_id: 'a1', agent_type: 'general-purpose' }, { env: { CLAUDE_PROJECT_DIR: repo } });
  const MESSAGE = 'git commit -m "docs: `gh pr close` is the lead\'s to run"';
  it('passes a PowerShell commit message with a backticked gh write', () => {
    const r = as(MESSAGE, 'PowerShell');
    assert.equal(decisionOf(r), null, reasonOf(r));
  });
  it('passes PowerShell text whose backtick escapes a $( and the gh write after it', () => {
    for (const command of ['Write-Output "`$(gh pr close 5)"', 'Write-Output "x `gh pr close 5"']) assert.equal(decisionOf(as(command, 'PowerShell')), null, command);
  });
  it('refuses the same message in Bash and Monitor, where the backticks run gh', () => {
    for (const tool of ['Bash', 'Monitor']) assert.equal(decisionOf(as(MESSAGE, tool)), 'deny', tool);
  });
  it("refuses PowerShell's $( ) substitution, a backslash before it included (no escape there)", () => {
    for (const command of ['git commit -m "x $(gh pr close 5)"', 'git commit -m "x \\$(gh pr close 5)"', 'Write-Output "$(gh pr close 5)"', 'Write-Output @"\n$(gh pr close 5)\n"@']) {
      assert.equal(decisionOf(as(command, 'PowerShell')), 'deny', command);
    }
  });
});

const READS = [
  'gh issue view 283 --json number,title,author,body,labels,comments',
  'gh issue list --label ready-for-agent --json number',
  'gh issue status',
  'gh pr list --state open',
  'gh pr diff 240',
  'gh pr status',
  'gh pr checks 240 --watch',
  'gh run view 123 --log-failed',
  'gh run watch 123',
  'gh run list --branch s279-guards',
  'gh repo view --json name',
  'gh release list',
  'gh workflow list',
  'gh search issues guard --repo Doofess/omnichannel-platform',
  'gh status',
  'gh --version',
  'gh help api',
  'gh auth status',
  'gh api repos/{owner}/{repo}/issues/283 --jq .author_association',
  'git log -1 && gh pr view 5',
];
const WRITES = [
  'gh issue comment 283 --body x',
  'gh pr merge 240 --merge',
  'gh pr create --title t --body b',
  'gh pr edit 240 --add-label x',
  'gh pr review 240 --approve',
  'gh pr ready 240',
  'gh pr reopen 240',
  'gh pr checkout 240',
  'gh issue close 283',
  'gh issue create --title t --body b',
  'gh issue edit 283 --add-label x',
  'gh issue delete 283',
  'gh run rerun 123',
  'gh run cancel 123',
  'gh run delete 123',
  'gh workflow run ci.yml',
  'gh release create v1',
  'gh repo delete x',
  'gh label create x',
  'gh secret set X',
  'gh alias set co "pr close"',
  'gh extension install x/y',
  'gh co 5',
  'git status && gh pr close 5',
];

describe('gh rule: the read list passes and every other gh call is refused', () => {
  for (const cmd of READS) it(`passes: ${cmd}`, () => allowed(cmd));
  for (const cmd of WRITES) it(`refuses: ${cmd}`, () => refused(cmd, /gh read list/));
});

// `gh help api`: "The default HTTP request method is `GET` normally and `POST` if any parameters were added", and
// `--input` sends a request body; "To send the parameters as a `GET` query string instead, use `--method GET`."
const API_GETS = [
  'gh api repos/{owner}/{repo}/pulls --paginate --jq ".[].number"',
  'gh api -X GET search/issues -f q="repo:o/r is:open"',
  'gh api --method GET repos/{owner}/{repo}/issues -F per_page=100',
  'gh api --method=GET repos/{owner}/{repo}/issues --raw-field state=open',
  'gh api -XGET repos/{owner}/{repo}/issues -f state=open',
  'gh api -X GET repos/{owner}/{repo}/issues --input query.json',
  'gh api -H "Accept: application/vnd.github+json" repos/{owner}/{repo}',
  'gh api -i repos/{owner}/{repo}',
  'gh api repos/{owner}/{repo}/contents/a.txt -q .content',
];
const API_WRITES = [
  'gh api -X POST repos/{owner}/{repo}/issues/5/comments',
  'gh api --method DELETE repos/{owner}/{repo}/git/refs/heads/t1',
  'gh api --method=PATCH repos/{owner}/{repo}/pulls/5',
  'gh api -XPUT repos/{owner}/{repo}/pulls/5/merge',
  'gh api -X get -X POST repos/{owner}/{repo}/issues/5/comments',
  'gh api -X',
  'gh api repos/{owner}/{repo}/issues/5/comments -f body=x',
  'gh api repos/{owner}/{repo}/issues/5/comments -F body=x',
  'gh api repos/{owner}/{repo}/issues/5/comments --raw-field body=x',
  'gh api repos/{owner}/{repo}/issues/5/comments --field=body=x',
  'gh api repos/{owner}/{repo}/issues/5/comments -fbody=x',
  'gh api -if body=x repos/{owner}/{repo}/issues/5/comments',
  'gh api repos/{owner}/{repo}/issues/5/comments --input body.json',
  'gh api repos/{owner}/{repo}/issues/5/comments --input=-',
  'gh api graphql -f query="mutation { closePullRequest(input: {pullRequestId: 1}) { clientMutationId } }"',
];

describe('gh rule: gh api passes only as GET', () => {
  for (const cmd of API_GETS) it(`passes: ${cmd}`, () => allowed(cmd));
  for (const cmd of API_WRITES) it(`refuses: ${cmd}`, () => refused(cmd, /gh api/));
});

const WRAPPED_WRITES = [
  'bash -c "gh pr close 5"',
  'pwsh -NoProfile -Command "gh issue comment 283 --body x"',
  'cmd /c gh pr merge 240',
  'echo 5 | xargs gh pr close',
  'env GH_PROMPT_DISABLED=1 gh pr close 5',
  'GH_PROMPT_DISABLED=1 gh pr close 5',
  'timeout 30 gh pr close 5',
  '"C:\\Program Files\\GitHub CLI\\gh.exe" pr close 5',
  '/c/Program\\ Files/GitHub\\ CLI/gh pr close 5',
  'gh.exe pr close 5',
  'Start-Process gh -ArgumentList "pr close 5"',
  '& gh pr close 5',
  'cd docs && gh pr close 5',
  'gh pr -R Doofess/omnichannel-platform close 5',
  'bash -c "gh api -X DELETE repos/{owner}/{repo}/git/refs/heads/t1"',
];
const MENTIONS = [
  'git log -1 --format="gh pr close %h"',
  'git log --grep "gh pr close"',
  'rg -n "gh pr close" .claude/hooks',
  'grep -rn gh .claude/hooks',
  'echo "never gh pr close"',
  'gh pr view 5 -R Doofess/omnichannel-platform',
  'bash -c "gh pr view 5"',
];

describe('gh rule: a wrapped, prefixed or reworded gh write is still refused', () => {
  for (const cmd of WRAPPED_WRITES) it(`refuses: ${cmd}`, () => refused(cmd, /gh/));
  for (const cmd of MENTIONS) it(`passes: ${cmd}`, () => allowed(cmd));
});

// #274's keyword reading (lib.mjs splitKeywords) reaches gh inside loops and blocks; these keep it covered for gh.
const BLOCK_WRITES = [
  ['Bash', 'for n in 5 6; do gh pr close $n; done'],
  ['Bash', 'if true; then gh pr close 5; fi'],
  ['Bash', '{ gh pr close 5; }'],
  ['PowerShell', '& { gh pr close 5 }'],
  ['PowerShell', '5,6 | ForEach-Object { gh pr close $_ }'],
  ['PowerShell', '5 | % { gh pr close $_ }'],
];
const BLOCK_READS = [
  ['Bash', 'for n in 5 6; do gh pr view $n --json title; done'],
  ['PowerShell', '5,6 | ForEach-Object { gh pr view $_ --json title }'],
];

describe('gh rule: a gh write inside a loop or a block is refused', () => {
  for (const [tool, cmd] of BLOCK_WRITES) it(`refuses (${tool}): ${cmd}`, () => refused(cmd, /gh pr close/));
  for (const [tool, cmd] of BLOCK_READS) it(`passes (${tool}): ${cmd}`, () => allowed(cmd));
});

// Review round 1, item 1: a gh call captured, cast or timed is still a gh call.
const EXPRESSION_WRITES = [
  ['PowerShell', '$out = gh pr close 5'],
  ['PowerShell', '$r = gh api -X POST repos/o/r/issues/5/comments -f body=x'],
  ['PowerShell', '[void](gh pr close 5)'],
  ['PowerShell', 'Measure-Command { gh pr close 5 }'],
  ['PowerShell', 'Invoke-Command -ScriptBlock { gh pr close 5 }'],
  ['Bash', 'echo $(gh pr close 5)'],
  ['Bash', 'out=$(gh pr close 5)'],
  ['Bash', 'n=5; out=`gh pr close $n`'],
];
const EXPRESSION_READS = [
  ['PowerShell', '$out = gh pr view 5 --json title'],
  ['PowerShell', '[void](gh pr view 5)'],
  ['PowerShell', 'Measure-Command { gh pr view 5 }'],
];

describe('gh rule: a gh write assigned, cast or run in a script block is refused', () => {
  for (const [tool, cmd] of EXPRESSION_WRITES) it(`refuses (${tool}): ${cmd}`, () => refused(cmd, /gh/));
  for (const [tool, cmd] of EXPRESSION_READS) it(`passes (${tool}): ${cmd}`, () => allowed(cmd));
});

// Review round 1, item 2: the token is a GitHub write waiting to happen (curl with it writes past gh).
const TOKEN_LEAKS = [
  ['Bash', 'gh auth token'],
  ['Bash', 'gh auth status --show-token'],
  ['Bash', 'gh auth status -t'],
  ['Bash', 'gh auth status -at'],
  ['PowerShell', '$t = gh auth token'],
  ['Bash', 'curl -s -X POST -H "Authorization: Bearer $(gh auth token)" https://api.github.com/repos/o/r/issues/5/comments'],
  ['Bash', 'curl -X POST -H "Authorization: token `gh auth token`" https://api.github.com/repos/o/r/issues/5/comments'],
  ['Bash', 'TOKEN=$(gh auth token); curl -X DELETE https://api.github.com/repos/o/r/git/refs/heads/t1'],
];

describe('gh rule: these roles never read the gh token', () => {
  for (const [tool, cmd] of TOKEN_LEAKS) it(`refuses (${tool}): ${cmd}`, () => refused(cmd, /token/));
  for (const cmd of ['gh auth status', 'gh auth status --hostname github.com']) it(`passes: ${cmd}`, () => allowed(cmd));
});

// Review round 1, item 3: gh runs the browser or pager it is given, so a browser or pager variable turns a read into
// any command, and --web hands the page to whatever browser gh is configured with.
const BROWSER_OR_PAGER = [
  ['Bash', 'gh pr view 5 --web'],
  ['Bash', 'gh issue view 5 -w'],
  ['Bash', 'gh repo view --web=true'],
  ['Bash', 'GH_BROWSER="gh pr close" gh pr view 5 --web'],
  ['Bash', 'BROWSER="gh issue comment --body x" gh issue view 5'],
  ['Bash', 'GH_PAGER="gh pr close 5" gh pr view 5'],
  ['Bash', 'PAGER=x gh pr diff 5'],
  ['Bash', 'export GH_BROWSER=x; gh pr view 5'],
  ['PowerShell', "$env:GH_BROWSER='gh pr close'; gh pr view 5"],
  ['PowerShell', "$env:PAGER = 'x'; gh pr diff 5"],
];

describe('gh rule: --web and browser or pager variables are refused', () => {
  for (const [tool, cmd] of BROWSER_OR_PAGER) it(`refuses (${tool}): ${cmd}`, () => refused(cmd, /browser|pager|--web/i));
  it('passes: gh run list -w ci.yml (its -w is --workflow)', () => allowed('gh run list -w ci.yml'));
});

// Review round 1, item 4: gh run as text by a shell, an interpreter, a pager or a prefix command.
const ENCODED = Buffer.from('gh pr close 5', 'utf16le').toString('base64');
const RUN_AS_TEXT = [
  ['PowerShell', `powershell -EncodedCommand ${ENCODED}`],
  ['Bash', 'eval "gh pr close 5"'],
  ['Bash', 'echo "gh pr close 5" | bash'],
  ['Bash', "bash <<'EOF'\ngh pr close 5\nEOF"],
  ['PowerShell', "'gh pr close 5' | Invoke-Expression"],
  ['PowerShell', "'gh issue comment 5 --body x' | iex"],
  ['Bash', 'GIT_PAGER="gh pr close 5" git log -1'],
  ['Bash', 'git -c core.pager="gh pr close 5" log -1'],
  ['PowerShell', "$env:GIT_PAGER='gh pr close 5'; git log -1"],
  ['Bash', 'winpty gh pr close 5'],
  ['Bash', 'pnpm exec gh pr close 5'],
  ['Bash', 'find . -maxdepth 0 -exec gh pr close 5 \\;'],
  ['Bash', `node -e "require('child_process').execSync('gh pr close 5')"`],
];
const TEXT_READS = [
  ['Bash', 'echo "gh pr view 5" | bash'],
  ['Bash', 'bash -c "gh pr view 5"'],
  ['Bash', 'pnpm exec gh pr view 5'],
  ['Bash', 'node --test .claude/hooks/test/git-guard-gh.test.mjs'],
  ['Bash', 'GIT_PAGER=cat git log -1'],
];

describe('gh rule: gh run as text by a shell, an interpreter, a pager or a prefix command is judged', () => {
  for (const [tool, cmd] of RUN_AS_TEXT) it(`refuses (${tool}): ${cmd}`, () => refused(cmd, /gh/));
  for (const [tool, cmd] of TEXT_READS) it(`passes (${tool}): ${cmd}`, () => allowed(cmd));
});

// Review round 1, item 5: reads that were refused, and the writes beside them.
const NOW_READS = [
  'gh api -X get repos/o/r',
  'gh -R o/r pr view 5',
  'gh --repo o/r pr view 5',
  'gh run download 123 -n logs -D out',
  'gh label list',
  'gh cache list',
  'gh ruleset list',
  'gh alias list',
  'gh browse -n',
  'gh pr close --help',
  'gh --help pr close 5',
  'ls ~/.config/gh -la',
  'mv build/gh dist/',
];
const STILL_WRITES = [
  ['gh -R o/r pr close 5', /gh pr close/],
  ['gh --repo=o/r pr close 5', /gh pr close/],
  ['gh browse', /gh browse/],
  ['gh browse 5', /gh browse/],
  ['gh issue comment 5 --body --help', /gh issue comment/],
  ['gh api -X GET -H "X-HTTP-Method-Override: DELETE" repos/o/r/git/refs/heads/t1', /Method-Override/i],
  ["gh api graphql -f query='query { viewer { login } }'", /GraphQL.*REST GET/],
  ["gh api graphql -X GET -f query='mutation { closePullRequest(input: {pullRequestId: 1}) { clientMutationId } }'", /GraphQL.*REST GET/],
];

describe('gh rule: reads refused before now pass, and the writes beside them stay refused', () => {
  for (const cmd of NOW_READS) it(`passes: ${cmd}`, () => allowed(cmd));
  for (const [cmd, why] of STILL_WRITES) it(`refuses: ${cmd}`, () => refused(cmd, why));
});

// Review round 2, item 1: an option whose value is `)` or `}` is a value, not the end of the call.
const BRACKET_VALUES = [
  ['Bash', "gh api -q ')' repos/o/r/issues/5/comments -f body=x"],
  ['Bash', "gh api -p '}' -X POST repos/o/r/issues/5/comments"],
  ['PowerShell', "gh api --jq ')' --method DELETE repos/o/r/git/refs/heads/t1"],
  ['PowerShell', 'if ($?) { gh api repos/o/r } else { gh api -X DELETE repos/o/r/git/refs/heads/t1 }'],
];

describe('gh rule: a `)` or `}` option value hides nothing after it', () => {
  for (const [tool, cmd] of BRACKET_VALUES) it(`refuses (${tool}): ${cmd}`, () => refused(cmd, /gh api/));
  it('passes (PowerShell): & { gh api -X GET repos/o/r }', () => allowed('& { gh api -X GET repos/o/r }'));
});

// Review round 2, items 2 and 3: a prefix command in front of a wrapper shell or interpreter, an interpreter handed gh
// as an argument list, and the command-runners PREFIXES lacked.
const PREFIXED_WRITES = [
  'timeout 30 bash -c "gh pr close 5"',
  'env bash -c "gh pr close 5"',
  'nohup sh -c "gh issue comment 5 --body x"',
  'echo 5 | xargs -I{} bash -c "gh pr close {}"',
  `env node -e "require('child_process').execSync('gh pr close 5')"`,
  `npx tsx -e "require('child_process').execSync('gh pr close 5')"`,
  'pnpm exec bash -c "gh pr close 5"',
  'setsid -f bash -c "gh pr close 5"',
  'echo "gh pr close 5" | timeout 5 bash',
  'echo $(command gh pr close 5)',
  'cat <(gh pr close 5)',
  'coproc gh pr close 5',
  'stdbuf -o0 gh pr close 5',
  'setsid gh pr close 5',
  `node -e "require('child_process').spawnSync('gh',['pr','close','5'])"`,
  `node -e "require('child_process').execFile('gh', ['issue', 'comment', '5', '--body', 'x'])"`,
  `python -c "import subprocess; subprocess.run(['gh','pr','close','5'])"`,
  `python -c 'import subprocess; subprocess.run(["gh", "pr", "close", "5"])'`,
  `node -e "require('child_process').spawnSync('gh', args)"`,
];
const PREFIXED_READS = [
  'timeout 30 bash -c "gh pr view 5"',
  `node -e "require('child_process').spawnSync('gh',['pr','view','5','--json','title,state'])"`,
  `python -c "import subprocess; subprocess.run(['gh','api','repos/o/r/issues/5'])"`,
  `node -e "require('child_process').spawnSync('gh', ['api', 'repos/o/r/issues', '--jq', '.[0].number'])"`,
  'timeout 600 node --test .claude/hooks/test/git-guard-gh.test.mjs',
];

describe('gh rule: a gh write behind a prefix command, or handed to an interpreter as a list, is refused', () => {
  for (const cmd of PREFIXED_WRITES) it(`refuses: ${cmd}`, () => refused(cmd, /gh (?:pr|issue)|cannot read/));
  for (const cmd of PREFIXED_READS) it(`passes: ${cmd}`, () => allowed(cmd));
});

// Review round 2, item 4: a pager or browser variable counts only where gh runs with it, and gh text in a search
// beside a shell call is a pattern; the same variables naming another program, or gh, stay refused.
const SCOPED_READS = [
  ['Bash', 'GIT_PAGER=cat git log -3 && gh run list --limit 3'],
  ['Bash', 'git -c core.pager=cat log -1 && gh pr view 42'],
  ['Bash', 'GH_PAGER=cat gh pr diff 42'],
  ['Bash', 'PAGER=cat gh pr view 42 --comments'],
  ['Bash', 'GH_PAGER= gh pr view 42'],
  ['Bash', 'PAGER="less -R" gh pr diff 42'],
  ['PowerShell', "$env:GH_PAGER='cat'; gh pr diff 42"],
  ['Bash', 'GH_PAGER=x git log -1 && gh pr view 42'],
  ['Bash', 'bash scripts/gate.sh 2>&1 | tail -40 && git log -1 --grep "gh pr close"'],
  ['Bash', 'node --test .claude/hooks/test && rg -n "gh issue comment" docs/agents'],
  ['Bash', "rg -n '`gh pr close`' docs/agents"],
  ['Bash', "rg -n '`gh api' docs/agents"],
];
// In single quotes and a quoted heredoc a backtick is text, so the gh rule lets these by (the roles' git lists judge them).
const QUOTED_MESSAGES = [
  "git commit -m 'docs(research): why `gh pr close` is refused'",
  "git commit -F - <<'MSG'\ndocs(research): why `gh pr close` is refused\nMSG",
];
const SCOPED_WRITES = [
  ['Bash', 'GH_PAGER=./x.sh gh pr view 42', /pager/i],
  ['Bash', 'PAGER=/tmp/less gh pr view 42', /pager/i],
  ['Bash', 'GH_PAGER=x bash -c "gh pr view 42"', /pager/i],
  ['Bash', 'env GH_BROWSER=x gh pr view 42', /browser/i],
  ['Bash', 'PAGER=x; gh pr view 42', /pager/i],
  ['PowerShell', 'Set-Item env:GH_PAGER x; gh pr view 42', /pager/i],
  ['Bash', 'GIT_EXTERNAL_DIFF="gh pr close 5 #" git diff HEAD', /git .*gh/i],
  ['Bash', 'git -c diff.external="gh pr close 5 #" diff HEAD', /git .*gh/i],
  ['Bash', 'git -c alias.v="!gh pr close 5" v', /git .*gh/i],
  ['Bash', 'echo "gh pr close 5" | bash', /gh pr close/],
  ['Bash', '{ echo "gh pr close 5"; } | bash', /gh pr close/],
  ['Bash', 'while read l; do echo "gh pr close $l"; done < ids.txt | bash', /gh pr close/],
  ['Bash', 'git commit -m "docs(research): why `gh pr close` is refused"', /gh pr close/],
  ['Bash', 'git commit -F - <<MSG\nwhy `gh pr close 5` runs\nMSG', /gh pr close/],
];

describe('gh rule: pager and browser variables count where gh runs, and gh text in a search is a pattern', () => {
  for (const [tool, cmd] of SCOPED_READS) it(`passes (${tool}): ${cmd}`, () => allowed(cmd));
  for (const cmd of QUOTED_MESSAGES) it(`passes: ${cmd}`, () => allowed(cmd));
  for (const [tool, cmd, why] of SCOPED_WRITES) it(`refuses (${tool}): ${cmd}`, () => refused(cmd, why));
});

// Review round 3: a list extended after its `]`, the token asked only of gh, and the round-2 false refusals.
const ROUND3_WRITES = [
  [`python -c "import subprocess; subprocess.run(['gh', 'api'] + ['-X', 'DELETE', 'repos/o/r/git/refs/heads/t1'])"`, /cannot read/],
  [`python -c "import subprocess; subprocess.run(['gh'] + ['pr', 'close', '5'])"`, /cannot read/],
  [`node -e "require('child_process').spawnSync('gh', ['api'].concat(['-X', 'DELETE', 'repos/o/r/git/refs/heads/t1']))"`, /cannot read/],
  [`node -e "require('child_process').spawnSync('gh', ['pr', 'view', '5'].slice(0, 1).concat(['close', '5']))"`, /cannot read/],
  ['timeout -s KILL 30 gh pr close 5', /gh pr close/],
  ['echo 5 | xargs -n 1 gh pr close', /gh pr close/],
  ['sudo -C 3 gh pr close 5', /gh pr close/],
  ['nice -n 5 timeout 30 gh pr close 5', /gh pr close/],
  ['timeout 600 node -e "require(\'child_process\').execSync(\'gh pr close 5\')"', /gh pr close/],
  ['$out=gh pr close 5', /gh pr close/],
  ['Set-Item env:GH_PAGER x; gh pr view 42', /pager/i],
  ['gh -R o/r auth token', /token/],
  ['curl -H "Authorization: token $(gh auth token)" https://api.github.com/user', /token/],
];
const ROUND3_READS = [
  'node --test --test-name-pattern "merger is refused gh pr close on every shell tool" .claude/hooks/test/git-guard-gh.test.mjs',
  'timeout 600 node --test --test-name-pattern "scout is refused gh pr close on every shell tool" .claude/hooks/test/git-guard-gh.test.mjs',
  'node --test --test-name-pattern=gh .claude/hooks/test/git-guard-gh.test.mjs',
  'timeout 30 grep -rn gh .claude/hooks',
  'git ls-files | xargs grep -ln gh',
  'timeout 60 rg --type sh -n "gh pr close" .',
  'timeout 5 ls ~/.config/gh -la',
  'command -v gh && gh --version',
  `node -e "for (const t of ['git', 'gh', 'node']) console.log(t, require('child_process').spawnSync('where', [t]).status)"`,
  `python -c "import shutil; print({t: shutil.which(t) for t in ['git', 'gh', 'node']})"`,
  `python -c "import subprocess; subprocess.run(['gh', 'pr', 'view', '5',], check=True)"`,
  `node -e "require('child_process').spawnSync('gh', ['api', 'repos/o/r/pulls', '--jq', '.[].number'], { stdio: 'inherit' })"`,
  'Remove-Item Env:GH_PAGER -ErrorAction SilentlyContinue; gh pr diff 5',
  'git commit -m "docs(research): Supabase auth token lifetimes"',
  'rg -n "auth token" supabase/config.toml',
  'git log --oneline --grep "auth token"',
  'git merge --no-ff t302 -m "Merge t302: #302, sign-in stores the auth token in the keychain"',
  'rg -n -- "--show-token" .claude/hooks',
];

describe('gh rule: lists extended after their `]` are unreadable, and the round-2 false refusals pass', () => {
  for (const [cmd, why] of ROUND3_WRITES) it(`refuses: ${cmd}`, () => refused(cmd, why));
  for (const cmd of ROUND3_READS) it(`passes: ${cmd}`, () => allowed(cmd));
});

// Review rounds 2 and 3: "auth token" outside a gh call, in a message or a search, is not the gh token.
describe('gh rule: only a gh call reads the token; "auth token" elsewhere is text', () => {
  it('passes: git merge --no-ff t301 -m "Merge t301: #301, the WhatsApp OAuth token refresh"', () => allowed('git merge --no-ff t301 -m "Merge t301: #301, the WhatsApp OAuth token refresh"'));
  it('passes: rg -n "OAuth token" supabase/config.toml', () => allowed('rg -n "OAuth token" supabase/config.toml'));
  it('refuses: timeout 5 gh auth token', () => refused('timeout 5 gh auth token', /token/));
});
