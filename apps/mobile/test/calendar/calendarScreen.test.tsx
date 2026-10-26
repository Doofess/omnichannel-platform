import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Temporal } from 'temporal-polyfill';
import { addDays, rangeOf, todayLocal, weekOf } from '../../src/appointments/time';
import { CalendarScreen } from '../../src/calendar/CalendarScreen';
import { he, renderScreen } from '../screens/helpers';
import { mockApi, PILOT_BRANCH, resetMocks } from '../screens/mocks';
import { staffCard } from '../cards/fixtures';
import { appt, apptPage, memberRecord, memberTrainerWithId, memberWithId } from '../appointments/fixtures';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useRouter: () => ({ push: mockPush, back: jest.fn(), replace: jest.fn() }),
}));
jest.mock('../../src/session/supabase', () => ({ supabase: require('../screens/mocks').mockSupabase }));
jest.mock('../../src/session/api', () => ({
  useApi: () => require('../screens/mocks').mockApi,
  newIdempotencyKey: () => require('../screens/mocks').nextKey(),
}));
jest.mock('../../src/env', () => require('../screens/mocks').envMock);

const OWN = '33333333-3333-4333-8333-333333333333';
const asTrainer = {
  ...memberTrainerWithId,
  branches: [{ ...memberTrainerWithId.branches[0]!, staff_roles: ['trainer'] }],
};
const today = todayLocal();
const zoned = (s: string) => Temporal.ZonedDateTime.from(`${s}[Asia/Jerusalem]`).toInstant().toString();

beforeEach(async () => {
  resetMocks();
  mockPush.mockReset();
  await AsyncStorage.clear();
  mockApi.publicBranch.mockResolvedValue({ whatsapp_url: null });
  mockApi.member.mockResolvedValue(memberRecord());
  mockApi.appointments.mockResolvedValue(apptPage([]));
  mockApi.calendar.mockResolvedValue([]);
  mockApi.appointmentsInRange.mockResolvedValue([]);
  mockApi.myCard.mockResolvedValue(staffCard({ staff_id: OWN }));
  mockApi.appointmentTypes.mockResolvedValue([]);
  mockApi.availability.mockResolvedValue({ free_windows: [] });
  mockApi.providers.mockResolvedValue([]);
});

const asRole = async (role: string) => AsyncStorage.setItem('acting-role', role);
const selected = (view: string) =>
  screen.getByTestId(`calendar-view-${view}`).props.accessibilityState.selected as boolean;

it('a member opens on the list and a trainer on the day, on their first run', async () => {
  await asRole('member');
  const first = await renderScreen(<CalendarScreen />, memberWithId);
  await screen.findByTestId('appt-view');
  expect(selected('list')).toBe(true);
  await first.unmount();
  await asRole('trainer');
  await renderScreen(<CalendarScreen />, asTrainer);
  await screen.findByTestId('day-timeline');
  expect(selected('day')).toBe(true);
});

it('choosing the week is remembered: a remount opens on the week', async () => {
  await asRole('trainer');
  const first = await renderScreen(<CalendarScreen />, asTrainer);
  await fireEvent.press(await screen.findByTestId('calendar-view-week'));
  await screen.findByTestId('week-grid');
  expect(await AsyncStorage.getItem('calendarView.trainer')).toBe('week');
  await first.unmount();
  await renderScreen(<CalendarScreen />, asTrainer);
  await screen.findByTestId('week-grid');
  expect(selected('week')).toBe(true);
});

it("a member's week reads their own confirmed appointments and names the provider", async () => {
  await asRole('member');
  await AsyncStorage.setItem('calendarView.member', 'week');
  const sunday = weekOf(today)[0]!;
  mockApi.appointmentsInRange.mockResolvedValue([appt('m1', zoned(`${sunday.toString()}T10:00:00`))]);
  await renderScreen(<CalendarScreen />, memberWithId);
  await screen.findByTestId('week-appt-m1');
  expect(mockApi.appointmentsInRange).toHaveBeenCalledWith(PILOT_BRANCH, 'member', rangeOf(sunday, addDays(sunday, 6)));
  expect(mockApi.calendar).not.toHaveBeenCalled();
  expect(screen.getByTestId('week-appt-m1').props.accessibilityLabel).toContain('Noa');
  // The top block stays above the switch in every view.
  expect(await screen.findByTestId('book-self')).toBeTruthy();
});

it("a trainer's month reads the calendar for the provider; March 2027 stays inside 31 days across the clock change (Review Focus 1)", async () => {
  await asRole('trainer');
  await AsyncStorage.setItem('calendarView.trainer', 'month');
  await renderScreen(<CalendarScreen day="2027-03-10" />, asTrainer);
  await waitFor(() =>
    expect(mockApi.calendar).toHaveBeenCalledWith(PILOT_BRANCH, 'trainer', {
      from: zoned('2027-03-01T00:00:00'),
      to: zoned('2027-04-01T00:00:00'),
      provider_staff_id: OWN,
    }),
  );
  expect(zoned('2027-03-01T00:00:00')).toBe('2027-02-28T22:00:00Z');
  expect(zoned('2027-04-01T00:00:00')).toBe('2027-03-31T21:00:00Z');
  await screen.findByTestId('month-day-2027-03-31');
  expect(screen.getByTestId('view-header-title')).toHaveTextContent(/2027/);
  expect(mockApi.appointmentsInRange).not.toHaveBeenCalled();
});

it('tapping a month day opens the day view on that date, and the remembered choice stays the month', async () => {
  await asRole('trainer');
  await AsyncStorage.setItem('calendarView.trainer', 'month');
  await renderScreen(<CalendarScreen day="2026-11-10" />, asTrainer);
  await fireEvent.press(await screen.findByTestId('month-day-2026-11-12'));
  const strip = await screen.findByTestId('week-day-2026-11-12');
  expect(strip.props.accessibilityState.selected).toBe(true);
  expect(selected('day')).toBe(true);
  expect(await AsyncStorage.getItem('calendarView.trainer')).toBe('month');
});

it('the selected date carries over between views', async () => {
  await asRole('trainer');
  await renderScreen(<CalendarScreen day="2026-11-18" />, asTrainer);
  await fireEvent.press(await screen.findByTestId('calendar-view-month'));
  await waitFor(() =>
    expect(mockApi.calendar).toHaveBeenCalledWith(PILOT_BRANCH, 'trainer', {
      from: zoned('2026-11-01T00:00:00'),
      to: zoned('2026-12-01T00:00:00'),
      provider_staff_id: OWN,
    }),
  );
  await fireEvent.press(screen.getByTestId('calendar-view-week'));
  await waitFor(() => expect(screen.getByTestId('week-col-2026-11-18')).toBeTruthy());
});

it('היום returns to the current period from the week and from the month', async () => {
  await asRole('trainer');
  await AsyncStorage.setItem('calendarView.trainer', 'week');
  await renderScreen(<CalendarScreen />, asTrainer);
  await screen.findByTestId('week-grid');
  expect(screen.queryByTestId('view-header-today')).toBeNull();
  const title = screen.getByTestId('view-header-title').props.children;
  await fireEvent.press(screen.getByTestId('view-header-next'));
  await waitFor(() => expect(screen.getByTestId('view-header-title').props.children).not.toBe(title));
  await fireEvent.press(await screen.findByTestId('view-header-today'));
  await waitFor(() => expect(screen.getByTestId('view-header-title').props.children).toBe(title));
  expect(screen.queryByTestId('view-header-today')).toBeNull();

  await fireEvent.press(screen.getByTestId('calendar-view-month'));
  await screen.findByTestId('month-grid');
  const monthTitle = screen.getByTestId('view-header-title').props.children;
  await fireEvent.press(screen.getByTestId('view-header-prev'));
  await waitFor(() => expect(screen.getByTestId('view-header-title').props.children).not.toBe(monthTitle));
  await fireEvent.press(await screen.findByTestId('view-header-today'));
  await waitFor(() => expect(screen.getByTestId('view-header-title').props.children).toBe(monthTitle));
});

it('an empty week, an empty month and an empty day say so', async () => {
  await asRole('trainer');
  await AsyncStorage.setItem('calendarView.trainer', 'week');
  await renderScreen(<CalendarScreen />, asTrainer);
  expect(await screen.findByText(he('calendar.empty.week'))).toBeTruthy();
  await fireEvent.press(screen.getByTestId('calendar-view-month'));
  expect(await screen.findByText(he('calendar.empty.month'))).toBeTruthy();
  await fireEvent.press(screen.getByTestId('calendar-view-day'));
  expect(await screen.findByText(he('calendar.empty.day'))).toBeTruthy();
});

it('a busy week and month say how many appointments they hold', async () => {
  await asRole('trainer');
  await AsyncStorage.setItem('calendarView.trainer', 'week');
  mockApi.calendar.mockResolvedValue([
    appt('a', zoned(`${today.toString()}T09:00:00`)),
    appt('b', zoned(`${today.toString()}T11:00:00`)),
  ]);
  await renderScreen(<CalendarScreen />, asTrainer);
  expect(await screen.findByText(he('calendar.count', { n: 2 }))).toBeTruthy();
  expect(screen.queryByText(he('calendar.empty.week'))).toBeNull();
  await fireEvent.press(screen.getByTestId('calendar-view-month'));
  expect(await screen.findAllByTestId('month-dot-' + today.toString())).toHaveLength(2);
});

it('the provider choice and the members button stay above every view', async () => {
  await asRole('manager');
  const me = { ...memberTrainerWithId, branches: [{ ...memberTrainerWithId.branches[0]!, staff_roles: ['manager'] }] };
  mockApi.myCard.mockResolvedValue(null);
  const prov = (id: string, name: string) => ({
    id,
    display_name: name,
    provider_profiles: [{ id: `pp-${id}`, branch_id: PILOT_BRANCH, kind: 'trainer', enabled: true }],
  });
  mockApi.providers.mockResolvedValue([prov('p1', 'Avi'), prov('p2', 'Dov')]);
  await renderScreen(<CalendarScreen />, me);
  for (const v of ['day', 'week', 'month', 'list']) {
    await fireEvent.press(await screen.findByTestId(`calendar-view-${v}`));
    expect(await screen.findByTestId('provider-p2')).toBeTruthy();
    expect(screen.getByTestId('members-open')).toBeTruthy();
  }
  await fireEvent.press(screen.getByTestId('provider-p2'));
  await waitFor(() =>
    expect(mockApi.appointments).toHaveBeenCalledWith(PILOT_BRANCH, 'manager', {
      view: 'upcoming',
      limit: 50,
      provider_staff_id: 'p2',
    }),
  );
});

it("a member's day view shows their own appointments with no free time and no booking from it", async () => {
  await asRole('member');
  await AsyncStorage.setItem('calendarView.member', 'day');
  mockApi.appointmentsInRange.mockResolvedValue([appt('m1', zoned(`${today.toString()}T09:00:00`))]);
  await renderScreen(<CalendarScreen />, memberWithId);
  await screen.findByTestId('appt-block-m1');
  expect(screen.getByTestId('appt-block-m1')).toHaveTextContent(/Noa/);
  expect(mockApi.availability).not.toHaveBeenCalled();
  expect(mockApi.calendar).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId('appt-block-m1'));
  expect(mockPush).toHaveBeenCalledWith('/(tabs)/appointments/m1');
});

it("a stored view from a later version falls back to the role's default", async () => {
  await asRole('trainer');
  await AsyncStorage.setItem('calendarView.trainer', 'year');
  await renderScreen(<CalendarScreen />, asTrainer);
  await screen.findByTestId('day-timeline');
  expect(selected('day')).toBe(true);
});
