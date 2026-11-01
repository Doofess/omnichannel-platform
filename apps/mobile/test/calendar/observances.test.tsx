import type { Observance } from '@omni/api-contract';
import { screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { Temporal } from 'temporal-polyfill';
import { WeekStrip } from '../../src/appointments/WeekStrip';
import { weekOf } from '../../src/appointments/time';
import { DayHeading } from '../../src/calendar/DayHeading';
import { MonthGrid } from '../../src/calendar/MonthGrid';
import { WeekGrid } from '../../src/calendar/WeekGrid';
import { CalendarScreen } from '../../src/calendar/CalendarScreen';
import { hebrewDateFor, observanceLabel } from '../../src/calendar/observanceText';
import { tokens } from '../../src/theme/tokens';
import { appt, apptPage, memberRecord, memberWithId } from '../appointments/fixtures';
import { baseMe, renderScreen } from '../screens/helpers';
import { mockApi, resetMocks } from '../screens/mocks';

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useRouter: () => ({ push: jest.fn(), back: jest.fn() }),
}));
jest.mock('../../src/session/supabase', () => ({ supabase: require('../screens/mocks').mockSupabase }));
jest.mock('../../src/session/api', () => ({
  useApi: () => require('../screens/mocks').mockApi,
  newIdempotencyKey: () => require('../screens/mocks').nextKey(),
}));
jest.mock('../../src/env', () => require('../screens/mocks').envMock);

beforeEach(() => resetMocks());

const obs = (key: string, starts_on: string, ends_on = starts_on, over: Partial<Observance> = {}): Observance => ({
  key,
  starts_on,
  ends_on,
  shift: 'none',
  show_hebrew_date: false,
  ...over,
});
const serve = (list: Observance[]) => mockApi.observances.mockResolvedValue({ observances: list });
const style = (id: string) => StyleSheet.flatten(screen.getByTestId(id).props.style);
const day = (s: string) => Temporal.PlainDate.from(s);
const english = { ...baseMe, language: 'en' as const, form_of_address: 'prefer_not_to_say' };

describe('day heading', () => {
  it('Tisha B\'Av on its own day shows the name and the Hebrew date', async () => {
    const list = [obs('tisha_bav', '2026-07-23', '2026-07-23', { show_hebrew_date: true })];
    await renderScreen(<DayHeading day={day('2026-07-23')} observances={list} />);
    expect(screen.getByText('תשעה באב')).toBeTruthy();
    expect(screen.getByText('ט׳ באב')).toBeTruthy();
  });

  it('a shifted Tisha B\'Av says נדחה and shows no Hebrew date (Review Focus 4)', async () => {
    const list = [obs('tisha_bav', '2029-07-22', '2029-07-22', { shift: 'later' })];
    await renderScreen(<DayHeading day={day('2029-07-22')} observances={list} />);
    expect(screen.getByText('תשעה באב (נדחה)')).toBeTruthy();
    expect(screen.queryByText('ט׳ באב')).toBeNull();
  });

  it('a Yom HaZikaron moved earlier says הוקדם', async () => {
    const list = [obs('yom_hazikaron', '2029-04-18', '2029-04-18', { shift: 'earlier' })];
    await renderScreen(<DayHeading day={day('2029-04-18')} observances={list} />);
    expect(screen.getByText('יום הזיכרון (הוקדם)')).toBeTruthy();
  });

  it('English shows Tisha B\'Av and 9 Av', async () => {
    const list = [obs('tisha_bav', '2026-07-23', '2026-07-23', { show_hebrew_date: true })];
    await renderScreen(<DayHeading day={day('2026-07-23')} observances={list} />, english);
    expect(screen.getByText("Tisha B'Av")).toBeTruthy();
    expect(screen.getByText('9 Av')).toBeTruthy();
  });

  it('the observance text is neutral: never the yellow token or a palette colour', async () => {
    const list = [obs('tisha_bav', '2026-07-23', '2026-07-23', { show_hebrew_date: true })];
    await renderScreen(<DayHeading day={day('2026-07-23')} observances={list} />);
    const forbidden = [tokens.light.accent, ...Object.values(tokens.light.palette), tokens.dark.accent, ...Object.values(tokens.dark.palette)].map((c) => c.toLowerCase());
    for (const text of ['תשעה באב', 'ט׳ באב']) {
      const color = String(StyleSheet.flatten(screen.getByText(text).props.style).color).toLowerCase();
      expect(forbidden).not.toContain(color);
      expect([tokens.light.muted.toLowerCase(), tokens.light.text.toLowerCase()]).toContain(color);
    }
  });

  it('a heading with no observance renders only the date', async () => {
    await renderScreen(<DayHeading day={day('2026-07-24')} />);
    expect(screen.queryByTestId('day-observances-2026-07-24')).toBeNull();
  });
});

describe('text helpers', () => {
  it('hebrewDateFor ignores a shifted day and days outside the list', () => {
    const shifted = obs('tisha_bav', '2029-07-22', '2029-07-22', { shift: 'later', show_hebrew_date: true });
    expect(hebrewDateFor(day('2029-07-22'), [shifted], 'he')).toBeNull();
    const plain = obs('tisha_bav', '2026-07-23', '2026-07-23', { show_hebrew_date: true });
    expect(hebrewDateFor(day('2026-07-23'), [plain], 'he')).toBe('ט׳ באב');
    expect(hebrewDateFor(day('2026-07-24'), [plain], 'he')).toBeNull();
    expect(observanceLabel(plain, 'en')).toBe("Tisha B'Av");
  });
});

describe('week grid', () => {
  it('Chanukah that started the day before the week is one bar from the first visible day (Review Focus 3)', async () => {
    serve([obs('chanukah', '2026-12-05', '2026-12-12')]);
    const days = weekOf(day('2026-12-06'));
    await renderScreen(<WeekGrid days={days} appts={[]} onAppt={jest.fn()} onDay={jest.fn()} />);
    const bars = await screen.findAllByTestId(/^week-obs-chanukah/);
    expect(bars).toHaveLength(1);
    expect(mockApi.observances).toHaveBeenCalledWith('2026-12-06', '2026-12-12');
    const s = StyleSheet.flatten(bars[0]!.props.style);
    expect(s.start).toBe('0%');
    expect(s.width).toBe('100%');
    expect(screen.getByText('חנוכה')).toBeTruthy();
  });

  it('Sukkot Chol HaMoed is one bar across its days, clipped to the week', async () => {
    serve([obs('sukkot', '2026-09-26', '2026-09-26'), obs('sukkot_chol_hamoed', '2026-09-27', '2026-10-02')]);
    const days = weekOf(day('2026-09-27'));
    await renderScreen(<WeekGrid days={days} appts={[]} onAppt={jest.fn()} onDay={jest.fn()} />);
    const bars = await screen.findAllByTestId(/^week-obs-sukkot_chol_hamoed/);
    expect(bars).toHaveLength(1);
    const s = StyleSheet.flatten(bars[0]!.props.style);
    expect(s.start).toBe('0%');
    expect(Number.parseFloat(String(s.width))).toBeCloseTo((6 / 7) * 100, 5);
    // The eve of the week (the 26th) is outside it.
    expect(screen.queryByTestId(/^week-obs-sukkot-/)).toBeNull();
  });

  it('a day with an observance keeps the same heading background as a plain one (D087)', async () => {
    serve([obs('chanukah', '2026-12-06', '2026-12-06')]);
    const days = weekOf(day('2026-12-06'));
    await renderScreen(<WeekGrid days={days} appts={[]} onAppt={jest.fn()} onDay={jest.fn()} />);
    await screen.findAllByTestId(/^week-obs-chanukah/);
    expect(style('week-col-2026-12-06').backgroundColor).toBe(style('week-col-2026-12-08').backgroundColor);
    expect(style('week-body-2026-12-06').backgroundColor).toBe(style('week-body-2026-12-08').backgroundColor);
  });
});

describe('week strip', () => {
  it('the cell carries "{date as words}, חנוכה" and a neutral dot', async () => {
    serve([obs('chanukah', '2026-12-05', '2026-12-12')]);
    const days = weekOf(day('2026-12-06'));
    await renderScreen(<WeekStrip days={days} selected={days[0]!} onSelect={jest.fn()} />);
    await screen.findByTestId('week-obs-2026-12-06');
    const label = screen.getByTestId('week-day-2026-12-06').props.accessibilityLabel as string;
    expect(label).toMatch(/6.*בדצמבר, חנוכה$/);
    expect(style('week-obs-2026-12-06').backgroundColor).not.toBe(tokens.light.accent);
  });

  it('a plain day is not greyed or filled differently', async () => {
    serve([obs('chanukah', '2026-12-06', '2026-12-06')]);
    const days = weekOf(day('2026-12-06'));
    await renderScreen(<WeekStrip days={days} selected={days[3]!} onSelect={jest.fn()} />);
    await screen.findByTestId('week-obs-2026-12-06');
    expect(style('week-day-2026-12-06').backgroundColor).toBe(style('week-day-2026-12-08').backgroundColor);
    expect(style('week-day-2026-12-06').opacity).toBe(style('week-day-2026-12-08').opacity);
    expect(screen.queryByTestId('week-obs-2026-12-08')).toBeNull();
  });
});

describe('month grid', () => {
  it('a neutral dot on the observance day, same cell background as a plain day', async () => {
    serve([obs('chanukah', '2026-12-05', '2026-12-12')]);
    await renderScreen(<MonthGrid year={2026} month={12} appts={[]} onDay={jest.fn()} />);
    await screen.findByTestId('month-obs-2026-12-06');
    expect(mockApi.observances).toHaveBeenCalledWith('2026-12-01', '2026-12-31');
    expect(screen.queryByTestId('month-obs-2026-12-14')).toBeNull();
    expect(style('month-day-2026-12-06').backgroundColor).toBe(style('month-day-2026-12-14').backgroundColor);
    expect(style('month-day-2026-12-06').opacity).toBe(style('month-day-2026-12-14').opacity);
    expect(screen.getByTestId('month-day-2026-12-06').props.accessibilityLabel).toContain('חנוכה');
  });
});

describe('member list', () => {
  it('the day header names the observance', async () => {
    mockApi.publicBranch.mockResolvedValue({ whatsapp_url: 'https://wa.me/972500000000' });
    mockApi.member.mockResolvedValue(memberRecord());
    mockApi.appointments.mockResolvedValue(apptPage([appt('a1', '2026-10-27T07:00:00Z')]));
    serve([obs('rabin_day', '2026-10-27', '2026-10-27')]);
    await renderScreen(<CalendarScreen />, memberWithId);
    await screen.findByTestId('appt-row-a1');
    expect(await screen.findByText('יום הזיכרון ליצחק רבין')).toBeTruthy();
    expect(mockApi.observances).toHaveBeenCalledWith('2026-10-27', '2026-10-27');
  });
});

describe('robustness and accessibility (fix pass A)', () => {
  it('a key this build has no name for is left out everywhere and never throws', async () => {
    serve([obs('future_day', '2026-12-06'), obs('chanukah', '2026-12-08')]);
    const days = weekOf(day('2026-12-06'));
    await renderScreen(<WeekGrid days={days} appts={[]} onAppt={jest.fn()} onDay={jest.fn()} />);
    expect(await screen.findByTestId('week-obs-chanukah-2026-12-08')).toBeTruthy();
    expect(screen.queryByTestId(/^week-obs-future_day/)).toBeNull();
    expect(screen.getByTestId('week-col-2026-12-06').props.accessibilityLabel).not.toContain('future');
  });

  it('the week strip and the month grid skip an unknown key', async () => {
    serve([obs('future_day', '2026-12-06'), obs('chanukah', '2026-12-08')]);
    const days = weekOf(day('2026-12-06'));
    await renderScreen(<WeekStrip days={days} selected={days[0]!} onSelect={jest.fn()} />);
    await screen.findByTestId('week-obs-2026-12-08');
    expect(screen.queryByTestId('week-obs-2026-12-06')).toBeNull();
  });

  it('a month with an unknown key still draws', async () => {
    serve([obs('future_day', '2026-12-06'), obs('chanukah', '2026-12-08')]);
    await renderScreen(<MonthGrid year={2026} month={12} appts={[]} onDay={jest.fn()} />);
    await screen.findByTestId('month-obs-2026-12-08');
    expect(screen.queryByTestId('month-obs-2026-12-06')).toBeNull();
  });

  it('the day heading of the member list skips an unknown key', async () => {
    mockApi.publicBranch.mockResolvedValue({ whatsapp_url: 'https://wa.me/972500000000' });
    mockApi.member.mockResolvedValue(memberRecord());
    mockApi.appointments.mockResolvedValue(apptPage([appt('a1', '2026-10-27T07:00:00Z')]));
    serve([obs('future_day', '2026-10-27'), obs('rabin_day', '2026-10-27')]);
    await renderScreen(<CalendarScreen />, memberWithId);
    expect(await screen.findByText('יום הזיכרון ליצחק רבין')).toBeTruthy();
    expect(screen.getByTestId('day-observances-2026-10-27').children).toHaveLength(1);
  });

  it('the week grid column header names the day observances for a screen reader', async () => {
    serve([obs('chanukah', '2026-12-05', '2026-12-12')]);
    const days = weekOf(day('2026-12-06'));
    await renderScreen(<WeekGrid days={days} appts={[]} onAppt={jest.fn()} onDay={jest.fn()} />);
    await screen.findAllByTestId(/^week-obs-chanukah/);
    expect(screen.getByTestId('week-col-2026-12-06').props.accessibilityLabel).toMatch(/בדצמבר, חנוכה$/);
    expect(screen.getByTestId('week-col-2026-12-08').props.accessibilityLabel).toContain('חנוכה');
  });

  it('a bar is one accessible element, and a one-day bar may wrap to two lines', async () => {
    serve([obs('yom_kippur_eve', '2026-09-20'), obs('sukkot_chol_hamoed', '2026-09-27', '2026-10-02')]);
    const days = weekOf(day('2026-09-20'));
    await renderScreen(<WeekGrid days={days} appts={[]} onAppt={jest.fn()} onDay={jest.fn()} />);
    const bar = await screen.findByTestId('week-obs-yom_kippur_eve-2026-09-20');
    expect(bar.props.accessible).toBe(true);
    expect(screen.getByText('ערב יום כיפור').props.numberOfLines).toBe(2);
  });

  it('a multi-day bar stays on one line', async () => {
    serve([obs('chanukah', '2026-12-05', '2026-12-12')]);
    const days = weekOf(day('2026-12-06'));
    await renderScreen(<WeekGrid days={days} appts={[]} onAppt={jest.fn()} onDay={jest.fn()} />);
    await screen.findAllByTestId(/^week-obs-chanukah/);
    expect(screen.getByText('חנוכה').props.numberOfLines).toBe(1);
  });

  it('the week strip marks an observance with the same hollow muted ring as the month grid, not a solid dot', async () => {
    serve([obs('chanukah', '2026-12-06', '2026-12-06')]);
    const days = weekOf(day('2026-12-06'));
    await renderScreen(<WeekStrip days={days} selected={days[3]!} onSelect={jest.fn()} />);
    await screen.findByTestId('week-obs-2026-12-06');
    const ring = style('week-obs-2026-12-06');
    expect(ring.borderWidth).toBeGreaterThan(0);
    expect(ring.borderColor).toBe(tokens.light.muted);
    expect(ring.backgroundColor).toBeUndefined();
  });
});
