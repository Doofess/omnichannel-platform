// gh by role (#283): which gh calls in a command line write to GitHub. git-guard.mjs uses it for the roles that read
// GitHub and never write to it. An allowlist of reads: whatever is not on it is refused, as git-guard's verb lists are.
import { analyze, shellScripts } from './lib.mjs';

// The gh reads, by command group: each group's subcommands that only read. The subcommand must follow its group
// directly: an option between them (`gh pr -R view close`) could take the next word as its value, so that is refused.
const READS = {
  pr: ['view', 'list', 'ls', 'diff', 'status', 'checks'],
  issue: ['view', 'list', 'ls', 'status'],
  run: ['view', 'list', 'ls', 'watch', 'download'],
  repo: ['view', 'list', 'ls'],
  release: ['view', 'list', 'ls'],
  workflow: ['view', 'list', 'ls'],
  label: ['list', 'ls'],
  cache: ['list', 'ls'],
  ruleset: ['view', 'list', 'ls'],
  alias: ['list', 'ls'],
  auth: ['status'],
};
// Groups and commands that only read, whatever follows them.
const ALL_READ = new Set(['search', 'status', 'help', 'version', '--version', '--help', '-h']);

const isGhWord = (w) => /^(?:.*[\\/])?gh(?:\.exe)?$/i.test(w);
// Commands that run the command after them (`xargs gh ...`, `env X=1 gh ...`, `winpty gh ...`).
const PREFIXES = new Set(['xargs', 'env', 'timeout', 'nohup', 'time', 'command', 'exec', 'npx', 'call', 'winpty', 'sudo', 'nice', 'wsl']);
// Words after which the next word runs as a command: a script block, a PowerShell assignment, the call operator,
// `find -exec`, `pnpm exec` and `pnpm dlx`.
const RUNS_NEXT = new Set(['{', '=', '&', '.', '-exec', '-execdir', '-ok', '-okdir', 'exec', 'dlx']);
// gh glued to what runs it: `[void](gh`, `$(gh`, `` `gh ``, `{gh`, `$out=gh`.
const GLUED_GH = /[=(`{]gh(?:\.exe)?$/i;

/** A segment's words with a Bash escaped space joined back (`/c/Program\ Files/GitHub\ CLI/gh` is one word). */
function joinEscapedSpaces(words) {
  const out = [];
  for (const w of words) {
    if (out.length && out[out.length - 1].endsWith('\\') && !/^[a-z]:\\$/i.test(out[out.length - 1])) out[out.length - 1] = `${out[out.length - 1].slice(0, -1)} ${w}`;
    else out.push(w);
  }
  return out;
}

/** gh's words up to the end of the block or expression that holds the call: `{ gh pr view 5 }`, `(gh pr view 5)`. */
function tidy(args) {
  const end = args.findIndex((w) => w === '}' || w === ')');
  const kept = end < 0 ? args.slice() : args.slice(0, end);
  if (kept.length) kept[kept.length - 1] = kept[kept.length - 1].replace(/[)}]+$/, '');
  return kept.filter((w) => w !== '');
}

// Guard reason: a gh call wrapped in another shell, run by a prefix command, assigned, cast or run in a script block is
// still a gh call, and wrapping is the obvious retry after a refusal; elsewhere a gh word is text (`echo gh`, `ls ~/.config/gh`).
/** The gh calls one segment runs: the words after each gh in command position. A git command's own words are text. */
function callsIn(seg) {
  const words = joinEscapedSpaces(seg.words);
  if (!words.length) return [];
  if (isGhWord(words[0])) return [tidy(words.slice(1))];
  if (seg.git) return [];
  const calls = [];
  words.forEach((w, i) => {
    const runs = i > 0 && isGhWord(w) && (PREFIXES.has(seg.name) || RUNS_NEXT.has(words[i - 1].toLowerCase()));
    if (runs || GLUED_GH.test(w)) calls.push(tidy(words.slice(i + 1)));
  });
  return calls;
}

// Programs that run text handed to them on stdin, in a heredoc or in code (`echo "gh ..." | bash`, `'gh ...' | iex`,
// `node -e "execSync('gh ...')"`), where the gh call is not a word of the command line.
const RUNS_TEXT = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh', 'pwsh', 'powershell', 'pwsh-preview', 'cmd', 'wsl', 'invoke-expression', 'iex', 'node', 'bun', 'deno', 'python', 'python3', 'py', 'perl', 'ruby', 'php']);
// `gh <words>` anywhere in a text: gh at a word start (or after a quote, `(`, `{` or `=`), then its words to the text's end.
const GH_IN_TEXT = /(?:^|[\s;&|(`'"{=])(?:[^\s;&|(`'"{=]*[\\/])?gh(?:\.exe)?[ \t]+([^\n;|&'"`)}]*)/gi;
// `$(gh <words>)` and `` `gh <words>` ``: gh run by a command substitution, its words up to the substitution's end.
const GH_SUBSTITUTED = /(?:\$\(|`)\s*(?:[^\s;&|(`'"]*[\\/])?gh(?:\.exe)?[ \t]+([^\n;|&)`]*)/gi;

/** Every gh call in `command`, wrapped scripts included (lib.mjs shellScripts): the words after each `gh`. */
function ghCalls(command, cwd) {
  const scripts = shellScripts(command, cwd);
  const segs = scripts.flatMap((s) => analyze(s.command, s.cwd));
  const calls = segs.flatMap(callsIn);
  // Guard reason (#283 review): a command substitution runs gh wherever it stands, in an assignment word the parser
  // sets aside (`out=$(gh pr close 5)`) as much as in an argument.
  for (const s of scripts) for (const m of s.command.matchAll(GH_SUBSTITUTED)) calls.push(m[1].trim().split(/\s+/).filter(Boolean));
  // Guard reason (#283 review): a shell or interpreter in the command may run gh text it is fed, so every `gh ...` in
  // the command's text (heredoc bodies included) is judged then; elsewhere that text is a message or a pattern.
  if (segs.some((s) => RUNS_TEXT.has(s.name))) {
    for (const text of [String(command), ...scripts.map((s) => s.command)]) {
      for (const m of text.matchAll(GH_IN_TEXT)) calls.push(m[1].trim().split(/\s+/).filter(Boolean));
    }
  }
  return calls;
}

/** Whether `gh <args>` only reads. `gh api` is judged by apiProblem instead. */
function onlyReads(args) {
  const [group, sub] = args;
  if (group === undefined || ALL_READ.has(group)) return true;
  // gh browse prints the URL with -n/--no-browser; without it, it opens the configured browser (opensBrowser's reason).
  if (group === 'browse') return args.includes('-n') || args.includes('--no-browser');
  return Boolean(READS[group]?.includes(sub));
}

// gh api's options that take a value (`gh help api`), by short letter and long name; the other options take none.
const API_VALUED_SHORT = new Set(['X', 'f', 'F', 'H', 'q', 't', 'p']);
const API_VALUED_LONG = new Set(['--method', '--raw-field', '--field', '--input', '--header', '--jq', '--template', '--preview', '--hostname', '--cache']);
const LONG_OF = { X: '--method', f: '--raw-field', F: '--field', H: '--header' };

/**
 * gh api's options as [long name, value] pairs, read as gh's flag parser does (`-XPOST`, `-if x`, `--method=POST`),
 * and its operands (the endpoint first).
 */
function apiOptions(args) {
  const out = [];
  const operands = [];
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--') {
      operands.push(...args.slice(i + 1));
      break;
    }
    if (!a.startsWith('-') || a === '-') operands.push(a);
    else if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      const name = eq < 0 ? a : a.slice(0, eq);
      if (!API_VALUED_LONG.has(name)) continue;
      out.push([name, eq < 0 ? args[(i += 1)] : a.slice(eq + 1)]);
    } else if (/^-[A-Za-z]/.test(a)) {
      // A short cluster: letters without a value run on; the first one that takes a value takes the rest, or the next word.
      for (let j = 1; j < a.length; j += 1) {
        if (!API_VALUED_SHORT.has(a[j])) continue;
        const rest = a.slice(j + 1).replace(/^=/, '');
        out.push([LONG_OF[a[j]] ?? `-${a[j]}`, rest || args[(i += 1)]]);
        break;
      }
    }
  }
  return { opts: out, operands };
}

// Guard reason: `gh help api` says "The default HTTP request method is `GET` normally and `POST` if any parameters were
// added" and `--input` sends a body, so only a call whose every method is GET, or that adds no parameters or body, reads.
function apiProblem(args) {
  const { opts, operands } = apiOptions(args);
  // Guard reason (#283 review): GitHub's GraphQL reads are POSTs, and on GET it returns the schema, not the query's data,
  // so these roles get no GraphQL; a mutation is a write either way.
  if (/(?:^|\/)graphql\/?$/i.test(operands[0] ?? '')) {
    return "gh api graphql: GraphQL reads aren't available to this role; read the same data with a REST GET (`gh api <path>`)";
  }
  // Guard reason (#283 review): a method-override header asks the server to treat the GET as another method.
  if (opts.some(([n, v]) => n === '--header' && /method-override|^\s*x-http-method\s*:/i.test(v ?? ''))) {
    return 'gh api with an X-HTTP-Method-Override header, which asks GitHub to treat the GET as a write';
  }
  const methods = opts.filter(([n]) => n === '--method').map(([, v]) => v);
  // gh sends the method it is given; `get` in any case is a GET.
  const bad = methods.findIndex((m) => String(m ?? '').toUpperCase() !== 'GET');
  if (bad >= 0) return `gh api with --method ${methods[bad] ?? '(no value)'}; gh api passes only as GET`;
  const sends = opts.some(([n]) => ['--raw-field', '--field', '--input'].includes(n));
  if (sends && !methods.length) {
    return 'gh api with -f/-F/--raw-field/--field/--input and no --method GET, which gh sends as a POST; add `--method GET` to read';
  }
  return null;
}

// Guard reason (#283 review): the token lets any program (curl, Invoke-RestMethod) write to GitHub past this guard, so
// text that asks gh for it is refused wherever it stands, `$(gh auth token)` and backticks included.
const ASKS_TOKEN = /auth\s+token|--show-token/i;
const TOKEN = 'a command that reads the gh token (`gh auth token`, `--show-token`, `-t`), which would let another program write to GitHub';
/** Whether `gh auth status <args>` prints the token: --show-token, or -t in a short cluster (`-t`, `-at`). */
const showsToken = (args) => args.some((a) => a.startsWith('--show-token') || /^-[a-zA-Z]*t[a-zA-Z]*$/.test(a));

// Guard reason (#283 review): gh runs the browser and pager these variables name, so setting one beside a gh call turns
// a read into any command (`GH_BROWSER="gh pr close" gh pr view --web`).
const SETS_VIEWER = /(?:^|[\s;&|(])(?:\$env:)?(?:GH_BROWSER|BROWSER|GH_PAGER|PAGER)\s*=/i;
const VIEWER = 'gh with GH_BROWSER, BROWSER, GH_PAGER or PAGER set in the same command, which gh would run as a program';
// Guard reason (#283 review): git runs its pager as a program, so GIT_PAGER or core.pager naming gh runs gh past this guard.
const SETS_GIT_PAGER = /GIT_PAGER\s*=|core\.pager\s*=/i;
const GH_WORD = /(?:^|[^\w.-])gh(?:\.exe)?(?![\w.-])/i;
const GIT_PAGER = 'GIT_PAGER or core.pager set to a command holding gh, which git would run as its pager';
// Guard reason (#283 review): --web hands the page to the configured browser, which may be any program, and reads
// nothing these roles need (`--json` does). `gh run list -w` is its --workflow filter, not --web.
function opensBrowser([group, sub, ...rest]) {
  const flags = [sub, ...rest].filter((a) => typeof a === 'string');
  if (flags.some((a) => a === '--web' || a.startsWith('--web='))) return true;
  return !(group === 'run' && sub === 'list') && flags.some((a) => /^-[a-zA-Z]*w[a-zA-Z]*$/.test(a));
}
const WEB = 'gh with --web or -w, which opens the configured browser; read with `--json` instead';

/** The first gh call in `command` that may write to GitHub, described for a refusal, else null. */
export function ghWrite(command, cwd) {
  const scripts = shellScripts(command, cwd);
  if (scripts.some((s) => ASKS_TOKEN.test(s.command))) return TOKEN;
  const calls = ghCalls(command, cwd);
  if (calls.length && scripts.some((s) => SETS_VIEWER.test(s.command))) return VIEWER;
  if (scripts.some((s) => SETS_GIT_PAGER.test(s.command) && GH_WORD.test(s.command))) return GIT_PAGER;
  for (const call of calls) {
    const args = withoutRepo(call);
    if (asksHelp(args)) continue;
    if (args[0] === 'auth' && showsToken(args.slice(1))) return TOKEN;
    if (args[0] !== 'api' && opensBrowser(args)) return WEB;
    if (args[0] === 'api') {
      const problem = apiProblem(args.slice(1));
      if (problem) return problem;
    } else if (!onlyReads(args)) {
      return `gh ${args.slice(0, 2).join(' ')}, which is not on the gh read list (view, list, diff, status, checks, run watch and download, gh api GET)`;
    }
  }
  return null;
}

/** gh's words without a leading `-R <repo>`, `-R<repo>` or `--repo[=]<repo>`, which name the repo before the group. */
function withoutRepo(args) {
  let a = args;
  for (let n = 0; n < 4 && a.length; n += 1) {
    if (a[0] === '-R' || a[0] === '--repo') a = a.slice(2);
    else if (/^-R./.test(a[0]) || a[0].startsWith('--repo=')) a = a.slice(1);
    else break;
  }
  return a;
}

// Guard reason: with --help gh prints help and runs nothing, but only where --help is a flag of its own: after an option
// it may be that option's value (`--body --help` posts a comment reading "--help").
const asksHelp = (args) => args.some((a, i) => a === '--help' && (i === 0 || !args[i - 1].startsWith('-')));
