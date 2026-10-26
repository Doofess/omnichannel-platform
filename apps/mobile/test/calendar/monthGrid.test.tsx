import { fireEvent, screen, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { Temporal } from 'temporal-polyfill';
import { todayLocal } from '../../src/appointments/time';
import { MonthGrid } from '../../src/calendar/MonthGrid';
import { he, renderScreen } from '../screens/helpers';
import { resetMocks } from '../screens/mocks';
import { appt } from '../appointments/fixtures';

jest.mock('../../src/session/supabase', () => ({ supabase: require('../screens/mocks').mockSupabase }));
jest.mock('../../src/session/api', () => ({
  useApi: () => require('../screens/mocks').mockApi,
  newIdempotencyKey: () => require('../screens/mocks').nextKey(),
}));
jest.mock('../../src/env', () => require('../screens/mocks').envMock);

beforeEach(() => resetMocks());

const cells = () => screen.getAllByTestId(/^month-day-/).map((n) => n.props.testID as string);

it('November 2026 starts on Sunday 1 November and fills five whole weeks', async () => {
  await renderScreen(<MonthGrid year={2026} month={11} appts={[]} onDay={jest.fn()} />);
  const ids = cells();
  expect(ids[0]).toBe('month-day-2026-11-01');
  expect(ids).toHaveLength(35);
  expect(ids.at(-1)).toBe('month-day-2026-12-05');
});

it('four appointments on one day show three dots and +1', async () => {
  const day = (h: number) => appt(`a${h}`, `2026-11-03T${String(h).padStart(2, '0')}:00:00Z`);
  await renderScreen(<MonthGrid year={2026} month={11} appts={[day(6), day(7), day(8), day(9)]} onDay={jest.fn()} />);
  expect(screen.getAllByTestId('month-dot-2026-11-03')).toHaveLength(3);
  expect(within(screen.getByTestId('month-day-2026-11-03')).getByText('+1')).toBeTruthy();
  expect(screen.queryAllByTestId('month-dot-2026-11-04')).toHaveLength(0);
});

it('a neighbouring-month cell is greyed, disabled, has no marks and does nothing', async () => {
  const onDay = jest.fn();
  await renderScreen(<MonthGrid year={2026} month={11} appts={[appt('x', '2026-12-02T08:00:00Z')]} onDay={onDay} />);
  const dec = screen.getByTestId('month-day-2026-12-02');
  expect(dec.props.accessibilityState.disabled).toBe(true);
  expect(screen.queryAllByTestId('month-dot-2026-12-02')).toHaveLength(0);
  await fireEvent.press(dec);
  expect(onDay).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId('month-day-2026-11-03'));
  expect(onDay).toHaveBeenCalledWith(Temporal.PlainDate.from('2026-11-03'));
});

it('Review Focus 1: March 2027, with the clock change on 26 March, has 31 in-month cells and none shifted', async () => {
  await renderScreen(<MonthGrid year={2027} month={3} appts={[appt('z', '2027-03-26T08:00:00Z')]} onDay={jest.fn()} />);
  const inMonth = cells().filter((id) => id.startsWith('month-day-2027-03-'));
  expect(inMonth).toHaveLength(31);
  expect(new Set(inMonth).size).toBe(31);
  expect(inMonth[25]).toBe('month-day-2027-03-26');
  expect(screen.getAllByTestId('month-dot-2027-03-26')).toHaveLength(1);
});

it('a cell says its date in words and how many appointments it holds', async () => {
  const list = [appt('a', '2026-11-03T08:00:00Z'), appt('b', '2026-11-04T08:00:00Z'), appt('c', '2026-11-04T10:00:00Z')];
  await renderScreen(<MonthGrid year={2026} month={11} appts={list} onDay={jest.fn()} />);
  expect(screen.getByTestId('month-day-2026-11-03').props.accessibilityLabel).toContain(he('calendar.countOne'));
  expect(screen.getByTestId('month-day-2026-11-04').props.accessibilityLabel).toContain(he('calendar.count', { n: 2 }));
  expect(screen.getByTestId('month-day-2026-11-05').props.accessibilityLabel).toContain(he('calendar.empty.day'));
  expect(screen.getByTestId('month-day-2026-11-03').props.accessibilityLabel).toContain(he('calendar.month.11'));
});

it('today is outlined and the others are not', async () => {
  const now = todayLocal();
  await renderScreen(<MonthGrid year={now.year} month={now.month} appts={[]} onDay={jest.fn()} />);
  const width = (d: Temporal.PlainDate) =>
    StyleSheet.flatten(screen.getByTestId(`month-day-${d.toString()}`).props.style).borderWidth;
  const other = now.day > 1 ? now.subtract({ days: 1 }) : now.add({ days: 1 });
  expect(width(now)).toBeGreaterThan(width(other)!);
});

it('weekday names head the columns, Sunday first', async () => {
  await renderScreen(<MonthGrid year={2026} month={11} appts={[]} onDay={jest.fn()} />);
  expect(screen.getAllByTestId(/^month-head-/).map((n) => n.props.testID)).toEqual(
    [0, 1, 2, 3, 4, 5, 6].map((i) => `month-head-${i}`),
  );
});
