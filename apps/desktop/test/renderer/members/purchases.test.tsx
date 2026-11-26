// @vitest-environment jsdom
import { powersOf } from '../powers';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PurchaseHistory, PurchaseRow } from '@omni/api-contract';
import { requestPowers } from '@omni/client-core/requests';
import { salesPowers } from '@omni/client-core/sales';
import { Providers } from '../../../src/renderer/app/Providers';
import { MembersPage } from '../../../src/renderer/members/MembersPage';
import { dialogOf, en, member, must, problem, PROVIDERS, TYPES } from '../appointments/bookFixtures';
import { installApi, type Handler } from '../calendar/fakeApi';
import { buttonByText, cleanup, click, render, stubMatchMedia } from '../helpers';

// Purchase totals and the full history on the member page (plan 35 task 5, D329). Every wait is a vi.waitFor: a cold
// first run is slower than one flush.
beforeEach(() => {
  stubMatchMedia(() => false);
  // Real timers: vi.waitFor must really wait. setSystemTime alone mocks Date.
  vi.setSystemTime(new Date('2026-11-10T10:00:00Z'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const CONSULTANT = ['history.read_counts', 'history.read_amounts'];
const TRAINER = ['history.read_counts'];
const NIS = '₪';

const row = (over: Partial<PurchaseRow>): PurchaseRow => ({
  sale_id: 's1',
  source: 'sale',
  kind: 'personal',
  size: 12,
  level: 2,
  price_minor: 108000,
  sold_on: '2026-11-03',
  sold_by: { staff_id: 'S9', display_name: 'Noa Seller' },
  reason: null,
  partner: null,
  ...over,
});

// Newest first, as the server sends them.
const HISTORY: PurchaseHistory = {
  sales: [
    row({ sale_id: 's4', source: 'free_workout', size: 1, level: null, price_minor: undefined, sold_on: '2026-11-05', reason: 'Make-up class' }),
    row({ sale_id: 's3', kind: 'couples', size: 6, level: 3, price_minor: 90000, sold_on: '2026-11-04', partner: { member_id: 'M3', display_name: 'Dalia Linked' } }),
    row({ sale_id: 's2', source: 'sale', sold_on: '2026-11-03' }),
    row({ sale_id: 's1', source: 'import', size: 24, level: null, price_minor: 0, sold_on: '2026-10-01', sold_by: null }),
  ],
  totals: {
    personal: { packages: 2, workouts: 36, total_minor: 108000 },
    couples: { packages: 1, workouts: 6, total_minor: 90000 },
    free_workouts: { personal: 1, couples: 2 },
  },
};

// The trainer's reply: the server leaves every NIS key out.
const TRAINER_HISTORY: PurchaseHistory = {
  sales: [row({ sale_id: 's2', price_minor: undefined }), row({ sale_id: 's1', source: 'import', size: 24, level: null, price_minor: undefined, sold_on: '2026-10-01', sold_by: null })],
  totals: {
    personal: { packages: 2, workouts: 36 },
    couples: { packages: 0, workouts: 0 },
    free_workouts: { personal: 0, couples: 0 },
  },
};

type Role = 'consultant' | 'trainer' | 'manager';

function mount(role: Role, permissions: string[], handlers: Record<string, Handler> = {}, extra: { give?: boolean } = {}) {
  const call = installApi({
    members: () => ({ data: [member({ id: 'M1' })], next_cursor: null }),
    member: () => member({ id: 'M1' }),
    listPackages: () => [],
    providers: () => PROVIDERS,
    standingSeries: () => [],
    appointments: () => ({ data: [], next_cursor: null }),
    appointmentTypes: () => TYPES,
    purchases: () => HISTORY,
    giveFreeWorkout: () => ({ package: {}, member: member({ id: 'M1', version: 4 }) }),
    ...handlers,
  });
  const host = render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Providers me={en}>
        <MembersPage
          branchId="b1"
          role={role}
          staff={powersOf(role)}
          ownStaffId="S1"
          selectedId="M1"
          sales={salesPowers(permissions)}
          powers={requestPowers(extra.give ? ['credits.grant_free_workout'] : [])}
        />
      </Providers>
    </QueryClientProvider>,
  );
  return { host, call };
}

const calls = (call: ReturnType<typeof vi.fn>, method: string) => call.mock.calls.filter((c) => c[0] === method);
// Each poll flushes React inside its own act, then checks: an act that spans the whole wait would hold every render back.
const until = (fn: () => void) =>
  vi.waitFor(
    async () => {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });
      fn();
    },
    { timeout: 4000, interval: 20 },
  );
const section = (host: ParentNode) => host.querySelector<HTMLElement>('[data-testid="section-purchases"]');
const headers = (s: ParentNode) => [...s.querySelectorAll('th')].map((h) => h.textContent);
const pageLoaded = (host: ParentNode) => until(() => expect(host.querySelector('[data-testid="section-credit"]')).not.toBeNull());
const sectionShown = (host: ParentNode) => until(() => expect(section(host)).not.toBeNull());

describe('the totals', () => {
  it('a consultant sees personal and couples rows with packages, workouts and amount, and the free-workout counts', async () => {
    const { host, call } = mount('consultant', CONSULTANT);
    await sectionShown(host);
    const s = must(section(host), 'section');
    expect(calls(call, 'purchases')[0]!.slice(1)).toEqual(['b1', 'M1', 'consultant']);
    expect(headers(s)).toEqual(expect.arrayContaining(['Packages', 'Sessions', `Amount (${NIS})`]));
    const personal = must(s.querySelector('[data-row="personal"]'), 'personal row');
    expect(personal.textContent).toContain('Personal');
    expect(personal.textContent).toContain('2');
    expect(personal.textContent).toContain('36');
    expect(personal.textContent).toContain('1,080');
    const couples = must(s.querySelector('[data-row="couples"]'), 'couples row');
    expect(couples.textContent).toContain('Couples');
    expect(couples.textContent).toContain('900');
    expect(s.textContent).toContain('Free sessions: personal 1 · couples 2');
  });
});

describe('the history window', () => {
  it('opens centred and lists the rows newest first with item, price, who, reason and partner', async () => {
    const { host } = mount('consultant', CONSULTANT);
    await sectionShown(host);
    await click(must(buttonByText(host, 'Purchase history'), 'open button'));
    const d = must(dialogOf(host, 'Purchase History'), 'history window');
    const rows = [...d.querySelectorAll<HTMLElement>('[data-sale]')];
    expect(rows.map((r) => r.dataset.sale)).toEqual(['s4', 's3', 's2', 's1']);
    expect(rows[0]!.textContent).toContain('Free session, Personal');
    expect(rows[0]!.textContent).toContain('Given by Noa Seller');
    expect(rows[0]!.textContent).toContain('Reason: Make-up class');
    expect(rows[1]!.textContent).toContain('Couples, pack of 6, level 3');
    expect(rows[1]!.textContent).toContain('900');
    expect(rows[1]!.textContent).toContain('With Dalia Linked');
    expect(rows[2]!.textContent).toContain('Personal, pack of 12, level 2');
    expect(rows[2]!.textContent).toContain('1,080');
    expect(rows[2]!.textContent).toContain('Sold by Noa Seller');
    expect(rows[3]!.textContent).toContain('Imported from the previous system');
  });

  it('an empty history says so', async () => {
    const empty: PurchaseHistory = {
      sales: [],
      totals: { personal: { packages: 0, workouts: 0, total_minor: 0 }, couples: { packages: 0, workouts: 0, total_minor: 0 }, free_workouts: { personal: 0, couples: 0 } },
    };
    const { host } = mount('consultant', CONSULTANT, { purchases: () => empty });
    await sectionShown(host);
    await click(must(buttonByText(host, 'Purchase history'), 'open button'));
    expect(must(dialogOf(host, 'Purchase History'), 'window').textContent).toContain('No purchases yet.');
  });
});

describe('Review Focus 1: a trainer sees no NIS', () => {
  it('a reply without total_minor or price_minor shows no amount column, no NIS sign and no amount cell', async () => {
    const { host } = mount('trainer', TRAINER, { purchases: () => TRAINER_HISTORY });
    await sectionShown(host);
    const s = must(section(host), 'section');
    expect(headers(s)).not.toContain(`Amount (${NIS})`);
    expect(s.textContent).not.toContain(NIS);
    expect(s.querySelectorAll('[data-amount]')).toHaveLength(0);
    await click(must(buttonByText(host, 'Purchase history'), 'open button'));
    const d = must(dialogOf(host, 'Purchase History'), 'window');
    expect(d.textContent).not.toContain(NIS);
    expect(d.querySelectorAll('[data-amount]')).toHaveLength(0);
    expect(d.textContent).toContain('Personal, pack of 12, level 2');
    expect(d.textContent).toContain('Imported from the previous system');
  });

  it('a role with the amounts permission still prints none when the reply carries none', async () => {
    const { host } = mount('consultant', CONSULTANT, { purchases: () => TRAINER_HISTORY });
    await sectionShown(host);
    expect(headers(must(section(host), 'section'))).not.toContain(`Amount (${NIS})`);
  });

  it('FORBIDDEN renders no section, no button and no banner', async () => {
    const { host, call } = mount('trainer', TRAINER, { purchases: () => ({ ok: false, problem: { status: 403, code: 'FORBIDDEN', fieldErrors: [] } }) });
    await until(() => expect(calls(call, 'purchases')).toHaveLength(1));
    await pageLoaded(host);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    }); // a settled window: the reads have answered
    expect(section(host)).toBeNull();
    expect(buttonByText(host, 'Purchase history')).toBeNull();
    expect(host.querySelector('[data-testid="purchases-failure"]')).toBeNull();
    expect(host.querySelectorAll('.banner, [role="alert"]')).toHaveLength(0);
  });

  it('another failure shows the failure text with a retry', async () => {
    let n = 0;
    const { host } = mount('consultant', CONSULTANT, { purchases: () => (n++ === 0 ? problem('INTERNAL') : HISTORY) });
    await until(() => expect(host.querySelector('[data-testid="purchases-failure"]')).not.toBeNull());
    const f = must(host.querySelector<HTMLElement>('[data-testid="purchases-failure"]'), 'failure');
    await click(must(buttonByText(f, 'Try again'), 'retry'));
    await sectionShown(host);
  });
});

describe('the gate', () => {
  it('a role without history.read_counts makes no call and renders nothing', async () => {
    const { host, call } = mount('manager', []);
    await pageLoaded(host);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    }); // a settled window: the reads have answered
    expect(calls(call, 'purchases')).toHaveLength(0);
    expect(section(host)).toBeNull();
    expect(buttonByText(host, 'Purchase history')).toBeNull();
  });
});

describe('after a write', () => {
  it('a successful free-workout give reads the purchases again', async () => {
    const { host, call } = mount('manager', CONSULTANT, {}, { give: true });
    await sectionShown(host);
    expect(calls(call, 'purchases')).toHaveLength(1);
    await click(must(buttonByText(host, 'Free session'), 'give'));
    const d = must(dialogOf(host, 'Free Session'), 'give window');
    await act(async () => {
      const el = d.querySelector('textarea')!;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, 'Make-up');
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(must(buttonByText(d, 'Add'), 'add'));
    await click(must(buttonByText(must(dialogOf(host, 'Add a Free Session'), 'confirm'), 'Add'), 'confirm add'));
    await until(() => expect(calls(call, 'giveFreeWorkout')).toHaveLength(1));
    await until(() => expect(calls(call, 'purchases').length).toBeGreaterThan(1));
  });
});

describe('purchases cache per role', () => {
  it('a role switch never shows the history the previous role read', async () => {
    const { createRoot } = await import('react-dom/client');
    const { usePurchases } = await import('../../../src/renderer/members/usePurchases');
    installApi({
      // The trainer's answer never arrives: only a cached copy could show anything.
      purchases: (_b: unknown, _m: unknown, role: unknown) => (role === 'trainer' ? new Promise(() => {}) : HISTORY),
    });
    const client = new QueryClient();
    function Probe({ role }: { role: 'manager' | 'trainer' }) {
      const { data } = usePurchases('B1', role, 'M1', true);
      return <span data-testid="probe">{data ? String(data.sales.length) : 'none'}</span>;
    }
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const show = (role: 'manager' | 'trainer') =>
      act(() => root.render(<QueryClientProvider client={client}><Probe role={role} /></QueryClientProvider>));
    show('manager');
    await until(() => expect(host.textContent).toBe('4'));
    show('trainer');
    await act(async () => void (await new Promise((r) => setTimeout(r, 20))));
    expect(host.textContent).toBe('none');
    act(() => root.unmount());
    host.remove();
  });
});
