// PreToolUse (Bash|PowerShell|Monitor): git by role. Usage: node git-guard.mjs [<agent name>]
// settings.json runs it with no name for every session: nobody force-pushes, writes global git config or discards
// work in the lead's checkout or the main checkout. Each roster agent's file runs it again with its own name, and that
// agent's role allows only the git verbs on its list (ROLE_OF, below); a writer's commit records only files in its area
// (agent-areas.mjs), whatever tool wrote them.
//
// It reads git run directly, by a path, after a `cd`, `pushd`/`popd` or `-C` (a `cd` inside `( ... )` lasts until its
// `)`; a `cd` to `~`, `-` or a variable leaves the folder unknown, and a git write there is refused), and git
// named inside another word of a non-git command (`bash -c "git push"`, `xargs git push`). It catches honest mistakes,
// not an agent set on getting round it: an allowlist of verbs, not a full shell parser (agent-wiki SIM 0005, 0007).
// `$(...)` and backticks are crafted spellings, outside that promise. A git command's own words (a commit message)
// are not read for git calls.
import fs from 'node:fs';
import path from 'node:path';
import { inArea, ownerOf } from './agent-areas.mjs';
import { CD_COMMANDS, POPS, analyze, git, mainCheckoutOf, parseCommand, shellScripts, pathKey, relocatingVars, runPre, topLevel, worktreeBranch } from './lib.mjs';

const isGitWord = (w) => /^(?:.*[\\/])?git(?:\.exe)?$/i.test(w);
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
function gitCalls(command, cwd, depth = 0, preceded = false) {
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
const FILTERS = new Set(['head', 'tail', 'grep', 'findstr', 'select-string', 'select-object', 'out-null', 'out-host', 'more', 'sort', 'wc', 'measure-object', 'cat']);
const commandName = (w) => (w ?? '').replaceAll('\\', '/').split('/').pop().toLowerCase().replace(/\.exe$/, '');

/**
 * Whether a step of `command` can write a file while a commit in it runs: a background step (`&`), a pipe into
 * anything but a filter, a filter's own redirect, or a redirect on a subshell's `)`.
 */
function concurrentWrite(command) {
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
    case 'merge':
    case 'rebase':
    case 'cherry-pick':
    case 'revert':
    case 'am':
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
    'git worktree remove --force, which deletes the worktree with its uncommitted work; run `git worktree remove <path>` ' +
    'without it (git then refuses a worktree with changes: commit them there or report it)'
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
  'a folder git-guard cannot resolve (a `cd` to `~`, `-`, a variable or nothing, or a `popd` with nothing pushed); ' +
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
function areaProblem(call, ctx) {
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

// The verbs that make commits, which a writer runs only as a plain call of its own.
const COMMITTING = new Set(['commit', 'merge', 'cherry-pick', 'revert', 'rebase']);
const PLAIN_CALL = 'run it as its own plain call (`git commit ...` in a Bash or PowerShell call of its own), so the files it records are checked';

// A script's text holding a commit, merge, cherry-pick, revert or rebase: a git command line (`git -C x commit`), or
// git's name and the verb as quoted words of one call (`execFileSync('git', ['commit', ...])`, `['git', 'merge']`).
const RUNS_COMMITTING = [
  /\bgit(?:\.exe)?['"]?\s+(?:-{1,2}[\w.-]+(?:[= ]\S+)?\s+)*(?:commit|merge|cherry-pick|revert|rebase)\b/i,
  /['"`]git(?:\.exe)?['"`]\s*,[^;\n]{0,200}?['"`](?:commit|merge|cherry-pick|revert|rebase)['"`]/i,
];
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh']);
const NODES = new Set(['node', 'tsx', 'ts-node']);
const PYTHONS = new Set(['python', 'python3', 'py']);
const SCRIPT_FILE = /\.(?:sh|bash|ps1|m?js|cjs|ts|py)$/i;
// The options of node and python that take the next word as their value.
const NODE_VALUED = /^(?:-r|--require|--import|--loader|--experimental-loader|-C|--conditions|--env-file|--input-type)$/;
const PYTHON_VALUED = /^-[WX]$/;

/** The first word of `args` that is not an option or an option's value, else undefined. */
const firstOperand = (args, valued) => {
  for (let k = 0; k < args.length; k += 1) {
    if (valued?.test(args[k])) k += 1;
    else if (!args[k].startsWith('-') || args[k] === '-') return args[k];
  }
  return undefined;
};

/**
 * What one segment hands an interpreter: { code } for inline code, { file } for a script file, { stdin: true } when
 * it reads its script from a pipe or `<`, else null. Wrapper shells' inline scripts (`bash -c`, `pwsh -Command`) are
 * read as commands of their own (shellScripts), so they are not listed here.
 */
function scriptOf(seg, pipedIn) {
  const { name, words } = seg;
  const args = words.slice(1);
  const fromStdin = pipedIn || seg.redirects.some((r) => r.op === '<');
  if (SCRIPT_FILE.test(words[0] ?? '') && !NODES.has(name)) return { file: words[0] };
  if (name === 'source' || name === '.') return args[0] ? { file: args[0] } : null;
  if (SHELLS.has(name)) {
    if (args.some((a) => /^-[a-zA-Z]*c[a-zA-Z]*$/.test(a))) return null;
    const f = firstOperand(args);
    return f && f !== '-' ? { file: f } : fromStdin ? { stdin: true } : null;
  }
  if (name === 'pwsh' || name === 'powershell') {
    const k = args.findIndex((a) => /^[-/](?:f|fi|fil|file)$/i.test(a));
    if (k >= 0) return { file: args[k + 1] ?? '' };
    const f = args.find((a) => !/^[-/]/.test(a));
    return name === 'pwsh' && f && SCRIPT_FILE.test(f) ? { file: f } : null;
  }
  if (NODES.has(name)) {
    // Guard reason: `node --test` runs test files, which commit in temp repos of their own (the hook suite does).
    if (args.some((a) => a === '--test' || a.startsWith('--test='))) return null;
    const k = args.findIndex((a) => /^(?:-e|--eval|-p|--print)(?:=|$)/.test(a));
    if (k >= 0) return { code: args[k].includes('=') ? args[k].slice(args[k].indexOf('=') + 1) : (args[k + 1] ?? '') };
    const f = firstOperand(args, NODE_VALUED);
    return f && f !== '-' ? { file: f } : fromStdin && !args.length ? { stdin: true } : null;
  }
  if (PYTHONS.has(name)) {
    const k = args.indexOf('-c');
    if (k >= 0) return { code: args[k + 1] ?? '' };
    if (args.includes('-m')) return null; // a module from the installed packages, not a script of the writer's
    const f = firstOperand(args, PYTHON_VALUED);
    return f && f !== '-' ? { file: f } : fromStdin ? { stdin: true } : null;
  }
  return null;
}

// Guard reason (owner, 2026-12-04): a commit inside a script file or inline code runs where the guard never sees it,
// so a writer's command that hands one a commit, merge, cherry-pick, revert or rebase is refused; an unreadable
// script is refused too, since what it runs can't be told.
function scriptProblem(command, cwd) {
  for (const script of shellScripts(command, cwd)) {
    const segs = analyze(script.command, script.cwd);
    for (let i = 0; i < segs.length; i += 1) {
      const found = scriptOf(segs[i], segs[i - 1]?.op === '|');
      if (!found) continue;
      if (found.stdin) return 'a script read from a pipe or `<`, which the guard cannot read to tell whether it commits; run the script file by its path';
      let text = found.code;
      if (found.file !== undefined) {
        try {
          // An unknown folder (a `cd ~` before it) leaves a relative path unresolved, and readFileSync('') throws.
          text = fs.readFileSync(segs[i].dir === null ? (path.isAbsolute(found.file) ? found.file : '') : path.resolve(segs[i].dir, found.file), 'utf8');
        } catch {
          return `the script ${found.file}, which could not be read, so whether it commits can't be told`;
        }
      }
      if (RUNS_COMMITTING.some((re) => re.test(text))) {
        return `${found.file ?? 'inline code'}, which runs a git commit, merge, cherry-pick, revert or rebase; ${PLAIN_CALL}`;
      }
    }
  }
  return null;
}

const PICKS = new Set(['cherry-pick', 'revert']);
// The forms that steer a stopped sequence; --continue is checked as a commit (records, below).
const SEQUENCER = new Set(['--continue', '--abort', '--quit', '--skip']);

// The verbs a writer runs on its own ticket branch, in its own worktree.
const WRITER_VERBS = new Set(['add', 'stage', 'commit', 'switch', 'checkout', 'branch', 'merge', 'restore', 'reset', 'rm', 'mv', 'cherry-pick', 'revert', 'rebase', 'apply', 'update-index']);

function writerProblem(call, ctx) {
  if (call.sub === 'push') return 'a push; commit on your ticket branch and report: the merger carries it';
  // Guard reason (owner, 2026-12-04): a commit run by another shell or xargs is judged from text the guard reads only
  // in part, so a writer commits, merges, picks, reverts and rebases as its own plain call.
  if (call.wrapped && COMMITTING.has(call.sub)) return `git ${call.sub} run by another shell or xargs; ${PLAIN_CALL}`;
  if (call.sub === 'fetch') return fetchProblem(call.args);
  if (!WRITER_VERBS.has(call.sub)) return `git ${call.sub} is not on a writer's list`;
  if (call.sub === 'branch' && writesBranch(call.args)) return 'git branch with a delete, move, copy, force or upstream flag (the lead removes branches)';
  // Guard reason (#280 review, finding 1): a strategy (-s ours, -X theirs) settles a merge by dropping one side's work,
  // and a clean merge makes its commit without a check; as for the merger, a conflict is settled by hand.
  if (call.sub === 'merge' && (hasFlag(call.args, 'X', '--strategy-option') || hasFlag(call.args, 's', '--strategy'))) {
    return 'git merge with a strategy option (-s, -X, --strategy, --strategy-option); settle a conflict by hand, then commit';
  }
  // Guard reason (#280 review, finding 2): a clean cherry-pick or revert commits another commit's files with no check,
  // so it runs with -n and the commit that follows is checked like any other.
  if (PICKS.has(call.sub) && !call.args.some((a) => SEQUENCER.has(a)) && !hasFlag(call.args, 'n', '--no-commit')) {
    return `git ${call.sub} without -n (--no-commit); run \`git ${call.sub} -n ...\`, then commit, so the files it brings are checked`;
  }
  // Guard reason (#280 review, finding 4): --exec runs a command, and a todo list (-i, which a sequence editor fills)
  // can run one or pick any commit, between steps the guard never sees, so their commits go unchecked.
  if (call.sub === 'rebase' && (hasFlag(call.args, 'x', '--exec') || hasFlag(call.args, 'i', '--interactive'))) {
    return 'git rebase with --exec (-x) or --interactive (-i), whose commands and picks commit unchecked; rebase without them';
  }
  const moves = call.sub === 'switch' || (call.sub === 'checkout' && !checkoutRestores(call.args, call.dir));
  const moveProblem = moves ? switchProblem(call, ctx) : null;
  if (moveProblem) return moveProblem;
  const top = topKey(call.dir);
  if (!top || top !== ctx.own || ctx.lead.has(top)) return `git ${call.sub} outside your own worktree (work and commit only in the worktree you were started in)`;
  const branch = branchAt(call.dir);
  if (branch === null || MAIN.has(branch)) return `git ${call.sub} on ${branch ?? 'a branch git cannot name'}; a writer commits only on its ticket branch, never main`;
  return records(call) ? areaProblem(call, ctx) : null;
}

// The writer verbs that commit the index: commit, and the --continue that ends a stopped merge, cherry-pick, revert or rebase.
const CONTINUES = new Set(['merge', 'cherry-pick', 'revert', 'rebase']);
const records = (call) => call.sub === 'commit' || (CONTINUES.has(call.sub) && call.args.includes('--continue'));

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

runPre(
  (input) => {
    const command = input.tool_input?.command;
    if (typeof command !== 'string') return undefined;
    const name = process.argv[2];
    const role = name ? ROLE_OF[name] : undefined;
    // A writer's script or inline code is read even when the command line doesn't name git (`bash commit-all.sh`).
    const scripted = role === 'writer' ? scriptProblem(command, input.cwd) : null;
    if (scripted) return refusal(name, scripted, WHY.writer);
    if (!/git/i.test(command)) return undefined;
    const ownDir = input.cwd ? topLevel(input.cwd) : null;
    const ctx = { lead: protectedCheckouts(input), own: ownDir ? pathKey(ownDir) : null, ownDir, role, name, concurrent: concurrentWrite(command) };
    for (const call of gitCalls(command, input.cwd)) {
      if (name && !role) return refusal(name, `this agent has no git role in git-guard.mjs (ROLE_OF), so git is refused rather than run unchecked`);
      const problem = role ? roleProblem(role, call, ctx) : everySession(call, ctx);
      if (problem) return refusal(name ?? 'every session', problem, role && WHY[role]);
    }
    return undefined;
  },
  // Guard reason: a crash must not let an unchecked git command through; only commands naming git get this far.
  { failClosed: true },
);

function refusal(who, problem, why) {
  return (
    `Refused by git-guard (${who}): ${problem}.${why ? ` Why: ${why}.` : ''} ` +
    'If that was text and not a command, write it with the file tool (`git commit -F <file>`, `gh ... --body-file`). ' +
    'If you need the command itself, report it; do not route around the guard.'
  );
}
