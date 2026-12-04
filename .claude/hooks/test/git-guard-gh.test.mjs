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
  'gh auth token',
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

describe('git-guard, gh: the lead and the writers keep their gh', () => {
  for (const role of [undefined, 'setup-writer', 'api', 'docs-writer']) {
    for (const cmd of ['gh pr close 5', 'gh issue comment 283 --body x', 'gh api -X POST repos/{owner}/{repo}/issues -f title=t']) {
      it(`${role ?? 'the lead'} may run: ${cmd}`, () => allowed(cmd, role));
    }
  }
});
