import { ApiProblem } from '@omni/api-client';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { PILOT_TIME_ZONE } from '@omni/booking-domain';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Temporal } from 'temporal-polyfill';
import { HandoffScreen } from '../../src/appointments/HandoffForm';
import { addDays, rangeOf, todayLocal } from '../../src/appointments/time';
import { expectSuccess, he, renderScreen, whenLine } from '../screens/helpers';
import { mockApi, PILOT_BRANCH, resetMocks } from '../screens/mocks';
import { appt, memberTrainerWithId } from './fixtures';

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
const prov = (id: string, name: string, enabled = true) => ({
  id,
  display_name: name,
  provider_profiles: [{ id: `pp-${id}`, branch_id: PILOT_BRANCH, kind: 'trainer', enabled }],
});
const win = (state: string, from: number, to: number) => ({
  period_id: `p-${state}`,
  state,
  period_version: 1,
  starts_at: at(from),
  ends_at: at(to),
});
const avail = (windows: unknown[]) => ({
  provider_staff_id: 's2',
  appointment_type_id: 't1',
  duration_minutes: 60,
  timezone: PILOT_TIME_ZONE,
  from: '',
  to: '',
  free_windows: windows,
  eligibility: { bookable: true, reason_codes: [] },
});
const current = (over: Record<string, unknown> = {}) =>
  appt('a1', at(14), { allowed_actions: ['move', 'cancel'], ends_at: at(15), ...over });
const problem = (code: string) => new ApiProblem({ status: 409, code, message: 'x' });

beforeEach(async () => {
  resetMocks();
  mockBack.mockReset();
  await AsyncStorage.clear();
  await AsyncStorage.setItem('acting-role', 'trainer');
  mockApi.appointment.mockResolvedValue(current());
  mockApi.providers.mockResolvedValue([prov('s1', 'Noa'), prov('s2', 'Eli'), prov('s3', 'Off', false)]);
  // One draft window (08-10) and one published window (10-13).
  mockApi.availability.mockResolvedValue(avail([win('draft', 8, 10), win('published_locked', 10, 13)]));
});

const toConfirm = async () => {
  await renderScreen(<HandoffScreen id="a1" />, memberTrainerWithId);
  await fireEvent.press(await screen.findByTestId('trainer-s2'));
  await fireEvent.press(await screen.findByTestId(`time-${at(10)}`));
  await fireEvent.changeText(screen.getByTestId('handoff-reason'), 'covering a trip');
  await fireEvent.press(screen.getByTestId('handoff-open'));
};

it('lists enabled trainers other than the current provider', async () => {
  await renderScreen(<HandoffScreen id="a1" />, memberTrainerWithId);
  await screen.findByTestId('trainer-s2');
  expect(screen.queryByTestId('trainer-s1')).toBeNull();
  expect(screen.queryByTestId('trainer-s3')).toBeNull();
});

it('asks the new trainer for the appointment duration without member_id', async () => {
  await renderScreen(<HandoffScreen id="a1" />, memberTrainerWithId);
  await fireEvent.press(await screen.findByTestId('trainer-s2'));
  await waitFor(() => expect(mockApi.availability).toHaveBeenCalled());
  expect(mockApi.availability).toHaveBeenCalledWith(
    PILOT_BRANCH,
    'trainer',
    expect.objectContaining({ provider_staff_id: 's2', appointment_type_id: 't1', duration_minutes: 60 }),
  );
  for (const c of mockApi.availability.mock.calls) expect(c[2]).not.toHaveProperty('member_id');
});

it('offers starts only from the published window, never from a draft one (Review Focus 3)', async () => {
  await renderScreen(<HandoffScreen id="a1" />, memberTrainerWithId);
  await fireEvent.press(await screen.findByTestId('trainer-s2'));
  await screen.findByTestId(`time-${at(10)}`);
  expect(screen.queryByTestId(`time-${at(8)}`)).toBeNull();
  expect(screen.queryByTestId(`time-${at(9)}`)).toBeNull();
});

it('needs a trainer, a time and a reason: the button stays active and a tap explains what is missing', async () => {
  await renderScreen(<HandoffScreen id="a1" />, memberTrainerWithId);
  await screen.findByTestId('trainer-s2');
  expect(screen.getByTestId('handoff-open')).toBeEnabled();
  await fireEvent.press(screen.getByTestId('handoff-open'));
  expect(screen.getByText(he('reassign.pickRequired'))).toBeTruthy();
  expect(screen.getByText(he('common.reasonRequired'))).toBeTruthy();
  expect(screen.queryByTestId('handoff-sheet')).toBeNull();
  await fireEvent.press(screen.getByTestId('trainer-s2'));
  await fireEvent.press(await screen.findByTestId('handoff-open'));
  expect(screen.queryByText(he('reassign.pickRequired'))).toBeNull();
  expect(screen.getByText(he('appointments.timeRequired'))).toBeTruthy();
  await fireEvent.press(await screen.findByTestId(`time-${at(10)}`));
  expect(screen.queryByText(he('appointments.timeRequired'))).toBeNull();
  await fireEvent.changeText(screen.getByTestId('handoff-reason'), '  ');
  await fireEvent.press(screen.getByTestId('handoff-open'));
  expect(screen.getByText(he('common.reasonRequired'))).toBeTruthy();
  expect(screen.queryByTestId('handoff-sheet')).toBeNull();
  await fireEvent.changeText(screen.getByTestId('handoff-reason'), 'x');
  await fireEvent.press(screen.getByTestId('handoff-open'));
  await screen.findByTestId('handoff-confirm');
});

it('the confirm sheet names the new trainer and says both trainers are notified', async () => {
  await toConfirm();
  await screen.findByTestId('handoff-sheet');
  expect(screen.getByTestId('handoff-summary')).toHaveTextContent(/Eli/);
  expect(screen.getByText(he('handoff.notify'))).toBeTruthy();
});

it('sends provider_staff_id, starts_at, expected_version, confirmed true and the reason, then goes back', async () => {
  mockApi.moveAppointment.mockResolvedValue(current({ version: 2 }));
  await toConfirm();
  await fireEvent.press(await screen.findByTestId('handoff-confirm'));
  await waitFor(() =>
    expect(mockApi.moveAppointment).toHaveBeenCalledWith(
      PILOT_BRANCH,
      'a1',
      { provider_staff_id: 's2', starts_at: at(10), expected_version: 1, confirmed: true, reason: 'covering a trip' },
      'trainer',
      { idempotencyKey: expect.any(String) },
    ),
  );
  await waitFor(() => expect(mockBack).toHaveBeenCalled());
});

it('OUTSIDE_AVAILABILITY clears the chosen time and refetches availability', async () => {
  mockApi.moveAppointment.mockRejectedValueOnce(problem('OUTSIDE_AVAILABILITY'));
  await toConfirm();
  const before = mockApi.availability.mock.calls.length;
  await fireEvent.press(await screen.findByTestId('handoff-confirm'));
  await waitFor(() => expect(mockApi.availability.mock.calls.length).toBeGreaterThan(before));
  // The cleared time is explained on the next tap, not by a grey button.
  await waitFor(async () => {
    await fireEvent.press(screen.getByTestId('handoff-open'));
    expect(screen.getByText(he('appointments.timeRequired'))).toBeTruthy();
  });
  expect(screen.getByTestId('handoff-open')).toBeEnabled();
  expect(screen.getByTestId('handoff-reason').props.value).toBe('covering a trip');
  expect(mockBack).not.toHaveBeenCalled();
});

it('a handed-off session opens the confirmation window naming the new trainer', async () => {
  const moved = current({ version: 2, starts_at: at(10), ends_at: at(11), provider: { staff_id: 's2', display_name: 'Eli', kind: 'trainer' } });
  mockApi.moveAppointment.mockResolvedValue(moved);
  await toConfirm();
  await fireEvent.press(await screen.findByTestId('handoff-confirm'));
  await expectSuccess(he('feedback.handedOff', { name: 'Eli' }), [whenLine(at(10), at(11)), he('appointments.with', { name: 'Eli' })]);
});

// ---- first free week (plan 20 task 4)
const spanDays = (q: { from: string; to: string }) => (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000;
const inRange = <W extends { starts_at: string }>(q: { from: string; to: string }, windows: W[]) =>
  windows.filter((w) => w.starts_at >= q.from && w.starts_at < q.to);

it('hand-off opens on the first week with a published time; a draft in this week does not count', async () => {
  const far = addDays(todayLocal(), 9);
  const farWin = { ...win('published_locked', 10, 13), starts_at: at(10, far), ends_at: at(13, far) };
  mockApi.availability.mockImplementation(async (_b: string, _r: string, q: { from: string; to: string }) =>
    avail(inRange(q, [win('draft', 8, 10), farWin])),
  );
  await renderScreen(<HandoffScreen id="a1" />, memberTrainerWithId);
  await fireEvent.press(await screen.findByTestId('trainer-s2'));
  await screen.findByTestId(`week-day-${far.toString()}`);
  expect(screen.getByText(he('booking.jumped'))).toBeTruthy();
  expect(screen.getByTestId('week-header')).toBeTruthy();
  await screen.findByTestId(`time-${at(10, far)}`);
  const probe = mockApi.availability.mock.calls.map((c) => c[2]).find((q) => spanDays(q) === 30);
  expect(probe).toEqual({
    provider_staff_id: 's2',
    appointment_type_id: 't1',
    duration_minutes: 60,
    ...rangeOf(todayLocal(), addDays(todayLocal(), 29)),
  });
});

it('hand-off says so when the new trainer has nothing free in the coming month', async () => {
  mockApi.availability.mockResolvedValue(avail([win('draft', 8, 10)]));
  await renderScreen(<HandoffScreen id="a1" />, memberTrainerWithId);
  await fireEvent.press(await screen.findByTestId('trainer-s2'));
  await screen.findByText(he('booking.noneSoon'));
});
