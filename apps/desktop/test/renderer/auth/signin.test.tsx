// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Providers } from '../../../src/renderer/app/Providers';
import { SignIn } from '../../../src/renderer/auth/SignIn';
import { buttonByText, click, cleanup, flush, render, setNavigatorLanguage, stubMatchMedia } from '../helpers';
import { dana, installAuth, okResult, problem } from './fakeAuth';

beforeEach(() => {
  setNavigatorLanguage('en-US');
  stubMatchMedia(() => false);
});
afterEach(cleanup);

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

  it('a_tile_opens_the_pin_boxes', async () => {
    const { host, auth } = await mount();
    await click(host.querySelector('[data-testid="remembered-pick"]'));
    const boxes = host.querySelectorAll('input[inputmode="numeric"]');
    expect(boxes).toHaveLength(4);
    expect(auth.quickStart).not.toHaveBeenCalled();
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
});
