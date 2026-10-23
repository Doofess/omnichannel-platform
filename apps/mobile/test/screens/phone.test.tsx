import { ApiNetworkError, ApiProblem } from '@omni/api-client';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import Phone from '../../src/app/(onboarding)/phone';
import { baseMe, he, isolated, queryClient, renderScreen } from './helpers';
import { mockApi, mockSupabase, PILOT_BRANCH, resetMocks } from './mocks';

jest.mock('../../src/session/supabase', () => ({ supabase: require('./mocks').mockSupabase }));
jest.mock('../../src/session/api', () => ({
  useApi: () => require('./mocks').mockApi,
  newIdempotencyKey: () => require('./mocks').nextKey(),
}));
jest.mock('../../src/env', () => require('./mocks').envMock);

const PHONE = '+972500009999';
const issued = () => ({
  challenge_id: 'ch-1',
  expires_at: new Date(Date.now() + 600_000).toISOString(),
  resend_after: new Date(Date.now() + 60_000).toISOString(),
});
const tokens = { access_token: 'access-secret', refresh_token: 'refresh-secret', expires_in: 3600 };
const rateLimited = (seconds: number) =>
  new ApiProblem({ status: 429, code: 'RATE_LIMITED', message: 'x', retryAfterSeconds: seconds });

beforeEach(() => {
  resetMocks();
  mockApi.startPhoneChallenge.mockImplementation(async () => issued());
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const meNeedingPhone = { ...baseMe, phone_verification_required: true, form_of_address: 'prefer_not_to_say' };

async function toCodeStep(typed = '0500009999') {
  await renderScreen(<Phone />, meNeedingPhone);
  await fireEvent.changeText(screen.getByTestId('phone-input'), typed);
  await fireEvent.press(screen.getByTestId('send-code'));
  await screen.findByTestId('code-input');
}

async function enterCode(code = '123456') {
  await fireEvent.changeText(screen.getByTestId('code-input'), code);
}

it('sends 0500009999 as +972500009999', async () => {
  await toCodeStep('0500009999');
  expect(mockApi.startPhoneChallenge).toHaveBeenCalledTimes(1);
  expect(mockApi.startPhoneChallenge).toHaveBeenCalledWith({ phone_e164: PHONE }, { idempotencyKey: expect.any(String) });
});

it.each(['050-000 9999', '+972 50-000-9999', '+9720500009999'])('normalizes %s to E.164', async (typed) => {
  await toCodeStep(typed);
  expect(mockApi.startPhoneChallenge.mock.calls[0][0]).toEqual({ phone_e164: PHONE });
});

it('an invalid number is refused locally with no request', async () => {
  await renderScreen(<Phone />, meNeedingPhone);
  await fireEvent.changeText(screen.getByTestId('phone-input'), '12345');
  await fireEvent.press(screen.getByTestId('send-code'));
  expect(await screen.findByText(/הטלפון אינו תקין/)).toBeTruthy();
  expect(mockApi.startPhoneChallenge).not.toHaveBeenCalled();
});

it('shows the number inside an Ltr isolate and always the neutral D181 text', async () => {
  await renderScreen(<Phone />, meNeedingPhone);
  expect(screen.getByText(he('phone.neutral'))).toBeTruthy();
  await fireEvent.changeText(screen.getByTestId('phone-input'), '0500009999');
  await fireEvent.press(screen.getByTestId('send-code'));
  await screen.findByTestId('code-input');
  const number = screen.getByText(isolated(PHONE));
  expect(number.props.style).toEqual(expect.objectContaining({ writingDirection: 'ltr' }));
  expect(screen.getByText(he('phone.neutral'))).toBeTruthy();
});

it('adopts the session the verify returned, then checks admission once, then invalidates me', async () => {
  const order: string[] = [];
  mockApi.verifyPhoneChallenge.mockResolvedValue({ verified: true, next: 'admission', session: tokens });
  mockSupabase.auth.setSession.mockImplementation(async () => {
    order.push('setSession');
    return { data: {}, error: null };
  });
  mockApi.checkAdmission.mockImplementation(async () => {
    order.push('checkAdmission');
    return { state: 'admitted', branch_whatsapp_url: null };
  });
  await toCodeStep();
  const invalidate = jest.spyOn(queryClient(), 'invalidateQueries').mockImplementation(async (f) => {
    order.push(`invalidate:${JSON.stringify((f as { queryKey: unknown }).queryKey)}`);
  });
  await enterCode();
  await fireEvent.press(screen.getByTestId('verify'));
  await waitFor(() => expect(invalidate).toHaveBeenCalled());
  expect(order).toEqual(['setSession', 'checkAdmission', 'invalidate:["me"]']);
  expect(mockSupabase.auth.setSession).toHaveBeenCalledWith({
    access_token: tokens.access_token,
    refresh_token: tokens.refresh_token,
  });
  expect(mockSupabase.auth.refreshSession).not.toHaveBeenCalled();
  expect(mockApi.verifyPhoneChallenge).toHaveBeenCalledWith('ch-1', { code: '123456' }, { idempotencyKey: expect.any(String) });
  expect(mockApi.checkAdmission).toHaveBeenCalledTimes(1);
  expect(mockApi.checkAdmission).toHaveBeenCalledWith({ branch_id: PILOT_BRANCH }, { idempotencyKey: expect.any(String) });
});

it('a replayed verify without a session refreshes the current one instead', async () => {
  mockApi.verifyPhoneChallenge.mockResolvedValue({ verified: true, next: 'admission' });
  mockSupabase.auth.refreshSession.mockResolvedValue({ data: {}, error: null });
  mockApi.checkAdmission.mockResolvedValue({ state: 'pending', branch_whatsapp_url: 'https://wa.me/972500000000' });
  await toCodeStep();
  await enterCode();
  await fireEvent.press(screen.getByTestId('verify'));
  await waitFor(() => expect(mockApi.checkAdmission).toHaveBeenCalledTimes(1));
  expect(mockSupabase.auth.refreshSession).toHaveBeenCalledTimes(1);
  expect(mockSupabase.auth.setSession).not.toHaveBeenCalled();
  // The admission answer is kept for the pending screen's WhatsApp button.
  expect(queryClient().getQueryData(['admission', PILOT_BRANCH])).toEqual(
    expect.objectContaining({ branch_whatsapp_url: 'https://wa.me/972500000000' }),
  );
});

it('a failed admission check still invalidates me', async () => {
  mockApi.verifyPhoneChallenge.mockResolvedValue({ verified: true, next: 'admission', session: tokens });
  mockSupabase.auth.setSession.mockResolvedValue({ data: {}, error: null });
  mockApi.checkAdmission.mockRejectedValue(rateLimited(30));
  await toCodeStep();
  const invalidate = jest.spyOn(queryClient(), 'invalidateQueries');
  await enterCode();
  await fireEvent.press(screen.getByTestId('verify'));
  await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['me'] }));
});

it('pressing verify twice while the request is pending sends one request', async () => {
  let resolve: (v: unknown) => void = () => {};
  mockApi.verifyPhoneChallenge.mockImplementation(() => new Promise((r) => (resolve = r)));
  mockSupabase.auth.setSession.mockResolvedValue({ data: {}, error: null });
  mockApi.checkAdmission.mockResolvedValue({ state: 'admitted', branch_whatsapp_url: null });
  await toCodeStep();
  await enterCode();
  await fireEvent.press(screen.getByTestId('verify'));
  await fireEvent.press(screen.getByTestId('verify'));
  expect(mockApi.verifyPhoneChallenge).toHaveBeenCalledTimes(1);
  await act(async () => resolve({ verified: true, next: 'admission', session: tokens }));
  await waitFor(() => expect(mockApi.checkAdmission).toHaveBeenCalledTimes(1));
});

it('a retry after a network error sends the same Idempotency-Key; a new code after a wrong one gets a new key', async () => {
  mockApi.verifyPhoneChallenge
    .mockRejectedValueOnce(new ApiNetworkError('Network failure'))
    .mockRejectedValueOnce(new ApiProblem({ status: 400, code: 'CHALLENGE_INVALID', message: 'x' }))
    .mockRejectedValue(new ApiProblem({ status: 400, code: 'CHALLENGE_INVALID', message: 'x' }));
  await toCodeStep();
  await enterCode('123456');
  await fireEvent.press(screen.getByTestId('verify'));
  await waitFor(() => expect(mockApi.verifyPhoneChallenge).toHaveBeenCalledTimes(1));
  await screen.findByText(he('common.networkError'));
  await fireEvent.press(screen.getByTestId('verify'));
  await waitFor(() => expect(mockApi.verifyPhoneChallenge).toHaveBeenCalledTimes(2));
  const [first, second] = mockApi.verifyPhoneChallenge.mock.calls;
  expect(second[2].idempotencyKey).toBe(first[2].idempotencyKey);
  // The server answered CHALLENGE_INVALID: that action is over, so the next press is a new action.
  await screen.findByText(/הקוד שגוי/);
  await fireEvent.press(screen.getByTestId('verify'));
  await waitFor(() => expect(mockApi.verifyPhoneChallenge).toHaveBeenCalledTimes(3));
  expect(mockApi.verifyPhoneChallenge.mock.calls[2][2].idempotencyKey).not.toBe(first[2].idempotencyKey);
});

it('RATE_LIMITED with retryAfterSeconds 30 disables resend, counts down, then re-enables it', async () => {
  jest.useFakeTimers();
  await toCodeStep();
  // The challenge answer allows a resend 60 s after it was issued.
  expect(screen.getByTestId('resend')).toBeDisabled();
  await act(async () => {
    jest.advanceTimersByTime(60_000);
  });
  expect(screen.getByTestId('resend')).toBeEnabled();

  mockApi.startPhoneChallenge.mockRejectedValueOnce(rateLimited(30));
  await fireEvent.press(screen.getByTestId('resend'));
  expect(screen.getByTestId('resend')).toBeDisabled();
  expect(screen.getByText(he('common.tryAgainIn', { seconds: 30 }))).toBeTruthy();

  await act(async () => {
    jest.advanceTimersByTime(30_000);
  });
  expect(screen.getByTestId('resend')).toBeEnabled();
});

it('change number returns to the phone field', async () => {
  await toCodeStep();
  await fireEvent.press(screen.getByTestId('change-number'));
  expect(await screen.findByTestId('phone-input')).toBeTruthy();
  expect(screen.queryByTestId('code-input')).toBeNull();
});

it('never logs the code or the tokens', async () => {
  const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => jest.spyOn(console, m).mockImplementation());
  mockApi.verifyPhoneChallenge.mockResolvedValue({ verified: true, next: 'admission', session: tokens });
  mockSupabase.auth.setSession.mockResolvedValue({ data: {}, error: null });
  mockApi.checkAdmission.mockResolvedValue({ state: 'admitted', branch_whatsapp_url: null });
  await toCodeStep();
  await enterCode('654321');
  await fireEvent.press(screen.getByTestId('verify'));
  await waitFor(() => expect(mockApi.checkAdmission).toHaveBeenCalled());
  const logged = JSON.stringify(spies.flatMap((s) => s.mock.calls));
  expect(logged).not.toContain('654321');
  expect(logged).not.toContain('access-secret');
  expect(logged).not.toContain('refresh-secret');
});

it('a check that cannot be completed asks for a new code', async () => {
  mockApi.verifyPhoneChallenge.mockRejectedValue(new ApiProblem({ status: 503, code: 'CODE_UNAVAILABLE', message: 'x' }));
  await toCodeStep();
  await enterCode();
  await fireEvent.press(screen.getByTestId('verify'));
  expect(await screen.findByText(he('phone.checkFailed'))).toBeTruthy();
  expect(screen.getByTestId('resend')).toBeTruthy();
  expect(mockApi.checkAdmission).not.toHaveBeenCalled();
});

it('D201: the desk option is hidden during the resend wait, then opens a request for the entered phone', async () => {
  jest.useFakeTimers();
  mockApi.openDeskRequest.mockResolvedValue({ state: 'open', requested_at: '2026-10-23T08:00:00Z' });
  await toCodeStep();
  expect(screen.queryByTestId('desk-instead')).toBeNull();
  await act(async () => {
    jest.advanceTimersByTime(60_000);
  });
  const invalidate = jest.spyOn(queryClient(), 'invalidateQueries');
  await fireEvent.press(screen.getByTestId('desk-instead'));
  await waitFor(() => expect(mockApi.openDeskRequest).toHaveBeenCalledTimes(1));
  expect(mockApi.openDeskRequest).toHaveBeenCalledWith(
    { branch_id: PILOT_BRANCH, phone_e164: PHONE },
    { idempotencyKey: expect.any(String) },
  );
  await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['me'] }));
});

it('D201: the copy says WhatsApp', async () => {
  await toCodeStep();
  expect(screen.getByText(/שלחנו קוד בוואטסאפ/)).toBeTruthy();
});

it('shows the declined message above the form when reception declined the request', async () => {
  const declined = {
    ...meNeedingPhone,
    desk_verification: { state: 'declined' as const, decided_at: '2026-10-23T08:00:00Z' },
  };
  await renderScreen(<Phone />, declined);
  expect(screen.getByText(he('deskPending.declined'))).toBeTruthy();
  expect(screen.getByTestId('phone-input')).toBeTruthy();
});

it('shows the expired message above the form when the desk request expired', async () => {
  const expired = {
    ...meNeedingPhone,
    desk_verification: { state: 'expired' as const, requested_at: '2026-10-22T08:00:00Z' },
  };
  await renderScreen(<Phone />, expired);
  expect(screen.getByText(he('deskPending.expired'))).toBeTruthy();
  expect(screen.queryByText(he('deskPending.declined'))).toBeNull();
  expect(screen.getByTestId('phone-input')).toBeTruthy();
});

it('shows no declined message without a declined request', async () => {
  await renderScreen(<Phone />, meNeedingPhone);
  expect(screen.queryByText(he('deskPending.declined'))).toBeNull();
});
