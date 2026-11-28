import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Providers } from '../../../src/renderer/app/Providers';
import { CalendarPage } from '../../../src/renderer/calendar/CalendarPage';
import { cleanup, render, stubMatchMedia } from '../helpers';
import { powersOf } from '../powers';
import { flush } from './fakeApi';
import { ACCOUNT, at, cell, chooseView, en, serve } from './viewsFixtures';

// D535: Alt+Left, the keyboard's Back key and the mouse's Back button return the calendar to the view it opened on.

const he = { language: 'he', form_of_address: null } as const;

beforeEach(() => {
  stubMatchMedia(() => false);
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function mount(props: Partial<Parameters<typeof CalendarPage>[0]> = {}, me: typeof en | typeof he = en) {
  return render(
    <Providers me={me}>
      <CalendarPage branchId="b1" roles={['manager']} initialDay="2026-10-15" accountId={ACCOUNT} staff={powersOf('manager')} {...props} />
    </Providers>,
  );
}

const root = (host: ParentNode) => host.querySelector<HTMLElement>('.cal')!;
const stored = () => localStorage.getItem(`omni.calendarView.${ACCOUNT}`);
const remember = (v: string) => localStorage.setItem(`omni.calendarView.${ACCOUNT}`, v);

async function click(el: Element | null | undefined) {
  expect(el, 'the element to click').toBeTruthy();
  await act(async () => void (el as HTMLElement).click());
  await flush();
}

/** Sends a key or mouse event to the window and says whether the page took it (prevented its default). */
async function send(ev: Event): Promise<boolean> {
  await act(async () => void window.dispatchEvent(ev));
  await flush();
  return ev.defaultPrevented;
}
const altLeft = () => new KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true, bubbles: true, cancelable: true });
const mouseBack = () => new MouseEvent('mouseup', { button: 3, bubbles: true, cancelable: true });

async function openDayFromMonth(host: HTMLElement, day: string) {
  await click(cell(host, day)!.querySelector('[data-day-btn]'));
  expect(root(host).dataset.calView).toBe('day');
}

describe('Back to the first view (D535)', () => {
  it('Alt+Left after a day opened from the month returns to the month, on that day', async () => {
    serve([at('2026-10-20T08:00:00Z', 'Noa')]);
    remember('month');
    const host = mount();
    await flush();
    expect(root(host).dataset.calView).toBe('month');
    await openDayFromMonth(host, '2026-10-20');
    expect(await send(altLeft())).toBe(true);
    expect(root(host).dataset.calView).toBe('month');
    expect(root(host).dataset.selectedDay).toBe('2026-10-20');
    expect(stored()).toBe('month');
    // Back on the first view is not the calendar's: the event is left alone.
    expect(await send(altLeft())).toBe(false);
    expect(root(host).dataset.calView).toBe('month');
  });

  it("the mouse's Back button and the keyboard's Back key do the same", async () => {
    serve([]);
    remember('month');
    const host = mount();
    await flush();
    await openDayFromMonth(host, '2026-10-20');
    // The main button and the Forward button (4) are not Back.
    expect(await send(new MouseEvent('mouseup', { button: 0, bubbles: true, cancelable: true }))).toBe(false);
    expect(await send(new MouseEvent('mouseup', { button: 4, bubbles: true, cancelable: true }))).toBe(false);
    expect(root(host).dataset.calView).toBe('day');
    expect(await send(mouseBack())).toBe(true);
    expect(root(host).dataset.calView).toBe('month');
    await openDayFromMonth(host, '2026-10-21');
    expect(await send(new KeyboardEvent('keydown', { key: 'BrowserBack', bubbles: true, cancelable: true }))).toBe(true);
    expect(root(host).dataset.calView).toBe('month');
  });

  it('several view changes still take one Back, and the first view is remembered again', async () => {
    serve([]);
    remember('month');
    const host = mount();
    await flush();
    await chooseView(host, 'week');
    await chooseView(host, 'list');
    expect(stored()).toBe('list');
    expect(await send(altLeft())).toBe(true);
    expect(root(host).dataset.calView).toBe('month');
    expect(stored()).toBe('month');
  });

  it('Alt+Left is Back in Hebrew too, and Alt+Right is not', async () => {
    serve([]);
    remember('month');
    const host = mount({}, he);
    await flush();
    await openDayFromMonth(host, '2026-10-20');
    expect(await send(new KeyboardEvent('keydown', { key: 'ArrowRight', altKey: true, bubbles: true, cancelable: true }))).toBe(false);
    expect(root(host).dataset.calView).toBe('day');
    expect(root(host).dataset.selectedDay).toBe('2026-10-20');
    expect(await send(altLeft())).toBe(true);
    expect(root(host).dataset.calView).toBe('month');
  });

  it('Alt with another modifier, or a plain Left arrow, is not Back', async () => {
    serve([]);
    remember('month');
    const host = mount();
    await flush();
    await openDayFromMonth(host, '2026-10-20');
    await send(new KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true, ctrlKey: true, bubbles: true, cancelable: true }));
    await send(new KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true, shiftKey: true, bubbles: true, cancelable: true }));
    expect(root(host).dataset.calView).toBe('day');
    expect(root(host).dataset.selectedDay).toBe('2026-10-20');
    // A plain arrow still steps the day, as before.
    expect(await send(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }))).toBe(true);
    expect(root(host).dataset.calView).toBe('day');
    expect(root(host).dataset.selectedDay).toBe('2026-10-19');
  });

  it('Alt+Left still goes back while the provider picker has focus, but not from a text field', async () => {
    serve([]);
    remember('month');
    const host = mount();
    await flush();
    await openDayFromMonth(host, '2026-10-20');
    const picker = host.querySelector<HTMLSelectElement>('[data-testid="provider-filter"]')!;
    picker.focus();
    const fromPicker = altLeft();
    await act(async () => void picker.dispatchEvent(fromPicker));
    await flush();
    expect(fromPicker.defaultPrevented).toBe(true);
    expect(root(host).dataset.calView).toBe('month');
    // A text field keeps Alt+Left for itself.
    await openDayFromMonth(host, '2026-10-21');
    const field = document.createElement('input');
    host.appendChild(field);
    field.focus();
    const fromField = altLeft();
    await act(async () => void field.dispatchEvent(fromField));
    await flush();
    expect(fromField.defaultPrevented).toBe(false);
    expect(root(host).dataset.calView).toBe('day');
  });

  it('on the first view Alt+Left and the mouse button are left alone', async () => {
    serve([]);
    remember('week');
    const host = mount();
    await flush();
    expect(await send(altLeft())).toBe(false);
    expect(await send(mouseBack())).toBe(false);
    expect(root(host).dataset.calView).toBe('week');
  });

  it('opened on an appointment, Back after choosing Week returns to its day and keeps Week remembered', async () => {
    const a = at('2026-10-22T08:00:00Z', 'Noa');
    serve([a]);
    remember('month');
    const host = mount({ openAppointment: a });
    await flush();
    expect(root(host).dataset.calView).toBe('day');
    await chooseView(host, 'week');
    expect(stored()).toBe('week');
    expect(await send(altLeft())).toBe(true);
    expect(root(host).dataset.calView).toBe('day');
    expect(root(host).dataset.selectedDay).toBe('2026-10-22');
    expect(stored()).toBe('week');
  });

  it('while the booking dialog is open, Alt+Left and the mouse button do nothing', async () => {
    serve([]);
    remember('month');
    const host = mount();
    await flush();
    await openDayFromMonth(host, '2026-10-20');
    const add = [...host.querySelectorAll<HTMLButtonElement>('.cal-tools button')].find((b) => b.textContent?.includes('New appointment'));
    await click(add);
    expect(document.querySelector('dialog'), 'the booking dialog').toBeTruthy();
    expect(await send(altLeft())).toBe(false);
    expect(await send(mouseBack())).toBe(false);
    expect(root(host).dataset.calView).toBe('day');
  });
});
