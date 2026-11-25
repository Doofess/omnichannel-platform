// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formFor, t } from '@omni/strings';
import { BRAND_KEY } from '../../../src/renderer/app/brand';
import { Providers } from '../../../src/renderer/app/Providers';
import { SignIn } from '../../../src/renderer/auth/SignIn';
import { buttonByText, click, cleanup, flush, render, setNavigatorLanguage, stubMatchMedia, typeInto } from '../helpers';
import { dana, installAuth, okResult, problem } from './fakeAuth';

const he = (key: Parameters<typeof t>[0]) => t(key, { lang: 'he', form: formFor(null) });

beforeEach(() => {
  setNavigatorLanguage('en-US');
  stubMatchMedia(() => false);
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
  delete document.documentElement.dataset.brand;
});

async function mount(remembered = [dana], over: Record<string, unknown> = {}) {
  const fake = installAuth(over, remembered);
  const done: unknown[] = [];
  const host = render(
    <Providers>
      <SignIn onSignedIn={(id, opts) => done.push([id, opts])} />
    </Providers>,
  );
  await flush(5);
  return { host, ...fake, done };
}

describe('sign-in', () => {
  it('with_no_remembered_user_the_phone_form_shows', async () => {
    const { host } = await mount([]);
    expect(host.querySelector('input[type="tel"]')).not.toBeNull();
    expect(host.querySelector('input[type="email"]')).toBeNull();
    expect(host.querySelector('input[type="password"]')).toBeNull();
  });

  it('the_count_survives_a_trip_to_reception', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    try {
      const { host } = await mount([], {
        signInStart: async () => okResult({ challengeId: 'sc-1', resendAfter: new Date(Date.now() + 30_000).toISOString() }),
      });
      const send = async () => {
        await typeInto(host.querySelector('input[type="tel"]'), '0509700001');
        await click(host.querySelector('.auth-actions .btn-primary'));
      };
      const wait = async (ms: number) => {
        await act(async () => {
          vi.advanceTimersByTime(ms);
        });
        await flush();
      };
      const RECEPTION = "Didn't get a code? Verify at reception";
      await send();
      await wait(31_000);
      await click(buttonByText(host, 'Resend code'));
      await wait(61_000);
      await click(buttonByText(host, RECEPTION));
      await click(buttonByText(host, 'Try a WhatsApp code again'));
      await send();
      expect(buttonByText(host, 'Resend code')).toBeNull();
      await wait(61_000);
      expect(buttonByText(host, RECEPTION)).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('a_tile_opens_the_pin_boxes', async () => {
    const { host, auth } = await mount();
    await click(host.querySelector('[data-testid="remembered-pick"]'));
    const boxes = host.querySelectorAll('input[inputmode="numeric"]');
    expect(boxes).toHaveLength(4);
    expect(auth.quickStart).not.toHaveBeenCalled();
  });

  it('the_access_off_end_reason_shows_its_line_on_the_tiles_and_keeps_the_tile', async () => {
    installAuth({}, [dana]);
    const host = render(
      <Providers>
        <SignIn notice="access_off" onSignedIn={() => {}} />
      </Providers>,
    );
    await flush(5);
    expect(host.textContent).toContain('Your access to this branch was turned off. Please contact the branch manager.');
    expect(host.querySelector('[data-testid="remembered-pick"]')).not.toBeNull();
    expect(host.querySelector('.banner-info')?.textContent).toContain('Your access to this branch was turned off.');
    expect(host.querySelector('.banner-danger')).toBeNull();
  });

  it('the_branch_signed_out_end_reason_shows_the_error_text_on_the_tiles_and_keeps_the_tile', async () => {
    installAuth({}, [dana]);
    const host = render(
      <Providers>
        <SignIn notice="branch_signed_out" onSignedIn={() => {}} />
      </Providers>,
    );
    await flush(5);
    expect(host.querySelector('.banner-info')?.textContent).toContain(
      'You were signed out of this branch. Signing in to it again takes a new WhatsApp code.',
    );
    expect(host.querySelector('.banner-danger')).toBeNull();
    expect(host.querySelector('[data-testid="remembered-pick"]')).not.toBeNull();
  });

  it('phone_instead_opens_the_phone_form', async () => {
    const { host } = await mount();
    expect(host.querySelector('input[type="tel"]')).toBeNull();
    await click(buttonByText(host, 'Sign in with a phone number'));
    expect(host.querySelector('input[type="tel"]')).not.toBeNull();
  });

  it('the remembered name picks its own direction, so a Latin name in the RTL layout does not truncate at its start', async () => {
    const { host } = await mount();
    expect(host.querySelector('.remembered-name')?.getAttribute('dir')).toBe('auto');
  });

  it('the tile shows the branch in the screen\'s language', async () => {
    const named = { ...dana, branchNameHe: 'לנדמרק', branchNameEn: 'Landmark TLV' };
    const { host } = await mount([named]);
    expect(host.querySelector('[data-testid="remembered-branch"]')?.textContent).toBe('Landmark TLV');
    expect(host.querySelector('[data-testid="remembered-branch"]')?.getAttribute('dir')).toBe('auto');
    cleanup();
    setNavigatorLanguage('he-IL');
    const he = await mount([named]);
    expect(he.host.querySelector('[data-testid="remembered-branch"]')?.textContent).toBe('לנדמרק');
    cleanup();
    const onlyEn = await mount([{ ...named, branchNameHe: null }]);
    expect(onlyEn.host.querySelector('[data-testid="remembered-branch"]')?.textContent).toBe('Landmark TLV');
    cleanup();
    const onlyHe = await mount([{ ...named, branchNameEn: null }]);
    expect(onlyHe.host.querySelector('[data-testid="remembered-branch"]')?.textContent).toBe('לנדמרק');
  });

  it('a tile without a branch shows no branch line', async () => {
    const { host } = await mount([dana]);
    expect(host.querySelector('[data-testid="remembered-branch"]')).toBeNull();
  });

  describe('the role line', () => {
    const roleOf = (host: HTMLElement) => host.querySelector('[data-testid="remembered-role"]');
    const staff = { ...dana, staffRoles: ['manager', 'trainer'], formOfAddress: 'masculine' as const };

    it('shows the highest role when none is stored, in English', async () => {
      const { host } = await mount([staff]);
      expect(roleOf(host)?.textContent).toBe('Branch manager');
      expect(roleOf(host)?.getAttribute('dir')).toBe('auto');
    });

    it('the role line shows the role icon before the word', async () => {
      const { host } = await mount([staff]);
      expect(roleOf(host)?.querySelector('[data-role-word] > svg')).not.toBeNull();
    });

    it('the role word wraps inside the narrow tile', async () => {
      const { host } = await mount([staff]);
      expect(roleOf(host)?.querySelector('[data-role-word]')?.classList.contains('role-word-wrap')).toBe(true);
    });

    it('the stored acting role wins while it is still held', async () => {
      window.localStorage.setItem('omni.actingRole.acc-dana', 'trainer');
      const { host } = await mount([staff]);
      expect(roleOf(host)?.textContent).toBe('Trainer');
    });

    it('a tile shows the role last used at its last-used branch', async () => {
      window.localStorage.setItem('omni.actingRole.acc-dana.b1', 'manager');
      window.localStorage.setItem('omni.actingRole.acc-dana.b2', 'trainer');
      const { host } = await mount([{ ...staff, lastBranchId: 'b2' }]);
      expect(roleOf(host)?.textContent).toBe('Trainer');
    });

    it('a stored role no longer held gives the highest', async () => {
      window.localStorage.setItem('omni.actingRole.acc-dana', 'consultant');
      const { host } = await mount([staff]);
      expect(roleOf(host)?.textContent).toBe('Branch manager');
    });

    it('follows the person form of address in Hebrew', async () => {
      setNavigatorLanguage('he-IL');
      const fem = await mount([{ ...staff, formOfAddress: 'feminine' as const }]);
      expect(roleOf(fem.host)?.textContent).toBe('מנהלת סניף');
      cleanup();
      const masc = await mount([staff]);
      expect(roleOf(masc.host)?.textContent).toBe('מנהל סניף');
      cleanup();
      const slash = await mount([{ ...staff, formOfAddress: null }]);
      expect(roleOf(slash.host)?.textContent).toBe('מנהל/ת סניף');
    });

    it('shows no role line without staff roles', async () => {
      const { host } = await mount([dana]);
      expect(roleOf(host)).toBeNull();
    });
  });

  it('x asks for confirmation before forgetting', async () => {
    const { host, auth } = await mount();
    expect(host.querySelector('[data-testid="remembered-forget"] svg')?.getAttribute('data-icon')).toBe('x');
    await click(host.querySelector('[data-testid="remembered-forget"]'));
    expect(auth.forget).not.toHaveBeenCalled();
    await click(buttonByText(host, 'Remove'));
    expect(auth.forget).toHaveBeenCalledWith('acc-dana');
  });

  it('an unknown device removes the user and returns to the phone form', async () => {
    const calls: number[] = [];
    const { host, auth } = await mount([dana], {
      quickStart: async () => problem('DESKTOP_DEVICE_UNKNOWN', 401),
    });
    auth.remembered.mockImplementation(async () => {
      calls.push(1);
      return okResult([]);
    });
    await click(host.querySelector('[data-testid="remembered-pick"]'));
    await click(buttonByText(host, 'Forgot your PIN?'));
    expect(auth.quickStart).toHaveBeenCalled();
    expect(calls.length).toBeGreaterThan(0);
    expect(host.querySelector('input[type="tel"]')).not.toBeNull();
    expect(host.textContent).toContain('no longer remembers you');
  });

  it('without the brand key the page shows the GymBro logo on a GymBro document', async () => {
    const { host } = await mount();
    const logo = host.querySelector('.auth-wordmark');
    expect(logo?.tagName).toBe('IMG');
    expect(logo?.getAttribute('alt')).toBe('GymBro');
    // A picture in Electron can be dragged out as a file; the logo is not something to take away.
    expect(logo?.getAttribute('draggable')).toBe('false');
    expect(document.documentElement.dataset.brand).toBe('gymbro');
  });

  it('with the brand key there is no name and the document is golds', async () => {
    window.localStorage.setItem(BRAND_KEY, 'golds');
    const { host } = await mount();
    expect(host.querySelector('.auth-wordmark')).toBeNull();
    expect(document.documentElement.dataset.brand).toBe('golds');
  });

  it('the number form has the legal sentence with the two links, in English', async () => {
    const { host } = await mount([]);
    const links = [...host.querySelectorAll<HTMLAnchorElement>('.auth-legal a')];
    expect(links.map((a) => a.textContent)).toEqual(['Terms of use', 'Privacy policy']);
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['https://bookandry.com/terms', 'https://bookandry.com/privacy']);
    expect(links.every((a) => a.target === '_blank' && a.rel === 'noreferrer')).toBe(true);
    expect(host.querySelector('.auth-legal')?.textContent).toBe('By continuing you agree to the Terms of use and the Privacy policy.');
  });

  it('the number form has the legal sentence in Hebrew, linking only the two names', async () => {
    setNavigatorLanguage('he-IL');
    const { host } = await mount([]);
    const links = [...host.querySelectorAll<HTMLAnchorElement>('.auth-legal a')];
    expect(links.map((a) => a.textContent)).toEqual([he('legal.terms'), he('legal.privacy')]);
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['https://bookandry.com/terms', 'https://bookandry.com/privacy']);
    const text = host.querySelector('.auth-legal')!.textContent!;
    expect(text.endsWith('.')).toBe(true);
    expect(text).toContain(`ל${he('legal.terms')} ול${he('legal.privacy')}`);
  });

  it('the remembered-people page and the PIN page have no legal line', async () => {
    const { host } = await mount();
    expect(host.querySelector('.auth-legal')).toBeNull();
    await click(host.querySelector('[data-testid="remembered-pick"]'));
    expect(host.querySelectorAll('input[inputmode="numeric"]')).toHaveLength(4);
    expect(host.querySelector('.auth-legal')).toBeNull();
  });
});
