import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { branchEntry, showsSwitchRow, type BranchOption, type BranchOptionState } from '../src/roles.js';

/** The cases live in `branch-entry-vectors.json`, which the Android test `BranchEntryTest.kt` reads too. */
type Vector = {
  name: string;
  options: { branchId: string; state: BranchOptionState }[];
  lastBranchId: string | null;
  fallbackBranchId: string;
  fresh: boolean;
  expected: unknown;
};
const VECTORS = JSON.parse(readFileSync(new URL('./branch-entry-vectors.json', import.meta.url), 'utf8')) as Vector[];

const row = (branchId: string, state: BranchOptionState): BranchOption => ({ branchId, nameHe: null, nameEn: null, roles: ['trainer'], state });

describe('branchEntry (S03 part 2)', () => {
  it.each(VECTORS)('$name', ({ options, lastBranchId, fallbackBranchId, fresh, expected }) => {
    const got = branchEntry(
      options.map((o) => row(o.branchId, o.state)),
      { lastBranchId, fallbackBranchId, fresh },
    );
    expect(got).toEqual(expected);
  });

  it('showsSwitchRow is true for 2 listed rows of any state and false for 1', () => {
    expect(showsSwitchRow([row('a', 'usable'), row('b', 'access_off')])).toBe(true);
    expect(showsSwitchRow([row('a', 'usable')])).toBe(false);
  });
});
