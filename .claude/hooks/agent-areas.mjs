// Which folders each domain agent may edit, and who owns the rest. Node built-ins only.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { absPath, toPosix, topLevel } from './lib.mjs';

const EVERY_AREA = ['.superpowers/'];

export const AREAS = {
  android: ['apps/android/', 'packages/strings/', ...EVERY_AREA],
  desktop: ['apps/desktop/', 'packages/strings/', 'packages/client-core/', ...EVERY_AREA],
  backend: [
    'apps/api/',
    'supabase/',
    'tests/integration/',
    'packages/booking-domain/',
    'packages/api-contract/',
    'packages/api-client/',
    'packages/member-import/',
    'packages/branch-setup/',
    'packages/strings/',
    ...EVERY_AREA,
  ],
};

const OTHER_OWNER = 'worker or the main session';

const inside = (rel, prefixes) => prefixes.some((p) => rel.startsWith(p));

/** The first area whose prefixes match the repo-relative POSIX path, else `worker or the main session`. */
export function ownerOf(rel) {
  for (const [area, prefixes] of Object.entries(AREAS)) {
    if (inside(rel, prefixes.filter((p) => !EVERY_AREA.includes(p)))) return area;
  }
  return OTHER_OWNER;
}

/**
 * `abs` resolved through links: the file itself when it exists (a file link is judged by its target), otherwise its
 * nearest existing folder resolved through links plus the part below it that does not exist yet.
 */
function realFolderOf(abs) {
  let exists = false;
  try {
    fs.lstatSync(abs);
    exists = true;
  } catch {
    /* not there yet: walk up to the nearest existing folder */
  }
  if (exists) {
    try {
      return fs.realpathSync.native(abs);
    } catch {
      return null; // a dangling link: a write through it lands somewhere unknown
    }
  }
  let dir = path.dirname(abs);
  const rest = [path.basename(abs)];
  for (let i = 0; i < 64; i += 1) {
    try {
      if (fs.statSync(dir).isDirectory()) return path.join(fs.realpathSync.native(dir), ...rest);
    } catch {
      /* keep walking up */
    }
    const up = path.dirname(dir);
    if (up === dir) return abs;
    rest.unshift(path.basename(dir));
    dir = up;
  }
  return abs;
}

/** True when `abs` is inside the OS temp folder (resolved through links), where scratch files go. */
function underTemp(abs) {
  let tmp;
  try {
    tmp = fs.realpathSync.native(os.tmpdir());
  } catch {
    return false;
  }
  const rel = path.relative(tmp, abs);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

const GIT_DIR = /(^|\/)\.git(\/|$)/i;

/**
 * A deny reason when `area` may not edit `absFile`, else undefined. The file is judged against the git top level
 * of the folder that holds it (a worktree under .claude/worktrees/ is its own top level), never against cwd.
 * Fails closed: a path inside a .git folder is refused, and a path whose repo can't be found (not in a repo, git
 * missing, a walk that gave up) is allowed only under the OS temp folder, where scratch files go.
 */
export function scopeVerdict(area, absFile, cwd) {
  const prefixes = AREAS[area];
  if (!prefixes) return `Unknown agent area \`${area}\`: expected one of ${Object.keys(AREAS).join(', ')}.`;
  const abs = realFolderOf(absPath(absFile, cwd));
  if (!abs) return `\`${area}\` agent: ${toPosix(absFile)} is a link whose target can't be resolved, so the edit is refused.`;
  if (GIT_DIR.test(toPosix(abs))) {
    return `\`${area}\` agent may not edit inside a .git folder (${toPosix(abs)}): its hooks and config are shared by every worktree.`;
  }
  const top = topLevel(path.dirname(abs));
  if (!top) {
    if (underTemp(abs)) return undefined;
    return `\`${area}\` agent: cannot tell which repository holds ${toPosix(abs)} (not in a git repository, or git failed), so the edit is refused. Scratch files go under the temp folder.`;
  }
  const rel = toPosix(path.relative(fs.realpathSync.native(top), abs));
  if (!rel || rel.startsWith('../') || rel === '..' || path.isAbsolute(rel)) {
    // git placed the file in a repo whose real path doesn't contain it (a subst or mapped drive, say): refuse.
    return `\`${area}\` agent: ${toPosix(abs)} doesn't resolve inside its repository ${toPosix(top)}, so the edit is refused.`;
  }
  if (inside(rel, prefixes)) return undefined;
  return `\`${area}\` agent may edit only ${prefixes.join(', ')}. ${rel} belongs to ${ownerOf(rel)}: report it back instead of editing it.`;
}
