// git-guard's gh rule (#283): the read-only roles, the merger and the scout read GitHub through gh and never write to it.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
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

// The rule reads only the command, so most cases run on Bash; the first describe covers every shell tool.
function refused(command, role, why, tools = ['Bash']) {
  for (const tool of tools) {
    const r = guard(command, { role, tool });
    assert.equal(decisionOf(r), 'deny', `${role} ${tool}: ${command} should be refused (${r.stderr})`);
    if (why) assert.match(reasonOf(r), why, `${role} ${tool}: ${command}`);
  }
}

function allowed(command, role, tools = ['Bash']) {
  for (const tool of tools) {
    const r = guard(command, { role, tool });
    assert.equal(decisionOf(r), null, `${role ?? 'lead'} ${tool}: ${command} should pass, got: ${reasonOf(r)}${r.stderr}`);
    assert.equal(r.status, 0, `${role ?? 'lead'} ${tool}: ${command} exit`);
  }
}

describe('git-guard, gh: the read-only roles, the merger and the scout write nothing to GitHub', () => {
  for (const role of GH_READERS) {
    it(`${role} is refused gh pr close on every shell tool`, () => refused('gh pr close 5', role, /gh pr close/, SHELLS));
    it(`${role} may run gh pr view on every shell tool`, () => allowed('gh pr view 5 --json title,state', role, SHELLS));
  }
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

describe('git-guard, gh: the read list passes and every other gh call is refused', () => {
  for (const role of GH_READERS) {
    for (const cmd of READS) it(`${role} may run: ${cmd}`, () => allowed(cmd, role));
    for (const cmd of WRITES) it(`${role} is refused: ${cmd}`, () => refused(cmd, role, /gh read list/));
  }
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

describe('git-guard, gh: gh api passes only as GET', () => {
  for (const role of GH_READERS) {
    for (const cmd of API_GETS) it(`${role} may run: ${cmd}`, () => allowed(cmd, role));
    for (const cmd of API_WRITES) it(`${role} is refused: ${cmd}`, () => refused(cmd, role, /gh api/));
  }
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

describe('git-guard, gh: a wrapped, prefixed or reworded gh write is still refused', () => {
  for (const role of GH_READERS) {
    for (const cmd of WRAPPED_WRITES) it(`${role} is refused: ${cmd}`, () => refused(cmd, role, /gh/));
    for (const cmd of MENTIONS) it(`${role} may run: ${cmd}`, () => allowed(cmd, role));
  }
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

describe('git-guard, gh: a gh write inside a loop or a block is refused', () => {
  for (const role of GH_READERS) {
    for (const [tool, cmd] of BLOCK_WRITES) it(`${role} is refused (${tool}): ${cmd}`, () => refused(cmd, role, /gh pr close/, [tool]));
    for (const [tool, cmd] of BLOCK_READS) it(`${role} may run (${tool}): ${cmd}`, () => allowed(cmd, role, [tool]));
  }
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

describe('git-guard, gh: a gh write assigned, cast or run in a script block is refused', () => {
  for (const role of GH_READERS) {
    for (const [tool, cmd] of EXPRESSION_WRITES) it(`${role} is refused (${tool}): ${cmd}`, () => refused(cmd, role, /gh/, [tool]));
    for (const [tool, cmd] of EXPRESSION_READS) it(`${role} may run (${tool}): ${cmd}`, () => allowed(cmd, role, [tool]));
  }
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

describe('git-guard, gh: these roles never read the gh token', () => {
  for (const role of GH_READERS) {
    for (const [tool, cmd] of TOKEN_LEAKS) it(`${role} is refused (${tool}): ${cmd}`, () => refused(cmd, role, /token/, [tool]));
    for (const cmd of ['gh auth status', 'gh auth status --hostname github.com']) it(`${role} may run: ${cmd}`, () => allowed(cmd, role));
  }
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

describe('git-guard, gh: --web and browser or pager variables are refused', () => {
  for (const role of GH_READERS) {
    for (const [tool, cmd] of BROWSER_OR_PAGER) it(`${role} is refused (${tool}): ${cmd}`, () => refused(cmd, role, /browser|pager|--web/i, [tool]));
    it(`${role} may run: gh run list -w ci.yml (its -w is --workflow)`, () => allowed('gh run list -w ci.yml', role));
  }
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
  ['Bash', 'pnpm exec gh pr view 5'],
  ['Bash', 'node --test .claude/hooks/test/git-guard-gh.test.mjs'],
  ['Bash', 'GIT_PAGER=cat git log -1'],
];

describe('git-guard, gh: gh run as text by a shell, an interpreter, a pager or a prefix command is judged', () => {
  for (const role of GH_READERS) {
    for (const [tool, cmd] of RUN_AS_TEXT) it(`${role} is refused (${tool}): ${cmd}`, () => refused(cmd, role, /gh/, [tool]));
    for (const [tool, cmd] of TEXT_READS) it(`${role} may run (${tool}): ${cmd}`, () => allowed(cmd, role, [tool]));
  }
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

describe('git-guard, gh: reads refused before now pass, and the writes beside them stay refused', () => {
  for (const role of GH_READERS) {
    for (const cmd of NOW_READS) it(`${role} may run: ${cmd}`, () => allowed(cmd, role));
    for (const [cmd, why] of STILL_WRITES) it(`${role} is refused: ${cmd}`, () => refused(cmd, role, why));
  }
});

describe('git-guard, gh: the lead and the writers keep their gh', () => {
  for (const role of [undefined, 'setup-writer', 'api', 'docs-writer']) {
    for (const cmd of ['gh pr close 5', 'gh issue comment 283 --body x', 'gh api -X POST repos/{owner}/{repo}/issues -f title=t']) {
      it(`${role ?? 'the lead'} may run: ${cmd}`, () => allowed(cmd, role));
    }
  }
});
