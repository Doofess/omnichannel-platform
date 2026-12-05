// PreToolUse (Bash|PowerShell|Monitor): git by role. Usage: node git-guard.mjs [<agent name>]
// settings.json runs it with no name for every session: nobody force-pushes, writes global git config or discards
// work in the lead's checkout or the main checkout. Each roster agent's file runs it again with its own name, and that
// agent's role allows only the git verbs on its list (ROLE_OF, below); a writer's commit records only files in its area
// (agent-areas.mjs), whatever tool wrote them. With a name, it also keeps that agent's recursive deletes inside its own
// places (recursive-delete.mjs, DELETE_PLACES), and runs only gh reads (gh-reads.mjs): only the lead writes to GitHub.
// The unnamed run applies that gh rule too whenever the call runs in a subagent (the payload's agent_id), built-in ones
// included; a main session started with `claude --agent` (agent_type, no agent_id) writes like the lead.
// A writer's `git init` and local git on a probe repo run only in its own scratch folder (scratchVerdict, #303), each,
// init included, as a plain call of its own (a plain `cd` before it is fine). Known limits there, outside the promise:
// a Git Bash `/tmp/omni-scratch/...` path is refused (normalizePath maps only the `/c/` forms); GIT_TEMPLATE_DIR set by
// an earlier tool call is not seen; and program-running config written into the scratch repo's own config or hooks
// folder (`git config core.hooksPath`, `core.fsmonitor`, `include.path`, `core.editor` or `gpg.program`, files in
// `.git/hooks`) is not refused, on purpose, so setup-writer can test hooks in scratch.
//
// It reads git run directly, by a path, after a `cd`, `pushd`/`popd` or `-C` (a `cd` inside `( ... )` lasts until its
// `)`; a `cd` to `~`, `-` or a variable leaves the folder unknown, and a git write there is refused), and git
// named inside another word of a non-git command (`bash -c "git push"`, `xargs git push`). It keeps the guards' promise
// (CLAUDE.md, The guards' promise): an allowlist of verbs, not a full shell parser (agent-wiki SIM 0005, 0007).
// `$(...)` and backticks are crafted spellings, outside that promise. A git command's own words (a commit message)
// are not read for git calls.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inArea, ownerOf } from './agent-areas.mjs';
import { guardsInConflict, wayOut } from './way-out.mjs';
import { ghWrite } from './gh-reads.mjs';
import { CD_COMMANDS, POPS, PS_COMMAND, PS_ENCODED, PS_VALUED, analyze, commandName, commonDir, git, mainCheckoutOf, parseCommand, shellScripts, pathKey, relocatingVars, resolveFrom, runPre, topLevel, worktreeBranch } from './lib.mjs';
import { agentDeleteReason, mayDelete, ownScratchFolder, scratchFolderOf, within } from './recursive-delete.mjs';
import { COMMITTING, isGitWord, scriptCommits } from './script-git.mjs';

// Guard reason (owner, 2026-12-01): the unwrapping of bash -c, pwsh -c, cmd /c, eval and xargs stays, because wrapping
// a refused command is the obvious next try after a refusal, and that retry is inside the promise.
// A word holding a git call of its own: a script handed to bash -c, pwsh -c, cmd /c or eval.
const HOLDS_GIT = /(?:^|[\s;&|(`])(?:[^\s;&|(]*[\\/])?git(?:\.exe)?["']?\s+[\w-]/i;
const quote = (w) => `"${w.replaceAll('"', '\\"')}"`;
const MAX_DEPTH = 3; // nested wrappers (`bash -c "pwsh -c ..."`) read this deep

/** Whether a segment's redirect writes a file: `>`/`>>` to a target other than a stream or the null device. */
const writesFile = (seg) => seg.redirects.some((r) => r.op !== '<' && !/^(?:\d+|-|\/dev\/null|\$null|nul)$/i.test(r.target));

/**
 * Every git call in `command`: { dir, sub, args, preceded, redirected, wrapped, settings }. `preceded`: a step other than a plain
 * `cd` runs before it in the command (or before the wrapper holding it), so the files and index it acts on may differ
 * from what the guard sees. `redirected`: its own redirect writes a file. `wrapped`: another shell or xargs runs it.
 */
export function gitCalls(command, cwd, depth = 0, preceded = false) {
  const calls = [];
  let before = preceded;
  for (const seg of analyze(command, cwd)) {
    if (seg.git) {
      Object.assign(seg.git, {
        preceded: before,
        redirected: writesFile(seg),
        wrapped: depth > 0,
        // The variables its prefix sets, and git's own options before the verb (`--icase-pathspecs`).
        settings: [...seg.assignments.map((w) => w.split('=')[0]), ...seg.words.slice(1, seg.words.length - seg.git.args.length - 1)],
      });
      calls.push(seg.git);
      before = true;
      continue;
    }
    if (depth < MAX_DEPTH) {
      const k = seg.words.findIndex((w, i) => i > 0 && isGitWord(w));
      const inner = [];
      if (k > 0) inner.push(...gitCalls(seg.words.slice(k).map(quote).join(' '), seg.dir, depth + 1, before));
      for (const w of seg.words.slice(1)) if (HOLDS_GIT.test(w)) inner.push(...gitCalls(w, seg.dir, depth + 1, before));
      // A GIT_DIR=-style prefix of the wrapper, or an `env GIT_DIR=x git ...` assignment before git, reaches the git inside.
      const carried = [...seg.relocatedBy, ...relocatingVars(seg.words.slice(1, k > 0 ? k : undefined))];
      for (const c of inner) c.relocatedBy = [...new Set([...carried, ...c.relocatedBy])];
      calls.push(...inner);
    }
    // A `cd` whose redirect writes a file (`cd . > x`) changes the files a later commit reads.
    if (!(CD_COMMANDS.has(seg.name) || POPS.has(seg.name)) || writesFile(seg)) before = true;
  }
  return calls;
}

// Commands that only read their input and print it, so a pipe from a commit into them writes no file.
// ForEach-Object and Where-Object stay off it: their script blocks can write a file.
const FILTERS = new Set(['head', 'tail', 'grep', 'findstr', 'select-string', 'select-object', 'out-null', 'out-host', 'out-string', 'more', 'sort', 'wc', 'measure-object', 'cat']);

/**
 * Whether a step of `command` can write a file while a commit in it runs: a background step (`&`), a pipe into
 * anything but a filter, a filter's own redirect, or a redirect on a subshell's `)`.
 */
export function concurrentWrite(command) {
  const segs = parseCommand(command);
  return segs.some((s, i) => {
    if (!s.group && !s.words.length && writesFile(s)) return true;
    if (s.op === '&') return true;
    if (s.op !== '|') return false;
    const next = segs[i + 1];
    return !next || Boolean(next.group) || !FILTERS.has(commandName(next.words[0])) || writesFile(next);
  });
}

/** What points this git call at a checkout other than the folder it runs in, for a refusal, else null. */
const relocation = (call) => (call.relocatedBy.length ? call.relocatedBy.join(', ') : null);
const RELOCATED =
  'which point git at a checkout other than the folder it runs in, so this guard cannot judge it; ' +
  'run it from that checkout instead (`cd <dir>` or `git -C <dir>`), without them';

const options = (args) => args.filter((a) => a.startsWith('-'));
/** A short option cluster (`-uf`) or the long form holding `letter`/`long`. */
const hasFlag = (args, letter, ...longs) =>
  options(args).some((a) => longs.some((l) => a === l || a.startsWith(`${l}=`)) || (letter && /^-[a-zA-Z]+$/.test(a) && a.includes(letter)));

// Guard reason: a forced push can destroy commits another agent or the owner pushed.
function forcePush(call) {
  if (call.sub !== 'push') return null;
  const forced =
    hasFlag(call.args, 'f', '--force', '--force-with-lease', '--force-if-includes', '--mirror') ||
    call.args.some((a) => a.startsWith('+'));
  return forced ? 'a forced push (git push --force, -f, +<ref> or --mirror): a forced push can destroy commits other agents pushed' : null;
}

/** The words that are not options, skipping the value of each option in `valued`. */
function operands(args, valued = []) {
  const out = [];
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--') {
      out.push(...args.slice(i + 1));
      break;
    }
    if (valued.includes(a)) i += 1;
    else if (!a.startsWith('-')) out.push(a);
  }
  return out;
}

const CONFIG_VALUED = ['--type', '-f', '--file', '--blob', '--default', '--comment', '--value'];
const CONFIG_READS = ['--get', '--get-all', '--get-regexp', '--get-urlmatch', '--get-color', '--get-colorbool', '--list', '-l'];
const CONFIG_WRITES = ['--unset', '--unset-all', '--add', '--replace-all', '--rename-section', '--remove-section', '-e', '--edit'];

/** Whether `git config <args>` writes: a write option, a write subcommand, or a name with a value. */
function configWrites(args) {
  if (args.some((a) => CONFIG_WRITES.includes(a))) return true;
  if (args.some((a) => CONFIG_READS.includes(a))) return false;
  const words = operands(args, CONFIG_VALUED);
  if (['get', 'list'].includes(words[0])) return false;
  if (['set', 'unset', 'rename-section', 'remove-section', 'edit'].includes(words[0])) return true;
  return words.length >= 2;
}

// Guard reason: global and system git config are shared by every repo and every session on this PC.
function globalConfig(call) {
  if (call.sub !== 'config' || !call.args.some((a) => a === '--global' || a === '--system')) return null;
  return configWrites(call.args)
    ? 'a write to global or system git config, which every repo and session on this PC shares; reads (--get, --list) pass'
    : null;
}

/** The real top level of the repo holding `dir`, as a comparable key, else null. */
const topKey = (dir) => {
  const t = dir ? topLevel(dir) : null;
  return t ? pathKey(t) : null;
};
/** git's answer for `args` in `dir`, trimmed, or null when git fails or the folder is unknown. */
const ask = (dir, ...args) => {
  if (!dir) return null; // an unknown folder: git would answer for this process's folder instead
  const r = git(args, { cwd: dir });
  return r.ok ? r.stdout.trim() : null;
};

/** Whether `git checkout <args>` only creates or switches branches (git keeps local changes then, or refuses). */
function checkoutSwitches(args, dir) {
  if (hasFlag(args, 'f', '--force', '--patch', '--ours', '--theirs', '--merge', '--overlay', '--pathspec-from-file')) return false;
  if (hasFlag(args, 'p') || hasFlag(args, 'm') || args.includes('--')) return false;
  if (args.some((a) => ['-b', '-B', '--orphan'].includes(a))) return true;
  // `-` is an option by its spelling but an operand to checkout: the previous branch, never a path (that is `-- -`).
  const words = [...operands(args), ...args.filter((a) => a === '-')];
  // #274 (sim 0007): no operand names no path, so a bare checkout, `-q` or `--detach` keeps local changes (git-checked).
  if (words.length === 0) return true;
  if (words.length === 1 && words[0] === '-') return true;
  return words.length === 1 && words[0] !== '.' && ask(dir, 'rev-parse', '--verify', '-q', `${words[0]}^{commit}`) !== null;
}

// Guard reason: the lead's checkout holds the lead's and the owner's uncommitted work, and a discard destroys it for good.
function discards(call) {
  const { sub, args } = call;
  switch (sub) {
    case 'checkout':
      return checkoutSwitches(args, call.dir) ? null : 'git checkout of paths or with --force (use `git switch <branch>` to change branch)';
    case 'restore':
      return hasFlag(args, 'S', '--staged') && !hasFlag(args, 'W', '--worktree') ? null : 'git restore of the working tree (`git restore --staged` passes)';
    case 'reset':
      return args.includes('--hard') || args.includes('--merge') ? `git reset ${args.includes('--hard') ? '--hard' : '--merge'}` : null;
    case 'clean':
      return hasFlag(args, 'n', '--dry-run') ? null : 'git clean (`git clean -n` passes)';
    case 'stash':
      // Also: the stash stack is shared by every worktree, so another session can pop this entry.
      return ['list', 'show'].includes(operands(args)[0]) ? null : 'git stash (its stack is shared by every worktree; `stash list` and `show` pass)';
    case 'switch':
      return hasFlag(args, 'f', '--force', '--discard-changes') ? 'git switch --discard-changes or --force' : null;
    case 'rm':
      // Also: with --cached, rm touches only the index and the working tree keeps the file, so only that form passes forced.
      if (hasFlag(args, null, '--cached')) return null;
      return hasFlag(args, 'f', '--force') ? 'git rm --force (`git rm --cached` passes)' : null;
    case 'checkout-index':
      // Also: without --force it keeps a file that already exists, so only the forced form overwrites changes.
      return hasFlag(args, 'f', '--force') ? 'git checkout-index --force (without it, existing files are kept)' : null;
    case 'read-tree':
      // Also: -u --reset overwrites the work tree, where --reset alone only rewrites the index and -m -u stops on changes.
      return args.includes('--reset') && hasFlag(args, 'u') ? 'git read-tree -u --reset (`git read-tree --reset` without -u touches only the index)' : null;
    case 'rebase':
    case 'cherry-pick':
    case 'revert':
    case 'am':
      // Guard reason (PR #290 review round 2, item 1): --skip drops the stopped step's conflict resolutions as --abort
      // does (a hard reset for rebase and am, a reset --merge for a pick or revert); merge has no --skip.
      if (args.includes('--skip')) return `git ${sub} --skip, which resets the work tree and drops the stopped step's conflict resolutions (\`--continue\` passes)`;
    // falls through
    case 'merge':
      // Also (#274): git runs each --abort as a reset --merge, which drops the conflict resolutions made since it began.
      return args.includes('--abort') ? `git ${sub} --abort, which resets the work tree like \`git reset --merge\` (\`--continue\` passes)` : null;
    default:
      return null;
  }
}

const LEADS = "the lead's checkout";
const MAIN_CHECKOUT = 'the main checkout';

/**
 * The protected checkouts, each key with its name in a refusal. The lead's checkout: the project folder the session
 * started in (hooks keep CLAUDE_PROJECT_DIR there), and, in the lead's own calls (no agent_id), the folder it works in.
 */
function protectedCheckouts(input) {
  const dirs = [process.env.CLAUDE_PROJECT_DIR];
  if (!input.agent_id) dirs.push(input.cwd);
  const keys = new Map(dirs.map(topKey).filter(Boolean).map((key) => [key, LEADS]));
  // Guard reason (owner, 2026-12-01): the main checkout holds the owner's work whichever folder the lead works in, so
  // it is protected for every session, beside the lead's checkout.
  for (const dir of [process.env.CLAUDE_PROJECT_DIR, input.cwd]) {
    const main = mainCheckoutOf(dir);
    if (main && !keys.has(pathKey(main))) keys.set(pathKey(main), MAIN_CHECKOUT);
  }
  return keys;
}

// Guard reason (PR #240 review): a forced removal deletes the named worktree with its uncommitted work, and the checkout
// at risk is the path operand, not the folder git runs in, so it is refused wherever it runs.
function forcedWorktreeRemove(call) {
  if (call.sub !== 'worktree' || operands(call.args)[0] !== 'remove' || !hasFlag(call.args, 'f', '--force')) return null;
  return (
    'git worktree remove --force, which deletes the worktree with its uncommitted work; remove a spec worktree with ' +
    '`node scripts/worktree/remove.mjs <path>` (it keeps a worktree with changes: commit them there or report it)'
  );
}

function everySession(call, ctx) {
  const problem = forcePush(call) ?? globalConfig(call) ?? forcedWorktreeRemove(call);
  if (problem) return problem;
  if (!DISCARD_VERBS.has(call.sub)) return null;
  // Guard reason (PR #240 review): the checks below judge the folder git runs in; these options and variables move git
  // elsewhere (the lead's or the main checkout from a folder in no repo), so a discard verb with them is refused outright.
  const moved = relocation(call);
  if (moved) return `git ${call.sub} with ${moved}, ${RELOCATED}`;
  // Guard reason (#274): the merger backs out of a conflicted merge in the checkout it merges in (the lead's), so
  // its own `git merge --abort` stays; every other --abort form, and every other role's, is judged below.
  if (ctx.role === 'merger' && call.sub === 'merge' && call.args.length === 1 && call.args[0] === '--abort') return null;
  // Guard reason (#274): an unknown folder may be the lead's checkout, so a discard there is refused.
  if (call.dir === null) {
    const found = discards(call);
    return found ? `${found} in ${UNRESOLVED}` : null;
  }
  const top = topKey(call.dir);
  if (!top) return null; // not in a repo: git has no work there to discard
  const found = discards(call);
  if (!found) return null;
  // Fail closed: without a known lead's checkout, any checkout may be it.
  const leadKnown = [...ctx.lead.values()].includes(LEADS);
  if (!leadKnown || ctx.lead.has(top)) {
    return `${found} in ${ctx.lead.get(top) ?? LEADS}, which holds the lead's and the owner's uncommitted work`;
  }
  return null;
}
const DISCARD_VERBS = new Set(['checkout', 'restore', 'reset', 'clean', 'stash', 'switch', 'rm', 'checkout-index', 'read-tree', 'merge', 'rebase', 'cherry-pick', 'revert', 'am']);
const UNRESOLVED =
  'a folder git-guard cannot resolve (a `cd` to `~`, `-`, a variable or nothing, a `cd` whose folder has a space and no quotes, ' +
  'or a `popd` with nothing pushed); ' +
  '`cd` to a literal path first';

// ---------- the roles ----------

/** Each roster agent's role. A name missing here is refused every git command (fail closed). */
const ROLE_OF = {
  android: 'writer',
  windows: 'writer',
  api: 'writer',
  database: 'writer',
  'setup-writer': 'writer',
  'docs-writer': 'writer',
  scout: 'writer',
  merger: 'merger',
  'omni-reviewer': 'reader',
  'test-runner': 'reader',
  'live-checker': 'reader',
};

// Guard reason (#279, #299, sim 0028): only the lead writes to GitHub, so every named roster agent runs gh reads only and
// an injected page, a refused push or probe text on a shell line (a builder's real `gh pr close 5`) can't become a write.
// It keys on the name, not ROLE_OF, so an agent file naming itself with no role there is held to reads too (fail closed).
const ghReadOnly = (name) => Boolean(name);
const GH_WHY = 'only the lead writes to GitHub: the lead files GitHub changes, so put the change you need in your report';

// The one-line reason beside each role's refusals.
const WHY = {
  writer: "a writer's work reaches the integration branch only through the merger, from its own ticket branch in its own worktree",
  merger: 'main changes only by a reviewed pull request; the merger merges ticket branches into the integration branch and pushes only that branch',
  reader: 'a read-only role reads git and changes nothing',
};

// Verbs that only read, in every form.
const READS = new Set(
  ('status log show diff blame annotate grep rev-parse rev-list ls-files ls-tree ls-remote cat-file merge-base describe ' +
    'shortlog show-ref for-each-ref name-rev version help check-ignore check-attr check-ref-format var count-objects ' +
    'whatchanged range-diff diff-tree diff-index diff-files cherry show-branch verify-commit verify-tag').split(' '),
);
const BRANCH_WRITES = ['-d', '-D', '--delete', '-m', '-M', '--move', '-c', '-C', '--copy', '-f', '--force', '-u', '--set-upstream-to', '--unset-upstream', '--edit-description', '-t', '--track'];
const BRANCH_LISTS = ['-l', '--list', '-a', '--all', '-r', '--remotes', '--contains', '--no-contains', '--merged', '--no-merged', '--points-at', '--show-current'];
const TAG_WRITES = ['-d', '--delete', '-a', '--annotate', '-s', '--sign', '-u', '--local-user', '-f', '--force', '-m', '--message', '-F', '--file', '-e', '--edit'];

const writesBranch = (args) => options(args).some((a) => BRANCH_WRITES.includes(a.split('=')[0]) || (/^-[a-zA-Z]{2,}$/.test(a) && /[dDmMcCfut]/.test(a)));
const listsBranches = (args) => !writesBranch(args) && (operands(args).length === 0 || options(args).some((a) => BRANCH_LISTS.includes(a.split('=')[0])));
// The options that put `git tag` in list mode, so its operands are patterns or their values; the rest create a tag.
// --sort is not among them: `git tag --sort=refname v9` creates v9, so --sort counts only as taking a value.
const TAG_LISTS = ['-l', '--list', '--contains', '--no-contains', '--points-at', '--merged', '--no-merged'];
const writesTag = (args) => options(args).some((a) => TAG_WRITES.includes(a.split('=')[0]) || (/^-[a-zA-Z]{2,}$/.test(a) && /[dasufmFe]/.test(a)));
const listsTags = (args) =>
  !writesTag(args) &&
  (operands(args, ['--sort']).length === 0 || options(args).some((a) => TAG_LISTS.includes(a.split('=')[0]) || /^-n\d*$/.test(a)));

/** Whether a git call only reads. */
function onlyReads({ sub, args }) {
  if (READS.has(sub)) return true;
  const first = operands(args)[0];
  switch (sub) {
    case 'branch':
      return listsBranches(args);
    case 'tag':
      return listsTags(args);
    case 'stash':
      return ['list', 'show'].includes(first);
    case 'remote':
      return first === undefined || ['show', 'get-url'].includes(first);
    case 'config':
      return !configWrites(args);
    case 'worktree':
      return first === 'list';
    case 'reflog':
      return !['expire', 'delete', 'drop'].includes(first);
    case 'symbolic-ref':
      // `git symbolic-ref [--short] HEAD` names the branch; a second operand or -d rewrites or deletes the ref.
      return !hasFlag(args, 'd', '--delete') && operands(args, ['-m']).length <= 1;
    default:
      return false;
  }
}

const MAIN = new Set(['main', 'master']);
/** The branch checked out where git acts, '' when HEAD is detached, null when git can't tell. */
const branchAt = (dir) => {
  const r = git(['symbolic-ref', '--short', '-q', 'HEAD'], { cwd: dir });
  if (r.ok) return r.stdout.trim();
  return r.status === 1 ? '' : null;
};

// The options that create a branch, and those that reset an existing one, for each verb.
const CREATES = { switch: ['-c', '--create', '--orphan'], checkout: ['-b', '--orphan'] };
const RESETS = ['-C', '-B', '--force-create'];

/** The branch a switch or checkout moves to: a created branch's name, else its one operand (`-` included), else null. */
function switchTarget(sub, args) {
  const create = [...CREATES[sub], ...RESETS];
  const i = args.findIndex((a) => create.includes(a.split('=')[0]));
  if (i >= 0) return args[i].includes('=') ? args[i].slice(args[i].indexOf('=') + 1) : (args[i + 1] ?? null);
  return [...operands(args), ...args.filter((a) => a === '-')][0] ?? null;
}

/** Whether `git checkout <args>` restores files (a pathspec) rather than moving HEAD. */
function checkoutRestores(args, dir) {
  if (args.includes('--') || hasFlag(args, 'p', '--patch', '--pathspec-from-file')) return true;
  if (args.some((a) => [...CREATES.checkout, ...RESETS].includes(a.split('=')[0]))) return false;
  const words = [...operands(args), ...args.filter((a) => a === '-')];
  if (words.length !== 1) return words.length > 1;
  // One word: a commit moves HEAD; else an existing path is restored; else git may make a branch from a remote one.
  if (words[0] === '-' || ask(dir, 'rev-parse', '--verify', '-q', `${words[0]}^{commit}`) !== null) return false;
  return fs.existsSync(path.resolve(dir, words[0]));
}

// Guard reason (owner, 2026-12-01): a writer stays on its own line of work, so it moves only to a branch it creates
// (-c/-b) or the one its worktree started on (worktree-create.mjs names it); `-C`/`-B` reset an existing branch, and
// --ignore-other-worktrees checks out a branch another worktree holds.
function switchProblem(call, ctx) {
  const { sub, args, dir } = call;
  if (args.includes('--ignore-other-worktrees')) return `git ${sub} --ignore-other-worktrees, which checks out a branch another worktree holds`;
  if (options(args).some((a) => RESETS.includes(a.split('=')[0]))) return `git ${sub} -C, -B or --force-create, which resets an existing branch`;
  let target = switchTarget(sub, args);
  if (target === '-') target = ask(dir, 'rev-parse', '--abbrev-ref', '@{-1}');
  if (MAIN.has(target)) return `moving to ${target}; a writer stays on its ticket branch, off main and master`;
  if (options(args).some((a) => CREATES[sub].includes(a.split('=')[0]))) return null;
  const started = ctx.ownDir ? worktreeBranch(path.basename(ctx.ownDir)) : null;
  if (target && target === started) return null;
  return `moving to ${target ?? 'no branch'}, which is neither a branch you create (-c/-b) nor ${started ?? 'the branch your worktree started on'}, the branch your worktree started on`;
}

/** A fetch from a remote by its configured refspecs: no refspec of the writer's own, and only the options listed. */
const FETCH_FLAGS = new Set(['-q', '--quiet', '-v', '--verbose', '--all', '-p', '--prune', '--progress', '--no-progress', '--no-tags', '--dry-run']);
// Guard reason: a refspec (`git fetch . +HEAD:refs/heads/x`) writes local branches, not just remote-tracking refs.
function fetchProblem(args) {
  const plain = options(args).every((f) => FETCH_FLAGS.has(f)) && operands(args).length <= 1;
  return plain ? null : 'git fetch with a refspec or an option off its list; `git fetch [<remote>]` passes, since a refspec can rewrite a local branch';
}

/** The repo-relative paths `git diff --name-only <args>` lists in `dir`, or null when git fails. */
function changedPaths(dir, args) {
  // --no-relative: a `diff.relative` config would list only the folder git runs in; --no-renames lists a move's old path too.
  const r = git(['diff', '--name-only', '-z', '--no-renames', '--no-relative', ...args], { cwd: dir });
  return r.ok ? r.stdout.split('\0').filter(Boolean) : null;
}

// `git commit`'s options that take the next word as their value, unless given with `=` (long) or attached (short).
const COMMIT_VALUED_LONG = new Set(['--message', '--file', '--reuse-message', '--reedit-message', '--fixup', '--squash', '--author', '--date', '--template', '--cleanup', '--trailer']);
const COMMIT_VALUED_SHORT = 'mFCct';
// Short options whose value, if any, is the rest of their cluster (`-uno`, `-S<key>`).
const COMMIT_ATTACHED_SHORT = 'uS';
const COMMIT_FLAGS_SHORT = 'qvsnez';
// Long options that change nothing about which files are recorded.
const COMMIT_FLAGS_LONG = new Set(
  ('--quiet --verbose --signoff --no-signoff --no-verify --verify --dry-run --short --branch --porcelain --long --null ' +
    '--amend --no-edit --edit --allow-empty --allow-empty-message --reset-author --status --no-status --no-post-rewrite ' +
    '--untracked-files --gpg-sign --no-gpg-sign --only').split(' '),
);

/**
 * What `git commit <args>` takes from the work tree: `wide` (every tracked change: -a, --interactive, --patch,
 * --pathspec-from-file, or an option this parser doesn't know), its pathspecs, and whether -i keeps the rest of the index.
 */
function commitScope(args) {
  const scope = { wide: false, include: false, specs: [] };
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--') {
      scope.specs.push(...args.slice(i + 1));
      break;
    }
    if (a.startsWith('--')) {
      const name = a.split('=')[0];
      if (name === '--all' || name === '--interactive' || name === '--patch' || name === '--pathspec-from-file') scope.wide = true;
      else if (name === '--include') scope.include = true;
      else if (COMMIT_VALUED_LONG.has(name)) i += a.includes('=') ? 0 : 1;
      // An abbreviated or unknown option could be -a's or take a value: judge every tracked change (fail closed).
      else if (!COMMIT_FLAGS_LONG.has(name)) scope.wide = true;
    } else if (a.startsWith('-') && a.length > 1) {
      for (let k = 1; k < a.length; k += 1) {
        const c = a[k];
        if (COMMIT_VALUED_SHORT.includes(c)) {
          if (k === a.length - 1) i += 1;
          break;
        }
        if (COMMIT_ATTACHED_SHORT.includes(c)) break;
        if (c === 'a' || c === 'p') scope.wide = true;
        else if (c === 'i') scope.include = true;
        else if (c !== 'o' && !COMMIT_FLAGS_SHORT.includes(c)) scope.wide = true; // unknown: fail closed, as above
      }
    } else {
      scope.specs.push(a);
    }
  }
  return scope;
}

/** The paths a commit of `scope` would record that differ from `base`, or null when git can't tell. */
function changedFrom(dir, base, { wide, include, specs }) {
  const spec = specs.length ? ['--', ...specs] : [];
  // A pathspec commit without -i records only those paths; otherwise the whole index goes in.
  const lists = [changedPaths(dir, ['--cached', base, ...(specs.length && !include && !wide ? spec : [])])];
  // -a and pathspecs also take tracked files from the work tree.
  if (wide) lists.push(changedPaths(dir, [base]));
  else if (specs.length) lists.push(changedPaths(dir, [base, ...spec]));
  return lists.includes(null) ? null : new Set(lists.flat());
}

/** The commits a merge in progress in `dir` brings in (MERGE_HEAD's lines), or null when git can't tell. */
function mergeHeads(dir) {
  const at = ask(dir, 'rev-parse', '--path-format=absolute', '--git-path', 'MERGE_HEAD');
  if (at === null) return null;
  try {
    return fs.readFileSync(at, 'utf8').split(/\s+/).filter(Boolean);
  } catch (err) {
    return err.code === 'ENOENT' ? [] : null;
  }
}

/** The paths commit `head` changed since its merge base with HEAD, or null when git can't tell. */
function changedByHead(dir, head) {
  const base = ask(dir, 'merge-base', 'HEAD', head);
  if (!base) return null;
  const paths = changedPaths(dir, [base, head]);
  return paths && new Set(paths);
}

/**
 * The paths whose recorded version the writer chose. A path changed from HEAD counts; while a merge is in progress it
 * does not when it matches a merged commit's version (that branch's work, taken whole), and a path a merged commit
 * changed counts when the result differs from that commit's version (its change dropped or altered). Null when git
 * can't tell.
 */
function recordedPaths(call) {
  // The --continue forms record the index, as a plain commit does.
  const scope = call.sub === 'commit' ? commitScope(call.args) : { wide: false, include: false, specs: [] };
  const heads = mergeHeads(call.dir);
  if (heads === null) return null;
  const fromHead = changedFrom(call.dir, 'HEAD', scope);
  const fromMerged = heads.map((h) => changedFrom(call.dir, h, scope));
  const mergedChanged = heads.map((h) => changedByHead(call.dir, h));
  if ([fromHead, ...fromMerged, ...mergedChanged].includes(null)) return null;
  const chosen = new Set([...fromHead].filter((rel) => fromMerged.every((l) => l.has(rel))));
  // Guard reason (#280 review, finding 1): keeping HEAD's version of a file the merged branch changed drops that
  // branch's work from the integration branch when the merger takes this ticket.
  fromMerged.forEach((l, i) => l.forEach((rel) => mergedChanged[i].has(rel) && chosen.add(rel)));
  return [...chosen];
}

const MAX_NAMED = 10; // files named in one refusal; the rest are counted
// Another index file, and the pathspec modes, as a prefix variable or as git's own option.
const UNSHARED_SETTINGS = /^(?:GIT_INDEX_FILE|GIT_(?:ICASE|GLOB|NOGLOB|LITERAL)_PATHSPECS|--(?:icase|glob|noglob|literal)-pathspecs)$/i;

// Guard reason (owner, 2026-12-04, #280): a writer's work reaches the integration branch only by commit, so a file
// outside its area (agent-areas.mjs) that any tool wrote, a shell included, is refused here, where every route meets.
export function areaProblem(call, ctx) {
  // Guard reason (#280): the guard reads the index before the command runs, so an add, a copy or a write earlier in the
  // same command would change what the commit records unseen.
  if (call.preceded) return `git ${call.sub} after another step in the same command; run it in a call of its own, after the add, so the files it records can be checked`;
  // Guard reason (#280 review, finding 3): a redirect, or a pipe or background step beside the commit, can write a
  // tracked file while git reads the work tree (`git commit -am x | tee docs/x.md`).
  if (call.redirected || ctx.concurrent) {
    return `git ${call.sub} with a redirect to a file, or beside a pipe or background step that can write one as it runs; run it in a call of its own (a pipe into head, tail or grep passes)`;
  }
  // Guard reason (#280 review, finding 4): another index or a pathspec mode makes git record files other than those
  // the guard's own `git diff` lists, since that listing runs without them.
  const unshared = call.settings.filter((s) => UNSHARED_SETTINGS.test(s));
  if (unshared.length) return `git ${call.sub} with ${unshared.join(', ')}, which the guard's check of its files cannot share; commit without them`;
  const paths = recordedPaths(call);
  // Fail closed: without the list, an out-of-area file could pass unseen.
  if (paths === null) return `git ${call.sub}, whose files git could not list here, so their areas cannot be checked`;
  const outside = paths.filter((rel) => !inArea(ctx.name, rel));
  if (!outside.length) return null;
  const named = outside.slice(0, MAX_NAMED).map((rel) => `${rel} (${ownerOf(rel)}'s)`);
  const more = outside.length > MAX_NAMED ? `, and ${outside.length - MAX_NAMED} more` : '';
  return (
    `a commit that would change files outside the ${ctx.name} area, or drop a merged branch's change to them: ${named.join(', ')}${more}. ` +
    "Leave your changes to them out of the commit (`git restore --staged <file>` unstages one), take a merged branch's version whole, " +
    'and report each for the lead to route to its owner'
  );
}

// COMMITTING (script-git.mjs): the verbs that make commits, which a writer runs only as a plain call of its own.
const PLAIN_CALL = 'run it as its own plain call (`git commit ...` in a Bash or PowerShell call of its own), so the files it records are checked';

const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh']);
const NODES = new Set(['node', 'tsx', 'ts-node']);
const PYTHONS = new Set(['python', 'python3', 'py']);
const SCRIPT_FILE = /\.(?:sh|bash|ps1|m?js|cjs|ts|mts|cts|py|pl)$/i;
// The file names `node --test` runs by default: *.test.*, *-test.*, *_test.*, test-*, test.* and files in a test folder.
const TEST_FILE = /(?:^|[\\/])(?:test[\\/].+|[^\\/]*[.\-_]test\.[^\\/]+|test[.-][^\\/]+)$/i;
/** The language a script file is read in, by its extension: 'sh' (shell and PowerShell), 'py', 'perl' or 'js'. */
const langOf = (file) => (/\.(?:sh|bash|ps1)$/i.test(file) ? 'sh' : /\.py$/i.test(file) ? 'py' : /\.pl$/i.test(file) ? 'perl' : 'js');
// Node's options that take the next word as their value; a missing one reads its value as the script (fails closed).
const NODE_VALUED = new RegExp(
  '^(?:-r|--require|--import|--loader|--experimental-loader|-C|--conditions|--env-file|--env-file-if-exists|--input-type|' +
    '--disable-warning|--unhandled-rejections|--title|--max-old-space-size|--max-semi-space-size|--stack-size|' +
    '--stack-trace-limit|--inspect-port|--debug-port|--redirect-warnings|--diagnostic-dir|--report-dir|--report-directory|' +
    '--report-filename|--report-signal|--heapsnapshot-signal|--heapsnapshot-near-heap-limit|--heap-prof-dir|' +
    '--heap-prof-name|--heap-prof-interval|--cpu-prof-dir|--cpu-prof-name|--cpu-prof-interval|--icu-data-dir|' +
    '--openssl-config|--tls-cipher-list|--tls-keylog|--dns-result-order|--watch-path|--watch-kill-signal|' +
    '--secure-heap|--secure-heap-min|--localstorage-file|--trace-event-categories|--trace-event-file-pattern|' +
    '--use-largepages|--experimental-config-file|--experimental-sea-config|--snapshot-blob|--build-snapshot-config|' +
    '--tsconfig)$',
);
const PYTHON_VALUED = /^-[WX]$/;
const PERL_VALUED = /^-[IMm]$/;

/** The first word of `args` that is not an option or an option's value, else undefined. */
const firstOperand = (args, valued) => {
  for (let k = 0; k < args.length; k += 1) {
    if (valued?.test(args[k])) k += 1;
    else if (!args[k].startsWith('-') || args[k] === '-') return args[k];
  }
  return undefined;
};

/**
 * A shell's script operand: the first word that is not a `-x`/`+x` option or the value of -o, +o, -O, +O or --rcfile,
 * or the word after `--`. Undefined with -s, where every word is an argument and the script comes from stdin.
 */
const shellOperand = (args) => {
  for (let k = 0; k < args.length; k += 1) {
    if (/^-[a-zA-Z]*s[a-zA-Z]*$/.test(args[k])) return undefined;
    if (args[k] === '--') return args[k + 1];
    if (/^(?:[-+][oO]|--rcfile|--init-file)$/.test(args[k])) k += 1;
    else if (!/^[-+]./.test(args[k])) return args[k];
  }
  return undefined;
};

/**
 * The file an interpreter runs for a folder operand (`node .`): node's package.json `main` (or the folder's index.js),
 * python's `__main__.py`. Null when none is there: the interpreter then fails and runs nothing.
 */
function entryOf(folder, lang) {
  let names = ['__main__.py'];
  if (lang === 'js') {
    let main = null;
    try {
      main = JSON.parse(fs.readFileSync(path.join(folder, 'package.json'), 'utf8')).main ?? null;
    } catch {
      /* no package.json, or no main in it: node looks for index.js */
    }
    names = typeof main === 'string' ? [main, `${main}.js`, `${main}.mjs`, `${main}.cjs`, path.join(main, 'index.js')] : ['index.js'];
  }
  return names.map((n) => path.resolve(folder, n)).find((f) => fs.statSync(f, { throwIfNoEntry: false })?.isFile()) ?? null;
}

// The options of env, npx and pnpm/npm that take the next word as their value.
const ENV_VALUED = /^(?:-u|--unset|-C|--chdir|-S|--split-string)$/;
const NPX_VALUED = /^(?:-p|--package|-c|--call)$/;
const PNPM_VALUED = /^(?:-C|--dir|-F|--filter|-w|--workspace|--prefix)$/;
/** `args` from the first word that is not an option, an option's value or (with `assignments`) a NAME=value word. */
function afterOptions(args, valued, assignments = false) {
  for (let k = 0; k < args.length; k += 1) {
    if (args[k] === '--') return args.slice(k + 1);
    if (valued.test(args[k])) k += 1;
    else if (!args[k].startsWith('-') && !(assignments && /^[A-Za-z_]\w*=/.test(args[k]))) return args.slice(k);
  }
  return [];
}

/**
 * The command a launcher runs: `env [NAME=value] <cmd>`, `npx <bin>`, `pnpm exec|dlx <bin>`, `npm exec <bin>`, nested
 * (`npx -y pnpm@12.4.1 exec tsx x.ts`), as its words; the segment's own words when it is no launcher, and null for a
 * package script (`pnpm test:hooks`), which this check does not read.
 */
function launched(words) {
  for (let n = 0; n < 4 && words.length; n += 1) {
    const name = commandName(words[0]);
    if (name === 'env') words = afterOptions(words.slice(1), ENV_VALUED, true);
    else if (name === 'npx' || name === 'pnpx') words = afterOptions(words.slice(1), NPX_VALUED);
    else if (name === 'pnpm' || name.startsWith('pnpm@') || name === 'npm') {
      const rest = afterOptions(words.slice(1), PNPM_VALUED);
      if (!['exec', 'dlx', 'x'].includes(rest[0])) return null;
      words = afterOptions(rest.slice(1), PNPM_VALUED);
    } else break;
  }
  return words;
}

/**
 * Where a segment's interpreter reads its script when no file is named: a heredoc's body ({ code }), a file after `<`
 * ({ file }), a pipe ({ piped: true }), else null (an interactive prompt, which runs nothing here).
 */
function stdinScript(seg, pipedIn) {
  const doc = seg.redirects.findLast((r) => r.body !== undefined);
  if (doc) return { code: doc.body };
  const from = seg.redirects.findLast((r) => r.op === '<');
  if (from) return { file: from.target };
  return pipedIn ? { piped: true } : null;
}

/**
 * What one segment hands an interpreter, with the language it is read in: { code } for inline code or a heredoc,
 * { file } for a script file, { module } for `python -m`, { piped: true } for a script from a pipe, else null. Wrapper
 * shells' inline scripts (`bash -c`, `pwsh -Command`) are read as commands of their own (shellScripts), so they are not
 * listed here.
 */
function scriptOf(seg, pipedIn) {
  const words = launched(seg.words);
  if (!words?.length) return null;
  const name = commandName(words[0]);
  const args = words.slice(1);
  /** The named file, else the script from stdin, in `lang`. */
  const fileOrStdin = (f, lang) => {
    const found = f && f !== '-' ? { file: f } : stdinScript(seg, pipedIn);
    return found && { ...found, lang };
  };
  if (SCRIPT_FILE.test(words[0]) && !NODES.has(name)) return { file: words[0], lang: langOf(words[0]) };
  if (name === 'source' || name === '.') return args[0] ? { file: args[0], lang: 'sh' } : null;
  if (SHELLS.has(name)) {
    if (args.some((a) => /^-[a-zA-Z]*c[a-zA-Z]*$/.test(a))) return null;
    return fileOrStdin(shellOperand(args), 'sh');
  }
  if (name === 'pwsh' || name === 'powershell') {
    for (let k = 0; k < args.length; k += 1) {
      const a = args[k];
      // -Command text is a command line, read by shellScripts as a script of its own, never a file name.
      if (PS_COMMAND.test(a) || PS_ENCODED.test(a)) return null;
      if (/^[-/](?:f|fi|fil|file)$/i.test(a)) return { file: args[k + 1] ?? '', lang: 'sh' };
      if (PS_VALUED.test(a)) k += 1;
      // Guard reason (PR #290 CI): no switch ends in a script's extension, so `/tmp/x.ps1` is the script, not a /Switch:
      // Git Bash hands pwsh it as a Windows path, and every Linux path starts with `/`.
      else if (!/^[-/]/.test(a) || (a.startsWith('/') && SCRIPT_FILE.test(a))) {
        return name === 'pwsh' && SCRIPT_FILE.test(a) ? { file: a, lang: 'sh' } : null; // pwsh's default is -File
      }
    }
    return null;
  }
  if (NODES.has(name)) {
    // Guard reason: `node --test` runs test files, which commit in temp repos of their own (the hook suite does).
    if (args.some((a) => a === '--test' || a.startsWith('--test='))) return null;
    // Not read: `node --run` runs a package.json script, as `pnpm <script>` does (launched, above).
    if (args.some((a) => a === '--run' || a.startsWith('--run='))) return null;
    // Guard reason: a test file node runs directly is the same test as under --test (`--test x.mjs` already passes).
    if (TEST_FILE.test(firstOperand(args, NODE_VALUED) ?? '')) return null;
    // Known limit (PR #290 review round 2, item 4; #289): neither exemption reads the test, so one that runs a real
    // `git commit` in the writer's own worktree, not a temp repo, commits without the area check. Kept: reading the
    // suite would refuse every hook test, which commits in temp repos of its own.
    const k = args.findIndex((a) => /^(?:-[ep]{1,2}|--eval|--print)(?:=|$)/.test(a)); // `-pe` is -p with -e's code
    if (k >= 0) return { code: args[k].includes('=') ? args[k].slice(args[k].indexOf('=') + 1) : (args[k + 1] ?? ''), lang: 'js' };
    let f = firstOperand(args, NODE_VALUED);
    // `tsx watch <file>`: tsx's watch mode runs the file after it (the api app's dev script).
    if (name === 'tsx' && f === 'watch') f = firstOperand(args.slice(args.indexOf('watch') + 1), NODE_VALUED);
    return fileOrStdin(f, 'js');
  }
  if (PYTHONS.has(name)) {
    const k = args.indexOf('-c');
    if (k >= 0) return { code: args[k + 1] ?? '', lang: 'py' };
    const m = args.indexOf('-m');
    if (m >= 0) return { module: args[m + 1] ?? '', lang: 'py' };
    return fileOrStdin(firstOperand(args, PYTHON_VALUED), 'py');
  }
  if (name === 'perl') {
    // -e or -E ends a cluster of switches (`-pe`, `-ne`, `-lne`); its code is the next word, and later words are input.
    const k = args.findIndex((a) => /^-[a-zA-Z]*[eE]$/.test(a));
    if (k >= 0) return { code: args[k + 1] ?? '', lang: 'perl' };
    return fileOrStdin(firstOperand(args, PERL_VALUED), 'perl');
  }
  return null;
}

/**
 * The file `python -m <module>` runs from `dir`: `<module>.py` or `<module>/__main__.py` under it, else null.
 * Guard reason: python looks in the folder it runs in first, so a module there is the writer's script and is read;
 * one found nowhere there is an installed package (pytest, pip), which this check exempts.
 */
function moduleFile(module, dir) {
  if (dir === null || !module) return null;
  const base = path.resolve(dir, ...module.split('.'));
  return [`${base}.py`, path.join(base, '__main__.py')].find((f) => fs.existsSync(f)) ?? null;
}

// Guard reason (owner, 2026-12-04): a commit inside a script file or inline code runs where the guard never sees it,
// so a writer's command that hands one a commit, merge, cherry-pick, revert or rebase is refused; an unreadable
// script is refused too, since what it runs can't be told.
export function scriptProblem(command, cwd) {
  for (const script of shellScripts(command, cwd)) {
    const segs = analyze(script.command, script.cwd);
    for (let i = 0; i < segs.length; i += 1) {
      const found = scriptOf(segs[i], segs[i - 1]?.op === '|');
      if (!found) continue;
      // Guard reason: a pipe's script exists only when the command runs, so whether it commits can't be read beforehand.
      if (found.piped) return 'a script read from a pipe, which the guard cannot read to tell whether it commits; run the script file by its path';
      const dir = segs[i].dir;
      if (found.module !== undefined) {
        const file = moduleFile(found.module, dir);
        if (!file) continue;
        found.file = file;
      }
      let text = found.code;
      if (found.file !== undefined) {
        try {
          // An unknown folder (a `cd ~` before it) leaves a relative path unresolved, and readFileSync('') throws.
          let at = dir === null ? (path.isAbsolute(found.file) ? found.file : '') : path.resolve(dir, found.file);
          if (at && fs.statSync(at).isDirectory()) at = entryOf(at, found.lang);
          if (at === null) continue; // a folder with nothing to run
          text = fs.readFileSync(at, 'utf8');
        } catch {
          // Guard reason: a script that can't be read before it runs (missing yet, a variable name) may commit unseen.
          return `the script ${found.file}, which could not be read, so whether it commits can't be told`;
        }
      }
      if (scriptCommits(text, found.lang, dir)) {
        return `${found.file ?? 'inline code'}, which runs a git commit, merge, cherry-pick, revert or rebase; ${PLAIN_CALL}`;
      }
    }
  }
  return null;
}

const words = (s) => new Set(s.split(' '));
// Each committing verb's options a writer may give (git's names in full: git takes any unambiguous abbreviation).
// `long`: options alone or with `=value`; `valued`: long options whose value may be the next word; `short`: on/off
// letters; `shortValued`: letters whose value is the rest of the cluster or the next word; `attached`: letters whose
// optional value is the rest of the cluster.
const VERB_OPTIONS = {
  merge: {
    long: words('--continue --abort --quit --no-edit --edit --ff --no-ff --ff-only --squash --no-squash --commit --no-commit --stat --no-stat --summary --no-summary --log --no-log --signoff --no-signoff --quiet --verbose --progress --no-progress --verify --no-verify --gpg-sign --no-gpg-sign --rerere-autoupdate --no-rerere-autoupdate --overwrite-ignore --no-overwrite-ignore --allow-unrelated-histories --no-autostash'),
    valued: words('--message --file --into-name --cleanup'),
    short: 'nqve',
    shortValued: 'mF',
    attached: 'S',
  },
  rebase: {
    long: words('--continue --abort --quit --skip --show-current-patch --keep-base --quiet --verbose --stat --no-stat --verify --no-verify --signoff --committer-date-is-author-date --ignore-date --reset-author-date --force-rebase --no-ff --fork-point --no-fork-point --apply --merge --keep-empty --no-keep-empty --reapply-cherry-picks --no-reapply-cherry-picks --allow-empty-message --root --gpg-sign --no-gpg-sign --no-autostash --no-update-refs --no-rebase-merges --rerere-autoupdate --no-rerere-autoupdate'),
    valued: words('--onto --empty --whitespace'),
    short: 'qvnfkm',
    shortValued: '',
    attached: 'CS',
  },
  // With -n the commit that follows is checked, so a pick's strategy options drop nothing unseen.
  'cherry-pick': {
    long: words('--continue --abort --quit --skip --no-commit --edit --no-edit --signoff --gpg-sign --no-gpg-sign --allow-empty --allow-empty-message --keep-redundant-commits --rerere-autoupdate --no-rerere-autoupdate'),
    valued: words('--mainline --strategy --strategy-option --cleanup --empty'),
    short: 'exns',
    shortValued: 'mX',
    attached: 'S',
  },
  revert: {
    long: words('--continue --abort --quit --skip --no-commit --edit --no-edit --signoff --gpg-sign --no-gpg-sign --reference --rerere-autoupdate --no-rerere-autoupdate'),
    valued: words('--mainline --strategy --strategy-option --cleanup'),
    short: 'ens',
    shortValued: 'mX',
    attached: 'S',
  },
};

/** The options of a merge, rebase, cherry-pick or revert: `given`, the names and `-<letter>`s on its list, and `off`, those not. */
function verbOptions(sub, args) {
  const spec = VERB_OPTIONS[sub];
  const given = new Set();
  const off = [];
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--') break;
    if (a.startsWith('--')) {
      const name = a.split('=')[0];
      if (spec.valued.has(name) && !a.includes('=')) i += 1;
      if (spec.long.has(name) || spec.valued.has(name)) given.add(name);
      else off.push(a);
    } else if (a.startsWith('-') && a.length > 1) {
      for (let k = 1; k < a.length; k += 1) {
        const c = a[k];
        if (spec.shortValued.includes(c) || spec.attached.includes(c)) {
          given.add(`-${c}`);
          if (spec.shortValued.includes(c) && k === a.length - 1) i += 1;
          break; // the rest of the cluster is its value
        }
        if (spec.short.includes(c)) given.add(`-${c}`);
        else {
          off.push(a);
          break;
        }
      }
    }
  }
  return { given, off };
}

// Guard reason (#280 re-review, item 4): a hook or fsmonitor program of the caller's choosing runs inside the commit
// and can stage any file after the guard's check, and GIT_CONFIG*, HOME and XDG_CONFIG_HOME swap in config that can
// name one, so a writer's committing verb runs without them (as prefix variables or git's own -c and --config-env).
const CONFIG_SWAPS = /^(?:GIT_CONFIG\w*|HOME|XDG_CONFIG_HOME)$/i;
// include.path and includeIf.<condition>.path read a config file that can set core.hooksPath (#280 round 3, item 3).
const RUNS_KEY = /^(?:core\.(?:hookspath|fsmonitor)|include\.path|includeif\..*\.path)(?:=|$)/i;
/** The settings among `settings` (a git call's prefix variables and own options) that run a program or swap config. */
const configSwaps = (settings) =>
  settings.flatMap((s, i) => {
    if (CONFIG_SWAPS.test(s) || s === '--config-env') return [s];
    if (s.startsWith('--config-env=')) return ['--config-env'];
    return settings[i - 1] === '-c' && RUNS_KEY.test(s) ? [`-c ${s.split('=')[0]}`] : [];
  });

const PICKS = new Set(['cherry-pick', 'revert']);
// The forms that steer a stopped sequence; --continue is checked as a commit (records, below).
const SEQUENCER = new Set(['--continue', '--abort', '--quit', '--skip']);

// The verbs a writer runs on its own ticket branch, in its own worktree.
const WRITER_VERBS = new Set(['add', 'stage', 'commit', 'switch', 'checkout', 'branch', 'merge', 'restore', 'reset', 'rm', 'mv', 'cherry-pick', 'revert', 'rebase', 'apply', 'update-index']);

/**
 * A writer's rules for a commit, merge, cherry-pick, revert or rebase that read only the call, not the repo: who runs
 * it, the config it carries and its options. Null for any other verb, and when none applies.
 */
export function commitVerbProblem(call) {
  if (!COMMITTING.has(call.sub)) return null;
  // Guard reason (owner, 2026-12-04): a commit run by another shell or xargs is judged from text the guard reads only
  // in part, so a writer commits, merges, picks, reverts and rebases as its own plain call.
  if (call.wrapped) return `git ${call.sub} run by another shell or xargs; ${PLAIN_CALL}`;
  // Guard reason (#280 re-review, item 4; CONFIG_SWAPS): a hook or fsmonitor they name runs inside the commit, after the check.
  const swapped = configSwaps(call.settings);
  if (swapped.length) {
    return `git ${call.sub} with ${swapped.join(', ')}, which can run a program of your choosing or other git config while it commits, unseen by this guard; run it without them`;
  }
  // Guard reason (#280 review, finding 1): a strategy (-s ours, -X theirs) settles a merge by dropping one side's work,
  // and a clean merge makes its commit without a check; as for the merger, a conflict is settled by hand.
  if (call.sub === 'merge' && (hasFlag(call.args, 'X', '--strategy-option') || hasFlag(call.args, 's', '--strategy'))) {
    return 'git merge with a strategy option (-s, -X, --strategy, --strategy-option); settle a conflict by hand, then commit';
  }
  // Guard reason (#280 review, finding 2): a clean cherry-pick or revert commits another commit's files with no check,
  // so it runs with -n and the commit that follows is checked like any other.
  // -n counts only among the verb's on/off letters (`-xn`), not inside a value (`-Xpatience`).
  const picked = PICKS.has(call.sub) ? verbOptions(call.sub, call.args).given : null;
  if (picked && !call.args.some((a) => SEQUENCER.has(a)) && !picked.has('-n') && !picked.has('--no-commit')) {
    return `git ${call.sub} without -n (--no-commit); run \`git ${call.sub} -n ...\`, then commit, so the files it brings are checked`;
  }
  return runsCommandProblem(call) ?? offListProblem(call);
}

/** A rebase whose --exec or todo list runs a command, for a refusal, else null. */
function runsCommandProblem(call) {
  // Guard reason (#280 review, finding 4): --exec runs a command, and a todo list (-i, which a sequence editor fills)
  // can run one or pick any commit, between steps the guard never sees, so their commits go unchecked.
  if (call.sub === 'rebase' && (hasFlag(call.args, 'x', '--exec') || hasFlag(call.args, 'i', '--interactive'))) {
    return 'git rebase with --exec (-x) or --interactive (-i), whose commands and picks commit unchecked; rebase without them';
  }
  return null;
}

/** A merge, rebase, cherry-pick or revert option off the verb's list, for a refusal, else null. */
function offListProblem(call) {
  // Guard reason (#280 re-review, item 3): git takes any unambiguous abbreviation (`--exe`, `--strategy-opt`), so an
  // option off the verb's list may be one refused above, or one that commits or drops work unseen.
  const off = VERB_OPTIONS[call.sub] ? verbOptions(call.sub, call.args).off : [];
  return off.length ? `git ${call.sub} with ${off.join(', ')}, off its list of options; spell a listed option out in full, or leave it off` : null;
}

// ---------- a writer's scratch repos (#303) ----------

// The local verbs a probe repo in the scratch folder runs: a writer's own list plus those that touch only that repo.
// Off it, and so refused there: remote, fetch, pull, clone and submodule (they reach another repo), worktree (it adds a
// checkout anywhere), checkout-index and archive (they write outside the repo).
const SCRATCH_VERBS = new Set([...WRITER_VERBS, 'init', 'tag', 'stash', 'config', 'clean', 'notes', 'am', 'bisect']);
// git init's options a writer may give, spelled in full and alone (git takes any unambiguous abbreviation, and a
// cluster's last letter takes the next word). Off it: --separate-git-dir (it puts .git anywhere), --template (it
// copies a folder's config, a checkout's remotes included, into the new repo; owner, 2026-12-04) and --bare (a bare
// repo has no top level, so every write in it is refused anyway; #303 round 2).
const INIT_OPTIONS = { long: words('--quiet --shared'), valued: words('--initial-branch --object-format --ref-format'), short: '-q', shortValued: '-b' };
const INIT_LIST = '-q, --quiet, --shared, -b, --initial-branch, --object-format, --ref-format';

/** `git init <args>` as `targets` (its folder operands) and `off`, the options not on INIT_OPTIONS. */
function initArgs(args) {
  const targets = [];
  const off = [];
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--') {
      targets.push(...args.slice(i + 1));
      break;
    }
    const name = a.split('=')[0];
    if (a === INIT_OPTIONS.shortValued || (INIT_OPTIONS.valued.has(name) && !a.includes('='))) i += 1;
    else if (a === INIT_OPTIONS.short || INIT_OPTIONS.long.has(name) || INIT_OPTIONS.valued.has(name)) continue;
    else if (a.startsWith('-') && a !== '-') off.push(a);
    else targets.push(a);
  }
  return { targets, off };
}

// Config keys that name or steer a remote, which `git remote add` would otherwise set by another spelling.
const REMOTE_KEY = /^(?:remote|url)\.|^branch\..+\.(?:remote|pushremote|merge)$/i;

// The sections that hold such keys, which a rename-section or remove-section subcommand writes whole.
const REMOTE_SECTION = /^(?:remote|url|branch)(?:\.|$)/i;

/** The config keys `git config <args>` writes, and the sections a rename-section or remove-section writes whole. */
const configTargets = (args) => {
  const words = operands(args, CONFIG_VALUED);
  if (words[0] === 'rename-section') return { keys: [], sections: words.slice(1, 3) };
  if (words[0] === 'remove-section') return { keys: [], sections: words.slice(1, 2) };
  return { keys: [['set', 'unset'].includes(words[0]) ? words[1] : words[0]].filter(Boolean), sections: [] };
};

// git config's options in a scratch repo, spelled in full and alone. Off it: --file, -f and --blob (another config
// file, such as a checkout's), --global and --system (every repo's), --worktree (config.worktree) and --edit.
const SCRATCH_CONFIG = {
  long: words('--local --get --get-all --get-regexp --get-urlmatch --list -l --unset --unset-all --add --replace-all --bool --int --bool-or-int --path --expiry-date --null -z --name-only --show-origin --show-scope --all --includes --no-includes --fixed-value'),
  valued: words('--type --default --value --comment'),
};
// Config keys that move the repo's work tree, which `-c core.worktree` on the call already does (lib.mjs), and the
// section that holds them.
const WORKTREE_KEY = /^core\.worktree$/i;
const WORKTREE_SECTION = /^core$/i;

/** A writer's `git config` in its scratch repo: null, or a refusal. */
function scratchConfigProblem(call, where) {
  const off = [];
  for (let i = 0; i < call.args.length; i += 1) {
    const a = call.args[i];
    if (a === '--') break;
    const name = a.split('=')[0];
    if (SCRATCH_CONFIG.valued.has(name) && !a.includes('=')) i += 1;
    else if (a.startsWith('-') && !SCRATCH_CONFIG.long.has(name) && !SCRATCH_CONFIG.valued.has(name)) off.push(a);
  }
  // Guard reason (#303 round 2, minor a): git takes `--fil` as --file, so only listed options are read; any other is
  // refused, not guessed.
  if (off.length) return `git config with ${off.join(', ')} in ${where}, off its list of options there; spell a listed option out in full and alone, or leave it off`;
  // GIT_CONFIG= (real git wrote a checkout's config by it) is refused with the other config swaps, in scratchVerdict.
  if (!configWrites(call.args)) return null;
  // Guard reason (#303 round 3, item a): `rename-section foo core` writes core.worktree by its section, so a section
  // subcommand is judged by the sections it names, as the --rename-section option is refused.
  const { keys, sections } = configTargets(call.args);
  const worktree = [...keys.filter((k) => WORKTREE_KEY.test(k)), ...sections.filter((s) => WORKTREE_SECTION.test(s))];
  // Guard reason (#303 round 2, critical 2): core.worktree aims the scratch repo's resets and cleans at a checkout
  // (clean -fdx deleted one's files), as `-c core.worktree` on a call does, which is refused already.
  if (worktree.length) return `git config of ${worktree[0]} in ${where}, which can aim the scratch repo at another folder's files (core.worktree); leave it unset`;
  // Guard reason (#303): a remote key is `git remote add` by another spelling, the obvious retry after its refusal.
  if (keys.some((k) => REMOTE_KEY.test(k)) || sections.some((s) => REMOTE_SECTION.test(s))) return `git config of a remote key or section in ${where}, where a repo has no remote`;
  return null;
}

/** The folder holding every writer's scratch folder, `<OS temp>/omni-scratch`, as a key. */
const scratchesKey = () => pathKey(path.dirname(scratchFolderOf('any-worktree')));

/** A writer's `git init`: null when it makes a fresh repo inside `scratch` (its scratch folder's key), else a refusal. */
function initProblem(call, scratch, where) {
  const { targets, off } = initArgs(call.args);
  // Guard reason (#303 review, minor): `--separate=` is --separate-git-dir to git, and `-qb main <dir>` makes <dir> the
  // target, so only the listed options, spelled in full and alone, are read; any other is refused, not guessed.
  if (off.length) return `git init with ${off.join(', ')}, off its list of options (${INIT_LIST}); spell a listed option out in full and alone, or leave it off`;
  // Guard reason (owner, 2026-12-04): GIT_TEMPLATE_DIR and init.templateDir are --template by another spelling, and
  // swapped-in config (CONFIG_SWAPS, --config-env) can set the latter, so init runs without them.
  const template = call.settings.filter((s, i) => /^GIT_TEMPLATE_DIR$/i.test(s) || (call.settings[i - 1] === '-c' && /^init\.templatedir(?:=|$)/i.test(s)));
  const swapped = [...template, ...configSwaps(call.settings)];
  if (swapped.length) return `git init with ${swapped.map((s) => s.split('=')[0]).join(', ')}, which can name a template folder or other git config for the new repo; init without them`;
  for (const named of targets.length ? targets : ['.']) {
    const abs = resolveFrom(named, call.dir);
    // Guard reason (#303 review, finding 2): the shell expands a variable or ~ (`"$CLAUDE_PROJECT_DIR/stray"` made a
    // repo in the main checkout), so a target this guard can't know is refused, as lib.mjs's rule does for `cd` (#274).
    if (abs === null) return `git init at ${named}, a folder this guard can't know (a variable, ~ or a wildcard); name the literal path of a folder inside ${where}`;
    // Guard reason (#291 story 37): a stray repo inside a checkout, another writer's scratch or the shared temp folder
    // changes what git and the guards see there, so a writer makes one only in its own scratch folder.
    if (!scratch || !within(pathKey(abs), scratch)) {
      return `git init outside ${where}; a writer makes a throwaway repo only there, never in a checkout or elsewhere in temp`;
    }
    // Guard reason (#303 review, finding 1): init inside a copied worktree reinitialises the shared repo its .git file
    // names, so a target inside a repo must be one whose common dir is in the scratch folder too.
    const shared = commonDir(abs);
    if (shared && !within(pathKey(shared), scratch)) {
      return `git init inside a repo whose .git is shared with a checkout (${shared}), outside ${where}; init a fresh folder there instead`;
    }
  }
  return null;
}

/**
 * A writer's verdict on git in its scratch folder: undefined when the call is not scratch git (no `init`, and not run
 * in a repo inside the scratch folder), so the writer's ordinary rules judge it; else null (it passes) or a refusal.
 */
function scratchVerdict(call, ctx, top) {
  // `top` is the repo's real top level, so a scratch repo whose core.worktree points at a checkout is judged as that
  // checkout; `dir`, the folder git runs in, catches a repo an earlier step makes or swaps. Outside every writer's
  // scratch folder the call is not scratch git, and git isn't asked whose folder it is.
  const dir = pathKey(call.dir);
  const inside = (key) => (top && within(top, key)) || within(dir, key);
  if (call.sub !== 'init' && !inside(scratchesKey())) return undefined;
  const own = ctx.scratch();
  const where = `your scratch folder (${own?.dir ?? 'none: you are not in a worktree of your own'})`;
  // Guard reason (owner, 2026-12-04): git that another shell, env or xargs runs is read only in part, so scratch git
  // runs as a plain call, as a script's git is refused (script-git.mjs).
  const wrapped = `git ${call.sub} in ${where} run by another shell, env or xargs; run it as a plain call of its own`;
  // Guard reason (#303 rounds 2 and 3): the guard judges the repo before the command runs, so an earlier step (a swap
  // for a worktree copy, core.worktree aimed at a checkout, an exported GIT_TEMPLATE_DIR, another git call) could
  // change what this call acts on; scratch git, init included, after any step but a plain `cd` is refused.
  const preceded = `git ${call.sub} in ${where} after another step in the same command, which could change the repo it acts on before it runs; run each scratch git as a call of its own (a plain cd before it is fine)`;
  if (call.sub === 'init') {
    if (call.wrapped) return wrapped;
    return initProblem(call, own?.key, where) ?? (call.preceded ? preceded : null);
  }
  if (!own || !inside(own.key)) return undefined;
  if (call.wrapped) return wrapped;
  if (call.preceded) return preceded;
  if (!top || !within(top, own.key)) return undefined;
  // Guard reason (#303 review, finding 1): a copy of a worktree in scratch has its top level there but its refs, index
  // and config in the main checkout's .git, so it is scratch only when its common dir is inside the scratch folder too;
  // otherwise the writer's ordinary rules judge it, and refuse it as outside its own worktree.
  const common = commonDir(call.dir);
  if (!common || !within(pathKey(common), own.key)) return undefined;
  // Guard reason (#291 story 36): a probe repo stays local, so nothing it does reaches another repo or the network.
  if (!SCRATCH_VERBS.has(call.sub)) return `git ${call.sub} in ${where}, where only local git runs (no remote, fetch, pull, clone or worktree)`;
  // Guard reason (#303 round 2, routed records; CONFIG_SWAPS): a hook or fsmonitor that -c or swapped-in config names
  // runs a program no guard reads, inside a commit or a switch alike, and GIT_CONFIG= writes another config file.
  const swapped = configSwaps(call.settings);
  if (swapped.length) return `git ${call.sub} with ${swapped.join(', ')} in ${where}, which can run a program of your choosing or write other git config, unseen by this guard; run it without them`;
  // Guard reason (#303 round 2, routed records): as outside scratch (#280), a rebase's --exec or todo list runs a
  // command no guard reads, and an abbreviation (`--exe`) may be one of them.
  if (call.sub === 'rebase') return runsCommandProblem(call) ?? offListProblem(call);
  // Guard reason (#303 round 2, routed records): `bisect run` runs the command it is given at each step, unread.
  if (call.sub === 'bisect' && operands(call.args)[0] === 'run') return `git bisect run in ${where}, which runs a command no guard reads; mark each step with bisect good or bad instead`;
  if (call.sub === 'config') return scratchConfigProblem(call, where);
  // Guard reason (#303): the commit-area check (#280) and the branch and commit-verb rules keep the writer's ticket
  // branch, which a scratch repo isn't, so they don't judge it.
  return null;
}

function writerProblem(call, ctx) {
  if (call.sub === 'push') return 'a push; commit on your ticket branch and report: the merger carries it';
  const top = topKey(call.dir);
  const scratch = scratchVerdict(call, ctx, top);
  if (scratch !== undefined) return scratch;
  const verbProblem = commitVerbProblem(call);
  if (verbProblem) return verbProblem;
  if (call.sub === 'fetch') return fetchProblem(call.args);
  if (!WRITER_VERBS.has(call.sub)) return `git ${call.sub} is not on a writer's list`;
  if (call.sub === 'branch' && writesBranch(call.args)) return 'git branch with a delete, move, copy, force or upstream flag (the lead removes branches)';
  const moves = call.sub === 'switch' || (call.sub === 'checkout' && !checkoutRestores(call.args, call.dir));
  const moveProblem = moves ? switchProblem(call, ctx) : null;
  if (moveProblem) return moveProblem;
  if (!top || top !== ctx.own || ctx.lead.has(top)) return `git ${call.sub} outside your own worktree (work and commit only in the worktree you were started in)`;
  const branch = branchAt(call.dir);
  if (branch === null || MAIN.has(branch)) return `git ${call.sub} on ${branch ?? 'a branch git cannot name'}; a writer commits only on its ticket branch, never main`;
  return records(call) ? areaProblem(call, ctx) : null;
}

// The writer verbs that commit the index: commit, and the --continue that ends a stopped merge, cherry-pick, revert or rebase.
const CONTINUES = new Set(['merge', 'cherry-pick', 'revert', 'rebase']);
export const records = (call) => call.sub === 'commit' || (CONTINUES.has(call.sub) && call.args.includes('--continue'));

const PUSH_FLAGS = new Set(['-u', '--set-upstream', '-q', '--quiet', '-v', '--verbose', '--progress', '--no-progress']);
// The verbs the merger runs on the integration branch.
const MERGER_VERBS = new Set(['merge', 'add', 'commit', 'push']);

function mergerProblem(call) {
  if (call.sub === 'fetch') return fetchProblem(call.args);
  if (!MERGER_VERBS.has(call.sub)) return `git ${call.sub} is not on the merger's list (merge, add, commit, push and reads)`;
  if (call.sub === 'merge' && call.args.length === 1 && ['--abort', '--continue'].includes(call.args[0])) return null;
  // Guard reason: a strategy (-s ours, -X theirs) settles conflicts by dropping one side's work; conflicts go back to the builder.
  if (call.sub === 'merge' && (hasFlag(call.args, 'X', '--strategy-option') || hasFlag(call.args, 's', '--strategy'))) {
    return 'git merge with a strategy option (-s, -X, --strategy, --strategy-option); a conflict git cannot settle goes back to the ticket\'s builder';
  }
  const branch = branchAt(call.dir);
  if (!branch || MAIN.has(branch)) return `git ${call.sub} on ${branch || 'a detached HEAD'}; the merger works only on the integration branch, never main`;
  if (call.sub !== 'push') return null;
  const flags = options(call.args);
  const words = operands(call.args);
  const plain = flags.every((f) => PUSH_FLAGS.has(f)) && words.length === 2 && words[0] === 'origin' && words[1] === branch;
  return plain ? null : `a push other than \`git push origin ${branch}\` (the branch checked out here); main and other branches are not the merger's to push`;
}

const readerProblem = (call) => `git ${call.sub} changes state; a read-only role runs only git reads`;
const PROBLEM = { writer: writerProblem, merger: mergerProblem, reader: readerProblem };

/** The role's verdict on one git call: the every-session rules first, then the role's list (reads always pass). */
function roleProblem(role, call, ctx) {
  const problem = everySession(call, ctx);
  if (problem || call.sub === null || onlyReads(call)) return problem;
  // Guard reason (#274): each role's checks judge the folder git runs in; in an unknown one they would judge a guess.
  if (call.dir === null) return `git ${call.sub} in ${UNRESOLVED}`;
  // Guard reason (PR #240 review): each role's checks judge the checkout and branch of the folder git runs in, so a
  // change aimed elsewhere by --git-dir, --work-tree or GIT_DIR (a writer's commit in the main checkout) is refused.
  const moved = relocation(call);
  if (moved) return `git ${call.sub} with ${moved}, ${RELOCATED}`;
  return PROBLEM[role](call, ctx);
}

// Guard reason (#279): the hook runs whenever this file is the process's entry, and on a Node without import.meta.main
// (undefined there); only an import, the tests' direct calls of the exported rules, skips it. load-guard.mjs imports it
// with process.argv[1] set to this file, which makes it the entry too (#300).
if (import.meta.main !== false || process.argv[1] === fileURLToPath(import.meta.url)) runPre(
  (input) => {
    const command = input.tool_input?.command;
    if (typeof command !== 'string') return undefined;
    // Guard reason (#300 review, item 1; owner, 2026-12-05, #312 item 1): while a merge leaves a guard module (one the
    // loader runs or one those import, way-out.mjs's GUARD_MODULES) in conflict in the call's checkout, a guard there may
    // load broken and refuse all but the loader's way out, so that way out (merge --abort, or checkout --ours of a
    // conflicted guard module) passes here for every role, or sim 0029's lock returns. A conflict only in another hook
    // module breaks no guard, so --abort stays the merger's there (discards(), #274's reason).
    const out = wayOut(input);
    if ((out === 'abort' || out === 'checkout') && guardsInConflict(input.cwd).length) return undefined;
    const name = process.argv[2];
    // The subagent the call runs in: the payload has agent_id only inside one, and agent_type names its type. A main
    // session started with `claude --agent <name>` has agent_type but no agent_id, and is no subagent.
    const subagent = name ?? (input.agent_id ? String(input.agent_type || 'a subagent') : undefined);
    // Guard reason (owner, 2026-12-04 and 2026-12-05): every subagent is GitHub read-only, built-in ones
    // (general-purpose, Explore, Plan) included, so the unnamed run refuses a gh write whenever the payload has agent_id;
    // a main session, `--agent` or not, writes like the lead. It also backs up the roster agents' named runs.
    if (ghReadOnly(subagent)) {
      const write = ghWrite(command, input.cwd, input.tool_name);
      if (write) return refusal(subagent, write, GH_WHY, subagent);
    }
    const role = name ? ROLE_OF[name] : undefined;
    // Guard reason (#282): only this hook learns the agent's name, so each roster agent's recursive deletes are kept to
    // its own places here (recursive-delete.mjs, DELETE_PLACES); a name missing there is refused them (fail closed).
    if (name && mayDelete(command, input.cwd)) {
      const del = agentDeleteReason(name, command, input.cwd);
      if (del) return del;
    }
    // A writer's script or inline code is read even when the command line doesn't name git (`bash commit-all.sh`).
    const scripted = role === 'writer' ? scriptProblem(command, input.cwd) : null;
    if (scripted) return refusal(name, scripted, WHY.writer);
    if (!/git/i.test(command)) return undefined;
    const ownDir = input.cwd ? topLevel(input.cwd) : null;
    // Guard reason (#279 fix pass, item 1): settings.json's unnamed run fires on a subagent's calls too, and Claude Code
    // names the subagent in the payload's agent_type, so the every-session rules take its role from there (the
    // merger's own merge --abort); the role's own list is still judged only by the agent file's named run.
    const payloadRole = !name && Object.hasOwn(ROLE_OF, input.agent_type ?? '') ? ROLE_OF[input.agent_type] : undefined;
    // The writer's scratch folder, derived from its worktree as recursive-delete.mjs derives it (#303), and only when a
    // call needs it: working it out asks git three times.
    let scratch;
    const ctx = {
      lead: protectedCheckouts(input),
      own: ownDir ? pathKey(ownDir) : null,
      ownDir,
      scratch: () => {
        if (scratch === undefined) {
          const dir = ownScratchFolder(input.cwd);
          scratch = dir ? { dir, key: pathKey(dir) } : null;
        }
        return scratch;
      },
      role: role ?? payloadRole,
      name,
      concurrent: concurrentWrite(command),
    };
    for (const call of gitCalls(command, input.cwd)) {
      if (name && !role) return refusal(name, `this agent has no git role in git-guard.mjs (ROLE_OF), so git is refused rather than run unchecked`);
      const problem = role ? roleProblem(role, call, ctx) : everySession(call, ctx);
      // The unnamed run's refusal offers only the routes the subagent in the payload may take (#299).
      if (problem) return refusal(name, problem, role && WHY[role], subagent);
    }
    return undefined;
  },
  // Guard reason: a crash must not let an unchecked command through: a subagent's every command (the gh check), a
  // writer's every command (its scripts are read above), a named agent's delete, and every other command naming git.
  { failClosed: true },
);

/**
 * The refusal text for the agent `name`, or for every session (the lead's run) when there is none; `agent` is the
 * roster agent the routes are offered to (the payload's, on the every-session run), none for the lead.
 */
function refusal(name, problem, why, agent = name) {
  // A refusal suggests only routes the same agent may take (#279 fix pass, item 3): a read-only role commits nothing,
  // and a roster agent's `gh ... --body-file` is itself refused (only the lead writes to GitHub).
  const routes = [ROLE_OF[agent] === 'reader' ? null : '`git commit -F <file>`', ghReadOnly(agent) ? null : '`gh ... --body-file`'].filter(Boolean);
  const asText = routes.length ? `If that was text and not a command, write it with the file tool (${routes.join(', ')}). ` : '';
  return `Refused by git-guard (${name ?? 'every session'}): ${problem}.${why ? ` Why: ${why}.` : ''} ${asText}If you need the command itself, report it; do not route around the guard.`;
}
