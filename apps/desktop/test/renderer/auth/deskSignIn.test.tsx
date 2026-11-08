// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Providers } from '../../../src/renderer/app/Providers';
import { DESK_POLL_MS, DeskSignIn } from '../../../src/renderer/auth/DeskSignIn';
import { buttonByText, click, cleanup, flush, render, setNavigatorLanguage, stubMatchMedia } from '../helpers';
import { installAuth, okResult, problem } from './fakeAuth';

const PHONE = '+972509700001';
let visibility: 'visible' | 'hidden' = 'visible';

beforeEach(() => {
  setNavigatorLanguage('en-US');
  stubMatchMedia(() => false);
  visibility = 'visible';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function mount(over: Record<string, unknown> = {}, why: 'asked' | 'required' = 'asked') {
  const fake = installAuth(over);
  const signedIn: string[] = [];
  const useCode = vi.fn();
  const host = render(
    <Providers>
      <DeskSignIn phoneE164={PHONE} why={why} onSignedIn={(id) => signedIn.push(id)} onUseCode={useCode} />
    </Providers>,
  );
  await flush(5);
  return { host, ...fake, signedIn, useCode };
}

const tick = async (ms: number) => {
  await act(async () => {
    vi.advanceTimersByTime(ms);
  });
  await flush(5);
};

describe('reception sign-in', () => {
  it('polls_every_five_seconds_while_visible', async () => {
    const { host, auth } = await mount();
    expect(auth.deskOpen).toHaveBeenCalledTimes(1);
    expect(auth.deskOpen).toHaveBeenCalledWith(PHONE);
    expect(host.textContent).toContain('K7P3QX');
    expect(auth.deskStatus).not.toHaveBeenCalled();
    await tick(DESK_POLL_MS);
    expect(auth.deskStatus).toHaveBeenCalledTimes(1);
    await tick(DESK_POLL_MS);
    expect(auth.deskStatus).toHaveBeenCalledTimes(2);
    visibility = 'hidden';
    await tick(DESK_POLL_MS * 3);
    expect(auth.deskStatus).toHaveBeenCalledTimes(2);
    visibility = 'visible';
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await flush(5);
    expect(auth.deskStatus).toHaveBeenCalledTimes(3);
  });

  it('an_approved_request_signs_in', async () => {
    const { signedIn } = await mount({ deskStatus: async () => okResult({ state: 'signed_in', accountId: 'acc-9' }) });
    await tick(DESK_POLL_MS);
    expect(signedIn).toEqual(['acc-9']);
  });

  it.each([
    ['declined', 'Reception declined your request. You can ask again at reception.'],
    ['expired', 'Your reception request expired. You can send a new one.'],
    ['closed', 'This request is no longer open.'],
  ])('declined_expired_and_closed_show_their_notice (%s)', async (state, text) => {
    const { host, auth } = await mount({ deskStatus: async () => okResult({ state }) });
    await tick(DESK_POLL_MS);
    expect(host.textContent).toContain(text);
    const polls = auth.deskStatus.mock.calls.length;
    await tick(DESK_POLL_MS * 2);
    expect(auth.deskStatus).toHaveBeenCalledTimes(polls);
  });

  it('a_missing_staff_grant_shows_its_error', async () => {
    const { host } = await mount({ deskStatus: async () => problem('STAFF_GRANT_REQUIRED', 403) });
    await tick(DESK_POLL_MS);
    expect(host.textContent).toContain('You have no staff access to this branch. Contact a manager.');
  });

  it('using_a_code_instead_withdraws', async () => {
    const { host, auth, useCode } = await mount();
    await click(buttonByText(host, 'Try a WhatsApp code again'));
    expect(auth.deskWithdraw).toHaveBeenCalledTimes(1);
    expect(useCode).toHaveBeenCalledTimes(1);
  });
});
