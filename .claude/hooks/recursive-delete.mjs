// Recursive deletes of dangerous targets (#282). guard-bash.mjs runs the every-session rules for every shell command;
// git-guard.mjs, which each roster agent's frontmatter runs with the agent's name, adds that agent's own-places rule.
// Known limits, outside the guards' promise (CLAUDE.md, The guards' promise; agent-wiki SIM 0005), not read or not
// judged:
// - a script fed to a shell by a heredoc or a pipe, a script file, and wrappers nested more than 3 deep;
// - a folder holding a repo that git lists as no worktree of this one (`rm -rf holder`, holder/clone/.git): only a
//   repo's own root is refused;
// - package runners that run a delete (`pnpm exec rm`, `npx shx rm`, `del-cli`), rimraf aside;
// - `sh -c` run by find or xargs (`find . -exec sh -c 'rm -rf "$1"' _ {} \;`), and `$(...)` command substitution;
// - Bash's `rm -rf dist *>&1`, read as PowerShell's redirect, so its `*` is not judged;
// - `wsl rm`, and `robocopy /MIR` from an empty folder;
// - Perl, Ruby and Deno deletes, the Windows Script Host's FileSystemObject (DeleteFolder) and Visual Basic's
//   FileSystem.DeleteDirectory.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  absPath,
  analyze,
  commandName,
  commandsIn,
  expandBraces,
  git,
  mainCheckoutOf,
  normalizePath,
  otherProviderPath,
  pathKey,
  shellPath,
  shellScripts,
  topLevel,
} from './lib.mjs';

// The names that delete in Bash, PowerShell (every alias of Remove-Item) and cmd.
const DELETERS = new Set(['rm', 'remove-item', 'ri', 'del', 'erase', 'rd', 'rmdir']);
const CMD_DELETERS = new Set(['rd', 'rmdir', 'del', 'erase']); // cmd's builtins, whose options are `/s`, `/S/Q`, `//s`
const COMPUTERS = new Set(['xargs', 'parallel']); // commands that run a delete on paths they read from stdin
const RM_RECURSIVE = /^-[rRfivdI]*[rR][rRfivdI]*$/; // GNU rm's short options holding -r or -R: -rf, -fR, -r
const PS_RECURSE = /^-r(?:e(?:c(?:u(?:r(?:s(?:e)?)?)?)?)?)?(?::.*)?$/i; // -Recurse and every prefix of it, -Recurse:$x
const CMD_SWITCHES = /^(?:\/{1,2}[a-z])+$/i; // `/s`, `/S/Q`, and Git Bash's `//s`, which reaches cmd as `/s`
const PS_PATH = /^-(?:path|pspath|literalpath|lp)$/i;
const PS_PATH_GLUED = /^-(?:path|pspath|literalpath|lp):(.*)$/i;
// Remove-Item's parameters that take a value, which is no target. Guard reason (#282 review 2): PowerShell's common
// parameters (`-ErrorAction SilentlyContinue`, `-ea 0`, `-ErrorVariable ev`) are among them; a long name may be shortened.
const PS_VALUED =
  /^-(?:filter|include|exclude|credential|stream|ea|ev|wa|wv|infa|iv|ov|ob|pv|proga|errora\w*|errorv\w*|warninga\w*|warningv\w*|informationa\w*|informationv\w*|outv\w*|outb\w*|pipelinev\w*|progressa\w*)$/i;

// Guard reason (#282 review): these run the command after them, so `env X=1 rm -rf <dir>` is judged as `rm -rf <dir>`.
// Each maps to its options that take a value; `timeout` also takes its duration.
const PREFIXES = {
  env: /^(?:-[uCS]|--unset|--chdir|--split-string)$/,
  command: null,
  time: /^(?:-[fo]|--format|--output)$/,
  nohup: null,
  timeout: /^(?:-[sk]|--signal|--kill-after)$/,
  sudo: /^-[ughpCDrtUT]$/,
  busybox: null,
  exec: /^-a$/,
  '.': null, // PowerShell's dot-source operator runs the command in the current scope
};


/** The command a prefix runs, as `{ name, args }`, with cmd's glued switches (`rd/s/q`) split off; null if none. */
function unwrap(cmd) {
  let raw = cmd.name;
  let args = cmd.args;
  // `time -p rm`: the parser drops the `time` keyword and leaves its options where the command name was.
  while (raw.startsWith('-') && args.length) [raw, ...args] = args;
  for (let n = 0; n < 8 && Object.hasOwn(PREFIXES, commandName(raw)); n += 1) {
    const prefix = commandName(raw);
    let k = 0;
    while (k < args.length && (args[k].startsWith('-') || (prefix === 'env' && /^[A-Za-z_]\w*=/.test(args[k])))) {
      if (PREFIXES[prefix]?.test(args[k])) k += 1;
      k += 1;
    }
    if (prefix === 'timeout') k += 1; // the duration
    if (k >= args.length) return null;
    raw = args[k];
    args = args.slice(k + 1);
  }
  const glued = /^(rd|rmdir|del|erase)((?:\/[a-z])+)$/i.exec(raw);
  if (glued) return { name: glued[1].toLowerCase(), args: [glued[2], ...args] };
  return { name: commandName(raw), args };
}

function isRecursive(name, args) {
  if (CMD_DELETERS.has(name) && args.some((a) => CMD_SWITCHES.test(a) && /s/i.test(a))) return true;
  return args.some((a) => a === '--recursive' || RM_RECURSIVE.test(a) || PS_RECURSE.test(a));
}

// A one-word PowerShell group that reads as a path or a list of them: `('C:\x')`, `@('a','b')`.
const LITERAL_GROUP = /^@?\(([^()]*[\\/:.,][^()]*)\)$/;

/**
 * The paths a delete names: its operands, `-Path`/`-LiteralPath` values, each item of a PowerShell `a,b` list or
 * `@(...)` array, each brace expansion, and Git Bash's `a\ b` read both as one path and as two. A PowerShell
 * expression (`(Join-Path a b)`) is a null target: this guard can't resolve it.
 */
function targetsOf(name, args) {
  // Guard reason (#282 review 3): PowerShell's `dist, build` and `@("dist", "build")` reach the parser as `dist,` and
  // `build`, so a word ending in a comma continues into the next; read apart, they gave an empty target.
  const words = [];
  for (const a of args) {
    if (words.length && words.at(-1).endsWith(',') && !a.startsWith('-')) words[words.length - 1] += a;
    else words.push(a);
  }
  const items = [];
  for (let i = 0; i < words.length; i += 1) {
    const a = words[i];
    if (/^@?\(/.test(a)) {
      let j = i;
      while (!/\)$/.test(words[j]) && j + 1 < words.length) j += 1;
      const m = j === i ? LITERAL_GROUP.exec(a) : null;
      items.push(m ? { list: m[1] } : { expr: true });
      i = j;
    } else items.push(a);
  }
  const out = [];
  // A comma list's empty piece (`dist,` at the end) is no target; a lone empty word (`rm -rf ""`) still is.
  const pieces = (x) => (x.includes(',') ? x.split(',').filter(Boolean) : [x]);
  const add = (t) => out.push(...(t === null ? [null] : expandBraces(t).flatMap(pieces)));
  for (let i = 0; i < items.length; i += 1) {
    const a = items[i];
    let m;
    if (typeof a !== 'string') add(a.expr ? null : a.list);
    else if (a === '--') {
      items.slice(i + 1).forEach((x) => add(typeof x === 'string' ? x : x.expr ? null : x.list));
      break;
    } else if (PS_PATH.test(a)) {
      const next = items[(i += 1)] ?? '';
      add(typeof next === 'string' ? next : next.expr ? null : next.list);
    } else if ((m = PS_PATH_GLUED.exec(a))) add(m[1]);
    else if (PS_VALUED.test(a)) i += 1;
    else if (/^-./.test(a) || (CMD_DELETERS.has(name) && CMD_SWITCHES.test(a))) continue;
    else {
      // Git Bash's `C:/Users/Home\ Office`: in a `/` path a trailing `\` escapes the space, so the parser's pieces are one
      // path, judged whole (as lib.mjs's cdTarget joins them); elsewhere `\` is a separator, so the pieces are judged too.
      let joined = a;
      let j = i + 1;
      for (; /\\$/.test(joined) && typeof items[j] === 'string' && !items[j].startsWith('-'); j += 1) joined = `${joined.slice(0, -1)} ${items[j]}`;
      if (joined !== a && /\/.*\\$/.test(a)) {
        add(joined);
        i = j - 1;
      } else {
        add(a);
        if (joined !== a) add(joined);
      }
    }
  }
  return out;
}

const VARIABLE = /[$`]|%[^%\s]+%/; // Bash and PowerShell `$X`, `${X}`, `$env:X`, `$(...)`, backticks; cmd's `%X%`
const HOME = /^~(?=$|[\\/])/;

/** Why this guard can't judge `target` run from `dir` (null: an unknown folder), or null when it can. */
function unknownTarget(target, dir) {
  // Guard reason: a PowerShell expression's value is known only when it runs.
  if (target === null) return "a PowerShell expression (`(Join-Path ...)`, `(Resolve-Path ...)`), whose path this guard can't resolve";
  if (!target.trim()) return 'an empty target';
  // Guard reason (#282 review 2): a provider path other than FileSystem:: (`Registry::...`) names no folder this guard can place.
  if (otherProviderPath(target)) return `${target}, a PowerShell provider path this guard can't resolve`;
  // Guard reason: an unset variable expands to nothing, so `rm -rf "$SCRATCH/"*` deletes from the folder above it; a
  // variable-built target can't be judged before it runs, and the owner has lost a backup to one.
  if (VARIABLE.test(target)) return `${target}, a path built from a variable`;
  // Guard reason: `~user` is another account's home, which this guard can't resolve.
  if (target.startsWith('~') && !HOME.test(target)) return `${target}, another account's home, which this guard can't resolve`;
  // Guard reason (#282 review): after `cd ~`, `cd -` or `cd $X` the folder is unknown, and judging a relative target in
  // the hook's own folder instead let `cd $SCRATCH && rm -rf *` with SCRATCH unset reach the home folder.
  if (dir === null && !HOME.test(target) && !path.isAbsolute(normalizePath(shellPath(target)))) {
    return `${target}, relative to a folder this guard can't know (after a cd to ~, -, a variable or a glob, or a \`cd\` whose folder has a space and no quotes); name the absolute path`;
  }
  return null;
}

/** Does the glob segment `seg` match the file name `name`? (`*`, `?` and `[...]`, case-insensitive as on Windows) */
function globMatches(seg, name) {
  const re = seg.replace(/[.+^${}()|\\]/g, '\\$&').replaceAll('*', '.*').replaceAll('?', '.').replace(/\[!/g, '[^');
  try {
    return new RegExp(`^${re}$`, 'i').test(name);
  } catch {
    return true; // an unreadable glob may match anything
  }
}

const WILD = /[*?[]/;

/**
 * A target as an absolute path, read as a Windows shell reads it (shellPath: no FileSystem:: prefix, no trailing dots or
 * spaces), `~` as the home folder and Git Bash's `/tmp` as the OS temp folder; globs kept.
 */
function resolveTarget(target, dir) {
  let t = shellPath(target).replace(HOME, () => os.homedir());
  if (process.platform === 'win32') t = t.replace(/^\/tmp(?=$|\/)/, () => os.tmpdir());
  return absPath(t, dir);
}

/** The folder before a glob's first wildcard part (what all its matches are inside), or the path itself. */
function globBase(abs) {
  const parts = abs.replaceAll('\\', '/').split('/');
  const w = parts.findIndex((p) => WILD.test(p));
  return w < 0 ? abs : `${parts.slice(0, w).join('/')}/`;
}

const MAX_MATCHES = 2000; // past this a glob is refused rather than judged slowly

/** The existing paths a glob matches (dot-names included, as PowerShell's `*` does), or null past MAX_MATCHES. */
function globOnDisk(abs) {
  const parts = abs.replaceAll('\\', '/').split('/');
  const w = parts.findIndex((p) => WILD.test(p));
  let found = [`${parts.slice(0, w).join('/')}/`];
  for (const part of parts.slice(w)) {
    const next = [];
    for (const d of found) {
      if (!WILD.test(part)) {
        if (fs.existsSync(path.join(d, part))) next.push(path.join(d, part));
        continue;
      }
      let names = [];
      try {
        names = fs.readdirSync(d);
      } catch {
        continue; // not a folder, or unreadable: the pattern check below still judges it
      }
      for (const n of names) if (globMatches(part, n)) next.push(path.join(d, n));
      if (next.length > MAX_MATCHES) return null;
    }
    found = next;
  }
  return found;
}

/** Does each wildcard or literal part of the glob key `pattern` match the same part of `parts`, for `n` parts? */
const partsMatch = (pattern, parts, n) => pattern.slice(0, n).every((p, i) => (WILD.test(p) ? globMatches(p, parts[i]) : p === parts[i]));

export const within = (key, outer) => key === outer || key.startsWith(outer.endsWith('/') ? outer : `${outer}/`);

let gitRuns;
const gitWorks = () => (gitRuns ??= !git(['--version']).error);

/** The places no session deletes, each `{ key, what, inside }`: `inside` also refuses what is in it; null without git. */
function protectedPlaces(cwd) {
  if (!gitWorks()) return null;
  const places = [{ key: pathKey(path.join(os.homedir(), '.claude')), what: '~/.claude, which holds the Claude Code setup', inside: true }];
  const mains = new Set([cwd, process.env.CLAUDE_PROJECT_DIR].filter(Boolean).map(mainCheckoutOf).filter(Boolean));
  for (const main of mains) {
    places.push({ key: pathKey(main), what: `the main checkout (${main}), which holds the owner's work` });
    const list = git(['worktree', 'list', '--porcelain'], { cwd: main });
    for (const line of list.ok ? list.stdout.split('\n') : []) {
      const wt = /^worktree (.+)$/.exec(line.trim())?.[1];
      if (wt) places.push({ key: pathKey(wt), what: `a checkout (${wt}) with its uncommitted work` });
    }
  }
  return places;
}

/** Why deleting `target`, the folder `abs`, is refused for every session, or null. */
function protectedTarget(target, abs, places) {
  const key = pathKey(abs);
  // Guard reason: a `.git` folder holds a checkout's history and every worktree's link to it (`apps/*/.git` too).
  if (/(?:^|[\\/])\.git(?:[\\/]|$)/i.test(`${key}/${target}`)) return `${target}, inside a .git folder, which holds the repo's history`;
  // Guard reason: deleting a folder deletes what is under it, so a protected place's parents are refused with it.
  for (const p of places) if (within(p.key, key) || (p.inside && within(key, p.key))) return `${abs}, which is or holds ${p.what}`;
  // Guard reason: a checkout's root holds its uncommitted work, in any repo on the PC (its `.git` marks it).
  if (fs.existsSync(path.join(abs, '.git'))) return `${abs}, a checkout's root, with its uncommitted work`;
  return null;
}

/**
 * Why deleting the glob `target` (absolute `abs`) is refused for every session, or null. Guard reason (#282 review):
 * `rm -rf C:/dev/omni*` names no protected path literally, so the glob is judged by each path it matches on disk, and
 * by whether its parts can match a protected place or one of its parents even where the disk can't be listed.
 */
function protectedGlob(target, abs, places) {
  const pattern = pathKey(abs).split('/');
  // Guard reason: `apps/*/.git` names .git folders, whether or not any exist yet.
  if (pattern.includes('.git')) return `${target}, which names .git folders, which hold a repo's history`;
  for (const p of places) {
    const parts = p.key.split('/');
    if (pattern.length <= parts.length ? partsMatch(pattern, parts, pattern.length) : p.inside && partsMatch(pattern, parts, parts.length)) {
      return `${target}, a pattern that can match ${p.what}`;
    }
  }
  const matches = globOnDisk(abs);
  if (matches === null) return `${target}, a pattern matching more than ${MAX_MATCHES} paths, too many to judge`;
  for (const m of matches) {
    const problem = protectedTarget(m, m, places);
    if (problem) return `${target}, which matches ${problem}`;
  }
  return null;
}

/** The every-session judgement of one target: a literal path, or a glob. */
function judgeEverySession(target, dir, places) {
  const abs = resolveTarget(target, dir);
  return WILD.test(target) ? protectedGlob(target, abs, places) : protectedTarget(target, abs, places);
}

/**
 * The folders a `find` that deletes starts from, or null when it deletes nothing. Guard reason (#282 review): `-delete`
 * and `-exec`/`-execdir` with a delete command reach everything under each start folder, so each is judged as a
 * recursive delete of that folder; with none named, find starts in `.`.
 */
function findDeleteStarts(args) {
  let i = 0;
  while (i < args.length && /^-(?:[HLP]|O\d|D)$/.test(args[i])) i += args[i] === '-D' ? 2 : 1;
  const starts = [];
  while (i < args.length && !/^(?:-|\\?\(|!)/.test(args[i])) starts.push(args[(i += 1) - 1]);
  const rest = args.slice(i);
  const deletes = rest.includes('-delete') || rest.some((a, k) => /^-(?:exec|execdir|ok|okdir)$/.test(a) && DELETERS.has(commandName(rest[k + 1] ?? '')));
  return deletes ? (starts.length ? starts.flatMap(expandBraces) : ['.']) : null;
}

const FIND_NAME_TEST = /^-i?name$/;
const FIND_PATH_TEST = /^-i?(?:path|wholename|regex)$/;
/**
 * What a find that deletes keeps to: `named` when every match passes a -name or -path test (no `-o` or `!` around
 * one), and `canMatchGit` when such a test can match a `.git`. Used for a find from a worktree root (find.root below).
 */
function findTests(args) {
  const values = [];
  let canMatchGit = false;
  args.forEach((a, k) => {
    const v = args[k + 1] ?? '';
    if (FIND_NAME_TEST.test(a)) canMatchGit ||= globMatches(v, '.git');
    else if (FIND_PATH_TEST.test(a)) canMatchGit ||= /regex/.test(a) ? safeRegexMatches(v, './.git') : globMatches(v, './.git');
    else return;
    values.push(v);
  });
  const named = values.length > 0 && !args.some((a) => /^(?:-o|-or|!|-not)$/.test(a));
  return { named, canMatchGit };
}

/** Does find's -regex `re` match the whole of `p`? An unreadable one may match anything. */
function safeRegexMatches(re, p) {
  try {
    return new RegExp(`^(?:${re})$`).test(p);
  } catch {
    return true;
  }
}

/**
 * Why a find that deletes is refused for starting at the checkout root `abs`, or null when it is no checkout root.
 * Guard reasons (#282 review 2 and 3, lead's decision): a root whose .git is a folder (the main checkout) is refused,
 * since find walks into it; from a worktree root (its .git a file) a find passes only when a -name or -path test keeps
 * what it deletes and no such test can match the .git file.
 */
function findRootProblem(del, abs) {
  let git;
  try {
    git = fs.statSync(path.join(abs, '.git'));
  } catch {
    return null; // no checkout root
  }
  if (git.isDirectory()) return `${abs} by find: find from a checkout root also walks its .git, so start it from a subfolder`;
  if (!del.tests.named) return `${abs} by find, which names no -name or -path test, so from a checkout root it deletes the whole checkout, its .git file too`;
  if (del.tests.canMatchGit) return `${abs} by find, with a test that can match .git, the checkout's link to its repo`;
  return null;
}

const NODES = new Set(['node', 'nodejs', 'bun']);
const PYTHONS = new Set(['python', 'python3', 'py', 'pythonw']);
const PACKAGE_RUNNERS = new Set(['npx', 'pnpx', 'bunx', 'pnpm', 'npm', 'yarn']);
const DOTNET_DELETE = /^\[(?:system\.)?io\.directory\]::delete\(/i;

/**
 * What an interpreter's inline recursive delete is, or null. Guard reason (owner's ruling, 2026-12-04): code handed to
 * an interpreter can delete any folder this guard can't see, so node -e/--eval with a recursive rm, python -c with
 * shutil.rmtree, rimraf and .NET's recursive Directory.Delete are refused for every session. Known limit: the same code
 * in a script file (`node clean.mjs`) is not read.
 */
function inlineDelete(found, cmd) {
  const line = [found.name, ...found.args].join(' ');
  // `[IO.Directory]::Delete('C:\x', $true)`: the second argument is the recursive overload.
  if (DOTNET_DELETE.test(found.name) && line.includes(',')) return '.NET\'s [IO.Directory]::Delete(<path>, $true)';
  // Guard reason (#282 review 2): `(Get-Item X).Delete($true)`, `[IO.DirectoryInfo]::new(X).Delete($true)` and
  // `$d.Delete($true)` call DirectoryInfo's recursive Delete on a folder object.
  if (/\.delete\(/i.test(found.name) && /\.delete\(\s*\$true\s*\)/i.test(line)) return 'PowerShell\'s .Delete($true) on a folder object';
  const js = NODES.has(cmd.name) ? inlineCode(cmd) : '';
  if (/\b(?:rm|rmdir)(?:Sync)?\s*\(/.test(js) && /recursive/.test(js)) return `${cmd.name} -e with a recursive fs.rm`;
  if (PYTHONS.has(cmd.name) && /\brmtree\b/.test(inlineCode(cmd))) return `${cmd.name} -c with shutil.rmtree`;
  if (cmd.name === 'rimraf' || runnerProgram(cmd) === 'rimraf') return 'rimraf';
  return null;
}

const RUNNER_SUBCOMMANDS = new Set(['exec', 'dlx', 'x']); // pnpm, npm and yarn's verbs that run a package's program
/**
 * The program a package runner runs (`npx -y rimraf@5 x`, `pnpm exec rimraf x`, `npx pnpm@<v> dlx rimraf x`: rimraf),
 * else its verb or null. Guard reason (#282 review 3): `pnpm why rimraf` and `npm view rimraf` only name the package.
 */
function runnerProgram(cmd) {
  let name = cmd.name;
  let args = cmd.args;
  for (let n = 0; n < 4 && PACKAGE_RUNNERS.has(name); n += 1) {
    let k = 0;
    const skipOptions = () => {
      while (k < args.length && args[k].startsWith('-')) k += /^(?:-p|--package)$/.test(args[k]) ? 2 : 1; // npx -p <pkg>
    };
    skipOptions();
    if (!['npx', 'pnpx', 'bunx'].includes(name) && RUNNER_SUBCOMMANDS.has(args[k])) {
      k += 1;
      skipOptions();
    }
    if (k >= args.length) return null;
    name = args[k].toLowerCase().replace(/(?<=.)@.*$/, ''); // `rimraf@5`, `pnpm@12.4.1`; a scope's leading @ stays
    args = args.slice(k + 1);
  }
  return name;
}

/**
 * The code a node or python command runs inline, or ''. Guard reason (#282 review 2): the flags combine (`node -pe`,
 * `python -Ic`), and node takes `--eval=<code>` glued.
 */
function inlineCode(cmd) {
  const node = NODES.has(cmd.name);
  const flag = node ? /^(?:-[a-z]*[ep]|--eval|--print)$/i : PYTHONS.has(cmd.name) ? /^-[bBdEhiIOqsSuvx]*c$/ : null;
  if (!flag) return '';
  for (let k = 0; k < cmd.args.length; k += 1) {
    const glued = node ? /^--(?:eval|print)=([\s\S]*)$/.exec(cmd.args[k]) : null;
    if (glued) return glued[1];
    if (flag.test(cmd.args[k])) return cmd.args[k + 1] ?? '';
  }
  return '';
}

// Calls that hand a command to a shell or to a program: child_process's, and os.system, os.popen and subprocess's.
const SHELL_OUT = /\b(?:exec|execSync|execFile|execFileSync|spawn|spawnSync|system|popen|run|call|check_call|check_output|Popen|getoutput|getstatusoutput)\s*\(/g;
const STRING_LITERAL = /(['"`])((?:\\.|(?!\1)[^\\])*)\1/g;

/**
 * The commands inline code shells out to, as command lines. Guard reason (#282 review 2): `execSync('rm -rf <dir>')`
 * and `os.system('rm -rf <dir>')` delete as the shell line would, so that line is judged like any other. A first
 * string with a space is the line itself; otherwise the strings are its words (`spawnSync('rm', ['-rf', dir])`).
 */
function shellOuts(code) {
  const lines = [];
  for (const m of code.matchAll(SHELL_OUT)) {
    let end = m.index + m[0].length; // past the call's closing bracket
    for (let depth = 1; end < code.length && depth; end += 1) depth += code[end] === '(' ? 1 : code[end] === ')' ? -1 : 0;
    const strings = [...code.slice(m.index + m[0].length, end).matchAll(STRING_LITERAL)].map((s) => s[2]);
    if (!strings.length) continue;
    lines.push(/\s/.test(strings[0]) ? strings[0] : strings.map((s) => (/\s/.test(s) ? `"${s}"` : s)).join(' '));
  }
  return lines;
}

const SHIELD = '\u0001';
/**
 * commandsIn(), except that a word opening with `(` stays an argument (PowerShell's `Remove-Item (Join-Path a b)`);
 * only after `in` (cmd's `for ... in (...)`) does it hold commands of its own.
 */
function commandsOf(words) {
  const shielded = words.map((w, i) => (i > 0 && /^@?\(/.test(w) && String(words[i - 1]).toLowerCase() !== 'in' ? SHIELD + w : w));
  return commandsIn(shielded).map((c) => ({ name: c.name, args: c.args.map((a) => (a.startsWith(SHIELD) ? a.slice(1) : a)) }));
}

/**
 * Every recursive delete in `command`, wrapped shells, prefixes and inline code's shell-outs included, as
 * `{ targets, dir, find }`, `{ computed }` or `{ interpreter }`.
 */
function recursiveDeletes(command, cwd, depth = 0) {
  const out = [];
  for (const script of shellScripts(command, cwd)) {
    for (const seg of analyze(script.command, script.cwd)) {
      if (seg.group) continue;
      for (const found of commandsOf(seg.words)) {
        const cmd = unwrap(found);
        if (!cmd) continue;
        const inline = inlineDelete(found, cmd);
        if (inline) {
          out.push({ interpreter: inline });
          continue;
        }
        if (depth < 2) for (const line of shellOuts(inlineCode(cmd))) out.push(...recursiveDeletes(line, seg.dir, depth + 1));
        if (DELETERS.has(cmd.name)) {
          // Guard reason (#282 review 3): in Bash `rm -rf dist *>/dev/null` deletes `*` too; the parser read `*>` as
          // PowerShell's redirect, so `*` is judged again unless the redirect is PowerShell's own (`*> $null`, `*>&1`).
          const star = seg.redirects.some((r) => r.op.startsWith('*') && !/^(?:\$null|\d)$/i.test(r.target));
          const args = star ? [...cmd.args, '*'] : cmd.args;
          if (isRecursive(cmd.name, args)) out.push({ targets: targetsOf(cmd.name, args), dir: seg.dir });
          continue;
        }
        if (cmd.name === 'find') {
          const starts = findDeleteStarts(cmd.args);
          if (starts) out.push({ targets: starts, dir: seg.dir, find: true, tests: findTests(cmd.args) });
          continue;
        }
        // `xargs rm -rf`, `parallel rm -rf`: the delete's own words are this command's arguments.
        if (!COMPUTERS.has(cmd.name)) continue;
        const k = cmd.args.findIndex((a) => DELETERS.has(commandName(a)));
        if (k >= 0 && isRecursive(commandName(cmd.args[k]), cmd.args.slice(k + 1))) out.push({ computed: true, dir: seg.dir });
      }
    }
  }
  return out;
}

// Quotes are dropped first, so `r''m` and `"rm"` read as rm.
const DELETE_WORD = /(?:^|[^\w-])(?:rm|rd|rmdir|del|erase|ri|remove-item|find|rimraf)(?:\.exe|\/[a-z])?(?![\w-])|rmtree|rm(?:dir)?sync|\brm\s*\(|directory\]::delete|\.delete\(\s*\$true/i;
/** Whether `command` (or a script it wraps) names a delete: the hooks judge only those, so a crash can't stop the rest. */
export const mayDelete = (command, cwd) => shellScripts(command, cwd).some((s) => DELETE_WORD.test(s.command.replace(/["']/g, '')));

const AFTER = 'If you need this delete itself, report it; do not route around the guard.';
const WRITER_PLACES = 'a folder inside your own worktree or your scratch folder';
const TEMP_PLACES = 'a folder inside the OS temp folder, outside its claude and omni-scratch folders';
// The every-session rules run for the lead and every role alike, so their refusal names no role's places (#279 fix pass).
const ANY_PLACE = 'the folder to delete';
const refusal = (problem, places = ANY_PLACE) =>
  `Refused by the recursive-delete guard: a recursive delete of ${problem}. Name the literal path of ${places}. ${AFTER}`;
const interpreterRefusal = (what) =>
  `Refused by the recursive-delete guard: ${what} deletes recursively inside interpreter code, which this guard can't judge. ` +
  `Use a plain recursive delete of a literal path instead (\`rm -rf <path>\`, \`Remove-Item -Recurse <path>\`), which it can. ${AFTER}`;

/** The checkout root a find that deletes starts at (`t` resolved), or null when `t` is a glob or no checkout root. */
function findRoot(del, t) {
  if (!del.find || WILD.test(t)) return null;
  const abs = resolveTarget(t, del.dir);
  return fs.existsSync(path.join(abs, '.git')) ? abs : null;
}

/**
 * The every-session judgement of a find that deletes from `t`. From a worktree root that findRootProblem passes, the
 * find deletes only named matches inside it, never the root itself, so only a protected place the root holds or is
 * inside of refuses it.
 */
function judgeFind(del, t, places) {
  const root = findRoot(del, t);
  if (!root) return judgeEverySession(t, del.dir, places);
  const problem = findRootProblem(del, root);
  if (problem) return problem;
  const key = pathKey(root);
  for (const p of places) if ((p.key !== key && within(p.key, key)) || (p.inside && within(key, p.key))) return `${root}, which holds ${p.what}`;
  return null;
}

/** The every-session verdict on `command` run from `cwd`: a refusal, or null. */
export function deleteReason(command, cwd) {
  let places = null; // read once, and only when a literal target needs it
  for (const del of recursiveDeletes(command, cwd)) {
    if (del.interpreter) return interpreterRefusal(del.interpreter);
    // Guard reason (#282's call on xargs, which #281 left open): xargs and parallel hand the delete paths from stdin,
    // which this guard can't see before they run, like a variable; delete each literal path instead.
    if (del.computed) return refusal('targets another command computes (xargs, parallel), which this guard cannot judge');
    // Guard reason: with no target named, the targets come from a pipe, which this guard can't read.
    if (!del.targets.length) return refusal('no target named (its targets come from a pipe, or it is empty), which this guard cannot judge');
    for (const t of del.targets) {
      const unknown = unknownTarget(t, del.dir);
      if (unknown) return refusal(unknown);
      places ??= protectedPlaces(cwd);
      // Guard reason (#282 review): without git the checkouts and worktrees can't be found, so nothing is judged safe.
      if (places === null) return refusal(`${t}: git can't run here, so this guard can't tell where the checkouts are`);
      const problem = del.find ? judgeFind(del, t, places) : judgeEverySession(t, del.dir, places);
      if (problem) return refusal(problem);
    }
  }
  return null;
}

// Guard reason (owner's rulings, 2026-12-04): each roster agent recursively deletes only in its own places, so a slip
// can't reach another agent's worktree or scratch, the owner's files or the shared temp folder. Writers (the scout too,
// by the lead's decision): their worktree and their scratch folder; the merger and the read-only roles: inside the OS
// temp folder, but not its claude or omni-scratch folders (TEMP_OFF_LIMITS). The lead is not named here.
const DELETE_PLACES = {
  android: 'writer',
  windows: 'writer',
  api: 'writer',
  database: 'writer',
  'setup-writer': 'writer',
  'docs-writer': 'writer',
  scout: 'writer',
  merger: 'temp',
  'omni-reviewer': 'temp',
  'test-runner': 'temp',
  'live-checker': 'temp',
};

// Guard reason (owner's ruling, 2026-12-04): <temp>/claude/ holds the sessions' scratchpads and <temp>/omni-scratch/
// the writers' scratch folders, so the temp-only roles delete in neither.
const TEMP_OFF_LIMITS = ['claude', 'omni-scratch'];

/**
 * A writer's scratch folder: `<OS temp>/omni-scratch/<its worktree's folder name>/`. It is derived from the worktree,
 * which the hook sees, rather than from a brief or a variable, which it doesn't; worktree folder names are unique.
 */
export const scratchFolderOf = (worktreeRoot) => path.join(os.tmpdir(), 'omni-scratch', path.basename(worktreeRoot));

/** The writer's own worktree root: the checkout it works in, unless that is the main or the lead's checkout. */
function ownWorktree(cwd) {
  const top = cwd ? topLevel(cwd) : null;
  if (!top) return null;
  const others = [mainCheckoutOf(cwd), topLevel(process.env.CLAUDE_PROJECT_DIR)].filter(Boolean).map(pathKey);
  return others.includes(pathKey(top)) ? null : top;
}

/** The scratch folder of the writer working in `cwd`, else null (no worktree of its own). git-guard's scratch git uses it. */
export const ownScratchFolder = (cwd) => {
  const own = ownWorktree(cwd);
  return own ? scratchFolderOf(own) : null;
};

const strictlyIn = (key, outer) => key !== outer && within(key, outer);

/** The named agent's verdict, beside the every-session one: a refusal unless each target is inside its own places. */
export function agentDeleteReason(name, command, cwd) {
  const role = DELETE_PLACES[name];
  const dels = recursiveDeletes(command, cwd);
  if (!dels.length) return null;
  // Guard reason: a roster agent missing from DELETE_PLACES has no known places, so its recursive deletes are refused.
  if (!role) return `Refused by the recursive-delete guard: ${name} has no delete places in recursive-delete.mjs (DELETE_PLACES). ${AFTER}`;
  // Guard reason: without git this guard can't find the writer's worktree, so it refuses rather than guess.
  if (role === 'writer' && !gitWorks()) return refusal("any target: git can't run here, so this guard can't find your worktree", WRITER_PLACES);
  const temp = pathKey(os.tmpdir());
  const offLimits = TEMP_OFF_LIMITS.map((n) => pathKey(path.join(os.tmpdir(), n)));
  const own = role === 'writer' ? ownWorktree(cwd) : null;
  const ownKey = own ? pathKey(own) : null;
  const scratch = own ? pathKey(scratchFolderOf(own)) : null;
  const where =
    role === 'writer'
      ? `your own worktree (${own ?? 'none: you are not in one'}) and your scratch folder (${own ? scratchFolderOf(own) : 'none'})`
      : `the OS temp folder (${os.tmpdir()}) outside its ${TEMP_OFF_LIMITS.join(' and ')} folders, the only place ${name} deletes`;
  // Guard reason (#282 review 3): a temp-only role has no worktree or scratch folder, so its refusals name its own place.
  const places = role === 'writer' ? WRITER_PLACES : TEMP_PLACES;
  for (const del of dels) {
    if (del.interpreter) return interpreterRefusal(del.interpreter);
    // Guard reason: stdin or an empty pipe supplies these targets, which this guard can't place.
    if (del.computed || !del.targets.length) return refusal('targets this guard cannot see', places);
    for (const t of del.targets) {
      const root = findRoot(del, t);
      const problem = unknownTarget(t, del.dir) ?? (root && findRootProblem(del, root));
      if (problem) return refusal(problem, places);
      const abs = resolveTarget(t, del.dir);
      const glob = WILD.test(t);
      const key = pathKey(glob ? globBase(abs) : abs);
      // A glob's matches, and a passing find's (judgeFind), are inside its folder, so that folder may be the place
      // itself; never the temp folder's root.
      const inPlace =
        role === 'writer'
          ? (ownKey && (glob || root ? within(key, ownKey) : strictlyIn(key, ownKey))) || (scratch && within(key, scratch))
          : strictlyIn(key, temp) && !offLimits.some((o) => within(key, o));
      if (!inPlace) return refusal(`${t}, outside ${where}`, places);
    }
  }
  return null;
}
