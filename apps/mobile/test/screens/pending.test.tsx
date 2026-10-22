import { ApiProblem } from '@omni/api-client';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Linking } from 'react-native';
import Pending from '../../src/app/(onboarding)/pending';
import { baseMe, he, queryClient, renderScreen } from './helpers';
import { mockApi, PILOT_BRANCH, resetMocks } from './mocks';

jest.mock('../../src/session/supabase', () => ({ supabase: require('./mocks').mockSupabase }));
jest.mock('../../src/session/api', () => ({
  useApi: () => require('./mocks').mockApi,
  newIdempotencyKey: () => require('./mocks').nextKey(),
}));
jest.mock('../../src/env', () => require('./mocks').envMock);

beforeEach(resetMocks);
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const me = { ...baseMe, form_of_address: 'prefer_not_to_say' };
const WA = 'https://wa.me/972500000000';

it('check again calls checkAdmission with the pilot branch id and then refreshes me', async () => {
  mockApi.checkAdmission.mockResolvedValue({ state: 'pending', branch_whatsapp_url: null });
  await renderScreen(<Pending />, me);
  const invalidate = jest.spyOn(queryClient(), 'invalidateQueries');
  await fireEvent.press(await screen.findByText(he('pending.checkAgain')));
  await waitFor(() => expect(mockApi.checkAdmission).toHaveBeenCalledTimes(1));
  expect(mockApi.checkAdmission).toHaveBeenCalledWith({ branch_id: PILOT_BRANCH }, { idempotencyKey: expect.any(String) });
  await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['me'] }));
  expect(await screen.findByText(he('pending.stillPending'))).toBeTruthy();
});

it('a null branch_whatsapp_url hides the WhatsApp button', async () => {
  mockApi.checkAdmission.mockResolvedValue({ state: 'pending', branch_whatsapp_url: null });
  await renderScreen(<Pending />, me);
  await fireEvent.press(await screen.findByText(he('pending.checkAgain')));
  await screen.findByText(he('pending.stillPending'));
  expect(screen.queryByText(he('pending.whatsapp'))).toBeNull();
});

it('opens the branch WhatsApp link once the admission answer has supplied it', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  await renderScreen(<Pending />, me);
  expect(screen.queryByText(he('pending.whatsapp'))).toBeNull();
  // The phone screen leaves its admission answer in the cache.
  await act(async () => {
    queryClient().setQueryData(['admission', PILOT_BRANCH], { state: 'pending', branch_whatsapp_url: WA });
  });
  await fireEvent.press(await screen.findByText(he('pending.whatsapp')));
  expect(open).toHaveBeenCalledWith(WA);
});

it('RATE_LIMITED disables check again for its countdown', async () => {
  mockApi.checkAdmission.mockRejectedValue(
    new ApiProblem({ status: 429, code: 'RATE_LIMITED', message: 'x', retryAfterSeconds: 30 }),
  );
  await renderScreen(<Pending />, me);
  const button = await screen.findByTestId('check-again');
  jest.useFakeTimers();
  await fireEvent.press(button);
  expect(screen.getByTestId('check-again')).toBeDisabled();
  expect(screen.getByText(he('common.tryAgainIn', { seconds: 30 }))).toBeTruthy();
  await act(async () => {
    jest.advanceTimersByTime(30_000);
  });
  expect(screen.getByTestId('check-again')).toBeEnabled();
});

it('check again sent twice while pending is one request', async () => {
  let resolve: (v: unknown) => void = () => {};
  mockApi.checkAdmission.mockImplementation(() => new Promise((r) => (resolve = r)));
  await renderScreen(<Pending />, me);
  const button = await screen.findByTestId('check-again');
  await fireEvent.press(button);
  await fireEvent.press(button);
  expect(mockApi.checkAdmission).toHaveBeenCalledTimes(1);
  await act(async () => resolve({ state: 'pending', branch_whatsapp_url: null }));
});
