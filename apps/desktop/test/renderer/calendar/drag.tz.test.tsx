import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, stubMatchMedia } from '../helpers';
import { flush } from './fakeApi';
import { blockOf, colX, drag, moveDialog, mountWeek, pressed, setup, stubGrid, window2, yAt } from './dragFixtures';

// Runs in the `renderer-tz` project: the PC is in America/New_York (Review Focus 1).
beforeEach(() => {
  stubMatchMedia(() => false);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-20T08:00:00Z'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('drag with the PC in America/New_York', () => {
  it('with the PC in America/New_York a drop on the 09:00 line of 26 Oct opens MoveDialog with 2026-10-26T07:00:00Z', async () => {
    expect(new Date('2026-10-26T12:00:00Z').getTimezoneOffset()).toBe(240);
    // A 10:00 block on Sunday 25 Oct (the 25-hour day, UTC+2 after 03:00: 08:00Z), dropped on Monday's 09:00 line.
    setup({
      row: { starts_at: '2026-10-25T08:00:00Z', ends_at: '2026-10-25T09:00:00Z' },
      windows: [window2('2026-10-26T07:00:00Z', '2026-10-26T09:00:00Z')],
    });
    const host = mountWeek();
    await flush();
    stubGrid(host);
    await drag(blockOf(host), { x: colX(0), y: yAt(10) }, [{ x: colX(1), y: yAt(9) }]);
    expect(moveDialog(host)).not.toBeNull();
    expect(pressed(host, '.week-day[data-day="2026-10-26"]')).toBe('true');
    expect(pressed(host, '[data-time="2026-10-26T07:00:00Z"]')).toBe('true');
  });
});
