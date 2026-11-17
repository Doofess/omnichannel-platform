// @vitest-environment jsdom
import { powersOf } from './powers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Providers } from '../../src/renderer/app/Providers';
import { Shell } from '../../src/renderer/app/Shell';
import { SECTION_ICON, sectionsFor } from '../../src/renderer/app/routes';
import { useOpenMember } from '../../src/renderer/app/openMember';
import { cleanup, installBridge, render, setNavigatorLanguage, stubMatchMedia } from './helpers';

const he = { language: 'he' as const, form_of_address: 'feminine' as const };
const en = { language: 'en' as const, form_of_address: null };

function shell(me: typeof he | typeof en | undefined, unread = 0) {
  return render(
    <Providers me={me}>
      <Shell section="calendar" onSection={() => {}} unread={unread}>
        <p>content</p>
      </Shell>
    </Providers>,
  );
}

beforeEach(() => {
  installBridge();
  stubMatchMedia(() => false);
});
afterEach(cleanup);

describe('shell layout', () => {
  it('Hebrew puts the sidebar on the right', () => {
    const host = shell(he);
    expect(document.documentElement.dir).toBe('rtl');
    expect(document.documentElement.lang).toBe('he');
    const root = host.querySelector('.shell')!;
    // Row direction follows `dir`: the first flex child sits on the right in rtl, so no `order` override may exist.
    expect(root.firstElementChild?.classList.contains('sidebar')).toBe(true);
    expect(root.querySelector('.sidebar')?.getAttribute('style') ?? '').not.toContain('order');
    expect(host.textContent).toContain('יומן');
  });

  it('English puts it on the left', () => {
    const host = shell(en);
    expect(document.documentElement.dir).toBe('ltr');
    expect(document.documentElement.lang).toBe('en');
    expect(host.querySelector('.shell')?.firstElementChild?.classList.contains('sidebar')).toBe(true);
    expect(host.textContent).toContain('Calendar');
  });

  it('before sign-in the OS locale decides', () => {
    setNavigatorLanguage('he-IL');
    shell(undefined);
    expect(document.documentElement.dir).toBe('rtl');
    cleanup();
    setNavigatorLanguage('en-US');
    shell(undefined);
    expect(document.documentElement.dir).toBe('ltr');
  });

  it('unread badge shows the count', () => {
    const host = shell(en, 3);
    const badge = host.querySelector('.badge');
    expect(badge?.textContent).toBe('3');
    expect(badge?.getAttribute('aria-label')).toBe('3 unread');
  });

  it('no badge at zero and a cap at 99', () => {
    expect(shell(en, 0).querySelector('.badge')).toBeNull();
    cleanup();
    expect(shell(en, 150).querySelector('.badge')?.textContent).toBe('99+');
  });

  it('marks the current section', () => {
    const host = shell(en);
    expect(host.querySelector('[aria-current="page"]')?.textContent).toContain('Calendar');
  });
});

describe('desk section', () => {
  const navLabels = (role: 'receptionist' | 'manager' | 'trainer' | 'consultant' | null | undefined) => {
    const host = render(
      <Providers me={en}>
        <Shell section="calendar" onSection={() => {}} role={role} desk={powersOf(role).deskVerify}>
          <p>content</p>
        </Shell>
      </Providers>,
    );
    const labels = [...host.querySelectorAll('nav button')].map((b) => b.textContent);
    cleanup();
    return labels;
  };

  it('every_menu_item_has_its_section_icon_before_the_label_D437', () => {
    const host = render(
      <Providers me={en}>
        <Shell section="calendar" onSection={() => {}} role="manager" desk requests sales staff>
          <p>content</p>
        </Shell>
      </Providers>,
    );
    const items = [...host.querySelectorAll('nav button')];
    const wanted = sectionsFor("manager", { requests: true, sales: true, desk: true, staff: true });
    expect(items).toHaveLength(wanted.length);
    items.forEach((b, i) => {
      expect(b.firstElementChild?.getAttribute('data-icon')).toBe(SECTION_ICON[wanted[i]!]);
      expect(b.firstElementChild?.nextElementSibling?.className).toBe('nav-label');
    });
    cleanup();
  });

  it('the_calendar_entry_shows_a_calendar_page_with_todays_day_and_no_other_entry_does', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-17T23:30:00Z')); // the 18th in Israel
    const host = render(
      <Providers me={en}>
        <Shell section="desk" onSection={() => {}} role="manager" desk requests sales staff>
          <p>content</p>
        </Shell>
      </Providers>,
    );
    const marked = [...host.querySelectorAll('nav button svg[data-day]')];
    expect(marked).toHaveLength(1);
    expect(marked[0]!.getAttribute('data-icon')).toBe('calendar-blank');
    expect(marked[0]!.getAttribute('data-day')).toBe('18');
    expect(marked[0]!.closest('button')!.querySelector('.nav-label')?.textContent).toBe('Calendar');
    vi.useRealTimers();
    cleanup();
  });

  it('shows for a receptionist and a manager, not for a trainer, a consultant or no role', () => {
    expect(navLabels('receptionist')).toContain('Home');
    expect(navLabels('manager')).toContain('Home');
    expect(navLabels('trainer')).not.toContain('Home');
    expect(navLabels('consultant')).not.toContain('Home');
    expect(navLabels(undefined)).not.toContain('Home');
  });

  it("every role's sidebar lists Members and Branch in that order", () => {
    for (const role of ['receptionist', 'manager', 'trainer', 'consultant'] as const) {
      const labels = navLabels(role);
      expect(labels.indexOf('Members')).toBeGreaterThan(labels.indexOf('Calendar'));
      expect(labels.indexOf('Branch')).toBe(labels.indexOf('Members') + 1);
    }
  });

  it('the receptionist still has the desk first', () => {
    expect(navLabels('receptionist')[0]).toBe('Home');
  });

  it('openMember switches to the Members section with that member', () => {
    const onSection = vi.fn();
    const onOpenMember = vi.fn();
    function Opener() {
      const open = useOpenMember();
      return <button onClick={() => open('m1')}>go</button>;
    }
    const host = render(
      <Providers me={en}>
        <Shell section="calendar" onSection={onSection} onOpenMember={onOpenMember}>
          <Opener />
        </Shell>
      </Providers>,
    );
    host.querySelector<HTMLButtonElement>('main button')!.click();
    expect(onSection).toHaveBeenCalledWith('members');
    expect(onOpenMember).toHaveBeenCalledWith('m1');
  });
});

describe('theme', () => {
  it('follows the OS and tells the title bar', () => {
    const { setTitleBarTheme } = installBridge();
    stubMatchMedia((q) => q.includes('dark'));
    shell(en);
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(setTitleBarTheme).toHaveBeenCalledWith('dark');
  });

  it('an Account preference beats the OS', () => {
    const { setTitleBarTheme } = installBridge();
    stubMatchMedia((q) => q.includes('dark'));
    render(
      <Providers me={en} themePreference="light">
        <p>x</p>
      </Providers>,
    );
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(setTitleBarTheme).toHaveBeenLastCalledWith('light');
  });
});
