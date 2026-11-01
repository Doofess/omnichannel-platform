import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react-native';
import { useCalendarView } from '../../src/calendar/viewPref';
import { ViewSwitch } from '../../src/calendar/ViewSwitch';
import { LocaleProvider } from '../../src/i18n/LocaleProvider';
import { ThemeProvider } from '../../src/theme/ThemeProvider';
import { he } from '../screens/helpers';
import { resetMocks } from '../screens/mocks';

jest.mock('../../src/session/supabase', () => ({ supabase: require('../screens/mocks').mockSupabase }));
jest.mock('../../src/session/api', () => ({
  useApi: () => require('../screens/mocks').mockApi,
  newIdempotencyKey: () => require('../screens/mocks').nextKey(),
}));
jest.mock('../../src/env', () => require('../screens/mocks').envMock);

beforeEach(async () => {
  resetMocks();
  await AsyncStorage.clear();
});

it('defaults to the list for a member and the day for any staff role', async () => {
  const m = await renderHook(() => useCalendarView('member'));
  await waitFor(() => expect(m.result.current[2]).toBe(true));
  expect(m.result.current[0]).toBe('list');
  const s = await renderHook(() => useCalendarView('manager'));
  await waitFor(() => expect(s.result.current[2]).toBe(true));
  expect(s.result.current[0]).toBe('day');
});

it('restores a stored choice and stores a new one under calendarView.<role>', async () => {
  await AsyncStorage.setItem('calendarView.trainer', 'week');
  const { result } = await renderHook(() => useCalendarView('trainer'));
  await waitFor(() => expect(result.current[2]).toBe(true));
  expect(result.current[0]).toBe('week');
  await act(async () => result.current[1]('month'));
  expect(result.current[0]).toBe('month');
  expect(await AsyncStorage.getItem('calendarView.trainer')).toBe('month');
});

it('an unknown stored value falls back to the role default', async () => {
  await AsyncStorage.setItem('calendarView.member', 'agenda');
  const { result } = await renderHook(() => useCalendarView('member'));
  await waitFor(() => expect(result.current[2]).toBe(true));
  expect(result.current[0]).toBe('list');
});

it('a rejected read or write never blocks the screen', async () => {
  // Once-only rejections leave the shared storage mock working for the tests after this one.
  jest.mocked(AsyncStorage.getItem).mockRejectedValueOnce(new Error('disk'));
  jest.mocked(AsyncStorage.setItem).mockRejectedValueOnce(new Error('disk'));
  const { result } = await renderHook(() => useCalendarView('receptionist'));
  await waitFor(() => expect(result.current[2]).toBe(true));
  expect(result.current[0]).toBe('day');
  await act(async () => result.current[1]('week'));
  expect(result.current[0]).toBe('week');
});

it('ViewSwitch offers day, week, month, list and reports the choice', async () => {
  const onChange = jest.fn();
  await render(
    <ThemeProvider>
      <LocaleProvider me={{ language: 'he', form_of_address: 'prefer_not_to_say' } as never}>
        <ViewSwitch value="day" onChange={onChange} />
      </LocaleProvider>
    </ThemeProvider>,
  );
  expect(screen.getByTestId('calendar-view')).toBeTruthy();
  for (const k of ['day', 'week', 'month', 'list'] as const) expect(screen.getByText(he(`calendar.view.${k}`))).toBeTruthy();
  await fireEvent.press(screen.getByText(he('calendar.view.month')));
  expect(onChange).toHaveBeenCalledWith('month');
});
