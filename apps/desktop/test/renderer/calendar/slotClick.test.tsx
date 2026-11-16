import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PX_PER_HOUR } from '../../../src/renderer/calendar/TimeGrid';
import { cleanup, stubMatchMedia } from '../helpers';
import { flush } from './fakeApi';
import { booked, dialogOf, installBookApi, mountCalendar, must } from '../appointments/bookFixtures';

// A new-appointment dialog opens only for a press that began AND ended on the empty column area with the primary
// button: not on a block, not after a drag, not for another button (the walkthrough saw it open unexpectedly).
const NINE = 3 * PX_PER_HOUR; // y of 09:00 in a column that starts at 06:00

beforeEach(() => {
  stubMatchMedia(() => false);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-20T08:00:00Z'));
  installBookApi({ calendar: () => [booked('A1', { allowed_actions: [] })] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function mount() {
  const host = mountCalendar();
  await flush();
  const col = must(host.querySelector<HTMLElement>('.tg-col[data-day="2026-10-26"]'), 'column');
  const block = must(host.querySelector<HTMLElement>('[data-appt="A1"]'), 'block');
  return { host, col, block };
}
const down = (el: Element, button = 0) =>
  act(async () => {
    const init = { bubbles: true, cancelable: true, button, buttons: 1 << button, clientX: 50, clientY: NINE, pointerId: 1, isPrimary: true };
    el.dispatchEvent(typeof PointerEvent === 'function' ? new PointerEvent('pointerdown', init) : Object.assign(new MouseEvent('pointerdown', init), { pointerId: 1 }));
  });
const click = async (el: Element, button = 0) => {
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button, clientY: NINE }));
  });
  await flush();
};

describe('opening the new-appointment dialog from an empty time', () => {
  it('a press and release on the empty column opens it', async () => {
    const { host, col } = await mount();
    await down(col);
    await click(col);
    expect(dialogOf(host)).not.toBeNull();
  });

  it('a press that began on a block and was released on the column opens nothing', async () => {
    // The browser sends the click to the common ancestor of the two targets: the column.
    const { host, col, block } = await mount();
    await down(block);
    await click(col);
    expect(dialogOf(host)).toBeNull();
  });

  it('a press with another button opens nothing', async () => {
    const { host, col } = await mount();
    await down(col, 1);
    await click(col);
    expect(dialogOf(host)).toBeNull();
  });

  it('a click that no press on the column led to opens nothing', async () => {
    const { host, col } = await mount();
    await click(col);
    expect(dialogOf(host)).toBeNull();
  });

  it('one press opens one dialog: a second bare click opens nothing', async () => {
    const { host, col } = await mount();
    await down(col);
    await click(col);
    must(dialogOf(host), 'dialog');
    await act(async () => void host.querySelector('dialog button.banner-dismiss')?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await flush();
    await click(col);
    expect(dialogOf(host)).toBeNull();
  });
});
