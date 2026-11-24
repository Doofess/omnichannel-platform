import { readFileSync } from 'node:fs';
import { Me } from '@omni/api-contract';
import { describe, expect, it } from 'vitest';
import { branchOptions } from '../src/roles.js';

/**
 * The cases live in `branch-option-vectors.json`, which the Android test `BranchOptionsTest.kt` reads too: the two
 * helpers (this one and `BranchOptions.kt`) must give the same answer for every input, so a new case goes in that file.
 */
type Vector = {
  name: string;
  staffOnly: boolean;
  me: unknown;
  expected: { branchId: string; roles: string[]; state: string }[];
};
const VECTORS = JSON.parse(readFileSync(new URL('./branch-option-vectors.json', import.meta.url), 'utf8')) as Vector[];

describe('branchOptions (S03 part 2)', () => {
  it('has_the_shared_cases', () => {
    expect(VECTORS.length).toBeGreaterThanOrEqual(10);
  });

  it.each(VECTORS)('$name', ({ staffOnly, me, expected }) => {
    const parsed = Me.parse(me);
    const got = branchOptions(parsed, { staffOnly }).map((o) => ({ branchId: o.branchId, roles: o.roles, state: o.state }));
    expect(got).toEqual(expected);
  });

  it('carries the branch names as sent, null when absent', () => {
    const parsed = Me.parse(VECTORS[0]!.me);
    const [row] = branchOptions(parsed, { staffOnly: false });
    expect(row).toMatchObject({ nameHe: 'א', nameEn: 'A' });
    const bare = Me.parse(VECTORS[1]!.me);
    expect(branchOptions(bare, { staffOnly: false })[0]).toMatchObject({ nameHe: null, nameEn: null });
  });
});
