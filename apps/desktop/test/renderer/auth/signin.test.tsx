// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Providers } from '../../../src/renderer/app/Providers';
import { SignIn } from '../../../src/renderer/auth/SignIn';
import { buttonByText, click, cleanup, flush, render, setNavigatorLanguage, stubMatchMedia, typeInto } from '../helpers';
import { dana, installAuth, okResult } from './fakeAuth';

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
  it('photo tap starts a quick code and shows the code screen', async () => {
    const { host, auth } = await mount();
    await click(host.querySelector('[data-testid="remembered-pick"]'));
    expect(auth.quickStart).toHaveBeenCalledWith('acc-dana', 'en');
    expect(host.querySelectorAll('input[inputmode="numeric"]')).toHaveLength(6);
  });

  it('the remembered name picks its own direction, so a Latin name in the RTL layout does not truncate at its start', async () => {
    const { host } = await mount();
    expect(host.querySelector('.remembered-name')?.getAttribute('dir')).toBe('auto');
  });

  it('x asks for confirmation before forgetting', async () => {
    const { host, auth } = await mount();
    await click(host.querySelector('[data-testid="remembered-forget"]'));
    expect(auth.forget).not.toHaveBeenCalled();
    await click(buttonByText(host, 'Remove'));
    expect(auth.forget).toHaveBeenCalledWith('acc-dana');
  });

  it('wrong credentials show the phone app text', async () => {
    const { host } = await mount([], { signIn: async () => ({ ok: false, auth: 'invalid_credentials' }) });
    await typeInto(host.querySelector('input[type="email"]'), 'a@b.co');
    await typeInto(host.querySelector('input[type="password"]'), 'secret');
    await click(host.querySelector('button[type="submit"]'));
    expect(host.textContent).toContain('Wrong email or password.');
  });

  it('a good password sign-in reports the account without codeDone', async () => {
    const { host, done } = await mount([]);
    await typeInto(host.querySelector('input[type="email"]'), 'a@b.co');
    await typeInto(host.querySelector('input[type="password"]'), 'secret');
    await click(host.querySelector('button[type="submit"]'));
    expect(done).toEqual([['acc-1', { codeDone: false }]]);
  });

  it('sign-up shows check your email', async () => {
    const { host, auth } = await mount([]);
    await click(host.querySelector('[data-testid="to-sign-up"]'));
    await typeInto(host.querySelector('input[type="email"]'), 'new@b.co');
    await typeInto(host.querySelector('input[type="password"]'), 'secret12');
    await click(host.querySelector('button[type="submit"]'));
    expect(auth.signUp).toHaveBeenCalledWith('new@b.co', 'secret12');
    expect(host.textContent).toContain('new@b.co');
    expect(host.textContent).toContain('verification');
  });

  it('sign-up that is already signed in goes on without a second sign-in', async () => {
    const { host, auth, done } = await mount([]);
    auth.signUp.mockResolvedValue(okResult({ checkEmail: false, accountId: 'acc-new' }));
    await click(host.querySelector('[data-testid="to-sign-up"]'));
    await typeInto(host.querySelector('input[type="email"]'), 'new@b.co');
    await typeInto(host.querySelector('input[type="password"]'), 'secret12');
    await click(host.querySelector('button[type="submit"]'));
    expect(auth.signIn).not.toHaveBeenCalled();
    expect(done).toEqual([['acc-new', { codeDone: false }]]);
  });

  it('an unknown device removes the user and returns to the form', async () => {
    const calls: number[] = [];
    const { host, auth } = await mount([dana], {
      quickStart: async () => ({ ok: false, problem: { status: 401, code: 'DESKTOP_DEVICE_UNKNOWN', fieldErrors: [] } }),
    });
    auth.remembered.mockImplementation(async () => {
      calls.push(1);
      return okResult([]);
    });
    await click(host.querySelector('[data-testid="remembered-pick"]'));
    expect(calls.length).toBeGreaterThan(0);
    expect(host.querySelector('input[type="email"]')).not.toBeNull();
    expect(host.textContent).toContain('no longer remembers you');
  });
});
