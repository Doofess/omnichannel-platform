import { describe, expect, it } from 'vitest';
import { STAFF_ORDER } from '@omni/client-core/roles';
import { MIRRORS_IN_RTL } from '../../../src/renderer/ui/Icon';
import { roleIcon } from '../../../src/renderer/ui/roleIcon';

describe('roleIcon', () => {
  it.each([
    ['trainer', 'barbell'], ['consultant', 'clipboard-text'], ['receptionist', 'waiter'], ['manager', 'briefcase'],
    ['vice_manager', 'shield-check'], ['fitness_manager', 'medal'], ['area_manager', 'globe-hemisphere-east'], ['chain_admin', 'crown'],
  ])('%s has the icon %s', (role, icon) => expect(roleIcon(role)).toBe(icon));
  it('every staff role has an icon', () => { for (const r of STAFF_ORDER) expect(roleIcon(r)).not.toBeNull(); });
  it('a member and an unknown word have none', () => {
    expect(roleIcon('member')).toBeNull();
    expect(roleIcon('janitor')).toBeNull();
    expect(roleIcon('')).toBeNull();
  });
  it('no role icon mirrors in right-to-left', () => { for (const r of STAFF_ORDER) expect(MIRRORS_IN_RTL.has(roleIcon(r)!)).toBe(false); });
});
