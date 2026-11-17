// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ICONS } from '../../../src/renderer/ui/icons';
import {
  dayOfMonthInIsrael,
  TODAY_ICON_CENTRE_X,
  TODAY_ICON_CENTRE_Y,
  TODAY_ICON_FONT,
  TodayCalendarIcon,
  useTodayDay,
} from '../../../src/renderer/ui/TodayCalendarIcon';
import { cleanup, render } from '../helpers';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function Probe() {
  return <TodayCalendarIcon day={useTodayDay()} />;
}

describe('the calendar icon with today\'s day (D445)', () => {
  it('the_day_is_the_day_of_the_month_in_israel_not_in_utc', () => {
    expect(dayOfMonthInIsrael(new Date('2026-11-17T23:30:00Z'))).toBe(18);
    expect(dayOfMonthInIsrael(new Date('2026-11-05T10:00:00Z'))).toBe(5);
  });

  it('the_number_sits_at_128_152_in_font_96_on_the_calendar_blank_shape', () => {
    expect([TODAY_ICON_CENTRE_X, TODAY_ICON_CENTRE_Y, TODAY_ICON_FONT]).toEqual([128, 152, 96]);
    const svg = render(<TodayCalendarIcon day={7} size={28} />).querySelector('svg')!;
    expect(svg.getAttribute('data-icon')).toBe('calendar-blank');
    expect(svg.getAttribute('data-day')).toBe('7');
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.getAttribute('width')).toBe('28');
    const paths = [...svg.querySelectorAll('path')];
    expect(paths.map((p) => p.getAttribute('d'))).toEqual([ICONS['calendar-blank'].tone, ICONS['calendar-blank'].line]);
    expect(paths[0]!.getAttribute('opacity')).toBe('0.2');
    const text = svg.querySelector('text')!;
    expect(text.textContent).toBe('7');
    expect(text.getAttribute('x')).toBe('128');
    expect(text.getAttribute('y')).toBe('152');
    expect(text.getAttribute('font-size')).toBe('96');
    expect(text.getAttribute('font-weight')).toBe('700');
    expect(text.getAttribute('text-anchor')).toBe('middle');
    expect(text.getAttribute('dominant-baseline')).toBe('central');
  });

  it('a_day_left_open_across_midnight_changes_within_a_minute', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(new Date('2026-11-17T21:59:30Z')); // 23:59:30 in Israel
    const host = render(<Probe />);
    expect(host.querySelector('svg')!.getAttribute('data-day')).toBe('17');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(host.querySelector('svg')!.getAttribute('data-day')).toBe('18');
  });

  it('the_day_is_read_by_one_plain_sixty_second_interval', () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    const interval = vi.spyOn(globalThis, 'setInterval');
    const timeout = vi.spyOn(globalThis, 'setTimeout');
    render(<Probe />);
    expect(interval.mock.calls.map((c) => c[1])).toEqual([60_000]);
    expect(timeout).not.toHaveBeenCalled();
  });
});
