// Config test: the session-wide deny list in .claude/settings.json backs the hooks for the few GitHub and git actions no
// session here should ever take, even when a hook fails (#301; stories 32-33 of #291; sim 0005 attempt 12). It reads the
// real settings file. JSON holds no comments, so each entry's reason lives here, beside it.
//
// The rule forms follow Claude Code's permission rule syntax (code.claude.com/docs/en/permissions, 2.1.336): `*` stands
// for any text wherever it sits, a trailing ` *` also matches the bare command, a deny rule applies to every subcommand of
// a compound command, Bash rules match case-sensitively and PowerShell rules case-insensitively. A rule matches the text
// Claude writes, not the program (`git -C . push` slips past `Bash(git push *)`): spellings past a rule fall under the
// guards' promise, and the hooks stay the first line. A scratch probe on 2.1.337 (2026-12-04, bypassPermissions, these
// rules) saw the engine refuse `git push -f origin main` (Bash), `git push origin HEAD:main` (PowerShell) and
// `cd . && git push origin :main` (Bash), and run `git push --force origin t301` and a force-with-lease to s291-context.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { HOOKS } from './_helpers.mjs';

const ROOT = path.resolve(HOOKS, '..', '..');
const TOOLS = ['Bash', 'PowerShell'];

// The agreed entries (#301), each with its reason, the rule patterns written once for both tools, and commands the
// patterns must refuse. Probe strings live here, in a file, never on a shell line (hooks/test/README.md).
const AGREED = [
  {
    action: 'gh repo delete',
    reason: 'deletes the repository with its issues, pull requests and history; only the owner may, in their own terminal',
    rules: ['gh repo delete *'],
    refuses: ['gh repo delete', 'gh repo delete Doofess/omnichannel-platform --yes'],
  },
  {
    action: 'gh repo archive',
    reason: 'makes the repository read-only for every session and for CI',
    rules: ['gh repo archive *'],
    refuses: ['gh repo archive --yes'],
  },
  {
    action: 'gh repo rename',
    reason: "breaks every clone's remote and the links in issues, the wiki and the docs",
    rules: ['gh repo rename *'],
    refuses: ['gh repo rename gymbro --yes'],
  },
  {
    action: 'gh repo edit',
    reason: "changes the repository's settings (default branch, visibility, merge options) that main's protection rests on",
    rules: ['gh repo edit *'],
    refuses: ['gh repo edit --default-branch t1', 'gh repo edit --visibility public --accept-visibility-change-consequences'],
  },
  {
    action: 'gh secret set, delete and remove',
    reason: "CI's and deploy's secrets are the owner's, kept in 1Password (D199); `remove` is gh's alias for `delete`",
    rules: ['gh secret set *', 'gh secret delete *', 'gh secret remove *'],
    refuses: ['gh secret set X', 'gh secret set X --body y --env staging', 'gh secret delete X', 'gh secret remove X'],
  },
  {
    action: 'gh api on rulesets',
    // gh's `ruleset` command only reads (list, view, check), so a ruleset write goes through gh api, by any method flag or
    // an implied POST from -f/-F; the rule takes every gh api call naming rulesets, and reads keep `gh ruleset list|view`.
    reason: "the rulesets are what keep main protected; only the owner changes them",
    rules: ['gh api*rulesets*'],
    refuses: [
      'gh api -X PUT repos/Doofess/omnichannel-platform/rulesets/1 --input r.json',
      'gh api repos/{owner}/{repo}/rulesets -f name=x',
      'gh api --method DELETE repos/{owner}/{repo}/rulesets/1',
    ],
  },
  {
    action: 'gh api with a DELETE method',
    reason: 'deletes a ref, comment, release or more through the API; nothing in this repo deletes on GitHub that way',
    rules: ['gh api*-X DELETE*', 'gh api*-XDELETE*', 'gh api*--method DELETE*', 'gh api*--method=DELETE*'],
    refuses: [
      'gh api -X DELETE repos/{owner}/{repo}/git/refs/heads/main',
      'gh api -XDELETE repos/o/r/issues/comments/1',
      'gh api --method DELETE repos/o/r/releases/1',
      'gh api repos/o/r/git/refs/heads/t1 --method=DELETE',
    ],
  },
  {
    action: 'gh release delete',
    // docs/pilot/DESKTOP_RELEASE.md (Rollback, step 4) names this command; under the rule the owner runs that step.
    reason: 'deletes a published desktop release, which cannot be brought back and which installed apps update from',
    rules: ['gh release delete *'],
    refuses: ['gh release delete v1.0.0 --repo Doofess/gymbro-desktop-releases --cleanup-tag --yes'],
  },
  {
    action: 'gh issue delete',
    reason: 'destroys an issue with its comments for good, where closing keeps the record',
    rules: ['gh issue delete *'],
    refuses: ['gh issue delete 301 --yes'],
  },
  // Pushes to main. ` main` with its leading space is the branch as a word, so `t305-domain` or `main-screen` never match.
  // `*` sits right after `git push`, with no space, so a flag straight after `push` still meets the flag's own leading
  // space. Each flag gets four forms: before the branch with main last or followed by more, and after it.
  {
    action: 'a force push to main (--force, --force-with-lease, --force-if-includes)',
    reason: 'rewrites the protected history every branch starts from; main changes only by a merged pull request',
    rules: ['git push* --force* main', 'git push* --force* main *', 'git push* main --force*', 'git push* main * --force*'],
    refuses: [
      'git push --force origin main',
      'git push --force-with-lease origin main',
      'git push --force-with-lease=main:abc123 origin main',
      'git push origin main --force',
      'git push origin main -u --force-with-lease',
      'git push --force origin main t1',
    ],
  },
  {
    action: 'a force push to main (-f)',
    reason: 'the short spelling of the same force push',
    rules: ['git push* -f* main', 'git push* -f* main *', 'git push* main -f*', 'git push* main * -f*'],
    refuses: ['git push -f origin main', 'git push origin -f main', 'git push origin main -f', 'git push -fu origin main'],
  },
  {
    action: 'a delete push of main (--delete)',
    reason: 'deletes main on GitHub',
    rules: ['git push* --delete* main', 'git push* --delete* main *', 'git push* main --delete*', 'git push* main * --delete*'],
    refuses: ['git push --delete origin main', 'git push origin --delete main', 'git push origin main --delete'],
  },
  {
    action: 'a delete push of main (-d)',
    reason: 'the short spelling of the same delete',
    rules: ['git push* -d* main', 'git push* -d* main *', 'git push* main -d*', 'git push* main * -d*'],
    refuses: ['git push -d origin main', 'git push origin -d main'],
  },
  {
    action: 'a :main refspec',
    // `:main` alone deletes main; `<src>:main` overwrites it from another ref, which no session here does.
    reason: 'deletes main, or writes it from another ref, outside a merged pull request',
    rules: ['git push*:main', 'git push*:main *'],
    refuses: ['git push origin :main', 'git push origin HEAD:main', 'git push origin +HEAD:main', 'git push origin t1:main --force'],
  },
  {
    action: 'a +main refspec',
    reason: "a leading + forces that one ref, the same as --force",
    rules: ['git push* +main', 'git push* +main *'],
    refuses: ['git push origin +main', 'git push origin +main -u'],
  },
];

// Commands the lead or the agents need (#301, story 33): no deny rule may refuse them, in either tool.
const NEEDED = [
  'gh pr close 5',
  'gh pr close 5 --comment "superseded by #6"',
  'gh issue close 301 --reason completed',
  'gh pr merge https://github.com/Doofess/omnichannel-platform/pull/290 --auto --merge --match-head-commit ec8e5d5b2a4f6c8e0b1d3f5a7c9e1b3d5f7a9c1e',
  'gh pr merge --disable-auto https://github.com/Doofess/omnichannel-platform/pull/290',
  'gh issue view 301 --json number,title,author,body,labels,comments',
  'gh api repos/{owner}/{repo}/issues/301 --jq .author_association',
  'gh api --method GET repos/{owner}/{repo}/issues -F per_page=100',
  'gh ruleset list',
  'gh ruleset view 1',
  'gh secret list',
  'gh release view v1.0.0 --repo Doofess/gymbro-desktop-releases',
  'gh repo view --json name',
  'git push origin t301',
  'git push -u origin t301',
  'git push origin s291-context',
  'git push origin HEAD',
  'git push --force origin t301',
  'git push -f origin s291-context',
  'git push --force-with-lease origin s291-context',
  'git push --force origin t305-domain',
  'git push --force origin main-screen',
  'git push origin --delete t301',
  'git push --follow-tags --dry-run origin t301',
];

const settings = () => JSON.parse(fs.readFileSync(path.join(ROOT, '.claude', 'settings.json'), 'utf8'));
const denyRules = () => settings().permissions?.deny ?? [];

/** The rules of one shell tool in the deny list, as their patterns. */
const patternsOf = (tool) =>
  denyRules()
    .map((r) => new RegExp(`^${tool}\\((.*)\\)$`, 's').exec(r)?.[1])
    .filter((p) => p !== undefined);

/**
 * Does a rule pattern match a command, as Claude Code's permission rule syntax reads it: `*` is any text, and a trailing
 * ` *` that is the pattern's only wildcard also matches the bare command. Bash matches case-sensitively, PowerShell not.
 */
function matches(tool, pattern, command) {
  const escape = (s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  let body = pattern.split('*').map(escape).join('.*');
  if (pattern.endsWith(' *') && pattern.indexOf('*') === pattern.length - 1) body = `${escape(pattern.slice(0, -2))}( .*)?`;
  return new RegExp(`^${body}$`, tool === 'PowerShell' ? 'is' : 's').test(command);
}

const deniedBy = (tool, command) => patternsOf(tool).filter((p) => matches(tool, p, command));

describe('the rule matcher this test reads with', () => {
  // Worked examples from the permissions docs, so the model of the syntax is checked against its source.
  it('matches as the docs show', () => {
    assert.ok(matches('Bash', 'ls *', 'ls'));
    assert.ok(matches('Bash', 'ls *', 'ls -la'));
    assert.ok(!matches('Bash', 'ls *', 'lsof'));
    assert.ok(matches('Bash', 'ls*', 'lsof'));
    assert.ok(matches('Bash', 'git * main', 'git log --oneline main'));
    assert.ok(matches('Bash', '* --help *', 'npm --help x'));
    assert.ok(!matches('Bash', '* --help *', 'npm --help'));
    assert.ok(matches('PowerShell', 'Remove-Item *', 'remove-item x'));
  });
});

describe('the session-wide deny list', () => {
  for (const tool of TOOLS) {
    for (const entry of AGREED) {
      it(`${tool}: holds ${entry.action} (${entry.reason})`, () => {
        const deny = denyRules();
        assert.deepEqual(entry.rules.map((p) => `${tool}(${p})`).filter((r) => !deny.includes(r)), [], 'agreed rules missing');
        assert.deepEqual(entry.refuses.filter((c) => deniedBy(tool, c).length === 0), [], 'commands no rule refuses');
      });
    }

    it(`${tool}: refuses none of the commands the lead and the agents need`, () => {
      assert.deepEqual(
        NEEDED.map((c) => [c, deniedBy(tool, c)]).filter(([, rules]) => rules.length > 0),
        [],
        'needed commands a rule refuses',
      );
    });

    it(`${tool}: holds no shell rule outside the agreed entries, so each one keeps its reason here`, () => {
      const agreed = new Set(AGREED.flatMap((e) => e.rules));
      assert.deepEqual(patternsOf(tool).filter((p) => !agreed.has(p)), []);
    });
  }
});
