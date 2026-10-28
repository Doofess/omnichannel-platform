import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, stubMatchMedia } from '../helpers';
import { flush } from './fakeApi';
import { ACCOUNT, at, cell, chipsIn, chooseView, mount, serve, viewButton } from './viewsFixtures';

beforeEach(() => {
  stubMatchMedia(() => false);
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function click(el: Element | null | undefined) {
  expect(el, 'the element to click').toBeTruthy();
  await act(async () => void (el as HTMLElement).click());
  await flush();
}
const title = (host: ParentNode) => host.querySelector('.cal-title')!.textContent!.replace(/[⁦⁩]/g, '');
const root = (host: ParentNode) => host.querySelector<HTMLElement>('.cal')!;
const stored = () => localStorage.getItem(`omni.calendarView.${ACCOUNT}`);

describe('month view', () => {
  it('month view of October 2026 is a Sunday-first grid starting 27 Sep and ending 31 Oct, with the September days muted', async () => {
    serve([]);
    const host = mount();
    await flush();
    await chooseView(host, 'month');
    const cells = [...host.querySelectorAll<HTMLElement>('[data-month-cell]')];
    expect(cells).toHaveLength(35); // 31 Oct 2026 is a Saturday, so no November day is needed
    expect(cells[0]!.dataset.monthCell).toBe('2026-09-27');
    expect(cells.at(-1)!.dataset.monthCell).toBe('2026-10-31');
    const muted = cells.filter((c) => c.dataset.outside === 'true').map((c) => c.dataset.monthCell!);
    expect(muted).toEqual(['2026-09-27', '2026-09-28', '2026-09-29', '2026-09-30']);
    expect(muted.every((d) => d < '2026-10-01' || d > '2026-10-31')).toBe(true);
    expect(cells.filter((c) => c.dataset.outside !== 'true')).toHaveLength(31);
  });

  it('each day lists its appointments as chips with time and member name in start order', async () => {
    // 14 Oct is summer time (UTC+3): 05:00Z is 08:00 and 06:30Z is 09:30. The later one comes first from the server.
    serve([at('2026-10-14T06:30:00Z', 'Bea'), at('2026-10-14T05:00:00Z', 'Avi'), at('2026-10-15T07:00:00Z', 'Cal')]);
    const host = mount();
    await flush();
    await chooseView(host, 'month');
    const chips = chipsIn(host, '2026-10-14');
    expect(chips.map((c) => c.querySelector('[data-chip-time]')!.textContent)).toEqual(['08:00', '09:30']);
    expect(chips.map((c) => c.querySelector('[data-chip-name]')!.textContent)).toEqual(['Avi', 'Bea']);
    expect(chips[0]!.querySelector('[data-chip-time]')!.closest('[dir="ltr"]')).not.toBeNull();
    expect(chipsIn(host, '2026-10-15')).toHaveLength(1);
  });

  it("a day with more appointments than fit shows '+N more'; clicking it opens that day in day view and the remembered view stays month", async () => {
    serve(['05', '06', '07', '08', '09'].map((h, i) => at(`2026-10-20T${h}:00:00Z`, `M${i}`)));
    const host = mount();
    await flush();
    await chooseView(host, 'month');
    expect(chipsIn(host, '2026-10-20')).toHaveLength(3);
    const more = cell(host, '2026-10-20')!.querySelector<HTMLElement>('[data-more]');
    expect(more?.textContent).toBe('+2 more');
    await click(more);
    expect(root(host).dataset.calView).toBe('day');
    expect(root(host).dataset.selectedDay).toBe('2026-10-20');
    expect(stored()).toBe('month');
    // Choosing Month again returns to the grid; the day number opens a day the same way.
    await chooseView(host, 'month');
    await click(cell(host, '2026-10-03')!.querySelector('[data-day-btn]'));
    expect(root(host).dataset.selectedDay).toBe('2026-10-03');
    expect(root(host).dataset.calView).toBe('day');
    expect(stored()).toBe('month');
  });

  it('clicking a chip opens its details pane', async () => {
    serve([at('2026-10-14T05:00:00Z', 'Avi')]);
    const host = mount();
    await flush();
    await chooseView(host, 'month');
    expect(host.querySelector('[data-testid="detail-pane"]')).toBeNull();
    await click(chipsIn(host, '2026-10-14')[0]);
    const pane = host.querySelector<HTMLElement>('[data-testid="detail-pane"]');
    expect(pane).not.toBeNull();
    expect(pane!.textContent).toContain('Avi');
  });

  it("month chips can't be dragged and a click on an empty cell opens no booking dialog", async () => {
    serve([at('2026-10-14T05:00:00Z', 'Avi', 'S1', { allowed_actions: ['move'] })]);
    const host = mount();
    await flush();
    await chooseView(host, 'month');
    const chip = chipsIn(host, '2026-10-14')[0]!;
    expect(chip).toBeDefined();
    expect(chip.dataset.draggable).toBeUndefined();
    await act(async () => {
      chip.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, buttons: 1, clientX: 5, clientY: 5 }));
      chip.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, buttons: 1, clientX: 5, clientY: 80 }));
      chip.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, buttons: 0, clientX: 5, clientY: 80 }));
    });
    expect(cell(host, '2026-10-22')).not.toBeNull();
    await click(cell(host, '2026-10-22'));
    expect(document.querySelector('dialog')).toBeNull();
    expect(host.querySelector('.tg-slots')).toBeNull();
    expect(root(host).dataset.calView).toBe('month');
  });

  it('prev and next step one month; the title shows the month and year', async () => {
    const call = serve([]);
    const host = mount();
    await flush();
    await chooseView(host, 'month');
    expect(title(host)).toBe('October 2026');
    await click(host.querySelector('[aria-label="Next month"]'));
    expect(title(host)).toBe('November 2026');
    expect(cell(host, '2026-11-15')).not.toBeNull();
    expect(cell(host, '2026-11-15')?.dataset.outside).toBeUndefined();
    // November 2026 starts on a Sunday and ends on a Monday: the grid runs on to Saturday 5 Dec, muted.
    expect(cell(host, '2026-12-05')?.dataset.outside).toBe('true');
    expect(cell(host, '2026-10-31')).toBeNull();
    await click(host.querySelector('[aria-label="Previous month"]'));
    await click(host.querySelector('[aria-label="Previous month"]'));
    expect(title(host)).toBe('September 2026');
    // The grid is read inside the server's 744-hour cap: a 35-day grid is 840 hours, so it goes in two requests.
    const spans = call.mock.calls.filter((c) => c[0] === 'calendar').map((c) => c[3] as { from: string; to: string });
    expect(spans.length).toBeGreaterThan(0);
    expect(spans.every((s) => (Date.parse(s.to) - Date.parse(s.from)) / 3_600_000 <= 744)).toBe(true);
  });

  it("a trainer's month shows only their own appointments", async () => {
    const call = serve([at('2026-10-14T05:00:00Z', 'Mine', 'S1'), at('2026-10-14T06:00:00Z', 'Theirs', 'S2')]);
    const host = mount({ roles: ['trainer'], ownStaffId: 'S1' });
    await flush();
    await chooseView(host, 'month');
    expect(chipsIn(host, '2026-10-14').map((c) => c.querySelector('[data-chip-name]')?.textContent)).toEqual(['Mine']);
    const queries = call.mock.calls.filter((c) => c[0] === 'calendar').map((c) => c[3] as { provider_staff_id?: string });
    expect(queries.every((q) => q.provider_staff_id === 'S1')).toBe(true);
    expect(host.querySelector('[data-testid="provider-filter"]')).toBeNull();
  });
});

describe('list view', () => {
  it('list view groups upcoming appointments by date and follows the provider filter', async () => {
    serve([at('2026-10-14T05:00:00Z', 'Avi', 'S1'), at('2026-10-14T07:00:00Z', 'Bea', 'S2'), at('2026-10-16T05:00:00Z', 'Cal', 'S1')]);
    const host = mount();
    await flush();
    await chooseView(host, 'list');
    const days = [...host.querySelectorAll<HTMLElement>('[data-list-day]')];
    expect(days.map((d) => d.dataset.listDay)).toEqual(['2026-10-14', '2026-10-16']);
    expect(days[0]!.querySelectorAll('[data-list-row]')).toHaveLength(2);
    const select = host.querySelector<HTMLSelectElement>('[data-testid="provider-filter"]')!;
    await act(async () => {
      select.value = 'S1';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flush();
    expect([...host.querySelectorAll('[data-list-row]')].map((r) => r.querySelector('[data-row-name]')?.textContent)).toEqual(['Avi', 'Cal']);
    await click(host.querySelector('[data-list-row]'));
    expect(host.querySelector('[data-testid="detail-pane"]')).not.toBeNull();
  });
});

describe('remembered view', () => {
  it('the chosen view survives a remount; storage throwing gives week', async () => {
    serve([]);
    let host = mount();
    await flush();
    expect(root(host).dataset.calView).toBe('week'); // first time
    await chooseView(host, 'month');
    expect(stored()).toBe('month');
    cleanup();
    host = mount();
    await flush();
    expect(root(host).dataset.calView).toBe('month');
    expect(viewButton(host, 'month')!.getAttribute('aria-pressed')).toBe('true');
    cleanup();
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    host = mount();
    await flush();
    expect(root(host).dataset.calView).toBe('week');
    await chooseView(host, 'list'); // a write that throws still switches for this run
    expect(root(host).dataset.calView).toBe('list');
  });
});
