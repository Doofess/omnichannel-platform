import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Appointment, Tour } from '@omni/api-contract';
import { buttonByText, cleanup, click, flush, stubMatchMedia, typeInto } from '../helpers';
import { installBookApi, mountCalendar } from '../appointments/bookFixtures';
import { tour } from '../tours/fixtures';
import { appt } from './fakeApi';

// Appointment search in the Windows calendar header (S31, D538, D539, D433).

type Hit = { kind: string; upcoming: boolean; appointment?: Appointment; tour?: Tour };
type Page = { data: Hit[]; page: { has_more: boolean; next_cursor: string | null } };

const mk = (id: string, startsAt: string, name: string, over: Partial<Appointment> = {}): Appointment =>
  appt(startsAt, new Date(Date.parse(startsAt) + 3_600_000).toISOString().replace('.000Z', 'Z'), { id, member: { id: `m-${id}`, display_name: name }, ...over });
const up = (a: Appointment): Hit => ({ kind: 'appointment', upcoming: true, appointment: a });
const past = (a: Appointment): Hit => ({ kind: 'appointment', upcoming: false, appointment: a });
const page = (data: Hit[], next: string | null = null): Page => ({ data, page: { has_more: next !== null, next_cursor: next } });

const must = <T,>(v: T | null | undefined, what: string): T => {
  if (v === null || v === undefined) throw new Error(`${what} not found`);
  return v;
};
const input = (host: ParentNode) => host.querySelector<HTMLInputElement>('input.cal-search')!;
const results = (host: ParentNode) => host.querySelector<HTMLElement>('[data-testid="search-results"]');
const searchCalls = (call: ReturnType<typeof installBookApi>) => call.mock.calls.filter((c) => c[0] === 'searchAppointments');
const ids = (host: ParentNode) => [...host.querySelectorAll<HTMLElement>('[data-testid="search-results"] [data-appt]')].map((b) => b.dataset.appt);

const advance = async (ms: number) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
  await flush();
};
async function mount(handlers: Record<string, (...a: unknown[]) => unknown> = {}, props: Parameters<typeof mountCalendar>[0] = {}) {
  const call = installBookApi({ appointments: () => ({ data: [], page: { has_more: false, next_cursor: null } }), tours: () => [], ...handlers });
  const host = mountCalendar({ accountId: 'acc1', ...props });
  await flush();
  return { host, call };
}

beforeEach(() => {
  stubMatchMedia(() => false);
  localStorage.clear();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the calendar search box', () => {
  it('one character sends nothing, two characters send one search after 300 ms', async () => {
    const { host, call } = await mount({ searchAppointments: () => page([]) });
    expect(input(host).getAttribute('aria-label')).toBe('Search appointments');
    expect(input(host).placeholder).toBe('Search appointments');
    await typeInto(input(host), 'a');
    await advance(1000);
    expect(searchCalls(call)).toHaveLength(0);
    expect(results(host)).toBeNull();
    await typeInto(input(host), 'al');
    await advance(299);
    expect(searchCalls(call)).toHaveLength(0);
    await advance(1);
    expect(searchCalls(call)).toHaveLength(1);
    expect(searchCalls(call)[0]!.slice(1, 4)).toEqual(['b1', 'manager', expect.objectContaining({ search: 'al' })]);
  });

  it('results replace the grid, grouped by part and day', async () => {
    const { host } = await mount({
      searchAppointments: () =>
        page([
          up(mk('U1', '2026-10-26T08:00:00Z', 'Alon')),
          up(mk('U2', '2026-10-26T10:00:00Z', 'Alma')),
          up(mk('U3', '2026-10-27T08:00:00Z', 'Alit')),
          past(mk('H1', '2026-10-20T08:00:00Z', 'Alex')),
        ]),
    });
    expect(host.querySelector('.cal-grid [data-testid="time-grid"]')).not.toBeNull();
    await typeInto(input(host), 'al');
    await advance(300);
    const root = results(host)!;
    expect(root).not.toBeNull();
    expect(root.classList.contains('lv')).toBe(true);
    expect(host.querySelector('.cal-grid [data-testid="time-grid"]')).toBeNull();
    expect([...root.querySelectorAll('h2.lv-part')].map((h) => h.textContent)).toEqual(['Upcoming', 'History']);
    expect([...root.querySelectorAll<HTMLElement>('section.lv-day')].map((s) => s.dataset.listDay)).toEqual(['2026-10-26', '2026-10-27', '2026-10-20']);
    expect([...root.querySelectorAll<HTMLElement>('section.lv-day')[0]!.querySelectorAll<HTMLElement>('button.lv-row[data-appt]')].map((b) => b.dataset.appt)).toEqual(['U1', 'U2']);
  });

  it("an older term's late answer never replaces a newer term's results", async () => {
    const resolvers: Record<string, (p: Page) => void> = {};
    const { host } = await mount({
      searchAppointments: (...a: unknown[]) => new Promise<Page>((res) => void (resolvers[(a[2] as { search: string }).search] = res)),
    });
    await typeInto(input(host), 'al');
    await advance(300);
    await typeInto(input(host), 'ali');
    await advance(300);
    await act(async () => resolvers.ali!(page([up(mk('NEW', '2026-10-26T08:00:00Z', 'Alina'))])));
    await flush();
    await act(async () => resolvers.al!(page([up(mk('OLD', '2026-10-26T09:00:00Z', 'Alon'))])));
    await flush();
    expect(ids(host)).toEqual(['NEW']);
  });

  it('a row opens the detail pane and a tour row opens the tour', async () => {
    const t = tour({ id: 'T9', starts_at: '2026-10-27T08:00:00Z', ends_at: '2026-10-27T08:10:00Z' });
    const a = mk('A1', '2026-10-26T08:00:00Z', 'Alon');
    const { host } = await mount({
      searchAppointments: () => page([up(a), { kind: 'tour', upcoming: true, tour: t }, { kind: 'future-kind', upcoming: true }]),
      appointment: () => a,
      tour: () => t,
    });
    await typeInto(input(host), 'al');
    await advance(300);
    expect(results(host)!.querySelectorAll('button.lv-row')).toHaveLength(2);
    await act(async () => void host.querySelector<HTMLElement>('[data-appt="A1"]')!.click());
    await flush();
    expect(host.querySelector('[data-testid="detail-pane"]')).not.toBeNull();
    expect(host.querySelector('[data-appt="A1"]')!.getAttribute('aria-pressed')).toBe('true');
    await act(async () => void host.querySelector<HTMLElement>('[data-tour="T9"]')!.click());
    await flush();
    expect(host.querySelector('[data-testid="tour-detail"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="detail-pane"]')).toBeNull();
  });

  it('Escape clears the box and brings the grid back', async () => {
    const { host } = await mount({ searchAppointments: () => page([up(mk('U1', '2026-10-26T08:00:00Z', 'Alon'))]) });
    await typeInto(input(host), 'al');
    await advance(300);
    expect(results(host)).not.toBeNull();
    await act(async () => void input(host).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
    await flush();
    expect(input(host).value).toBe('');
    expect(results(host)).toBeNull();
    expect(host.querySelector('.cal-grid [data-testid="time-grid"]')).not.toBeNull();
  });

  it('load more appends the next page', async () => {
    const { host, call } = await mount({
      searchAppointments: (...a: unknown[]) =>
        (a[2] as { cursor?: string }).cursor
          ? page([up(mk('P2', '2026-10-27T08:00:00Z', 'Alma'))])
          : page([up(mk('P1', '2026-10-26T08:00:00Z', 'Alon'))], 'c1'),
    });
    await typeInto(input(host), 'al');
    await advance(300);
    expect(ids(host)).toEqual(['P1']);
    const more = [...results(host)!.querySelectorAll('button')].find((b) => b.textContent === 'Load more')!;
    await act(async () => void more.click());
    await flush();
    expect(ids(host)).toEqual(['P1', 'P2']);
    expect(searchCalls(call)[1]![3]).toEqual(expect.objectContaining({ search: 'al', cursor: 'c1' }));
    expect([...results(host)!.querySelectorAll('button')].some((b) => b.textContent === 'Load more')).toBe(false);
  });

  it('a change in the detail pane re-reads the results', async () => {
    const a = mk('A1', '2026-10-26T08:00:00Z', 'Alon', { version: 7, allowed_actions: ['cancel'] });
    const b = mk('B1', '2026-10-27T08:00:00Z', 'Alma');
    let cancelled = false;
    const { host, call } = await mount(
      {
        searchAppointments: () => page(cancelled ? [up(b)] : [up(a), up(b)]),
        appointment: () => ({ ...a, allowed_actions: ['cancel'] }),
        cancelAppointment: () => {
          cancelled = true;
          return { ...a, status: 'cancelled', version: 8 };
        },
      },
      { noChargeCancel: true },
    );
    await typeInto(input(host), 'al');
    await advance(300);
    expect(ids(host)).toEqual(['A1', 'B1']);
    await click(host.querySelector('[data-appt="A1"]'));
    const pane = must(host.querySelector<HTMLElement>('[data-testid="detail-pane"]'), 'detail pane');
    await click(buttonByText(pane, 'Cancel appointment'));
    const dialog = must(host.querySelector<HTMLDialogElement>('dialog[aria-label="Cancel Appointment"]'), 'cancel dialog');
    const reason = must(dialog.querySelector('textarea'), 'reason');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(reason, 'Member is ill');
      reason.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(buttonByText(dialog, 'Confirm cancellation'));
    await flush();
    expect(call.mock.calls.filter((c) => c[0] === 'cancelAppointment')).toHaveLength(1);
    expect(searchCalls(call)).toHaveLength(2);
    expect(searchCalls(call)[1]![3]).toEqual(expect.objectContaining({ search: 'al' }));
    expect(searchCalls(call)[1]![3]).not.toHaveProperty('cursor');
    expect(ids(host)).toEqual(['B1']);
  });

  it('no results shows "No appointments found."', async () => {
    const { host } = await mount({ searchAppointments: () => page([]) });
    await typeInto(input(host), 'zz');
    await advance(300);
    expect(results(host)!.querySelector('p.lv-empty')!.textContent).toBe('No appointments found.');
  });
});
