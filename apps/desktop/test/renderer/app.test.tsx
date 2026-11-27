// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, focusManager } from '@tanstack/react-query';
import { App } from '../../src/renderer/app/App';
import { clearBranchQueries } from '../../src/renderer/app/sessionEnd';
import { dana, installAuth, okResult } from './auth/fakeAuth';
import { appt, installApi } from './calendar/fakeApi';
import { rolePermissions } from './powers';
import { buttonByText, cleanup, click, flush, pasteInto, render, setNavigatorLanguage, stubMatchMedia } from './helpers';

beforeEach(() => {
  setNavigatorLanguage('en-US');
  stubMatchMedia(() => false);
});
afterEach(() => {
  cleanup();
  // The brand tests set the PC's remembered look; a failing one must not hand it to the next test.
  window.localStorage.removeItem('omni.desktop.brand');
});

const staffMe = {
  account_id: 'acc-dana',
  account_version: 1,
  language: 'en',
  form_of_address: 'female',
  profile_completion_required: false,
  pin_set: true,
  branches: [{ branch_id: 'b1', admission: 'admitted', staff_roles: ['trainer'] }],
  capabilities: [],
  passkey_enrollment_available: false,
};

/** Signs in with the remembered photo and the code, which lands on the signed-in window. */
async function signedInApp(meOver: Record<string, unknown> = {}) {
  const call = installApi({
    me: () => ({ ...staffMe, ...meOver }),
    calendar: () => [],
    providers: () => [],
    observances: () => ({ observances: [] }),
    myCard: () => ({ card: { staff_id: 's1' } }),
    notifications: () => ({ data: [], page: { has_more: false, next_cursor: null } }),
    activity: () => ({ data: [], page: { has_more: false, next_cursor: null } }),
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
  it('completing a sign-in remembers the golds look on this PC and the document turns golds', async () => {
    window.localStorage.removeItem('omni.desktop.brand');
    const { host } = await signedInApp();
    expect(host.querySelector('nav')).not.toBeNull();
    expect(window.localStorage.getItem('omni.desktop.brand')).toBe('golds');
    expect(document.documentElement.dataset.brand).toBe('golds');
  });

  it('a fresh install follows the device: a dark device opens the window dark (D458)', async () => {
    window.localStorage.removeItem('omni.desktop.theme');
    stubMatchMedia((q) => q === '(prefers-color-scheme: dark)');
    installApi({ me: () => staffMe });
    installAuth({}, [dana]);
    render(<App />);
    await flush(5);
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('a sign-in with no role at the branch keeps the GymBro look and the PC does not remember golds (D459)', async () => {
    window.localStorage.removeItem('omni.desktop.brand');
    installApi({ me: () => ({ ...staffMe, branches: [] }) });
    installAuth({}, [dana]);
    const host = render(<App />);
    await flush(5);
    await click(host.querySelector('[data-testid="remembered-pick"]'));
    await pasteInto(host.querySelectorAll<HTMLInputElement>('input[inputmode="numeric"]')[0]!, '123456');
    await vi.waitFor(async () => {
      await flush(1);
      if (!host.textContent?.includes('Your account is awaiting approval')) throw new Error('not on the pending screen yet');
    });
    expect(window.localStorage.getItem('omni.desktop.brand')).toBeNull();
    expect(document.documentElement.dataset.brand).toBe('gymbro');
  });

  it('a PC that remembers golds shows GymBro while a person with no role at the branch is signed in (D459)', async () => {
    window.localStorage.setItem('omni.desktop.brand', 'golds');
    installApi({ me: () => ({ ...staffMe, branches: [] }) });
    installAuth({}, [dana]);
    const host = render(<App />);
    await flush(5);
    expect(document.documentElement.dataset.brand).toBe('golds');
    await click(host.querySelector('[data-testid="remembered-pick"]'));
    await pasteInto(host.querySelectorAll<HTMLInputElement>('input[inputmode="numeric"]')[0]!, '123456');
    await vi.waitFor(async () => {
      await flush(1);
      if (!host.textContent?.includes('Your account is awaiting approval')) throw new Error('not on the pending screen yet');
    });
    expect(document.documentElement.dataset.brand).toBe('gymbro');
    expect(window.localStorage.getItem('omni.desktop.brand')).toBe('golds');
  });

  it('shows the Activity count from main on the Activity badge, read for the acting role', async () => {
    const { host, inbox } = await signedInApp();
    expect(inbox.unreadCount).toHaveBeenCalledWith('trainer');
    expect(host.querySelector('[data-testid="activity-badge"]')?.textContent).toBe('4');
    expect(host.querySelector('nav')?.textContent).toContain('4');
  });

  it('a clicked Windows notification opens Activity', async () => {
    const { host, call, open } = await signedInApp();
    expect(call.mock.calls.some(([m]) => m === 'activity')).toBe(false);
    await act(async () => open(null));
    await vi.waitFor(async () => {
      await flush(1);
      expect(call.mock.calls.some(([m]) => m === 'activity')).toBe(true);
    });
    expect(host.querySelector('[aria-current="page"]')?.textContent).toContain('Activity');
  });

  it('the sidebar entry for the account page reads Settings', async () => {
    const { host } = await signedInApp({ branches: [{ branch_id: 'b1', admission: 'admitted', staff_roles: ['trainer'], staff_id: 's1' }] });
    const labels = [...host.querySelectorAll('nav button')].map((b) => b.textContent ?? '');
    expect(labels.some((l) => l.includes('Settings'))).toBe(true);
    expect(labels.some((l) => l.includes('Account'))).toBe(false);
  });

  it('the calendar follows the acting role', async () => {
    const roles = ['trainer', 'receptionist'];
    const { host, call } = await signedInApp({ branches: [{ branch_id: 'b1', admission: 'admitted', staff_roles: roles, staff_id: 's1' }] });
    const calendarRoles = () => call.mock.calls.filter(([m]) => m === 'calendar').map(([, , role]) => role);
    await vi.waitFor(() => expect(calendarRoles()).toEqual(['receptionist']));
    const navTo = async (label: string) => {
      const item = [...host.querySelectorAll<HTMLElement>('nav button')].find((b) => b.textContent?.includes(label));
      await click(item);
    };
    (window as unknown as { desktop: Record<string, unknown> }).desktop.settings = {
      idleMinutes: vi.fn().mockResolvedValue(okResult(15)),
      setIdleMinutes: vi.fn(),
    };
    await navTo('Settings');
    await click(host.querySelector('[data-acting-role="trainer"]'));
    await navTo('Calendar');
    await vi.waitFor(() => expect(calendarRoles().at(-1)).toBe('trainer'));
  });

  it('an Activity count that answers late for the old role does not overwrite the new role count', async () => {
    const roles = ['trainer', 'receptionist'];
    const { host, inbox, open } = await signedInApp({ branches: [{ branch_id: 'b1', admission: 'admitted', staff_roles: roles, staff_id: 's1' }] });
    let releaseOld: (v: unknown) => void = () => {};
    const oldAnswer = new Promise((r) => (releaseOld = r));
    // An earlier test may have left a remembered role: the one the window starts as is held back, the other answers at once.
    const first = inbox.unreadCount.mock.calls[0]![0] as string;
    const other = roles.find((r) => r !== first)!;
    inbox.unreadCount.mockImplementation((r?: string) => (r === first ? oldAnswer : Promise.resolve(okResult(7))));
    (window as unknown as { desktop: Record<string, unknown> }).desktop.settings = {
      idleMinutes: vi.fn().mockResolvedValue(okResult(15)),
      setIdleMinutes: vi.fn(),
    };
    await act(async () => open(null));
    await click([...host.querySelectorAll<HTMLElement>('nav button')].find((b) => b.textContent?.includes('Settings')));
    await click(host.querySelector(`[data-acting-role="${other}"]`));
    await vi.waitFor(() => expect(host.querySelector('[data-testid="activity-badge"]')?.textContent).toBe('7'));
    await act(async () => releaseOld(okResult(99)));
    await flush(2);
    expect(host.querySelector('[data-testid="activity-badge"]')?.textContent).toBe('7');
  });

  it('a role change clears the badge until the new role count answers (D380)', async () => {
    const roles = ['trainer', 'receptionist'];
    const { host, inbox, open } = await signedInApp({ branches: [{ branch_id: 'b1', admission: 'admitted', staff_roles: roles, staff_id: 's1' }] });
    let releaseNew: (v: unknown) => void = () => {};
    const newAnswer = new Promise((r) => (releaseNew = r));
    const first = inbox.unreadCount.mock.calls[0]![0] as string;
    const other = roles.find((r) => r !== first)!;
    inbox.unreadCount.mockImplementation((r?: string) => (r === first ? Promise.resolve(okResult(12)) : newAnswer));
    (window as unknown as { desktop: Record<string, unknown> }).desktop.settings = {
      idleMinutes: vi.fn().mockResolvedValue(okResult(15)),
      setIdleMinutes: vi.fn(),
    };
    await act(async () => open(null));
    await vi.waitFor(() => expect(host.querySelector('[data-testid="activity-badge"]')?.textContent).toBe('12'));
    await click([...host.querySelectorAll<HTMLElement>('nav button')].find((b) => b.textContent?.includes('Settings')));
    await click(host.querySelector(`[data-acting-role="${other}"]`));
    await flush(2);
    expect(host.querySelector('[data-testid="activity-badge"]')).toBeNull();
    await act(async () => releaseNew(okResult(3)));
    await vi.waitFor(() => expect(host.querySelector('[data-testid="activity-badge"]')?.textContent).toBe('3'));
  });

  it('the desk follows the acting role and leaves for the calendar when the role no longer has it', async () => {
    localStorage.clear(); // the previous test chose trainer for this account
    const roles = ['trainer', 'receptionist'];
    const { host, call } = await signedInApp({ branches: [{ branch_id: 'b1', admission: 'admitted', staff_roles: roles, staff_id: 's1', role_permissions: rolePermissions(['trainer', 'receptionist']) }] });
    (window as unknown as { desktop: Record<string, unknown> }).desktop.settings = {
      idleMinutes: vi.fn().mockResolvedValue(okResult(15)),
      setIdleMinutes: vi.fn(),
    };
    const navTo = async (label: string) => {
      const item = [...host.querySelectorAll<HTMLElement>('nav button')].find((b) => b.textContent?.includes(label));
      await click(item);
    };
    await navTo('Home');
    expect(host.querySelector('[aria-current="page"]')?.textContent).toContain('Home');
    expect(host.querySelector('.desk')).not.toBeNull();
    await navTo('Settings');
    await click(host.querySelector('[data-acting-role="trainer"]'));
    expect([...host.querySelectorAll('nav button')].map((b) => b.textContent)).not.toContain('Home');
    await navTo('Calendar');
    expect(host.querySelector('.desk')).toBeNull();
    expect(call.mock.calls.some(([m]) => m === 'listDeskRequests')).toBe(true);
  });

  it('a row of the desk list opens the calendar on that appointment', async () => {
    localStorage.clear();
    const { host } = await signedInApp({ branches: [{ branch_id: 'b1', admission: 'admitted', staff_roles: ['receptionist'], staff_id: 's1', role_permissions: rolePermissions(['receptionist']) }] });
    const a = appt(new Date().toISOString(), new Date(Date.now() + 3_600_000).toISOString());
    const w = (window as unknown as { desktop: { api: { call: (...x: unknown[]) => unknown } } }).desktop.api;
    const base = w.call;
    w.call = async (m: unknown, ...rest: unknown[]) => (m === 'calendar' ? { ok: true, data: [a] } : base(m, ...rest));
    const navTo = async (label: string) => click([...host.querySelectorAll<HTMLElement>('nav button')].find((b) => b.textContent?.includes(label)));
    await navTo('Calendar');
    await navTo('Home');
    await vi.waitFor(async () => {
      await flush(1);
      if (!host.querySelector(`[data-testid="desk-appt-${a.id}"]`)) throw new Error('row not shown');
    });
    await click(host.querySelector(`[data-testid="desk-appt-${a.id}"]`));
    expect(host.querySelector('[aria-current="page"]')?.textContent).toContain('Calendar');
    expect(host.querySelector('.desk')).toBeNull();
    expect(host.querySelector('.detail, [data-detail-pane], aside.cal-detail, .cal-body > :last-child')?.textContent).toContain(a.member.display_name);
  });

  it.each([
    ['vice_manager', true, true],
    ['manager', true, true],
    ['receptionist', true, false],
    ['fitness_manager', false, false],
    ['trainer', false, false],
  ] as const)('the desk shows for %s: %s (members.desk_verify) and Staff shows: %s (staff.admin)', async (role, desk, staffEntry) => {
    localStorage.clear();
    const { host } = await signedInApp({
      branches: [{ branch_id: 'b1', admission: 'admitted', staff_roles: [role], staff_id: 's1', role_permissions: rolePermissions([role]) }],
    });
    const labels = [...host.querySelectorAll('nav button')].map((b) => b.textContent ?? '');
    expect(labels.some((l) => l.includes('Home'))).toBe(desk);
    expect(labels.some((l) => l.includes('Staff'))).toBe(staffEntry);
  });

  it('without role_permissions (an older API) nobody gets the desk, as for requests and sales', async () => {
    localStorage.clear();
    const { host } = await signedInApp({ branches: [{ branch_id: 'b1', admission: 'admitted', staff_roles: ['manager'], staff_id: 's1' }] });
    expect([...host.querySelectorAll('nav button')].some((b) => b.textContent?.includes('Home'))).toBe(false);
  });
});

describe('PIN gate', () => {
  const PIN = '8642';
  const boxes = (host: HTMLElement) => [...host.querySelectorAll<HTMLInputElement>('input[inputmode="numeric"]')];

  async function start() {
    installApi({
      me: () => staffMe,
      calendar: () => [],
      providers: () => [],
      observances: () => ({ observances: [] }),
      myCard: () => ({ card: { staff_id: 's1' } }),
      notifications: () => ({ data: [], page: { has_more: false, next_cursor: null } }),
    });
    let ended: ((reason: string) => void) | null = null;
    const { auth } = installAuth(
      {
        onSessionEnded: (cb: (reason: string) => void) => {
          ended = cb;
          return () => {};
        },
      },
      [dana],
    );
    (window as unknown as { desktop: Record<string, unknown> }).desktop.inbox = {
      unreadCount: vi.fn().mockResolvedValue(okResult(0)),
      onOpen: vi.fn(() => () => {}),
    };
    const host = render(<App />);
    await flush(5);
    await click(host.querySelector('[data-testid="remembered-pick"]'));
    const inApp = () => vi.waitFor(async () => {
      await flush(1);
      if (!host.querySelector('nav')) throw new Error('not in the app yet');
    });
    return { host, auth, inApp, end: () => act(async () => ended?.('manual')) };
  }

  it('a_forgot_pin_sign_in_shows_set_pin_then_the_app', async () => {
    const { host, auth, inApp } = await start();
    await click(buttonByText(host, 'Forgot your PIN?'));
    await pasteInto(boxes(host)[0], '483920');
    await vi.waitFor(async () => {
      await flush(1);
      if (!host.textContent?.includes('Choose a PIN')) throw new Error('no set-PIN screen yet');
    });
    expect(host.querySelector('nav')).toBeNull();
    await pasteInto(boxes(host)[0], PIN);
    await pasteInto(boxes(host)[0], PIN);
    expect(auth.setPin).toHaveBeenCalledWith(PIN);
    await inApp();
  });

  it('a_session_end_clears_the_reset_flag', async () => {
    const { host, auth, inApp, end } = await start();
    await click(buttonByText(host, 'Forgot your PIN?'));
    await pasteInto(boxes(host)[0], '483920');
    await vi.waitFor(async () => {
      await flush(1);
      if (!host.textContent?.includes('Choose a PIN')) throw new Error('no set-PIN screen yet');
    });
    await end();
    await flush(3);
    await click(host.querySelector('[data-testid="remembered-pick"]'));
    await pasteInto(boxes(host)[0], PIN);
    await inApp();
    expect(host.textContent).not.toContain('Choose a PIN');
    expect(auth.setPin).not.toHaveBeenCalled();
  });
});

describe('branch chooser', () => {
  const branchEntry = (id: string, nameEn: string, over: Record<string, unknown> = {}) => ({
    branch_id: id,
    branch_name_en: nameEn,
    branch_name_he: null,
    admission: 'admitted',
    staff_roles: ['trainer'],
    staff_id: `s-${id}`,
    ...over,
  });
  const row = (host: HTMLElement, id: string) => host.querySelector<HTMLElement>(`[data-testid="branch-row-${id}"]`);
  const calendarBranches = (call: { mock: { calls: unknown[][] } }) => call.mock.calls.filter(([m]) => m === 'calendar').map(([, b]) => b);

  /** Signs dana in on a PC where `me` lists several branches; ends on the chooser. */
  async function chooserApp(initial: Record<string, unknown>[], remembered = [dana]) {
    const state = { branches: initial };
    const call = installApi({
      me: () => ({ ...staffMe, branches: state.branches }),
      calendar: () => [],
      providers: () => [],
      observances: () => ({ observances: [] }),
      myCard: () => ({ card: { staff_id: 's1' } }),
      notifications: () => ({ data: [], page: { has_more: false, next_cursor: null } }),
    });
    const { auth, branch } = installAuth({}, remembered);
    let ended: ((reason: string) => void) | null = null;
    branch.onEnded.mockImplementation((cb: (reason: string) => void) => {
      ended = cb;
      return () => {};
    });
    const w = (window as unknown as { desktop: Record<string, unknown> }).desktop;
    w.inbox = { unreadCount: vi.fn().mockResolvedValue(okResult(0)), onOpen: vi.fn(() => () => {}) };
    w.settings = { idleMinutes: vi.fn().mockResolvedValue(okResult(15)), setIdleMinutes: vi.fn() };
    const host = render(<App />);
    await flush(5);
    await click(host.querySelector('[data-testid="remembered-pick"]'));
    await pasteInto(host.querySelectorAll<HTMLInputElement>('input[inputmode="numeric"]')[0]!, '123456');
    const wait = (what: string, ok: () => boolean) =>
      vi.waitFor(async () => {
        await flush(1);
        if (!ok()) throw new Error(`not on ${what} yet`);
      });
    return {
      host,
      call,
      auth,
      branch,
      state,
      end: (reason: string) => act(async () => ended?.(reason)),
      onChooser: () => wait('the chooser', () => row(host, initial[0]!.branch_id as string) !== null && host.querySelector('nav') === null),
      inApp: () => wait('the app', () => host.querySelector('nav') !== null),
    };
  }
  const navTo = async (host: HTMLElement, label: string) =>
    click([...host.querySelectorAll<HTMLElement>('nav button')].find((b) => b.textContent?.includes(label)));

  it('switching branch removes every query but me and remounts the sections', async () => {
    const qc = new QueryClient();
    qc.setQueryData(['me', 'acc'], 1);
    qc.setQueryData(['calendar', 'b1'], 2);
    qc.setQueryData(['members', 'b1', 'x'], 3);
    clearBranchQueries(qc);
    expect(qc.getQueryCache().getAll().map((q) => q.queryKey)).toEqual([['me', 'acc']]);

    const { host, call, branch, onChooser, inApp } = await chooserApp([branchEntry('b1', 'Landmark'), branchEntry('b2', 'Herzliya')], [{ ...dana, lastBranchId: 'b2' }]);
    await onChooser();
    // The last-used branch is preselected.
    expect(row(host, 'b2')?.getAttribute('aria-pressed')).toBe('true');
    await click(row(host, 'b1'));
    await click(buttonByText(host, 'Continue'));
    await inApp();
    expect(branch.choose).toHaveBeenLastCalledWith('b1');
    await vi.waitFor(() => expect(calendarBranches(call)).toContain('b1'));
    expect(calendarBranches(call)).not.toContain('b2');

    await navTo(host, 'Settings');
    expect(host.querySelector('[data-testid="account-branch"]')?.textContent).toBe('Landmark');
    await click(host.querySelector('[data-testid="switch-branch"]'));
    await onChooser();
    await click(row(host, 'b2'));
    await click(buttonByText(host, 'Continue'));
    await inApp();
    expect(branch.choose).toHaveBeenLastCalledWith('b2');
    // The sections start again on the calendar, of the new branch only.
    expect(host.querySelector('[aria-current="page"]')?.textContent).toContain('Calendar');
    await vi.waitFor(() => expect(calendarBranches(call).at(-1)).toBe('b2'));
    expect(host.querySelector('[data-testid="account-branch"]')).toBeNull();
  });

  it('branchEnded returns to the chooser and keeps the session', async () => {
    const three = [branchEntry('b1', 'Landmark'), branchEntry('b2', 'Herzliya'), branchEntry('b3', 'Haifa')];
    const { host, auth, state, end, onChooser, inApp } = await chooserApp(three);
    await onChooser();
    await click(buttonByText(host, 'Continue'));
    await inApp();
    // A manager signed the person out of the branch in use; two usable ones are left.
    state.branches = [branchEntry('b1', 'Landmark', { signed_out: true }), three[1]!, three[2]!];
    await end('branch_signed_out');
    await vi.waitFor(async () => {
      await flush(1);
      if (host.querySelector('nav') !== null || row(host, 'b2') === null) throw new Error('not on the chooser yet');
    });
    expect(auth.signOut).not.toHaveBeenCalled();
    expect(row(host, 'b1')?.textContent).toContain('You were signed out of this branch');
    expect((row(host, 'b2') as HTMLButtonElement).disabled).toBe(false);
  });

  it('branchEnded with one usable branch left shows the chooser and enters nothing by itself', async () => {
    const two = [branchEntry('b1', 'Landmark'), branchEntry('b2', 'Herzliya')];
    const { host, auth, branch, state, end, onChooser, inApp } = await chooserApp(two);
    await onChooser();
    await click(buttonByText(host, 'Continue'));
    await inApp();
    expect(branch.choose.mock.calls.map((c) => c[0])).toEqual(['b1']);
    // A manager signed the person out of the branch in use; one usable branch is left. The person is told and picks it.
    state.branches = [branchEntry('b1', 'Landmark', { signed_out: true }), two[1]!];
    await end('branch_signed_out');
    await vi.waitFor(async () => {
      await flush(1);
      if (host.querySelector('nav') !== null || row(host, 'b2') === null) throw new Error('not on the chooser yet');
    });
    await flush(5);
    expect(host.querySelector('nav')).toBeNull();
    expect(branch.choose.mock.calls.map((c) => c[0])).toEqual(['b1']);
    expect(auth.signOut).not.toHaveBeenCalled();
    expect(row(host, 'b1')?.textContent).toContain('You were signed out of this branch');
    expect(row(host, 'b2')?.getAttribute('aria-pressed')).toBe('true');
    await click(buttonByText(host, 'Continue'));
    await inApp();
    expect(branch.choose).toHaveBeenLastCalledWith('b2');
  });

  it('a branch that drops out of the account without an event shows the chooser and enters nothing by itself', async () => {
    const two = [branchEntry('b1', 'Landmark'), branchEntry('b2', 'Herzliya')];
    const { host, auth, branch, state, onChooser, inApp } = await chooserApp(two);
    await onChooser();
    await click(buttonByText(host, 'Continue'));
    await inApp();
    expect(branch.choose.mock.calls.map((c) => c[0])).toEqual(['b1']);
    // The roles at the branch in use were taken away; the account is read again when the window gets the focus back.
    state.branches = [two[1]!];
    await act(async () => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    try {
      await vi.waitFor(async () => {
        await flush(1);
        if (host.querySelector('nav') !== null || row(host, 'b2') === null) throw new Error('not on the chooser yet');
      });
      await flush(5);
      expect(host.querySelector('nav')).toBeNull();
      expect(branch.choose.mock.calls.map((c) => c[0])).toEqual(['b1']);
      expect(auth.signOut).not.toHaveBeenCalled();
      await click(buttonByText(host, 'Continue'));
      await inApp();
      expect(branch.choose).toHaveBeenLastCalledWith('b2');
    } finally {
      focusManager.setFocused(undefined);
    }
  });

  it('Switch branch opens the chooser with the current branch preselected; Continue keeps it', async () => {
    const { host, call, branch, onChooser, inApp } = await chooserApp([branchEntry('b1', 'Landmark'), branchEntry('b2', 'Herzliya')]);
    await onChooser();
    await click(row(host, 'b2'));
    await click(buttonByText(host, 'Continue'));
    await inApp();
    await navTo(host, 'Settings');
    await click(host.querySelector('[data-testid="switch-branch"]'));
    await onChooser();
    expect(row(host, 'b2')?.getAttribute('aria-pressed')).toBe('true');
    expect(row(host, 'b1')?.getAttribute('aria-pressed')).toBe('false');
    await click(buttonByText(host, 'Continue'));
    await inApp();
    expect(branch.choose.mock.calls.map((c) => c[0])).toEqual(['b2', 'b2']);
    await vi.waitFor(() => expect(calendarBranches(call).at(-1)).toBe('b2'));
    expect(calendarBranches(call)).not.toContain('b1');
  });
});
