import type { Me } from '@omni/api-contract';
import { describe, expect, it } from 'vitest';
import { rolesAt } from '../src/roles.js';

const meWith = (extra: Record<string, unknown>): Me =>
  ({ branches: [{ branch_id: 'b1', admission: 'admitted', staff_roles: ['trainer'], ...extra }] }) as unknown as Me;

describe('rolesAt', () => {
  it('rolesAt drops staff roles where staff_phone_ok is false and keeps member', () => {
    expect(rolesAt(meWith({ staff_phone_ok: false }), 'b1')).toEqual(['member']);
  });
  it('absent staff_phone_ok keeps them', () => {
    expect(rolesAt(meWith({}), 'b1')).toEqual(['member', 'trainer']);
    expect(rolesAt(meWith({ staff_phone_ok: true }), 'b1')).toEqual(['member', 'trainer']);
  });
});
