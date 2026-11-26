// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MonthTotals } from '@omni/api-contract';
import { formatNis, salesPowers } from '@omni/client-core/sales';
import { App } from '../../../src/renderer/app/App';
import { Providers } from '../../../src/renderer/app/Providers';
import { sectionsFor } from '../../../src/renderer/app/routes';
import { SalesPage } from '../../../src/renderer/sales/SalesPage';
import { dana, installAuth, okResult } from '../auth/fakeAuth';
import { en, must } from '../appointments/bookFixtures';
import { installApi, flush, type Handler } from '../calendar/fakeApi';
import { buttonByText, cleanup, click, flush as flushN, pasteInto, render, setNavigatorLanguage, stubMatchMedia, typeInto } from '../helpers';

// Only Date is faked: Temporal.Now reads it, and real timers keep the query flushes working (as in the requests test).
const NOW = '2026-11-10T10:00:00Z';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  setNavigatorLanguage('en-US');
  stubMatchMedia(() => false);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const MANAGER = ['reports.branch_totals', 'price_list.read', 'history.read_counts'];
const RECEPTIONIST = ['price_list.read'];
const TRAINER = ['history.read_counts'];

const month = (ym: string, over: Partial<MonthTotals> = {}): MonthTotals => ({
  month: ym,
  personal: { packages: 0, total_minor: 0 },
  couples: { packages: 0, total_minor: 0 },
  free_workouts: { personal: 0, couples: 0 },
  ...over,
});

// The server sends months oldest first.
const MONTHS: MonthTotals[] = [
  month('2026-09', { personal: { packages: 2, total_minor: 216000 }, free_workouts: { personal: 1, couples: 0 } }),
  month('2026-10', { personal: { packages: 1, total_minor: 108000 }, couples: { packages: 1, total_minor: 200000 }, free_workouts: { personal: 2, couples: 1 } }),
  month('2026-11', { couples: { packages: 3, total_minor: 450050 } }),
];

const wrap = (ui: ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <Providers me={en}>{ui}</Providers>
  </QueryClientProvider>
);

function mountPage(perms: string[], extra: Record<string, Handler> = {}) {
  const call = installApi({
    monthlyTotals: () => ({ months: MONTHS }),
    priceList: () => ({ prices: [{ price_id: 'p1', kind: 'personal', size: 12, level: 2, price_minor: 108000, version: 1 }] }),
    ...extra,
  });
  const host = render(wrap(<SalesPage branchId="b1" role="manager" powers={salesPowers(perms)} />));
  return { host, call };
}

const calls = (call: ReturnType<typeof vi.fn>, m: string) => call.mock.calls.filter((c) => c[0] === m);
const queryOf = (c: unknown[]) => c[2] as { from: string; to: string };
const press = (scope: ParentNode, text: string) => click(must(buttonByText(scope, text), `button ${text}`));

describe('sections', () => {
  it('Sales follows the permissions flag, placed right after members', () => {
    expect(sectionsFor('manager', { sales: true })).toContain('sales');
    expect(sectionsFor('trainer', { sales: false })).not.toContain('sales');
    expect(sectionsFor('manager')).not.toContain('sales');
    const s = sectionsFor('manager', { sales: true });
    expect(s.indexOf('sales')).toBe(s.indexOf('members') + 1);
  });
});

describe('page', () => {
  it('a receptionist opens on the price list with no Monthly totals tab and no totals call', async () => {
    const { host, call } = mountPage(RECEPTIONIST);
    await flush();
    expect(buttonByText(host, 'Monthly Totals')).toBeNull();
    expect(host.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe('Price List');
    expect(calls(call, 'priceList')).toHaveLength(1);
    expect(calls(call, 'monthlyTotals')).toHaveLength(0);
  });

  it('a manager opens on Monthly totals from the 1st of the month 11 months ago to today', async () => {
    const { host, call } = mountPage(MANAGER);
    await flush();
    expect(host.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe('Monthly Totals');
    expect(buttonByText(host, 'Price List')).not.toBeNull();
    expect(calls(call, 'monthlyTotals')).toHaveLength(1);
    expect(queryOf(calls(call, 'monthlyTotals')[0]!)).toEqual({ from: '2025-12-01', to: '2026-11-10' });
    expect([...host.querySelectorAll<HTMLInputElement>('.sl-range input[type="date"]')].map((i) => i.value)).toEqual(['2025-12-01', '2026-11-10']);
  });
});

describe('monthly table', () => {
  it('lists newest first, adds the months in a total row, and shows free workouts as one number', async () => {
    const { host } = mountPage(MANAGER);
    await vi.waitFor(() => expect(host.querySelectorAll('tbody tr[data-month]').length).toBe(3));
    const rows = [...host.querySelectorAll<HTMLElement>('tbody tr[data-month]')];
    expect(rows.map((r) => r.getAttribute('data-month'))).toEqual(['2026-11', '2026-10', '2026-09']);
    const oct = rows[1]!;
    expect(oct.textContent).toContain(formatNis(108000, 'en'));
    expect(oct.textContent).toContain(formatNis(200000, 'en'));
    // personal 2 + couples 1
    expect(must(oct.querySelector('[data-col="free"]'), 'free').textContent).toBe('3');
    expect(must(rows[2]!.querySelector('[data-col="free"]'), 'free').textContent).toBe('1');
    const total = must(host.querySelector<HTMLElement>('tfoot tr'), 'total row');
    expect(total.textContent).toContain('Total');
    expect(must(total.querySelector('[data-col="personal-packages"]'), 'pp').textContent).toBe('3');
    expect(must(total.querySelector('[data-col="personal-amount"]'), 'pa').textContent).toBe(formatNis(324000, 'en'));
    expect(must(total.querySelector('[data-col="couples-packages"]'), 'cp').textContent).toBe('4');
    expect(must(total.querySelector('[data-col="couples-amount"]'), 'ca').textContent).toBe(formatNis(650050, 'en'));
    expect(must(total.querySelector('[data-col="free"]'), 'free').textContent).toBe('4');
  });
});

describe('range', () => {
  const dates = (host: ParentNode) => [...host.querySelectorAll<HTMLInputElement>('.sl-range input[type="date"]')];

  it('From and To are date inputs side by side with their limits', async () => {
    const { host } = mountPage(MANAGER);
    await flush();
    const [from, to] = dates(host) as [HTMLInputElement, HTMLInputElement];
    expect(dates(host)).toHaveLength(2);
    expect(host.querySelector('.sl-range')?.textContent).toContain('From');
    expect(host.querySelector('.sl-range')?.textContent).toContain('To');
    expect([from.min, from.max]).toEqual(['2024-12-01', '2026-11-10']);
    expect([to.min, to.max]).toEqual(['2025-12-01', '2026-11-10']);
  });

  it('choosing a From day asks for the new range', async () => {
    const { host, call } = mountPage(MANAGER);
    await flush();
    await typeInto(dates(host)[0], '2026-09-15');
    await flush();
    expect(dates(host)[0]!.value).toBe('2026-09-15');
    const all = calls(call, 'monthlyTotals');
    expect(all).toHaveLength(2);
    expect(queryOf(all[1]!)).toEqual({ from: '2026-09-15', to: '2026-11-10' });
  });

  it('a cleared date keeps the old one and asks nothing', async () => {
    const { host, call } = mountPage(MANAGER);
    await flush();
    await typeInto(dates(host)[0], '');
    await typeInto(dates(host)[1], '');
    await flush();
    expect(dates(host).map((i) => i.value)).toEqual(['2025-12-01', '2026-11-10']);
    expect(calls(call, 'monthlyTotals')).toHaveLength(1);
    expect(calls(call, 'monthlyTotals').every((c) => queryOf(c as unknown[]).from !== '' && queryOf(c as unknown[]).to !== '')).toBe(true);
  });

  it('a year of five digits keeps the old date, asks nothing and does not break the page', async () => {
    const { host, call } = mountPage(MANAGER);
    await flush();
    // Chromium's date input takes up to six year digits, and such a value is no day the range rules can read.
    await typeInto(dates(host)[0], '20267-11-10');
    await typeInto(dates(host)[1], '20267-11-10');
    await flush();
    expect(dates(host).map((i) => i.value)).toEqual(['2025-12-01', '2026-11-10']);
    expect(host.querySelector('table')).not.toBeNull();
    expect(calls(call, 'monthlyTotals')).toHaveLength(1);
  });

  it('a To after today keeps the old date and asks nothing', async () => {
    const { host, call } = mountPage(MANAGER);
    await flush();
    await typeInto(dates(host)[1], '2026-11-11');
    await typeInto(dates(host)[1], '2100-01-02');
    await flush();
    expect(dates(host)[1]!.value).toBe('2026-11-10');
    expect(calls(call, 'monthlyTotals')).toHaveLength(1);
  });

  it('after midnight a date field that gets the focus allows the new day', async () => {
    const { host } = mountPage(MANAGER);
    await flush();
    const to = dates(host)[1]!;
    expect(to.max).toBe('2026-11-10');
    // 23:30 in Jerusalem on the 10th, then 00:30 on the 11th.
    vi.setSystemTime(new Date('2026-11-10T22:30:00Z'));
    await act(async () => {
      to.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    });
    expect(dates(host)[1]!.max).toBe('2026-11-11');
    await typeInto(dates(host)[1], '2026-11-11');
    await flush();
    expect(dates(host)[1]!.value).toBe('2026-11-11');
  });

  it('a From after To shows the order message and makes no call', async () => {
    const { host, call } = mountPage(MANAGER);
    await flush();
    await typeInto(dates(host)[0], '2026-11-11');
    await flush();
    expect(host.textContent).toContain('The start date is after the end date.');
    expect(host.querySelector('table')).toBeNull();
    expect(calls(call, 'monthlyTotals')).toHaveLength(1);
  });

  it('a range over 24 months shows the length message and makes no call', async () => {
    const { host, call } = mountPage(MANAGER);
    await flush();
    await typeInto(dates(host)[0], '2024-12-15');
    await flush();
    expect(host.textContent).not.toContain('Up to 24 months.');
    expect(calls(call, 'monthlyTotals')).toHaveLength(2);
    await typeInto(dates(host)[0], '2024-11-30');
    await flush();
    expect(host.textContent).toContain('Up to 24 months.');
    expect(calls(call, 'monthlyTotals')).toHaveLength(2);
  });

  it('a month cut by the range says which days it covers', async () => {
    const { host } = mountPage(MANAGER);
    await vi.waitFor(() => expect(host.querySelectorAll('tbody tr[data-month]').length).toBe(3));
    const row = (m: string) => must(host.querySelector<HTMLElement>(`tbody tr[data-month="${m}"]`), m);
    const cov = must(row('2026-11').querySelector<HTMLElement>('.sl-coverage'), 'coverage');
    expect(cov.textContent).toBe('1.11–10.11');
    expect(cov.getAttribute('dir')).toBe('ltr');
    expect(row('2026-10').querySelector('.sl-coverage')).toBeNull();
  });
});

describe('sidebar', () => {
  async function signedIn(roleName: string, perms: string[]) {
    const call = installApi({
      me: () => ({
        account_id: 'acc-dana',
        account_version: 1,
        language: 'en',
        form_of_address: 'female',
        profile_completion_required: false,
        pin_set: true,
        branches: [{ branch_id: 'b1', admission: 'admitted', staff_roles: [roleName], staff_id: 'S1', role_permissions: [{ role: roleName, permissions: perms }] }],
        capabilities: [],
        passkey_enrollment_available: false,
      }),
      calendar: () => [],
      providers: () => [],
      observances: () => ({ observances: [] }),
      myCard: () => ({ card: { staff_id: 'S1' } }),
      notifications: () => ({ data: [], page: { has_more: false, next_cursor: null } }),
      monthlyTotals: () => ({ months: MONTHS }),
      priceList: () => ({ prices: [] }),
    });
    installAuth({}, [dana]);
    (window as unknown as { desktop: Record<string, unknown> }).desktop.inbox = {
      unreadCount: vi.fn().mockResolvedValue(okResult(0)),
      onOpen: vi.fn(() => () => {}),
    };
    const host = render(<App />);
    await flushN(5);
    await click(host.querySelector('[data-testid="remembered-pick"]'));
    await pasteInto(host.querySelectorAll<HTMLInputElement>('input[inputmode="numeric"]')[0]!, '123456');
    await vi.waitFor(async () => {
      await flushN(1);
      if (!host.querySelector('nav')) throw new Error('not signed in yet');
    });
    return { host, call };
  }
  const nav = (host: ParentNode) => host.querySelector('nav')!.textContent ?? '';

  it('a manager sees Sales and it opens', async () => {
    const { host } = await signedIn('manager', MANAGER);
    expect(nav(host)).toContain('Sales');
    await press(must(host.querySelector('nav'), 'nav'), 'Sales');
    await flushN(3);
    expect(host.textContent).toContain('Monthly Totals');
  });

  it('a receptionist sees Sales through price_list.read alone', async () => {
    const { host } = await signedIn('receptionist', RECEPTIONIST);
    expect(nav(host)).toContain('Sales');
  });

  it('a trainer sees no Sales', async () => {
    const { host } = await signedIn('trainer', TRAINER);
    await flushN(3);
    expect(nav(host)).not.toContain('Sales');
  });
});
