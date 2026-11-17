import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PX_PER_HOUR, START_HOUR } from '../../../src/renderer/calendar/TimeGrid';
import { buttonByText, cleanup, click, stubMatchMedia } from '../helpers';
import { flush } from '../calendar/fakeApi';
import { bookCalls, booked, chooseTypeAndStaff, clickColumn, dialogOf, installBookApi, mountCalendar, must, pickMember } from './bookFixtures';

// Runs in the `renderer-tz` project: the PC is in America/New_York, so any instant built from the device zone would
// be hours away from the right one.
beforeEach(() => {
  stubMatchMedia(() => false);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-20T08:00:00Z'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const NINE = (9 - START_HOUR) * PX_PER_HOUR;

async function bookAt(day: string, initialDay: string) {
  const call = installBookApi({ book: () => booked() });
  const host = mountCalendar({}, initialDay);
  await flush();
  await clickColumn(host, day, NINE);
  await flush();
  must(dialogOf(host), 'book dialog');
  await chooseTypeAndStaff(host, 'T1', 'S1');
  await pickMember(host);
  await click(must(buttonByText(must(dialogOf(host), 'book dialog'), 'Confirm booking'), 'book button'));
  expect(bookCalls(call)).toHaveLength(1);
  return (bookCalls(call)[0]![2] as { starts_at: string }).starts_at;
}

describe('slot click with the PC in America/New_York', () => {
  it('the PC really is not in Jerusalem', () => {
    expect(new Date('2026-10-26T12:00:00Z').getTimezoneOffset()).toBe(240); // UTC-4: New York is still on summer time on 26 Oct
  });

  it('with the PC in America/New_York a click at the 09:00 line of 26 Oct 2026 books 2026-10-26T07:00:00Z', async () => {
    expect(await bookAt('2026-10-26', '2026-10-25')).toBe('2026-10-26T07:00:00Z');
  });

  it('with the PC in America/New_York a click at the 09:00 line of 22 Oct 2026 books 2026-10-22T06:00:00Z', async () => {
    expect(await bookAt('2026-10-22', '2026-10-22')).toBe('2026-10-22T06:00:00Z');
  });
});
