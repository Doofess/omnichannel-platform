import { screen } from '@testing-library/react-native';
import { HoursWeek, todayInJerusalem } from '../../src/branch/HoursWeek';
import { he, isolated, renderScreen } from '../screens/helpers';
import { resetMocks } from '../screens/mocks';
import { hoursDays } from './fixtures';
import { inheritedColor } from '../inheritedColor';

jest.mock('expo-localization', () => ({ getLocales: () => [{ languageCode: 'he' }] }));
jest.mock('../../src/session/supabase', () => ({ supabase: require('../screens/mocks').mockSupabase }));
jest.mock('../../src/session/api', () => ({
  useApi: () => require('../screens/mocks').mockApi,
  newIdempotencyKey: () => require('../screens/mocks').nextKey(),
}));
jest.mock('../../src/env', () => require('../screens/mocks').envMock);

beforeEach(resetMocks);

const weekdayNames = [
  he('hours.weekday.0'),
  he('hours.weekday.1'),
  he('hours.weekday.2'),
  he('hours.weekday.3'),
  he('hours.weekday.4'),
  he('hours.weekday.5'),
  he('hours.weekday.6'),
];

it('shows the first seven days from Sunday', async () => {
  await renderScreen(<HoursWeek days={hoursDays()} today="2026-03-24" />, null);
  for (const name of weekdayNames) expect(screen.getAllByText(name)).toHaveLength(1);
  expect(screen.getAllByTestId(/^hours-day-/)).toHaveLength(7);
  expect(screen.getByTestId('hours-day-2026-03-22')).toBeTruthy();
  expect(screen.queryByTestId('hours-day-2026-03-29')).toBeNull();
});

it('marks today with the word', async () => {
  await renderScreen(<HoursWeek days={hoursDays()} today="2026-03-24" />, null);
  expect(screen.getAllByText(he('hours.today'))).toHaveLength(1);
  expect(screen.getByTestId('hours-day-2026-03-24')).toHaveTextContent(new RegExp(he('hours.today')));
});

it('Saturday shows 08:00–13:00, 17:00–22:00 in an Ltr wrapper', async () => {
  await renderScreen(<HoursWeek days={hoursDays()} today="2026-03-24" />, null);
  const text = screen.getByText(isolated('08:00–13:00, 17:00–22:00'));
  expect(text.props.style).toEqual(expect.objectContaining({ writingDirection: 'ltr' }));
  expect(inheritedColor(text)).toBeDefined();
});

it('closed day shows סגור', async () => {
  await renderScreen(<HoursWeek days={hoursDays({ 5: { closed: true, windows: [] } })} today="2026-03-24" />, null);
  expect(he('hours.closed')).toBe('סגור');
  expect(screen.getByTestId('hours-day-2026-03-27')).toHaveTextContent(/סגור/);
});

it('special day shows the special label and icon', async () => {
  await renderScreen(<HoursWeek days={hoursDays({ 1: { special: true } })} today="2026-03-24" />, null);
  expect(screen.getByTestId('hours-day-2026-03-23')).toHaveTextContent(new RegExp(he('hours.special')));
  expect(screen.getByTestId('hours-special-icon-2026-03-23', { includeHiddenElements: true })).toBeTruthy();
  expect(screen.getAllByText(he('hours.special'))).toHaveLength(1);
});

it('todayInJerusalem returns 2026-03-27 for 2026-03-26T22:30:00Z (after the DST change)', () => {
  expect(todayInJerusalem(new Date('2026-03-26T22:30:00Z'))).toBe('2026-03-27');
});
