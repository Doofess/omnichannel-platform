// PreToolUse (Bash|PowerShell on `git commit`, and every Monitor command, since Monitor runs a shell command that
// can commit too; the script itself skips commands without a commit): FILE_MANIFEST.json must match the staged
// files, and gitleaks must find no secret in them. Judges the repo the command targets
// (leading `cd <dir> &&` or `git -C <dir>`), and the union of the index and what `-a`,
// `<paths>` or an earlier `git add` in the same command would add to it.
// What it promises to catch, and what it doesn't: CLAUDE.md (The guards' promise).
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { analyze, git, samePath, topLevel, runPre, toPosix } from './lib.mjs';

const MANIFEST = 'FILE_MANIFEST.json';
const GITLEAKS_INSTALL = 'winget install Gitleaks.Gitleaks -e --accept-source-agreements --accept-package-agreements';

// ---------- parsing `git commit` ----------

const LONG_VALUE_FLAGS = new Set([
  '--message', '--file', '--reuse-message', '--reedit-message', '--template', '--author', '--date',
  '--cleanup', '--fixup', '--squash', '--trailer',
]);
const SHORT_VALUE_FLAGS = new Set(['m', 'F', 'C', 'c', 't']);

function parseCommitArgs(args) {
  let all = false;
  const paths = [];
  let afterDashes = false;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (afterDashes) {
      paths.push(a);
    } else if (a === '--') {
      afterDashes = true;
    } else if (a === '--all') {
      all = true;
    } else if (a.startsWith('--')) {
      if (LONG_VALUE_FLAGS.has(a)) i += 1;
    } else if (a.startsWith('-') && a.length > 1) {
      const cluster = a.slice(1);
      for (let k = 0; k < cluster.length; k += 1) {
        const ch = cluster[k];
        if (ch === 'a') all = true;
        if (SHORT_VALUE_FLAGS.has(ch)) {
          if (k === cluster.length - 1) i += 1; // value is the next word
          break; // otherwise the rest of the cluster is the attached value
        }
      }
    } else {
      paths.push(a);
    }
  }
  return { all, paths };
}

// ---------- index simulation ----------

/**
 * Copy the real index to a temp file and apply what the command would add to it, so the
 * checks see everything the commit will contain. The real index is never touched.
 */
function simulateIndex(repo, preAdds, commit, commitDir) {
  const wanted = preAdds.length > 0 || commit.all || commit.paths.length > 0;
  if (!wanted) return { env: {}, done() {} };
  const real = git(['rev-parse', '--path-format=absolute', '--git-path', 'index'], { cwd: repo });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-precommit-'));
  const tmp = path.join(tmpDir, 'index');
  const src = real.ok ? real.stdout.trim() : '';
  if (src && fs.existsSync(src)) fs.copyFileSync(src, tmp);
  const env = { GIT_INDEX_FILE: tmp };
  for (const add of preAdds) {
    if (add.args.some((a) => /[`$]/.test(a))) continue; // cannot know what a substitution expands to
    git(['add', ...add.args], { cwd: add.dir, env });
  }
  if (commit.all) git(['add', '-u'], { cwd: repo, env });
  else if (commit.paths.length) git(['add', '-u', '--', ...commit.paths], { cwd: commitDir, env });
  return { env, done: () => fs.rmSync(tmpDir, { recursive: true, force: true }) };
}

function stagedFiles(repo, env) {
  const r = git(['diff', '--cached', '--name-status', '--no-renames', '-z', '--diff-filter=ACMR'], { cwd: repo, env, buffer: true });
  if (!r.ok) return [];
  const parts = r.stdout.toString('utf8').split('\0').filter(Boolean);
  const out = [];
  for (let i = 0; i + 1 < parts.length; i += 2) out.push({ status: parts[i], path: parts[i + 1] });
  return out;
}

// ---------- manifest ----------

function manifestProblems(repo, env, files) {
  const blob = git(['show', `:${MANIFEST}`], { cwd: repo, env, buffer: true });
  if (!blob.ok) return []; // no manifest in this repo
  let manifest;
  try {
    manifest = JSON.parse(blob.stdout.toString('utf8'));
  } catch {
    return [`${MANIFEST} (staged copy is not valid JSON)`];
  }
  const entries = new Map((manifest.files ?? []).map((f) => [f.path, f]));
  const problems = [];
  for (const f of files) {
    if (f.path === MANIFEST) continue; // the manifest cannot hash itself
    // Only docs/ and root-level *.md (AGENTS.md, CLAUDE.md, README.md) must stay fresh; the manifest also
    // lists code paths, but code-only commits get no manifest check.
    if (!(f.path.startsWith('docs/') || (!f.path.includes('/') && /\.md$/i.test(f.path)))) continue;
    const entry = entries.get(f.path);
    if (entry) {
      const data = git(['show', `:${f.path}`], { cwd: repo, env, buffer: true });
      if (!data.ok) continue;
      const sha = createHash('sha256').update(data.stdout).digest('hex');
      if (entry.bytes !== data.stdout.length || entry.sha256 !== sha) problems.push(`${f.path} (entry is stale)`);
    } else if (f.status === 'A' && f.path.startsWith('docs/')) {
      problems.push(`${f.path} (new file, not listed)`);
    }
  }
  return problems;
}

// ---------- gitleaks ----------

function findGitleaks() {
  const win = process.platform === 'win32';
  const exe = win ? 'gitleaks.exe' : 'gitleaks';
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    if (dir && fs.existsSync(path.join(dir, exe))) return path.join(dir, exe);
  }
  if (win && process.env.LOCALAPPDATA && !process.env.CLAUDE_HOOK_NO_GITLEAKS_FALLBACK) {
    // winget adds the install to PATH for new processes only; a running Claude Code session may predate it.
    const winget = path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet');
    const link = path.join(winget, 'Links', exe);
    if (fs.existsSync(link)) return link;
    try {
      const pkgs = path.join(winget, 'Packages');
      for (const d of fs.readdirSync(pkgs)) {
        const p = path.join(pkgs, d, exe);
        if (d.startsWith('Gitleaks.Gitleaks') && fs.existsSync(p)) return p;
      }
    } catch {
      /* not installed */
    }
  }
  return null;
}

function secretProblem(repo, env) {
  if (process.env.CLAUDE_HOOK_SKIP_GITLEAKS === '1') return null; // used by the hook tests only
  const bin = findGitleaks();
  if (!bin) {
    return (
      'gitleaks is not installed, so staged files cannot be scanned for secrets and the commit is blocked. ' +
      `Install it (free, local) with \`${GITLEAKS_INSTALL}\`, then open a new terminal/session so PATH picks it up and commit again.`
    );
  }
  const r = spawnSync(bin, ['git', '--pre-commit', '--staged', '--redact', '--no-banner', '--verbose'], {
    cwd: repo,
    env: { ...process.env, ...env },
    encoding: 'utf8',
    timeout: 45000,
    windowsHide: true,
  });
  if (r.status === 0) return null;
  // eslint-disable-next-line no-control-regex
  const text = `${r.stdout ?? ''}\n${r.stderr ?? ''}`.replace(/\u001b\[[0-9;]*m/g, '').trim().slice(0, 1500);
  if (r.status === 1) {
    return `gitleaks found a possible secret in the staged changes (values redacted):\n${text}\nRemove it (use a 1Password op:// reference or an env var), unstage the file and commit again.`;
  }
  return `gitleaks could not scan the staged changes (exit ${r.status ?? r.error?.message}), so the commit is blocked:\n${text}`;
}

// ---------- main ----------

runPre(
  (input) => {
    const command = input.tool_input?.command;
    if (!command || typeof command !== 'string') return undefined;
    const segments = analyze(command, input.cwd);

    for (let idx = 0; idx < segments.length; idx += 1) {
      const seg = segments[idx];
      if (!seg.git || seg.git.sub !== 'commit') continue;
      // Guard reason (PR #290 review, item 3): after `cd ~`, `cd $X` or an unquoted spaced path git commits in a repo this
      // hook can't name, and checking the session's repo instead would pass a commit it never looked at.
      if (seg.git.dir === null) {
        return (
          'git commit in a folder this hook cannot know (after `cd ~`, `cd -`, a variable, or an unquoted path with spaces), ' +
          `so ${MANIFEST} and gitleaks can't check the repo it commits in. cd to a literal path first, or use \`git -C "<path>" commit\`.`
        );
      }
      const repo = topLevel(seg.git.dir) ?? topLevel(input.cwd);
      if (!repo) continue;

      const preAdds = segments
        .slice(0, idx)
        .filter((s) => s.git && s.git.sub === 'add' && topLevel(s.git.dir) && samePath(topLevel(s.git.dir), repo))
        .map((s) => ({ args: s.git.args, dir: s.git.dir }));
      const commit = parseCommitArgs(seg.git.args);

      const sim = simulateIndex(repo, preAdds, commit, seg.git.dir);
      try {
        const files = stagedFiles(repo, sim.env);
        const problems = manifestProblems(repo, sim.env, files);
        if (problems.length) {
          const shown = problems.slice(0, 12).join(', ');
          const more = problems.length > 12 ? ` and ${problems.length - 12} more` : '';
          return (
            `${MANIFEST} does not match the files this commit would contain in ${toPosix(repo)}: ${shown}${more}. ` +
            `Run \`node scripts/update-manifest.mjs\` in that repo (it hashes the staged blobs), then \`git add ${MANIFEST}\` and commit again.`
          );
        }
        const secret = secretProblem(repo, sim.env);
        if (secret) return secret;
      } finally {
        sim.done();
      }
    }
    return undefined;
  },
  { failClosed: true },
);
