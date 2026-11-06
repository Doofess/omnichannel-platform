import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ImportCliError } from './output.js';

/** The repository root (this file is packages/member-import/src/paths.ts). */
export function repoRoot(): string {
  return fileURLToPath(new URL('../../../', import.meta.url));
}

const fold = (p: string): string => (process.platform === 'win32' ? p.toLowerCase() : p);

/**
 * The real location of `p`: symlinks and junctions resolved. A path that does not exist yet (an output file, or a
 * folder to create) is resolved through its deepest existing ancestor, so a new file under a link into the repository
 * is seen where it will land.
 */
export function realPathOf(p: string): string {
  const full = resolve(p);
  const tail: string[] = [];
  let at = full;
  for (;;) {
    try {
      return join(realpathSync.native(at), ...tail.reverse());
    } catch {
      const parent = dirname(at);
      if (parent === at) return full;
      tail.push(basename(at));
      at = parent;
    }
  }
}

function git(args: string[], cwd: string): string {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], shell: false });
  } catch {
    return '';
  }
}

/**
 * Every checkout of the repository that holds `root`: the checkout itself, each linked worktree and the main
 * checkout (the parent of the common git directory). Without git, or outside a repository, only `root`.
 */
export function repoCheckouts(root: string): string[] {
  const out = new Set<string>([realPathOf(root)]);
  for (const line of git(['worktree', 'list', '--porcelain', '-z'], root).split('\0')) {
    if (line.startsWith('worktree ')) out.add(realPathOf(line.slice('worktree '.length)));
  }
  const common = git(['rev-parse', '--path-format=absolute', '--git-common-dir'], root).trim();
  if (common !== '' && basename(common) === '.git') out.add(realPathOf(dirname(common)));
  return [...out];
}

/**
 * The importer reads and writes files that hold real people's details; none of them may sit in the git work tree,
 * in this checkout or any other worktree of the repository, nor behind a symlink or junction that leads there.
 * Compares real paths, case-insensitively on Windows.
 */
export function assertOutsideRepo(p: string, root: string = repoRoot()): void {
  const target = fold(realPathOf(p));
  for (const checkout of repoCheckouts(root)) {
    const rel = relative(fold(checkout), target);
    const inside = rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
    if (inside) throw new ImportCliError('PATH_IN_REPO');
  }
}

/** Where a batch's named report goes: %LOCALAPPDATA%\omni-import\<batch>, or ~/.local/share/omni-import/<batch>. */
export function reportDir(env: NodeJS.ProcessEnv, batchId: string): string {
  return join(env['LOCALAPPDATA'] ?? join(homedir(), '.local', 'share'), 'omni-import', batchId);
}
