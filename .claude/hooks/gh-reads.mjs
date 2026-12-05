// gh by role (#283): which gh calls in a command line write to GitHub. git-guard.mjs uses it for the roles that read
// GitHub and never write to it. An allowlist of reads: whatever is not on it is refused, as git-guard's verb lists are.
//
// Known limits, outside the guards' promise (CLAUDE.md, The guards' promise; agent-wiki SIM 0005). These still reach
// gh unjudged:
// - PowerShell gh after `+=`, `??=`, `return`, or as a `foreach (... in gh ...)` collection;
// - gh nested deeper than three wrappers, prefix commands or substitutions;
// - a program git reads from its config files (`diff.external`, `core.fsmonitor`, an alias) rather than the command;
// - a renamed or copied gh (`cp gh hub.exe && ./hub.exe pr close 5`);
// - gh in interpreter code as a template literal, by a path with a space, or after a prefix inside an argument list
//   (`['sudo', 'gh', ...]`);
// - a script file written and then run (`bash x.sh`, `node x.js`, `source x`), or a shell reading a file on stdin;
// - the token read from gh's own files (`cat "$APPDATA/GitHub CLI/hosts.yml"`) rather than asked of gh.
// The other way, it refuses more than runs: a script wrapped in `pwsh -c` is read by Bash's rules (the wrapper's shell
// isn't tracked), so a backtick there counts as a substitution.
import { analyze, commandName, parseCommand, replaceHeredocs, shellScripts } from './lib.mjs';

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
// Commands that run the command after them (`xargs gh ...`, `env X=1 gh ...`, `winpty gh ...`, `pnpm exec gh ...`).
const PREFIXES = new Set([
  'xargs', 'env', 'timeout', 'nohup', 'time', 'command', 'exec', 'npx', 'call', 'winpty', 'sudo', 'nice', 'wsl',
  'coproc', 'stdbuf', 'setsid', 'ionice', 'taskset', 'pnpm', 'npm', 'yarn', 'bunx',
]);
// Words after which the next word runs as a command: a script block, a PowerShell assignment, the call operator,
// `find -exec`, `pnpm exec` and `pnpm dlx`.
const RUNS_NEXT = new Set(['{', '=', '&', '.', '-exec', '-execdir', '-ok', '-okdir', 'exec', 'dlx']);
// gh glued to what runs it: `[void](gh`, `$(gh`, `` `gh ``, `{gh`, `$out=gh`. Review 3: `=` runs gh only in a PowerShell
// assignment; in an option (`--test-name-pattern=gh`) it is a value.
const GLUED_GH = /(?:^\$[\w:{}]*=|[(`{])gh(?:\.exe)?$/i;

// Prefix options that take the next word as their value (`timeout -s KILL 30 gh`, `xargs -I {} gh`, `nice -n 5 gh`).
const PREFIX_VALUED = new Set([
  'timeout -s', 'timeout --signal', 'timeout -k', 'timeout --kill-after', 'xargs -I', 'xargs -L', 'xargs -n', 'xargs -P',
  'xargs -s', 'xargs -d', 'xargs -E', 'xargs -a', 'env -u', 'env -C', 'env -S', 'nice -n', 'sudo -u', 'sudo -g',
  'sudo -C', 'sudo -h', 'sudo -p', 'ionice -c', 'ionice -n', 'ionice -p', 'taskset -c', 'exec -a', 'wsl -d', 'wsl -u',
  'wsl --distribution', 'wsl --user', 'npx -p', 'npx --package', 'pnpm -C', 'pnpm --dir', 'pnpm --filter',
  'stdbuf -i', 'stdbuf -o', 'stdbuf -e',
]);
// A prefix's positional argument before the command: timeout's duration, nice's and taskset's numbers and masks.
const PREFIX_OPERAND = /^(?:\d+(?:\.\d+)?[smhd]?|0x[\da-f]+)$/i;

/**
 * The indices of the words a prefix chain runs as its command (`timeout 30 gh ...`, `env X=1 nice -n 5 gh ...`): the
 * first word after the prefixes, their options, assignments and operands. Guard reason (review 3): only that word runs,
 * so `timeout 30 grep -rn gh` is a search; an option this list doesn't know may take the next word as its value, so
 * the word after that counts as well.
 */
function prefixCommands(words) {
  const out = [];
  let i = 0;
  while (i < words.length && PREFIXES.has(commandName(words[i]))) {
    const p = commandName(words[i]);
    i += 1;
    if (['pnpm', 'npm', 'yarn'].includes(p) && /^(?:exec|dlx|x)$/.test(words[i] ?? '')) i += 1;
    let unknownOption = false;
    while (i < words.length) {
      const w = words[i];
      if (w === '--') {
        i += 1;
        break;
      }
      if (w.startsWith('-') && w.length > 1) {
        const known = PREFIX_VALUED.has(`${p} ${w}`);
        unknownOption = !known && !w.includes('=');
        i += known ? 2 : 1;
      } else if (/^[A-Za-z_]\w*=/.test(w) || (PREFIX_OPERAND.test(w) && ['timeout', 'nice', 'taskset'].includes(p))) {
        unknownOption = false;
        i += 1;
      } else break;
    }
    if (i < words.length) out.push(i);
    if (unknownOption && i + 1 < words.length) out.push(i + 1);
    if (!PREFIXES.has(commandName(words[i] ?? ''))) break;
  }
  return out;
}

/** A segment's words with a Bash escaped space joined back (`/c/Program\ Files/GitHub\ CLI/gh` is one word). */
function joinEscapedSpaces(words) {
  const out = [];
  for (const w of words) {
    if (out.length && out[out.length - 1].endsWith('\\') && !/^[a-z]:\\$/i.test(out[out.length - 1])) out[out.length - 1] = `${out[out.length - 1].slice(0, -1)} ${w}`;
    else out.push(w);
  }
  return out;
}

// Guard reason (#283 review 2): only a `)` or `}` stuck to a word's end closes the block or expression round the call
// (`(gh pr view 5)`); a standalone one may be an option's value (`--jq ')' --method DELETE`), so nothing is cut.
const tidy = (args) => args.map((w) => w.replace(/^(.*[^)}])[)}]+$/s, '$1'));

// Guard reason: a gh call wrapped in another shell, run by a prefix command, assigned, cast or run in a script block is
// still a gh call, and wrapping is the obvious retry after a refusal; elsewhere a gh word is text (`echo gh`, `ls ~/.config/gh`).
/** The gh calls one segment runs: the words after each gh in command position. A git command's own words are text. */
function callsIn(seg) {
  const words = joinEscapedSpaces(seg.words);
  if (!words.length) return [];
  const calls = isGhWord(words[0]) ? [tidy(words.slice(1))] : [];
  if (seg.git) return calls;
  const byPrefix = PREFIXES.has(seg.name) ? prefixCommands(words) : [];
  // A block later in the same segment (`if ($?) { gh pr view 5 } else { gh pr close 5 }`) runs its own gh.
  words.forEach((w, i) => {
    const runs = i > 0 && isGhWord(w) && (byPrefix.includes(i) || RUNS_NEXT.has(words[i - 1].toLowerCase()));
    if (runs || GLUED_GH.test(w)) calls.push(tidy(words.slice(i + 1)));
  });
  return calls;
}

// Programs that run text handed to them on stdin, in a heredoc or in code (`echo "gh ..." | bash`, `'gh ...' | iex`,
// `node -e "execSync('gh ...')"`), where the gh call is not a word of the command line.
const RUNS_TEXT = new Set([
  'bash', 'sh', 'zsh', 'dash', 'ksh', 'pwsh', 'powershell', 'pwsh-preview', 'cmd', 'wsl', 'invoke-expression', 'iex',
  'node', 'bun', 'deno', 'tsx', 'ts-node', 'python', 'python3', 'py', 'pythonw', 'perl', 'ruby', 'php',
]);
// What a prefix command may run that hands gh on as text: the shells, the interpreters and lib.mjs's wrappers.
const RUNNERS = new Set([...RUNS_TEXT, 'eval', 'start-process', 'saps', 'start']);
// `gh <words>` anywhere in a text: gh at a word start (or after a quote, `(`, `{` or `=`), then its words to the text's end.
const GH_IN_TEXT = /(?:^|[\s;&|(`'"{=])(?:[^\s;&|(`'"{=]*[\\/])?gh(?:\.exe)?[ \t]+([^\n;|&'"`)}]*)/gi;
// `'gh'` as a string literal in code: the program of `spawnSync('gh', [...])` or the head of `['gh', 'pr', ...]`.
const GH_LITERAL = /(['"])(?:[^'"\s]*[\\/])?gh(?:\.exe)?\1/gi;
const UNREADABLE = ['\0unreadable'];
const UNREADABLE_WHY = 'gh handed to an interpreter with arguments this guard cannot read (a variable or an expression); give the reads as literal strings';

/** The gh argument list after a `'gh'` literal at `at` in `text`: its strings, [] for none, UNREADABLE, or null for data. */
function argList(text, at, len) {
  // Review 3: a `'gh'` later in a list (`['git', 'gh', 'node']`) is data, not a program.
  if (/,\s*$/.test(text.slice(0, at))) return null;
  const inList = /\[\s*$/.test(text.slice(0, at));
  let rest = text.slice(at + len);
  if (!inList) {
    const m = /^\s*,\s*\[/.exec(rest);
    if (!m) return /^\s*,/.test(rest) ? UNREADABLE : [];
    rest = rest.slice(m[0].length - 1);
  }
  // The list's string items, up to its `]`: `, 'pr', 'view']` inside the list, `['pr', 'view']` after the program.
  const item = /\s*,?\s*(['"])(.*?)\1/y;
  let pos = inList ? 0 : 1;
  const args = [];
  for (;;) {
    item.lastIndex = pos;
    const m = item.exec(rest);
    if (!m) break;
    args.push(m[2]);
    pos = item.lastIndex;
  }
  // Guard reason (review 3): after its `]` the call must close or take options; a list extended there
  // (`['gh', 'api'] + ['-X', 'DELETE', ...]`, `.concat(...)`) holds arguments this reading doesn't see.
  return /^\s*,?\s*\]\s*[),]/.test(rest.slice(pos)) ? args : UNREADABLE;
}

// Guard reason (#283 review): a shell or interpreter runs gh text it is fed, as `gh ...` text or as an argument list
// (`spawnSync('gh', ['pr', 'close', '5'])`, `subprocess.run(['gh', ...])`); elsewhere that text is a message or a pattern.
function textCalls(text) {
  const calls = [];
  for (const m of text.matchAll(GH_IN_TEXT)) calls.push(m[1].trim().split(/\s+/).filter(Boolean));
  for (const m of text.matchAll(GH_LITERAL)) {
    const args = argList(text, m.index, m[0].length);
    if (args) calls.push(args);
  }
  return calls;
}

// What a heredoc's opener and body leave in the text read here (lib.mjs's replaceHeredocs keeps the opener line's
// rest): a stdin redirect, so the shell it feeds still reads stdin, and no `<<` a later pass could take for an opener.
const HEREDOC_STDIN = '< HEREDOC';

/** `text` cut at `&&`, `||`, `;` and newlines into pipelines, and each at `|` into stages, outside quotes and blocks. */
function pipelines(text) {
  const out = [[]];
  let buf = '';
  let quote = null;
  let depth = 0;
  const endStage = () => {
    out[out.length - 1].push(buf);
    buf = '';
  };
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quote) {
      if (quote === '"' && c === '\\' && text[i + 1] === '"') {
        buf += c;
        i += 1;
      } else if (c === quote) quote = null;
      buf += text[i];
      continue;
    }
    if (c === "'" || c === '"') quote = c;
    else if (c === '(' || c === '{') depth += 1;
    else if ((c === ')' || c === '}') && depth > 0) depth -= 1;
    else if (depth === 0 && (text.startsWith('&&', i) || text.startsWith('||', i) || c === ';' || c === '\n')) {
      endStage();
      out.push([]);
      if (c !== ';' && c !== '\n') i += 1;
      continue;
    } else if (depth === 0 && c === '|') {
      endStage();
      continue;
    } else if (c === '>' && text[i + 1] === '&') {
      buf += c;
      i += 1;
      buf += text[i];
      continue;
    }
    buf += c;
  }
  endStage();
  return out;
}

/** The shell or interpreter a segment runs, as { name, words }: its own command, or the one after its prefix chain. */
function runnerOf(seg) {
  if (RUNS_TEXT.has(seg.name)) return seg;
  if (!PREFIXES.has(seg.name)) return null;
  const k = prefixCommands(seg.words).find((i) => RUNS_TEXT.has(commandName(seg.words[i])));
  return k === undefined ? null : { name: commandName(seg.words[k]), words: seg.words.slice(k) };
}

// The option before an interpreter's inline code: `node -e`, `python -c`, `perl -e`, `bash -lc`, `php -r`.
const CODE_FLAG = {
  node: /^(?:-[a-z]*[ep]|--eval|--print)$/, bun: /^(?:-e|--eval|-p|--print)$/, tsx: /^(?:-e|--eval|-p|--print)$/,
  'ts-node': /^(?:-e|--eval|-p|--print)$/, deno: /^(?:eval)$/, python: /^-[A-Za-z]*c$/, python3: /^-[A-Za-z]*c$/,
  py: /^-[A-Za-z]*c$/, pythonw: /^-[A-Za-z]*c$/, perl: /^-[A-Za-z]*[eE]$/, ruby: /^-[A-Za-z]*e$/, php: /^-r$/,
  bash: /^-[a-zA-Z]*c[a-zA-Z]*$/, sh: /^-[a-zA-Z]*c[a-zA-Z]*$/, zsh: /^-[a-zA-Z]*c[a-zA-Z]*$/,
  dash: /^-[a-zA-Z]*c[a-zA-Z]*$/, ksh: /^-[a-zA-Z]*c[a-zA-Z]*$/,
};

// Guard reason (review 3): an interpreter's code is the value of its code option; its other words are a script file
// and that script's arguments (`node --test --test-name-pattern "... gh pr close ..."`), which are not code.
/** The inline code a shell or interpreter is given on its command line. */
function codeOf({ name, words }) {
  const args = words.slice(1);
  const flag = CODE_FLAG[name];
  // PowerShell, cmd, wsl and Invoke-Expression run the rest of their line.
  if (!flag) return args.join(' ');
  const code = [];
  args.forEach((a, i) => {
    if (flag.test(a) && args[i + 1] !== undefined) code.push(args[i + 1]);
    const glued = /^--(?:eval|print)=(.*)$/s.exec(a);
    if (glued) code.push(glued[1]);
  });
  return code.join('\n');
}

// Guard reason (#283 review 2): a shell or interpreter that is piped into or given a heredoc or file on stdin may run
// any `gh ...` text in the command (`{ echo "gh pr close 5"; } | bash`), so all of it is read; one that is not runs
// only its own words (`node -e "<code>"`, `bash scripts/gate.sh`), and a gh pattern beside it is text.
/** The texts a shell or interpreter in `command` may run as code. */
function textsRun(command, cwd) {
  const texts = [];
  for (const stages of pipelines(replaceHeredocs(command, () => HEREDOC_STDIN))) {
    stages.forEach((stage, n) => {
      for (const seg of analyze(stage, cwd)) {
        const runner = runnerOf(seg);
        if (!runner) continue;
        if (n > 0 || seg.redirects.some((r) => r.op === '<')) texts.push(command);
        else texts.push(codeOf(runner));
      }
    });
  }
  return texts;
}

/** The end of the `(...)` or backtick span opened just before `from`: the index of its closer, or the text's end. */
function closer(text, from, tick) {
  if (tick) {
    const k = text.indexOf('`', from);
    return k < 0 ? text.length : k;
  }
  let depth = 1;
  let quote = null;
  for (let i = from; i < text.length; i += 1) {
    const c = text[i];
    if (quote) {
      if (c === quote) quote = null;
    } else if (c === "'" || c === '"') quote = c;
    else if (c === '(') depth += 1;
    else if (c === ')' && (depth -= 1) === 0) return i;
  }
  return text.length;
}

/** The bodies of the command substitutions in `text` that a shell runs: `$(...)`, backticks, `<(...)` and `>(...)`. */
function substitutions(text, quoted = true) {
  const out = [];
  let quote = null;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quote === "'") {
      if (c === "'") quote = null;
      continue;
    }
    if (c === '\\' && quoted && /[`$"\\]/.test(text[i + 1] ?? '')) {
      i += 1;
      continue;
    }
    if (quoted && c === '"') quote = quote ? null : '"';
    else if (quoted && c === "'" && !quote) quote = "'";
    else {
      const procSub = !quote && (text.startsWith('<(', i) || text.startsWith('>(', i));
      const open = text.startsWith('$(', i) || procSub ? 2 : c === '`' ? 1 : 0;
      if (!open) continue;
      const end = closer(text, i + open, c === '`');
      out.push(text.slice(i + open, end));
      i = end;
    }
  }
  return out;
}

/**
 * The bodies of the `$(...)` subexpressions PowerShell runs in `text`. Guard reason (#299 review): PowerShell's backtick
 * escapes the next character and never substitutes (a commit message's `` `gh pr close` `` is text), and a backslash
 * escapes nothing (`\$(gh ...)` runs gh); single quotes and an `@'...'@` here-string are text.
 */
function psSubstitutions(text) {
  const out = [];
  let quote = null; // "'", '"', "@'" or '@"'
  const lineStart = (i) => i === 0 || text[i - 1] === '\n';
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quote === "'") {
      if (c === "'") quote = null;
      continue;
    }
    if (quote === "@'") {
      if (c === "'" && text[i + 1] === '@' && lineStart(i)) [quote, i] = [null, i + 1];
      continue;
    }
    if (c === '`') i += 1;
    else if (quote === '@"') {
      if (c === '"' && text[i + 1] === '@' && lineStart(i)) [quote, i] = [null, i + 1];
    } else if (c === '"') quote = quote ? null : '"';
    else if (c === "'" && !quote) quote = "'";
    else if (c === '@' && !quote && (text[i + 1] === "'" || text[i + 1] === '"') && /^[ \t]*\r?\n/.test(text.slice(i + 2))) [quote, i] = [`@${text[i + 1]}`, i + 1];
    if (quote !== "'" && quote !== "@'" && c === '$' && text[i + 1] === '(') {
      const end = closer(text, i + 2, false);
      out.push(text.slice(i + 2, end));
      i = end;
    }
  }
  return out;
}

// Guard reason (#283 review): a substitution runs gh wherever it stands, in an argument or an assignment word the parser
// sets aside (`out=$(gh pr close 5)`), inside double quotes and an unquoted heredoc too; in single quotes and a quoted
// heredoc (`<<'MSG'`) a backtick is text.
/** The substitution bodies a shell runs in `text`, heredoc bodies included; PowerShell's rules when `ps`. */
function substituted(text, ps = false) {
  if (ps) return psSubstitutions(text);
  const bodies = [];
  const line = replaceHeredocs(text, ({ quoted, body }) => {
    if (!quoted) bodies.push(...substitutions(body, false));
    return HEREDOC_STDIN;
  });
  return [...substitutions(line), ...bodies];
}

// Guard reason (#283 review 2): a prefix command in front of a shell or interpreter (`timeout 30 bash -c "..."`,
// `echo 5 | xargs -I{} bash -c "..."`, `env node -e "..."`) runs the script all the same.
const quoteWord = (w) => (w.includes("'") ? `"${w.replaceAll('"', '\\"')}"` : `'${w}'`);
const DEPTH = 3;

/**
 * Every script `command` runs: lib.mjs's wrapped scripts, what a prefix command runs, and substitution bodies. `ps`:
 * `command` itself is PowerShell (and so are its `$(...)` bodies); a wrapped script's shell is not known, so it is
 * read by Bash's rules, which find more substitutions than PowerShell's.
 */
function scriptsOf(command, cwd, depth = 0, ps = false) {
  const out = [];
  for (const [n, s] of shellScripts(command, cwd).entries()) {
    out.push(s);
    if (depth >= DEPTH) continue;
    const psScript = ps && n === 0;
    const inner = substituted(s.command, psScript).map((body) => ({ command: body, cwd: s.cwd, ps: psScript }));
    for (const seg of analyze(s.command, s.cwd)) {
      if (!PREFIXES.has(seg.name)) continue;
      const k = prefixCommands(seg.words).find((i) => RUNNERS.has(commandName(seg.words[i])));
      if (k !== undefined) inner.push({ command: seg.words.slice(k).map(quoteWord).join(' '), cwd: seg.dir });
      // `env -S '<command>'` splits one word into the command it runs.
      const split = seg.name === 'env' ? seg.words.findIndex((w) => w === '-S' || w === '--split-string') : -1;
      if (split > 0 && seg.words[split + 1]) inner.push({ command: seg.words[split + 1], cwd: seg.dir });
    }
    for (const i of inner) out.push(...scriptsOf(i.command, i.cwd, depth + 1, i.ps === true));
  }
  return out;
}

/** Every gh call in the scripts of a command: the words after each `gh`, or UNREADABLE. */
function ghCalls(scripts) {
  const calls = [];
  for (const s of scripts) {
    calls.push(...analyze(s.command, s.cwd).flatMap(callsIn));
    for (const text of textsRun(s.command, s.cwd)) calls.push(...textCalls(text));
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

// Guard reason (#283 review): the token lets any program (curl, Invoke-RestMethod) write to GitHub past this guard, so a
// gh call that prints it is refused wherever gh runs, `$(gh auth token)` and backticks included. Review 3 (lead): only
// gh is asked, so "auth token" in a message or a search is text.
const TOKEN = 'a command that reads the gh token (`gh auth token`, `--show-token`, `-t`), which would let another program write to GitHub';
/** Whether `gh auth status <args>` prints the token: --show-token, or -t in a short cluster (`-t`, `-at`). */
const showsToken = (args) => args.some((a) => a.startsWith('--show-token') || /^-[a-zA-Z]*t[a-zA-Z]*$/.test(a));

// Guard reason (#283 review): gh runs the browser and pager these variables name, so one set for a gh call to a program
// other than a plain pager turns a read into any command (`GH_BROWSER="gh pr close" gh pr view --web`). Review 2: a
// prefix (`GH_PAGER=x git log`) reaches only its own command, so only one on the command that runs gh counts.
const VIEWER_VAR = /^(?:GH_BROWSER|BROWSER|GH_PAGER|PAGER)$/i;
const PLAIN_PAGER = /^\s*(?:(?:cat|less|more)(?:\.exe)?(?:\s+-[\w-]+)*)?\s*$/i;
const VIEWER = 'gh with GH_BROWSER, BROWSER, GH_PAGER or PAGER set to a program other than cat, less or more, which gh would run';
// Guard reason (#283 review): git runs these programs, so one naming gh runs gh past this guard.
const GIT_PROGRAM_VAR = /^(?:GIT_(?:PAGER|EDITOR|SEQUENCE_EDITOR|EXTERNAL_DIFF|SSH|SSH_COMMAND|ASKPASS|PROXY_COMMAND|CONFIG_PARAMETERS|CONFIG_VALUE_\d+)|EDITOR|VISUAL)$/i;
const GH_WORD = /(?:^|[^\w.-])gh(?:\.exe)?(?![\w.-])/i;
const GIT_PROGRAM = 'git with a pager, editor, diff or other program set to a command holding gh (GIT_PAGER, GIT_EXTERNAL_DIFF, `-c core.pager=`, `-c diff.external=`), which git would run';
// The words before a command, after which a segment's first word is its command (`then GH_PAGER=x gh ...`).
const KEYWORDS = new Set(['then', 'do', 'else', 'elif', 'if', 'while', 'until', 'time', '!', '{', '}', '(', 'try', 'finally', '&']);
// Commands that set a variable for the rest of the command line.
const SETTERS = new Set(['export', 'declare', 'typeset', 'readonly', 'local', 'set']);
const ASSIGN = /^([A-Za-z_]\w*)=(.*)$/s;
// PowerShell cmdlets and aliases that remove or read an item: on the Env: drive they set no variable.
const CLEARS_OR_READS = new Set([
  'remove-item', 'ri', 'rm', 'del', 'erase', 'rd', 'rmdir', 'clear-item', 'cli', 'get-item', 'gi', 'get-childitem', 'gci',
  'ls', 'dir', 'test-path', 'get-content', 'gc', 'cat', 'type', 'echo', 'write-output', 'write-host',
]);

/**
 * The variables and git settings a script sets: { name, value (null when unknown), runsGh }. runsGh is whether gh runs
 * with it: the gh in its own command for a prefix, any gh in the command line for an export, a bare assignment (the
 * variable may already be exported) or PowerShell's env: drive.
 */
function settings(text, ghRuns) {
  const out = [];
  for (const seg of parseCommand(text)) {
    let w = seg.words;
    while (w.length && KEYWORDS.has(w[0].toLowerCase())) w = w.slice(1);
    let k = 0;
    while (k < w.length && ASSIGN.test(w[k])) k += 1;
    const local = w.slice(0, k);
    const rest = w.slice(k);
    if (rest.length && commandName(rest[0]) === 'env') {
      for (let j = 1; j < rest.length; j += 1) {
        if (ASSIGN.test(rest[j])) local.push(rest[j]);
        else if (/^-[uCS]$/.test(rest[j])) j += 1;
        else if (!rest[j].startsWith('-')) break;
      }
    }
    const own = rest.length ? GH_WORD.test(rest.join(' ')) : ghRuns;
    for (const a of local) out.push({ name: ASSIGN.exec(a)[1], value: ASSIGN.exec(a)[2], runsGh: own });
    if (rest.length && SETTERS.has(rest[0].toLowerCase())) {
      for (const a of rest.slice(1)) if (ASSIGN.test(a)) out.push({ name: ASSIGN.exec(a)[1], value: ASSIGN.exec(a)[2], runsGh: ghRuns });
    }
    rest.forEach((x, j) => {
      // PowerShell: `$env:X='v'`, `$env:X = 'v'`; `+=`, `Set-Item env:X`, SetEnvironmentVariable('X', ...) set an unknown value.
      const ps = /^\$\{?env:([A-Za-z_]\w*)\}?(?:=(.*))?$/is.exec(x);
      if (ps && ps[2] !== undefined) out.push({ name: ps[1], value: ps[2], runsGh: ghRuns });
      else if (ps && rest[j + 1] === '=') out.push({ name: ps[1], value: rest[j + 2] ?? null, runsGh: ghRuns });
      else if (ps && /^\S*=$/.test(rest[j + 1] ?? '')) out.push({ name: ps[1], value: null, runsGh: ghRuns });
      // Review 3: a cmdlet that removes or reads `Env:X` sets nothing (`Remove-Item Env:GH_PAGER`); any other counts.
      const clears = CLEARS_OR_READS.has(rest[0].toLowerCase());
      const other = !ps && !clears && /(?:^|[^$\w{])env:([A-Za-z_]\w*)|SetEnvironmentVariable\(\s*([A-Za-z_]\w*)/i.exec(x);
      if (other) out.push({ name: other[1] ?? other[2], value: null, runsGh: ghRuns });
      // git -c <key>=<value>: a program git runs (core.pager, diff.external, an alias), named in a git setting.
      if (x === '-c' && commandName(rest[0]) === 'git' && /^[\w.-]+=/.test(rest[j + 1] ?? '')) out.push({ name: '-c', value: rest[j + 1].replace(/^[^=]*=/, ''), runsGh: ghRuns });
    });
  }
  return out;
}

/** The pager, browser or git program setting in `scripts` that would run gh, described for a refusal, else null. */
function programProblem(scripts, ghRuns) {
  for (const s of scripts) {
    for (const v of settings(s.command, ghRuns)) {
      const plain = v.value !== null && PLAIN_PAGER.test(v.value);
      if (VIEWER_VAR.test(v.name) && !plain && v.runsGh) return VIEWER;
      const gitRuns = v.name === '-c' || GIT_PROGRAM_VAR.test(v.name);
      if (gitRuns && (v.value === null ? GH_WORD.test(s.command) : GH_WORD.test(v.value))) return GIT_PROGRAM;
    }
  }
  return null;
}
// Guard reason (#283 review): --web hands the page to the configured browser, which may be any program, and reads
// nothing these roles need (`--json` does). `gh run list -w` is its --workflow filter, not --web.
function opensBrowser([group, sub, ...rest]) {
  const flags = [sub, ...rest].filter((a) => typeof a === 'string');
  if (flags.some((a) => a === '--web' || a.startsWith('--web='))) return true;
  return !(group === 'run' && sub === 'list') && flags.some((a) => /^-[a-zA-Z]*w[a-zA-Z]*$/.test(a));
}
const WEB = 'gh with --web or -w, which opens the configured browser; read with `--json` instead';

/**
 * The first gh call in `command` that may write to GitHub, described for a refusal, else null. `tool`: the hook
 * payload's tool_name; only 'PowerShell' reads the command by PowerShell's rules, and anything else (Bash, Monitor, none)
 * by Bash's, which find more substitutions. Each shell's rules match how that shell reads the line: Monitor runs in Git
 * Bash here (a Monitor probe printed `bash=5.3.15(1)-release shell=/usr/bin/bash`), so the PowerShell-only case of
 * `\$(gh ...)` running gh (psSubstitutions) cannot reach a Monitor command.
 */
export function ghWrite(command, cwd, tool = 'Bash') {
  const scripts = scriptsOf(String(command ?? ''), cwd, 0, tool === 'PowerShell');
  const calls = ghCalls(scripts);
  const program = programProblem(scripts, calls.length > 0);
  if (program) return program;
  for (const call of calls) {
    if (call === UNREADABLE) return UNREADABLE_WHY;
    const args = withoutRepo(call);
    if (asksHelp(args)) continue;
    if (args[0] === 'auth' && (args[1] === 'token' || showsToken(args.slice(1)))) return TOKEN;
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
