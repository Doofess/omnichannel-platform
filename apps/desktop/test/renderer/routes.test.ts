import { describe, expect, it } from 'vitest';
import { sectionsFor, SECTION_LABEL } from '../../src/renderer/app/routes';

describe('sectionsFor', () => {
  it('shows desk only with desk: true, whatever the role is called', () => {
    expect(sectionsFor('receptionist')).not.toContain('desk');
    expect(sectionsFor('manager', {})).not.toContain('desk');
    expect(sectionsFor('vice_manager', { desk: true })).toContain('desk');
    expect(sectionsFor(null, { desk: true })).toContain('desk');
  });

  it('shows staff only with staff: true, after sales', () => {
    expect(sectionsFor('manager', { sales: true })).not.toContain('staff');
    const all = sectionsFor('manager', { requests: true, sales: true, desk: true, staff: true });
    expect(all).toEqual(['desk', 'requests', 'calendar', 'members', 'sales', 'staff', 'branch', 'inbox', 'account']);
    expect(SECTION_LABEL.staff).toBe('staff.title');
  });
});
