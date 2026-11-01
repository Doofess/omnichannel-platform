import { ApiNetworkError, ApiProblem } from '@omni/api-client';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { PILOT_TIME_ZONE } from '@omni/booking-domain';
import { errorMessage } from '@omni/strings';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Temporal } from 'temporal-polyfill';
import { SelfBooking } from '../../src/appointments/SelfBooking';
import { addDays, rangeOf, todayLocal } from '../../src/appointments/time';
import { expectSuccess, he, queryClient, renderScreen, whenLine } from '../screens/helpers';
import { mockApi, PILOT_BRANCH, resetMocks } from '../screens/mocks';
import { appt, memberRecord, memberWithId } from './fixtures';

const mockBack = jest.fn();
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useRouter: () => ({ push: jest.fn(), back: mockBack, replace: jest.fn() }),
}));
jest.mock('../../src/session/supabase', () => ({ supabase: require('../screens/mocks').mockSupabase }));
jest.mock('../../src/session/api', () => ({
  useApi: () => require('../screens/mocks').mockApi,
  newIdempotencyKey: () => require('../screens/mocks').nextKey(),
}));
jest.mock('../../src/env', () => require('../screens/mocks').envMock);

const TRAINER = '33333333-3333-4333-8333-333333333333';
const TYPE_1 = '44444444-4444-4444-8444-444444444444';
const TYPE_2 = '55555555-5555-4555-8555-555555555555';

const type = (id: string, name: string, over: Record<string, unknown> = {}) => ({
  id,
  branch_id: PILOT_BRANCH,
  kind: 'trainer_session',
  name_he: name,
  name_en: null,
  color: '#3B82F6',
  default_duration_minutes: 60,
  enabled: true,
  version: 1,
  ...over,
});

const day = addDays(todayLocal(), 2);
const at = (h: number, d = day) =>
  d.toZonedDateTime({ timeZone: PILOT_TIME_ZONE, plainTime: Temporal.PlainTime.from({ hour: h }) }).toInstant().toString();
const windowOf = (from: number, to: number, d = day) => ({
  period_id: 'p1',
  state: 'published_locked',
  period_version: 1,
  starts_at: at(from, d),
  ends_at: at(to, d),
});
const avail = (windows: unknown[], over: Record<string, unknown> = {}) => ({
  provider_staff_id: TRAINER,
  appointment_type_id: TYPE_1,
  duration_minutes: 60,
  timezone: PILOT_TIME_ZONE,
  from: '',
  to: '',
  free_windows: windows,
  eligibility: { bookable: true, reason_codes: [] },
  ...over,
});

beforeEach(async () => {
  resetMocks();
  mockBack.mockReset();
  await AsyncStorage.clear();
  await AsyncStorage.setItem('acting-role', 'member');
  mockApi.providers.mockResolvedValue([
    { id: TRAINER, display_name: 'Noa', provider_profiles: [{ id: 'pp', branch_id: PILOT_BRANCH, kind: 'trainer', enabled: true }] },
  ]);
  mockApi.appointmentTypes.mockResolvedValue([type(TYPE_1, 'אימון אישי')]);
  mockApi.member.mockResolvedValue(memberRecord());
  mockApi.availability.mockResolvedValue(avail([windowOf(10, 12)]));
});

const pickTime = async () => {
  await fireEvent.press(await screen.findByTestId(`time-${at(10)}`));
};

it("self-booking asks for the member's trainer and type", async () => {
  await renderScreen(<SelfBooking />, memberWithId);
  await screen.findByTestId('week-strip');
  expect(mockApi.providers).toHaveBeenCalledWith(PILOT_BRANCH, 'member', undefined);
  expect(mockApi.appointmentTypes).toHaveBeenCalledWith(PILOT_BRANCH, 'member');
  expect(screen.queryByTestId('type-step')).toBeNull();
  expect(mockApi.availability).toHaveBeenCalledWith(
    PILOT_BRANCH,
    'member',
    expect.objectContaining({ provider_staff_id: TRAINER, appointment_type_id: TYPE_1 }),
  );
});

it('availability is requested once for today to 13 days ahead without member_id', async () => {
  await renderScreen(<SelfBooking />, memberWithId);
  await screen.findByTestId('week-strip');
  await waitFor(() => expect(mockApi.availability).toHaveBeenCalledTimes(1));
  const today = todayLocal();
  const { from, to } = rangeOf(today, addDays(today, 13));
  const q = mockApi.availability.mock.calls[0]![2];
  expect(q).toEqual({ provider_staff_id: TRAINER, appointment_type_id: TYPE_1, from, to });
  expect('member_id' in q).toBe(false);
});

it('days without starts are not pressable', async () => {
  await renderScreen(<SelfBooking />, memberWithId);
  await screen.findByTestId(`time-${at(10)}`);
  const withTimes = screen.getByTestId(`week-day-${day.toString()}`);
  expect(withTimes.props.accessibilityState?.disabled).not.toBe(true);
  const empty = addDays(day, 1);
  const cell = screen.queryByTestId(`week-day-${empty.toString()}`);
  if (cell) {
    expect(cell.props.accessibilityLabel).toContain(he('appointments.noTimes'));
    expect(cell.props.accessibilityState?.disabled).toBe(true);
  }
});

it('confirm books with provider, type and starts_at and no duration', async () => {
  mockApi.book.mockResolvedValue({ id: 'new' });
  await renderScreen(<SelfBooking />, memberWithId);
  await pickTime();
  await fireEvent.press(screen.getByTestId('book-open'));
  expect(await screen.findByText(/Noa/)).toBeTruthy();
  const invalidate = jest.spyOn(queryClient(), 'invalidateQueries');
  await fireEvent.press(screen.getByTestId('book-confirm'));
  await waitFor(() => expect(mockBack).toHaveBeenCalled());
  expect(mockApi.book).toHaveBeenCalledTimes(1);
  const [branch, body, role, m] = mockApi.book.mock.calls[0]!;
  expect(branch).toBe(PILOT_BRANCH);
  expect(role).toBe('member');
  expect(body).toEqual({ provider_staff_id: TRAINER, appointment_type_id: TYPE_1, starts_at: at(10) });
  expect(m).toEqual({ idempotencyKey: expect.any(String) });
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['appointments'] });
});

it('a double press and a network retry send one booking key', async () => {
  mockApi.book.mockRejectedValueOnce(new ApiNetworkError('offline')).mockResolvedValue({ id: 'new' });
  await renderScreen(<SelfBooking />, memberWithId);
  await pickTime();
  await fireEvent.press(screen.getByTestId('book-open'));
  await fireEvent.press(screen.getByTestId('book-confirm'));
  await screen.findByTestId('book-error');
  await fireEvent.press(screen.getByTestId('book-confirm'));
  await waitFor(() => expect(mockBack).toHaveBeenCalled());
  expect(mockApi.book).toHaveBeenCalledTimes(2);
  expect(mockApi.book.mock.calls[1]![3]).toEqual(mockApi.book.mock.calls[0]![3]);
});

it('eligibility NO_CREDIT shows the message and no chips', async () => {
  mockApi.availability.mockResolvedValue(avail([], { eligibility: { bookable: false, reason_codes: ['NO_CREDIT'] } }));
  await renderScreen(<SelfBooking />, memberWithId);
  await screen.findByText(errorMessage('NO_CREDIT', { lang: 'he', form: 'slash' }));
  expect(screen.queryAllByTestId(/^time-/)).toHaveLength(0);
});

it('SLOT_UNAVAILABLE refetches availability, keeps the day and clears the time', async () => {
  mockApi.book.mockRejectedValue(new ApiProblem({ status: 409, code: 'SLOT_UNAVAILABLE', message: 'x' }));
  await renderScreen(<SelfBooking />, memberWithId);
  await pickTime();
  await fireEvent.press(screen.getByTestId('book-open'));
  await fireEvent.press(screen.getByTestId('book-confirm'));
  await screen.findByText(errorMessage('SLOT_UNAVAILABLE', { lang: 'he', form: 'slash' }));
  await waitFor(() => expect(mockApi.availability).toHaveBeenCalledTimes(2));
  expect(screen.queryByTestId('book-open')).toBeNull();
  expect(screen.getByTestId(`time-${at(10)}`).props.accessibilityState?.selected).toBeFalsy();
  expect(screen.getByTestId(`week-day-${day.toString()}`).props.accessibilityState?.selected).toBe(true);
});

it('MEMBER_SELF_BOOKING_OVERLAP shows the plain error, with no overlap sheet', async () => {
  mockApi.book.mockRejectedValue(new ApiProblem({ status: 409, code: 'MEMBER_SELF_BOOKING_OVERLAP', message: 'x' }));
  await renderScreen(<SelfBooking />, memberWithId);
  await pickTime();
  await fireEvent.press(screen.getByTestId('book-open'));
  await fireEvent.press(screen.getByTestId('book-confirm'));
  await screen.findByText(errorMessage('MEMBER_SELF_BOOKING_OVERLAP', { lang: 'he', form: 'slash' }));
  expect(screen.queryByTestId('overlap-sheet')).toBeNull();
  expect(mockBack).not.toHaveBeenCalled();
});

it('two trainer-session types show a type step first', async () => {
  mockApi.appointmentTypes.mockResolvedValue([
    type(TYPE_1, 'אימון אישי'),
    type(TYPE_2, 'אימון כוח'),
    type('66666666-6666-4666-8666-666666666666', 'ייעוץ', { kind: 'consultant_meeting' }),
  ]);
  await renderScreen(<SelfBooking />, memberWithId);
  await screen.findByTestId('type-step');
  expect(screen.queryByTestId('week-strip')).toBeNull();
  expect(mockApi.availability).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId(`type-${TYPE_2}`));
  await screen.findByTestId('week-strip');
  expect(mockApi.availability).toHaveBeenCalledWith(
    PILOT_BRANCH,
    'member',
    expect.objectContaining({ appointment_type_id: TYPE_2 }),
  );
});

// ---- couples (plan 19, Task 5)
const T_COUPLES = '99999999-9999-4999-8999-999999999999';
const COUPLES_CREDIT = { available: 4, expired_unused: 0, override_consumptions: 0 };
const linkedMember = () =>
  memberRecord({
    couple_id: 'cp1',
    partner: { member_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', display_name: 'Eli' },
    couples_credit: COUPLES_CREDIT,
  });
const withCouples = () =>
  mockApi.appointmentTypes.mockResolvedValue([
    type(TYPE_1, 'אימון אישי'),
    type(T_COUPLES, 'אימון זוגי', { kind: 'couples_session' }),
  ]);

it('a linked member is offered the couples type and sees both counts', async () => {
  withCouples();
  mockApi.member.mockResolvedValue(linkedMember());
  mockApi.book.mockResolvedValue({ id: 'new' });
  await renderScreen(<SelfBooking />, memberWithId);
  await screen.findByTestId('type-step');
  expect(screen.getByText('אימונים שנותרו: 3')).toBeTruthy();
  expect(screen.getByText('אימונים זוגיים שנותרו: 4')).toBeTruthy();
  await fireEvent.press(screen.getByTestId(`type-${T_COUPLES}`));
  await pickTime();
  await fireEvent.press(screen.getByTestId('book-open'));
  await fireEvent.press(screen.getByTestId('book-confirm'));
  await waitFor(() => expect(mockBack).toHaveBeenCalled());
  expect(mockApi.book.mock.calls[0]![1]).toEqual({
    provider_staff_id: TRAINER,
    appointment_type_id: T_COUPLES,
    starts_at: at(10),
  });
});

it('an unlinked member is not offered the couples type', async () => {
  withCouples();
  mockApi.member.mockResolvedValue(memberRecord());
  await renderScreen(<SelfBooking />, memberWithId);
  await screen.findByTestId('week-strip');
  expect(screen.queryByTestId('type-step')).toBeNull();
  expect(screen.queryByTestId(`type-${T_COUPLES}`)).toBeNull();
  expect(screen.queryByText(/זוגיים/)).toBeNull();
  expect(mockApi.availability).toHaveBeenCalledWith(
    PILOT_BRANCH,
    'member',
    expect.objectContaining({ appointment_type_id: TYPE_1 }),
  );
});

it.each(['PARTNER_OVERLAP', 'PARTNER_NO_CREDIT'])('couples self-booking shows %s copy', async (code) => {
  withCouples();
  mockApi.member.mockResolvedValue(linkedMember());
  mockApi.book.mockRejectedValue(new ApiProblem({ status: 409, code, message: 'x' }));
  await renderScreen(<SelfBooking />, memberWithId);
  await fireEvent.press(await screen.findByTestId(`type-${T_COUPLES}`));
  await pickTime();
  await fireEvent.press(screen.getByTestId('book-open'));
  await fireEvent.press(screen.getByTestId('book-confirm'));
  await screen.findByText(errorMessage(code as never, { lang: 'he', form: 'slash' }));
  expect(mockBack).not.toHaveBeenCalled();
});

it('a self-booked session opens the confirmation window with the day, time and trainer', async () => {
  const made = appt('new', at(10), { provider: { staff_id: TRAINER, display_name: 'Noa', kind: 'trainer' } });
  mockApi.book.mockResolvedValue(made);
  await renderScreen(<SelfBooking />, memberWithId);
  await pickTime();
  await fireEvent.press(screen.getByTestId('book-open'));
  await fireEvent.press(await screen.findByTestId('book-confirm'));
  await expectSuccess(he('feedback.booked'), [whenLine(made.starts_at, made.ends_at), he('appointments.with', { name: 'Noa' })]);
});

// ---- first free week (plan 20 task 4)
it('self-booking opens on the first week with a time inside its 14 days and says so', async () => {
  const far = addDays(todayLocal(), 9);
  mockApi.availability.mockResolvedValue(avail([windowOf(10, 12, far)]));
  await renderScreen(<SelfBooking />, memberWithId);
  await screen.findByTestId(`time-${at(10, far)}`);
  expect(screen.getByText(he('booking.jumped'))).toBeTruthy();
  expect(screen.getByTestId('week-header')).toBeTruthy();
  expect(screen.getByTestId(`week-day-${far.toString()}`)).toBeTruthy();
  expect(mockApi.availability).toHaveBeenCalledTimes(1); // no extra probe
});

// Monday 08:00 in Asia/Jerusalem: tomorrow and the day after are in the shown week whatever day the suite runs.
let clock: jest.SpyInstance | null = null;
const pinClock = () => {
  clock = jest.spyOn(Temporal.Now, 'instant').mockReturnValue(Temporal.Instant.from('2026-10-26T06:00:00Z'));
};
afterEach(() => {
  clock?.mockRestore();
  clock = null;
});

it('self-booking shows no jump line when the first week has a time, and no today button', async () => {
  pinClock();
  const wed = addDays(todayLocal(), 2);
  mockApi.availability.mockResolvedValue(avail([windowOf(10, 12, wed)]));
  await renderScreen(<SelfBooking />, memberWithId);
  await screen.findByTestId(`time-${at(10, wed)}`);
  expect(screen.queryByText(he('booking.jumped'))).toBeNull();
  expect(screen.queryByTestId('week-header-today')).toBeNull();
});
