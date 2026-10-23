import { ApiProblem } from '@omni/api-client';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import StaffStepUp from '../../src/app/staff-step-up';
import { he, queryClient, renderScreen, staffMe } from './helpers';
import { mockApi, mockSupabase, PILOT_BRANCH, resetMocks } from './mocks';

jest.mock('../../src/session/supabase', () => ({ supabase: require('./mocks').mockSupabase }));
jest.mock('../../src/session/api', () => ({
  useApi: () => require('./mocks').mockApi,
  newIdempotencyKey: () => require('./mocks').nextKey(),
}));
jest.mock('../../src/env', () => require('./mocks').envMock);

const tokens = { access_token: 'access-secret', refresh_token: 'refresh-secret', expires_in: 3600 };

beforeEach(() => {
  resetMocks();
  mockApi.startStaffChallenge.mockResolvedValue({
    challenge_id: 'sc-1',
    method: 'sms',
    expires_at: new Date(Date.now() + 300_000).toISOString(),
  });
});
afterEach(() => jest.restoreAllMocks());

async function toCodeStep(me: unknown = { ...staffMe(), form_of_address: 'prefer_not_to_say' }) {
  await renderScreen(<StaffStepUp />, me);
  await fireEvent.press(await screen.findByTestId('send-code'));
  await screen.findByTestId('code-input');
}

it('starts an SMS challenge for the pilot branch, then verifies the six-digit code without logging it', async () => {
  const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
    jest.spyOn(console, m).mockImplementation(),
  );
  const order: string[] = [];
  mockApi.verifyStaffChallenge.mockResolvedValue({ staff_assured: true, session: tokens });
  mockSupabase.auth.setSession.mockImplementation(async () => {
    order.push('setSession');
    return { data: {}, error: null };
  });
  await toCodeStep();
  expect(mockApi.startStaffChallenge).toHaveBeenCalledWith(
    { branch_id: PILOT_BRANCH, method: 'sms' },
    { idempotencyKey: expect.any(String) },
  );
  const invalidate = jest.spyOn(queryClient(), 'invalidateQueries').mockImplementation(async () => {
    order.push('invalidate');
  });
  await fireEvent.changeText(screen.getByTestId('code-input'), '246810');
  await fireEvent.press(screen.getByTestId('verify'));
  await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['me'] }));
  expect(mockApi.verifyStaffChallenge).toHaveBeenCalledWith(
    'sc-1',
    { sms_code: '246810' },
    { idempotencyKey: expect.any(String) },
  );
  expect(mockSupabase.auth.setSession).toHaveBeenCalledWith({
    access_token: tokens.access_token,
    refresh_token: tokens.refresh_token,
  });
  expect(order).toEqual(['setSession', 'invalidate']);
  const logged = JSON.stringify(spies.flatMap((s) => s.mock.calls));
  expect(logged).not.toContain('246810');
  expect(logged).not.toContain('access-secret');
  expect(logged).not.toContain('refresh-secret');
});

it('sends again under a new key after SMS_UNAVAILABLE, which the server pins to the old key', async () => {
  mockApi.startStaffChallenge.mockRejectedValueOnce(
    new ApiProblem({ status: 503, code: 'SMS_UNAVAILABLE', message: 'x' }),
  );
  await renderScreen(<StaffStepUp />, { ...staffMe(), form_of_address: 'prefer_not_to_say' });
  await fireEvent.press(await screen.findByTestId('send-code'));
  await waitFor(() => expect(mockApi.startStaffChallenge).toHaveBeenCalledTimes(1));
  await fireEvent.press(await screen.findByTestId('send-code'));
  await screen.findByTestId('code-input');
  const [first, second] = mockApi.startStaffChallenge.mock.calls.map((c) => c[1].idempotencyKey);
  expect(second).not.toBe(first);
});

it('a retry after a failed adoption adopts again without spending the used code a second time', async () => {
  mockApi.verifyStaffChallenge.mockResolvedValue({ staff_assured: true, session: tokens });
  mockSupabase.auth.setSession
    .mockResolvedValueOnce({ data: {}, error: new Error('storage') })
    .mockResolvedValue({ data: {}, error: null });
  await toCodeStep();
  const invalidate = jest.spyOn(queryClient(), 'invalidateQueries');
  await fireEvent.changeText(screen.getByTestId('code-input'), '246810');
  await fireEvent.press(screen.getByTestId('verify'));
  await waitFor(() => expect(mockSupabase.auth.setSession).toHaveBeenCalledTimes(1));
  expect(invalidate).not.toHaveBeenCalled();
  await fireEvent.press(await screen.findByTestId('verify'));
  await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['me'] }));
  expect(mockApi.verifyStaffChallenge).toHaveBeenCalledTimes(1);
  expect(mockSupabase.auth.setSession).toHaveBeenCalledTimes(2);
});

it('a verify without a session in the answer refreshes the current one', async () => {
  mockApi.verifyStaffChallenge.mockResolvedValue({ staff_assured: true });
  mockSupabase.auth.refreshSession.mockResolvedValue({ data: {}, error: null });
  await toCodeStep();
  const invalidate = jest.spyOn(queryClient(), 'invalidateQueries');
  await fireEvent.changeText(screen.getByTestId('code-input'), '246810');
  await fireEvent.press(screen.getByTestId('verify'));
  await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['me'] }));
  expect(mockSupabase.auth.refreshSession).toHaveBeenCalledTimes(1);
  expect(mockSupabase.auth.setSession).not.toHaveBeenCalled();
});

it('shows the passkey button only when the server supports passkeys', async () => {
  await renderScreen(<StaffStepUp />, { ...staffMe(), form_of_address: 'prefer_not_to_say' });
  await screen.findByTestId('send-code');
  await waitFor(() => expect(mockApi.authConfiguration).toHaveBeenCalled());
  expect(screen.queryByText(he('staff.passkey'))).toBeNull();
});

it('shows the passkey button when passkey_supported is true', async () => {
  mockApi.authConfiguration.mockResolvedValue({
    signup_methods: ['email_password'],
    passkey_supported: true,
    phone_code_digits: 6,
  });
  await renderScreen(<StaffStepUp />, { ...staffMe(), form_of_address: 'prefer_not_to_say' });
  expect(await screen.findByText(he('staff.passkey'))).toBeTruthy();
});

it('offers continuing as a member only to an account that also holds the member role', async () => {
  await renderScreen(<StaffStepUp />, { ...staffMe(), form_of_address: 'prefer_not_to_say' });
  await screen.findByTestId('send-code');
  expect(screen.queryByText(he('staff.switchToMember'))).toBeNull();
});

it('continue as a member switches the acting role', async () => {
  await renderScreen(<StaffStepUp />, { ...staffMe(['member']), form_of_address: 'prefer_not_to_say' });
  await act(async () => {});
  await fireEvent.press(await screen.findByText(he('staff.switchToMember')));
  const AsyncStorage = require('@react-native-async-storage/async-storage');
  await waitFor(async () => expect(await AsyncStorage.getItem('acting-role')).toBe('member'));
});

it('a check that cannot be completed asks for a new code', async () => {
  mockApi.verifyStaffChallenge.mockRejectedValue(new ApiProblem({ status: 503, code: 'SMS_UNAVAILABLE', message: 'x' }));
  await toCodeStep();
  await fireEvent.changeText(screen.getByTestId('code-input'), '123456');
  await fireEvent.press(screen.getByTestId('verify'));
  expect(await screen.findByText(he('phone.checkFailed'))).toBeTruthy();
  expect(screen.getByTestId('resend')).toBeTruthy();
});
