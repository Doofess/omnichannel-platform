// @vitest-environment jsdom
import type { TeamMember } from '@omni/api-contract';
import { afterEach, describe, expect, it } from 'vitest';
import { Providers } from '../../../src/renderer/app/Providers';
import { RoleChips } from '../../../src/renderer/staff/RoleChips';
import { TeamList } from '../../../src/renderer/branch/TeamList';
import { RoleLine, RoleWord } from '../../../src/renderer/ui/RoleWord';
import { cleanup, render } from '../helpers';

afterEach(cleanup);

const me = { language: 'en' as const, form_of_address: null };

describe('role word and role line (S08, D514)', () => {
  it('a role word draws its icon before the word', () => {
    const host = render(<RoleWord role="trainer">Trainer</RoleWord>);
    const el = host.querySelector('[data-role-word="trainer"]')!;
    expect(el.classList.contains('role-word')).toBe(true);
    const first = el.firstElementChild!;
    expect(first.tagName.toLowerCase()).toBe('svg');
    expect(first.getAttribute('aria-hidden')).toBe('true');
    expect(first.nextSibling?.textContent).toBe('Trainer');
  });

  it('an unknown role and a member draw the word alone', () => {
    for (const role of ['member', 'janitor']) {
      const host = render(<RoleWord role={role}>Word</RoleWord>);
      const el = host.querySelector(`[data-role-word="${role}"]`)!;
      expect(el.querySelector('svg')).toBeNull();
      expect(el.childNodes).toHaveLength(1);
      expect(el.textContent).toBe('Word');
      cleanup();
    }
  });

  it('the icon and its word do not break apart', () => {
    const host = render(<RoleWord role="manager">Manager</RoleWord>);
    expect(host.querySelector('[data-role-word]')!.className).toBe('role-word');
  });

  it('the icon carries no colour of its own', () => {
    const host = render(<RoleWord role="chain_admin">Admin</RoleWord>);
    const svg = host.querySelector('svg')!;
    expect(svg.getAttribute('color')).toBeNull();
    expect(svg.getAttribute('fill')).toBe('currentColor');
    expect(svg.getAttribute('style')).toBeNull();
  });

  it('a role line reads as before', () => {
    const host = render(<RoleLine roles={['trainer', 'consultant']} word={(r) => `<${r}>`} />);
    expect(host.textContent).toBe('<trainer> · <consultant>');
    expect(host.querySelectorAll('[data-role-word] svg')).toHaveLength(2);
  });

  it('a role line keeps a given separator', () => {
    const host = render(<RoleLine roles={['manager', 'trainer']} word={(r) => r} separator=" • " />);
    expect(host.textContent).toBe('manager • trainer');
  });

  it('a role chip shows its icon and keeps its word', () => {
    const host = render(
      <Providers me={me}>
        <RoleChips label="Roles" shown={['trainer', 'receptionist']} selected={['trainer']} onToggle={() => {}} />
      </Providers>,
    );
    const chips = [...host.querySelectorAll<HTMLElement>('button.chip')];
    expect(chips.map((c) => c.textContent)).toEqual(['Trainer', 'Receptionist']);
    expect(chips.every((c) => c.querySelector('[data-role-word] svg') !== null)).toBe(true);
    expect(chips.map((c) => c.dataset.role)).toEqual(['trainer', 'receptionist']);
  });

  it('the team list shows the icon for trainer and consultant', () => {
    const members = [
      { staff_id: 'S1', display_name: 'Dana Levi', roles: ['trainer', 'consultant', 'manager'], photo: null },
    ] as unknown as TeamMember[];
    const host = render(
      <Providers me={me}>
        <TeamList members={members} selectedId={null} onOpen={() => {}} />
      </Providers>,
    );
    const words = host.querySelectorAll('.tl-role [data-role-word]');
    expect([...words].map((w) => (w as HTMLElement).dataset.roleWord)).toEqual(['trainer', 'consultant']);
    expect([...words].every((w) => w.querySelector('svg') !== null)).toBe(true);
    expect(host.querySelector('.tl-role')!.textContent).toBe('Training · Consulting');
  });
});
