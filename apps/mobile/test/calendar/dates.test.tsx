import { renderHook } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Temporal } from 'temporal-polyfill';
import { useDateText } from '../../src/calendar/dates';
import { LocaleProvider } from '../../src/i18n/LocaleProvider';

const strip = (s: string) => s.replace(/[\u2066\u2069]/g, '');
const d = (s: string) => Temporal.PlainDate.from(s);

async function texts(lang: 'he' | 'en') {
  const wrapper = ({ children }: { children: ReactNode }) => <LocaleProvider me={{ language: lang } as never}>{children}</LocaleProvider>;
  const { result } = await renderHook(() => useDateText(), { wrapper });
  return result.current;
}

describe('useDateText (he)', () => {
  it('words a day, a long date, a month and a week', async () => {
    const x = await texts('he');
    expect(strip(x.day(d('2026-11-02')))).toBe('יום שני, 2 בנובמבר');
    expect(strip(x.long('2026-11-03'))).toBe('3 בנובמבר 2026');
    expect(strip(x.long(d('2026-11-03')))).toBe('3 בנובמבר 2026');
    expect(strip(x.month(2027, 3))).toBe('מרץ 2027');
    const week = (start: string) => Array.from({ length: 7 }, (_, i) => d(start).add({ days: i }));
    expect(strip(x.week(week('2026-11-01')))).toBe('1–7 בנובמבר 2026');
    expect(strip(x.week(week('2026-11-29')))).toBe('29 בנובמבר – 5 בדצמבר 2026');
    expect(strip(x.week(week('2026-12-27')))).toBe('27 בדצמבר 2026 – 2 בינואר 2027');
  });
  it('wraps numbers in left-to-right isolates', async () => {
    const x = await texts('he');
    expect(x.day(d('2026-11-02'))).toContain('\u20662\u2069');
  });
});

describe('useDateText (en)', () => {
  it('words a day, a long date, a month and a week', async () => {
    const x = await texts('en');
    expect(strip(x.day(d('2026-11-02')))).toBe('Monday, 2 November');
    expect(strip(x.long('2026-11-03'))).toBe('3 November 2026');
    expect(strip(x.month(2027, 3))).toBe('March 2027');
    const week = (start: string) => Array.from({ length: 7 }, (_, i) => d(start).add({ days: i }));
    expect(strip(x.week(week('2026-11-01')))).toBe('1–7 November 2026');
    expect(strip(x.week(week('2026-12-27')))).toBe('27 December 2026 – 2 January 2027');
  });
});
