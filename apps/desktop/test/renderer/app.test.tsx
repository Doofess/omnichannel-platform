// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/renderer/app/App';
import { dana, installAuth, okResult } from './auth/fakeAuth';
import { installApi } from './calendar/fakeApi';
import { cleanup, click, flush, pasteInto, render, setNavigatorLanguage, stubMatchMedia } from './helpers';

beforeEach(() => {
  setNavigatorLanguage('en-US');
  stubMatchMedia(() => false);
});
afterEach(cleanup);

const staffMe = {
  account_id: 'acc-dana',
  account_version: 1,
  language: 'en',
  form_of_address: 'female',
  profile_completion_required: false,
  phone_verification_required: false,
  branches: [{ branch_id: 'b1', admission: 'admitted', staff_roles: ['trainer'] }],
  capabilities: [],
  passkey_enrollment_available: false,
};

/** Signs in with the remembered photo and the code, which lands on the signed-in window. */
async function signedInApp() {
  const call = installApi({
    me: () => staffMe,
    calendar: () => [],
    providers: () => [],
    observances: () => ({ observances: [] }),
    myCard: () => ({ card: { staff_id: 's1' } }),
    notifications: () => ({ data: [], page: { has_more: false, next_cursor: null } }),
  });
  let openListener: ((id: string | null) => void) | null = null;
  const inbox = {
    unreadCount: vi.fn().mockResolvedValue(okResult(4)),
    onOpen: vi.fn((cb: (id: string | null) => void) => {
      openListener = cb;
      return () => {};
    }),
  };
  installAuth({}, [dana]);
  (window as unknown as { desktop: Record<string, unknown> }).desktop.inbox = inbox;
  const host = render(<App />);
  await flush(5);
  await click(host.querySelector('[data-testid="remembered-pick"]'));
  await pasteInto(host.querySelectorAll<HTMLInputElement>('input[inputmode="numeric"]')[0]!, '123456');
  // The me query resolves through React Query's scheduler: wait for the shell instead of counting ticks.
  await vi.waitFor(async () => {
    await flush(1);
    if (!host.querySelector('nav')) throw new Error('not signed in yet');
  });
  return { host, call, inbox, open: (id: string | null) => openListener?.(id) };
}

describe('signed-in window', () => {
  it('shows the unread count from main on the inbox badge', async () => {
    const { host, inbox } = await signedInApp();
    expect(inbox.unreadCount).toHaveBeenCalled();
    expect(host.querySelector('nav')?.textContent).toContain('4');
  });

  it('a clicked Windows notification opens the inbox', async () => {
    const { host, call, open } = await signedInApp();
    expect(call.mock.calls.some(([m]) => m === 'notifications')).toBe(false);
    await act(async () => open(null));
    await vi.waitFor(async () => {
      await flush(1);
      expect(call.mock.calls.some(([m]) => m === 'notifications')).toBe(true);
    });
    expect(host.querySelector('[aria-current="page"]')?.textContent).toContain('Notifications');
  });
});
