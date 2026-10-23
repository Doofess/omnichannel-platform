import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import DeskPending from '../../src/app/(onboarding)/desk-pending';
import { baseMe, he, isolated, queryClient, renderScreen } from './helpers';
import { mockApi, resetMocks } from './mocks';

jest.mock('../../src/session/supabase', () => ({ supabase: require('./mocks').mockSupabase }));
jest.mock('../../src/session/api', () => ({
  useApi: () => require('./mocks').mockApi,
  newIdempotencyKey: () => require('./mocks').nextKey(),
}));
jest.mock('../../src/env', () => require('./mocks').envMock);

const PHONE = '+972500009999';
const me = {
  ...baseMe,
  phone_verification_required: true,
  form_of_address: 'prefer_not_to_say',
  desk_verification: { state: 'open' as const, branch_id: 'b', phone_e164: PHONE, requested_at: '2026-10-23T08:00:00Z', reference: 'A1B2C3' },
};

beforeEach(() => resetMocks());
afterEach(() => jest.restoreAllMocks());

it('shows the title, the instruction and the phone in an LTR isolate', async () => {
  await renderScreen(<DeskPending />, me);
  expect(screen.getByText(he('deskPending.title'))).toBeTruthy();
  expect(screen.getByText(he('deskPending.body'))).toBeTruthy();
  expect(screen.getByText(isolated(PHONE))).toBeTruthy();
});

it('shows the request reference in an LTR isolate with its label', async () => {
  await renderScreen(<DeskPending />, me);
  expect(screen.getByText(he('deskPending.reference'))).toBeTruthy();
  expect(screen.getByText(isolated('A1B2C3'))).toBeTruthy();
});

it('check again refreshes me', async () => {
  await renderScreen(<DeskPending />, me);
  const invalidate = jest.spyOn(queryClient(), 'invalidateQueries');
  await fireEvent.press(screen.getByTestId('desk-check-again'));
  await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['me'] }));
});

it('use-code withdraws the request, then refreshes me', async () => {
  mockApi.withdrawDeskRequest.mockResolvedValue({ state: 'withdrawn' });
  await renderScreen(<DeskPending />, me);
  const invalidate = jest.spyOn(queryClient(), 'invalidateQueries');
  await fireEvent.press(screen.getByTestId('desk-use-code'));
  await waitFor(() => expect(mockApi.withdrawDeskRequest).toHaveBeenCalledWith({ idempotencyKey: expect.any(String) }));
  await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['me'] }));
});
