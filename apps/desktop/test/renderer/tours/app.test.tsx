// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../../src/renderer/app/App';
import { dana, installAuth, okResult } from '../auth/fakeAuth';
import { appt } from '../calendar/fakeApi';
import { buttonByText, cleanup, click, flush, pasteInto, render, setNavigatorLanguage, stubMatchMedia } from '../helpers';
import { rolePermissions } from '../powers';
import { callsOf, must, serve, tour } from './fixtures';

beforeEach(() => {
  setNavigatorLanguage('en-US');
  stubMatchMedia(() => false);
  localStorage.clear();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-26T08:04:00Z'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const me = (role: string) => ({
  account_id: 'acc-dana',
  account_version: 1,
  language: 'en',
  form_of_address: 'female',
  profile_completion_required: false,
  pin_set: true,
  branches: [{ branch_id: 'b1', admission: 'admitted', staff_roles: [role], staff_id: 'R1', role_permissions: rolePermissions([role as 'receptionist']) }],
  capabilities: [],
  passkey_enrollment_available: false,
});

const note = (kind: 'tour' | 'appointment', id: string) => ({
  id: `n-${kind}`,
  kind: kind === 'tour' ? 'tour_booked_for_you' : 'appointment_created',
  title: kind === 'tour' ? 'Tour booked for you' : 'Appointment booked',
  body: 'Body',
  target: { kind, id },
  created_at: '2026-10-26T07:00:00Z',
  read_at: null,
});

async function signedIn(role: string, handlers: Record<string, (...a: unknown[]) => unknown> = {}) {
  const call = serve({
    tours: [tour()],
    handlers: {
      me: () => me(role),
      listDeskRequests: () => ({ items: [] }),
      activity: () => ({
        data: [note('tour', 'T1'), note('appointment', 'A9')].map((n) => ({ type: 'notice', id: n.id, at: n.created_at, attention: true, notice: n, request: null, notice_ids: [] })),
        page: { has_more: false, next_cursor: null },
      }),
      markNotificationRead: () => ({ id: 'x', read_at: '2026-10-26T08:00:00Z' }),
      appointment: () => appt('2026-10-26T09:00:00Z', '2026-10-26T10:00:00Z', { id: 'A9', member: { id: 'M9', display_name: 'Maya Mem' } }),
      ...handlers,
    },
  });
  installAuth({}, [dana]);
  (window as unknown as { desktop: Record<string, unknown> }).desktop.inbox = { unreadCount: vi.fn().mockResolvedValue(okResult(2)), onOpen: vi.fn(() => () => {}) };
  (window as unknown as { desktop: Record<string, unknown> }).desktop.settings = { idleMinutes: vi.fn().mockResolvedValue(okResult(15)), setIdleMinutes: vi.fn() };
  const host = render(<App />);
  await flush(5);
  await click(host.querySelector('[data-testid="remembered-pick"]'));
  await pasteInto(host.querySelectorAll<HTMLInputElement>('input[inputmode="numeric"]')[0]!, '123456');
  await vi.waitFor(async () => {
    await flush(1);
    if (!host.querySelector('nav')) throw new Error('not signed in yet');
  });
  await flush(5);
  return { host, call };
}
const current = (host: HTMLElement) => host.querySelector('[aria-current="page"]')?.textContent ?? '';
const nav = (host: HTMLElement, label: string) => click([...host.querySelectorAll<HTMLElement>('nav button')].find((b) => b.textContent?.includes(label)));

describe('where the Windows app opens (D404)', () => {
  it("a receptionist's app opens on the desk page and lists today's tours", async () => {
    const { host } = await signedIn('receptionist');
    expect(current(host)).toContain('Home');
    expect(host.querySelector('.desk')).not.toBeNull();
    await vi.waitFor(async () => {
      await flush(1);
      if (!host.querySelector('[data-testid="desk-tour-T1"]')) throw new Error('no tour row yet');
    });
  });

  it("a manager's app opens on the calendar", async () => {
    const { host } = await signedIn('manager');
    expect(current(host)).toContain('Calendar');
    expect(host.querySelector('.desk')).toBeNull();
  });

  it('a desk tour row opens the calendar on that tour', async () => {
    const { host } = await signedIn('receptionist');
    await vi.waitFor(async () => {
      await flush(1);
      if (!host.querySelector('[data-testid="desk-tour-T1"]')) throw new Error('no tour row yet');
    });
    await click(host.querySelector('[data-testid="desk-tour-T1"]'));
    expect(current(host)).toContain('Calendar');
    expect(host.querySelector('[data-testid="tour-detail"]')?.textContent).toContain('Gal Cohen');
  });
});

describe('a notice in Activity', () => {
  it('a tour notice opens the tour', async () => {
    const { host } = await signedIn('receptionist');
    await nav(host, 'Activity');
    await click(host.querySelector('[data-notification="n-tour"]'));
    await click(must(buttonByText(host, 'Open tour'), 'open tour'));
    await vi.waitFor(async () => {
      await flush(1);
      if (!host.querySelector('[data-testid="tour-detail"]')) throw new Error('no tour detail yet');
    });
    expect(current(host)).toContain('Calendar');
  });

  it('an appointment notice opens the appointment', async () => {
    const { host, call } = await signedIn('receptionist');
    await nav(host, 'Activity');
    await click(host.querySelector('[data-notification="n-appointment"]'));
    await click(must(buttonByText(host, 'Open appointment'), 'open appointment'));
    await vi.waitFor(async () => {
      await flush(1);
      if (!host.querySelector('[data-testid="detail-pane"]')) throw new Error('no appointment detail yet');
    });
    expect(current(host)).toContain('Calendar');
    expect(callsOf(call, 'appointment').length).toBeGreaterThan(0);
  });
});
