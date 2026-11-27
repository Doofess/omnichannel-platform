import { describe, expect, it } from 'vitest';
import { sectionsFor, SECTION_ICON, SECTION_LABEL } from '../../src/renderer/app/routes';

describe('sectionsFor', () => {
  it('shows desk only with desk: true, whatever the role is called', () => {
    expect(sectionsFor('receptionist')).not.toContain('desk');
    expect(sectionsFor('manager', {})).not.toContain('desk');
    expect(sectionsFor('vice_manager', { desk: true })).toContain('desk');
    expect(sectionsFor(null, { desk: true })).toContain('desk');
  });

  it('shows staff only with staff: true, after sales', () => {
    expect(sectionsFor('manager', { sales: true })).not.toContain('staff');
    const all = sectionsFor('manager', { sales: true, desk: true, staff: true });
    expect(all).toEqual(['desk', 'activity', 'calendar', 'members', 'sales', 'staff', 'branch', 'account']);
    expect(SECTION_LABEL.staff).toBe('staff.title');
  });

  it('has one Activity section for every role, labelled tabs.activity with the bell icon (D437)', () => {
    for (const role of ['trainer', 'consultant', 'receptionist', 'manager']) expect(sectionsFor(role)).toContain('activity');
    expect(sectionsFor('trainer')).not.toContain('requests');
    expect(sectionsFor('trainer')).not.toContain('inbox');
    expect(SECTION_LABEL.activity).toBe('tabs.activity');
    expect(SECTION_ICON.activity).toBe('bell');
  });
});
