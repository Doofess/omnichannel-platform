import { ApiProblem } from '@omni/api-client';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { PILOT_TIME_ZONE } from '@omni/booking-domain';
import { errorMessage } from '@omni/strings';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Temporal } from 'temporal-polyfill';
import { AppointmentDetail } from '../../src/appointments/AppointmentDetail';
import { MoveScreen } from '../../src/appointments/MoveForm';
import { addDays, rangeOf, todayLocal, weekOf } from '../../src/appointments/time';
import { expectSuccess, he, renderScreen, whenLine } from '../screens/helpers';
import { mockApi, PILOT_BRANCH, resetMocks } from '../screens/mocks';
import { appt, MEMBER_ID, memberTrainerWithId } from './fixtures';

const mockBack = jest.fn();
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useRouter: () => ({ push: jest.fn(), back: mockBack, dismissTo: jest.fn(), replace: jest.fn() }),
}));
jest.mock('../../src/session/supabase', () => ({ supabase: require('../screens/mocks').mockSupabase }));
jest.mock('../../src/session/api', () => ({
  useApi: () => require('../screens/mocks').mockApi,
  newIdempotencyKey: () => require('../screens/mocks').nextKey(),
}));
jest.mock('../../src/env', () => require('../screens/mocks').envMock);

const day = addDays(todayLocal(), 2);
const at = (h: number, d = day) =>
  d.toZonedDateTime({ timeZone: PILOT_TIME_ZONE, plainTime: Temporal.PlainTime.from({ hour: h }) }).toInstant().toString();
const avail = (windows: unknown[]) => ({
  provider_staff_id: 's1',
  appointment_type_id: 't1',
  duration_minutes: 90,
  timezone: PILOT_TIME_ZONE,
  from: '',
  to: '',
  free_windows: windows,
  eligibility: { bookable: true, reason_codes: [] },
});
const win = (from: number, to: number) => ({
  period_id: 'p1',
  state: 'published_locked',
  period_version: 1,
  starts_at: at(from),
  ends_at: at(to),
});
const current = (over: Record<string, unknown> = {}) =>
  appt('a1', at(14), { allowed_actions: ['move', 'cancel'], duration_minutes: 90, ends_at: at(15), ...over });
const problem = (code: string, extra: Record<string, unknown> = {}) =>
  new ApiProblem({ status: 409, code, message: 'x', ...extra });

beforeEach(async () => {
  resetMocks();
  mockBack.mockReset();
  await AsyncStorage.clear();
  await AsyncStorage.setItem('acting-role', 'trainer');
  mockApi.appointment.mockResolvedValue(current());
  mockApi.availability.mockResolvedValue(avail([win(10, 13)]));
});

const toConfirm = async (reason = 'trainer is ill') => {
  await renderScreen(<MoveScreen id="a1" />, memberTrainerWithId);
  await fireEvent.changeText(await screen.findByTestId('move-reason'), reason);
  await fireEvent.press(await screen.findByTestId(`time-${at(10)}`));
  await fireEvent.press(screen.getByTestId('move-open'));
};

it("move asks the provider's free time for the appointment's duration, without member_id", async () => {
  // A moved session keeps its credit (D138): with member_id the server would hide every time the member
  // could not fund with a new workout, so a member with no credit left would get no times at all.
  const base = mockApi.availability.getMockImplementation();
  mockApi.availability.mockImplementation(async (...args: unknown[]) => {
    const q = args[2] as { member_id?: string };
    if (q.member_id) return { ...(await base!(...args)), free_windows: [], eligibility: { bookable: false, reason_codes: ['NO_CREDIT'] } };
    return base!(...args);
  });
  await renderScreen(<MoveScreen id="a1" />, memberTrainerWithId);
  await waitFor(() => expect(mockApi.availability).toHaveBeenCalled());
  expect(mockApi.availability).toHaveBeenCalledWith(
    PILOT_BRANCH,
    'trainer',
    expect.objectContaining({
      provider_staff_id: 's1',
      appointment_type_id: 't1',
      duration_minutes: 90,
      exclude_appointment_id: 'a1',
    }),
  );
  for (const c of mockApi.availability.mock.calls) expect(c[2]).not.toHaveProperty('member_id');
  // A 90-minute move must end by 13:00, so 12:00 is not offered.
  await screen.findByTestId(`time-${at(11, day)}`);
  expect(screen.queryByTestId(`time-${at(12)}`)).toBeNull();
});

it('move sends starts_at, expected_version, confirmed true and the reason, then goes back', async () => {
  mockApi.moveAppointment.mockResolvedValue(current({ version: 2 }));
  await toConfirm();
  await fireEvent.press(await screen.findByTestId('move-confirm'));
  await waitFor(() =>
    expect(mockApi.moveAppointment).toHaveBeenCalledWith(
      PILOT_BRANCH,
      'a1',
      { starts_at: at(10), expected_version: 1, confirmed: true, reason: 'trainer is ill' },
      'trainer',
      { idempotencyKey: expect.any(String) },
    ),
  );
  await waitFor(() => expect(mockBack).toHaveBeenCalled());
});

it('move needs a reason and a time: the button stays active and a tap explains what is missing', async () => {
  await renderScreen(<MoveScreen id="a1" />, memberTrainerWithId);
  await screen.findByTestId(`time-${at(10)}`);
  expect(screen.getByTestId('move-open')).toBeEnabled();
  expect(screen.queryByText(he('common.reasonRequired'))).toBeNull();
  await fireEvent.press(screen.getByTestId('move-open'));
  expect(screen.getByText(he('appointments.timeRequired'))).toBeTruthy();
  expect(screen.getByText(he('common.reasonRequired'))).toBeTruthy();
  expect(screen.queryByTestId('move-sheet')).toBeNull();
  await fireEvent.press(screen.getByTestId(`time-${at(10)}`));
  expect(screen.queryByText(he('appointments.timeRequired'))).toBeNull();
  await fireEvent.changeText(screen.getByTestId('move-reason'), '   ');
  await fireEvent.press(screen.getByTestId('move-open'));
  expect(screen.getByText(he('common.reasonRequired'))).toBeTruthy();
  expect(screen.queryByTestId('move-sheet')).toBeNull();
  await fireEvent.changeText(screen.getByTestId('move-reason'), 'x');
  expect(screen.queryByText(he('common.reasonRequired'))).toBeNull();
  await fireEvent.press(screen.getByTestId('move-open'));
  await screen.findByTestId('move-confirm');
});

it('move VERSION_CONFLICT refetches, shows the message, keeps the reason and the chosen time', async () => {
  mockApi.moveAppointment.mockRejectedValueOnce(problem('VERSION_CONFLICT', { currentVersion: 2 }));
  await toConfirm();
  mockApi.appointment.mockResolvedValue(current({ version: 2 }));
  await fireEvent.press(await screen.findByTestId('move-confirm'));
  await screen.findByText(errorMessage('VERSION_CONFLICT', { lang: 'he', form: 'slash' }));
  expect(mockApi.appointment).toHaveBeenCalledTimes(2);
  expect(screen.getByTestId('move-reason').props.value).toBe('trainer is ill');
  expect(mockApi.moveAppointment).toHaveBeenCalledTimes(1);
  expect(mockBack).not.toHaveBeenCalled();
  // Only a new press resends, with the new version and the same time.
  mockApi.moveAppointment.mockResolvedValue(current({ version: 3 }));
  await fireEvent.press(screen.getByTestId('move-confirm'));
  await waitFor(() => expect(mockApi.moveAppointment).toHaveBeenCalledTimes(2));
  expect(mockApi.moveAppointment.mock.calls[1]![2]).toMatchObject({
    expected_version: 2,
    starts_at: at(10),
    reason: 'trainer is ill',
  });
});

it('move overlap resends with overlap_confirmation', async () => {
  mockApi.moveAppointment
    .mockRejectedValueOnce(
      problem('MEMBER_OVERLAP_CONFIRMATION_REQUIRED', {
        conflicts: [{ starts_at: at(10), ends_at: at(11) }],
        overlapConfirmation: 'tok-1',
      }),
    )
    .mockResolvedValue(current({ version: 2 }));
  await toConfirm();
  await fireEvent.press(await screen.findByTestId('move-confirm'));
  await screen.findByTestId('overlap-sheet');
  expect(mockBack).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId('overlap-confirm'));
  await waitFor(() => expect(mockBack).toHaveBeenCalled());
  expect(mockApi.moveAppointment).toHaveBeenCalledTimes(2);
  expect(mockApi.moveAppointment.mock.calls[1]![2]).toEqual({
    starts_at: at(10),
    expected_version: 1,
    confirmed: true,
    reason: 'trainer is ill',
    overlap_confirmation: 'tok-1',
  });
});

it('after-start appointment shows no move or cancel for a trainer', async () => {
  mockApi.appointment.mockResolvedValue(current({ allowed_actions: [] }));
  await renderScreen(<AppointmentDetail id="a1" />, memberTrainerWithId);
  await screen.findByText('אימון אישי');
  expect(screen.queryByTestId('move-open')).toBeNull();
  expect(screen.queryByTestId('cancel-open')).toBeNull();
});

it('detail offers the move button when the server allows it', async () => {
  await renderScreen(<AppointmentDetail id="a1" />, memberTrainerWithId);
  expect(await screen.findByTestId('move-open')).toBeTruthy();
});

it('a moved appointment opens the confirmation window with the NEW time', async () => {
  const moved = current({ version: 2, starts_at: at(10), ends_at: at(11) });
  mockApi.moveAppointment.mockResolvedValue(moved);
  await toConfirm();
  await fireEvent.press(await screen.findByTestId('move-confirm'));
  await expectSuccess(he('feedback.moved'), [whenLine(at(10), at(11)), he('appointments.with', { name: 'Noa' })]);
  expect(screen.queryByText(whenLine(at(14), at(15)))).toBeNull();
});

it('a refused move shows the error banner and no confirmation window', async () => {
  mockApi.moveAppointment.mockRejectedValue(problem('VERSION_CONFLICT'));
  await toConfirm();
  await fireEvent.press(await screen.findByTestId('move-confirm'));
  await screen.findByTestId('move-error');
  expect(screen.queryByTestId('success-modal')).toBeNull();
});

// ---- first free week (plan 20 task 4)
const spanDays = (q: { from: string; to: string }) => (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000;
const inRange = <W extends { starts_at: string }>(q: { from: string; to: string }, windows: W[]) =>
  windows.filter((w) => w.starts_at >= q.from && w.starts_at < q.to);

it('move opens on the first week with free time and says so', async () => {
  const far = addDays(todayLocal(), 9);
  mockApi.availability.mockImplementation(async (_b: string, _r: string, q: { from: string; to: string }) =>
    avail(inRange(q, [{ ...win(10, 13), starts_at: at(10, far), ends_at: at(13, far) }])),
  );
  await renderScreen(<MoveScreen id="a1" />, memberTrainerWithId);
  await screen.findByTestId(`week-day-${far.toString()}`);
  expect(screen.getByText(he('booking.jumped'))).toBeTruthy();
  expect(screen.getByTestId('week-header')).toBeTruthy();
  await screen.findByTestId(`time-${at(10, far)}`);
  // Same parameters as the week query (duration, exclusion, no member), over today ... today + 29.
  const probe = mockApi.availability.mock.calls.map((c) => c[2]).find((q) => spanDays(q) === 30);
  expect(probe).toEqual({
    provider_staff_id: 's1',
    appointment_type_id: 't1',
    duration_minutes: 90,
    exclude_appointment_id: 'a1',
    ...rangeOf(todayLocal(), addDays(todayLocal(), 29)),
  });
});

it('move: pressing a week button turns the jump off', async () => {
  const far = addDays(todayLocal(), 16);
  let release: (() => void) | null = null;
  mockApi.availability.mockImplementation((_b: string, _r: string, q: { from: string; to: string }) => {
    const result = avail(inRange(q, [{ ...win(10, 13), starts_at: at(10, far), ends_at: at(13, far) }]));
    if (spanDays(q) === 30) return new Promise((res) => (release = () => res(result)));
    return Promise.resolve(result);
  });
  await renderScreen(<MoveScreen id="a1" />, memberTrainerWithId);
  await waitFor(() => expect(release).not.toBeNull());
  await fireEvent.press(await screen.findByTestId('week-header-next'));
  await screen.findByTestId(`week-day-${weekOf(addDays(todayLocal(), 7))[0]!.toString()}`);
  await act(async () => {
    release!();
  });
  await act(async () => {});
  expect(screen.queryByText(he('booking.jumped'))).toBeNull();
  expect(screen.queryByTestId(`week-day-${far.toString()}`)).toBeNull();
});
