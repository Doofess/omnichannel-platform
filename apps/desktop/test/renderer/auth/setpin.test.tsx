// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Providers } from '../../../src/renderer/app/Providers';
import { SetPin } from '../../../src/renderer/auth/SetPin';
import { buttonByText, click, cleanup, flush, pasteInto, render, setNavigatorLanguage, stubMatchMedia } from '../helpers';
import { installAuth, problem } from './fakeAuth';

const ACCOUNT = 'acc-dana';
const PIN = '8642';
const OTHER = '9731';
const CODE = '483920';

beforeEach(() => {
  setNavigatorLanguage('en-US');
  stubMatchMedia(() => false);
});
afterEach(cleanup);

async function mount(over: Record<string, unknown> = {}) {
  const fake = installAuth(over);
  const onDone = vi.fn();
  const onSignOut = vi.fn();
  const host = render(
    <QueryClientProvider client={new QueryClient()}>
      <Providers>
        <SetPin accountId={ACCOUNT} onDone={onDone} onSignOut={onSignOut} />
      </Providers>
    </QueryClientProvider>,
  );
  await flush(3);
  const boxes = () => [...host.querySelectorAll<HTMLInputElement>('input')];
  const enter = async (digits: string) => pasteInto(boxes()[0], digits);
  return { host, ...fake, onDone, onSignOut, boxes, enter };
}

const buttons = (host: HTMLElement) => [...host.querySelectorAll('button')].map((b) => b.textContent);

describe('set PIN', () => {
  it('two_matching_pins_save_once_and_finish', async () => {
    const { host, auth, onDone, enter, boxes } = await mount();
    expect(boxes().every((b) => b.type === 'password')).toBe(true);
    await enter(PIN);
    expect(host.textContent).toContain('Type the PIN again');
    expect(auth.setPin).not.toHaveBeenCalled();
    await enter(PIN);
    expect(auth.setPin).toHaveBeenCalledTimes(1);
    expect(auth.setPin).toHaveBeenCalledWith(PIN);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('different_pins_ask_again', async () => {
    const { host, auth, onDone, enter, boxes } = await mount();
    await enter(PIN);
    await enter(OTHER);
    expect(auth.setPin).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
    expect(boxes().map((b) => b.value)).toEqual(['', '', '', '']);
    expect(host.textContent).toContain('The two PINs are different. Try again.');
    expect(host.textContent).not.toContain('Type the PIN again');
  });

  it('a_too_simple_pin_asks_for_another', async () => {
    const { host, auth, onDone, enter, boxes } = await mount();
    auth.setPin.mockResolvedValueOnce(problem('PIN_TOO_SIMPLE', 422));
    await enter(PIN);
    await enter(PIN);
    expect(host.textContent).toContain('This PIN is too simple');
    expect(boxes().map((b) => b.value)).toEqual(['', '', '', '']);
    expect(host.textContent).not.toContain('Type the PIN again');
    await enter(OTHER);
    await enter(OTHER);
    expect(auth.setPin).toHaveBeenCalledTimes(2);
    expect(auth.setPin).toHaveBeenLastCalledWith(OTHER);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('set_pin_past_ten_minutes_asks_for_a_new_code_and_saves', async () => {
    const { host, auth, onDone, enter, boxes } = await mount();
    auth.setPin.mockResolvedValueOnce(problem('DESKTOP_CODE_REQUIRED', 401));
    await enter(PIN);
    await enter(PIN);
    expect(host.textContent).toContain('Too much time has passed');
    expect(boxes()).toHaveLength(0);
    expect(auth.quickStart).not.toHaveBeenCalled();
    await click(buttonByText(host, 'Send code by WhatsApp'));
    expect(auth.quickStart).toHaveBeenCalledWith(ACCOUNT, 'en');
    await pasteInto(boxes()[0], CODE);
    expect(auth.quickVerify).toHaveBeenCalledWith(ACCOUNT, 'qc-1', CODE);
    expect(boxes()).toHaveLength(4);
    expect(boxes().map((b) => b.value)).toEqual(['', '', '', '']);
    expect(auth.setPin).toHaveBeenCalledTimes(1);
    expect(onDone).not.toHaveBeenCalled();
    await enter(PIN);
    await enter(PIN);
    expect(auth.setPin.mock.calls).toEqual([[PIN], [PIN]]);
    expect(auth.quickVerify.mock.invocationCallOrder[0]).toBeGreaterThan(auth.setPin.mock.invocationCallOrder[0]!);
    expect(auth.quickVerify.mock.invocationCallOrder[0]).toBeLessThan(auth.setPin.mock.invocationCallOrder[1]!);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('the_send_code_button_carries_the_WhatsApp_mark (D495)', async () => {
    const { host, auth, enter } = await mount();
    auth.setPin.mockResolvedValueOnce(problem('DESKTOP_CODE_REQUIRED', 401));
    await enter(PIN);
    await enter(PIN);
    const b = buttonByText(host, 'Send code by WhatsApp');
    expect(b).not.toBeNull();
    expect(b!.querySelector('[data-mark="whatsapp"]')).not.toBeNull();
    expect(b!.classList.contains('btn-primary')).toBe(true);
    expect(b!.classList.contains('btn-whatsapp')).toBe(false);
    expect(b!.textContent!.trim()).toBe('Send code by WhatsApp');
  });

  it('a_wrong_code_before_a_pin_reads_the_plain_wrong_code', async () => {
    const { host, auth, enter, boxes } = await mount({ quickVerify: async () => problem('CHALLENGE_INVALID', 400) });
    auth.setPin.mockResolvedValueOnce(problem('DESKTOP_CODE_REQUIRED', 401));
    await enter(PIN);
    await enter(PIN);
    await click(buttonByText(host, 'Send code by WhatsApp'));
    await pasteInto(boxes()[0], CODE);
    expect(auth.quickVerify).toHaveBeenCalled();
    expect(host.textContent).toContain('The code is wrong. Check it and try again.');
    expect(host.textContent).not.toContain('or the number is not registered');
  });

  it('the_code_before_a_pin_keeps_resend_and_offers_no_reception', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    try {
      const { host, auth, enter } = await mount();
      auth.setPin.mockResolvedValueOnce(problem('DESKTOP_CODE_REQUIRED', 401));
      await enter(PIN);
      await enter(PIN);
      await click(buttonByText(host, 'Send code by WhatsApp'));
      for (let i = 0; i < 2; i++) {
        await act(async () => {
          vi.advanceTimersByTime(61_000);
        });
        await flush();
        await click(buttonByText(host, 'Resend code'));
      }
      expect(auth.quickStart).toHaveBeenCalledTimes(3);
      await act(async () => {
        vi.advanceTimersByTime(61_000);
      });
      await flush();
      expect(buttonByText(host, 'Resend code')?.disabled).toBe(false);
      expect(buttonByText(host, "Didn't get a code? Verify at reception")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('an_unknown_device_offers_only_sign_out', async () => {
    const { host, auth, onSignOut, enter, boxes } = await mount();
    auth.setPin.mockResolvedValueOnce(problem('DESKTOP_DEVICE_UNKNOWN', 401));
    await enter(PIN);
    await enter(PIN);
    expect(host.textContent).toContain('This computer no longer remembers you');
    expect(boxes()).toHaveLength(0);
    expect(buttons(host)).toEqual(['Sign out']);
    await click(buttonByText(host, 'Sign out'));
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });

  it('the_screen_cannot_be_skipped', async () => {
    const { host, onDone } = await mount();
    expect(buttons(host)).toEqual(['Sign out']);
    expect(onDone).not.toHaveBeenCalled();
  });
});
