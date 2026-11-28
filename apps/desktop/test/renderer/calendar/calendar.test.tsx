import { powersOf } from '../powers';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { todayLocal } from '@omni/client-core';
import { errorMessage } from '@omni/strings';
import { Providers } from '../../../src/renderer/app/Providers';
import { CalendarPage } from '../../../src/renderer/calendar/CalendarPage';
import { PX_PER_HOUR, START_HOUR } from '../../../src/renderer/calendar/TimeGrid';
import { cleanup, render, stubMatchMedia } from '../helpers';
import { pointsTo } from '../ui/pointing';
import { appt, flush, installApi } from './fakeApi';

const en = { language: 'en', form_of_address: null } as const;
const he = { language: 'he', form_of_address: null } as const;

function mount(props: Partial<Parameters<typeof CalendarPage>[0]> = {}, me: typeof en | typeof he = en) {
  return render(
    <Providers me={me}>
      <CalendarPage branchId="b1" roles={['manager']} initialDay="2026-10-25" staff={powersOf(props.role ?? props.roles?.[0] ?? 'manager')} {...props} />
    </Providers>,
  );
}
const blocks = (host: HTMLElement) => [...host.querySelectorAll<HTMLElement>('[data-appt]')];
const key = (k: string) => act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })));
const NO_OBS = () => ({ observances: [] });

beforeEach(() => stubMatchMedia(() => false));
afterEach(cleanup);

describe('staff calendar', () => {
  it('the hour is 144 px tall, as on Android (D517)', () => {
    expect(PX_PER_HOUR).toBe(144);
  });

  it('the day arrows sit on the accent fill and draw the outline only (D445)', async () => {
    installApi({ calendar: () => [], providers: () => [], observances: NO_OBS });
    const host = mount();
    await flush();
    for (const svg of host.querySelectorAll('.cal-nav .cal-iconbtn svg')) {
      expect(svg.querySelectorAll('path')).toHaveLength(1);
      expect(svg.querySelector('path[opacity]')).toBeNull();
    }
  });

  it('the day buttons carry the previous and next carets', async () => {
    installApi({ calendar: () => [], providers: () => [], observances: NO_OBS });
    const host = mount();
    await flush();
    const nav = [...host.querySelectorAll('.cal-nav .cal-iconbtn svg')].map((s) => s.getAttribute('data-icon'));
    expect(nav).toEqual(['caret-left', 'caret-right']);
  });

  it.each([
    ['day', 'calendar-dot', 'Day'],
    ['week', 'calendar-week', 'Week'],
    ['month', 'calendar-dots', 'Month'],
    ['list', 'list-bullets', 'List'],
  ] as const)('the %s view button shows its icon before its word (S33)', async (view, icon, word) => {
    installApi({ calendar: () => [], providers: () => [], observances: NO_OBS });
    const host = mount();
    await flush();
    const button = host.querySelector<HTMLButtonElement>(`.cal-seg button[data-view="${view}"]`)!;
    const first = button.firstElementChild!;
    expect(first.tagName.toLowerCase()).toBe('svg');
    expect(first.getAttribute('data-icon')).toBe(icon);
    expect(first.getAttribute('aria-hidden')).toBe('true');
    expect(button.textContent).toBe(word);
  });

  it.each([
    [he, 'right', 'left'],
    [en, 'left', 'right'],
  ] as const)('the day buttons in %o point %s back and %s forward', async (me, back, forward) => {
    installApi({ calendar: () => [], providers: () => [], observances: NO_OBS });
    const host = mount({}, me);
    await flush();
    const [prev, next] = [...host.querySelectorAll('.cal-nav .cal-iconbtn svg')];
    expect(pointsTo(prev!)).toBe(back);
    expect(pointsTo(next!)).toBe(forward);
  });

  it('week of 25 October 2026 places 09:00 blocks at 09:00', async () => {
    // 24 Oct is still summer time (UTC+3), 25 Oct has 25 hours and 26 Oct is winter time (UTC+2). The week starts on
    // Sunday, so 24 Oct is the last day of the week before: both weeks are read.
    const all = [
      appt('2026-10-24T06:00:00Z', '2026-10-24T07:00:00Z'),
      appt('2026-10-25T07:00:00Z', '2026-10-25T08:00:00Z'),
      appt('2026-10-26T07:00:00Z', '2026-10-26T08:00:00Z'),
    ];
    installApi({
      calendar: (_b, _r, q) => {
        const { from, to } = q as { from: string; to: string };
        return all.filter((a) => a.starts_at >= from && a.starts_at < to);
      },
      providers: () => [],
      observances: NO_OBS,
    });
    const host = mount();
    await flush();
    const want = String((9 - START_HOUR) * PX_PER_HOUR);
    const thisWeek = blocks(host);
    expect(thisWeek.map((b) => b.closest<HTMLElement>('[data-day]')!.dataset.day)).toEqual(['2026-10-25', '2026-10-26']);
    expect(thisWeek.map((b) => b.dataset.top)).toEqual([want, want]);
    // The 25-hour day neither loses nor repeats an hour row.
    const hours = [...host.querySelectorAll<HTMLElement>('[data-hour]')].map((h) => h.dataset.hour);
    expect(new Set(hours).size).toBe(hours.length);
    expect(hours).toHaveLength(17);
    key('ArrowLeft');
    await flush();
    const lastWeek = blocks(host);
    expect(lastWeek.map((b) => b.closest<HTMLElement>('[data-day]')!.dataset.day)).toEqual(['2026-10-24']);
    expect(lastWeek[0]!.dataset.top).toBe(want);
  });

  it('week of 27 March 2026 places the 09:00 block on the 23-hour spring day at 09:00', async () => {
    // The clock moves forward at 02:00 on Friday 27 March: 09:00 that day is 06:00Z (UTC+3), 09:00 on Thursday is 07:00Z.
    const all = [
      appt('2026-03-26T07:00:00Z', '2026-03-26T08:00:00Z'),
      appt('2026-03-27T06:00:00Z', '2026-03-27T07:00:00Z'),
    ];
    installApi({
      calendar: (_b, _r, q) => {
        const { from, to } = q as { from: string; to: string };
        return all.filter((a) => a.starts_at >= from && a.starts_at < to);
      },
      providers: () => [],
      observances: NO_OBS,
    });
    const host = mount({ initialDay: '2026-03-27' });
    await flush();
    const want = String((9 - START_HOUR) * PX_PER_HOUR);
    const placed = blocks(host);
    expect(placed.map((b) => b.closest<HTMLElement>('[data-day]')!.dataset.day)).toEqual(['2026-03-26', '2026-03-27']);
    expect(placed.map((b) => b.dataset.top)).toEqual([want, want]);
    // The 23-hour day keeps the same 17 hour rows in the grid.
    expect([...host.querySelectorAll<HTMLElement>('[data-hour]')]).toHaveLength(17);
  });

  it('a block name picks its own direction (a Latin name in the RTL layout keeps its start visible)', async () => {
    installApi({
      calendar: () => [appt('2026-10-26T07:00:00Z', '2026-10-26T08:00:00Z')],
      providers: () => [],
      observances: NO_OBS,
    });
    const host = mount({}, he);
    await flush();
    expect(host.querySelector('.ab-name')?.getAttribute('dir')).toBe('auto');
  });

  it('overlapping blocks share the width in lanes', async () => {
    installApi({
      calendar: () => [
        appt('2026-10-26T07:00:00Z', '2026-10-26T08:00:00Z'),
        appt('2026-10-26T07:30:00Z', '2026-10-26T08:30:00Z'),
        appt('2026-10-26T09:00:00Z', '2026-10-26T10:00:00Z'),
      ],
      providers: () => [],
      observances: NO_OBS,
    });
    const host = mount();
    await flush();
    const [a, b, c] = blocks(host);
    expect([a!.dataset.lanes, b!.dataset.lanes, c!.dataset.lanes]).toEqual(['2', '2', '1']);
    expect([a!.dataset.lane, b!.dataset.lane]).toEqual(['0', '1']);
  });

  it('provider filter narrows the list', async () => {
    const mine = appt('2026-10-26T07:00:00Z', '2026-10-26T08:00:00Z');
    const other = appt('2026-10-27T07:00:00Z', '2026-10-27T08:00:00Z', {
      provider: { staff_id: 'S2', display_name: 'Omer', kind: 'trainer' },
    });
    const call = installApi({
      calendar: (_b, _r, q) => ((q as { provider_staff_id?: string }).provider_staff_id === 'S2' ? [other] : [mine, other]),
      providers: () => [
        { id: 'S1', display_name: 'Dana', provider_profiles: [] },
        { id: 'S2', display_name: 'Omer', provider_profiles: [] },
      ],
      observances: NO_OBS,
    });
    const host = mount();
    await flush();
    expect(blocks(host)).toHaveLength(2);
    const select = host.querySelector<HTMLSelectElement>('select[data-testid="provider-filter"]')!;
    expect([...select.options].map((o) => o.textContent)).toEqual(['All providers', 'Dana', 'Omer']);
    await act(async () => {
      select.value = 'S2';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flush();
    expect(blocks(host)).toHaveLength(1);
    expect(blocks(host)[0]!.dataset.appt).toBe(other.id);
    expect(call).toHaveBeenCalledWith('calendar', 'b1', 'manager', expect.objectContaining({ provider_staff_id: 'S2' }));
  });

  it('trainer sees own column by default', async () => {
    const call = installApi({ myCard: () => ({ staff_id: 'S9' }), calendar: () => [], observances: NO_OBS });
    const host = mount({ roles: ['trainer'] });
    await flush();
    expect(call).toHaveBeenCalledWith('calendar', 'b1', 'trainer', expect.objectContaining({ provider_staff_id: 'S9' }));
    expect(call.mock.calls.some(([m]) => m === 'providers')).toBe(false);
    expect(host.querySelector('[data-testid="provider-filter"]')).toBeNull();
  });

  it("a trainer's calendar uses me's staff_id without reading the card", async () => {
    const call = installApi({ myCard: () => ({ staff_id: 'S9' }), calendar: () => [], observances: NO_OBS });
    mount({ roles: ['trainer'], ownStaffId: 's-own' });
    await flush();
    expect(call.mock.calls.some(([m]) => m === 'myCard')).toBe(false);
    expect(call).toHaveBeenCalledWith('calendar', 'b1', 'trainer', expect.objectContaining({ provider_staff_id: 's-own' }));
  });

  it('clicking a block opens details with member and time', async () => {
    const a = appt('2026-10-26T07:00:00Z', '2026-10-26T08:30:00Z', {
      member: { id: 'm1', display_name: 'Noa Levi' },
      partner_display_name: 'Eli Bar',
    });
    installApi({ calendar: () => [a], providers: () => [], observances: NO_OBS, appointment: () => a });
    const host = mount();
    await flush();
    expect(host.querySelector('[data-testid="detail-pane"]')).toBeNull();
    await act(async () => void blocks(host)[0]!.click());
    await flush();
    const pane = host.querySelector<HTMLElement>('[data-testid="detail-pane"]')!;
    expect(pane.textContent).toContain('Noa Levi');
    expect(pane.textContent).toContain('09:00–10:30');
    expect(pane.textContent).toContain('Dana');
    expect(pane.textContent).toContain('Eli Bar');
    key('Escape');
    expect(host.querySelector('[data-testid="detail-pane"]')).toBeNull();
  });

  it('RTL: left arrow goes forward a day', async () => {
    installApi({ calendar: () => [], providers: () => [], observances: NO_OBS });
    const host = mount({}, he);
    await flush();
    await act(async () => void host.querySelector<HTMLElement>('[data-view="day"]')!.click());
    const root = host.querySelector<HTMLElement>('[data-selected-day]')!;
    expect(root.dataset.selectedDay).toBe('2026-10-25');
    key('ArrowLeft');
    expect(root.dataset.selectedDay).toBe('2026-10-26');
    key('ArrowRight');
    key('ArrowRight');
    expect(root.dataset.selectedDay).toBe('2026-10-24');
    key('t');
    expect(root.dataset.selectedDay).toBe(todayLocal().toString());
  });

  it('LTR: right arrow goes forward a week in the week view', async () => {
    installApi({ calendar: () => [], providers: () => [], observances: NO_OBS });
    const host = mount();
    await flush();
    const root = host.querySelector<HTMLElement>('[data-selected-day]')!;
    key('ArrowRight');
    expect(root.dataset.selectedDay).toBe('2026-11-01');
  });

  it('shows a banner for a problem and for a network failure', async () => {
    installApi({
      calendar: () => ({ ok: false, problem: { status: 403, code: 'FORBIDDEN', fieldErrors: [] } }),
      providers: () => ({ ok: false, network: true }),
      observances: NO_OBS,
    });
    const host = mount();
    await flush();
    const alerts = [...host.querySelectorAll('[role="alert"]')].map((e) => e.textContent ?? '');
    expect(alerts.some((x) => x.includes(errorMessage('FORBIDDEN', { lang: 'en', form: 'slash' })))).toBe(true);
    expect(alerts.some((x) => x.includes('No connection'))).toBe(true);
  });

  it('names holidays in the week header', async () => {
    installApi({
      calendar: () => [],
      providers: () => [],
      observances: () => ({
        observances: [{ key: 'yom_kippur', starts_on: '2026-09-21', ends_on: '2026-09-21', shift: 'none', show_hebrew_date: false }],
      }),
    });
    const host = mount({ initialDay: '2026-09-21' });
    await flush();
    expect(host.querySelector('[data-day-head="2026-09-21"]')!.textContent).toContain('Yom Kippur');
  });
});
