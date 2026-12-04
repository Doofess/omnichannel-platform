// Which paths each roster agent may edit (spec #251, Roster), and who owns the rest. Node built-ins only.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { absPath, pathKey, realPathOf, toPosix, topLevel } from './lib.mjs';

// An entry ending in `/` is a folder, one of the two rules below is a rule, and any other entry is one file.
// FILE_MANIFEST.json lists files from every area, so any writer may regenerate it (scripts/update-manifest.mjs).
const EVERY_AREA = ['FILE_MANIFEST.json'];
// Root config and instruction files: any file at the repo root that another area doesn't name.
const ROOT_FILES = 'root files';
// The scout keeps research as dated notes only, so it can't rewrite the standing research docs beside them.
const DATED_NOTES = 'docs/research/YYYY-MM-DD-<name>.md';
const DATED_NOTE = /^docs\/research\/\d{4}-\d{2}-\d{2}-[^/]+\.md$/;

// The four builders split by language (owner's amendment to #251, 2026-12-01), so none loads both the Kotlin and the
// TypeScript server; `database` uses the Postgres one beside the TypeScript one for its tests (lead's ruling on #269).
export const AREAS = {
  android: ['apps/android/', ...EVERY_AREA],
  windows: ['apps/desktop/', 'packages/client-core/', 'packages/strings/', ...EVERY_AREA],
  api: [
    'apps/api/',
    'packages/booking-domain/',
    'packages/api-contract/',
    'packages/api-client/',
    'packages/member-import/',
    'packages/branch-setup/',
    ...EVERY_AREA,
  ],
  // All of tests/integration/: the database tests and their package.json and tsconfig.json (lead's ruling on #267).
  database: ['supabase/', 'tests/integration/', ...EVERY_AREA],
  'docs-writer': ['docs/', 'GLOSSARY.md', 'README.md', ...EVERY_AREA],
  'setup-writer': ['.claude/', 'scripts/', '.github/', 'deploy/', ROOT_FILES, ...EVERY_AREA],
  scout: [DATED_NOTES, ...EVERY_AREA],
};

// Root files some area names one by one (README.md, GLOSSARY.md), which ROOT_FILES leaves to that area.
const NAMED_ROOT_FILES = new Set(
  Object.values(AREAS)
    .flat()
    .filter((e) => !e.includes('/') && e !== ROOT_FILES && !EVERY_AREA.includes(e)),
);

/**
 * Generated output a role may write inside another role's area, and nothing else there; it belongs to the role whose
 * generator writes it, so the area around it (apps/android/) may not edit it. Exactly two (owner's amendment to #251):
 * `windows` runs `strings:kotlin`, which writes one file (packages/strings/scripts/generate-kotlin.ts, OUT; the files
 * beside it are hand-written), and `api` runs `openapi:kotlin`, which writes the model folder (scripts/openapi/kotlin.mjs,
 * OUT); `openapi:generate` writes packages/api-contract/openapi.json, inside `api`'s own area.
 */
export const GENERATED = {
  windows: { what: "the Kotlin strings generator's output", paths: ['apps/android/app/src/main/kotlin/dev/omni/pilot/strings/Generated.kt'] },
  api: { what: "the OpenAPI generators' output", paths: ['apps/android/app/src/main/kotlin/dev/omni/pilot/api/model/'] },
};

const OTHER_OWNER = 'the lead';

function matches(rel, entry) {
  if (entry === ROOT_FILES) return !rel.includes('/') && !NAMED_ROOT_FILES.has(rel);
  if (entry === DATED_NOTES) return DATED_NOTE.test(rel);
  return entry.endsWith('/') ? rel.startsWith(entry) : rel === entry;
}
const inside = (rel, entries) => entries.some((e) => matches(rel, e));

/** The role whose generator writes the repo-relative POSIX path, else undefined. */
const generatorOf = (rel) => Object.keys(GENERATED).find((area) => inside(rel, GENERATED[area].paths));

/** The generating role for generated output, else the first area whose own paths match, else `the lead`. */
export function ownerOf(rel) {
  const generator = generatorOf(rel);
  if (generator) return generator;
  for (const [area, entries] of Object.entries(AREAS)) {
    if (inside(rel, entries.filter((e) => !EVERY_AREA.includes(e)))) return area;
  }
  return OTHER_OWNER;
}

/** Whether `area` (a key of AREAS) may write the repo-relative POSIX path `rel`; false for an unknown area. */
export function inArea(area, rel) {
  if (!Object.hasOwn(AREAS, area)) return false;
  // Guard reason (owner's amendment to #251): generated output is rewritten by its generator, so a hand edit there is
  // lost on the next run, even inside the editor's own folder; only the generator's owner may write it.
  const generator = generatorOf(rel);
  return generator ? generator === area : inside(rel, AREAS[area]);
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

/** The paths `area` may edit, as the deny reason lists them. */
function describeArea(area) {
  // Each own folder names the other roles' generated output inside it, which it excludes.
  const own = AREAS[area]
    .map((entry) => {
      const others = Object.entries(GENERATED).filter(([role, g]) => role !== area && g.paths.some((p) => matches(p, entry)));
      return others.length ? `${entry} (except ${others.map(([role, g]) => `${g.paths.join(', ')}, ${role}'s`).join('; ')})` : entry;
    })
    .join(', ');
  const gen = GENERATED[area];
  return gen ? `${own}, and outside them only ${gen.what} (${gen.paths.join(', ')})` : own;
}

/**
 * A deny reason when `area` may not edit `absFile`, else undefined. The file is judged against the git top level
 * of the folder that holds it (a worktree under .claude/worktrees/ is its own top level), and that must be the
 * agent's own worktree: the repo holding `cwd`.
 * Fails closed: a path inside a .git folder is refused, and a path whose repo can't be found (not in a repo, git
 * missing, a walk that gave up) is allowed only under the OS temp folder, where scratch files go.
 */
export function scopeVerdict(area, absFile, cwd) {
  const entries = Object.hasOwn(AREAS, area) ? AREAS[area] : undefined;
  if (!entries) return `Unknown agent area \`${area}\`: expected one of ${Object.keys(AREAS).join(', ')}.`;
  const abs = realPathOf(absPath(absFile, cwd));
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
  // Guard reason (owner, 2026-12-01): the main checkout, the lead's worktree and sibling writers' worktrees hold other
  // people's work, so a writer edits only the worktree it was started in (its cwd's repo); without one, it edits none.
  const own = cwd ? topLevel(absPath(cwd)) : null;
  if (!own || pathKey(own) !== pathKey(top)) {
    return `\`${area}\` agent: ${toPosix(abs)} is outside your own worktree (${own ? toPosix(own) : 'none found from your working folder'}); edit only the worktree you were started in, and put scratch files under the temp folder.`;
  }
  if (inArea(area, rel)) return undefined;
  return `\`${area}\` agent may edit only ${describeArea(area)}. ${rel} belongs to ${ownerOf(rel)}: report it back instead of editing it.`;
}
