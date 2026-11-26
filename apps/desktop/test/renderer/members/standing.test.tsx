import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dialogOf, must } from '../appointments/bookFixtures';
import { flush } from '../calendar/fakeApi';
import { buttonByText, cleanup, click, expectNotStarred, expectStarred, stubMatchMedia } from '../helpers';
import { calls, choose, freezeToday, mountStanding, series, slot } from './standingFixtures';

// Standing weekly times: the phone's StandingSection and SeriesForm as dialogs (D188-D191, plan 25 task 7).
beforeEach(() => {
  stubMatchMedia(() => false);
  freezeToday();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const dlg = (host: ParentNode, title: string) => must(dialogOf(host, title), `dialog ${title}`);
const pencil = (scope: ParentNode, name: string) => click(must(scope.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`), `pencil ${name}`));
const press = (scope: ParentNode, text: string) => click(must(buttonByText(scope, text), `button ${text}`));
const section = (host: ParentNode) => must(host.querySelector<HTMLElement>('[data-testid="section-standing"]'), 'standing section');
const timeSelect = (d: ParentNode, n = 1) => d.querySelector<HTMLSelectElement>(`select[aria-label="Time ${n}"]`);
const row = (d: ParentNode, i: number) => must(d.querySelector<HTMLElement>(`[data-testid="slot-${i}"]`), `slot ${i}`);

async function typeArea(el: Element | null, value: string) {
  if (!(el instanceof HTMLTextAreaElement)) throw new Error('textarea not found');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const byLabel = (d: ParentNode, label: string) => must(d.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`), `button ${label}`);
const key = { idempotencyKey: expect.any(String) };
const conflict = { ok: false, problem: { status: 409, code: 'VERSION_CONFLICT', fieldErrors: [] } };

const settle = async () => {
  for (let i = 0; i < 6; i += 1) await flush();
};

async function openOn(host: HTMLElement, button: string, title: string) {
  await flush();
  await (button === 'Edit' ? pencil(section(host), button) : press(section(host), button));
  await flush();
  return dlg(host, title);
}
const openAdd = (host: HTMLElement) => openOn(host, 'Add a standing time', 'Add a Standing Time');

describe('who sees the section (D188)', () => {
  it('a consultant sees no actions and sends no standing request', async () => {
    const { host, call } = mountStanding('consultant', { list: [series('sr1')] });
    await flush();
    expect(host.querySelector('[data-testid="section-standing"]')).toBeNull();
    expect(host.textContent).not.toContain('Add a standing time');
    expect(calls(call, 'standingSeries')).toHaveLength(0);
  });

  it("a trainer viewing another trainer's trainee sees nothing either", async () => {
    const { host, call } = mountStanding('trainer', { own: 'S2', list: [series('sr1')] });
    await flush();
    expect(host.querySelector('[data-testid="section-standing"]')).toBeNull();
    expect(calls(call, 'standingSeries')).toHaveLength(0);
  });

  it('a member who cannot be booked has no add button', async () => {
    const { host } = mountStanding('trainer', { over: { bookable: false } });
    await flush();
    expect(buttonByText(section(host), 'Add a standing time')).toBeNull();
  });
});

describe('the section', () => {
  it("lists only this member's series, active first, with skipped dates and the reason", async () => {
    const { host } = mountStanding('trainer', {
      list: [
        series('st', { state: 'stopped', slots: [slot(2, '18:00', 45)] }),
        series('other', { member_id: 'M9' }),
        series('act', {
          occurrences: [
            { local_date: '2026-11-01', local_time: '19:00', outcome: 'skipped', reason: 'MEMBER_OVERLAP' },
            { local_date: '2026-11-08', local_time: '19:00', outcome: 'booked' },
          ],
        }),
        series('par', { member_id: 'M9', partner_member_id: 'M1', slots: [slot(4, '08:30')] }),
      ],
    });
    await flush();
    const ids = [...section(host).querySelectorAll('[data-testid^="series-"]')].map((n) => n.getAttribute('data-testid'));
    expect(ids).toEqual(['series-act', 'series-par', 'series-st']);
    const text = section(host).textContent!;
    expect(text).toContain('Sun 19:00 · 60 min');
    expect(text).toContain('Stopped');
    expect(text).toContain('Skipped ⁦1⁩ November ⁦2026⁩: The member has another appointment at that time.');
    expect(text).not.toContain('2026-11-01');
  });

  it('lists the next booked dates, leaving out a cancelled one', async () => {
    const { host } = mountStanding('trainer', {
      list: [
        series('act', {
          occurrences: [
            { local_date: '2026-10-25', local_time: '19:00', outcome: 'booked', appointment_status: 'confirmed' },
            { local_date: '2026-11-01', local_time: '19:00', outcome: 'booked', appointment_status: 'cancelled' },
            { local_date: '2026-11-08', local_time: '19:00', outcome: 'booked' },
          ],
        }),
      ],
    });
    await flush();
    const next = [...section(host).querySelectorAll('[data-date]')].map((n) => n.getAttribute('data-date'));
    expect(next).toEqual(['2026-10-25', '2026-11-08']);
  });
});

describe('create', () => {
  it('create sends weekday 0, 07:00 and the trainer profile', async () => {
    const { host, call } = mountStanding('trainer', {
      handlers: {
        createSeries: () => ({
          series: series('new'),
          occurrences: [
            { local_date: '2026-10-25', local_time: '07:00', outcome: 'booked' },
            { local_date: '2026-11-01', local_time: '07:00', outcome: 'booked' },
          ],
        }),
      },
    });
    const d = await openAdd(host);
    // A trainer's own personal type is the only one offered for an unlinked member.
    expect(d.textContent).toContain('Personal session');
    expect(d.textContent).not.toContain('Counselling meeting');
    expect(d.textContent).not.toContain('Couples session');
    await press(d, 'Sun');
    await choose(timeSelect(d), '07:00');
    await press(d, 'Save');
    await flush();
    expect(calls(call, 'createSeries')).toHaveLength(1);
    expect(calls(call, 'createSeries')[0]!.slice(1)).toEqual([
      'b1',
      'p-trainer',
      { member_id: 'M1', appointment_type_id: 'T1', slots: [{ weekday: 0, local_time: '07:00', duration_minutes: 60 }] },
      'trainer',
      key,
    ]);
    // The dialog closed, the member was read again and the summary window says what was booked.
    expect(dialogOf(host, 'Add a Standing Time')).toBeNull();
    expect(dlg(host, 'Summary').textContent).toContain('2 sessions booked.');
    expect(calls(call, 'member').length).toBeGreaterThan(1);
  });

  it('the stepper moves the length by 15 minutes and stops at 15', async () => {
    const { host, call } = mountStanding('trainer', { handlers: { createSeries: () => ({ series: series('new'), occurrences: [] }) } });
    const d = await openAdd(host);
    await press(row(d, 0), 'Mon');
    await choose(timeSelect(d), '06:30');
    await click(byLabel(row(d, 0), 'Add 15 minutes'));
    await press(d, 'Add a time');
    await press(row(d, 1), 'Thu');
    await choose(timeSelect(d, 2), '22:30');
    for (let i = 0; i < 3; i += 1) await click(byLabel(row(d, 1), 'Remove 15 minutes'));
    expect(byLabel(row(d, 1), 'Remove 15 minutes').disabled).toBe(true);
    await press(d, 'Save');
    await flush();
    expect((calls(call, 'createSeries')[0]![3] as { slots: unknown[] }).slots).toEqual([
      { weekday: 1, local_time: '06:30', duration_minutes: 75 },
      { weekday: 4, local_time: '22:30', duration_minutes: 15 },
    ]);
  });

  it('a press with a day or time missing explains and sends nothing (D237)', async () => {
    const { host, call } = mountStanding('trainer', { handlers: { createSeries: () => ({ series: series('new'), occurrences: [] }) } });
    const d = await openAdd(host);
    await press(d, 'Save');
    expect(d.textContent).toContain('Please choose a day and time for each standing time');
    expect(calls(call, 'createSeries')).toHaveLength(0);
    await press(d, 'Sun');
    await choose(timeSelect(d), '19:00');
    expect(d.textContent).not.toContain('Please choose a day and time');
    await press(d, 'Save');
    await flush();
    expect(calls(call, 'createSeries')).toHaveLength(1);
  });

  it('a manager must give a reason, and it is sent trimmed', async () => {
    const { host, call } = mountStanding('manager', { handlers: { createSeries: () => ({ series: series('new'), occurrences: [] }) } });
    const d = await openAdd(host);
    expect(d.textContent).toContain('A manager must give a reason.');
    await press(d, 'Tue');
    await choose(timeSelect(d), '10:00');
    await press(d, 'Save');
    expect(d.textContent).toContain('Please write a reason');
    expect(calls(call, 'createSeries')).toHaveLength(0);
    await typeArea(d.querySelector('textarea'), '  on behalf  ');
    expect(d.textContent).not.toContain('Please write a reason');
    await press(d, 'Save');
    await flush();
    expect((calls(call, 'createSeries')[0]![3] as { reason?: string }).reason).toBe('on behalf');
    expect(calls(call, 'createSeries')[0]![4]).toBe('manager');
  });

  it('a linked member can also get the couples type', async () => {
    const { host, call } = mountStanding('trainer', {
      over: { couple_id: 'c1', partner: { member_id: 'M2', display_name: 'Eli' } as never },
      handlers: { createSeries: () => ({ series: series('new'), occurrences: [] }) },
    });
    const d = await openAdd(host);
    await press(d, 'Couples session');
    await press(d, 'Mon');
    await choose(timeSelect(d), '20:00');
    await press(d, 'Save');
    await flush();
    expect((calls(call, 'createSeries')[0]![3] as { appointment_type_id: string }).appointment_type_id).toBe('T3');
  });

  it("a series whose dates clash shows the server's skipped dates", async () => {
    const { host } = mountStanding('trainer', {
      handlers: {
        createSeries: () => ({
          series: series('new'),
          occurrences: [
            { local_date: '2026-11-01', local_time: '19:00', outcome: 'booked' },
            { local_date: '2026-11-08', local_time: '19:00', outcome: 'skipped', reason: 'MEMBER_OVERLAP' },
            { local_date: '2026-11-15', local_time: '19:00', outcome: 'skipped', reason: 'OUTSIDE_BRANCH_HOURS' },
          ],
        }),
      },
    });
    const d = await openAdd(host);
    await press(d, 'Sun');
    await choose(timeSelect(d), '19:00');
    await press(d, 'Save');
    await flush();
    const f = dlg(host, 'Summary');
    expect(f.textContent).toContain('1 session booked.');
    expect(f.textContent).toContain('Skipped ⁦8⁩ November ⁦2026⁩: The member has another appointment at that time.');
    expect(f.textContent).toMatch(/Skipped ⁦15⁩ November ⁦2026⁩: .+/);
    expect(f.textContent).not.toContain('2026-11-08');
  });

  it('a VERSION_CONFLICT reads the member again and keeps the dialog and its input', async () => {
    const { host, call } = mountStanding('trainer', { handlers: { createSeries: () => conflict } });
    const d = await openAdd(host);
    await press(d, 'Wed');
    await choose(timeSelect(d), '09:00');
    const before = calls(call, 'member').length;
    await press(d, 'Save');
    await flush();
    dlg(host, 'Add a Standing Time');
    expect(timeSelect(d)!.value).toBe('09:00');
    expect(calls(call, 'member').length).toBeGreaterThan(before);
  });
});

describe('change', () => {
  it('change from next week keeps the past: it keeps booked sessions by default and sends no start date', async () => {
    const { host, call } = mountStanding('trainer', {
      list: [series('sr1')],
      handlers: { changeSeries: () => ({ series: series('sr1', { version: 4 }), occurrences: [] }) },
    });
    const d = await openOn(host, 'Edit', 'Edit');
    // The stored slot is shown, and "keep" is the choice for sessions already booked.
    expect(timeSelect(d)!.value).toBe('19:00');
    expect(d.querySelector<HTMLInputElement>('input[value="keep"]')!.checked).toBe(true);
    expect(d.textContent).toContain('Personal session');
    await click(byLabel(d, 'Add 15 minutes'));
    await press(d, 'Save');
    await flush();
    expect(calls(call, 'changeSeries')).toHaveLength(1);
    expect(calls(call, 'changeSeries')[0]!.slice(1)).toEqual([
      'b1',
      'p-trainer',
      'sr1',
      { expected_version: 3, slots: [{ weekday: 0, local_time: '19:00', duration_minutes: 75 }], booked_future: 'keep' },
      'trainer',
      key,
    ]);
    expect(dlg(host, 'Summary').textContent).toContain('0 sessions booked.');
  });

  it('cancel is sent only when it is chosen; a requester gives a reason with it (D311)', async () => {
    const { host, call } = mountStanding('trainer', {
      list: [series('sr1')],
      handlers: { changeSeries: () => ({ series: series('sr1'), occurrences: [], cancelled: ['a1', 'a2'] }) },
    });
    const d = await openOn(host, 'Edit', 'Edit');
    await click(d.querySelector('input[value="cancel"]'));
    await press(d, 'Save');
    expect(d.textContent).toContain('Please write a reason');
    expect(calls(call, 'changeSeries')).toHaveLength(0);
    await typeArea(d.querySelector('textarea'), ' moved away ');
    await press(d, 'Save');
    await flush();
    const sent = calls(call, 'changeSeries')[0]![4] as { booked_future: string; reason?: string };
    expect(sent.booked_future).toBe('cancel');
    expect(sent.reason).toBe('moved away');
    expect(dlg(host, 'Summary').textContent).toContain('2 sessions cancelled.');
  });

  it('keeping the booked sessions needs no reason from a requester', async () => {
    const { host, call } = mountStanding('trainer', {
      list: [series('sr1')],
      handlers: { changeSeries: () => ({ series: series('sr1'), occurrences: [], cancelled: [] }) },
    });
    const d = await openOn(host, 'Edit', 'Edit');
    await press(d, 'Save');
    await flush();
    expect(calls(call, 'changeSeries')).toHaveLength(1);
    expect(d.textContent).not.toContain('Please write a reason');
  });

  it('a role that may cancel without charge sends cancel with no reason', async () => {
    const { host, call } = mountStanding('trainer', {
      list: [series('sr1')],
      noChargeCancel: true,
      handlers: { changeSeries: () => ({ series: series('sr1'), occurrences: [], cancelled: ['a1'] }) },
    });
    const d = await openOn(host, 'Edit', 'Edit');
    await click(d.querySelector('input[value="cancel"]'));
    await press(d, 'Save');
    await flush();
    expect((calls(call, 'changeSeries')[0]![4] as { reason?: string }).reason).toBeUndefined();
  });

  it('after VERSION_CONFLICT the list is read again and the next press sends the new version', async () => {
    let n = 0;
    const m = mountStanding('trainer', {
      list: [series('sr1')],
      handlers: { changeSeries: () => (n++ === 0 ? conflict : { series: series('sr1', { version: 5 }), occurrences: [] }) },
    });
    const d = await openOn(m.host, 'Edit', 'Edit');
    m.setList([series('sr1', { version: 4 })]);
    await press(d, 'Save');
    await settle();
    dlg(m.host, 'Edit');
    await press(d, 'Save');
    await flush();
    const sent = calls(m.call, 'changeSeries').map((c) => (c[4] as { expected_version: number }).expected_version);
    expect(sent).toEqual([3, 4]);
  });
});

describe('stop', () => {
  it('stop asks for confirmation and keeps booked sessions by default', async () => {
    const { host, call } = mountStanding('trainer', {
      list: [series('sr1')],
      handlers: { stopSeries: () => ({ series: series('sr1', { state: 'stopped' }), cancelled: [] }) },
    });
    const d = await openOn(host, 'Stop', 'Stop a Standing Time');
    expect(calls(call, 'stopSeries')).toHaveLength(0);
    expect(d.textContent).toContain('Sessions already booked stay and go ahead as usual.');
    await press(d, 'Confirm the stop');
    await flush();
    expect(calls(call, 'stopSeries')[0]!.slice(1)).toEqual(['b1', 'p-trainer', 'sr1', { expected_version: 3, booked_future: 'keep' }, 'trainer', key]);
    expect(dlg(host, 'Summary').textContent).toContain('0 sessions cancelled.');
  });

  it('cancels them when chosen; a manager needs a reason; one cancelled reads in the singular', async () => {
    const { host, call } = mountStanding('manager', {
      list: [series('sr1')],
      handlers: { stopSeries: () => ({ series: series('sr1', { state: 'stopped' }), cancelled: ['a1'] }) },
    });
    const d = await openOn(host, 'Stop', 'Stop a Standing Time');
    await click(d.querySelector('input[value="cancel"]'));
    await press(d, 'Confirm the stop');
    expect(d.textContent).toContain('Please write a reason');
    expect(calls(call, 'stopSeries')).toHaveLength(0);
    await typeArea(d.querySelector('textarea'), 'left the gym');
    await press(d, 'Confirm the stop');
    await flush();
    expect(calls(call, 'stopSeries')[0]![4]).toEqual({ expected_version: 3, booked_future: 'cancel', reason: 'left the gym' });
    expect(dlg(host, 'Summary').textContent).toContain('1 session cancelled.');
  });

  it('a requester stopping with cancel needs a reason (D311)', async () => {
    const { host, call } = mountStanding('trainer', {
      list: [series('sr1')],
      handlers: { stopSeries: () => ({ series: series('sr1', { state: 'stopped' }), cancelled: ['a1'] }) },
    });
    const d = await openOn(host, 'Stop', 'Stop a Standing Time');
    await click(d.querySelector('input[value="cancel"]'));
    await press(d, 'Confirm the stop');
    expect(d.textContent).toContain('Please write a reason');
    expect(calls(call, 'stopSeries')).toHaveLength(0);
    await typeArea(d.querySelector('textarea'), 'left the gym');
    await press(d, 'Confirm the stop');
    await flush();
    expect(calls(call, 'stopSeries')[0]![4]).toEqual({ expected_version: 3, booked_future: 'cancel', reason: 'left the gym' });
  });

  it('after VERSION_CONFLICT the dialog stays and the next press sends the refetched version', async () => {
    let n = 0;
    const m = mountStanding('trainer', {
      list: [series('sr1')],
      handlers: { stopSeries: () => (n++ === 0 ? conflict : { series: series('sr1', { state: 'stopped' }), cancelled: [] }) },
    });
    const d = await openOn(m.host, 'Stop', 'Stop a Standing Time');
    m.setList([series('sr1', { version: 4 })]);
    await press(d, 'Confirm the stop');
    await settle();
    dlg(m.host, 'Stop a Standing Time');
    await press(d, 'Confirm the stop');
    await flush();
    const sent = calls(m.call, 'stopSeries').map((c) => (c[4] as { expected_version: number }).expected_version);
    expect(sent).toEqual([3, 4]);
  });

  it('closes when the refreshed series was stopped by someone else', async () => {
    const m = mountStanding('trainer', {
      list: [series('sr1')],
      handlers: { stopSeries: () => conflict },
    });
    const d = await openOn(m.host, 'Stop', 'Stop a Standing Time');
    m.setList([series('sr1', { state: 'stopped', version: 4 })]);
    await press(d, 'Confirm the stop');
    await settle();
    expect(dialogOf(m.host, 'Stop a Standing Time')).toBeNull();
  });
});

describe('required marks (D503)', () => {
  it('each slot legend holds a star', async () => {
    const { host } = mountStanding('manager');
    const d = await openAdd(host);
    const legends = d.querySelectorAll('legend');
    expect(legends.length).toBeGreaterThan(0);
    legends.forEach((l) => expect(l.querySelector('.field-required')).not.toBeNull());
  });

  it('the add dialog stars the reason for a manager', async () => {
    const { host } = mountStanding('manager');
    const d = await openAdd(host);
    expectStarred(d.querySelector('textarea'));
  });

  it('the edit dialog stars the reason for a requester choosing cancel, not with no-charge cancel', async () => {
    const a = mountStanding('trainer', { list: [series('sr1')] });
    const d = await openOn(a.host, 'Edit', 'Edit');
    await click(d.querySelector('input[value="cancel"]'));
    expectStarred(d.querySelector('textarea'));
    cleanup();
    const b = mountStanding('trainer', { list: [series('sr1')], noChargeCancel: true });
    const e = await openOn(b.host, 'Edit', 'Edit');
    await click(e.querySelector('input[value="cancel"]'));
    expectNotStarred(e.querySelector('textarea'));
  });

  it('the stop dialog stars the reason for a manager, and for a requester only with cancel and no no-charge right', async () => {
    const m = mountStanding('manager', { list: [series('sr1')] });
    expectStarred((await openOn(m.host, 'Stop', 'Stop a Standing Time')).querySelector('textarea'));
    cleanup();
    const a = mountStanding('trainer', { list: [series('sr1')] });
    const d = await openOn(a.host, 'Stop', 'Stop a Standing Time');
    await click(d.querySelector('input[value="cancel"]'));
    expectStarred(d.querySelector('textarea'));
    cleanup();
    const b = mountStanding('trainer', { list: [series('sr1')], noChargeCancel: true });
    const e = await openOn(b.host, 'Stop', 'Stop a Standing Time');
    await click(e.querySelector('input[value="cancel"]'));
    expectNotStarred(e.querySelector('textarea'));
  });
});
