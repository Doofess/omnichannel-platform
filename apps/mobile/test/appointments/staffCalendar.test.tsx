import AsyncStorage from '@react-native-async-storage/async-storage';
import { PILOT_TIME_ZONE } from '@omni/booking-domain';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Pressable, Text } from 'react-native';
import { Temporal } from 'temporal-polyfill';
import { CalendarScreen } from '../../src/calendar/CalendarScreen';
import { addDays, rangeOf, todayLocal, weekOf } from '../../src/appointments/time';
import { useActingRole } from '../../src/session/SessionProvider';
import { he, renderScreen } from '../screens/helpers';
import { mockApi, PILOT_BRANCH, resetMocks } from '../screens/mocks';
import { staffCard } from '../cards/fixtures';
import { appt, memberTrainerWithId } from './fixtures';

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
const TRAINER_TYPE = '44444444-4444-4444-8444-444444444444';
const CONSULT_TYPE = '55555555-5555-4555-8555-555555555555';

const typeRow = (id: string, kind: string, name: string) => ({
  id,
  branch_id: PILOT_BRANCH,
  kind,
  name_he: name,
  name_en: null,
  color: '#3B82F6',
  default_duration_minutes: 60,
  enabled: true,
  version: 1,
});
const prov = (id: string, name: string, kind: 'trainer' | 'consultant') => ({
  id,
  display_name: name,
  provider_profiles: [{ id: `pp-${id}`, branch_id: PILOT_BRANCH, kind, enabled: true }],
});

const meWith = (...roles: string[]) => ({
  ...memberTrainerWithId,
  branches: [{ ...memberTrainerWithId.branches[0]!, staff_roles: roles }],
});

const today = todayLocal();
const at = (h: number, m = 0, d = today) =>
  d
    .toZonedDateTime({ timeZone: PILOT_TIME_ZONE, plainTime: Temporal.PlainTime.from({ hour: h, minute: m }) })
    .toInstant()
    .toString();
const avail = (windows: unknown[]) => ({
  provider_staff_id: OWN,
  appointment_type_id: TRAINER_TYPE,
  duration_minutes: 60,
  timezone: PILOT_TIME_ZONE,
  from: '',
  to: '',
  free_windows: windows,
  eligibility: { bookable: true, reason_codes: [] },
});
const window = (from: [number, number], to: [number, number], d: Temporal.PlainDate, state = 'published_locked') => ({
  period_id: 'p1',
  state,
  period_version: 1,
  starts_at: at(from[0], from[1], d),
  ends_at: at(to[0], to[1], d),
});

function Switch({ to }: { to: 'receptionist' }) {
  const { setRole } = useActingRole();
  return (
    <Pressable testID="switch" onPress={() => void setRole(to)}>
      <Text>x</Text>
    </Pressable>
  );
}

const calendarCallsFor = (role: string) => mockApi.calendar.mock.calls.filter((c) => c[1] === role);

beforeEach(async () => {
  resetMocks();
  mockPush.mockReset();
  await AsyncStorage.clear();
  await AsyncStorage.setItem('acting-role', 'trainer');
  mockApi.calendar.mockResolvedValue([]);
  mockApi.myCard.mockResolvedValue(staffCard({ staff_id: OWN }));
  mockApi.appointmentTypes.mockResolvedValue([
    typeRow(TRAINER_TYPE, 'trainer_session', 'אימון אישי'),
    typeRow(CONSULT_TYPE, 'consultant_meeting', 'ייעוץ'),
  ]);
  mockApi.availability.mockResolvedValue(avail([]));
  mockApi.providers.mockResolvedValue([]);
});

/** Opens tomorrow, going to the next week first when tomorrow falls in it. */
const openTomorrow = async () => {
  const tomorrow = addDays(today, 1);
  if (!weekOf(tomorrow)[0]!.equals(weekOf(today)[0]!)) await fireEvent.press(await screen.findByTestId('week-header-next'));
  await fireEvent.press(await screen.findByTestId(`week-day-${tomorrow.toString()}`));
  return tomorrow;
};

it('opens on the day it is given, such as the day just booked', async () => {
  const later = addDays(today, 9);
  await renderScreen(<CalendarScreen day={later.toString()} />, meWith('trainer'));
  const sunday = weekOf(later)[0]!;
  await waitFor(() =>
    expect(mockApi.calendar).toHaveBeenCalledWith(PILOT_BRANCH, 'trainer', {
      ...rangeOf(sunday, addDays(sunday, 6)),
      provider_staff_id: OWN,
    }),
  );
  expect((await screen.findByTestId(`week-day-${later.toString()}`)).props.accessibilityState.selected).toBe(true);
});

it('trainer sees no picker and their own week', async () => {
  await renderScreen(<CalendarScreen />, meWith('trainer'));
  await waitFor(() => expect(mockApi.calendar).toHaveBeenCalled());
  const sunday = weekOf(today)[0]!;
  expect(mockApi.calendar).toHaveBeenCalledWith(PILOT_BRANCH, 'trainer', {
    ...rangeOf(sunday, addDays(sunday, 6)),
    provider_staff_id: OWN,
  });
  expect(screen.queryByTestId('provider-picker')).toBeNull();
  expect(mockApi.providers).not.toHaveBeenCalled();
});

it('receptionist picker lists consultants only', async () => {
  await AsyncStorage.setItem('acting-role', 'receptionist');
  mockApi.myCard.mockResolvedValue(null);
  mockApi.providers.mockResolvedValue([prov('c1', 'Avi', 'consultant'), prov('c2', 'Dov', 'consultant')]);
  await renderScreen(<CalendarScreen />, meWith('receptionist'));
  await screen.findByTestId('provider-c2');
  expect(mockApi.providers).toHaveBeenCalledWith(PILOT_BRANCH, 'receptionist', { kind: 'consultant' });
  await waitFor(() => expect(calendarCallsFor('receptionist')[0]?.[2].provider_staff_id).toBe('c1'));
});

it('consultant opens on themselves and may pick a trainer', async () => {
  await AsyncStorage.setItem('acting-role', 'consultant');
  mockApi.providers.mockResolvedValue([
    prov(OWN, 'Me', 'consultant'),
    prov('t1', 'Noa', 'trainer'),
    prov('c2', 'Other consultant', 'consultant'),
  ]);
  await renderScreen(<CalendarScreen />, meWith('consultant'));
  await screen.findByTestId('provider-t1');
  await waitFor(() => expect(mockApi.calendar.mock.calls.at(-1)?.[2].provider_staff_id).toBe(OWN));
  expect(screen.getByTestId(`provider-${OWN}`)).toBeTruthy();
  expect(screen.queryByTestId('provider-c2')).toBeNull();
  await fireEvent.press(screen.getByTestId('provider-t1'));
  await waitFor(() => expect(mockApi.calendar.mock.calls.at(-1)?.[2].provider_staff_id).toBe('t1'));
  // The trainer's own default type is asked for, not the consultant's.
  await waitFor(() =>
    expect(mockApi.availability).toHaveBeenLastCalledWith(
      PILOT_BRANCH,
      'consultant',
      expect.objectContaining({ provider_staff_id: 't1', appointment_type_id: TRAINER_TYPE }),
    ),
  );
});

it("manager's stored choice is restored and a stale stored id falls back", async () => {
  await AsyncStorage.setItem('acting-role', 'manager');
  mockApi.myCard.mockResolvedValue(null);
  mockApi.providers.mockResolvedValue([prov('p1', 'Avi', 'trainer'), prov('p2', 'Dov', 'trainer')]);
  await AsyncStorage.setItem('calendar-provider:manager', 'p2');
  const first = await renderScreen(<CalendarScreen />, meWith('manager'));
  await waitFor(() => expect(mockApi.calendar.mock.calls.at(-1)?.[2].provider_staff_id).toBe('p2'));
  first.unmount();

  mockApi.calendar.mockClear();
  await AsyncStorage.setItem('calendar-provider:manager', 'gone');
  await renderScreen(<CalendarScreen />, meWith('manager'));
  await waitFor(() => expect(mockApi.calendar).toHaveBeenCalled());
  expect(mockApi.calendar.mock.calls.every((c) => c[2].provider_staff_id === 'p1')).toBe(true);
});

it("role switch resets the picker to that role's stored choice", async () => {
  await AsyncStorage.setItem('acting-role', 'manager');
  mockApi.myCard.mockResolvedValue(null);
  mockApi.providers.mockImplementation(async (_b: string, _r: string, q?: { kind?: string }) =>
    q?.kind === 'consultant'
      ? [prov('c1', 'Avi', 'consultant'), prov('c2', 'Dov', 'consultant')]
      : [prov('p1', 'Noa', 'trainer'), prov('p2', 'Gil', 'trainer'), prov('c1', 'Avi', 'consultant'), prov('c2', 'Dov', 'consultant')],
  );
  await AsyncStorage.setItem('calendar-provider:manager', 'p2');
  await AsyncStorage.setItem('calendar-provider:receptionist', 'c2');
  await renderScreen(
    <>
      <Switch to="receptionist" />
      <CalendarScreen />
    </>,
    meWith('manager', 'receptionist'),
  );
  await waitFor(() => expect(calendarCallsFor('manager').at(-1)?.[2].provider_staff_id).toBe('p2'));
  await fireEvent.press(screen.getByTestId('switch'));
  await waitFor(() => expect(calendarCallsFor('receptionist').length).toBeGreaterThan(0));
  // The manager's choice never leaks into the receptionist's requests, and nothing is sent as a member.
  expect(calendarCallsFor('receptionist').every((c) => c[2].provider_staff_id === 'c2')).toBe(true);
  expect(calendarCallsFor('member')).toHaveLength(0);
});

it('a consultant on their own calendar sees free time but gets no booking from it; a trainer they pick does', async () => {
  // Consultants book trainer sessions only (D103); consultant meetings are booked by reception and managers.
  await AsyncStorage.setItem('acting-role', 'consultant');
  mockApi.providers.mockResolvedValue([prov(OWN, 'Me', 'consultant'), prov('t1', 'Noa', 'trainer')]);
  const tomorrow = addDays(today, 1);
  mockApi.availability.mockResolvedValue(avail([window([9, 0], [10, 0], tomorrow)]));
  await renderScreen(<CalendarScreen />, meWith('consultant'));
  await screen.findByTestId('provider-t1');
  await openTomorrow();
  await waitFor(() => expect(screen.getByText(he('appointments.free'))).toBeTruthy());
  expect(screen.queryByTestId('add-booking')).toBeNull();
  expect(screen.getByTestId('free-p1:0').props.onClick).toBeUndefined();
  expect(screen.getByTestId('free-p1:0').props.accessibilityRole).not.toBe('button');
  await fireEvent.press(screen.getByTestId('provider-t1'));
  expect(await screen.findByTestId('add-booking')).toBeTruthy();
});

it('blocks show time, member and type; a draft free window says פנוי · טיוטה', async () => {
  const tomorrow = addDays(today, 1);
  mockApi.calendar.mockResolvedValue([appt('a1', at(9), { type: { id: TRAINER_TYPE, name_he: 'אימון אישי', name_en: null, color: '#3B82F6' } })]);
  mockApi.availability.mockResolvedValue(
    avail([window([12, 0], [14, 0], tomorrow, 'draft'), window([15, 0], [16, 0], tomorrow)]),
  );
  await renderScreen(<CalendarScreen />, meWith('trainer'));
  await screen.findByTestId('appt-block-a1');
  const block = screen.getByTestId('appt-block-a1');
  expect(block).toHaveTextContent(/09:00–10:00/);
  expect(block).toHaveTextContent(/Dana/);
  expect(block).toHaveTextContent(/אימון אישי/);
  await openTomorrow();
  await waitFor(() => expect(screen.getByText(he('appointments.freeDraft'))).toBeTruthy());
  expect(screen.getByText(he('appointments.free'))).toBeTruthy();
});

it('tapping an appointment block opens its detail', async () => {
  mockApi.calendar.mockResolvedValue([appt('a1', at(9))]);
  await renderScreen(<CalendarScreen />, meWith('trainer'));
  await fireEvent.press(await screen.findByTestId('appt-block-a1'));
  expect(mockPush).toHaveBeenCalledWith('/(tabs)/appointments/a1');
});

it('tapping a free block opens book with provider, type and the first grid start', async () => {
  const tomorrow = addDays(today, 1);
  mockApi.availability.mockResolvedValue(avail([window([9, 10], [10, 30], tomorrow)]));
  await renderScreen(<CalendarScreen />, meWith('trainer'));
  await openTomorrow();
  await fireEvent.press(await screen.findByTestId('free-p1:0'));
  expect(mockPush).toHaveBeenCalledWith({
    pathname: '/(tabs)/appointments/book',
    params: { providerId: OWN, typeId: TRAINER_TYPE, startsAt: at(9, 30, tomorrow) },
  });
  const q = mockApi.availability.mock.calls[0]![2];
  expect('member_id' in q).toBe(false);
  expect(q.appointment_type_id).toBe(TRAINER_TYPE);
});

it('the plus button opens book with the provider filled', async () => {
  await renderScreen(<CalendarScreen />, meWith('trainer'));
  await fireEvent.press(await screen.findByTestId('add-booking'));
  expect(mockPush).toHaveBeenCalledWith({
    pathname: '/(tabs)/appointments/book',
    params: expect.objectContaining({ providerId: OWN }),
  });
});

it('week arrows load the previous and next week', async () => {
  await renderScreen(<CalendarScreen />, meWith('trainer'));
  await waitFor(() => expect(mockApi.calendar).toHaveBeenCalledTimes(1));
  const sunday = weekOf(today)[0]!;
  await fireEvent.press(screen.getByTestId('week-header-next'));
  await waitFor(() =>
    expect(mockApi.calendar).toHaveBeenLastCalledWith(PILOT_BRANCH, 'trainer', {
      ...rangeOf(addDays(sunday, 7), addDays(sunday, 13)),
      provider_staff_id: OWN,
    }),
  );
  await fireEvent.press(screen.getByTestId('week-header-prev'));
  await fireEvent.press(screen.getByTestId('week-header-prev'));
  await waitFor(() =>
    expect(mockApi.calendar).toHaveBeenLastCalledWith(PILOT_BRANCH, 'trainer', {
      ...rangeOf(addDays(sunday, -7), addDays(sunday, -1)),
      provider_staff_id: OWN,
    }),
  );
});

it('an appointment after 23:00 shows the hidden-after note', async () => {
  mockApi.calendar.mockResolvedValue([appt('late', at(23, 30))]);
  await renderScreen(<CalendarScreen />, meWith('trainer'));
  await screen.findByTestId('hidden-after');
  expect(screen.getByTestId('hidden-after')).toHaveTextContent(he('appointments.hiddenAfter', { n: 1 }));
  expect(screen.queryByTestId('hidden-before')).toBeNull();
});

it('the week header shows the week as words, and a today button only when another week is shown', async () => {
  await renderScreen(<CalendarScreen />, meWith('trainer'));
  await screen.findByTestId('week-header-title');
  expect(screen.getByTestId('week-header-next')).toHaveTextContent(he('appointments.nextWeek'));
  expect(screen.getByTestId('week-header-prev')).toHaveTextContent(he('appointments.prevWeek'));
  expect(screen.queryByTestId('week-header-today')).toBeNull();
  const thisWeek = screen.getByTestId('week-header-title').props.children;
  await fireEvent.press(screen.getByTestId('week-header-next'));
  await waitFor(() => expect(screen.getByTestId('week-header-title').props.children).not.toBe(thisWeek));
  await fireEvent.press(await screen.findByTestId('week-header-today'));
  await waitFor(() => expect(screen.queryByTestId('week-header-today')).toBeNull());
  expect(screen.getByTestId('week-header-title').props.children).toBe(thisWeek);
  expect(screen.getByTestId(`week-day-${today.toString()}`).props.accessibilityState?.selected).toBe(true);
});

it('F6: the plus button carries a word beside it and keeps its accessibility label', async () => {
  await renderScreen(<CalendarScreen />, meWith('trainer'));
  const button = await screen.findByTestId('add-booking');
  expect(button.props.accessibilityLabel).toBe(he('appointments.addBooking'));
  expect(screen.getByText(he('appointments.addBooking'), { includeHiddenElements: true })).toBeTruthy();
});
