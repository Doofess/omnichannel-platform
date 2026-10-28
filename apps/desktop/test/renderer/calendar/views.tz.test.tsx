import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, stubMatchMedia } from '../helpers';
import { flush } from './fakeApi';
import { at, chipsIn, chooseView, mount, serve } from './viewsFixtures';

// Runs in the `renderer-tz` project: the PC is in America/New_York. The phone's month view had a Critical bug on
// exactly this month (31 days with the clock change on 25 Oct).
beforeEach(() => {
  stubMatchMedia(() => false);
  localStorage.clear();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-20T08:00:00Z'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('month view with the PC in America/New_York', () => {
  it('an appointment at 00:30 on 25 Oct 2026 (the clock-change day) and one at 23:30 on 31 Oct are in the 25 and 31 Oct cells', async () => {
    expect(new Date('2026-10-26T12:00:00Z').getTimezoneOffset()).toBe(240);
    // 00:30 on 25 Oct is still UTC+3 (21:30Z the day before); 23:30 on 31 Oct is UTC+2 (21:30Z the same day).
    serve([at('2026-10-24T21:30:00Z', 'Early'), at('2026-10-31T21:30:00Z', 'Late')]);
    const host = mount({ initialDay: '2026-10-20' });
    await flush();
    await chooseView(host, 'month');
    const text = (d: string) => chipsIn(host, d).map((c) => c.textContent);
    expect(chipsIn(host, '2026-10-25')).toHaveLength(1);
    expect(text('2026-10-25')[0]).toContain('00:30');
    expect(text('2026-10-25')[0]).toContain('Early');
    expect(chipsIn(host, '2026-10-24')).toHaveLength(0);
    expect(chipsIn(host, '2026-10-31')).toHaveLength(1);
    expect(text('2026-10-31')[0]).toContain('23:30');
  });
});
