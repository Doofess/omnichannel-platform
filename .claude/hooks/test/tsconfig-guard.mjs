// Test utility for tsconfig-guard.test.mjs: which tracked tsconfig files declare TypeScript content mappers.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/** Repo-relative POSIX paths of the tracked `tsconfig*.json` files in `repo` that mention `contentMappers`, sorted. */
export function findContentMappers(repo) {
  const r = spawnSync('git', ['ls-files', '-z', '--', ':(glob)**/tsconfig*.json'], { cwd: repo, encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`git ls-files failed in ${repo}: ${r.stderr}`);
  return r.stdout
    .split('\0')
    .filter(Boolean)
    .filter((f) => fs.readFileSync(path.join(repo, f), 'utf8').includes('contentMappers'))
    .sort();
}
