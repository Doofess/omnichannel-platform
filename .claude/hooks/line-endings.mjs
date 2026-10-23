// PostToolUse (Edit|Write on *.md / *.json): docs and JSON keep their original line endings
// byte for byte. Blocks when a tracked file's only difference to HEAD includes CRLF/LF changes.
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
          printBlock(
            `${rel} had its line endings changed (CRLF/LF) by this edit. Docs and JSON must keep their original ` +
              'bytes. Do not check out or restore the whole file (that would also throw away your changes): ' +
              'restore the original line endings of the changed lines with a byte-preserving script ' +
              '(Python reading and writing bytes, saved with the Write tool; compare with `git show HEAD:' + rel +
              '` and fix only the lines whose CRLF/LF was converted), and use such a script for further edits instead of the Edit/Write tools.',
          );
        }
      }
    }
  }
} catch (err) {
  process.stderr.write(`[hook warning] line-endings hook crashed: ${err && err.message ? err.message : err}\n`);
}
