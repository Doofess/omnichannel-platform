import { powersOf } from '../powers';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Appointment } from '@omni/api-contract';
import { Providers } from '../../../src/renderer/app/Providers';
import { DeskPage } from '../../../src/renderer/desk/DeskPage';
import { PX_PER_HOUR, START_HOUR } from '../../../src/renderer/calendar/TimeGrid';
import { buttonByLabel, buttonByText, cleanup, click, render, stubMatchMedia } from '../helpers';
import { flush } from '../calendar/fakeApi';
import { blockOf, colX, drag, stubGrid, yAt } from '../calendar/dragFixtures';
import { booked, chooseTypeAndStaff, clickColumn, dialogOf, en, installBookApi, member, mountCalendar, must, pickMember } from './bookFixtures';

// D238: a finished action ends with a window that says what was done and when, and closes only with its one Close
// button or Esc. Titles and the Close label are the phone's keys (feedback.*).
const NINE = (9 - START_HOUR) * PX_PER_HOUR;
const FIRST_TIME = '2026-10-22T06:00:00Z';

beforeEach(() => {
  stubMatchMedia(() => false);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-20T08:00:00Z'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const row = (over: Partial<Appointment> = {}) => booked('A1', { version: 1, allowed_actions: ['move', 'cancel', 'duration'], ...over });
const fresh = (over: Partial<Appointment> = {}) => booked('A1', { version: 7, ...over });
const press = (scope: ParentNode, text: string) => click(must(buttonByText(scope, text), `button ${text}`));
const dlg = (host: ParentNode, title: string) => must(dialogOf(host, title), `dialog ${title}`);
const plain = (s: string | null | undefined) => (s ?? '').replace(/[⁦⁩]/g, '');
/** The lines of a window, without the direction marks. */
const lines = (d: ParentNode) => [...d.querySelectorAll('.feedback-line')].map((l) => plain(l.textContent));

async function typeText(el: Element | null, value: string) {
  if (!(el instanceof HTMLTextAreaElement)) throw new Error('textarea not found');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function openA1(host: HTMLElement) {
  await flush();
  await click(must(host.querySelector('[data-appt="A1"]'), 'appointment block'));
  await flush();
  return must(host.querySelector<HTMLElement>('[data-testid="detail-pane"]'), 'detail pane');
}
const anyFeedback = (host: ParentNode) => host.querySelector('.feedback');

describe('the summary window after an action', () => {
  it('book: "Appointment booked", the day, the time and the provider; one Close button', async () => {
    installBookApi({ book: () => booked('A77') });
    const host = mountCalendar();
    await flush();
    await clickColumn(host, '2026-10-26', NINE);
    await flush();
    await chooseTypeAndStaff(host, 'T1', 'S1');
    await pickMember(host);
    await press(dlg(host, 'Book an appointment'), 'Confirm booking');
    await flush();
    const f = dlg(host, 'Appointment booked');
    const text = lines(f);
    expect(text).toHaveLength(2);
    expect(text[0]).toContain('26 October');
    expect(text[0]).toContain('09:00–10:00');
    expect(text[1]).toBe('With Dana');
    expect([...f.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Close']);
  });

  it('move from the details pane: "Appointment moved" with the new time', async () => {
    installBookApi({
      calendar: () => [row()],
      appointment: () => fresh({ allowed_actions: ['move'] }),
      moveAppointment: () => fresh({ version: 8, starts_at: FIRST_TIME, ends_at: '2026-10-22T07:00:00Z' }),
    });
    const host = mountCalendar();
    const pane = await openA1(host);
    await press(pane, 'Move appointment');
    await flush();
    const d = dlg(host, 'Move appointment');
    await click(must(d.querySelector(`[data-time="${FIRST_TIME}"]`), 'time chip'));
    await typeText(d.querySelector('textarea'), 'Trainer is out');
    await press(d, 'Move appointment');
    await press(dlg(host, 'Confirm the move'), 'Confirm the move');
    await flush();
    const f = dlg(host, 'Appointment moved');
    expect(lines(f)[0]).toContain('22 October');
    expect(lines(f)[0]).toContain('09:00–10:00'); // 06:00Z is 09:00 in Jerusalem (summer time)
    expect(lines(f)[1]).toBe('With Dana');
  });

  it('a drag and drop move ends with the same window', async () => {
    installBookApi({
      calendar: () => [row()],
      appointment: () => fresh({ allowed_actions: ['move'] }),
      availability: () => ({
        provider_staff_id: 'S1',
        appointment_type_id: 'T1',
        duration_minutes: 60,
        timezone: 'Asia/Jerusalem',
        from: '',
        to: '',
        free_windows: [{ period_id: 'pw', state: 'published_locked', period_version: 1, starts_at: '2026-10-26T07:00:00Z', ends_at: '2026-10-26T10:00:00Z' }],
        eligibility: { bookable: true, reason_codes: [] },
      }),
      moveAppointment: () => fresh({ version: 8, starts_at: '2026-10-26T08:00:00Z', ends_at: '2026-10-26T09:00:00Z' }),
    });
    const host = mountCalendar({}, '2026-10-25');
    await flush();
    stubGrid(host);
    await drag(blockOf(host), { x: colX(1), y: yAt(9) + 2 }, [{ x: colX(1), y: yAt(9) + 2 + PX_PER_HOUR }]);
    const d = dlg(host, 'Move appointment');
    await typeText(d.querySelector('textarea'), 'Because');
    await press(d, 'Move appointment');
    await press(dlg(host, 'Confirm the move'), 'Confirm the move');
    await flush();
    expect(lines(dlg(host, 'Appointment moved'))[0]).toContain('10:00–11:00');
  });

  it('hand-off: "Session handed to {trainer}" with the new trainer in the lines', async () => {
    installBookApi({
      calendar: () => [row()],
      appointment: () => fresh({ allowed_actions: ['move'] }),
      availability: () => ({
        provider_staff_id: 'S2',
        appointment_type_id: 't1',
        duration_minutes: 60,
        timezone: 'Asia/Jerusalem',
        from: '',
        to: '',
        free_windows: [{ period_id: 'p1', state: 'published_locked', period_version: 1, starts_at: FIRST_TIME, ends_at: '2026-10-22T08:00:00Z' }],
        eligibility: { bookable: true, reason_codes: [] },
      }),
      moveAppointment: () => fresh({ version: 8, provider: { staff_id: 'S2', display_name: 'Eli Trainer', kind: 'trainer' } }),
    });
    const host = mountCalendar();
    const pane = await openA1(host);
    await press(pane, 'Hand off to another trainer');
    await flush();
    const d = dlg(host, 'Hand off to another trainer');
    await click(must(d.querySelector('[data-trainer="S2"]'), 'trainer chip'));
    await flush();
    await click(must(d.querySelector(`[data-time="${FIRST_TIME}"]`), 'time chip'));
    await typeText(d.querySelector('textarea'), 'Dana is away');
    await press(d, 'Hand off to another trainer');
    await press(dlg(host, 'Confirm the hand-off'), 'Confirm the hand-off');
    await flush();
    const f = dlg(host, 'Session handed to Eli Trainer');
    expect(lines(f)[1]).toBe('With Eli Trainer');
  });

  it('length: "Length updated" with the provider', async () => {
    installBookApi({
      calendar: () => [row()],
      appointment: () => fresh({ allowed_actions: ['duration'] }),
      changeDuration: () => fresh({ version: 8, duration_minutes: 75, ends_at: '2026-10-26T08:15:00Z' }),
    });
    const host = mountCalendar();
    const pane = await openA1(host);
    await click(must(buttonByLabel(pane, 'Change duration'), 'Change duration'));
    await flush();
    const d = dlg(host, 'Change duration');
    await click(must(d.querySelector('button[aria-label="Add 15 minutes"]'), 'plus'));
    await typeText(d.querySelector('textarea'), 'Longer');
    await press(d, 'Confirm the change');
    await flush();
    const f = dlg(host, 'Length updated');
    expect(lines(f)[0]).toContain('09:00–10:15');
    expect(lines(f)[1]).toBe('With Dana');
  });

  it('cancel: "Appointment cancelled" with the day and time only', async () => {
    installBookApi({
      calendar: () => [row()],
      appointment: () => fresh({ allowed_actions: ['cancel'] }),
      cancelAppointment: () => fresh({ version: 8, status: 'cancelled' }),
    });
    const host = mountCalendar();
    const pane = await openA1(host);
    await press(pane, 'Cancel appointment');
    await flush();
    const d = dlg(host, 'Cancel appointment');
    await typeText(d.querySelector('textarea'), 'Ill');
    await press(d, 'Confirm cancellation');
    await flush();
    const f = dlg(host, 'Appointment cancelled');
    expect(lines(f)).toHaveLength(1);
    expect(lines(f)[0]).toContain('09:00–10:00');
  });

  it('the desk shortcut books and ends with the window too', async () => {
    installBookApi({ book: () => booked('A77') });
    const host = render(
      <Providers me={en}>
        <DeskPage branchId="b1" role="manager" staff={powersOf('manager')} displayName={null} onOpenAppointment={() => {}} />
      </Providers>,
    );
    await flush();
    await press(host, 'Book an appointment');
    await flush();
    await chooseTypeAndStaff(host, 'T1', 'S1');
    await pickMember(host);
    const form = dlg(host, 'Book an appointment');
    await click(must(form.querySelector('[data-time]'), 'a free time'));
    await press(form, 'Confirm booking');
    await flush();
    expect(dialogOf(host, 'Appointment booked')).not.toBeNull();
  });

  it('a consultant change made while booking ends with its window', async () => {
    installBookApi({
      members: () => ({ data: [member({ assigned_consultant: null })], next_cursor: null }),
      reassignConsultant: () => member({ assigned_consultant: { staff_id: 'C1', display_name: 'Noa Consultant' }, version: 4 }),
    });
    const host = mountCalendar();
    await flush();
    await press(host, 'New appointment');
    const form = dlg(host, 'Book an appointment');
    await chooseTypeAndStaff(host, 'T2', 'C1');
    await pickMember(host);
    await press(form, 'Choose a consultant');
    await flush();
    const d = dlg(host, 'Choose a consultant'); // a first assignment (issue 48)
    await click(must(d.querySelector('[data-consultant="C1"]'), 'consultant chip'));
    await typeText(d.querySelector('textarea'), 'New plan');
    await press(d, 'Confirm the change');
    await flush();
    expect(dialogOf(host, 'Assigned consultant changed to Noa Consultant')).not.toBeNull();
  });

  it('a colour pick has no window (D246)', async () => {
    installBookApi({
      calendar: () => [row()],
      appointment: () => fresh({ allowed_actions: [] }),
      setAppointmentColour: () => null,
    });
    const host = mountCalendar();
    const pane = await openA1(host);
    await click(must(pane.querySelector('[data-testid="colour-open"]'), 'colour row'));
    await flush();
    await click(must(dlg(host, 'Appointment colour').querySelector('[data-colour="teal"]'), 'teal'));
    await flush();
    expect(anyFeedback(host)).toBeNull();
  });
});

describe('closing the window', () => {
  const finish = async () => {
    installBookApi({
      calendar: () => [row()],
      appointment: () => fresh({ allowed_actions: ['cancel'] }),
      cancelAppointment: () => fresh({ version: 8, status: 'cancelled' }),
    });
    const host = mountCalendar();
    const pane = await openA1(host);
    await press(pane, 'Cancel appointment');
    await flush();
    const d = dlg(host, 'Cancel appointment');
    await typeText(d.querySelector('textarea'), 'Ill');
    await press(d, 'Confirm cancellation');
    await flush();
    return { host, f: dlg(host, 'Appointment cancelled') };
  };

  it('the Close button closes it', async () => {
    const { host, f } = await finish();
    await press(f, 'Close');
    expect(anyFeedback(host)).toBeNull();
  });

  it('Esc closes it (the dialog reports close)', async () => {
    const { host, f } = await finish();
    await act(async () => void f.dispatchEvent(new Event('close')));
    expect(anyFeedback(host)).toBeNull();
  });

  it('a click on the backdrop (the dialog itself) does not close it', async () => {
    const { host, f } = await finish();
    await click(f);
    expect(anyFeedback(host)).not.toBeNull();
  });

  it('it never closes on its own', async () => {
    const { host } = await finish();
    vi.useRealTimers();
    await new Promise((r) => setTimeout(r, 400));
    expect(anyFeedback(host)).not.toBeNull();
  });
});
