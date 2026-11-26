import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dialogOf, must } from '../appointments/bookFixtures';
import { flush } from '../calendar/fakeApi';
import { buttonByText, cleanup, click, stubMatchMedia } from '../helpers';
import { calls, choose, freezeToday, mountStanding, series } from './standingFixtures';

// Runs in the `renderer-tz` project: the PC is in America/New_York, so a time or date built from the device zone would
// be hours away from the right one (plan 25 Review Focus 1). "Today" is 20 October 2026.
beforeEach(() => {
  stubMatchMedia(() => false);
  freezeToday();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const press = (scope: ParentNode, text: string) => click(must(buttonByText(scope, text), `button ${text}`));

describe('standing times with the PC in America/New_York', () => {
  it('the PC really is not in Jerusalem', () => {
    expect(new Date('2026-10-26T12:00:00Z').getTimezoneOffset()).toBe(240);
  });

  it('a standing time for Sunday 07:00 sends 07:00 wall time and lists 25 Oct and 1 Nov at 07:00', async () => {
    const written = series('new', {
      slots: [{ id: 's', weekday: 0, local_time: '07:00', duration_minutes: 60 }],
      occurrences: [
        // 25 Oct: Israel's clocks went back on the night before. 1 Nov: New York's went back that night.
        { local_date: '2026-10-25', local_time: '07:00', outcome: 'booked', appointment_status: 'confirmed' },
        { local_date: '2026-11-01', local_time: '07:00', outcome: 'booked', appointment_status: 'confirmed' },
        { local_date: '2026-11-08', local_time: '07:00', outcome: 'booked', appointment_status: 'confirmed' },
      ],
    });
    let list = [] as ReturnType<typeof series>[];
    const { host, call } = mountStanding('trainer', {
      handlers: {
        standingSeries: () => list,
        createSeries: () => {
          list = [written];
          return { series: written, occurrences: written.occurrences };
        },
      },
    });
    await flush();
    const section = must(host.querySelector<HTMLElement>('[data-testid="section-standing"]'), 'section');
    await press(section, 'Add a standing time');
    const d = must(dialogOf(host, 'Add a Standing Time'), 'dialog');
    await press(d, 'Sun');
    await choose(d.querySelector('select[aria-label="Time 1"]'), '07:00');
    await press(d, 'Save');
    await flush();
    // The wall time goes out as typed, with no zone and no instant.
    expect((calls(call, 'createSeries')[0]![3] as { slots: unknown[] }).slots).toEqual([{ weekday: 0, local_time: '07:00', duration_minutes: 60 }]);
    // The member and the list are read again, so the card lists the booked dates.
    await flush();
    const dates = [...host.querySelectorAll<HTMLElement>('[data-date]')];
    expect(dates.map((n) => n.getAttribute('data-date'))).toEqual(['2026-10-25', '2026-11-01', '2026-11-08']);
    for (const n of dates.slice(0, 2)) expect(n.textContent).toMatch(/^Sunday, .+ 07:00$/);
    expect(dates[0]!.textContent).toContain('⁦25⁩ October');
    expect(dates[1]!.textContent).toContain('⁦1⁩ November');
  });
});
