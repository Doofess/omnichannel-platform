import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { assertOutsideRepo, repoRoot, reportDir } from '../src/paths.js';

const scratch = mkdtempSync(join(tmpdir(), 'omni-paths-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const git = (cwd: string, ...args: string[]): void => {
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, stdio: 'ignore' });
};
/** A throwaway repository with one commit, so a worktree can be added. */
function makeRepo(name: string): string {
  const dir = join(scratch, name);
  mkdirSync(dir);
  git(dir, 'init', '-q');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'init');
  return dir;
}

describe('paths', () => {
  it('refuses_paths_inside_the_repo', () => {
    const inside = join(repoRoot(), 'x.xlsx');
    expect(() => assertOutsideRepo(inside)).toThrow(expect.objectContaining({ code: 'PATH_IN_REPO' }));
    expect(() => assertOutsideRepo(join(repoRoot(), 'packages', '..', 'y.xlsx'))).toThrow(
      expect.objectContaining({ code: 'PATH_IN_REPO' }),
    );
    if (process.platform === 'win32') {
      expect(() => assertOutsideRepo(inside.toUpperCase())).toThrow(expect.objectContaining({ code: 'PATH_IN_REPO' }));
    }
    expect(() => assertOutsideRepo(join(tmpdir(), 'x.xlsx'))).not.toThrow();
  });

  it('a_sibling_folder_with_the_same_prefix_is_outside', () => {
    // A repository of its own in the scratch folder: the sibling of this checkout is not a fair subject, because a task
    // worktree lives under the main checkout (`.claude/worktrees/<name>`), where its sibling is inside the repository.
    const repo = makeRepo('repo-prefix');
    expect(() => assertOutsideRepo(join(`${repo}-sibling`, 'x.xlsx'), repo)).not.toThrow();
    mkdirSync(`${repo}-sibling`);
    expect(() => assertOutsideRepo(join(`${repo}-sibling`, 'x.xlsx'), repo)).not.toThrow();
    // control: the same file name inside the repository is refused
    expect(() => assertOutsideRepo(join(repo, 'x.xlsx'), repo)).toThrow(expect.objectContaining({ code: 'PATH_IN_REPO' }));
  });

  it('a_worktree_under_the_main_checkout_counts_its_sibling_as_inside', () => {
    const main = makeRepo('repo-nested');
    const wt = join(main, '.claude', 'worktrees', 'task');
    git(main, 'worktree', 'add', '-q', '-b', 'task', wt);
    // run from the nested worktree: the folder beside it is still inside the main checkout
    expect(() => assertOutsideRepo(join(`${wt}-sibling`, 'x.xlsx'), wt)).toThrow(
      expect.objectContaining({ code: 'PATH_IN_REPO' }),
    );
  });

  it('the_report_dir_is_under_local_app_data', () => {
    const id = '3f2a9c1e-7b64-4d0a-8e55-0c1d2e3f4a5b';
    expect(reportDir({ LOCALAPPDATA: 'C:\L' }, id)).toBe(join('C:\L', 'omni-import', id));
  });

  it('a_symlink_or_junction_into_the_repo_does_not_hide_it', () => {
    const repo = makeRepo('repo-link');
    const link = join(scratch, 'link-to-repo');
    symlinkSync(repo, link, 'junction');
    expect(() => assertOutsideRepo(join(link, 'people.xlsx'), repo)).toThrow(
      expect.objectContaining({ code: 'PATH_IN_REPO' }),
    );
    // a folder that does not exist yet, below the link, lands inside the repository too
    expect(() => assertOutsideRepo(join(link, 'new', 'deeper', 'people.xlsx'), repo)).toThrow(
      expect.objectContaining({ code: 'PATH_IN_REPO' }),
    );
    // the link itself, and the same names through the link's real target
    expect(() => assertOutsideRepo(link, repo)).toThrow(expect.objectContaining({ code: 'PATH_IN_REPO' }));
    // control: an unrelated new file next to them is fine, and a link to an outside folder stays outside
    const elsewhere = join(scratch, 'elsewhere');
    mkdirSync(elsewhere);
    symlinkSync(elsewhere, join(scratch, 'link-to-elsewhere'), 'junction');
    expect(() => assertOutsideRepo(join(scratch, 'link-to-elsewhere', 'new', 'x.xlsx'), repo)).not.toThrow();
    expect(() => assertOutsideRepo(join(scratch, 'x.xlsx'), repo)).not.toThrow();
  });

  it('every_checkout_of_the_repository_is_refused_from_a_worktree', () => {
    const main = makeRepo('repo-main');
    const wt = join(scratch, 'repo-worktree');
    git(main, 'worktree', 'add', '-q', '-b', 'side', wt);
    // run from the worktree, as the CLI does in a task worktree: the main checkout is inside the repository too
    expect(() => assertOutsideRepo(join(main, 'people.xlsx'), wt)).toThrow(expect.objectContaining({ code: 'PATH_IN_REPO' }));
    expect(() => assertOutsideRepo(join(wt, 'people.xlsx'), wt)).toThrow(expect.objectContaining({ code: 'PATH_IN_REPO' }));
    // a second worktree is refused as well
    const wt2 = join(scratch, 'repo-worktree-2');
    git(main, 'worktree', 'add', '-q', '-b', 'side2', wt2);
    expect(() => assertOutsideRepo(join(wt2, 'a', 'people.xlsx'), wt)).toThrow(
      expect.objectContaining({ code: 'PATH_IN_REPO' }),
    );
    // and from the main checkout, the worktree
    expect(() => assertOutsideRepo(join(wt, 'people.xlsx'), main)).toThrow(expect.objectContaining({ code: 'PATH_IN_REPO' }));
    // control: outside all of them
    expect(() => assertOutsideRepo(join(scratch, 'outside.xlsx'), wt)).not.toThrow();
    expect(realpathSync.native(scratch)).toBeTruthy();
  });

  it('a_root_outside_any_repository_checks_only_itself', () => {
    const plain = join(scratch, 'plain');
    mkdirSync(plain);
    expect(() => assertOutsideRepo(join(plain, 'x.xlsx'), plain)).toThrow(expect.objectContaining({ code: 'PATH_IN_REPO' }));
    expect(() => assertOutsideRepo(join(scratch, 'y.xlsx'), plain)).not.toThrow();
  });
});
