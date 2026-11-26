import { powersOf } from '../powers';
import { act } from 'react';
import type { Appointment } from '@omni/api-contract';
import { Providers } from '../../../src/renderer/app/Providers';
import { CalendarPage } from '../../../src/renderer/calendar/CalendarPage';
import { PX_PER_HOUR, START_HOUR } from '../../../src/renderer/calendar/TimeGrid';
import { booked, en, installBookApi, must } from '../appointments/bookFixtures';
import { render } from '../helpers';
import { flush } from './fakeApi';

export const he = { language: 'he', form_of_address: null } as const;
export const COL_W = 100;
export const COL_H = (23 - START_HOUR) * PX_PER_HOUR;
/** The y of a wall-clock time in a column whose rect starts at 0. */
export const yAt = (hour: number, minute = 0) => (hour - START_HOUR) * PX_PER_HOUR + (minute * PX_PER_HOUR) / 60;
/** The x in the middle of the nth column in DOM order (the grid's reading order), for either direction. */
export const colX = (i: number, rtl = false) => (rtl ? 6 - i : i) * COL_W + COL_W / 2;

// jsdom has no layout and no pointer capture: give every day column a rect, in reversed x order for right-to-left.
export function stubGrid(host: ParentNode, rtl = false) {
  const cols = [...host.querySelectorAll<HTMLElement>('.tg-col[data-day]')];
  cols.forEach((col, i) => {
    const left = (rtl ? cols.length - 1 - i : i) * COL_W;
    col.getBoundingClientRect = () =>
      ({ left, right: left + COL_W, top: 0, bottom: COL_H, width: COL_W, height: COL_H, x: left, y: 0, toJSON: () => ({}) }) as DOMRect;
  });
  for (const proto of [Element.prototype] as const) {
    const p = proto as unknown as Record<string, unknown>;
    p.setPointerCapture ??= () => {};
    p.releasePointerCapture ??= () => {};
    p.hasPointerCapture ??= () => true;
  }
  return cols;
}

export function pointer(el: Element, type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel', x: number, y: number, buttons = type === 'pointerup' ? 0 : 1) {
  return act(async () => {
    const init = { bubbles: true, cancelable: true, button: 0, buttons, clientX: x, clientY: y, pointerId: 1, isPrimary: true };
    el.dispatchEvent(typeof PointerEvent === 'function' ? new PointerEvent(type, init) : Object.assign(new MouseEvent(type, init), { pointerId: 1 }));
  });
}

export const escape = () =>
  act(async () => {
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  });

export const clickEl = (el: Element) =>
  act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
  });

/** A press on a block, moves to each point, then optionally the release at the last one. */
export async function drag(block: Element, from: { x: number; y: number }, to: { x: number; y: number }[], release = true) {
  await pointer(block, 'pointerdown', from.x, from.y);
  for (const p of to) await pointer(block, 'pointermove', p.x, p.y);
  const last = to.at(-1) ?? from;
  if (release) await pointer(block, 'pointerup', last.x, last.y);
  await flush();
}

export const window2 = (startsAt: string, endsAt: string) => ({
  period_id: 'pw',
  state: 'published_locked',
  period_version: 1,
  starts_at: startsAt,
  ends_at: endsAt,
});

/** The calendar with one block and a picker that offers `windows`. `allowed` is what a fresh read of the block allows. */
export function setup(opts: { row?: Partial<Appointment>; allowed?: string[]; windows?: ReturnType<typeof window2>[] } = {}) {
  const row = booked('A1', { version: 1, allowed_actions: ['move', 'cancel'], ...opts.row });
  const call = installBookApi({
    calendar: () => [row],
    appointment: () => booked('A1', { ...opts.row, version: 7, allowed_actions: (opts.allowed ?? ['move', 'cancel']) as Appointment['allowed_actions'] }),
    availability: () => ({
      provider_staff_id: 'S1',
      appointment_type_id: 'T1',
      duration_minutes: 60,
      timezone: 'Asia/Jerusalem',
      from: '',
      to: '',
      free_windows: opts.windows ?? [window2('2026-10-26T07:00:00Z', '2026-10-26T09:00:00Z')],
      eligibility: { bookable: true, reason_codes: [] },
    }),
  });
  return { row, call };
}

export function mountWeek(props: Partial<Parameters<typeof CalendarPage>[0]> = {}, me: typeof en | typeof he = en) {
  return render(
    <Providers me={me}>
      <CalendarPage branchId="b1" roles={['manager']} initialDay="2026-10-25" staff={powersOf(props.role ?? props.roles?.[0] ?? 'manager')} {...props} />
    </Providers>,
  );
}

export const blockOf = (host: ParentNode, id = 'A1') => must(host.querySelector<HTMLElement>(`[data-appt="${id}"]`), `block ${id}`);
export const moveDialog = (host: ParentNode) => host.querySelector<HTMLDialogElement>('dialog[aria-label="Move Appointment"]');
export const ghostOf = (host: ParentNode) => host.querySelector<HTMLElement>('[data-testid="drag-ghost"]');
export const pressed = (host: ParentNode, selector: string) => host.querySelector(selector)?.getAttribute('aria-pressed');
