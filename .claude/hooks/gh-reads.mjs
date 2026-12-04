// gh by role (#283): which gh calls in a command line write to GitHub. git-guard.mjs uses it for the roles that read
// GitHub and never write to it. An allowlist of reads: whatever is not on it is refused, as git-guard's verb lists are.
import { analyze } from './lib.mjs';

// The gh reads, by command group: each group's subcommands that only read. The subcommand must follow its group
// directly: an option between them (`gh pr -R view close`) could take the next word as its value, so that is refused.
const READS = {
  pr: ['view', 'list', 'ls', 'diff', 'status', 'checks'],
  issue: ['view', 'list', 'ls', 'status'],
  run: ['view', 'list', 'ls', 'watch'],
  repo: ['view', 'list', 'ls'],
  release: ['view', 'list', 'ls'],
  workflow: ['view', 'list', 'ls'],
  auth: ['status'],
};
// Groups and commands that only read, whatever follows them.
const ALL_READ = new Set(['search', 'status', 'help', 'version', '--version', '--help', '-h']);

const isGhPath = (w) => /[\\/]gh(?:\.exe)?$/i.test(w);
const isGhWord = (w) => /^gh(?:\.exe)?$/i.test(w) || isGhPath(w);
// Commands that run the command after them (`xargs gh ...`, `env X=1 gh ...`); elsewhere a bare `gh` word is text.
// Start-Process's -ArgumentList then reads as gh's first word, off the read list, so it is refused.
const PREFIXES = new Set(['xargs', 'env', 'timeout', 'nohup', 'time', 'command', 'exec', 'npx', 'call', 'start', 'start-process', 'saps']);
// Shells and evals that run a script word (`bash -c "gh ..."`); elsewhere a word holding `gh ...` is text (a pattern).
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'pwsh', 'powershell', 'cmd', 'eval', 'invoke-expression', 'iex', 'wsl']);
const HOLDS_GH = /(?:^|[\s;&|(])(?:[^\s;&|(]*[\\/])?gh(?:\.exe)?["']?\s+[\w-]/i;
const quote = (w) => `"${w.replaceAll('"', '\\"')}"`;
const MAX_DEPTH = 3; // nested wrappers read this deep, as git-guard's

// Guard reason: wrapping a refused gh call, or naming gh by its path, is the obvious retry after a refusal, so those
// forms are read as git-guard reads git's; a gh write spelled with `$(...)` or backticks is outside that promise.
/** Every gh call in `command`: its words after `gh`. */
function ghCalls(command, cwd, depth = 0) {
  const calls = [];
  for (const seg of analyze(command, cwd)) {
    if (seg.name === 'gh') {
      calls.push(seg.words.slice(1));
      continue;
    }
    if (depth >= MAX_DEPTH || seg.git) continue; // a git command's own words (a commit message) are text
    const runsNext = PREFIXES.has(seg.name) || SHELLS.has(seg.name); // `cmd /c gh ...` holds gh as a word of its own
    const k = seg.words.findIndex((w, i) => i > 0 && (isGhPath(w) || (runsNext && isGhWord(w))));
    if (k > 0) calls.push(...ghCalls(seg.words.slice(k).map(quote).join(' '), seg.dir, depth + 1));
    if (!SHELLS.has(seg.name)) continue;
    for (const w of seg.words.slice(1)) if (HOLDS_GH.test(w)) calls.push(...ghCalls(w, seg.dir, depth + 1));
  }
  return calls;
}

/** Whether `gh <args>` only reads. `gh api` is judged by apiProblem instead. */
function onlyReads(args) {
  const [group, sub] = args;
  if (group === undefined || ALL_READ.has(group)) return true;
  return Boolean(READS[group]?.includes(sub));
}

// gh api's options that take a value (`gh help api`), by short letter and long name; the other options take none.
const API_VALUED_SHORT = new Set(['X', 'f', 'F', 'H', 'q', 't', 'p']);
const API_VALUED_LONG = new Set(['--method', '--raw-field', '--field', '--input', '--header', '--jq', '--template', '--preview', '--hostname', '--cache']);
const LONG_OF = { X: '--method', f: '--raw-field', F: '--field' };

/** gh api's options as [long name, value] pairs, read as gh's flag parser does: `-XPOST`, `-if x`, `--method=POST`. */
function apiOptions(args) {
  const out = [];
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--') break;
    if (a.startsWith('--')) {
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
  return out;
}

// Guard reason: `gh help api` says "The default HTTP request method is `GET` normally and `POST` if any parameters were
// added" and `--input` sends a body, so only a call whose every method is GET, or that adds no parameters or body, reads.
function apiProblem(args) {
  const opts = apiOptions(args);
  const methods = opts.filter(([n]) => n === '--method').map(([, v]) => v);
  const bad = methods.findIndex((m) => m !== 'GET');
  if (bad >= 0) return `gh api with --method ${methods[bad] ?? '(no value)'}; gh api passes only as GET`;
  const sends = opts.some(([n]) => ['--raw-field', '--field', '--input'].includes(n));
  if (sends && !methods.length) {
    return 'gh api with -f/-F/--raw-field/--field/--input and no --method GET, which gh sends as a POST; add `--method GET` to read';
  }
  return null;
}

/** The first gh call in `command` that may write to GitHub, described for a refusal, else null. */
export function ghWrite(command, cwd) {
  for (const args of ghCalls(command, cwd)) {
    if (args[0] === 'api') {
      const problem = apiProblem(args.slice(1));
      if (problem) return problem;
    } else if (!onlyReads(args)) {
      return `gh ${args.slice(0, 2).join(' ')}, which is not on the gh read list (view, list, diff, status, checks, run watch, gh api GET)`;
    }
  }
  return null;
}
