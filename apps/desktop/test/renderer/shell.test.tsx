// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Providers } from '../../src/renderer/app/Providers';
import { Shell } from '../../src/renderer/app/Shell';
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
        <Shell section="calendar" onSection={() => {}} role={role}>
          <p>content</p>
        </Shell>
      </Providers>,
    );
    const labels = [...host.querySelectorAll('nav button')].map((b) => b.textContent);
    cleanup();
    return labels;
  };

  it('shows for a receptionist and a manager, not for a trainer, a consultant or no role', () => {
    expect(navLabels('receptionist')).toContain('Home');
    expect(navLabels('manager')).toContain('Home');
    expect(navLabels('trainer')).not.toContain('Home');
    expect(navLabels('consultant')).not.toContain('Home');
    expect(navLabels(undefined)).not.toContain('Home');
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
