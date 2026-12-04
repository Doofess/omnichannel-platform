// PostToolUse (Edit|Write on *.md / *.json): blocks when a tracked file's difference to HEAD includes CRLF/LF changes.
// Guard reason (#293): .gitattributes pins LF docs, so this never fires on them, but it keeps docs/history and the CRLF
// docs byte for byte, and Claude Code 2.1.336's Write writes LF (a CRLF file flips whole) and Edit gives a mixed file
// its majority ending (probes, 2026-12-04).
// What it promises to catch: CLAUDE.md (The guards' promise). Known limits:
// - it runs after the edit, so it can only report it; the file stays changed until taken back;
// - it judges only tracked .md and .json files written by Edit or Write: a new file, another extension or a shell
//   write is not seen;
// - a file git reads as binary is not judged (`--numstat` counts no lines for it), such as one a shell rewrote as
//   UTF-16;
// - it compares with HEAD, not with the file before this edit, so an ending change already in the file (a shell's, or
//   an earlier edit's) blocks every later edit of it until the file is taken back.
import path from 'node:path';
import { absPath, git, printBlock, readInput, topLevel, toPosix } from './lib.mjs';

function changedLines(repo, rel, ignoreCr) {
  const args = ['diff', 'HEAD', '--numstat'];
  if (ignoreCr) args.push('--ignore-cr-at-eol');
  args.push('--', rel);
  const r = git(args, { cwd: repo });
  if (!r.ok) return null;
  let total = 0;
  for (const line of r.stdout.split('\n')) {
    const m = /^(\d+)\t(\d+)\t/.exec(line);
    if (m) total += Number(m[1]) + Number(m[2]);
  }
  return total;
}

try {
  const input = readInput();
  const file = input.tool_input?.file_path;
  if (file && /\.(md|json)$/i.test(file)) {
    const abs = absPath(file, input.cwd);
    const repo = topLevel(path.dirname(abs));
    if (repo) {
      const rel = toPosix(path.relative(repo, abs));
      const tracked = git(['ls-files', '--error-unmatch', '--', rel], { cwd: repo }).ok;
      if (tracked) {
        const raw = changedLines(repo, rel, false);
        const ignoring = changedLines(repo, rel, true);
        if (raw !== null && ignoring !== null && raw > ignoring) {
          // The way back is `git show` redirected over the file, not a checkout or restore: git-guard refuses those in
          // the lead's checkout, and a read passes for every role. .gitattributes makes each .md and .json `-text` or
          // `eol=lf`, so the blob is the checked-out bytes. Bash's `>` writes them as is, as pwsh does only from 7.4;
          // Windows PowerShell 5.1 rewrites the file as UTF-16LE with a BOM (#291 fix-pass review), hence "in Bash".
          printBlock(
            `${rel} had its line endings changed (CRLF/LF) by this edit, and .gitattributes keeps this file's bytes as ` +
              'they are: the Write tool writes LF, and Edit gives a mixed-ending file its majority ending. ' +
              `\`git diff --ignore-cr-at-eol -- ${rel}\` shows your change; take the file back in Bash, from the repo root, with ` +
              `\`git show "HEAD:${rel}" > "${rel}"\` (it drops every change to the file since HEAD) and make the change again ` +
              "with Edit, which keeps a CRLF file's endings. " +
              'A file under docs/history/ stays as it is (`.claude/rules/docs.md`): name the change in your report instead.',
          );
        }
      }
    }
  }
} catch (err) {
  process.stderr.write(`[hook warning] line-endings hook crashed: ${err && err.message ? err.message : err}\n`);
}
