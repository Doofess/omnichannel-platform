// PreToolUse (Bash|PowerShell|Monitor): git by role. Usage: node git-guard.mjs [<agent name>]
// settings.json runs it with no name for every session: nobody force-pushes, writes global git config or discards
// work in the lead's checkout. Each roster agent's file runs it again with its own name, and that agent's role allows
// only the git verbs on its list (ROLE_OF, below).
//
// It reads git run directly, by a path, after a `cd` or `-C`, and git named inside another word of a non-git command
// (`bash -c "git push"`, `xargs git push`), so the obvious retry after a refusal is refused too. It catches honest
// mistakes, not an agent set on getting round it: an allowlist of verbs, not a full shell parser (agent-wiki SIM 0005,
// 0007). A git command's own words (a commit message) are not read for git calls.
import path from 'node:path';
import { analyze, git, realPathOf, runPre, toPosix, topLevel } from './lib.mjs';

const isGitWord = (w) => /^(?:.*[\\/])?git(?:\.exe)?$/i.test(w);
// A word holding a git call of its own: a script handed to bash -c, pwsh -c, cmd /c or eval.
const HOLDS_GIT = /(?:^|[\s;&|(`])(?:[^\s;&|(]*[\\/])?git(?:\.exe)?["']?\s+[\w-]/i;
const quote = (w) => `"${w.replaceAll('"', '\\"')}"`;
const MAX_DEPTH = 3; // nested wrappers (`bash -c "pwsh -c ..."`) read this deep

/** Every git call in `command`: { dir, sub, args }. */
function gitCalls(command, cwd, depth = 0) {
  const calls = [];
  for (const seg of analyze(command, cwd)) {
    if (seg.git) {
      calls.push(seg.git);
      continue;
    }
    if (depth >= MAX_DEPTH) continue;
    const k = seg.words.findIndex((w, i) => i > 0 && isGitWord(w));
    if (k > 0) calls.push(...gitCalls(seg.words.slice(k).map(quote).join(' '), seg.dir, depth + 1));
    for (const w of seg.words.slice(1)) if (HOLDS_GIT.test(w)) calls.push(...gitCalls(w, seg.dir, depth + 1));
  }
  return calls;
}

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

const realKey = (p) => {
  const r = toPosix(realPathOf(path.resolve(p)) ?? path.resolve(p));
  return process.platform === 'win32' ? r.toLowerCase() : r;
};
/** The real top level of the repo holding `dir`, as a comparable key, else null. */
const topKey = (dir) => {
  const t = dir ? topLevel(dir) : null;
  return t ? realKey(t) : null;
};
/** git's answer for `args` in `dir`, trimmed, or null when git fails. */
const ask = (dir, ...args) => {
  const r = git(args, { cwd: dir });
  return r.ok ? r.stdout.trim() : null;
};

/** Whether `git checkout <args>` only creates or switches branches (git keeps local changes then, or refuses). */
function checkoutSwitches(args, dir) {
  if (hasFlag(args, 'f', '--force', '--patch', '--ours', '--theirs', '--merge', '--overlay', '--pathspec-from-file')) return false;
  if (hasFlag(args, 'p') || hasFlag(args, 'm') || args.includes('--')) return false;
  if (args.some((a) => ['-b', '-B', '--orphan'].includes(a))) return true;
  const words = operands(args);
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
      return hasFlag(args, 'f', '--force') ? 'git rm --force' : null;
    default:
      return null;
  }
}

/**
 * The lead's checkout: the project folder the session started in (hooks keep CLAUDE_PROJECT_DIR there), and, in the
 * lead's own calls (no agent_id), the folder it works in.
 */
function leadKeys(input) {
  const dirs = [process.env.CLAUDE_PROJECT_DIR];
  if (!input.agent_id) dirs.push(input.cwd);
  return new Set(dirs.map(topKey).filter(Boolean));
}

function everySession(call, ctx) {
  const problem = forcePush(call) ?? globalConfig(call);
  if (problem) return problem;
  if (!DISCARD_VERBS.has(call.sub)) return null;
  const top = topKey(call.dir);
  if (!top) return null; // not in a repo: git has no work there to discard
  const found = discards(call);
  if (!found) return null;
  // Fail closed: without a known lead's checkout, any checkout may be it.
  if (ctx.lead.size === 0 || ctx.lead.has(top)) {
    return `${found} in the lead's checkout, which holds the lead's and the owner's uncommitted work`;
  }
  return null;
}
const DISCARD_VERBS = new Set(['checkout', 'restore', 'reset', 'clean', 'stash', 'switch', 'rm']);

// ---------- the roles ----------

/** Each roster agent's role. A name missing here is refused every git command (fail closed). */
const ROLE_OF = {
  clients: 'writer',
  server: 'writer',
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
const listsTags = (args) =>
  !options(args).some((a) => TAG_WRITES.includes(a.split('=')[0])) &&
  (operands(args).length === 0 || options(args).some((a) => a === '-l' || a === '--list' || /^-n\d*$/.test(a)));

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

/** The branch a switch or checkout moves to: a created branch's name, else its one operand. */
function switchTarget(sub, args) {
  const create = sub === 'switch' ? ['-c', '-C', '--create', '--force-create', '--orphan'] : ['-b', '-B', '--orphan'];
  const i = args.findIndex((a) => create.includes(a));
  if (i >= 0) return args[i + 1] ?? null;
  return operands(args)[0] ?? null;
}

// The verbs a writer runs on its own ticket branch, in its own worktree.
const WRITER_VERBS = new Set(['add', 'stage', 'commit', 'switch', 'checkout', 'branch', 'merge', 'restore', 'reset', 'rm', 'mv', 'cherry-pick', 'revert', 'rebase', 'apply', 'update-index']);

function writerProblem(call, ctx) {
  if (call.sub === 'push') return 'a push; commit on your ticket branch and report: the merger carries it';
  if (call.sub === 'fetch') return null; // writes only remote-tracking refs
  if (!WRITER_VERBS.has(call.sub)) return `git ${call.sub} is not on a writer's list`;
  if (call.sub === 'branch' && writesBranch(call.args)) return 'git branch with a delete, move, copy, force or upstream flag (the lead removes branches)';
  if ((call.sub === 'switch' || call.sub === 'checkout') && MAIN.has(switchTarget(call.sub, call.args))) return `moving to ${switchTarget(call.sub, call.args)}; a writer stays on its ticket branch, off main and master`;
  const top = topKey(call.dir);
  if (!top || top !== ctx.own || ctx.lead.has(top)) return `git ${call.sub} outside your own worktree (work and commit only in the worktree you were started in)`;
  const branch = branchAt(call.dir);
  if (branch === null || MAIN.has(branch)) return `git ${call.sub} on ${branch ?? 'a branch git cannot name'}; a writer commits only on its ticket branch, never main`;
  return null;
}

const PUSH_FLAGS = new Set(['-u', '--set-upstream', '-q', '--quiet', '-v', '--verbose', '--progress', '--no-progress']);
// The verbs the merger runs on the integration branch.
const MERGER_VERBS = new Set(['merge', 'add', 'commit', 'push']);

function mergerProblem(call) {
  if (call.sub === 'fetch') return null;
  if (!MERGER_VERBS.has(call.sub)) return `git ${call.sub} is not on the merger's list (merge, add, commit, push and reads)`;
  if (call.sub === 'merge' && call.args.length === 1 && ['--abort', '--continue'].includes(call.args[0])) return null;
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
  return PROBLEM[role](call, ctx);
}

runPre(
  (input) => {
    const command = input.tool_input?.command;
    if (typeof command !== 'string' || !/git/i.test(command)) return undefined;
    const name = process.argv[2];
    const role = name ? ROLE_OF[name] : undefined;
    const ctx = { lead: leadKeys(input), own: topKey(input.cwd) };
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
