// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Providers } from '../../../src/renderer/app/Providers';
import { SignIn } from '../../../src/renderer/auth/SignIn';
import { buttonByText, click, cleanup, flush, pasteInto, render, setNavigatorLanguage, stubMatchMedia, typeInto } from '../helpers';
import { dana, installAuth, okResult, problem } from './fakeAuth';

const ACCOUNT = dana.accountId;
const LOCKED = 'Your PIN is locked. Sign in with a WhatsApp code.';

beforeEach(() => {
  setNavigatorLanguage('en-US');
  stubMatchMedia(() => false);
});
afterEach(cleanup);

async function mount(over: Record<string, unknown> = {}) {
  const fake = installAuth(over, [dana]);
  const done: unknown[] = [];
  const host = render(
    <Providers>
      <SignIn onSignedIn={(id, opts) => done.push([id, opts])} />
    </Providers>,
  );
  await flush(5);
  await click(host.querySelector('[data-testid="remembered-pick"]'));
  const boxes = () => [...host.querySelectorAll<HTMLInputElement>('input[inputmode="numeric"]')];
  return { host, ...fake, done, boxes };
}

describe('PIN sign-in', () => {
  it('four_digits_sign_in_once', async () => {
    const { boxes, auth, done } = await mount();
    await pasteInto(boxes()[0], '8642');
    expect(auth.pinSignIn).toHaveBeenCalledTimes(1);
    expect(auth.pinSignIn).toHaveBeenCalledWith(ACCOUNT, '8642');
    expect(done).toEqual([[ACCOUNT, { pinReset: false }]]);
  });

  it('the_pin_is_cleared_as_soon_as_it_is_sent', async () => {
    let release: (v: unknown) => void = () => {};
    const { boxes, auth } = await mount({ pinSignIn: vi.fn(() => new Promise((r) => (release = r))) });
    await pasteInto(boxes()[0], '8642');
    expect(auth.pinSignIn).toHaveBeenCalledTimes(1);
    expect(boxes().filter((b) => b.value !== '').length).toBe(0);
    release(okResult(null));
    await flush();
  });

  it('a_wrong_pin_shows_the_tries_left', async () => {
    const { host, boxes, auth } = await mount();
    auth.pinSignIn.mockResolvedValueOnce(problem('PIN_INVALID', 401, { attemptsLeft: 3 }));
    await pasteInto(boxes()[0], '8642');
    expect(host.textContent).toContain('Wrong PIN. 3 tries left.');
    auth.pinSignIn.mockResolvedValueOnce(problem('PIN_INVALID', 401, { attemptsLeft: 1 }));
    await pasteInto(boxes()[0], '9731');
    expect(host.textContent).toContain('Wrong PIN. One try left.');
    expect(host.textContent).not.toContain('tries left.');
  });

  it('no_tries_left_shows_the_lock_and_offers_a_code', async () => {
    const { host, boxes } = await mount({ pinSignIn: async () => problem('PIN_INVALID', 401, { attemptsLeft: 0 }) });
    await pasteInto(boxes()[0], '8642');
    expect(host.textContent).toContain(LOCKED);
    expect(buttonByText(host, 'Send code by WhatsApp')).not.toBeNull();
    expect(host.textContent).not.toContain('tries left');
    expect(host.textContent).not.toContain('One try left');
  });

  it('the_send_code_button_carries_the_WhatsApp_mark (D495)', async () => {
    const { host, boxes } = await mount({ pinSignIn: async () => problem('PIN_INVALID', 401, { attemptsLeft: 0 }) });
    await pasteInto(boxes()[0], '8642');
    const b = buttonByText(host, 'Send code by WhatsApp');
    expect(b).not.toBeNull();
    expect(b!.querySelector('[data-mark="whatsapp"]')).not.toBeNull();
    expect(b!.classList.contains('btn-primary')).toBe(true);
    expect(b!.classList.contains('btn-whatsapp')).toBe(false);
    expect(b!.textContent!.trim()).toBe('Send code by WhatsApp');
  });

  it('locked_pin_unlocks_with_a_code_and_opens_the_app', async () => {
    const { host, boxes, auth, done } = await mount({ pinSignIn: async () => problem('DESKTOP_CODE_REQUIRED', 401) });
    await pasteInto(boxes()[0], '8642');
    expect(host.textContent).toContain(LOCKED);
    expect(auth.quickStart).not.toHaveBeenCalled();
    await click(buttonByText(host, 'Send code by WhatsApp'));
    expect(auth.quickStart).toHaveBeenCalledWith(ACCOUNT, 'en');
    await pasteInto(host.querySelector('input[inputmode="numeric"]'), '483920');
    expect(auth.quickVerify).toHaveBeenCalledWith(ACCOUNT, 'qc-1', '483920');
    expect(done).toEqual([[ACCOUNT, { pinReset: false }]]);
  });

  it('forgot_pin_routes_to_set_pin_after_the_code', async () => {
    const { host, auth, done } = await mount();
    await click(buttonByText(host, 'Forgot your PIN?'));
    expect(auth.quickStart).toHaveBeenCalledWith(ACCOUNT, 'en');
    await pasteInto(host.querySelector('input[inputmode="numeric"]'), '483920');
    expect(auth.quickVerify).toHaveBeenCalledWith(ACCOUNT, 'qc-1', '483920');
    expect(done).toEqual([[ACCOUNT, { pinReset: true }]]);
  });

  it('a_wrong_quick_code_reads_the_plain_wrong_code', async () => {
    const { host, auth } = await mount({ quickVerify: async () => problem('CHALLENGE_INVALID', 400) });
    await click(buttonByText(host, 'Forgot your PIN?'));
    await pasteInto(host.querySelector('input[inputmode="numeric"]'), '483920');
    expect(auth.quickVerify).toHaveBeenCalled();
    expect(host.textContent).toContain('The code is wrong. Check it and try again.');
    expect(host.textContent).not.toContain('or the number is not registered');
  });

  it('a_forgotten_or_locked_pin_is_reset_through_reception', async () => {
    // D391 and D383: a person who cannot get the WhatsApp code resets the PIN by reception approval.
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    try {
      for (const how of ['forgot', 'locked'] as const) {
        const { host, boxes, auth, done } = await mount({
          pinSignIn: async () => problem('DESKTOP_CODE_REQUIRED', 401),
          deskStatus: async () => okResult({ state: 'signed_in', accountId: ACCOUNT }),
        });
        if (how === 'forgot') {
          await click(buttonByText(host, 'Forgot your PIN?'));
        } else {
          await pasteInto(boxes()[0], '8642');
          await click(buttonByText(host, 'Send code by WhatsApp'));
        }
        // D461: the first wait offers "send again"; the second code's wait offers reception.
        await act(async () => {
          vi.advanceTimersByTime(61_000);
        });
        await flush();
        expect(buttonByText(host, "Didn't get a code? Verify at reception")).toBeNull();
        await click(buttonByText(host, 'Resend code'));
        await act(async () => {
          vi.advanceTimersByTime(61_000);
        });
        await flush();
        expect({ how, starts: auth.quickStart.mock.calls.length }).toEqual({ how, starts: 2 });
        await click(buttonByText(host, "Didn't get a code? Verify at reception"));
        // A reception request needs the number; no second WhatsApp code is sent for it, and the form does not promise one.
        expect({ how, promisesCode: host.textContent?.includes("we'll send it a code") }).toEqual({ how, promisesCode: false });
        await typeInto(host.querySelector('input[type="tel"]'), '0509700001');
        await click(buttonByText(host, 'Verify at reception'));
        expect({ how, sent: auth.signInStart.mock.calls.length }).toEqual({ how, sent: 0 });
        expect({ how, opened: auth.deskOpen.mock.calls }).toEqual({ how, opened: [['+972509700001']] });
        await act(async () => {
          document.dispatchEvent(new Event('visibilitychange'));
        });
        await flush(5);
        // The approval leads to choosing a new PIN, which replaces the forgotten one and clears the lock.
        expect({ how, done }).toEqual({ how, done: [[ACCOUNT, { pinReset: true }]] });
        cleanup();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('the_quick_code_keeps_its_count_across_the_pin_screen', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    try {
      const { host, auth } = await mount();
      await click(buttonByText(host, 'Forgot your PIN?'));
      await act(async () => {
        vi.advanceTimersByTime(61_000);
      });
      await flush();
      await click(buttonByText(host, 'Resend code'));
      expect(auth.quickStart).toHaveBeenCalledTimes(2);
      await click(buttonByText(host, 'Back'));
      auth.quickStart.mockResolvedValueOnce(problem('RATE_LIMITED', 429));
      await click(buttonByText(host, 'Forgot your PIN?'));
      expect(auth.quickStart).toHaveBeenCalledTimes(3);
      expect(buttonByText(host, "Didn't get a code? Verify at reception")).not.toBeNull();
      expect(buttonByText(host, 'Resend code')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('a_refused_quick_code_after_one_code_offers_reception_at_once', async () => {
    const { host, auth } = await mount();
    await click(buttonByText(host, 'Forgot your PIN?'));
    expect(auth.quickStart).toHaveBeenCalledTimes(1);
    await click(buttonByText(host, 'Back'));
    auth.quickStart.mockResolvedValueOnce(problem('RATE_LIMITED', 429));
    await click(buttonByText(host, 'Forgot your PIN?'));
    expect(auth.quickStart).toHaveBeenCalledTimes(2);
    expect(buttonByText(host, "Didn't get a code? Verify at reception")).not.toBeNull();
    expect(buttonByText(host, 'Resend code')).toBeNull();
  });

  it('pin_not_set_goes_to_the_code_without_a_reset_flag', async () => {
    const { host, boxes, auth, done } = await mount({ pinSignIn: async () => problem('PIN_NOT_SET', 409) });
    await pasteInto(boxes()[0], '8642');
    expect(auth.quickStart).toHaveBeenCalledWith(ACCOUNT, 'en');
    await pasteInto(host.querySelector('input[inputmode="numeric"]'), '483920');
    expect(done).toEqual([[ACCOUNT, { pinReset: false }]]);
  });

  it('a_pin_unlock_refused_with_staff_access_off_returns_to_the_tiles_with_the_access_off_line', async () => {
    const { host, boxes } = await mount({ pinSignIn: async () => problem('STAFF_ACCESS_OFF', 403) });
    await pasteInto(boxes()[0], '8642');
    expect(host.textContent).toContain('Your access to this branch was turned off. Please contact the branch manager.');
    expect(host.querySelector('[data-testid="remembered-pick"]')).not.toBeNull();
  });

  it('the_access_off_line_from_a_refused_pin_clears_when_the_next_person_picks_a_tile', async () => {
    const OFF = 'Your access to this branch was turned off.';
    const { host, boxes } = await mount({ pinSignIn: async () => problem('STAFF_ACCESS_OFF', 403) });
    await pasteInto(boxes()[0], '8642');
    expect(host.textContent).toContain(OFF);
    await click(host.querySelector('[data-testid="remembered-pick"]'));
    await click(buttonByText(host, 'Back'));
    expect(host.querySelector('[data-testid="remembered-pick"]')).not.toBeNull();
    expect(host.textContent).not.toContain(OFF);
  });

  it('the_access_off_line_from_a_refused_pin_clears_on_phone_instead', async () => {
    const OFF = 'Your access to this branch was turned off.';
    const { host, boxes } = await mount({ pinSignIn: async () => problem('STAFF_ACCESS_OFF', 403) });
    await pasteInto(boxes()[0], '8642');
    await click(buttonByText(host, 'Sign in with a phone number'));
    expect(host.querySelector('input[type="tel"]')).not.toBeNull();
    expect(host.textContent).not.toContain(OFF);
  });

  it('a_pin_refused_with_branch_signed_out_shows_its_text_and_leads_to_the_code_without_a_pin_reset', async () => {
    const SIGNED_OUT = 'You were signed out of this branch. Signing in to it again takes a new WhatsApp code.';
    const { host, boxes, auth, done } = await mount({ pinSignIn: async () => problem('BRANCH_SIGNED_OUT', 403) });
    await pasteInto(boxes()[0], '8642');
    expect(host.textContent).toContain(SIGNED_OUT);
    expect(host.textContent).not.toContain(LOCKED);
    expect(auth.quickStart).not.toHaveBeenCalled();
    await click(buttonByText(host, 'Send code by WhatsApp'));
    expect(auth.quickStart).toHaveBeenCalledWith(ACCOUNT, 'en');
    await pasteInto(host.querySelector('input[inputmode="numeric"]'), '483920');
    expect(auth.quickVerify).toHaveBeenCalledWith(ACCOUNT, 'qc-1', '483920');
    expect(done).toEqual([[ACCOUNT, { pinReset: false }]]);
  });

  it('an_unknown_device_drops_to_the_phone_form', async () => {
    const { host, boxes, auth } = await mount({ pinSignIn: async () => problem('DESKTOP_DEVICE_UNKNOWN', 401) });
    auth.remembered.mockResolvedValue(okResult([]));
    await pasteInto(boxes()[0], '8642');
    expect(host.querySelector('input[type="tel"]')).not.toBeNull();
    expect(host.textContent).toContain('no longer remembers you');
  });
});
