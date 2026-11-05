import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ImportCliError } from './output.js';

/** The repository root (this file is packages/member-import/src/paths.ts). */
export function repoRoot(): string {
  return fileURLToPath(new URL('../../../', import.meta.url));
}

const fold = (p: string): string => (process.platform === 'win32' ? p.toLowerCase() : p);

/**
 * The importer reads and writes files that hold real people's details; none of them may sit in the git work tree.
 * Compares resolved paths, case-insensitively on Windows.
 */
export function assertOutsideRepo(p: string, root: string = repoRoot()): void {
  const rel = relative(fold(resolve(root)), fold(resolve(p)));
  const inside = rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
  if (inside) throw new ImportCliError('PATH_IN_REPO');
}

/** Where a batch's named report goes: %LOCALAPPDATA%\omni-import\<batch>, or ~/.local/share/omni-import/<batch>. */
export function reportDir(env: NodeJS.ProcessEnv, batchId: string): string {
  return join(env['LOCALAPPDATA'] ?? join(homedir(), '.local', 'share'), 'omni-import', batchId);
}
