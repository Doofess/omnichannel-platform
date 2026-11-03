import { describe, expect, it } from 'vitest';

// D335: a gate follows the acting role's permissions, never its name. This fails on a comparison with one of the
// listed role names outside the allowlist; it matches comparison shapes, not bare names (the plan's "Role names").
const SOURCES = import.meta.glob<string>(['../../src/renderer/**/*.{ts,tsx}', '../../src/main/**/*.{ts,tsx}'], { query: '?raw', import: 'default', eager: true });
const PREFIX = '../../src/';
const NAMES = ['manager', 'receptionist', 'vice_manager', 'fitness_manager', 'area_manager', 'chain_admin'];
const alt = NAMES.join('|');
const SHAPES = [new RegExp(`(===|!==)[ ]*'(${alt})'`), new RegExp(`'(${alt})'[ ]*(===|!==)`), new RegExp(`[.]includes[(][ ]*'(${alt})'`), new RegExp(`case[ ]+'(${alt})'[ ]*:`)];

/** Files allowed a comparison, each with the reason. Nothing that gates behaviour belongs here. */
const ALLOWLIST: Record<string, string> = {
  'renderer/branch/StaffCard.tsx': "compares the CardViewer label 'manager' that BranchPage derives from isManagerFamily (ruling 2), not a role",
  'renderer/branch/BranchDialogs.tsx': "maps the CardViewer label 'manager' to the card editor's mode (ruling 2), not a role",
  'renderer/branch/CardEditorDialog.tsx': "compares the editor's own mode label 'manager' (ruling 2), not a role",
};

describe('role names (D335)', () => {
  it('no source file gates on a role name outside the allowlist', () => {
    expect(Object.keys(SOURCES).length).toBeGreaterThan(100);
    const found: string[] = [];
    for (const [path, source] of Object.entries(SOURCES)) {
      const rel = path.slice(PREFIX.length);
      if (rel in ALLOWLIST) continue;
      source.split(String.fromCharCode(10)).forEach((line, n) => {
        if (SHAPES.some((re) => re.test(line))) found.push(`${rel}:${n + 1}: ${line.trim()}`);
      });
    }
    expect(found).toEqual([]);
  });

  it('keeps a reason for every allowlist entry', () => {
    for (const [file, reason] of Object.entries(ALLOWLIST)) {
      expect(reason.length).toBeGreaterThan(10);
      expect(Object.keys(SOURCES)).toContain(PREFIX + file);
    }
  });
});
