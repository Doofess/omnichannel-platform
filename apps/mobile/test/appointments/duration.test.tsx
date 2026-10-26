import { ApiProblem } from '@omni/api-client';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { errorMessage } from '@omni/strings';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { DurationSheet } from '../../src/appointments/DurationSheet';
import { expectSuccess, he, renderScreen, whenLine } from '../screens/helpers';
import { mockApi, PILOT_BRANCH, resetMocks } from '../screens/mocks';
import { appt, memberTrainerWithId } from './fixtures';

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

// 07:00Z on 27 Oct 2026 is 09:00 in Jerusalem (winter time), so a 60-minute session ends 10:00.
const START = '2026-10-27T07:00:00Z';
const current = (over: Record<string, unknown> = {}) => appt('a1', START, { allowed_actions: ['duration'], ...over });
const problem = (code: string, extra: Record<string, unknown> = {}) =>
  new ApiProblem({ status: 409, code, message: 'x', ...extra });
const onClose = jest.fn();
const onDone = jest.fn();

const open = async () => {
  await renderScreen(
    <DurationSheet appt={current() as never} visible onClose={onClose} onDone={onDone} />,
    memberTrainerWithId,
  );
  await screen.findByTestId('duration-sheet');
};
const press = async (id: string, n: number) => {
  for (let i = 0; i < n; i++) await fireEvent.press(screen.getByTestId(id));
};

beforeEach(async () => {
  resetMocks();
  onClose.mockReset();
  onDone.mockReset();
  await AsyncStorage.clear();
  await AsyncStorage.setItem('acting-role', 'trainer');
});

it('starts at the current duration and shows the new end time', async () => {
  await open();
  expect(screen.getByTestId('duration-value')).toHaveTextContent(/^60 /);
  await fireEvent.press(screen.getByTestId('duration-more'));
  expect(screen.getByTestId('duration-value')).toHaveTextContent(/^75 /);
  expect(screen.getByTestId('duration-end')).toHaveTextContent(/10:15/);
});

it('clamps at 15 and at 240', async () => {
  await open();
  await press('duration-less', 6);
  expect(screen.getByTestId('duration-value')).toHaveTextContent(/^15 /);
  await press('duration-more', 20);
  expect(screen.getByTestId('duration-value')).toHaveTextContent(/^240 /);
});

it('needs a reason and a changed length', async () => {
  await open();
  await fireEvent.changeText(screen.getByTestId('duration-reason'), 'x');
  expect(screen.getByTestId('duration-confirm')).toBeDisabled();
  await fireEvent.press(screen.getByTestId('duration-more'));
  expect(screen.getByTestId('duration-confirm')).not.toBeDisabled();
  await fireEvent.changeText(screen.getByTestId('duration-reason'), ' ');
  expect(screen.getByTestId('duration-confirm')).not.toBeDisabled();
  await fireEvent.press(screen.getByTestId('duration-confirm'));
  expect(screen.getByTestId('duration-reason-error')).toHaveTextContent(he('common.reasonRequired'));
  expect(mockApi.changeDuration).not.toHaveBeenCalled();
  await fireEvent.changeText(screen.getByTestId('duration-reason'), 'x');
  expect(screen.queryByTestId('duration-reason-error')).toBeNull();
});

it('sends the DurationBody and closes on success', async () => {
  mockApi.changeDuration.mockResolvedValue(current({ version: 2, duration_minutes: 75 }));
  await open();
  await fireEvent.press(screen.getByTestId('duration-more'));
  await fireEvent.changeText(screen.getByTestId('duration-reason'), 'longer warm-up');
  await fireEvent.press(screen.getByTestId('duration-confirm'));
  await waitFor(() =>
    expect(mockApi.changeDuration).toHaveBeenCalledWith(
      PILOT_BRANCH,
      'a1',
      { duration_minutes: 75, expected_version: 1, confirmed: true, reason: 'longer warm-up' },
      'trainer',
      { idempotencyKey: expect.any(String) },
    ),
  );
  await waitFor(() => expect(onDone).toHaveBeenCalled());
});

it('MEMBER_OVERLAP_CONFIRMATION_REQUIRED opens the overlap sheet and the resend carries the token with a new key', async () => {
  mockApi.changeDuration
    .mockRejectedValueOnce(
      problem('MEMBER_OVERLAP_CONFIRMATION_REQUIRED', {
        conflicts: [{ starts_at: START, ends_at: '2026-10-27T08:30:00Z' }],
        overlapConfirmation: 'tok-1',
      }),
    )
    .mockResolvedValue(current({ version: 2 }));
  await open();
  await fireEvent.press(screen.getByTestId('duration-more'));
  await fireEvent.changeText(screen.getByTestId('duration-reason'), 'longer');
  await fireEvent.press(screen.getByTestId('duration-confirm'));
  await screen.findByTestId('overlap-sheet');
  expect(onDone).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId('overlap-confirm'));
  await waitFor(() => expect(onDone).toHaveBeenCalled());
  expect(mockApi.changeDuration).toHaveBeenCalledTimes(2);
  const [first, second] = mockApi.changeDuration.mock.calls;
  expect(second![2]).toEqual({
    duration_minutes: 75,
    expected_version: 1,
    confirmed: true,
    reason: 'longer',
    overlap_confirmation: 'tok-1',
  });
  expect(second![4].idempotencyKey).not.toBe(first![4].idempotencyKey);
});

it('a slot error keeps the sheet open with the message and the reason', async () => {
  mockApi.changeDuration.mockRejectedValueOnce(problem('SLOT_UNAVAILABLE'));
  await open();
  await fireEvent.press(screen.getByTestId('duration-more'));
  await fireEvent.changeText(screen.getByTestId('duration-reason'), 'longer');
  await fireEvent.press(screen.getByTestId('duration-confirm'));
  await screen.findByText(errorMessage('SLOT_UNAVAILABLE', { lang: 'he', form: 'slash' }));
  expect(screen.getByTestId('duration-sheet')).toBeTruthy();
  expect(screen.getByTestId('duration-reason').props.value).toBe('longer');
  expect(onDone).not.toHaveBeenCalled();
});

it('a changed length opens the confirmation window with the new time range', async () => {
  const longer = current({ version: 2, duration_minutes: 75, ends_at: '2026-10-27T08:15:00Z' });
  mockApi.changeDuration.mockResolvedValue(longer);
  await open();
  await fireEvent.press(screen.getByTestId('duration-more'));
  await fireEvent.changeText(screen.getByTestId('duration-reason'), 'longer warm-up');
  await fireEvent.press(screen.getByTestId('duration-confirm'));
  await expectSuccess(he('feedback.duration'), [whenLine(START, '2026-10-27T08:15:00Z'), he('appointments.with', { name: 'Noa' })]);
  expect(onDone).toHaveBeenCalled();
});
