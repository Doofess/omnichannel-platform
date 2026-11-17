// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Providers } from '../../../src/renderer/app/Providers';
import { PhoneSignIn } from '../../../src/renderer/auth/PhoneSignIn';
import { buttonByText, click, cleanup, flush, pasteInto, render, setNavigatorLanguage, stubMatchMedia, typeInto } from '../helpers';
import { branchLink, installAuth, okResult, problem } from './fakeAuth';

const PHONE = '+972509700001';

beforeEach(() => {
  setNavigatorLanguage('en-US');
  stubMatchMedia(() => false);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function mount(over: Record<string, unknown> = {}, link: string | null | 'fail' = null) {
  const fake = installAuth(over);
  const read = branchLink(link);
  const signedIn: string[] = [];
  const desk: unknown[] = [];
  const host = render(
    <Providers>
      <PhoneSignIn onSignedIn={(id) => signedIn.push(id)} onDesk={(p, why) => desk.push([p, why])} />
    </Providers>,
  );
  await flush(3);
  return { host, ...fake, signedIn, desk, read };
}

/** Types the number and presses the send button (the primary button, so the test does not depend on the language). */
async function sendCode(host: HTMLElement) {
  await typeInto(host.querySelector('input[type="tel"]'), '0509700001');
  await click(host.querySelector('.auth-actions .btn-primary'));
}

const boxes = (host: HTMLElement) => [...host.querySelectorAll<HTMLInputElement>('input[inputmode="numeric"]')];

describe('phone sign-in', () => {
  it('a_code_signs_in', async () => {
    setNavigatorLanguage('he-IL');
    const { host, auth, signedIn } = await mount();
    await sendCode(host);
    expect(auth.signInStart).toHaveBeenCalledWith(PHONE, 'he');
    await pasteInto(boxes(host)[0], '483920');
    expect(auth.signInVerify).toHaveBeenCalledWith('sc-1', '483920');
    expect(signedIn).toEqual(['acc-1']);
  });

  it('reception_is_offered_after_the_resend_wait', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    const resendAfter = new Date(Date.now() + 30_000).toISOString();
    const { host, desk } = await mount({ signInStart: async () => okResult({ challengeId: 'sc-1', resendAfter }) });
    await sendCode(host);
    expect(buttonByText(host, "Didn't get a code? Verify at reception")).toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(31_000);
    });
    await flush();
    const button = buttonByText(host, "Didn't get a code? Verify at reception");
    expect(button).not.toBeNull();
    await click(button);
    expect(desk).toEqual([[PHONE, 'asked']]);
  });

  it('desk_required_opens_reception_at_once', async () => {
    const { host, desk } = await mount({ signInVerify: async () => problem('DESK_SIGN_IN_REQUIRED', 403) });
    await sendCode(host);
    await pasteInto(boxes(host)[0], '483920');
    expect(desk).toEqual([[PHONE, 'required']]);
  });

  it('a_lost_verify_answer_asks_for_a_new_code', async () => {
    const { host } = await mount({ signInVerify: async () => ({ ok: false, network: true }) });
    await sendCode(host);
    await pasteInto(boxes(host)[0], '483920');
    expect(host.textContent).toContain('We could not check the code. Request a new one.');
    expect(buttonByText(host, 'Resend code')?.disabled).toBe(false);
    expect(boxes(host).filter((b) => b.value !== '').length).toBe(0);
  });

  it('a_disabled_account_spends_the_code', async () => {
    const { host, auth, signedIn } = await mount({ signInVerify: async () => problem('ACCOUNT_DISABLED', 403) });
    await sendCode(host);
    await pasteInto(boxes(host)[0], '483920');
    expect(host.querySelector('input[type="tel"]')).not.toBeNull();
    expect(boxes(host)).toHaveLength(0);
    expect(host.textContent).toContain('This account is turned off. Contact reception.');
    expect(auth.signInVerify).toHaveBeenCalledTimes(1);
    expect(signedIn).toEqual([]);
  });

  it('the_branch_whatsapp_button_shows_the_link_from_the_public_branch_read', async () => {
    const { host, read } = await mount({}, 'https://wa.me/972501234567');
    expect(read).toHaveBeenCalledWith('publicBranch', 'b1');
    const link = host.querySelector<HTMLAnchorElement>('.auth-actions a.btn-secondary');
    expect(link?.getAttribute('href')).toBe('https://wa.me/972501234567');
    expect(link?.getAttribute('target')).toBe('_blank');
  });

  it('no_whatsapp_button_and_no_error_when_the_branch_read_fails', async () => {
    const { host } = await mount({}, 'fail');
    expect(host.querySelector('.auth-actions a')).toBeNull();
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });
});
