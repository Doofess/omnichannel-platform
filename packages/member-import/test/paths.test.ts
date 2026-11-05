import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { assertOutsideRepo, repoRoot, reportDir } from '../src/paths.js';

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
    expect(() => assertOutsideRepo(join(`${repoRoot().replace(/[\\/]+$/, '')}-sibling`, 'x.xlsx'))).not.toThrow();
  });

  it('the_report_dir_is_under_local_app_data', () => {
    const id = '3f2a9c1e-7b64-4d0a-8e55-0c1d2e3f4a5b';
    expect(reportDir({ LOCALAPPDATA: 'C:\L' }, id)).toBe(join('C:\L', 'omni-import', id));
  });
});
