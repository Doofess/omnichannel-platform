// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Providers } from '../../../src/renderer/app/Providers';
import { SignIn } from '../../../src/renderer/auth/SignIn';
import { buttonByText, click, cleanup, flush, pasteInto, render, setNavigatorLanguage, stubMatchMedia } from '../helpers';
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

  it('pin_not_set_goes_to_the_code_without_a_reset_flag', async () => {
    const { host, boxes, auth, done } = await mount({ pinSignIn: async () => problem('PIN_NOT_SET', 409) });
    await pasteInto(boxes()[0], '8642');
    expect(auth.quickStart).toHaveBeenCalledWith(ACCOUNT, 'en');
    await pasteInto(host.querySelector('input[inputmode="numeric"]'), '483920');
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
